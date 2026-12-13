// Casa toda com cadeado, no app: quem decide é o servidor; aqui o app só evita a ida e volta e abre o convite aos
// planos na hora em que a pessoa toca em algo de um cômodo trancado.
import { capture } from "./analytics";
import { ApiError, LIMIT_REACHED_EVENT, type LimitReachedDetail } from "./api";
import type { LockedRoomReason } from "../shared/lockedRooms";
import type { EnxovalCategory } from "./types";

export const LOCKED_ROOM_CODE = "LIMIT_REACHED_LOCKED_ROOM" as const;
export const LOCKED_ROOM_MESSAGE =
  "Este cômodo está trancado no plano gratuito. Você pode ver os itens dele, mas para mexer é preciso abrir todos os cômodos.";

/** Ids dos cômodos trancados, para consultar rápido em listas grandes. */
export function lockedIds(categories: EnxovalCategory[]) {
  return new Set(categories.filter((category) => category.locked).map((category) => category.id));
}

/** Abre o convite aos planos no destaque "Abra todos os cômodos" e registra o que a pessoa tentou fazer. */
export function openLockedRoomPaywall(reason: LockedRoomReason) {
  capture("locked_room_tapped", { reason });
  window.dispatchEvent(
    new CustomEvent<LimitReachedDetail>(LIMIT_REACHED_EVENT, {
      detail: { code: LOCKED_ROOM_CODE, message: LOCKED_ROOM_MESSAGE },
    }),
  );
}

/** O mesmo erro que o servidor daria: quem chama trata como qualquer recusa por limite do plano. */
export function lockedRoomError() {
  return new ApiError(LOCKED_ROOM_MESSAGE, 403, LOCKED_ROOM_CODE);
}
