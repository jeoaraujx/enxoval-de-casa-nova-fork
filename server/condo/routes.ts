// Meu condomínio: rotas em /api/condos. Tudo exige sessão (o middleware geral de routes.ts já cobra) e só quem
// é membro lê ou escreve no empreendimento: para quem não é, a resposta é 404, como se não existisse.
// Nenhuma resposta leva e-mail, nome da conta, foto, bloco ou unidade de outra pessoa: só o apelido escolhido.
import { randomUUID } from 'node:crypto';
import type { Request, Router } from 'express';
import { getPool, withTransaction, type Queryable } from '../database.ts';
import { asyncHandler, HttpError, rateLimit } from '../security.ts';
import { captureServerEvent } from '../productAnalytics.ts';
import { getLogger } from '../logger.ts';
import type { AuthUser } from '../../src/types.ts';
import {
  CONDO_DEFAULT_NICKNAME,
  CONDO_LIMITS,
  contactError,
  hasControlChars,
  isCondoPriceRange,
  isCondoReportReason,
  isCondoService,
  isCondoTargetType,
  isUf,
  normalizeInviteCode,
  type CondoDetail,
  type CondoEndorsement,
  type CondoInterestList,
  type CondoListResponse,
  type CondoRecommendation,
  type CondoRole,
  type CondoSummary,
  type CondoTargetType,
} from '../../shared/condo.ts';
import { generateInviteCode } from './code.ts';
import { registerCondoFloorPlanRoutes } from './floorPlans.ts';

export interface CondoDependencies {
  requireUser: (req: Request) => Promise<AuthUser>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND = 'Condomínio não encontrado.';

// ---- Validação de entrada ----

/** Texto de uma linha: aparado, sem caracteres de controle, com limite. Vazio vira null quando opcional. */
function oneLine(value: unknown, max: number, label: string, required: true): string;
function oneLine(value: unknown, max: number, label: string, required?: false): string | null;
function oneLine(value: unknown, max: number, label: string, required = false): string | null {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `Informe ${label}.`);
    return null;
  }
  if (typeof value !== 'string') throw new HttpError(400, `Confira ${label}.`);
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) {
    if (required) throw new HttpError(400, `Informe ${label}.`);
    return null;
  }
  if (text.length > max) throw new HttpError(400, `${capitalize(label)} pode ter até ${max} caracteres.`);
  if (hasControlChars(text)) throw new HttpError(400, `${capitalize(label)} tem caracteres que não aceitamos.`);
  return text;
}

/** Texto de várias linhas (comentário, descrição): mantém quebras de linha, limita a 3 seguidas. */
function multiLine(value: unknown, max: number, label: string) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new HttpError(400, `Confira ${label}.`);
  const text = value.replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > max) throw new HttpError(400, `${capitalize(label)} pode ter até ${max} caracteres.`);
  if (hasControlChars(text.replaceAll('\n', ' '))) throw new HttpError(400, `${capitalize(label)} tem caracteres que não aceitamos.`);
  return text;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Apelido exibido aos vizinhos. Não aceita "@" para ninguém expor o e-mail sem querer. */
export function parseNickname(value: unknown) {
  const nickname = oneLine(value, CONDO_LIMITS.nickname, 'o apelido');
  if (nickname && nickname.includes('@')) throw new HttpError(400, 'Use um apelido, não um e-mail.');
  return nickname;
}

function parseRating(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) throw new HttpError(400, 'Dê uma nota de 1 a 5.');
  return value;
}

function parseService(value: unknown) {
  if (!isCondoService(value)) throw new HttpError(400, 'Escolha o tipo de serviço.');
  return value;
}

function parseId(value: unknown) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new HttpError(404, 'Não encontramos o que você procurou.');
  return value;
}

function parseCondoId(value: unknown) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new HttpError(404, NOT_FOUND);
  return value;
}

// ---- Acesso ----

interface Membership { role: CondoRole; nickname: string | null; block: string | null; unit: string | null }

