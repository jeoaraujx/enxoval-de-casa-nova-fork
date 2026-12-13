// Medidas da planta no Meu condomínio (rotas em /api/condos/:condoId/floor-plans). Um morador compartilha as medidas
// dos cômodos do enxoval dele como uma "planta" com nome curto; outro morador copia cada cômodo da planta para um
// cômodo do próprio enxoval. Só membros do condomínio leem (404 para quem não é). Copiar respeita o cadeado do plano
// gratuito e nunca apaga espaços que a pessoa já tem.
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Request, Router } from 'express';
import { getPool, withTransaction, type Queryable } from '../database.ts';
import { asyncHandler, HttpError, rateLimit } from '../security.ts';
import { captureServerEvent } from '../productAnalytics.ts';
import { getLogger } from '../logger.ts';
import { isRoomLocked, loadRoomAccess, lockedRoomError } from '../lockedRooms/access.ts';
import { CONDO_DEFAULT_NICKNAME, type CondoRole } from '../../shared/condo.ts';
import {
  FLOOR_PLAN_LIMITS,
  floorPlanNameError,
  mergeFloorPlanSpaces,
  validateFloorPlanRooms,
  type CondoFloorPlan,
  type CondoFloorPlansResponse,
  type FloorPlanCopyResponse,
  type FloorPlanCopyResult,
  type FloorPlanRoom,
} from '../../shared/condoFloorPlans.ts';
import type { SpaceKind } from '../../shared/fit.ts';
import type { AuthUser } from '../../src/types.ts';

