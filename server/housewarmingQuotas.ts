// Chá com cotas: um presente grande dividido em cotas, pagas por Pix direto para a chave dos moradores.
// O Casa Mia não recebe nem confirma o dinheiro: guarda só a reserva (quem, quantas cotas, quanto e o recado).
//
// Moradores (só quem criou o enxoval, plano pago, como o resto do Chá):
//   PUT    /api/enxovais/:id/housewarming/quotas/:itemId   { count } ou { valueCents }
//   DELETE /api/enxovais/:id/housewarming/quotas/:itemId
// Convidados (sem conta, página pública):
//   POST   /api/public/housewarming/:slug/quotas            { requestId, itemId, quotas, name, email, message }
//
// Concorrência: toda escrita pública trava a linha do Chá (FOR UPDATE) e depois a do item, então duas pessoas não
// levam a última cota ao mesmo tempo. A divisão não muda depois da primeira reserva de cota: para mudar, os moradores
// liberam as reservas antes (quem já pagou por Pix nunca vê o valor mudar).
import type { Request, Router } from 'express';
import { withTransaction, type Queryable } from './database.ts';
import { asyncHandler, HttpError, rateLimit } from './security.ts';
import { housewarmingPixPayload } from './housewarmingPix.ts';
import { captureServerEvent } from './productAnalytics.ts';
import type { AuthUser } from '../src/types.ts';
import type { HousewarmingPix } from '../src/housewarming.ts';
import {
  QUOTA_LIMITS,
  quotaAmountCents,
  quotaPlanFromCount,
  quotaPlanFromValue,
  type HousewarmingQuotaSummary,
  type QuotaPlan,
  type QuotaReservationResult,
} from '../src/housewarmingQuotas.ts';

interface PublicListRow {
  id: string;
  enxoval_id: string;
  pix_key: string | null;
}

export interface PublicQuotaHelpers {
  uuid: (value: unknown) => string;
  publicList: (db: Queryable, key: string, lock?: boolean) => Promise<PublicListRow>;
  pixOf: (row: never) => HousewarmingPix | null;
  guestInput: (body: Record<string, unknown>, reservation: boolean) => { requestId: string; name: string; message: string; email: string };
  publicConflict: (error: unknown) => never;
}

export interface QuotaManagementHelpers {
  uuid: (value: unknown) => string;
  authorize: (req: Request, db: Queryable, owner?: boolean, requirePaid?: boolean) => Promise<{ id: string; user: AuthUser; plan: string }>;
  management: (db: Queryable, enxovalId: string) => Promise<unknown>;
}

interface SplitRow {
  item_id: string;
  item_name: string;
  item_price_cents: number | null;
  total_cents: number;
  quota_count: number;
  quota_value_cents: number;
}

const planOf = (row: Pick<SplitRow, 'total_cents' | 'quota_count' | 'quota_value_cents'>) => ({
  count: Number(row.quota_count),
  valueCents: Number(row.quota_value_cents),
  lastValueCents: Number(row.total_cents) - Number(row.quota_value_cents) * (Number(row.quota_count) - 1),
});

/** Cotas reservadas (reservas ativas) de um item. */
async function takenQuotas(db: Queryable, itemId: string) {
  const result = await db.query<{ taken: number }>(
    'SELECT COALESCE(SUM(quotas), 0)::int AS taken FROM housewarming_reservations WHERE item_id = $1 AND cancelled_at IS NULL AND quotas IS NOT NULL',
    [itemId]);
  return result.rows[0]?.taken ?? 0;
}

/** Presentes divididos em cotas (só os que estão no convite), com quem reservou. Para a tela dos moradores. */
export async function quotaSummaries(db: Queryable, listId: string): Promise<HousewarmingQuotaSummary[]> {
  const splits = await db.query<SplitRow>(`
    SELECT s.item_id, i.name AS item_name, i.price_cents AS item_price_cents, s.total_cents, s.quota_count, s.quota_value_cents
    FROM housewarming_quota_splits s
    JOIN housewarming_items h ON h.list_id = s.list_id AND h.item_id = s.item_id
    JOIN items i ON i.id = s.item_id
    WHERE s.list_id = $1
    ORDER BY i.name, s.item_id`, [listId]);
  if (!splits.rows.length) return [];
  const reservations = await db.query<{ id: string; item_id: string; name: string; quotas: number; amount_cents: number; message: string; created_at: Date }>(`
    SELECT r.id, r.item_id, r.guest_name AS name, r.quotas, r.amount_cents, r.message, r.created_at
    FROM housewarming_reservations r
    WHERE r.list_id = $1 AND r.cancelled_at IS NULL AND r.quotas IS NOT NULL
    ORDER BY r.created_at, r.id`, [listId]);
  return splits.rows.map(row => {
    const mine = reservations.rows.filter(reservation => reservation.item_id === row.item_id);
    const plan = planOf(row);
    return {
      itemId: row.item_id,
      itemName: row.item_name,
      itemPriceCents: row.item_price_cents === null ? null : Number(row.item_price_cents),
      totalCents: Number(row.total_cents),
      ...plan,
      reservedQuotas: mine.reduce((sum, reservation) => sum + Number(reservation.quotas), 0),
      reservedCents: mine.reduce((sum, reservation) => sum + Number(reservation.amount_cents), 0),
      reservations: mine.map(reservation => ({
        id: reservation.id, name: reservation.name, quotas: Number(reservation.quotas), amountCents: Number(reservation.amount_cents),
        message: reservation.message, createdAt: new Date(reservation.created_at).toISOString(),
      })),
    };
  });
}

