// Quem pode mexer em qual cômodo. No plano gratuito, só os cômodos que ocupam as vagas ficam abertos; os outros ficam
// trancados (leitura livre, escrita recusada). No pago, nada tranca. Vale o plano do dono do enxoval: convidados
// herdam o cadeado (ou a liberação) de quem os convidou.
import type { PoolClient } from 'pg';
import type { Queryable } from '../database.ts';
import { HttpError } from '../security.ts';
import { effectivePlanSql } from '../freemium.ts';
import { isAccountPlan, planLimits } from '../../src/plans.ts';
import type { RoomSlots } from '../../shared/lockedRooms.ts';

export const LOCKED_ROOM_CODE = 'LIMIT_REACHED_LOCKED_ROOM';

export function lockedRoomError() {
  return new HttpError(403,
    'Este cômodo está trancado no plano gratuito. Você pode ver os itens dele, mas para mexer é preciso abrir todos os cômodos.',
    LOCKED_ROOM_CODE);
}

export function noFreeSlotError(limit: number) {
  return new HttpError(403,
    `Sua casa está crescendo! No plano gratuito, ${limit} cômodos ficam abertos para editar e eles já estão em uso. Abra a casa toda para mexer em todos os cômodos.`,
    'LIMIT_REACHED_ENVIRONMENTS');
}

export interface RoomAccess {
  /** Limite de cômodos abertos (nulo: plano pago, nada trancado). */
  limit: number | null;
  /** Cômodos abertos para editar (no pago, todos). */
  openIds: Set<string>;
  slots: RoomSlots;
}

/**
 * Distribui as vagas uma única vez: marca os primeiros cômodos pela ordem e registra que já distribuiu. Um comando só,
 * protegido pela data, para duas leituras ao mesmo tempo não marcarem vagas a mais.
 */
export async function assignFreeSlots(queryable: Queryable, enxovalId: string, limit: number) {
  await queryable.query(`
    WITH claimed AS (
      UPDATE enxovais SET free_slots_assigned_at = now()
      WHERE id = $1 AND free_slots_assigned_at IS NULL
      RETURNING id
    )
    UPDATE categories c SET free_slot = true
    FROM (
      SELECT id FROM categories WHERE enxoval_id = $1 ORDER BY sort_order ASC, name ASC, id ASC LIMIT $2
    ) first
    WHERE c.id = first.id AND EXISTS (SELECT 1 FROM claimed)
  `, [enxovalId, limit]);
}

/**
 * Situação dos cômodos do enxoval. `lock`: trava a linha do enxoval até o fim da transação (abrir, criar ou excluir
 * cômodo), para duas abas não ocuparem a mesma vaga.
 */
export async function loadRoomAccess(queryable: Queryable, enxovalId: string, options: { lock?: boolean } = {}): Promise<RoomAccess> {
  const owner = await queryable.query<{ plan: string; assigned: boolean }>(`
    SELECT ${effectivePlanSql('u')} AS plan, e.free_slots_assigned_at IS NOT NULL AS assigned
    FROM enxovais e
    INNER JOIN users u ON u.id = e.owner_id
    WHERE e.id = $1
    ${options.lock ? 'FOR UPDATE OF e' : ''}
  `, [enxovalId]);
  if (!owner.rows[0]) throw new HttpError(404, 'Enxoval não encontrado.');
  const limit = planLimits(isAccountPlan(owner.rows[0].plan) ? owner.rows[0].plan : 'free').environments;

  if (limit !== null && !owner.rows[0].assigned) await assignFreeSlots(queryable, enxovalId, limit);

  const rooms = await queryable.query<{ id: string; free_slot: boolean }>(
    'SELECT id, free_slot FROM categories WHERE enxoval_id = $1', [enxovalId]);
  const openIds = new Set(rooms.rows.filter(room => limit === null || room.free_slot).map(room => room.id));
  return {
    limit,
    openIds,
    slots: limit === null
      ? { limit: null, open: rooms.rows.length, free: 0 }
      : { limit, open: openIds.size, free: Math.max(limit - openIds.size, 0) }
  };
}

export function isRoomLocked(access: RoomAccess, categoryId: string) {
  return access.limit !== null && !access.openIds.has(categoryId);
}

/** Recusa escrita num cômodo trancado. Quem chama já conferiu que o cômodo é do enxoval e que a pessoa participa. */
export async function assertRoomUnlocked(queryable: Queryable, enxovalId: string, categoryId: string) {
  const access = await loadRoomAccess(queryable, enxovalId);
  if (isRoomLocked(access, categoryId)) throw lockedRoomError();
  return access;
}

/** Recusa escrita num item que está num cômodo trancado. Quem chama já conferiu que a pessoa participa do enxoval. */
export async function assertItemRoomUnlocked(queryable: Queryable, itemId: string) {
  const item = await queryable.query<{ enxoval_id: string; category_id: string }>(
    'SELECT enxoval_id, category_id FROM items WHERE id = $1', [itemId]);
  if (!item.rows[0]) throw new HttpError(404, 'Item não encontrado.');
  await assertRoomUnlocked(queryable, item.rows[0].enxoval_id, item.rows[0].category_id);
}

/**
 * Antes de criar um cômodo: no gratuito precisa de vaga livre. Devolve se o cômodo novo deve ocupar a vaga.
 * Roda dentro da transação que cria o cômodo, com o enxoval travado.
 */
export async function reserveSlotForNewRoom(client: PoolClient, enxovalId: string) {
  const access = await loadRoomAccess(client, enxovalId, { lock: true });
  if (access.limit === null) return false;
  if (access.slots.free <= 0) throw noFreeSlotError(access.limit);
  return true;
}

export async function markRoomOpen(queryable: Queryable, enxovalId: string, categoryId: string) {
  await queryable.query('UPDATE categories SET free_slot = true WHERE id = $1 AND enxoval_id = $2', [categoryId, enxovalId]);
}
