// "Da assinatura à chave": previsão das chaves e etapas da entrega, dentro do Planejamento.
//   GET    /api/enxovais/:id/handover                  estado (cria as etapas do catálogo na primeira leitura com data)
//   PUT    /api/enxovais/:id/handover                  previsão das chaves e "comprei na planta" (só quem criou o enxoval)
//   POST   /api/enxovais/:id/handover/steps            etapa própria (título e mês)
//   PATCH  /api/enxovais/:id/handover/steps/:stepId    feita, escondida, mês à mão, título (etapa própria)
// Etapas são de todo mundo que mora junto; a previsão segue a regra da data da mudança (só o dono).
import type { Request, Router } from 'express';
import { getPool, type Queryable } from '../database.ts';
import { asyncHandler, HttpError, rateLimit } from '../security.ts';
import type { AuthUser } from '../../src/types.ts';
import {
  HANDOVER_CUSTOM_STEPS_MAX,
  HANDOVER_STEP_KEYS,
  HANDOVER_TITLE_MAX,
  handoverCatalogStep,
  isAcceptedKeysDate,
  isAcceptedStepMonth,
  normalizeStepTitle,
  type HandoverState,
  type HandoverStepRecord
} from '../../shared/handover.ts';

export interface HandoverDependencies {
  requireUser: (req: Request) => Promise<AuthUser>;
  requireEnxovalMember: (queryable: Queryable, userId: string, enxovalId: string) => Promise<'owner' | 'editor'>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireId(value: string, message: string) {
  if (!UUID.test(value)) throw new HttpError(404, message);
  return value;
}

function body(req: Request) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw new HttpError(400, 'Dados inválidos.');
  return req.body as Record<string, unknown>;
}

