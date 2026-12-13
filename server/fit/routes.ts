// Rotas do "Cabe no meu apê": espaços medidos de cada ambiente, medidas dos itens e leitura de medidas por link.
// Toda rota confere que a pessoa participa do enxoval (404 para quem não participa, como o resto da API).
// O aviso de "não cabe" é calculado no app (shared/fit.ts): o servidor guarda e valida as medidas, nunca bloqueia o item.
import { randomUUID } from 'node:crypto';
import type { Request, Router } from 'express';
import { getPool, withTransaction, type Queryable } from '../database.ts';
import { asyncHandler, HttpError, rateLimit } from '../security.ts';
import { effectivePlanSql } from '../freemium.ts';
import { captureServerEvent } from '../productAnalytics.ts';
import { getLogger } from '../logger.ts';
import { isAccountPlan, type AccountPlan } from '../../src/plans.ts';
import type { AuthUser } from '../../src/types.ts';
import {
  DIMENSIONS,
  MAX_SPACE_NAME_LENGTH,
  MAX_SPACES_PER_ROOM,
  MEASURE_READS_DAILY,
  MEASUREMENT_SOURCES,
  dimensionKey,
  hasAnyDimension,
  isSpaceKind,
  parseLengthCm,
  type Dimensions,
  type FitData,
  type ItemMeasurement,
  type MeasureReading,
  type MeasurementSource,
  type PortableSpace,
  type RoomSpace,
  type RoomSpacesExport,
  type SpaceKind,
} from '../../shared/fit.ts';
import { normalizeProductUrl, ScrapeError, scrapeProduct } from '../services/productScraper.ts';
import { recallMeasureText } from './measureTextCache.ts';
import { getMeasureModel, isMeasureReaderConfigured, MEASURE_MODEL_ID, readMeasurementsWithModel } from './reader.ts';

export interface FitDependencies {
  requireUser: (req: Request) => Promise<AuthUser>;
  /**
   * Opcional: recusa mexer nas medidas de um ambiente que o plano não deixa editar (ex.: cômodo com cadeado no gratuito).
   * Deve lançar `HttpError` quando não puder.
   */
  assertCategoryEditable?: (queryable: Queryable, userId: string, categoryId: string) => Promise<void>;
}

const DAY_SQL = `(now() AT TIME ZONE 'America/Sao_Paulo')::date`;

interface SpaceRow {
  id: string;
  category_id: string;
  kind: SpaceKind;
  name: string;
  width_cm: string | null;
  depth_cm: string | null;
  height_cm: string | null;
  sort_order: number;
}

const numberOrNull = (value: string | number | null) => (value === null ? null : Number(value));

function toSpace(row: SpaceRow): RoomSpace {
  return {
    id: row.id,
    categoryId: row.category_id,
    kind: row.kind,
    name: row.name,
    widthCm: numberOrNull(row.width_cm),
    depthCm: numberOrNull(row.depth_cm),
    heightCm: numberOrNull(row.height_cm),
    sortOrder: row.sort_order,
  };
}

const SPACE_COLUMNS = 'id, category_id, kind, name, width_cm, depth_cm, height_cm, sort_order';

async function requireMember(queryable: Queryable, userId: string, enxovalId: string) {
  const result = await queryable.query('SELECT 1 FROM enxoval_members WHERE enxoval_id = $1 AND user_id = $2', [enxovalId, userId]);
  if (!result.rows[0]) throw new HttpError(404, 'Enxoval não encontrado.');
}

async function requireCategory(queryable: Queryable, userId: string, categoryId: string) {
  const result = await queryable.query<{ enxoval_id: string }>(`
    SELECT c.enxoval_id FROM categories c
    JOIN enxoval_members em ON em.enxoval_id = c.enxoval_id AND em.user_id = $2
    WHERE c.id = $1
  `, [categoryId, userId]);
  if (!result.rows[0]) throw new HttpError(404, 'Ambiente não encontrado.');
  return result.rows[0].enxoval_id;
}

