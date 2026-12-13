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
  assert.deepEqual((await owner.call(limitsPath)).data, { free: true, environments: 2, itemsPerEnvironment: 10 });
  assert.deepEqual((await editor.call(limitsPath)).data, { free: true, environments: 2, itemsPerEnvironment: 10 });
  await query("UPDATE users SET plan = 'monthly' WHERE id = $1", [ownerId]);
  assert.deepEqual((await editor.call(limitsPath)).data, { free: false, environments: null, itemsPerEnvironment: null });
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
} finally {
  server?.closeAllConnections();
  if (server) await new Promise(resolve => server.close(resolve));
  if (pool) await pool.end();
  if (created) await control.query(`DROP SCHEMA "${schema}" CASCADE`);
  await control.end();
}