async function requireMember(queryable: Queryable, condoId: string, userId: string): Promise<Membership> {
  const result = await queryable.query<Membership>(
    'SELECT role, nickname, block, unit FROM condo_members WHERE condo_id = $1 AND user_id = $2',
    [condoId, userId],
  );
  if (!result.rows[0]) throw new HttpError(404, NOT_FOUND);
  return result.rows[0];
}

/** Trava a conta enquanto conta os empreendimentos dela: duas entradas ao mesmo tempo não passam do limite. */
async function assertCanJoinAnother(client: Queryable, userId: string) {
  await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
  const result = await client.query<{ total: number }>('SELECT count(*)::int AS total FROM condo_members WHERE user_id = $1', [userId]);
  if ((result.rows[0]?.total ?? 0) >= CONDO_LIMITS.condosPerAccount) {
    throw new HttpError(409,
      `Você já participa de ${CONDO_LIMITS.condosPerAccount} condomínios, o máximo por conta. Saia de um deles para entrar em outro.`,
      'CONDO_LIMIT');
  }
}

/**
 * Tentativas erradas de código por conta (além do limite por IP da rota): depois de 5 erros em 15 minutos, a conta
 * espera, mesmo com o código certo. Fica em memória, como os outros limites de taxa do servidor.
 */
const JOIN_FAILURE_LIMIT = 5;
const JOIN_FAILURE_WINDOW_MS = 15 * 60_000;
const joinFailures = new Map<string, { count: number; expires: number }>();

function joinLockedFor(userId: string) {
  const now = Date.now();
  for (const [key, value] of joinFailures) if (value.expires <= now) joinFailures.delete(key);
  const entry = joinFailures.get(userId);
  return entry && entry.count >= JOIN_FAILURE_LIMIT ? Math.ceil((entry.expires - now) / 1000) : 0;
}

function recordJoinFailure(userId: string) {
  const now = Date.now();
  const entry = joinFailures.get(userId) ?? { count: 0, expires: now + JOIN_FAILURE_WINDOW_MS };
  entry.count++;
  joinFailures.set(userId, entry);
}

/** Só para testes: zera as tentativas erradas guardadas em memória. */
export function resetCondoJoinFailuresForTests() {
  joinFailures.clear();
}

// ---- Leitura ----

async function condoSummaries(queryable: Queryable, userId: string, condoId?: string) {
  const result = await queryable.query<{
    id: string; name: string; city: string | null; state: string | null; role: CondoRole; member_count: number; invite_code: string;
  }>(`
    SELECT c.id, c.name, c.city, c.state, m.role, c.invite_code,
      (SELECT count(*)::int FROM condo_members all_members WHERE all_members.condo_id = c.id) AS member_count
    FROM condo_members m JOIN condos c ON c.id = m.condo_id
    WHERE m.user_id = $1 AND ($2::uuid IS NULL OR c.id = $2::uuid)
    ORDER BY m.joined_at
  `, [userId, condoId ?? null]);
  return result.rows.map(row => ({
    summary: { id: row.id, name: row.name, city: row.city, state: row.state, role: row.role, memberCount: row.member_count } satisfies CondoSummary,
    inviteCode: row.invite_code,
  }));
}

const displayName = (nickname: string | null) => nickname || CONDO_DEFAULT_NICKNAME;
const iso = (value: Date | string) => new Date(value).toISOString();