async function requireSpace(queryable: Queryable, userId: string, spaceId: string) {
  const result = await queryable.query<SpaceRow & { enxoval_id: string }>(`
    SELECT s.${SPACE_COLUMNS.split(', ').join(', s.')}, s.enxoval_id FROM room_spaces s
    JOIN enxoval_members em ON em.enxoval_id = s.enxoval_id AND em.user_id = $2
    WHERE s.id = $1
  `, [spaceId, userId]);
  if (!result.rows[0]) throw new HttpError(404, 'Espaço não encontrado.');
  return result.rows[0];
}

async function requireItem(queryable: Queryable, userId: string, itemId: string) {
  const result = await queryable.query<{ category_id: string; enxoval_id: string }>(`
    SELECT i.category_id, i.enxoval_id FROM items i
    JOIN enxoval_members em ON em.enxoval_id = i.enxoval_id AND em.user_id = $2
    WHERE i.id = $1
  `, [itemId, userId]);
  if (!result.rows[0]) throw new HttpError(404, 'Item não encontrado.');
  return result.rows[0];
}

/** UUID malformado vira 404 em vez de erro do banco. */
function idParam(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw new HttpError(404, `${label} não encontrado.`);
  return value;
}

function lengthField(value: unknown, label: string): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') throw new HttpError(400, `${label}: medida inválida.`);
  if (typeof value === 'string' && value.length > 30) throw new HttpError(400, `${label}: medida inválida.`);
  const parsed = parseLengthCm(value);
  if ("error" in parsed) throw new HttpError(400, `${label}: ${parsed.error}`);
  return parsed.value;
}

const LABEL: Record<keyof Dimensions, string> = { widthCm: 'Largura', heightCm: 'Altura', depthCm: 'Profundidade' };

function parseDimensionsInput(body: Record<string, unknown>) {
  const result: Partial<Dimensions> = {};
  for (const dimension of DIMENSIONS) {
    const key = dimensionKey(dimension);
    const value = lengthField(body[key], LABEL[key]);
    if (value !== undefined) result[key] = value;
  }
  return result;
}

interface SpaceInput extends Partial<Dimensions> {
  kind?: SpaceKind;
  name?: string;
}

function parseSpaceInput(raw: unknown): SpaceInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'Dados do espaço inválidos.');
  const body = raw as Record<string, unknown>;
  const input: SpaceInput = parseDimensionsInput(body);
  if (body.kind !== undefined) {
    if (!isSpaceKind(body.kind)) throw new HttpError(400, 'Tipo de espaço inválido.');
    input.kind = body.kind;
  }
  if (body.name !== undefined && body.name !== null) {
    if (typeof body.name !== 'string') throw new HttpError(400, 'Nome do espaço inválido.');
    // Texto simples: sem quebras nem caracteres de controle; o app nunca interpreta como HTML.
    const name = body.name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (name.length > MAX_SPACE_NAME_LENGTH) throw new HttpError(400, `O nome do espaço pode ter no máximo ${MAX_SPACE_NAME_LENGTH} caracteres.`);
    input.name = name;
  }
  return input;
}

const DEFAULT_NAME: Record<SpaceKind, string> = { comodo: 'Cômodo', nicho: 'Nicho', porta: 'Porta' };

/** O que cada tipo precisa para comparar: porta, largura e altura; cômodo e nicho, ao menos uma medida. */
function assertComparable(space: PortableSpace) {
  if (space.kind === 'porta' && (space.widthCm === null || space.heightCm === null))
    throw new HttpError(400, 'Para a porta, anote a largura e a altura da passagem.');
  if (!hasAnyDimension(space)) throw new HttpError(400, 'Anote pelo menos uma medida.');
}

