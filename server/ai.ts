// Inteligência do Casa Mia (Nino) com o Jev: ambiente e redundância de um item novo ao preencher o formulário.
// A rota é uma ajuda opcional: sem chave do Jev, ou com confiança baixa, a resposta vem vazia e o app segue
// como sempre (ver server/services/jev.ts).
import type { Request, Router } from 'express';
import { getPool, Queryable } from './database.ts';
import { asyncHandler, HttpError, rateLimit } from './security.ts';
import {
  assessItem,
  isJevConfigured,
  type JevProfile
} from './services/jev.ts';
import {
  findRedundancy,
  getCatalogIndex,
  matchName,
  priceRangeOf,
  recordMetric
} from './catalog/store.ts';
import { categoryForRoom } from '../src/catalog/rooms.ts';
import { MAX_ITEM_NAME_LENGTH } from '../src/data.ts';
import { weeksUntil } from '../src/onboarding/plan.ts';
import type { AuthUser, EnxovalCategory, EnxovalItem } from '../src/types.ts';

const HOUSINGS = ['apartamento', 'casa', 'studio', 'kitnet'];
const MIN_NAME_LENGTH = 3;

export interface AiDependencies {
  requireUser: (req: Request) => Promise<AuthUser>;
  fetchItems: (queryable: Queryable, userId: string, enxovalId: string) => Promise<EnxovalItem[]>;
  fetchCategories: (queryable: Queryable, userId: string, enxovalId: string) => Promise<EnxovalCategory[]>;
}

interface ProfileRow {
  move_date: string | null;
  state: string | null;
  city: string | null;
  spending_tier: string | null;
  onboarding_profile: Record<string, unknown> | null;
}

/** O que o Jev precisa saber da casa: moradia, moradores, lugar, perfil de gasto e prazo. Nada de nome nem e-mail. */
export async function loadProfile(queryable: Queryable, enxovalId: string): Promise<JevProfile> {
  const result = await queryable.query<ProfileRow>(
    `SELECT to_char(move_date, 'YYYY-MM-DD') AS move_date, state, city, spending_tier, onboarding_profile
     FROM enxovais WHERE id = $1`,
    [enxovalId]
  );
  const row = result.rows[0];
  const onboarding = row?.onboarding_profile ?? {};
  const housing = typeof onboarding.housing === 'string' && HOUSINGS.includes(onboarding.housing) ? onboarding.housing : 'apartamento';
  const people = typeof onboarding.people === 'number' && Number.isInteger(onboarding.people) && onboarding.people >= 1 ? onboarding.people : 1;
  return {
    housing,
    moment: typeof onboarding.moment === 'string' ? onboarding.moment : 'solo',
    people,
    uf: row?.state ?? (typeof onboarding.state === 'string' ? onboarding.state : null),
    city: row?.city ?? null,
    spendingTier: row?.spending_tier ?? 'equilibrado',
    weeksToMove: row?.move_date ? weeksUntil(row.move_date) : null,
    worries: Array.isArray(onboarding.worries) ? onboarding.worries.filter((value): value is string => typeof value === 'string' && ['start', 'waste', 'forget', 'budget', 'time'].includes(value)) : [],
    usage: Array.isArray(onboarding.usage) ? onboarding.usage.filter((value): value is string => typeof value === 'string' && ['buy', 'spend', 'links', 'share'].includes(value)) : [],
    owned: typeof onboarding.owned === 'string' && ['nada', 'algumas', 'boa'].includes(onboarding.owned) ? onboarding.owned : undefined,
    style: typeof onboarding.style === 'string' && ['full', 'min', 'none'].includes(onboarding.style) ? onboarding.style : undefined
  };
}

function requireString(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `${label} é obrigatório.`);
  return value.trim();
}

export function registerAiRoutes(router: Router, deps: AiDependencies) {
  const { requireUser, fetchItems, fetchCategories } = deps;
  // A rota disparada ao digitar tem um teto maior de requisições.
  const typing = rateLimit(60, 10 * 60_000, 'Muitas consultas seguidas. Aguarde um instante.');

  // Ao preencher um item novo: sugere o ambiente (se a pessoa ainda não escolheu) e avisa de compra redundante.
  router.post('/ai/assess-item', typing, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const enxovalId = requireString(req.body?.enxovalId, 'Enxoval');
    const name = requireString(req.body?.name, 'Nome do item');
    if (name.length > MAX_ITEM_NAME_LENGTH) throw new HttpError(400, `O nome do item pode ter no máximo ${MAX_ITEM_NAME_LENGTH} caracteres.`);

    const empty = { environment: null, redundancy: null, catalogItem: null };
    if (name.length < MIN_NAME_LENGTH) {
      await fetchCategories(getPool(), user.id, enxovalId);
      res.json({ available: isJevConfigured(), ...empty });
      return;
    }

    const [categories, items, profile, catalog] = await Promise.all([
      fetchCategories(getPool(), user.id, enxovalId),
      fetchItems(getPool(), user.id, enxovalId),
      loadProfile(getPool(), enxovalId),
      getCatalogIndex()
    ]);
    const classify = req.body?.classify === true;
    const active = items;

    // 1º o catálogo: item conhecido tem cômodo e grupo de função gravados, e a resposta sai do banco, sem Jev.
    const known = matchName(catalog, name).item;
    if (known) {
      recordMetric('assess_catalog');
      const overlapsWith = findRedundancy(catalog, known, name, active.map(item => ({ name: item.name, catalogItemId: item.catalogItemId ?? null })));
      let environment: { id: string; name: string; confidence: number } | null = null;
      if (classify) {
        const category = categoryForRoom(categories, known.room);
        if (category) environment = { id: category.id, name: category.name, confidence: 1 };
        else if (isJevConfigured() && categories.length >= 2) {
          // O catálogo não sabe o cômodo, ou o enxoval não tem esse ambiente: só o ambiente vai ao Jev.
          const assessment = await assessItem({ name, environments: categories.map(c => c.name), classify: true, existing: [], profile });
          const chosen = assessment?.environment ? categories.find(c => c.name === assessment.environment!.name) : undefined;
          if (chosen && assessment?.environment) environment = { id: chosen.id, name: chosen.name, confidence: assessment.environment.confidence };
        }
      }
      res.json({
        available: true,
        source: 'catalog',
        catalogItem: { id: known.id, name: known.name, priceRange: priceRangeOf(catalog, known.id, profile.uf) },
        environment,
        redundancy: overlapsWith ? { probability: 1, overlapsWith } : null
      });
      return;
    }

    if (!isJevConfigured()) {
      res.json({ available: false, ...empty });
      return;
    }
    recordMetric('assess_jev');
    const assessment = await assessItem({
      name,
      environments: categories.map(category => category.name),
      classify,
      existing: active.map(item => ({ name: item.name, environment: item.category })),
      profile
    });

    const category = assessment?.environment
      ? categories.find(candidate => candidate.name === assessment.environment!.name)
      : undefined;
    res.json({
      available: true,
      source: 'jev',
      catalogItem: null,
      environment: category && assessment?.environment
        ? { id: category.id, name: category.name, confidence: assessment.environment.confidence }
        : null,
      redundancy: assessment?.redundancy ?? null
    });
  }));
}