/** Tabela das plantas. Chamada no fim de `migrateCondo`. */
export async function migrateCondoFloorPlans(pool: Pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS condo_floor_plans (
      id uuid PRIMARY KEY,
      condo_id uuid NOT NULL REFERENCES condos(id) ON DELETE CASCADE,
      -- Nulo quando a pessoa saiu do condomínio ou apagou a conta: a planta fica, como "Vizinho(a)".
      author_id uuid REFERENCES users(id) ON DELETE SET NULL,
      name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND ${FLOOR_PLAN_LIMITS.name}),
      rooms jsonb NOT NULL CHECK (jsonb_typeof(rooms) = 'array' AND octet_length(rooms::text) <= ${FLOOR_PLAN_LIMITS.jsonBytes * 2}),
      space_count smallint NOT NULL DEFAULT 0 CHECK (space_count >= 0),
      hidden_at timestamptz,
      hidden_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS condo_floor_plans_condo_idx ON condo_floor_plans(condo_id, created_at DESC);
  `);
}

export interface FloorPlanDependencies {
  requireUser: (req: Request) => Promise<AuthUser>;
  /** Confere que a pessoa é membro do condomínio (404 se não for) e devolve o papel dela. */
  requireMember: (queryable: Queryable, condoId: string, userId: string) => Promise<{ role: CondoRole }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND = 'Condomínio não encontrado.';
const PLAN_NOT_FOUND = 'Não encontramos essa planta.';

function parseId(value: unknown, message: string) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new HttpError(404, message);
  return value.toLowerCase();
}

interface PlanRow {
  id: string;
  author_id: string | null;
  name: string;
  rooms: unknown;
  space_count: number;
  hidden_at: Date | null;
  created_at: Date;
  nickname: string | null;
}

/** Cômodos guardados no banco, conferidos de novo na leitura (o JSON nunca sai sem passar pela regra). */
function storedRooms(value: unknown): FloorPlanRoom[] {
  const checked = validateFloorPlanRooms(value);
  return 'rooms' in checked ? checked.rooms : [];
}

async function listPlans(queryable: Queryable, condoId: string, userId: string, isOrganizer: boolean): Promise<CondoFloorPlansResponse> {
  const result = await queryable.query<PlanRow>(`
    SELECT p.id, p.author_id, p.name, p.rooms, p.space_count, p.hidden_at, p.created_at, m.nickname
    FROM condo_floor_plans p
    LEFT JOIN condo_members m ON m.condo_id = p.condo_id AND m.user_id = p.author_id
    WHERE p.condo_id = $1 AND (p.hidden_at IS NULL OR $2 OR p.author_id = $3)
    ORDER BY p.created_at DESC
    LIMIT ${FLOOR_PLAN_LIMITS.perCondo}
  `, [condoId, isOrganizer, userId]);
  return {
    plans: result.rows.map((row): CondoFloorPlan => ({
      id: row.id,
      name: row.name,
      rooms: storedRooms(row.rooms),
      spaceCount: row.space_count,
      authorName: row.nickname || CONDO_DEFAULT_NICKNAME,
      mine: row.author_id === userId,
      hidden: Boolean(row.hidden_at),
      createdAt: new Date(row.created_at).toISOString(),
    })),
    maxPlans: FLOOR_PLAN_LIMITS.perCondo,
    maxPerAuthor: FLOOR_PLAN_LIMITS.perAuthor,
  };
}

async function findPlan(queryable: Queryable, condoId: string, planId: string) {
  const result = await queryable.query<{ author_id: string | null; rooms: unknown; hidden_at: Date | null }>(
    'SELECT author_id, rooms, hidden_at FROM condo_floor_plans WHERE id = $1 AND condo_id = $2', [planId, condoId]);
  if (!result.rows[0]) throw new HttpError(404, PLAN_NOT_FOUND);
  return result.rows[0];
}

interface CopyTarget { room: number; categoryId: string }

function parseTargets(value: unknown, roomCount: number): CopyTarget[] {
  if (!Array.isArray(value) || value.length === 0) throw new HttpError(400, 'Escolha para qual cômodo copiar cada medida.');
  if (value.length > FLOOR_PLAN_LIMITS.rooms) throw new HttpError(400, 'Cômodos demais para copiar de uma vez.');
  const seen = new Set<number>();
  return value.map(entry => {
    const body = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
    const room = body.room;
    if (typeof room !== 'number' || !Number.isInteger(room) || room < 0 || room >= roomCount || seen.has(room))
      throw new HttpError(400, 'Confira os cômodos da planta escolhidos.');
    seen.add(room);
    if (typeof body.categoryId !== 'string' || !UUID.test(body.categoryId)) throw new HttpError(400, 'Escolha um cômodo do seu enxoval.');
    return { room, categoryId: body.categoryId.toLowerCase() };
  });
}

export function registerCondoFloorPlanRoutes(router: Router, deps: FloorPlanDependencies) {
  const { requireUser, requireMember } = deps;
  const shareLimit = rateLimit(30, 10 * 60_000, 'Muitas plantas compartilhadas em seguida. Aguarde alguns minutos.');
  const writeLimit = rateLimit(60, 10 * 60_000, 'Muitas ações seguidas. Aguarde um instante e tente de novo.');
  const copyLimit = rateLimit(30, 10 * 60_000, 'Muitas cópias seguidas. Aguarde um instante e tente de novo.');

  const member = async (req: Request) => {
    const user = await requireUser(req);
    const condoId = parseId(req.params.condoId, NOT_FOUND);
    const membership = await requireMember(getPool(), condoId, user.id);
    return { user, condoId, isOrganizer: membership.role === 'organizer' };
  };

  router.get('/condos/:condoId/floor-plans', asyncHandler(async (req, res) => {
    const { user, condoId, isOrganizer } = await member(req);
    res.json(await listPlans(getPool(), condoId, user.id, isOrganizer));
  }));

  router.post('/condos/:condoId/floor-plans', shareLimit, asyncHandler(async (req, res) => {
    const { user, condoId, isOrganizer } = await member(req);
    const nameProblem = floorPlanNameError(req.body?.name);
    if (nameProblem) throw new HttpError(400, nameProblem);
    const name = String(req.body.name).replace(/\s+/g, ' ').trim();
    const checked = validateFloorPlanRooms(req.body?.rooms);
    if ('error' in checked) throw new HttpError(400, checked.error);
    await withTransaction(async client => {
      // Trava o condomínio enquanto conta: dois envios ao mesmo tempo não passam do limite.
      await client.query('SELECT id FROM condos WHERE id = $1 FOR UPDATE', [condoId]);
      const counts = await client.query<{ total: number; mine: number }>(
        'SELECT count(*)::int AS total, count(*) FILTER (WHERE author_id = $2)::int AS mine FROM condo_floor_plans WHERE condo_id = $1',
        [condoId, user.id]);
      if ((counts.rows[0]?.total ?? 0) >= FLOOR_PLAN_LIMITS.perCondo)
        throw new HttpError(409, `Este condomínio já tem ${FLOOR_PLAN_LIMITS.perCondo} plantas. Peça para quem compartilhou uma parecida apagar a antiga.`, 'CONDO_FLOOR_PLAN_LIMIT');
      if ((counts.rows[0]?.mine ?? 0) >= FLOOR_PLAN_LIMITS.perAuthor)
        throw new HttpError(409, `Você já compartilhou ${FLOOR_PLAN_LIMITS.perAuthor} plantas aqui. Apague uma para compartilhar outra.`, 'CONDO_FLOOR_PLAN_LIMIT');
      await client.query(
        'INSERT INTO condo_floor_plans (id, condo_id, author_id, name, rooms, space_count) VALUES ($1, $2, $3, $4, $5::jsonb, $6)',
        [randomUUID(), condoId, user.id, name, JSON.stringify(checked.rooms), checked.spaceCount]);
    });
    captureServerEvent(user.id, 'condo_floor_plan_shared', { rooms: checked.rooms.length, spaces: checked.spaceCount });
    res.status(201).json(await listPlans(getPool(), condoId, user.id, isOrganizer));
  }));

  // Quem compartilhou apaga.
  router.delete('/condos/:condoId/floor-plans/:id', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId, isOrganizer } = await member(req);
    const id = parseId(req.params.id, PLAN_NOT_FOUND);
    const plan = await findPlan(getPool(), condoId, id);
    if (plan.author_id !== user.id) throw new HttpError(403, 'Só quem compartilhou a planta pode apagá-la.');
    await getPool().query('DELETE FROM condo_floor_plans WHERE id = $1 AND condo_id = $2', [id, condoId]);
    res.json(await listPlans(getPool(), condoId, user.id, isOrganizer));
  }));

  // Organização oculta (ou mostra de novo).
  router.post('/condos/:condoId/floor-plans/:id/visibility', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId, isOrganizer } = await member(req);
    if (!isOrganizer) throw new HttpError(403, 'Só a organização do condomínio pode ocultar uma planta.');
    const id = parseId(req.params.id, PLAN_NOT_FOUND);
    if (typeof req.body?.hidden !== 'boolean') throw new HttpError(400, 'Diga se é para ocultar ou mostrar.');
    await findPlan(getPool(), condoId, id);
    await getPool().query(
      'UPDATE condo_floor_plans SET hidden_at = CASE WHEN $2 THEN now() ELSE NULL END, hidden_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END WHERE id = $1',
      [id, req.body.hidden, user.id]);
    getLogger().info({ event: 'condo.moderation', condoId, targetType: 'floor_plan', targetId: id, hidden: req.body.hidden }, 'Planta do condomínio moderada.');
    res.json(await listPlans(getPool(), condoId, user.id, isOrganizer));
  }));

  // Copiar cômodos da planta para cômodos do próprio enxoval. Soma aos espaços que já existem; cômodo trancado recusa
  // o pedido inteiro (nada é copiado) para o app abrir o convite aos planos.
  router.post('/condos/:condoId/floor-plans/:id/copy', copyLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const id = parseId(req.params.id, PLAN_NOT_FOUND);
    const plan = await findPlan(getPool(), condoId, id);
    if (plan.hidden_at && plan.author_id !== user.id) throw new HttpError(404, PLAN_NOT_FOUND);
    const rooms = storedRooms(plan.rooms);
    const enxovalId = parseId(req.body?.enxovalId, 'Enxoval não encontrado.');
    const targets = parseTargets(req.body?.targets, rooms.length);

    const response = await withTransaction(async client => {
      const membership = await client.query('SELECT 1 FROM enxoval_members WHERE enxoval_id = $1 AND user_id = $2', [enxovalId, user.id]);
      if (!membership.rows[0]) throw new HttpError(404, 'Enxoval não encontrado.');
      const ids = [...new Set(targets.map(target => target.categoryId))];
      const categories = await client.query<{ id: string }>(
        'SELECT id FROM categories WHERE enxoval_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE', [enxovalId, ids]);
      if (categories.rows.length !== ids.length) throw new HttpError(404, 'Ambiente não encontrado.');
      const access = await loadRoomAccess(client, enxovalId);
      if (ids.some(categoryId => isRoomLocked(access, categoryId))) throw lockedRoomError();

      const results: FloorPlanCopyResult[] = [];
      for (const target of targets) {
        const existing = await client.query<{ kind: SpaceKind; name: string }>(
          'SELECT kind, name FROM room_spaces WHERE category_id = $1', [target.categoryId]);
        const merge = mergeFloorPlanSpaces(existing.rows, rooms[target.room].spaces);
        for (const space of merge.toAdd) {
          await client.query(`
            INSERT INTO room_spaces (id, enxoval_id, category_id, kind, name, width_cm, depth_cm, height_cm, sort_order, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
              COALESCE((SELECT max(sort_order) + 1 FROM room_spaces WHERE category_id = $3), 0), $9)
          `, [randomUUID(), enxovalId, target.categoryId, space.kind, space.name, space.widthCm, space.depthCm, space.heightCm, user.id]);
        }
        results.push({
          room: target.room,
          categoryId: target.categoryId,
          added: merge.toAdd.length,
          skippedSameName: merge.skippedSameName,
          skippedRoom: merge.skippedRoom,
          skippedLimit: merge.skippedLimit,
        });
      }
      const added = results.reduce((sum, entry) => sum + entry.added, 0);
      const skipped = results.reduce((sum, entry) => sum + entry.skippedSameName + entry.skippedRoom + entry.skippedLimit, 0);
      return { results, added, skipped } satisfies FloorPlanCopyResponse;
    });
    captureServerEvent(user.id, 'condo_floor_plan_copied', { rooms: targets.length, spaces_added: response.added, spaces_skipped: response.skipped });
    res.json(response);
  }));
}