async function condoDetail(queryable: Queryable, userId: string, condoId: string): Promise<CondoDetail> {
  const membership = await requireMember(queryable, condoId, userId);
  const isOrganizer = membership.role === 'organizer';
  const [summary] = await condoSummaries(queryable, userId, condoId);
  if (!summary) throw new HttpError(404, NOT_FOUND);

  // Apelido de quem escreveu vem da própria participação no condomínio; quem saiu já ficou sem autor (Vizinho(a)).
  const recommendations = await queryable.query<{
    id: string; author_id: string | null; service: string; provider_name: string; contact: string | null; rating: number;
    comment: string; price_range: string | null; hidden_at: Date | null; created_at: Date; nickname: string | null;
  }>(`
    SELECT r.id, r.author_id, r.service, r.provider_name, r.contact, r.rating, r.comment, r.price_range, r.hidden_at, r.created_at,
      m.nickname
    FROM condo_recommendations r
    LEFT JOIN condo_members m ON m.condo_id = r.condo_id AND m.user_id = r.author_id
    WHERE r.condo_id = $1 AND (r.hidden_at IS NULL OR $2 OR r.author_id = $3)
    ORDER BY r.created_at DESC
    LIMIT 300
  `, [condoId, isOrganizer, userId]);
  const ids = recommendations.rows.map(row => row.id);
  const endorsements = ids.length ? await queryable.query<{
    id: string; recommendation_id: string; user_id: string | null; rating: number; comment: string; hidden_at: Date | null;
    created_at: Date; nickname: string | null;
  }>(`
    SELECT e.id, e.recommendation_id, e.user_id, e.rating, e.comment, e.hidden_at, e.created_at, m.nickname
    FROM condo_endorsements e
    LEFT JOIN condo_members m ON m.condo_id = $2 AND m.user_id = e.user_id
    WHERE e.recommendation_id = ANY($1::uuid[]) AND (e.hidden_at IS NULL OR $3 OR e.user_id = $4)
    ORDER BY e.created_at
  `, [ids, condoId, isOrganizer, userId]) : { rows: [] };

  const byRecommendation = new Map<string, CondoEndorsement[]>();
  for (const row of endorsements.rows) {
    const list = byRecommendation.get(row.recommendation_id) ?? [];
    list.push({
      id: row.id, authorName: displayName(row.nickname), rating: row.rating, comment: row.comment, createdAt: iso(row.created_at),
      mine: row.user_id === userId, hidden: Boolean(row.hidden_at),
    });
    byRecommendation.set(row.recommendation_id, list);
  }

  const lists = await queryable.query<{
    id: string; author_id: string | null; title: string; description: string; service: string; closed_at: Date | null;
    hidden_at: Date | null; created_at: Date; nickname: string | null; interest_count: number; interested: boolean;
  }>(`
    SELECT l.id, l.author_id, l.title, l.description, l.service, l.closed_at, l.hidden_at, l.created_at, m.nickname,
      (SELECT count(*)::int FROM condo_interests i WHERE i.list_id = l.id) AS interest_count,
      EXISTS (SELECT 1 FROM condo_interests i WHERE i.list_id = l.id AND i.user_id = $3) AS interested
    FROM condo_interest_lists l
    LEFT JOIN condo_members m ON m.condo_id = l.condo_id AND m.user_id = l.author_id
    WHERE l.condo_id = $1 AND (l.hidden_at IS NULL OR $2 OR l.author_id = $3)
    ORDER BY (l.closed_at IS NOT NULL), l.created_at DESC
    LIMIT 200
  `, [condoId, isOrganizer, userId]);

  return {
    condo: { ...summary.summary, inviteCode: summary.inviteCode },
    me: { nickname: membership.nickname, block: membership.block, unit: membership.unit },
    recommendations: recommendations.rows.map((row): CondoRecommendation => {
      const related = byRecommendation.get(row.id) ?? [];
      const ratings = [row.rating, ...related.filter(item => !item.hidden).map(item => item.rating)];
      return {
        id: row.id,
        service: isCondoService(row.service) ? row.service : 'outro',
        providerName: row.provider_name,
        contact: row.contact,
        rating: row.rating,
        comment: row.comment,
        priceRange: isCondoPriceRange(row.price_range) ? row.price_range : null,
        createdAt: iso(row.created_at),
        authorName: displayName(row.nickname),
        mine: row.author_id === userId,
        hidden: Boolean(row.hidden_at),
        endorsements: related,
        averageRating: Math.round((ratings.reduce((sum, value) => sum + value, 0) / ratings.length) * 10) / 10,
      };
    }),
    lists: lists.rows.map((row): CondoInterestList => ({
      id: row.id,
      title: row.title,
      description: row.description,
      service: isCondoService(row.service) ? row.service : 'outro',
      interestCount: row.interest_count,
      interested: row.interested,
      mine: row.author_id === userId,
      closed: Boolean(row.closed_at),
      hidden: Boolean(row.hidden_at),
      createdAt: iso(row.created_at),
      authorName: displayName(row.nickname),
    })),
  };
}