const has = (input: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(input, key);

interface StepRow {
  id: string;
  step_key: string | null;
  title: string | null;
  month_override: string | null;
  done_at: Date | null;
  hidden: boolean;
  created_at: Date;
}

const STEP_COLUMNS = `id, step_key, title, to_char(month_override, 'YYYY-MM') AS month_override, done_at, hidden, created_at`;

function mapStep(row: StepRow): HandoverStepRecord {
  return {
    id: row.id,
    key: row.step_key,
    title: row.title,
    monthOverride: row.month_override,
    doneAt: row.done_at ? row.done_at.toISOString() : null,
    hidden: row.hidden,
    createdAt: row.created_at.toISOString()
  };
}

/** Etapas do catálogo que ainda não existem neste enxoval (também as que entrarem no catálogo depois). */
async function ensureCatalogSteps(queryable: Queryable, enxovalId: string, userId: string) {
  await queryable.query(`
    INSERT INTO handover_steps (enxoval_id, step_key, created_by)
    SELECT $1, key, $3 FROM unnest($2::text[]) AS key
    ON CONFLICT (enxoval_id, step_key) WHERE step_key IS NOT NULL DO NOTHING
  `, [enxovalId, HANDOVER_STEP_KEYS, userId]);
}

async function loadState(queryable: Queryable, enxovalId: string, userId: string, role: 'owner' | 'editor'): Promise<HandoverState> {
  const base = await queryable.query<{ move_date: string | null; keys_expected_on: string | null; off_plan: boolean | null }>(`
    SELECT to_char(e.move_date, 'YYYY-MM-DD') AS move_date,
           to_char(h.keys_expected_on, 'YYYY-MM-DD') AS keys_expected_on, h.off_plan
    FROM enxovais e LEFT JOIN enxoval_handover h ON h.enxoval_id = e.id
    WHERE e.id = $1
  `, [enxovalId]);
  const row = base.rows[0];
  if (!row) throw new HttpError(404, 'Enxoval não encontrado.');
  // Criação preguiçosa: as etapas só existem quando há uma data para ancorá-las.
  if (row.keys_expected_on || row.move_date) {
    const present = await queryable.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM handover_steps WHERE enxoval_id = $1 AND step_key IS NOT NULL', [enxovalId]);
    if ((present.rows[0]?.total ?? 0) < HANDOVER_STEP_KEYS.length) await ensureCatalogSteps(queryable, enxovalId, userId);
  }
  const steps = await queryable.query<StepRow>(
    `SELECT ${STEP_COLUMNS} FROM handover_steps WHERE enxoval_id = $1 ORDER BY created_at ASC, id ASC`, [enxovalId]);
  return {
    keysExpectedOn: row.keys_expected_on,
    offPlan: row.off_plan,
    moveDate: row.move_date,
    canEditDate: role === 'owner',
    // Etapa de catálogo que saiu do catálogo não aparece mais.
    steps: steps.rows.map(mapStep).filter(step => step.key === null || Boolean(handoverCatalogStep(step.key)))
  };
}

export function registerHandoverRoutes(router: Router, deps: HandoverDependencies) {
  const { requireUser, requireEnxovalMember } = deps;
  const writes = rateLimit(60, 60_000, 'Muitas alterações seguidas. Aguarde um instante e tente de novo.');

  async function member(req: Request) {
    const user = await requireUser(req);
    const enxovalId = requireId(req.params.id, 'Enxoval não encontrado.');
    const role = await requireEnxovalMember(getPool(), user.id, enxovalId);
    return { user, enxovalId, role };
  }

  router.get('/enxovais/:id/handover', asyncHandler(async (req, res) => {
    const { user, enxovalId, role } = await member(req);
    res.json(await loadState(getPool(), enxovalId, user.id, role));
  }));

  router.put('/enxovais/:id/handover', writes, asyncHandler(async (req, res) => {
    const { user, enxovalId, role } = await member(req);
    const input = body(req);
    if (role !== 'owner') throw new HttpError(403, 'Só quem criou o enxoval muda a previsão das chaves.');
    if (!has(input, 'keysExpectedOn') && !has(input, 'offPlan')) throw new HttpError(400, 'Nenhuma alteração enviada.');
    const keys = input.keysExpectedOn;
    if (has(input, 'keysExpectedOn') && keys !== null && !isAcceptedKeysDate(keys)) {
      throw new HttpError(400, 'Previsão das chaves inválida. Informe o mês e o ano.');
    }
    const offPlan = input.offPlan;
    if (has(input, 'offPlan') && offPlan !== null && typeof offPlan !== 'boolean') throw new HttpError(400, 'Informe se a compra foi na planta.');
    await getPool().query(`
      INSERT INTO enxoval_handover (enxoval_id, keys_expected_on, off_plan)
      VALUES ($1, $2, $3)
      ON CONFLICT (enxoval_id) DO UPDATE SET
        keys_expected_on = CASE WHEN $4 THEN EXCLUDED.keys_expected_on ELSE enxoval_handover.keys_expected_on END,
        off_plan = CASE WHEN $5 THEN EXCLUDED.off_plan ELSE enxoval_handover.off_plan END,
        updated_at = now()
    `, [enxovalId, has(input, 'keysExpectedOn') ? keys : null, has(input, 'offPlan') ? offPlan : null,
      has(input, 'keysExpectedOn'), has(input, 'offPlan')]);
    res.json(await loadState(getPool(), enxovalId, user.id, role));
  }));

  router.post('/enxovais/:id/handover/steps', writes, asyncHandler(async (req, res) => {
    const { user, enxovalId } = await member(req);
    const input = body(req);
    const title = normalizeStepTitle(input.title);
    if (!title) throw new HttpError(400, `Dê um nome à etapa, com até ${HANDOVER_TITLE_MAX} caracteres.`);
    if (!isAcceptedStepMonth(input.month)) throw new HttpError(400, 'Escolha o mês da etapa.');
    const pool = getPool();
    // Conta e insere numa única instrução: dois pedidos ao mesmo tempo não passam do teto.
    const inserted = await pool.query<StepRow>(`
      INSERT INTO handover_steps (enxoval_id, title, month_override, created_by)
      SELECT $1, $2, ($3::text || '-01')::date, $4
      WHERE (SELECT COUNT(*) FROM handover_steps WHERE enxoval_id = $1 AND step_key IS NULL) < $5
      RETURNING ${STEP_COLUMNS}
    `, [enxovalId, title, input.month, user.id, HANDOVER_CUSTOM_STEPS_MAX]);
    if (!inserted.rows[0]) {
      throw new HttpError(400, `Você já criou ${HANDOVER_CUSTOM_STEPS_MAX} etapas próprias. Esconda uma que não faz mais sentido para criar outra.`);
    }
    res.status(201).json(mapStep(inserted.rows[0]));
  }));

  router.patch('/enxovais/:id/handover/steps/:stepId', writes, asyncHandler(async (req, res) => {
    const { enxovalId } = await member(req);
    const stepId = requireId(req.params.stepId, 'Etapa não encontrada.');
    const input = body(req);
    const current = await getPool().query<StepRow>(
      `SELECT ${STEP_COLUMNS} FROM handover_steps WHERE id = $1 AND enxoval_id = $2`, [stepId, enxovalId]);
    const step = current.rows[0];
    if (!step) throw new HttpError(404, 'Etapa não encontrada.');

    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (sql: string, value: unknown) => { values.push(value); sets.push(sql.replace('?', `$${values.length}`)); };
    if (has(input, 'done')) {
      if (typeof input.done !== 'boolean') throw new HttpError(400, 'Informe se a etapa foi feita.');
      // Marcar de novo não troca a data em que foi feita.
      sets.push(input.done ? 'done_at = COALESCE(done_at, now())' : 'done_at = NULL');
    }
    if (has(input, 'hidden')) {
      if (typeof input.hidden !== 'boolean') throw new HttpError(400, 'Informe se a etapa fica escondida.');
      set('hidden = ?', input.hidden);
    }
    if (has(input, 'month')) {
      if (input.month === null) {
        if (step.step_key === null) throw new HttpError(400, 'Etapa própria precisa de um mês.');
        sets.push('month_override = NULL');
      } else if (isAcceptedStepMonth(input.month)) {
        set(`month_override = (?::text || '-01')::date`, input.month);
      } else {
        throw new HttpError(400, 'Mês da etapa inválido.');
      }
    }
    if (has(input, 'title')) {
      if (step.step_key !== null) throw new HttpError(400, 'As etapas sugeridas mantêm o nome; crie uma etapa própria.');
      const title = normalizeStepTitle(input.title);
      if (!title) throw new HttpError(400, `Dê um nome à etapa, com até ${HANDOVER_TITLE_MAX} caracteres.`);
      set('title = ?', title);
    }
    if (sets.length === 0) throw new HttpError(400, 'Nenhuma alteração enviada.');
    values.push(stepId, enxovalId);
    const updated = await getPool().query<StepRow>(`
      UPDATE handover_steps SET ${sets.join(', ')}, updated_at = now()
      WHERE id = $${values.length - 1} AND enxoval_id = $${values.length}
      RETURNING ${STEP_COLUMNS}
    `, values);
    if (!updated.rows[0]) throw new HttpError(404, 'Etapa não encontrada.');
    res.json(mapStep(updated.rows[0]));
  }));
}
