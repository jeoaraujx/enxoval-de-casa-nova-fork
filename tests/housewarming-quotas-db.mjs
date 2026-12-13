// Chá com cotas: HTTP de verdade + PostgreSQL num schema descartável. Nenhum banco, Pix ou e-mail de verdade é chamado.
import assert from 'node:assert/strict';
import http from 'node:http';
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
const schema = `casamia_cotas_test_${randomUUID().replaceAll('-', '')}`;
let server;
let created = false;
let pool;

/** CRC16-CCITT do BR Code, escrito de novo aqui para conferir o do servidor sem depender dele. */
function crc16(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, 'utf8')) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

try {
  await control.query(`CREATE SCHEMA "${schema}"`); created = true;
  databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
  Object.assign(process.env, { DATABASE_URL: databaseUrl.toString(), COOKIE_SECURE: 'false', EMAIL_VERIFICATION_REQUIRED: 'false', MAIL_DRIVER: 'memory', POSTHOG_PROJECT_API_KEY: '', GA4_API_SECRET: '', LOG_LEVEL: 'fatal' });
  const { getPool } = await import('../server/database.ts');
  pool = getPool();
  const { migrateDatabase } = await import('../server/migrations.ts');
  const { registerApiRoutes } = await import('../server/routes.ts');
  await migrateDatabase();
  await migrateDatabase();
  const app = express(); app.use(express.json()); registerApiRoutes(app);
  server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const port = server.address().port;
  const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

  // Cada convidado sai de um endereço de loopback próprio: o limite de escrita do Chá é por IP.
  let nextAddress = 2;
  const client = (localAddress = '127.0.0.1') => {
    let cookie = '';
    return { call: (path, method = 'GET', body) => new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const request = http.request({ host: '127.0.0.1', port, path: `/api${path}`, method, localAddress,
        headers: { Cookie: cookie, 'Content-Type': 'application/json', ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}) } }, response => {
        const session = (response.headers['set-cookie'] ?? []).find(value => value.startsWith('enxoval_session='));
        if (session) cookie = session.split(';')[0];
        let raw = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { raw += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, data: raw ? JSON.parse(raw) : null }));
      });
      request.on('error', reject);
      if (payload) request.write(payload);
      request.end();
    }) };
  };
  const guest = () => client(`127.0.0.${nextAddress++}`);
  const owner = client(), editor = client(), stranger = client(), anonymous = client();
  async function signup(person, name) {
    const result = await person.call('/auth/register', 'POST', { name, email: `${randomUUID()}@example.invalid`, password: strongPassword() });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    await query("UPDATE users SET plan = 'monthly', onboarding_completed_at = now() WHERE id = $1", [result.data.user.id]);
    return result.data.user.id;
  }
  const ownerId = await signup(owner, 'Ana'), editorId = await signup(editor, 'Léo');
  await signup(stranger, 'Bia');
  const home = { id: randomUUID(), categoryId: randomUUID() };
  await query('INSERT INTO enxovais (id, owner_id, name) VALUES ($1,$2,$3)', [home.id, ownerId, 'Nosso lar']);
  await query("INSERT INTO enxoval_members (enxoval_id,user_id,role) VALUES ($1,$2,'owner'),($1,$3,'editor')", [home.id, ownerId, editorId]);
  await query("INSERT INTO categories (id,user_id,enxoval_id,name) VALUES ($1,$2,$3,'Cozinha')", [home.categoryId, ownerId, home.id]);
  async function item(name, priceCents, status = 'researching') {
    const id = randomUUID();
    await query('INSERT INTO items (id,user_id,enxoval_id,category_id,name,status,price_cents) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, ownerId, home.id, home.categoryId, name, status, priceCents]);
    return id;
  }
  const fridge = await item('Geladeira', 300000);
  const sofa = await item('Sofá', 250000);
  const cheap = await item('Abridor', 1500);
  const unpriced = await item('Tapete', null);
  const pan = await item('Panela', 20000);
  const outside = await item('Fora do convite', 500000);

  const path = `/enxovais/${home.id}/housewarming`;
  const settings = { slug: 'cha-da-ana', title: 'Nosso Chá de Casa Nova', message: 'Venha!', eventDate: null, isPublic: true,
    itemIds: [fridge, sofa, cheap, unpriced, pan],
    pix: { keyType: 'random', key: '123e4567-e12b-12d1-a456-426655440000', receiverName: 'Ana de Tal', city: 'São Paulo' } };
  const quotaPath = itemId => `${path}/quotas/${itemId}`;

  // Antes do convite salvo não há o que dividir.
  assert.equal((await owner.call(quotaPath(fridge), 'PUT', { count: 3 })).status, 409);
  const saved = await owner.call(path, 'PUT', settings);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(saved.data.quotas, []);
  const publicCode = saved.data.list.publicCode;
  const publicPath = `/public/housewarming/${publicCode}`;

  // Autorização: sem sessão 401, fora do enxoval 404, quem foi convidado não divide (403), plano gratuito bloqueia.
  assert.equal((await anonymous.call(quotaPath(fridge), 'PUT', { count: 3 })).status, 401);
  assert.equal((await stranger.call(quotaPath(fridge), 'PUT', { count: 3 })).status, 404);
  assert.equal((await editor.call(quotaPath(fridge), 'PUT', { count: 3 })).status, 403);
  await query("UPDATE users SET plan = 'free' WHERE id = $1", [ownerId]);
  const free = await owner.call(quotaPath(fridge), 'PUT', { count: 3 });
  assert.equal(free.status, 403); assert.equal(free.data.code, 'SUBSCRIPTION_REQUIRED');
  await query("UPDATE users SET plan = 'monthly' WHERE id = $1", [ownerId]);

  // Validação da divisão.
  for (const body of [{}, { count: 3, valueCents: 50000 }, { count: 1 }, { count: 21 }, { count: 2.5 }, { count: '3' }, { valueCents: 999 }, { valueCents: 300000 }, { valueCents: 10000 }])
    assert.equal((await owner.call(quotaPath(fridge), 'PUT', body)).status, 400, JSON.stringify(body));
  assert.equal((await owner.call(quotaPath(unpriced), 'PUT', { count: 2 })).status, 400);
  assert.equal((await owner.call(quotaPath(cheap), 'PUT', { count: 2 })).status, 400);
  assert.equal((await owner.call(quotaPath(outside), 'PUT', { count: 2 })).status, 400);
  assert.equal((await owner.call(quotaPath('not-a-uuid'), 'PUT', { count: 2 })).status, 400);

  // Por número de cotas e depois por valor de cota (a última ajusta). Sem reservas, a divisão pode mudar.
  let split = await owner.call(quotaPath(fridge), 'PUT', { count: 3 });
  assert.equal(split.status, 200, JSON.stringify(split.data));
  split = await owner.call(quotaPath(fridge), 'PUT', { count: 5 });
  assert.deepEqual(split.data.quotas.map(q => [q.itemId, q.count, q.valueCents, q.lastValueCents, q.reservedQuotas]), [[fridge, 5, 60000, 60000, 0]]);
  split = await owner.call(quotaPath(sofa), 'PUT', { valueCents: 70000 });
  const sofaQuota = split.data.quotas.find(q => q.itemId === sofa);
  assert.deepEqual([sofaQuota.count, sofaQuota.valueCents, sofaQuota.lastValueCents, sofaQuota.totalCents], [4, 70000, 40000, 250000]);
  // Quem foi convidado vê as cotas, mas não mexe.
  assert.equal((await editor.call(path)).data.quotas.length, 2);
  console.log('PASS: dividir em cotas: autorização, plano pago, validação, por número e por valor.');

  // Página pública: cotas só no item dividido; sem nomes nem preço do enxoval.
  let pub = await guest().call(publicPath);
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  const publicFridge = pub.data.items.find(row => row.id === fridge);
  assert.deepEqual(publicFridge.quota, { count: 5, valueCents: 60000, lastValueCents: 60000, remaining: 5 });
  assert.equal(publicFridge.availability, 'available');
  assert.deepEqual(Object.keys(pub.data.items.find(row => row.id === pan)).sort(), ['availability', 'category', 'id', 'name']);

  // Item dividido não aceita reserva inteira; item reservado inteiro não pode ser dividido.
  const whole = { requestId: randomUUID(), itemId: fridge, name: 'Maria', email: 'maria@example.invalid', message: '' };
  assert.equal((await guest().call(`${publicPath}/reservations`, 'POST', whole)).status, 409);
  assert.equal((await guest().call(`${publicPath}/reservations`, 'POST', { ...whole, requestId: randomUUID(), itemId: pan })).status, 201);
  assert.equal((await owner.call(quotaPath(pan), 'PUT', { count: 2 })).status, 409);
  // E cota não vale para item que não foi dividido.
  assert.equal((await guest().call(`${publicPath}/quotas`, 'POST', { ...whole, requestId: randomUUID(), itemId: pan, quotas: 1 })).status, 409);

  // Validação da reserva de cotas.
  const base = { itemId: fridge, name: 'Carla', email: 'carla@example.invalid', message: 'Para gelar a cerveja do Chá!' };
  for (const body of [{ ...base, quotas: 0 }, { ...base, quotas: 21 }, { ...base, quotas: 1.5 }, { ...base, quotas: 1, email: '' }, { ...base, quotas: 1, name: 'A' }, { ...base, quotas: 1, itemId: 'x' }])
    assert.equal((await guest().call(`${publicPath}/quotas`, 'POST', { ...body, requestId: randomUUID() })).status, 400, JSON.stringify(body));
  assert.equal((await guest().call(`${publicPath}/quotas`, 'POST', { ...base, quotas: 6, requestId: randomUUID() })).status, 409);

  // Reserva de 2 cotas: o valor e o Pix com o valor exato voltam na resposta.
  const carla = { ...base, quotas: 2, requestId: randomUUID() };
  const carlaGuest = guest();
  const first = await carlaGuest.call(`${publicPath}/quotas`, 'POST', carla);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.deepEqual([first.data.quotas, first.data.amountCents, first.data.remaining], [2, 120000, 3]);
  assert.match(first.data.pix.payload, /^000201.*5303986540[0-9]1200\.005802BR/);
  assert.ok(first.data.pix.payload.includes('54071200.00'));
  assert.equal(first.data.pix.payload.slice(-4), crc16(first.data.pix.payload.slice(0, -4)));
  // Repetir o mesmo pedido (rede instável) devolve a mesma reserva; mudar os dados com o mesmo id é recusado.
  const replay = await carlaGuest.call(`${publicPath}/quotas`, 'POST', carla);
  assert.equal(replay.status, 200); assert.equal(replay.data.amountCents, 120000); assert.equal(replay.data.pix.payload, first.data.pix.payload);
  assert.equal((await carlaGuest.call(`${publicPath}/quotas`, 'POST', { ...carla, quotas: 1 })).status, 409);
  // Depois da primeira cota, a divisão fica travada.
  assert.equal((await owner.call(quotaPath(fridge), 'PUT', { count: 4 })).status, 409);
  assert.equal((await owner.call(quotaPath(fridge), 'DELETE')).status, 409);
  assert.equal((await owner.call(path, 'PUT', { ...settings, pix: null })).status, 409);
  pub = await guest().call(publicPath);
  assert.deepEqual(pub.data.items.find(row => row.id === fridge).quota, { count: 5, valueCents: 60000, lastValueCents: 60000, remaining: 3 });
  assert.equal(JSON.stringify(pub.data).includes('Carla'), false);
  assert.equal(JSON.stringify(pub.data).includes('carla@example.invalid'), false);
  console.log('PASS: reserva de cotas com Pix de valor exato, idempotência, divisão travada e dados só dos moradores.');

  // Concorrência: faltam 3 cotas e 5 pessoas pedem 1 ao mesmo tempo. Só 3 conseguem.
  const racers = Array.from({ length: 5 }, (_, i) => ({ ...base, quotas: 1, name: `Pessoa ${i + 1}`, email: `p${i}@example.invalid`, requestId: randomUUID() }));
  const race = await Promise.all(racers.map(body => guest().call(`${publicPath}/quotas`, 'POST', body)));
  assert.deepEqual(race.map(result => result.status).sort(), [201, 201, 201, 409, 409]);
  // Quem levou a última cota paga a cota ajustada; a soma fecha no preço.
  let management = (await owner.call(path)).data;
  const fridgeSummary = management.quotas.find(q => q.itemId === fridge);
  assert.deepEqual([fridgeSummary.reservedQuotas, fridgeSummary.reservedCents], [5, 300000]);
  assert.equal(fridgeSummary.reservations.length, 4);
  assert.equal(fridgeSummary.reservations[0].name, 'Carla');
  assert.equal(fridgeSummary.reservations[0].message, base.message);
  pub = await guest().call(publicPath);
  const soldOut = pub.data.items.find(row => row.id === fridge);
  assert.equal(soldOut.availability, 'reserved'); assert.equal(soldOut.quota.remaining, 0);
  assert.equal((await guest().call(`${publicPath}/quotas`, 'POST', { ...base, quotas: 1, requestId: randomUUID() })).status, 409);

  // Duas pessoas pela última cota (do sofá, com a última cota menor).
  const sofaBase = { itemId: sofa, name: 'Rui', email: 'rui@example.invalid', message: '' };
  const three = await guest().call(`${publicPath}/quotas`, 'POST', { ...sofaBase, quotas: 3, requestId: randomUUID() });
  assert.equal(three.status, 201); assert.equal(three.data.amountCents, 210000);
  const last = await Promise.all([1, 2].map(() => guest().call(`${publicPath}/quotas`, 'POST', { ...sofaBase, quotas: 1, requestId: randomUUID() })));
  assert.deepEqual(last.map(result => result.status).sort(), [201, 409]);
  assert.equal(last.find(result => result.status === 201).data.amountCents, 40000);
  console.log('PASS: concorrência na última cota (transação com trava) e última cota ajustada.');

  // Caixa de recados dos moradores mostra cotas e valor; liberar uma reserva devolve as cotas.
  management = (await editor.call(path)).data;
  const carlaEntry = management.inbox.find(entry => entry.id === carla.requestId);
  assert.deepEqual([carlaEntry.kind, carlaEntry.quotas, carlaEntry.amountCents, carlaEntry.email], ['reservation', 2, 120000, 'carla@example.invalid']);
  assert.equal(management.inbox.find(entry => entry.itemId === pan).quotas, null);
  assert.equal((await editor.call(`${path}/reservations/${carla.requestId}`, 'DELETE')).status, 403);
  assert.equal((await owner.call(`${path}/reservations/${carla.requestId}`, 'DELETE')).status, 204);
  pub = await guest().call(publicPath);
  assert.equal(pub.data.items.find(row => row.id === fridge).quota.remaining, 2);
  assert.equal(pub.data.items.find(row => row.id === fridge).availability, 'available');
  // Mesmo id cancelado não volta como repetição.
  assert.equal((await carlaGuest.call(`${publicPath}/quotas`, 'POST', carla)).status, 409);

  // Item conquistado: some das cotas na página (presenteado) e não aceita mais cota.
  assert.equal((await owner.call(`/items/${fridge}`, 'PATCH', { status: 'received' })).status, 200);
  pub = await guest().call(publicPath);
  assert.equal(pub.data.items.find(row => row.id === fridge).availability, 'gifted');
  assert.equal((await guest().call(`${publicPath}/quotas`, 'POST', { ...base, quotas: 1, requestId: randomUUID() })).status, 409);

  // Desfazer a divisão (sem reservas) e apagar o enxoval leva tudo junto.
  const box = await item('Micro-ondas', 80000);
  assert.equal((await owner.call(path, 'PUT', { ...settings, itemIds: [...settings.itemIds, box] })).status, 200);
  assert.equal((await owner.call(quotaPath(box), 'PUT', { count: 4 })).status, 200);
  const undone = await owner.call(quotaPath(box), 'DELETE');
  assert.equal(undone.status, 200); assert.equal(undone.data.quotas.some(q => q.itemId === box), false);
  assert.equal((await owner.call(quotaPath(box), 'DELETE')).status, 404);
  // Sem cotas ativas, o Pix pode sair do convite de novo.
  await query('DELETE FROM housewarming_quota_splits');
  assert.equal((await owner.call(path, 'PUT', { ...settings, pix: null })).status, 200);
  await query('DELETE FROM enxovais WHERE id = $1', [home.id]);
  assert.equal((await query('SELECT count(*)::int AS n FROM housewarming_quota_splits'))[0].n, 0);
  assert.equal((await query('SELECT count(*)::int AS n FROM housewarming_reservations'))[0].n, 0);
  console.log('PASS: caixa de recados com cotas, liberar reserva, item conquistado, desfazer divisão e exclusão em cascata.');
} finally {
  server?.closeAllConnections();
  if (server) await new Promise(resolve => server.close(resolve));
  if (pool) await pool.end();
  if (created) await control.query(`DROP SCHEMA "${schema}" CASCADE`);
  await control.end();
}