/** Confere que o conteúdo é deste condomínio. Devolve o autor (para as ações de quem escreveu). */
async function findTarget(queryable: Queryable, condoId: string, type: CondoTargetType, targetId: string) {
  const sql = {
    recommendation: 'SELECT author_id FROM condo_recommendations WHERE id = $1 AND condo_id = $2',
    list: 'SELECT author_id FROM condo_interest_lists WHERE id = $1 AND condo_id = $2',
    endorsement: `SELECT e.user_id AS author_id FROM condo_endorsements e JOIN condo_recommendations r ON r.id = e.recommendation_id
      WHERE e.id = $1 AND r.condo_id = $2`,
  }[type];
  const result = await queryable.query<{ author_id: string | null }>(sql, [targetId, condoId]);
  if (!result.rows[0]) throw new HttpError(404, 'Não encontramos o que você procurou.');
  return result.rows[0];
}

// ---- Rotas ----

async function insertCondo(client: Queryable, input: { name: string; city: string | null; state: string | null; userId: string }) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const id = randomUUID();
    const code = generateInviteCode();
    const inserted = await client.query<{ id: string }>(`
      INSERT INTO condos (id, name, city, state, invite_code, created_by) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (invite_code) DO NOTHING RETURNING id
    `, [id, input.name, input.city, input.state, code, input.userId]);
    if (inserted.rows[0]) return id;
  }
  throw new HttpError(503, 'Não conseguimos criar o código agora. Tente de novo.');
}

