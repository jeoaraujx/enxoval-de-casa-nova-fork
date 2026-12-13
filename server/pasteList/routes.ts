// "Cole a lista que você já tem". O texto é lido no app (src/utils/pasteList.ts) e os itens são criados pela rota de
// itens que já existe, um por vez e com os mesmos limites do plano. Aqui ficam só duas coisas:
//  - GET  /api/enxovais/:id/paste-list/limits: os limites do plano de quem é dono do enxoval, as vagas de cômodo
//    livres e os cômodos trancados, para a prévia avisar antes o que não cabe no gratuito (convidados herdam o plano
//    de quem convidou, como no resto do app);
//  - POST /api/enxovais/:id/paste-list/undo: o "Desfazer" do aviso. Apaga numa transação os itens que a própria
//    pessoa acabou de criar e os ambientes criados pela colagem que ficaram vazios.
import type { Request, Router } from 'express';
import { getPool, withTransaction, type Queryable } from '../database.ts';
import { asyncHandler, HttpError, rateLimit } from '../security.ts';
import { effectivePlanSql } from '../freemium.ts';
import { loadRoomAccess } from '../lockedRooms/access.ts';
import { isAccountPlan, planLimits } from '../../src/plans.ts';
import { PASTE_LIMITS } from '../../src/utils/pasteList.ts';
import type { AuthUser } from '../../src/types.ts';

/** Janela em que o desfazer ainda vale. O aviso some em segundos; a folga cobre rede lenta e aba em segundo plano. */
export const PASTE_UNDO_WINDOW_MINUTES = 30;
const MAX_UNDO_CATEGORIES = 50;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidList(value: unknown, max: number, label: string): string[] {
  if (!Array.isArray(value) || value.length > max || value.some(id => typeof id !== 'string' || !uuidPattern.test(id)))
    throw new HttpError(400, `${label}: envie até ${max} identificadores válidos.`);
  return [...new Set((value as string[]).map(id => id.toLowerCase()))];
}

function enxovalIdOf(req: Request) {
  if (!uuidPattern.test(req.params.id)) throw new HttpError(400, 'Identificador inválido.');
  return req.params.id.toLowerCase();
}

interface Deps {
  requireUser: (req: Request) => Promise<AuthUser>;
  requireEnxovalMember: (db: Queryable, userId: string, enxovalId: string) => Promise<'owner' | 'editor'>;
}

export function registerPasteListRoutes(router: Router, deps: Deps) {
  router.get('/enxovais/:id/paste-list/limits', asyncHandler(async (req, res) => {
    const user = await deps.requireUser(req);
    const enxovalId = enxovalIdOf(req);
    await deps.requireEnxovalMember(getPool(), user.id, enxovalId);
    const result = await getPool().query<{ plan: string }>(
      `SELECT ${effectivePlanSql('u')} AS plan FROM enxovais e JOIN users u ON u.id = e.owner_id WHERE e.id = $1`, [enxovalId]);
    if (!result.rows[0]) throw new HttpError(404, 'Enxoval não encontrado.');
    const plan = isAccountPlan(result.rows[0].plan) ? result.rows[0].plan : 'free';
    const limits = planLimits(plan);
    // Casa toda com cadeado: a prévia precisa saber quantas vagas de cômodo sobram e quais cômodos estão trancados,
    // para nunca mandar um item que o servidor vai recusar.
    const access = await loadRoomAccess(getPool(), enxovalId);
    const lockedCategoryIds = access.limit === null ? [] : (await getPool().query<{ id: string }>(
      'SELECT id FROM categories WHERE enxoval_id = $1 ORDER BY sort_order ASC, name ASC', [enxovalId]))
      .rows.map(row => row.id).filter(id => !access.openIds.has(id));
    res.json({
      free: plan === 'free',
      environments: limits.environments,
      itemsPerEnvironment: limits.itemsPerEnvironment,
      roomSlots: access.slots,
      lockedCategoryIds
    });
  }));

  router.post('/enxovais/:id/paste-list/undo', rateLimit(30, 10 * 60_000, 'Muitos pedidos de desfazer seguidos. Aguarde um instante.'), asyncHandler(async (req, res) => {
    const user = await deps.requireUser(req);
    const enxovalId = enxovalIdOf(req);
    const itemIds = uuidList(req.body?.itemIds, PASTE_LIMITS.maxItems, 'Itens');
    const categoryIds = uuidList(req.body?.categoryIds ?? [], MAX_UNDO_CATEGORIES, 'Ambientes');
    if (!itemIds.length && !categoryIds.length) throw new HttpError(400, 'Nada para desfazer.');
    const result = await withTransaction(async db => {
      await deps.requireEnxovalMember(db, user.id, enxovalId);
      await db.query('SELECT id FROM enxovais WHERE id = $1 FOR UPDATE', [enxovalId]);
      // Só o que esta pessoa criou há pouco: um desfazer atrasado nunca apaga o que outra pessoa do enxoval fez.
      const items = await db.query<{ id: string }>(`
        DELETE FROM items WHERE enxoval_id = $1 AND user_id = $2 AND id = ANY($3::uuid[])
          AND created_at > now() - make_interval(mins => $4)
        RETURNING id`, [enxovalId, user.id, itemIds, PASTE_UNDO_WINDOW_MINUTES]);
      const categories = await db.query<{ id: string }>(`
        DELETE FROM categories c WHERE c.enxoval_id = $1 AND c.user_id = $2 AND c.id = ANY($3::uuid[])
          AND c.created_at > now() - make_interval(mins => $4)
          AND NOT EXISTS (SELECT 1 FROM items i WHERE i.category_id = c.id)
        RETURNING id`, [enxovalId, user.id, categoryIds, PASTE_UNDO_WINDOW_MINUTES]);
      return { removedItems: items.rows.map(row => row.id), removedCategories: categories.rows.map(row => row.id) };
    });
    res.json(result);
  }));
}
