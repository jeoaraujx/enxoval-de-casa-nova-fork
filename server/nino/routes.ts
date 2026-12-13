// Rotas do Nino: POST /api/nino/message (pedido na caixa ou no chat) e GET /api/nino/status.
// O servidor lê a lista, chama o modelo e devolve propostas. Quem grava é o app, pelas rotas de itens, depois que a
// pessoa confirma: limites do plano e validações continuam num lugar só.
import type { Request, Router } from 'express';
import { getPool, type Queryable } from '../database.ts';
import { asyncHandler, HttpError, rateLimit } from '../security.ts';
import { effectivePlanSql } from '../freemium.ts';
import { captureServerEvent } from '../productAnalytics.ts';
import { getLogger } from '../logger.ts';
import { loadProfile } from '../ai.ts';
import { assessItem, isJevConfigured } from '../services/jev.ts';
import { findRedundancy, getCatalogIndex, matchName, recordMetric } from '../catalog/store.ts';
import { categoryForRoom } from '../../src/catalog/rooms.ts';
import { isAccountPlan, ninoDailyLimit, planLimits, type AccountPlan } from '../../src/plans.ts';
import { isItemStatus } from '../../src/itemStatus.ts';
import type { AuthUser, EnxovalCategory, EnxovalItem } from '../../src/types.ts';
import {
  NINO_MAX_HISTORY,
  NINO_MAX_MESSAGE_LENGTH,
  NINO_MODES,
  type NinoHistoryTurn,
  type NinoMode,
  type NinoReply,
  type NinoStatus
} from '../../shared/nino.ts';
import { getNinoModel, isNinoConfigured, NINO_MODEL_ID, runNinoTurn, type NinoUsage } from './agent.ts';
import type { NinoAssessor, NinoSnapshot } from './tools.ts';
import { computeRoomSlots } from '../../shared/lockedRooms.ts';

export interface NinoDependencies {
  requireUser: (req: Request) => Promise<AuthUser>;
  fetchItems: (queryable: Queryable, userId: string, enxovalId: string) => Promise<EnxovalItem[]>;
  fetchCategories: (queryable: Queryable, userId: string, enxovalId: string) => Promise<EnxovalCategory[]>;
}

const DAY_SQL = `(now() AT TIME ZONE 'America/Sao_Paulo')::date`;

function asPlan(value: unknown): AccountPlan {
  return isAccountPlan(value) ? value : 'free';
}

/** Plano de quem é dono do enxoval: convidados herdam o limite de quem os convidou. */
async function ownerPlan(queryable: Queryable, enxovalId: string) {
  const result = await queryable.query<{ plan: string }>(
    `SELECT ${effectivePlanSql('u')} AS plan FROM enxovais e JOIN users u ON u.id = e.owner_id WHERE e.id = $1`,
    [enxovalId]
  );
  if (!result.rows[0]) throw new HttpError(404, 'Enxoval não encontrado.');
  return asPlan(result.rows[0].plan);
}

async function usedToday(queryable: Queryable, userId: string) {
  const result = await queryable.query<{ requests: number }>(
    `SELECT requests FROM nino_usage_daily WHERE user_id = $1 AND day = ${DAY_SQL}`,
    [userId]
  );
  return result.rows[0]?.requests ?? 0;
}

/** Reserva um pedido do dia de forma atômica. Devolve o total usado, ou null quando o limite já foi atingido. */
async function reserveRequest(queryable: Queryable, userId: string, limit: number) {
  const result = await queryable.query<{ requests: number }>(`
    INSERT INTO nino_usage_daily (user_id, day, requests) VALUES ($1, ${DAY_SQL}, 1)
    ON CONFLICT (user_id, day) DO UPDATE SET requests = nino_usage_daily.requests + 1, updated_at = now()
      WHERE nino_usage_daily.requests < $2
    RETURNING requests
  `, [userId, limit]);
  return result.rows[0]?.requests ?? null;
}

/** Falha do provedor não conta como pedido: a pessoa não recebeu ajuda. */
async function refundRequest(queryable: Queryable, userId: string) {
  await queryable.query(
    `UPDATE nino_usage_daily SET requests = GREATEST(requests - 1, 0), updated_at = now() WHERE user_id = $1 AND day = ${DAY_SQL}`,
    [userId]
  );
}

