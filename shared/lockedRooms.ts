// Casa toda com cadeado: no plano gratuito o enxoval mostra todos os cômodos do plano, mas só alguns ficam abertos
// para editar (as "vagas" do plano). Os outros aparecem trancados: dá para ver, não dá para mexer.

/** Vagas de cômodo do enxoval. `limit` nulo: plano pago, nada trancado. */
export interface RoomSlots {
  /** Quantos cômodos podem ficar abertos (nulo: sem limite). */
  limit: number | null;
  /** Cômodos abertos agora. */
  open: number;
  /** Vagas livres: a pessoa pode abrir um cômodo trancado ou criar um novo. */
  free: number;
}

/** O que a pessoa tentou fazer num cômodo trancado (para o analytics, sem nomes). */
export const LOCKED_ROOM_REASONS = [
  'open_item',
  'edit_item',
  'status',
  'move',
  'add_item',
  'delete_item',
  'reorder',
  'rename_room',
  'delete_room',
  'room_card',
  'overview',
  'nino',
  'paste_list',
  'floor_plan'
] as const;
export type LockedRoomReason = (typeof LOCKED_ROOM_REASONS)[number];

export function isLockedRoomReason(value: unknown): value is LockedRoomReason {
  return typeof value === 'string' && (LOCKED_ROOM_REASONS as readonly string[]).includes(value);
}

/** Vagas a partir dos cômodos e do limite do plano (o app recalcula depois de abrir, criar ou excluir um cômodo). */
export function computeRoomSlots(categories: { locked?: boolean }[], limit: number | null): RoomSlots {
  if (limit === null) return { limit: null, open: categories.length, free: 0 };
  const open = categories.filter(category => !category.locked).length;
  return { limit, open, free: Math.max(limit - open, 0) };
}