export function registerCondoRoutes(router: Router, deps: CondoDependencies) {
  const { requireUser } = deps;
  const createLimit = rateLimit(10, 60 * 60_000, 'Muitos condomínios criados em seguida. Tente de novo mais tarde.');
  // Entrada pelo código: limite forte por IP, além do limite de erros por conta (joinFailures).
  const joinLimit = rateLimit(30, 15 * 60_000, 'Muitas tentativas de código. Aguarde alguns minutos e tente de novo.');
  const writeLimit = rateLimit(60, 10 * 60_000, 'Muitas ações seguidas. Aguarde um instante e tente de novo.');
  const toggleLimit = rateLimit(120, 10 * 60_000, 'Muitas ações seguidas. Aguarde um instante e tente de novo.');

  const member = async (req: Request) => {
    const user = await requireUser(req);
    const condoId = parseCondoId(req.params.condoId);
    const membership = await requireMember(getPool(), condoId, user.id);
    return { user, condoId, membership };
  };

  router.get('/condos', asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const condos = await condoSummaries(getPool(), user.id);
    const body: CondoListResponse = { condos: condos.map(entry => entry.summary), maxCondos: CONDO_LIMITS.condosPerAccount };
    res.json(body);
  }));

  router.post('/condos', createLimit, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const name = oneLine(req.body?.name, CONDO_LIMITS.name, 'o nome do condomínio', true);
    const city = oneLine(req.body?.city, CONDO_LIMITS.city, 'a cidade');
    const stateValue = oneLine(req.body?.state, 2, 'a UF');
    const state = stateValue ? stateValue.toUpperCase() : null;
    if (state && !isUf(state)) throw new HttpError(400, 'Escolha uma UF válida.');
    const nickname = parseNickname(req.body?.nickname);
    const condoId = await withTransaction(async client => {
      await assertCanJoinAnother(client, user.id);
      const id = await insertCondo(client, { name, city, state, userId: user.id });
      await client.query(
        `INSERT INTO condo_members (condo_id, user_id, role, nickname) VALUES ($1, $2, 'organizer', $3)`,
        [id, user.id, nickname],
      );
      return id;
    });
    captureServerEvent(user.id, 'condo_created', { has_city: Boolean(city), has_nickname: Boolean(nickname) });
    res.status(201).json(await condoDetail(getPool(), user.id, condoId));
  }));

  router.post('/condos/join', joinLimit, asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const wait = joinLockedFor(user.id);
    if (wait) {
      res.set('Retry-After', String(wait));
      throw new HttpError(429, 'Muitos códigos errados seguidos. Aguarde alguns minutos e confira o código com quem te convidou.');
    }
    const code = normalizeInviteCode(req.body?.code);
    const nickname = parseNickname(req.body?.nickname);
    const found = code
      ? await getPool().query<{ id: string }>('SELECT id FROM condos WHERE invite_code = $1', [code])
      : { rows: [] as { id: string }[] };
    const condoId = found.rows[0]?.id;
    if (!condoId) {
      recordJoinFailure(user.id);
      throw new HttpError(404, 'Não achamos um condomínio com esse código. Confira as letras e números com quem te convidou.', 'CONDO_CODE_NOT_FOUND');
    }
    const joined = await withTransaction(async client => {
      const already = await client.query('SELECT 1 FROM condo_members WHERE condo_id = $1 AND user_id = $2', [condoId, user.id]);
      if (already.rows[0]) return false;
      await assertCanJoinAnother(client, user.id);
      await client.query(
        `INSERT INTO condo_members (condo_id, user_id, role, nickname) VALUES ($1, $2, 'member', $3) ON CONFLICT DO NOTHING`,
        [condoId, user.id, nickname],
      );
      return true;
    });
    if (joined) captureServerEvent(user.id, 'condo_joined', { has_nickname: Boolean(nickname) });
    res.status(joined ? 201 : 200).json(await condoDetail(getPool(), user.id, condoId));
  }));

  router.get('/condos/:condoId', asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    res.json(await condoDetail(getPool(), user.id, parseCondoId(req.params.condoId)));
  }));

  // Apelido, bloco e unidade da própria pessoa. Bloco e unidade nunca saem para outros.
  router.patch('/condos/:condoId/me', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId, membership } = await member(req);
    const body = req.body ?? {};
    const nickname = 'nickname' in body ? parseNickname(body.nickname) : membership.nickname;
    const block = 'block' in body ? oneLine(body.block, CONDO_LIMITS.block, 'o bloco ou torre') : membership.block;
    const unit = 'unit' in body ? oneLine(body.unit, CONDO_LIMITS.unit, 'a unidade') : membership.unit;
    await getPool().query(
      'UPDATE condo_members SET nickname = $3, block = $4, unit = $5 WHERE condo_id = $1 AND user_id = $2',
      [condoId, user.id, nickname, block, unit],
    );
    res.json(await condoDetail(getPool(), user.id, condoId));
  }));

  // Sair: as indicações e "também contratei" ficam, sem autor (aparecem como Vizinho(a)); os interesses marcados saem
  // da contagem; listas abertas por quem saiu são encerradas. Organizador que sai passa o papel a quem entrou antes.
  router.delete('/condos/:condoId/me', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    await withTransaction(async client => {
      await client.query('SELECT id FROM condos WHERE id = $1 FOR UPDATE', [condoId]);
      const current = await client.query<{ role: CondoRole }>(
        'SELECT role FROM condo_members WHERE condo_id = $1 AND user_id = $2', [condoId, user.id]);
      if (!current.rows[0]) throw new HttpError(404, NOT_FOUND);
      await client.query(`DELETE FROM condo_interests i USING condo_interest_lists l
        WHERE i.list_id = l.id AND l.condo_id = $1 AND i.user_id = $2`, [condoId, user.id]);
      await client.query('UPDATE condo_recommendations SET author_id = NULL WHERE condo_id = $1 AND author_id = $2', [condoId, user.id]);
      await client.query(`UPDATE condo_endorsements e SET user_id = NULL FROM condo_recommendations r
        WHERE r.id = e.recommendation_id AND r.condo_id = $1 AND e.user_id = $2`, [condoId, user.id]);
      await client.query(`UPDATE condo_interest_lists SET author_id = NULL, closed_at = COALESCE(closed_at, now())
        WHERE condo_id = $1 AND author_id = $2`, [condoId, user.id]);
      // Plantas ficam para os vizinhos, sem autor (Vizinho(a)), como as indicações.
      await client.query('UPDATE condo_floor_plans SET author_id = NULL WHERE condo_id = $1 AND author_id = $2', [condoId, user.id]);
      await client.query('DELETE FROM condo_members WHERE condo_id = $1 AND user_id = $2', [condoId, user.id]);
      if (current.rows[0].role === 'organizer') {
        const next = await client.query<{ user_id: string }>(
          'SELECT user_id FROM condo_members WHERE condo_id = $1 ORDER BY joined_at, user_id LIMIT 1', [condoId]);
        if (next.rows[0]) {
          await client.query(`UPDATE condo_members SET role = 'organizer' WHERE condo_id = $1 AND user_id = $2`, [condoId, next.rows[0].user_id]);
        } else {
          // Ninguém mais mora lá: o condomínio e o que foi escrito nele deixam de existir.
          await client.query('DELETE FROM condos WHERE id = $1', [condoId]);
        }
      }
    });
    res.status(204).end();
  }));

  // Código novo (o antigo deixa de valer). Só a organização, para quando o código vazou para fora do prédio.
  router.post('/condos/:condoId/code', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId, membership } = await member(req);
    if (membership.role !== 'organizer') throw new HttpError(403, 'Só a organização do condomínio pode trocar o código.');
    let changed = false;
    for (let attempt = 0; attempt < 6 && !changed; attempt++) {
      const result = await getPool().query(`
        UPDATE condos SET invite_code = $2, updated_at = now() WHERE id = $1
          AND NOT EXISTS (SELECT 1 FROM condos WHERE invite_code = $2)
      `, [condoId, generateInviteCode()]);
      changed = (result.rowCount ?? 0) > 0;
    }
    if (!changed) throw new HttpError(503, 'Não conseguimos trocar o código agora. Tente de novo.');
    res.json(await condoDetail(getPool(), user.id, condoId));
  }));

  router.post('/condos/:condoId/recommendations', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const body = req.body ?? {};
    const service = parseService(body.service);
    const providerName = oneLine(body.providerName, CONDO_LIMITS.providerName, 'o nome do prestador', true);
    const rating = parseRating(body.rating);
    const comment = multiLine(body.comment, CONDO_LIMITS.comment, 'o comentário');
    if (body.priceRange !== undefined && body.priceRange !== null && body.priceRange !== '' && !isCondoPriceRange(body.priceRange)) {
      throw new HttpError(400, 'Escolha uma faixa de preço da lista.');
    }
    const priceRange = isCondoPriceRange(body.priceRange) ? body.priceRange : null;
    // Sem a marca de autorização, o contato não é salvo (nem validado): é dado de terceiro.
    const authorized = body.contactAuthorized === true;
    let contact: string | null = null;
    if (authorized && typeof body.contact === 'string' && body.contact.trim()) {
      const problem = contactError(body.contact);
      if (problem) throw new HttpError(400, problem);
      contact = body.contact.trim();
    }
    const id = randomUUID();
    await getPool().query(`
      INSERT INTO condo_recommendations (id, condo_id, author_id, service, provider_name, contact, contact_authorized, rating, comment, price_range)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `, [id, condoId, user.id, service, providerName, contact, Boolean(contact), rating, comment, priceRange]);
    captureServerEvent(user.id, 'condo_recommendation_added', { service, rating, has_contact: Boolean(contact), has_price_range: Boolean(priceRange) });
    res.status(201).json(await condoDetail(getPool(), user.id, condoId));
  }));

  router.delete('/condos/:condoId/recommendations/:id', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const id = parseId(req.params.id);
    const target = await findTarget(getPool(), condoId, 'recommendation', id);
    if (target.author_id !== user.id) throw new HttpError(403, 'Só quem escreveu a indicação pode apagá-la.');
    await getPool().query('DELETE FROM condo_recommendations WHERE id = $1 AND condo_id = $2', [id, condoId]);
    res.json(await condoDetail(getPool(), user.id, condoId));
  }));

  // "Também contratei": um por pessoa em cada indicação. Quem indicou não confirma a própria indicação.
  router.post('/condos/:condoId/recommendations/:id/endorsements', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const id = parseId(req.params.id);
    const result = await getPool().query<{ author_id: string | null; hidden_at: Date | null }>(
      'SELECT author_id, hidden_at FROM condo_recommendations WHERE id = $1 AND condo_id = $2', [id, condoId]);
    const recommendation = result.rows[0];
    if (!recommendation || recommendation.hidden_at) throw new HttpError(404, 'Não encontramos essa indicação.');
    if (recommendation.author_id === user.id) throw new HttpError(400, 'Essa indicação é sua. Conte aqui só quando contratar o que outra pessoa indicou.');
    const rating = parseRating(req.body?.rating);
    const comment = multiLine(req.body?.comment, CONDO_LIMITS.endorsementComment, 'o comentário');
    const inserted = await getPool().query(`
      INSERT INTO condo_endorsements (id, recommendation_id, user_id, rating, comment) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (recommendation_id, user_id) DO NOTHING
    `, [randomUUID(), id, user.id, rating, comment]);
    if (!inserted.rowCount) throw new HttpError(409, 'Você já contou que contratou esse prestador.', 'CONDO_ALREADY_ENDORSED');
    res.status(201).json(await condoDetail(getPool(), user.id, condoId));
  }));

  router.delete('/condos/:condoId/endorsements/:id', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const id = parseId(req.params.id);
    const target = await findTarget(getPool(), condoId, 'endorsement', id);
    if (target.author_id !== user.id) throw new HttpError(403, 'Só quem escreveu pode apagar.');
    await getPool().query('DELETE FROM condo_endorsements WHERE id = $1', [id]);
    res.json(await condoDetail(getPool(), user.id, condoId));
  }));

  router.post('/condos/:condoId/lists', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const title = oneLine(req.body?.title, CONDO_LIMITS.listTitle, 'o título', true);
    const description = multiLine(req.body?.description, CONDO_LIMITS.listDescription, 'a descrição');
    const service = parseService(req.body?.service);
    const id = randomUUID();
    await getPool().query(`
      INSERT INTO condo_interest_lists (id, condo_id, author_id, title, description, service) VALUES ($1, $2, $3, $4, $5, $6)
    `, [id, condoId, user.id, title, description, service]);
    // Quem abre a lista já conta como interessado.
    await getPool().query('INSERT INTO condo_interests (list_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, user.id]);
    captureServerEvent(user.id, 'condo_interest_toggled', { interested: true, service, created_list: true });
    res.status(201).json(await condoDetail(getPool(), user.id, condoId));
  }));

  router.post('/condos/:condoId/lists/:id/interest', toggleLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const id = parseId(req.params.id);
    if (typeof req.body?.interested !== 'boolean') throw new HttpError(400, 'Diga se tem interesse ou não.');
    const interested = req.body.interested as boolean;
    const list = await getPool().query<{ closed_at: Date | null; hidden_at: Date | null; service: string }>(
      'SELECT closed_at, hidden_at, service FROM condo_interest_lists WHERE id = $1 AND condo_id = $2', [id, condoId]);
    if (!list.rows[0] || list.rows[0].hidden_at) throw new HttpError(404, 'Não encontramos essa lista.');
    if (list.rows[0].closed_at) throw new HttpError(409, 'Essa lista já foi encerrada.', 'CONDO_LIST_CLOSED');
    if (interested) {
      await getPool().query('INSERT INTO condo_interests (list_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, user.id]);
    } else {
      await getPool().query('DELETE FROM condo_interests WHERE list_id = $1 AND user_id = $2', [id, user.id]);
    }
    const count = await getPool().query<{ total: number }>('SELECT count(*)::int AS total FROM condo_interests WHERE list_id = $1', [id]);
    captureServerEvent(user.id, 'condo_interest_toggled', { interested, service: list.rows[0].service, created_list: false });
    res.json({ interestCount: count.rows[0]?.total ?? 0, interested });
  }));

  router.post('/condos/:condoId/lists/:id/close', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const id = parseId(req.params.id);
    const target = await findTarget(getPool(), condoId, 'list', id);
    if (target.author_id !== user.id) throw new HttpError(403, 'Só quem criou a lista pode encerrar.');
    await getPool().query('UPDATE condo_interest_lists SET closed_at = COALESCE(closed_at, now()) WHERE id = $1', [id]);
    res.json(await condoDetail(getPool(), user.id, condoId));
  }));

  router.delete('/condos/:condoId/lists/:id', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const id = parseId(req.params.id);
    const target = await findTarget(getPool(), condoId, 'list', id);
    if (target.author_id !== user.id) throw new HttpError(403, 'Só quem criou a lista pode apagá-la.');
    await getPool().query('DELETE FROM condo_interest_lists WHERE id = $1', [id]);
    res.json(await condoDetail(getPool(), user.id, condoId));
  }));

  // Organização oculta (ou mostra de novo) qualquer conteúdo do condomínio.
  router.post('/condos/:condoId/moderation', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId, membership } = await member(req);
    if (membership.role !== 'organizer') throw new HttpError(403, 'Só a organização do condomínio pode ocultar conteúdo.');
    const type = req.body?.targetType;
    if (!isCondoTargetType(type)) throw new HttpError(400, 'Conteúdo inválido.');
    const id = parseId(req.body?.targetId);
    if (typeof req.body?.hidden !== 'boolean') throw new HttpError(400, 'Diga se é para ocultar ou mostrar.');
    await findTarget(getPool(), condoId, type, id);
    const table = { recommendation: 'condo_recommendations', list: 'condo_interest_lists', endorsement: 'condo_endorsements' }[type];
    await getPool().query(
      `UPDATE ${table} SET hidden_at = CASE WHEN $2 THEN now() ELSE NULL END, hidden_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END WHERE id = $1`,
      [id, req.body.hidden, user.id],
    );
    getLogger().info({ event: 'condo.moderation', condoId, targetType: type, targetId: id, hidden: req.body.hidden }, 'Conteúdo do condomínio moderado.');
    res.json(await condoDetail(getPool(), user.id, condoId));
  }));

  // Denúncia: fica registrada para a equipe (tabela condo_reports e log), uma por pessoa por conteúdo.
  router.post('/condos/:condoId/reports', writeLimit, asyncHandler(async (req, res) => {
    const { user, condoId } = await member(req);
    const type = req.body?.targetType;
    if (!isCondoTargetType(type)) throw new HttpError(400, 'Conteúdo inválido.');
    const id = parseId(req.body?.targetId);
    const reason = req.body?.reason;
    if (!isCondoReportReason(reason)) throw new HttpError(400, 'Escolha o motivo da denúncia.');
    await findTarget(getPool(), condoId, type, id);
    const reportId = randomUUID();
    const inserted = await getPool().query(`
      INSERT INTO condo_reports (id, condo_id, reporter_id, target_type, target_id, reason) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (reporter_id, target_type, target_id) DO NOTHING
    `, [reportId, condoId, user.id, type, id, reason]);
    if (inserted.rowCount) {
      getLogger().warn({ event: 'condo.report', reportId, condoId, targetType: type, targetId: id, reason }, 'Denúncia de conteúdo no condomínio.');
    }
    res.status(201).json({ reported: true });
  }));

  // Medidas da planta (server/condo/floorPlans.ts).
  registerCondoFloorPlanRoutes(router, { requireUser, requireMember });
}