function completeSpace(input: SpaceInput, current?: PortableSpace): PortableSpace {
  const kind = input.kind ?? current?.kind;
  if (!kind) throw new HttpError(400, 'Escolha o tipo do espaço.');
  const space: PortableSpace = {
    kind,
    name: (input.name ?? current?.name ?? '') || DEFAULT_NAME[kind],
    widthCm: input.widthCm !== undefined ? input.widthCm : current?.widthCm ?? null,
    depthCm: input.depthCm !== undefined ? input.depthCm : current?.depthCm ?? null,
    heightCm: input.heightCm !== undefined ? input.heightCm : current?.heightCm ?? null,
  };
  // Porta não tem profundidade que importe para passar.
  if (space.kind === 'porta') space.depthCm = null;
  assertComparable(space);
  return space;
}

async function countSpaces(queryable: Queryable, categoryId: string) {
  const result = await queryable.query<{ total: number; rooms: number }>(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE kind = 'comodo')::int AS rooms FROM room_spaces WHERE category_id = $1`,
    [categoryId],
  );
  return result.rows[0];
}

const ROOM_TWICE = 'Este ambiente já tem as medidas do cômodo. Edite as que estão lá.';
const TOO_MANY = `Cada ambiente guarda até ${MAX_SPACES_PER_ROOM} espaços medidos.`;

async function insertSpace(queryable: Queryable, enxovalId: string, categoryId: string, userId: string, space: PortableSpace) {
  const result = await queryable.query<SpaceRow>(`
    INSERT INTO room_spaces (id, enxoval_id, category_id, kind, name, width_cm, depth_cm, height_cm, sort_order, created_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
      COALESCE((SELECT max(sort_order) + 1 FROM room_spaces WHERE category_id = $3), 0), $9)
    RETURNING ${SPACE_COLUMNS}
  `, [randomUUID(), enxovalId, categoryId, space.kind, space.name, space.widthCm, space.depthCm, space.heightCm, userId]);
  return toSpace(result.rows[0]);
}

function asPlan(value: unknown): AccountPlan {
  return isAccountPlan(value) ? value : 'free';
}

async function ownerPlan(queryable: Queryable, enxovalId: string) {
  const result = await queryable.query<{ plan: string }>(
    `SELECT ${effectivePlanSql('u')} AS plan FROM enxovais e JOIN users u ON u.id = e.owner_id WHERE e.id = $1`,
    [enxovalId],
  );
  return asPlan(result.rows[0]?.plan);
}

export function measureReadLimit(plan: AccountPlan) {
  return plan === 'free' ? MEASURE_READS_DAILY.free : MEASURE_READS_DAILY.paid;
}

async function reserveRead(queryable: Queryable, userId: string, limit: number) {
  const result = await queryable.query<{ requests: number }>(`
    INSERT INTO measure_reads_daily (user_id, day, requests) VALUES ($1, ${DAY_SQL}, 1)
    ON CONFLICT (user_id, day) DO UPDATE SET requests = measure_reads_daily.requests + 1, updated_at = now()
      WHERE measure_reads_daily.requests < $2
    RETURNING requests
  `, [userId, limit]);
  return result.rows[0]?.requests ?? null;
}

async function refundRead(queryable: Queryable, userId: string) {
  await queryable.query(
    `UPDATE measure_reads_daily SET requests = GREATEST(requests - 1, 0), updated_at = now() WHERE user_id = $1 AND day = ${DAY_SQL}`,
    [userId],
  );
}

export function registerFitRoutes(router: Router, deps: FitDependencies) {
  const { requireUser, assertCategoryEditable } = deps;
  const writes = rateLimit(120, 60_000, 'Muitas alterações seguidas. Aguarde um instante.');
  const reads = rateLimit(20, 60_000, 'Muitas leituras de medidas seguidas. Aguarde um instante.');
  const editable = async (queryable: Queryable, userId: string, categoryId: string) => {
    if (assertCategoryEditable) await assertCategoryEditable(queryable, userId, categoryId);
  };

  // Tudo de uma vez: espaços de todos os ambientes e medidas de todos os itens do enxoval.
  router.get('/enxovais/:id/fit', asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const enxovalId = idParam(req.params.id, 'Enxoval');
    const pool = getPool();
    await requireMember(pool, user.id, enxovalId);
    const [spaces, measurements] = await Promise.all([
      pool.query<SpaceRow>(`SELECT ${SPACE_COLUMNS} FROM room_spaces WHERE enxoval_id = $1 ORDER BY category_id, sort_order, created_at`, [enxovalId]),
      pool.query<{ item_id: string; width_cm: string | null; height_cm: string | null; depth_cm: string | null; space_id: string | null; source: MeasurementSource }>(`
        SELECT m.item_id, m.width_cm, m.height_cm, m.depth_cm, m.source,
          CASE WHEN s.category_id = i.category_id THEN m.space_id END AS space_id
        FROM item_measurements m
        JOIN items i ON i.id = m.item_id
        LEFT JOIN room_spaces s ON s.id = m.space_id
        WHERE i.enxoval_id = $1
      `, [enxovalId]),
    ]);
    const data: FitData = {
      spaces: spaces.rows.map(toSpace),
      measurements: measurements.rows.map(row => ({
        itemId: row.item_id,
        widthCm: numberOrNull(row.width_cm),
        heightCm: numberOrNull(row.height_cm),
        depthCm: numberOrNull(row.depth_cm),
        spaceId: row.space_id,
        source: row.source,
      })),
    };
    res.json(data);
  }));

  router.post('/categories/:id/spaces', writes, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const categoryId = idParam(req.params.id, 'Ambiente');
    const input = parseSpaceInput(req.body);
    const space = completeSpace(input);
    const saved = await withTransaction(async client => {
      const enxovalId = await requireCategory(client, user.id, categoryId);
      await editable(client, user.id, categoryId);
      // Trava o ambiente para a contagem não passar do limite com dois pedidos ao mesmo tempo.
      await client.query('SELECT id FROM categories WHERE id = $1 FOR UPDATE', [categoryId]);
      const counts = await countSpaces(client, categoryId);
      if (counts.total >= MAX_SPACES_PER_ROOM) throw new HttpError(400, TOO_MANY);
      if (space.kind === 'comodo' && counts.rooms > 0) throw new HttpError(409, ROOM_TWICE);
      return insertSpace(client, enxovalId, categoryId, user.id, space);
    });
    res.status(201).json(saved);
  }));

  router.patch('/spaces/:id', writes, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const spaceId = idParam(req.params.id, 'Espaço');
    const input = parseSpaceInput(req.body);
    const saved = await withTransaction(async client => {
      const current = await requireSpace(client, user.id, spaceId);
      await editable(client, user.id, current.category_id);
      const space = completeSpace(input, toSpace(current));
      if (space.kind === 'comodo' && current.kind !== 'comodo') {
        const counts = await countSpaces(client, current.category_id);
        if (counts.rooms > 0) throw new HttpError(409, ROOM_TWICE);
      }
      const result = await client.query<SpaceRow>(`
        UPDATE room_spaces SET kind = $2, name = $3, width_cm = $4, depth_cm = $5, height_cm = $6, updated_at = now()
        WHERE id = $1 RETURNING ${SPACE_COLUMNS}
      `, [spaceId, space.kind, space.name, space.widthCm, space.depthCm, space.heightCm]);
      // Porta não é lugar de item: quem apontava para ela fica sem lugar.
      if (space.kind === 'porta') await client.query('UPDATE item_measurements SET space_id = NULL WHERE space_id = $1', [spaceId]);
      return toSpace(result.rows[0]);
    });
    res.json(saved);
  }));

  router.delete('/spaces/:id', writes, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const spaceId = idParam(req.params.id, 'Espaço');
    const pool = getPool();
    const current = await requireSpace(pool, user.id, spaceId);
    await editable(pool, user.id, current.category_id);
    await pool.query('DELETE FROM room_spaces WHERE id = $1', [spaceId]);
    res.status(204).end();
  }));

  // Formato portátil (sem ids): para copiar as medidas da mesma planta para outro ambiente ou outro enxoval.
  router.get('/categories/:id/spaces/export', asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const categoryId = idParam(req.params.id, 'Ambiente');
    const pool = getPool();
    await requireCategory(pool, user.id, categoryId);
    const result = await pool.query<SpaceRow>(`SELECT ${SPACE_COLUMNS} FROM room_spaces WHERE category_id = $1 ORDER BY sort_order, created_at`, [categoryId]);
    res.json(exportSpaces(result.rows.map(toSpace)));
  }));

  router.post('/categories/:id/spaces/import', writes, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const categoryId = idParam(req.params.id, 'Ambiente');
    const mode = req.body?.mode === 'replace' ? 'replace' : 'append';
    const raw = req.body?.spaces;
    if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Nenhum espaço para copiar.');
    if (raw.length > MAX_SPACES_PER_ROOM) throw new HttpError(400, TOO_MANY);
    const incoming = raw.map(entry => completeSpace(parseSpaceInput(entry)));
    const saved = await withTransaction(async client => {
      const enxovalId = await requireCategory(client, user.id, categoryId);
      await editable(client, user.id, categoryId);
      await client.query('SELECT id FROM categories WHERE id = $1 FOR UPDATE', [categoryId]);
      if (mode === 'replace') await client.query('DELETE FROM room_spaces WHERE category_id = $1', [categoryId]);
      const counts = await countSpaces(client, categoryId);
      if (counts.total + incoming.length > MAX_SPACES_PER_ROOM) throw new HttpError(400, TOO_MANY);
      if (incoming.filter(space => space.kind === 'comodo').length + counts.rooms > 1) throw new HttpError(409, ROOM_TWICE);
      const spaces: RoomSpace[] = [];
      for (const space of incoming) spaces.push(await insertSpace(client, enxovalId, categoryId, user.id, space));
      return spaces;
    });
    res.status(201).json({ spaces: saved });
  }));

  router.put('/items/:id/measurements', writes, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const itemId = idParam(req.params.id, 'Item');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const parsed = parseDimensionsInput(body);
    const dimensions: Dimensions = { widthCm: parsed.widthCm ?? null, heightCm: parsed.heightCm ?? null, depthCm: parsed.depthCm ?? null };
    const source: MeasurementSource = (MEASUREMENT_SOURCES as readonly unknown[]).includes(body.source) ? body.source as MeasurementSource : 'manual';
    const spaceId = body.spaceId === undefined || body.spaceId === null || body.spaceId === '' ? null : idParam(body.spaceId, 'Espaço');
    const pool = getPool();
    const item = await requireItem(pool, user.id, itemId);
    await editable(pool, user.id, item.category_id);
    if (spaceId) {
      const space = await pool.query<{ kind: SpaceKind }>('SELECT kind FROM room_spaces WHERE id = $1 AND category_id = $2', [spaceId, item.category_id]);
      if (!space.rows[0]) throw new HttpError(400, 'Escolha um espaço do mesmo ambiente do item.');
      if (space.rows[0].kind === 'porta') throw new HttpError(400, 'A porta é por onde o item passa, não onde ele fica.');
    }
    if (!hasAnyDimension(dimensions) && !spaceId) {
      await pool.query('DELETE FROM item_measurements WHERE item_id = $1', [itemId]);
      res.json({ measurement: null });
      return;
    }
    await pool.query(`
      INSERT INTO item_measurements (item_id, width_cm, height_cm, depth_cm, space_id, source)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (item_id) DO UPDATE SET width_cm = $2, height_cm = $3, depth_cm = $4, space_id = $5, source = $6, updated_at = now()
    `, [itemId, dimensions.widthCm, dimensions.heightCm, dimensions.depthCm, spaceId, source]);
    const measurement: ItemMeasurement = { itemId, ...dimensions, spaceId, source };
    res.json({ measurement });
  }));

  // Leitura com IA, só quando a ficha da loja não trouxe medidas. A ficha (sem IA) já vem em POST /products/extract.
  router.post('/products/measurements', reads, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const enxovalId = idParam(req.body?.enxovalId, 'Enxoval');
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const productName = typeof req.body?.name === 'string' ? req.body.name.slice(0, 200) : null;
    let url: string;
    try {
      url = normalizeProductUrl(rawUrl);
    } catch (err) {
      if (err instanceof ScrapeError) throw new HttpError(400, err.message);
      throw err;
    }
    const pool = getPool();
    await requireMember(pool, user.id, enxovalId);
    const reply = (reading: MeasureReading) => res.json(reading);
    const none = (reason: MeasureReading['reason'], remainingToday: number | null = null): MeasureReading =>
      ({ dimensions: null, source: null, sourceText: null, reason, remainingToday });

    let text = recallMeasureText(url);
    if (!text) {
      // O trecho expirou (ou a leitura foi em outro processo): lê de novo, sem o desbloqueador pago.
      try {
        const preview = await scrapeProduct(url, { unlocker: false });
        if (preview.dimensions) {
          reply({ dimensions: preview.dimensions, source: 'loja', sourceText: preview.dimensionsSource ?? null });
          return;
        }
      } catch {
        reply(none('unreadable'));
        return;
      }
      text = recallMeasureText(url);
    }
    if (!text) {
      reply(none('not_found'));
      return;
    }
    const model = isMeasureReaderConfigured() ? getMeasureModel() : null;
    if (!model) {
      reply(none('unavailable'));
      return;
    }

    const plan = await ownerPlan(pool, enxovalId);
    const limit = measureReadLimit(plan);
    const used = await reserveRead(pool, user.id, limit);
    const remaining = (count: number) => (plan === 'free' ? Math.max(limit - count, 0) : null);
    if (used === null) {
      captureServerEvent(user.id, 'measure_read', { outcome: 'limit', plan });
      reply(none('limit', remaining(limit)));
      return;
    }

    const started = Date.now();
    try {
      const result = await readMeasurementsWithModel(model, text, productName);
      await pool.query(`
        UPDATE measure_reads_daily SET input_tokens = input_tokens + $2, output_tokens = output_tokens + $3,
          cost_micros = cost_micros + $4, found = found + $5, updated_at = now()
        WHERE user_id = $1 AND day = ${DAY_SQL}
      `, [user.id, result.usage.inputTokens, result.usage.outputTokens, Math.round(result.usage.costMicros), result.dimensions ? 1 : 0])
        .catch(err => getLogger().warn({ event: 'fit.read.usage_failed', err }, 'Measure read usage write failed.'));
      // Sem texto da página nem medidas: só o necessário para custo e qualidade.
      captureServerEvent(user.id, 'measure_read', {
        outcome: result.dimensions ? 'found' : 'not_found',
        plan,
        model: MEASURE_MODEL_ID,
        input_tokens: result.usage.inputTokens,
        output_tokens: result.usage.outputTokens,
        cost_usd: Number((result.usage.costMicros / 1_000_000).toFixed(6)),
        latency_ms: Date.now() - started,
      });
      reply(result.dimensions
        ? { dimensions: result.dimensions, source: 'ia', sourceText: result.sourceText, remainingToday: remaining(used) }
        : none('not_found', remaining(used)));
    } catch (err) {
      await refundRead(pool, user.id).catch(() => {});
      getLogger().warn({ event: 'fit.read.failed', err }, 'Measure read failed.');
      captureServerEvent(user.id, 'measure_read', { outcome: 'error', plan, latency_ms: Date.now() - started });
      reply(none('unavailable', remaining(used - 1)));
    }
  }));
}

/** Espaços sem identidade, prontos para colar em outro ambiente (POST /categories/:id/spaces/import). */
export function exportSpaces(spaces: RoomSpace[]): RoomSpacesExport {
  return {
    version: 1,
    spaces: spaces.map(({ kind, name, widthCm, depthCm, heightCm }) => ({ kind, name, widthCm, depthCm, heightCm })),
  };
}
