// Medidas da planta no Meu condomínio, com banco de verdade num schema descartável.
// Rodar: node --import tsx tests/condo-floor-plans-db.mjs (precisa de DATABASE_URL).
// Cobre: 401 sem sessão, 404 para quem não é membro, validação (nome, cômodos, medidas, tamanho), compartilhar, ler
// como membro, limites por pessoa e por condomínio, autor apaga, organização oculta, copiar para cômodo aberto
// somando sem apagar e pulando nome repetido, recusa em cômodo trancado (nada copiado) e enxoval de outra pessoa.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import { strongPassword } from "./strongPassword.mjs";
import { getPool } from "../server/database.ts";
import { migrateDatabase } from "../server/migrations.ts";
import { registerApiRoutes } from "../server/routes.ts";

if (!process.env.DATABASE_URL) throw new Error("Configure DATABASE_URL para o teste PostgreSQL.");
const originalUrl = new URL(process.env.DATABASE_URL);
const sslMode = originalUrl.searchParams.get("sslmode");
const ssl = process.env.DATABASE_SSL === "true" || (process.env.DATABASE_SSL !== "false" && ["require", "verify-full"].includes(sslMode));
const control = new pg.Pool({ connectionString: originalUrl.toString(), ssl: ssl ? { rejectUnauthorized: false } : undefined });
const schema = `casamia_planta_test_${randomUUID().replaceAll("-", "")}`;
let server;
let created = false;