function quotaCount(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > QUOTA_LIMITS.maxCount)
    throw new HttpError(400, `Escolha de 1 a ${QUOTA_LIMITS.maxCount} cotas.`);
  return value;
}

/** Convidados: reservar cotas. Registrado junto das rotas públicas do Chá, antes do portão de login. */
export function registerPublicHousewarmingQuotaRoutes(router: Router, helpers: PublicQuotaHelpers) {
  // Mesmo teto de escrita das reservas e recados do Chá.
  const writeLimit = rateLimit(12, 10 * 60_000, 'Você já enviou vários recados ou reservas. Aguarde alguns minutos para continuar.');
  router.post('/public/housewarming/:slug/quotas', writeLimit, asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const input = helpers.guestInput(body, true);
    const itemId = helpers.uuid(body.itemId);
    const quotas = quotaCount(body.quotas);
    const result = await withTransaction(async db => {
      const list = await helpers.publicList(db, req.params.slug, true);
      const pix = helpers.pixOf(list as never);
      if (!pix) throw new HttpError(409, 'Os moradores ainda não cadastraram o Pix para receber as cotas.');
      const replay = (await db.query('SELECT * FROM housewarming_reservations WHERE id = $1', [input.requestId])).rows[0];
      if (replay) {
        if (replay.list_id !== list.id || replay.item_id !== itemId || replay.guest_name !== input.name || replay.guest_email !== input.email
          || replay.message !== input.message || Number(replay.quotas) !== quotas || replay.cancelled_at)
          throw new HttpError(409, 'Este pedido já foi usado. Atualize a página antes de tentar de novo.');
        const split = (await db.query<SplitRow>('SELECT total_cents, quota_count, quota_value_cents FROM housewarming_quota_splits WHERE item_id = $1', [itemId])).rows[0];
        return {
          created: false,
          body: { id: replay.id, quotas, amountCents: Number(replay.amount_cents), remaining: split ? Number(split.quota_count) - await takenQuotas(db, itemId) : 0,
            pix: { key: pix.key, receiverName: pix.receiverName, payload: housewarmingPixPayload(pix, Number(replay.amount_cents)) } },
        };
      }
      const item = (await db.query<{ status: string; split: boolean } & Partial<SplitRow>>(`
        SELECT i.status, s.item_id IS NOT NULL AS split, s.total_cents, s.quota_count, s.quota_value_cents
        FROM items i JOIN housewarming_items h ON h.item_id = i.id
        LEFT JOIN housewarming_quota_splits s ON s.item_id = i.id AND s.list_id = h.list_id
        WHERE i.id = $1 AND h.list_id = $2 AND i.enxoval_id = $3 FOR UPDATE OF i
      `, [itemId, list.id, list.enxoval_id])).rows[0];
      if (!item) throw new HttpError(400, 'Este item não está nesta lista.');
      if (!item.split) throw new HttpError(409, 'Este presente não está dividido em cotas. Atualize a página para ver como presentear.');
      if (item.status !== 'researching') throw new HttpError(409, 'Este presente já foi conquistado. Que tal outro?');
      const full = await db.query('SELECT 1 FROM housewarming_reservations WHERE item_id = $1 AND cancelled_at IS NULL AND quotas IS NULL', [itemId]);
      if (full.rowCount) throw new HttpError(409, 'Este presente já foi escolhido. Que tal outro?');
      const plan = planOf(item as SplitRow);
      const taken = await takenQuotas(db, itemId);
      const remaining = plan.count - taken;
      if (remaining <= 0) throw new HttpError(409, 'As cotas deste presente acabaram. Que tal outro presente?');
      if (quotas > remaining) throw new HttpError(409, remaining === 1 ? 'Resta só 1 cota deste presente.' : `Restam só ${remaining} cotas deste presente. Escolha até ${remaining}.`);
      const amountCents = quotaAmountCents(plan, taken, quotas)!;
      await db.query(`INSERT INTO housewarming_reservations (id, list_id, item_id, guest_name, guest_email, message, quotas, amount_cents)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [input.requestId, list.id, itemId, input.name, input.email, input.message, quotas, amountCents]);
      const owner = (await db.query<{ user_id: string }>('SELECT user_id FROM housewarming_lists WHERE id = $1', [list.id])).rows[0];
      const body: QuotaReservationResult = { id: input.requestId, quotas, amountCents, remaining: remaining - quotas,
        pix: { key: pix.key, receiverName: pix.receiverName, payload: housewarmingPixPayload(pix, amountCents) } };
      return { created: true, body, ownerId: owner?.user_id, completed: remaining === quotas };
    }).catch(helpers.publicConflict);
    // Sem nome, e-mail nem recado: só quantas cotas e se fechou o presente. A conta é a de quem criou o Chá.
    if (result.created && result.ownerId)
      captureServerEvent(result.ownerId, 'housewarming_quota_reserved', { quotas, completed: Boolean(result.completed) });
    res.status(result.created ? 201 : 200).json(result.body);
  }));
}

/** Moradores: dividir um presente em cotas ou desfazer a divisão. */
export function registerHousewarmingQuotaRoutes(router: Router, helpers: QuotaManagementHelpers) {
  const splitLimit = rateLimit(60, 10 * 60_000, 'Muitas mudanças seguidas nas cotas. Aguarde um instante.');

  async function locked(req: Request, db: Queryable) {
    const auth = await helpers.authorize(req, db, true, true);
    const itemId = helpers.uuid(req.params.itemId);
    const list = (await db.query<{ id: string; pix_key: string | null }>('SELECT id, pix_key FROM housewarming_lists WHERE enxoval_id = $1 FOR UPDATE', [auth.id])).rows[0];
    if (!list) throw new HttpError(409, 'Salve o convite do Chá antes de dividir um presente.');
    return { ...auth, itemId, list };
  }

  router.put('/enxovais/:id/housewarming/quotas/:itemId', splitLimit, asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const byValue = body.valueCents !== undefined;
    if (byValue === (body.count !== undefined)) throw new HttpError(400, 'Informe o número de cotas ou o valor de cada cota.');
    let userId = '';
    let count = 0;
    const result = await withTransaction(async db => {
      const { id, user, itemId, list } = await locked(req, db);
      userId = user.id;
      if (!list.pix_key) throw new HttpError(409, 'Cadastre o Pix do Chá antes de dividir um presente em cotas.');
      const item = (await db.query<{ status: string; price_cents: number | null }>(`
        SELECT i.status, i.price_cents FROM items i JOIN housewarming_items h ON h.item_id = i.id
        WHERE i.id = $1 AND h.list_id = $2 AND i.enxoval_id = $3 FOR UPDATE OF i`, [itemId, list.id, id])).rows[0];
      if (!item) throw new HttpError(400, 'Escolha um presente que já está salvo no convite.');
      if (item.status !== 'researching') throw new HttpError(409, 'Este item já foi conquistado e não pode ser dividido.');
      const reservations = (await db.query<{ quotas: number | null }>(
        'SELECT quotas FROM housewarming_reservations WHERE item_id = $1 AND cancelled_at IS NULL', [itemId])).rows;
      if (reservations.some(row => row.quotas === null))
        throw new HttpError(409, 'Este presente já foi reservado inteiro. Libere a reserva antes de dividir em cotas.');
      if (reservations.length)
        throw new HttpError(409, 'Já há cotas reservadas. Para mudar a divisão, libere essas reservas antes.');
      const total = item.price_cents === null ? 0 : Number(item.price_cents);
      const planned = byValue ? quotaPlanFromValue(total, body.valueCents as number) : quotaPlanFromCount(total, body.count as number);
      if ('error' in planned) throw new HttpError(400, planned.error);
      const { plan } = planned as { plan: QuotaPlan };
      count = plan.count;
      await db.query(`
        INSERT INTO housewarming_quota_splits (item_id, list_id, total_cents, quota_count, quota_value_cents)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (item_id) DO UPDATE SET list_id = EXCLUDED.list_id, total_cents = EXCLUDED.total_cents,
          quota_count = EXCLUDED.quota_count, quota_value_cents = EXCLUDED.quota_value_cents, updated_at = now()
      `, [itemId, list.id, plan.totalCents, plan.count, plan.valueCents]);
      return helpers.management(db, id);
    });
    captureServerEvent(userId, 'housewarming_quota_split', { quotas: count, mode: byValue ? 'value' : 'count', action: 'split' });
    res.json(result);
  }));

  router.delete('/enxovais/:id/housewarming/quotas/:itemId', splitLimit, asyncHandler(async (req, res) => {
    let userId = '';
    const result = await withTransaction(async db => {
      const { id, user, itemId, list } = await locked(req, db);
      userId = user.id;
      await db.query('SELECT id FROM items WHERE id = $1 AND enxoval_id = $2 FOR UPDATE', [itemId, id]);
      if (await takenQuotas(db, itemId)) throw new HttpError(409, 'Já há cotas reservadas. Libere essas reservas antes de juntar o presente de novo.');
      const removed = await db.query('DELETE FROM housewarming_quota_splits WHERE item_id = $1 AND list_id = $2', [itemId, list.id]);
      if (!removed.rowCount) throw new HttpError(404, 'Este presente não está dividido em cotas.');
      return helpers.management(db, id);
    });
    captureServerEvent(userId, 'housewarming_quota_split', { quotas: 0, mode: 'none', action: 'removed' });
    res.json(result);
  }));
}