async function recordUsage(queryable: Queryable, userId: string, usage: NinoUsage, proposals: number) {
  await queryable.query(`
    UPDATE nino_usage_daily SET
      input_tokens = input_tokens + $2, output_tokens = output_tokens + $3,
      cache_read_tokens = cache_read_tokens + $4, cache_write_tokens = cache_write_tokens + $5,
      cost_micros = cost_micros + $6, proposals = proposals + $7, updated_at = now()
    WHERE user_id = $1 AND day = ${DAY_SQL}
  `, [userId, usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens, Math.round(usage.costMicros), proposals]);
}

export function ninoLimitError(limit: number) {
  return new HttpError(403,
    `Você já fez ${limit} pedidos ao Nino hoje, o máximo do plano gratuito. Amanhã ele volta, ou conheça os planos para pedir bem mais.`,
    'LIMIT_REACHED_NINO');
}

function parseHistory(value: unknown): NinoHistoryTurn[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-NINO_MAX_HISTORY).flatMap(entry => {
    if (!entry || typeof entry !== 'object') return [];
    const { role, text } = entry as Record<string, unknown>;
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') return [];
    const trimmed = text.trim().slice(0, 1000);
    return trimmed ? [{ role, text: trimmed }] : [];
  });
}

/** Palpite de ambiente e de item repetido: catálogo primeiro (sem custo), Jev só quando o catálogo não sabe. */
function makeAssessor(profile: Awaited<ReturnType<typeof loadProfile>>, items: EnxovalItem[]): NinoAssessor {
  return async (name, snapshot) => {
    const catalog = await getCatalogIndex();
    const known = matchName(catalog, name).item;
    if (known) {
      recordMetric('nino_assess_catalog');
      const overlapsWith = findRedundancy(catalog, known, name, items.map(item => ({ name: item.name, catalogItemId: item.catalogItemId ?? null })));
      const category = categoryForRoom(snapshot.categories, known.room) ?? null;
      return { category, source: category ? 'catalogo' : null, overlapsWith: overlapsWith ?? null };
    }
    if (!isJevConfigured() || snapshot.categories.length === 0) return { category: null, source: null, overlapsWith: null };
    recordMetric('nino_assess_jev');
    const assessment = await assessItem({
      name,
      environments: snapshot.categories.map(category => category.name),
      classify: snapshot.categories.length >= 2,
      existing: items.map(item => ({ name: item.name, environment: item.category })),
      profile
    });
    const category = assessment?.environment
      ? snapshot.categories.find(candidate => candidate.name === assessment.environment!.name) ?? null
      : null;
    if (snapshot.categories.length === 1) return { category: snapshot.categories[0], source: 'jev', overlapsWith: assessment?.redundancy?.overlapsWith ?? null };
    return { category, source: category ? 'jev' : null, overlapsWith: assessment?.redundancy?.overlapsWith ?? null };
  };
}

