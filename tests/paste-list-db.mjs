// "Cole a lista": limites do plano para a prévia e o desfazer, com HTTP de verdade e PostgreSQL num schema descartável.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import pg from 'pg';
import dotenv from 'dotenv';
import { strongPassword } from './strongPassword.mjs';

dotenv.config({ path: '.env.local', quiet: true });
dotenv.config({ quiet: true });
if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL para os testes isolados.');
const databaseUrl = new URL(process.env.DATABASE_URL);
const ssl = process.env.DATABASE_SSL === 'true' || (process.env.DATABASE_SSL !== 'false' && ['require', 'verify-full'].includes(databaseUrl.searchParams.get('sslmode')));
const control = new pg.Pool({ connectionString: databaseUrl.toString(), ssl: ssl ? { rejectUnauthorized: false } : undefined });
const schema = `casamia_colar_test_${randomUUID().replaceAll('-', '')}`;
let server;
let created = false;
let pool;
try {
  await control.query(`CREATE SCHEMA "${schema}"`); created = true;
  databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
  Object.assign(process.env, { DATABASE_URL: databaseUrl.toString(), COOKIE_SECURE: 'false', EMAIL_VERIFICATION_REQUIRED: 'false', MAIL_DRIVER: 'memory', POSTHOG_PROJECT_API_KEY: '', GA4_API_SECRET: '', LOG_LEVEL: 'fatal' });
  const { getPool } = await import('../server/database.ts');
  pool = getPool();
  const { migrateDatabase } = await import('../server/migrations.ts');
  const { registerApiRoutes } = await import('../server/routes.ts');
  await migrateDatabase();
  const app = express(); app.use(express.json()); registerApiRoutes(app);
  server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
  const client = () => {
    let cookie = '';
    return { call: async (path, method = 'GET', body) => {
      const response = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const session = response.headers.getSetCookie().find(value => value.startsWith('enxoval_session='));
      if (session) cookie = session.split(';')[0];
      const raw = await response.text();
      return { status: response.status, data: raw ? JSON.parse(raw) : null };
    } };
  };
  const owner = client(), editor = client(), stranger = client(), anonymous = client();
  async function signup(person, name, plan) {
    const result = await person.call('/auth/register', 'POST', { name, email: `${randomUUID()}@example.invalid`, password: strongPassword() });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    await query('UPDATE users SET plan = $2, onboarding_completed_at = now() WHERE id = $1', [result.data.user.id, plan]);
    return result.data.user.id;
  }
  const ownerId = await signup(owner, 'Ana', 'free'), editorId = await signup(editor, 'Léo', 'monthly');
  await signup(stranger, 'Bia', 'monthly');
  const home = randomUUID(), kitchen = randomUUID();
  await query('INSERT INTO enxovais (id, owner_id, name) VALUES ($1,$2,$3)', [home, ownerId, 'Nosso lar']);
  await query("INSERT INTO enxoval_members (enxoval_id,user_id,role) VALUES ($1,$2,'owner'),($1,$3,'editor')", [home, ownerId, editorId]);
  await query("INSERT INTO categories (id,user_id,enxoval_id,name) VALUES ($1,$2,$3,'Cozinha')", [kitchen, ownerId, home]);
  const limitsPath = `/enxovais/${home}/paste-list/limits`;
  const undoPath = `/enxovais/${home}/paste-list/undo`;

  // Limites: vale o plano de quem é dono, também para quem foi convidado.
  assert.equal((await anonymous.call(limitsPath)).status, 401);
  assert.equal((await stranger.call(limitsPath)).status, 404);
  const freeLimits = { free: true, environments: 2, itemsPerEnvironment: 10, roomSlots: { limit: 2, open: 1, free: 1 }, lockedCategoryIds: [] };
  assert.deepEqual((await owner.call(limitsPath)).data, freeLimits);
  assert.deepEqual((await editor.call(limitsPath)).data, freeLimits);
  await query("UPDATE users SET plan = 'monthly' WHERE id = $1", [ownerId]);
  assert.deepEqual((await editor.call(limitsPath)).data, { free: false, environments: null, itemsPerEnvironment: null, roomSlots: { limit: null, open: 1, free: 0 }, lockedCategoryIds: [] });
  await query("UPDATE users SET plan = 'free' WHERE id = $1", [ownerId]);
  console.log('PASS: limites do plano do dono para a prévia, com 401 sem sessão e 404 fora do enxoval.');

  // A colagem cria pela rota de itens de sempre, com o limite do plano gratuito valendo no servidor.
  const createItem = (person, name, categoryName) => person.call('/items', 'POST', { enxovalId: home, name, categoryName, placement: 'end' });
  const pasted = [];
  for (const name of ['Panela', 'Pratos']) pasted.push((await createItem(owner, name, 'Cozinha')).data);
  const bathroom = await createItem(owner, 'Toalha', 'Banheiro');
  assert.equal(bathroom.status, 201);
  pasted.push(bathroom.data);
  const third = await createItem(owner, 'Sofá', 'Sala');
  assert.equal(third.status, 403); assert.equal(third.data.code, 'LIMIT_REACHED_ENVIRONMENTS');
  const editorItem = (await createItem(editor, 'Do Léo', 'Cozinha')).data;
  const oldItem = (await createItem(owner, 'Antigo', 'Cozinha')).data;
  await query("UPDATE items SET created_at = now() - interval '2 hours' WHERE id = $1", [oldItem.item.id]);
  const newCategories = [bathroom.data.category.id];

  // Desfazer: validação e acesso.
  const undo = { itemIds: [...pasted.map(row => row.item.id), editorItem.item.id, oldItem.item.id], categoryIds: [...newCategories, kitchen] };
  assert.equal((await anonymous.call(undoPath, 'POST', undo)).status, 401);
  assert.equal((await stranger.call(undoPath, 'POST', undo)).status, 404);
  for (const body of [{}, { itemIds: [] }, { itemIds: ['x'] }, { itemIds: 'abc' }, { itemIds: Array.from({ length: 201 }, () => randomUUID()) }, { itemIds: [], categoryIds: Array.from({ length: 51 }, () => randomUUID()) }])
    assert.equal((await owner.call(undoPath, 'POST', body)).status, 400, JSON.stringify(body).slice(0, 80));

  // Apaga só o que a própria pessoa criou há pouco e só ambiente que ficou vazio.
  const result = await owner.call(undoPath, 'POST', undo);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.deepEqual(new Set(result.data.removedItems), new Set(pasted.map(row => row.item.id)));
  assert.deepEqual(result.data.removedCategories, newCategories);
  const left = (await query('SELECT name FROM items WHERE enxoval_id = $1 ORDER BY name', [home])).map(row => row.name);
  assert.deepEqual(left, ['Antigo', 'Do Léo']);
  assert.deepEqual((await query('SELECT name FROM categories WHERE enxoval_id = $1', [home])).map(row => row.name), ['Cozinha']);
  // Repetir o desfazer não apaga nada a mais.
  assert.deepEqual((await owner.call(undoPath, 'POST', undo)).data, { removedItems: [], removedCategories: [] });
  // O ambiente que sobrou volta a caber no gratuito.
  assert.equal((await createItem(owner, 'Sofá', 'Sala')).status, 201);
  console.log('PASS: desfazer apaga só os itens recém-criados pela pessoa e os ambientes novos que ficaram vazios.');

  // Casa toda com cadeado: a prévia, montada com o que a rota de limites devolve, nunca manda algo que o servidor recusa.
  const { fitPasteToPlan, defaultPasteRoom } = await import('../src/utils/pasteList.ts');
  const house = randomUUID();
  await query('INSERT INTO enxovais (id, owner_id, name) VALUES ($1,$2,$3)', [house, ownerId, 'Casa toda']);
  await query("INSERT INTO enxoval_members (enxoval_id,user_id,role) VALUES ($1,$2,'owner'),($1,$3,'editor')", [house, ownerId, editorId]);
  const rooms = {};
  for (const [order, name] of ['Cozinha', 'Sala', 'Quarto', 'Banheiro'].entries()) {
    rooms[name] = randomUUID();
    await query('INSERT INTO categories (id,user_id,enxoval_id,name,sort_order) VALUES ($1,$2,$3,$4,$5)', [rooms[name], ownerId, house, name, order]);
  }
  await query("INSERT INTO items (id,user_id,enxoval_id,category_id,name,sort_order) SELECT gen_random_uuid(), $1, $2, $3, 'Item ' || n, n FROM generate_series(1, 9) n", [ownerId, house, rooms.Cozinha]);
  const houseLimitsPath = `/enxovais/${house}/paste-list/limits`;
  assert.equal((await stranger.call(houseLimitsPath)).status, 404);
  let houseLimits = (await editor.call(houseLimitsPath)).data;
  assert.deepEqual(houseLimits.roomSlots, { limit: 2, open: 2, free: 0 });
  assert.deepEqual(houseLimits.lockedCategoryIds, [rooms.Quarto, rooms.Banheiro]);

  // O servidor recusa cômodo trancado e cômodo novo sem vaga (é o que a prévia tem que prever).
  const createIn = (person, enxovalId, body) => person.call('/items', 'POST', { enxovalId, placement: 'end', ...body });
  const lockedTry = await createIn(owner, house, { name: 'Lençol', categoryId: rooms.Quarto });
  assert.equal(lockedTry.status, 403); assert.equal(lockedTry.data.code, 'LIMIT_REACHED_LOCKED_ROOM');
  const noSlotTry = await createIn(owner, house, { name: 'Rede', categoryName: 'Varanda' });
  assert.equal(noSlotTry.status, 403); assert.equal(noSlotTry.data.code, 'LIMIT_REACHED_ENVIRONMENTS');

  async function previewAndSend(person, list) {
    const limits = (await person.call(houseLimitsPath)).data;
    const categories = await query('SELECT c.id, c.name, (SELECT COUNT(*)::int FROM items i WHERE i.category_id = c.id) AS count FROM categories c WHERE c.enxoval_id = $1 ORDER BY c.sort_order', [house]);
    const lockedIds = new Set(limits.lockedCategoryIds);
    const existing = categories.map(row => ({ name: row.name, itemCount: row.count, locked: lockedIds.has(row.id) }));
    const open = categories.filter(row => !lockedIds.has(row.id)).map(row => row.name);
    const fallback = defaultPasteRoom(null, open, list, existing.filter(row => row.locked).map(row => row.name));
    const fit = fitPasteToPlan(list.map(categoryName => ({ categoryName, included: true })), existing,
      { environments: limits.environments, itemsPerEnvironment: limits.itemsPerEnvironment, freeSlots: limits.roomSlots.limit === null ? null : limits.roomSlots.free },
      { fallback });
    const idByName = new Map(categories.map(row => [row.name.toLowerCase(), row.id]));
    const statuses = [];
    for (const [index, block] of fit.blocked.entries()) {
      if (block) continue;
      const target = fit.targets[index];
      const categoryId = idByName.get(target.toLowerCase());
      const response = await createIn(person, house, { name: `Colado ${index}`, ...(categoryId ? { categoryId } : { categoryName: target }) });
      statuses.push(response.status);
      if (response.status === 201) idByName.set(target.toLowerCase(), response.data.category.id);
    }
    return { fit, statuses };
  }

  // Sem vaga: Quarto e Banheiro ficam de fora (trancados), Varanda vai para o cômodo sugerido aberto (Cozinha, que
  // tinha 9 itens): o primeiro ocupa o 10º lugar e o resto fica marcado como cômodo cheio.
  const first = await previewAndSend(editor, ['Quarto', 'Varanda', 'Varanda', 'Cozinha', 'Cozinha', 'Banheiro']);
  assert.deepEqual(first.fit.blocked, ['locked', null, 'items', 'items', 'items', 'locked']);
  assert.deepEqual(first.fit.redirected, [{ from: 'Varanda', to: 'Cozinha', count: 2 }]);
  assert.deepEqual(first.fit.lockedRooms, ['Quarto', 'Banheiro']);
  assert.equal(first.statuses.length, 1);
  assert.ok(first.statuses.every(status => status === 201), JSON.stringify(first.statuses));
  assert.equal((await query('SELECT COUNT(*)::int AS total FROM items WHERE category_id = $1', [rooms.Quarto]))[0].total, 0);
  assert.equal((await query("SELECT COUNT(*)::int AS total FROM categories WHERE enxoval_id = $1 AND name = 'Varanda'", [house]))[0].total, 0);

  // Com uma vaga livre (a Sala foi apagada), o primeiro cômodo novo nasce aberto e o segundo
  // vai para o sugerido.
  await query('DELETE FROM categories WHERE id = $1', [rooms.Sala]);
  houseLimits = (await owner.call(houseLimitsPath)).data;
  assert.deepEqual(houseLimits.roomSlots, { limit: 2, open: 1, free: 1 });
  const second = await previewAndSend(owner, ['Varanda', 'Escritório', 'Quarto']);
  assert.deepEqual(second.fit.newRooms, ['Varanda']);
  // A Cozinha (sugerido) já está com 10: o Escritório vai para lá e fica marcado como cômodo cheio, sem ir ao servidor.
  assert.deepEqual(second.fit.blocked, [null, 'items', 'locked']);
  assert.deepEqual(second.fit.redirected, [{ from: 'Escritório', to: 'Cozinha', count: 1 }]);
  assert.equal(second.statuses.length, 1);
  assert.ok(second.statuses.every(status => status === 201), JSON.stringify(second.statuses));
  const varanda = await query("SELECT free_slot FROM categories WHERE enxoval_id = $1 AND name = 'Varanda'", [house]);
  assert.deepEqual(varanda, [{ free_slot: true }]);
  assert.deepEqual((await owner.call(houseLimitsPath)).data.roomSlots, { limit: 2, open: 2, free: 0 });
  console.log('PASS: cadeado na colagem: limites trazem vagas e cômodos trancados, e a prévia só manda o que o servidor aceita.');
} finally {
  server?.closeAllConnections();
  if (server) await new Promise(resolve => server.close(resolve));
  if (pool) await pool.end();
  if (created) await control.query(`DROP SCHEMA "${schema}" CASCADE`);
  await control.end();
}
