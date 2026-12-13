// Casa toda com cadeado: abrir um cômodo trancado com uma vaga livre do plano gratuito (POST /api/categories/:id/open).
// A vaga aparece quando a pessoa exclui um cômodo aberto (ou quando o enxoval nasceu com menos cômodos que vagas).
import type { Request, Router } from 'express';
import { withTransaction, type Queryable } from '../database.ts';
import { asyncHandler, HttpError, rateLimit } from '../security.ts';
import { captureServerEvent } from '../productAnalytics.ts';
import type { AuthUser, EnxovalCategory } from '../../src/types.ts';
import type { RoomSlots } from '../../shared/lockedRooms.ts';
import { isRoomLocked, loadRoomAccess, lockedRoomError, markRoomOpen } from './access.ts';

export interface LockedRoomDependencies {
  requireUser: (req: Request) => Promise<AuthUser>;
  requireEnxovalMember: (queryable: Queryable, userId: string, enxovalId: string) => Promise<'owner' | 'editor'>;
  fetchCategoriesWithSlots: (queryable: Queryable, userId: string, enxovalId: string) => Promise<{ categories: EnxovalCategory[]; roomSlots: RoomSlots }>;
}

export function registerLockedRoomRoutes(router: Router, deps: LockedRoomDependencies) {
  const writes = rateLimit(30, 10 * 60_000, 'Muitas tentativas seguidas. Aguarde um instante e tente de novo.');

  router.post('/categories/:id/open', writes, asyncHandler(async (req, res) => {
    const user = await deps.requireUser(req);
    const enxovalId = typeof req.body?.enxovalId === 'string' ? req.body.enxovalId.trim() : '';
    if (!enxovalId) throw new HttpError(400, 'Enxoval é obrigatório.');

    const result = await withTransaction(async client => {
      await deps.requireEnxovalMember(client, user.id, enxovalId);
      const room = await client.query('SELECT 1 FROM categories WHERE id = $1 AND enxoval_id = $2', [req.params.id, enxovalId]);
      if (!room.rowCount) throw new HttpError(404, 'Ambiente não encontrado.');
      const access = await loadRoomAccess(client, enxovalId, { lock: true });
      let opened = false;
      if (isRoomLocked(access, req.params.id)) {
        // Sem vaga livre, o caminho para abrir este cômodo é o plano pago.
        if (access.slots.free <= 0) throw lockedRoomError();
        await markRoomOpen(client, enxovalId, req.params.id);
        opened = true;
      }
      return { opened, ...(await deps.fetchCategoriesWithSlots(client, user.id, enxovalId)) };
    });

    if (result.opened) captureServerEvent(user.id, 'locked_room_opened', { free_slots_left: result.roomSlots.free });
    res.json({ categories: result.categories, roomSlots: result.roomSlots });
  }));
}