function todayInSaoPaulo() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function registerNinoRoutes(router: Router, deps: NinoDependencies) {
  const { requireUser, fetchItems, fetchCategories } = deps;
  // Proteção contra rajadas; o limite do plano é por dia e fica no banco.
  const burst = rateLimit(20, 60_000, 'Muitos pedidos seguidos ao Nino. Aguarde um instante.');

  router.get('/nino/status', asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const enxovalId = typeof req.query.enxovalId === 'string' ? req.query.enxovalId : '';
    if (!enxovalId) throw new HttpError(400, 'Enxoval é obrigatório.');
    await fetchCategories(getPool(), user.id, enxovalId);
    const plan = await ownerPlan(getPool(), enxovalId);
    const dailyLimit = ninoDailyLimit(plan);
    const used = await usedToday(getPool(), user.id);
    const status: NinoStatus = {
      available: isNinoConfigured(),
      dailyLimit: plan === 'free' ? dailyLimit : null,
      remainingToday: plan === 'free' ? Math.max(dailyLimit - used, 0) : null
    };
    res.json(status);
  }));

  router.post('/nino/message', burst, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const enxovalId = typeof req.body?.enxovalId === 'string' ? req.body.enxovalId : '';
    if (!enxovalId) throw new HttpError(400, 'Enxoval é obrigatório.');
    const message = typeof req.body?.message === 'string' ? req.body.message.replace(/\s+/g, ' ').trim() : '';
    if (!message) throw new HttpError(400, 'Escreva o que o Nino deve fazer.');
    if (message.length > NINO_MAX_MESSAGE_LENGTH) throw new HttpError(400, `O pedido pode ter no máximo ${NINO_MAX_MESSAGE_LENGTH} caracteres.`);
    const mode: NinoMode = (NINO_MODES as readonly string[]).includes(req.body?.mode) ? req.body.mode : 'box';
    const history = mode === 'chat' ? parseHistory(req.body?.history) : [];

    const pool = getPool();
    const [categories, items] = await Promise.all([
      fetchCategories(pool, user.id, enxovalId),
      fetchItems(pool, user.id, enxovalId)
    ]);
    const model = getNinoModel();
    if (!model) throw new HttpError(503, 'O Nino está descansando agora. Você pode adicionar pelo botão de sempre.', 'NINO_UNAVAILABLE');

    const plan = await ownerPlan(pool, enxovalId);
    const dailyLimit = ninoDailyLimit(plan);
    const used = await reserveRequest(pool, user.id, dailyLimit);
    if (used === null) {
      captureServerEvent(user.id, 'nino_request', { mode, outcome: 'limit', plan });
      throw ninoLimitError(dailyLimit);
    }

    const profile = await loadProfile(pool, enxovalId);
    const limits = planLimits(plan);
    const snapshot: NinoSnapshot = {
      categories: categories.map(category => ({ id: category.id, name: category.name })),
      items: items.map(item => ({
        id: item.id,
        name: item.name,
        categoryId: item.categoryId,
        status: isItemStatus(item.status) ? item.status : 'researching',
        priceCents: item.priceCents,
        quantity: item.quantity
      })),
      limits: { environments: limits.environments, itemsPerEnvironment: limits.itemsPerEnvironment },
      lockedCategoryIds: categories.filter(category => category.locked).map(category => category.id),
      freeRoomSlots: limits.environments === null ? null : computeRoomSlots(categories, limits.environments).free
    };

    const started = Date.now();
    let result;
    try {
      result = await runNinoTurn({
        model,
        snapshot,
        profile,
        history,
        message,
        mode,
        assess: makeAssessor(profile, items),
        today: todayInSaoPaulo()
      });
    } catch (err) {
      await refundRequest(pool, user.id).catch(() => {});
      getLogger().warn({ event: 'nino.request.failed', err }, 'Nino request failed.');
      captureServerEvent(user.id, 'nino_request', { mode, outcome: 'error', plan, latency_ms: Date.now() - started });
      throw new HttpError(503, 'O Nino não conseguiu responder agora. Tente de novo em instantes.', 'NINO_UNAVAILABLE');
    }

    await recordUsage(pool, user.id, result.usage, result.proposals.length).catch(err =>
      getLogger().warn({ event: 'nino.usage.failed', err }, 'Nino usage write failed.'));
    recordMetric('nino_request');
    // Sem texto de pedido nem de resposta: só o necessário para custo, qualidade e conversão.
    captureServerEvent(user.id, 'nino_request', {
      mode,
      outcome: result.outcome,
      plan,
      model: NINO_MODEL_ID,
      tools: result.tools.map(tool => tool.name).join(',') || 'none',
      proposals: result.proposals.length,
      model_calls: result.usage.calls,
      input_tokens: result.usage.inputTokens,
      output_tokens: result.usage.outputTokens,
      cache_read_tokens: result.usage.cacheReadTokens,
      cost_usd: Number((result.usage.costMicros / 1_000_000).toFixed(6)),
      latency_ms: Date.now() - started
    });

    const reply: NinoReply = {
      text: result.text,
      proposals: result.proposals,
      remainingToday: plan === 'free' ? Math.max(dailyLimit - used, 0) : null
    };
    res.json(reply);
  }));
}