try {
  process.env.CATALOG_RESOLUTION = "off";
  await control.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  originalUrl.searchParams.set("options", `-c search_path=${schema}`);
  Object.assign(process.env, { DATABASE_URL: originalUrl.toString(), COOKIE_SECURE: "false", POSTHOG_PROJECT_API_KEY: "", GA4_API_SECRET: "", LOG_LEVEL: "fatal" });
  await migrateDatabase();

  const app = express();
  app.use(express.json());
  registerApiRoutes(app);
  server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const query = async (sql, params = []) => (await getPool().query(sql, params)).rows;

  const session = () => {
    const jar = { cookie: "" };
    return async (path, method = "GET", body) => {
      const response = await fetch(`${base}/api${path}`, {
        method,
        headers: { "Content-Type": "application/json", Cookie: jar.cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const setCookie = response.headers.getSetCookie().find((value) => value.startsWith("enxoval_session="));
      if (setCookie) jar.cookie = setCookie.split(";")[0];
      return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
    };
  };
  const person = async (label, plan = "free") => {
    const call = session();
    const registered = await call("/auth/register", "POST", { email: `planta-${label}-${randomUUID().slice(0, 8)}@example.invalid`, password: strongPassword() });
    assert.equal(registered.status, 201, JSON.stringify(registered.data));
    const id = registered.data.user.id;
    await query("UPDATE users SET plan = $2, onboarding_completed_at = now() WHERE id = $1", [id, plan]);
    return { call, id };
  };
  /** Enxoval com cômodos na ordem dada; no gratuito, os 2 primeiros ficam abertos e os outros trancados. */
  const home = async (owner, names) => {
    const enxovalId = randomUUID();
    await query("INSERT INTO enxovais (id, owner_id, name) VALUES ($1,$2,'Casa')", [enxovalId, owner.id]);
    await query("INSERT INTO enxoval_members (enxoval_id,user_id,role) VALUES ($1,$2,'owner')", [enxovalId, owner.id]);
    const rooms = {};
    for (const [order, name] of names.entries()) {
      rooms[name] = randomUUID();
      await query("INSERT INTO categories (id,user_id,enxoval_id,name,sort_order) VALUES ($1,$2,$3,$4,$5)", [rooms[name], owner.id, enxovalId, name, order]);
    }
    return { enxovalId, rooms };
  };
  const spacesOf = (categoryId) => query("SELECT kind, name, width_cm::float AS w, height_cm::float AS h, depth_cm::float AS d FROM room_spaces WHERE category_id = $1 ORDER BY sort_order", [categoryId]);

  const ana = await person("ana", "monthly");
  const bia = await person("bia");
  const caio = await person("caio");
  const anonymous = session();

  const createdCondo = await ana.call("/condos", "POST", { name: "Residencial das Palmeiras", nickname: "Ana do 302" });
  assert.equal(createdCondo.status, 201, JSON.stringify(createdCondo.data));
  const condoId = createdCondo.data.condo.id;
  assert.equal((await bia.call("/condos/join", "POST", { code: createdCondo.data.condo.inviteCode })).status, 201);
  const path = `/condos/${condoId}/floor-plans`;

  // Ana mediu o apartamento dela (formato de exportação do Cabe no meu apê).
  const anaHome = await home(ana, ["Cozinha", "Quarto"]);
  for (const space of [
    { kind: "comodo", name: "Cozinha", widthCm: 280, depthCm: 320, heightCm: 260 },
    { kind: "nicho", name: "Nicho da geladeira", widthCm: 72, heightCm: 190, depthCm: 70 },
    { kind: "porta", name: "Porta da cozinha", widthCm: 80, heightCm: 210 },
  ]) assert.equal((await ana.call(`/categories/${anaHome.rooms.Cozinha}/spaces`, "POST", space)).status, 201);
  const exported = await ana.call(`/categories/${anaHome.rooms.Cozinha}/spaces/export`);
  assert.equal(exported.data.version, 1);
  const rooms = [
    { name: "Cozinha", spaces: exported.data.spaces },
    { name: "Quarto casal", spaces: [{ kind: "comodo", name: "Quarto", widthCm: 300, depthCm: 350, heightCm: 260 }, { kind: "nicho", name: "Vão do armário", widthCm: 180, heightCm: 250, depthCm: 60 }] },
  ];

  // Acesso.
  assert.equal((await anonymous(path)).status, 401);
  assert.equal((await anonymous(path, "POST", { name: "Final 03", rooms })).status, 401);
  assert.equal((await caio.call(path)).status, 404);
  assert.equal((await caio.call(path, "POST", { name: "Final 03", rooms })).status, 404);
  assert.equal((await ana.call("/condos/nao-e-uuid/floor-plans")).status, 404);
  assert.equal((await ana.call(`/condos/${randomUUID()}/floor-plans`)).status, 404);
  console.log("PASS: plantas só para membros (401 sem sessão, 404 para quem não participa).");

  // Validação.
  const invalid = [
    { name: "", rooms },
    { name: "x".repeat(81), rooms },
    { name: "ana@example.com", rooms },
    { name: "Final\u0007 03", rooms },
    { name: "Final 03", rooms: [] },
    { name: "Final 03", rooms: "abc" },
    { name: "Final 03", rooms: [{ name: "", spaces: rooms[0].spaces }] },
    { name: "Final 03", rooms: [{ name: "Sala", spaces: [] }] },
    { name: "Final 03", rooms: [{ name: "Sala", spaces: [{ kind: "janela", widthCm: 100 }] }] },
    { name: "Final 03", rooms: [{ name: "Sala", spaces: [{ kind: "nicho", widthCm: 5000 }] }] },
    { name: "Final 03", rooms: [{ name: "Sala", spaces: [{ kind: "porta", widthCm: 80 }] }] },
    { name: "Final 03", rooms: [{ name: "Sala", spaces: [{ kind: "nicho" }] }] },
    { name: "Final 03", rooms: [{ name: "Sala", spaces: [{ kind: "comodo", widthCm: 1 }, { kind: "comodo", widthCm: 2 }] }] },
    { name: "Final 03", rooms: [{ name: "Sala", spaces: [{ kind: "nicho", widthCm: 1 }] }, { name: "sála", spaces: [{ kind: "nicho", widthCm: 1 }] }] },
    { name: "Final 03", rooms: [{ name: "Sala", spaces: Array.from({ length: 13 }, (_, index) => ({ kind: "nicho", name: `N${index}`, widthCm: 50 })) }] },
    { name: "Final 03", rooms: Array.from({ length: 21 }, (_, index) => ({ name: `Cômodo ${index}`, spaces: [{ kind: "nicho", widthCm: 50 }] })) },
  ];
  for (const body of invalid) assert.equal((await ana.call(path, "POST", body)).status, 400, JSON.stringify(body).slice(0, 120));
  console.log("PASS: nome, cômodos e medidas validados (400).");

  // Compartilhar e ler como membro.
  const shared = await ana.call(path, "POST", { name: "  Final 03,   2 quartos ", rooms });
  assert.equal(shared.status, 201, JSON.stringify(shared.data));
  const plan = shared.data.plans[0];
  assert.equal(plan.name, "Final 03, 2 quartos");
  assert.equal(plan.spaceCount, 5);
  assert.equal(plan.authorName, "Ana do 302");
  assert.equal(plan.mine, true);
  assert.deepEqual(plan.rooms.map((room) => room.name), ["Cozinha", "Quarto casal"]);
  assert.deepEqual(plan.rooms[0].spaces[2], { kind: "porta", name: "Porta da cozinha", widthCm: 80, heightCm: 210, depthCm: null });
  const asBia = await bia.call(path);
  assert.equal(asBia.status, 200);
  assert.equal(asBia.data.plans.length, 1);
  assert.equal(asBia.data.plans[0].mine, false);
  assert.equal(asBia.data.maxPlans, 20);
  assert.ok(!JSON.stringify(asBia.data).includes("@example.invalid"), "nenhum e-mail na resposta");
  console.log("PASS: compartilhar planta e ler como vizinho.");

  // Copiar para cômodo aberto: soma, não apaga, pula nome repetido e o "cômodo inteiro" que já existe.
  const biaHome = await home(bia, ["Cozinha", "Quarto", "Banheiro"]); // gratuito: Banheiro trancado
  assert.equal((await bia.call(`/categories/${biaHome.rooms.Cozinha}/spaces`, "POST", { kind: "nicho", name: "nicho da GELADEIRA", widthCm: 70, heightCm: 185, depthCm: 68 })).status, 201);
  const copyPath = `${path}/${plan.id}/copy`;
  const copyBody = { enxovalId: biaHome.enxovalId, targets: [{ room: 0, categoryId: biaHome.rooms.Cozinha }, { room: 1, categoryId: biaHome.rooms.Quarto }] };
  assert.equal((await anonymous(copyPath, "POST", copyBody)).status, 401);
  assert.equal((await caio.call(copyPath, "POST", copyBody)).status, 404);
  for (const body of [
    {},
    { enxovalId: biaHome.enxovalId, targets: [] },
    { enxovalId: biaHome.enxovalId, targets: [{ room: 5, categoryId: biaHome.rooms.Cozinha }] },
    { enxovalId: biaHome.enxovalId, targets: [{ room: 0, categoryId: "x" }] },
    { enxovalId: biaHome.enxovalId, targets: [{ room: 0, categoryId: biaHome.rooms.Cozinha }, { room: 0, categoryId: biaHome.rooms.Quarto }] },
  ]) assert.ok([400, 404].includes((await bia.call(copyPath, "POST", body)).status), JSON.stringify(body));
  // Enxoval de outra pessoa ou cômodo de outro enxoval: 404.
  assert.equal((await bia.call(copyPath, "POST", { ...copyBody, enxovalId: anaHome.enxovalId })).status, 404);
  assert.equal((await bia.call(copyPath, "POST", { enxovalId: biaHome.enxovalId, targets: [{ room: 0, categoryId: anaHome.rooms.Cozinha }] })).status, 404);

  const copied = await bia.call(copyPath, "POST", copyBody);
  assert.equal(copied.status, 200, JSON.stringify(copied.data));
  assert.deepEqual(copied.data.results[0], { room: 0, categoryId: biaHome.rooms.Cozinha, added: 2, skippedSameName: 1, skippedRoom: 0, skippedLimit: 0 });
  assert.equal(copied.data.added, 4);
  assert.equal(copied.data.skipped, 1);
  assert.deepEqual(await spacesOf(biaHome.rooms.Cozinha), [
    { kind: "nicho", name: "nicho da GELADEIRA", w: 70, h: 185, d: 68 },
    { kind: "comodo", name: "Cozinha", w: 280, h: 260, d: 320 },
    { kind: "porta", name: "Porta da cozinha", w: 80, h: 210, d: null },
  ]);
  assert.equal((await spacesOf(biaHome.rooms.Quarto)).length, 2);
  // Copiar de novo não duplica nada.
  const again = await bia.call(copyPath, "POST", copyBody);
  assert.equal(again.data.added, 0);
  assert.equal(again.data.skipped, 5);
  console.log("PASS: copiar soma aos espaços do cômodo aberto e pula nome repetido.");

  // Cômodo trancado não recebe: o pedido inteiro é recusado e nada é copiado.
  const locked = await bia.call(copyPath, "POST", { enxovalId: biaHome.enxovalId, targets: [{ room: 1, categoryId: biaHome.rooms.Banheiro }, { room: 0, categoryId: biaHome.rooms.Quarto }] });
  assert.equal(locked.status, 403);
  assert.equal(locked.data.code, "LIMIT_REACHED_LOCKED_ROOM");
  assert.equal((await spacesOf(biaHome.rooms.Banheiro)).length, 0);
  assert.equal((await spacesOf(biaHome.rooms.Quarto)).length, 2);
  console.log("PASS: cômodo trancado recusa a cópia (403 LIMIT_REACHED_LOCKED_ROOM) sem copiar nada.");

  // Autor apaga; vizinho não. Organização oculta; oculta some para os vizinhos e não é copiada.
  const biaPlan = await bia.call(path, "POST", { name: "Final 05", rooms: [rooms[1]] });
  assert.equal(biaPlan.status, 201);
  const biaPlanId = biaPlan.data.plans.find((entry) => entry.mine).id;
  assert.equal((await ana.call(`${path}/${biaPlanId}`, "DELETE")).status, 403);
  assert.equal((await bia.call(`${path}/${plan.id}/visibility`, "POST", { hidden: true })).status, 403);
  assert.equal((await ana.call(`${path}/${plan.id}/visibility`, "POST", { hidden: "sim" })).status, 400);
  const hidden = await ana.call(`${path}/${plan.id}/visibility`, "POST", { hidden: true });
  assert.equal(hidden.status, 200);
  assert.equal(hidden.data.plans.find((entry) => entry.id === plan.id).hidden, true);
  assert.equal((await bia.call(path)).data.plans.some((entry) => entry.id === plan.id), false);
  assert.equal((await bia.call(copyPath, "POST", copyBody)).status, 404);
  await ana.call(`${path}/${plan.id}/visibility`, "POST", { hidden: false });
  const removed = await bia.call(`${path}/${biaPlanId}`, "DELETE");
  assert.equal(removed.status, 200);
  assert.equal(removed.data.plans.some((entry) => entry.id === biaPlanId), false);
  console.log("PASS: autor apaga e organização oculta.");

  // Limites: 3 plantas por pessoa e 20 por condomínio.
  for (let index = 0; index < 2; index += 1) assert.equal((await ana.call(path, "POST", { name: `Planta ${index}`, rooms: [rooms[1]] })).status, 201);
  const fourth = await ana.call(path, "POST", { name: "Planta 4", rooms: [rooms[1]] });
  assert.equal(fourth.status, 409);
  assert.equal(fourth.data.code, "CONDO_FLOOR_PLAN_LIMIT");
  await query(
    "INSERT INTO condo_floor_plans (id, condo_id, author_id, name, rooms, space_count) SELECT gen_random_uuid(), $1, NULL, 'Antiga ' || n, '[]'::jsonb, 0 FROM generate_series(1, 17) n",
    [condoId]);
  const full = await bia.call(path, "POST", { name: "Final 07", rooms: [rooms[1]] });
  assert.equal(full.status, 409);
  assert.equal(full.data.code, "CONDO_FLOOR_PLAN_LIMIT");
  console.log("PASS: limite de plantas por pessoa e por condomínio (409).");

  // Quem sai deixa a planta, sem autor.
  assert.equal((await bia.call(`/condos/${condoId}/me`, "DELETE")).status, 204);
  assert.equal((await bia.call(path)).status, 404);
  await query("DELETE FROM condo_floor_plans WHERE author_id IS NULL AND condo_id = $1", [condoId]);
  const joinedAgain = await bia.call("/condos/join", "POST", { code: createdCondo.data.condo.inviteCode });
  assert.equal(joinedAgain.status, 201);
  const leaveCheck = await ana.call(`/condos/${condoId}/me`, "DELETE");
  assert.equal(leaveCheck.status, 204);
  const afterLeave = await bia.call(path);
  assert.ok(afterLeave.data.plans.length >= 1);
  assert.ok(afterLeave.data.plans.every((entry) => entry.authorName === "Vizinho(a)" && !entry.mine));
  console.log("PASS: quem sai deixa as plantas como Vizinho(a).");
} finally {
  server?.closeAllConnections();
  if (server) await new Promise((resolve) => server.close(resolve));
  await getPool().end().catch(() => {});
  if (created) await control.query(`DROP SCHEMA "${schema}" CASCADE`);
  await control.end();
}
