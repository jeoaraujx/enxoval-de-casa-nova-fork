// "Até a chave" com banco de verdade, num schema descartável: previsão, etapas criadas na primeira leitura,
// marcar e desmarcar, mover, voltar para a sugestão, etapa própria, esconder, autorização e validação.
// Rodar: node --import tsx tests/handover-db.mjs (precisa de DATABASE_URL)
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import { strongPassword } from "./strongPassword.mjs";
import { getPool } from "../server/database.ts";
import { migrateDatabase } from "../server/migrations.ts";
import { registerApiRoutes } from "../server/routes.ts";
import { setJevTransportForTests } from "../server/services/jev.ts";
import { HANDOVER_CUSTOM_STEPS_MAX, HANDOVER_STEPS, handoverAnchors, shiftMonth, stepMonth } from "../shared/handover.ts";

if (!process.env.DATABASE_URL) throw new Error("Configure DATABASE_URL para o teste PostgreSQL.");
const originalUrl = new URL(process.env.DATABASE_URL);
const sslMode = originalUrl.searchParams.get("sslmode");
const ssl = process.env.DATABASE_SSL === "true" || (process.env.DATABASE_SSL !== "false" && ["require", "verify-full"].includes(sslMode));
const control = new pg.Pool({ connectionString: originalUrl.toString(), ssl: ssl ? { rejectUnauthorized: false } : undefined });
const schema = `casamia_handover_test_${randomUUID().replaceAll("-", "")}`;
let server;
let created = false;

const nextYear = new Date().getFullYear() + 1;
const KEYS = `${nextYear}-06-10`;
const LATER_KEYS = `${nextYear}-09-01`;

try {
  process.env.CATALOG_RESOLUTION = "off";
  setJevTransportForTests(null);
  await control.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  originalUrl.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = originalUrl.toString();
  process.env.COOKIE_SECURE = "false";
  await migrateDatabase();
  await migrateDatabase(); // a migração pode rodar de novo sem erro

  const app = express();
  app.use(express.json());
  registerApiRoutes(app);
  server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const jar = { cookie: "" };
  const call = async (path, method = "GET", body, session = jar) => {
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: session.cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = response.headers.getSetCookie().find((value) => value.startsWith("enxoval_session="));
    if (setCookie) session.cookie = setCookie.split(";")[0];
    return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
  };

  // 1. Sem sessão: 401 em todas as rotas.
  const fakeId = randomUUID();
  assert.equal((await call(`/enxovais/${fakeId}/handover`)).status, 401);
  assert.equal((await call(`/enxovais/${fakeId}/handover`, "PUT", { keysExpectedOn: KEYS })).status, 401);
  assert.equal((await call(`/enxovais/${fakeId}/handover/steps`, "POST", { title: "x", month: "2027-01" })).status, 401);
  assert.equal((await call(`/enxovais/${fakeId}/handover/steps/${fakeId}`, "PATCH", { done: true })).status, 401);
  console.log("PASS: sem sessão, nada de Até a chave.");

  // Conta no plano gratuito: o plano mês a mês é aberto para todo mundo.
  const registered = await call("/auth/register", "POST", { email: "chave-dona@example.invalid", password: strongPassword() });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const ownerId = registered.data.user.id;
  await getPool().query("UPDATE users SET plan = 'free', subscription_status = NULL, trial_ends_at = NULL, pass_expires_at = NULL WHERE id = $1", [ownerId]);
  const made = await call("/enxovais", "POST", { name: "Apê na planta", useDefaultTemplate: false });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const enxovalId = made.data.enxoval.id;

  // 2. Sem previsão nem data da mudança: nada criado ainda (criação preguiçosa).
  const blank = await call(`/enxovais/${enxovalId}/handover`);
  assert.equal(blank.status, 200, JSON.stringify(blank.data));
  assert.deepEqual(blank.data, { keysExpectedOn: null, offPlan: null, moveDate: null, canEditDate: true, steps: [] });
  console.log("PASS: sem data, o estado vem vazio e nenhuma etapa é criada.");

  // 3. Validação da previsão.
  for (const bad of ["2027-02-31", "amanhã", "2099-01-01", 20270601, `${nextYear}-6-1`]) {
    const response = await call(`/enxovais/${enxovalId}/handover`, "PUT", { keysExpectedOn: bad });
    assert.equal(response.status, 400, `previsão ${bad}`);
  }
  assert.equal((await call(`/enxovais/${enxovalId}/handover`, "PUT", {})).status, 400);
  assert.equal((await call(`/enxovais/${enxovalId}/handover`, "PUT", { offPlan: "sim" })).status, 400);
  assert.equal((await call(`/enxovais/${enxovalId}/handover`, "PUT", [1])).status, 400);
  console.log("PASS: previsão das chaves validada.");

  // 4. Salvar a previsão cria as etapas do catálogo, uma de cada.
  const saved = await call(`/enxovais/${enxovalId}/handover`, "PUT", { keysExpectedOn: KEYS, offPlan: true });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.keysExpectedOn, KEYS);
  assert.equal(saved.data.offPlan, true);
  assert.deepEqual(saved.data.steps.map((step) => step.key).sort(), HANDOVER_STEPS.map((step) => step.key).sort());
  assert.ok(saved.data.steps.every((step) => step.monthOverride === null && step.doneAt === null && step.hidden === false));
  const again = await call(`/enxovais/${enxovalId}/handover`);
  assert.equal(again.data.steps.length, HANDOVER_STEPS.length, "ler de novo não duplica");
  const onlyOffPlan = await call(`/enxovais/${enxovalId}/handover`, "PUT", { offPlan: false });
  assert.equal(onlyOffPlan.data.keysExpectedOn, KEYS, "mudar só o 'na planta' não apaga a previsão");
  assert.equal(onlyOffPlan.data.offPlan, false);
  const step = (state, key) => state.steps.find((entry) => entry.key === key);
  console.log("PASS: a previsão cria as etapas do catálogo uma vez só.");

  // 5. Marcar e desmarcar (desfazer).
  const vistoria = step(saved.data, "vistoria");
  const done = await call(`/enxovais/${enxovalId}/handover/steps/${vistoria.id}`, "PATCH", { done: true });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.ok(done.data.doneAt);
  const doneAgain = await call(`/enxovais/${enxovalId}/handover/steps/${vistoria.id}`, "PATCH", { done: true });
  assert.equal(doneAgain.data.doneAt, done.data.doneAt, "marcar de novo mantém a data");
  const undone = await call(`/enxovais/${enxovalId}/handover/steps/${vistoria.id}`, "PATCH", { done: false });
  assert.equal(undone.data.doneAt, null);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps/${vistoria.id}`, "PATCH", { done: "sim" })).status, 400);
  console.log("PASS: etapa feita e desfeita.");

  // 6. Mover à mão, recalcular pela previsão e voltar para a sugestão.
  const orcar = step(saved.data, "orcar");
  const movedMonth = `${nextYear}-01`;
  const moved = await call(`/enxovais/${enxovalId}/handover/steps/${orcar.id}`, "PATCH", { month: movedMonth });
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  assert.equal(moved.data.monthOverride, movedMonth);
  const later = await call(`/enxovais/${enxovalId}/handover`, "PUT", { keysExpectedOn: LATER_KEYS });
  const anchors = handoverAnchors(later.data.keysExpectedOn, later.data.moveDate);
  assert.equal(stepMonth(step(later.data, "orcar"), anchors), movedMonth, "a etapa movida não acompanha a nova previsão");
  assert.equal(stepMonth(step(later.data, "medir"), anchors), shiftMonth(`${nextYear}-09`, -4), "a etapa sugerida acompanha");
  const back = await call(`/enxovais/${enxovalId}/handover/steps/${orcar.id}`, "PATCH", { month: null });
  assert.equal(back.data.monthOverride, null);
  for (const bad of ["2027-13", "janeiro", 202701, "2099-01"]) {
    assert.equal((await call(`/enxovais/${enxovalId}/handover/steps/${orcar.id}`, "PATCH", { month: bad })).status, 400, `mês ${bad}`);
  }
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps/${orcar.id}`, "PATCH", { title: "Outro nome" })).status, 400, "etapa do catálogo mantém o nome");
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps/${orcar.id}`, "PATCH", {})).status, 400);
  console.log("PASS: mover, recalcular pela previsão e voltar para a sugestão.");

  // 7. Esconder e mostrar de novo.
  const hidden = await call(`/enxovais/${enxovalId}/handover/steps/${step(saved.data, "gas").id}`, "PATCH", { hidden: true });
  assert.equal(hidden.data.hidden, true);
  const shown = await call(`/enxovais/${enxovalId}/handover/steps/${step(saved.data, "gas").id}`, "PATCH", { hidden: false });
  assert.equal(shown.data.hidden, false);
  console.log("PASS: esconder e mostrar de novo.");

  // 8. Etapa própria: título até 80 caracteres, mês obrigatório, sem HTML interpretado.
  const custom = await call(`/enxovais/${enxovalId}/handover/steps`, "POST", { title: "  Comprar   cortina <b>blackout</b> ", month: `${nextYear}-02` });
  assert.equal(custom.status, 201, JSON.stringify(custom.data));
  assert.equal(custom.data.key, null);
  assert.equal(custom.data.title, "Comprar cortina <b>blackout</b>", "o texto é guardado como texto; o app nunca o interpreta como HTML");
  assert.equal(custom.data.monthOverride, `${nextYear}-02`);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps`, "POST", { title: "x".repeat(81), month: `${nextYear}-02` })).status, 400);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps`, "POST", { title: "   ", month: `${nextYear}-02` })).status, 400);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps`, "POST", { title: "Sem mês" })).status, 400);
  const renamed = await call(`/enxovais/${enxovalId}/handover/steps/${custom.data.id}`, "PATCH", { title: "Comprar cortina", done: true });
  assert.equal(renamed.data.title, "Comprar cortina");
  assert.ok(renamed.data.doneAt);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps/${custom.data.id}`, "PATCH", { month: null })).status, 400, "etapa própria precisa de mês");
  const withCustom = await call(`/enxovais/${enxovalId}/handover`);
  assert.equal(withCustom.data.steps.length, HANDOVER_STEPS.length + 1);
  // Teto de etapas próprias.
  for (let index = 1; index < HANDOVER_CUSTOM_STEPS_MAX; index += 1) {
    const response = await call(`/enxovais/${enxovalId}/handover/steps`, "POST", { title: `Etapa ${index}`, month: `${nextYear}-03` });
    assert.equal(response.status, 201, JSON.stringify(response.data));
  }
  const tooMany = await call(`/enxovais/${enxovalId}/handover/steps`, "POST", { title: "Mais uma", month: `${nextYear}-03` });
  assert.equal(tooMany.status, 400);
  console.log(`PASS: etapa própria com título até 80 caracteres, mês obrigatório e teto de ${HANDOVER_CUSTOM_STEPS_MAX}.`);

  // 9. Quem não participa do enxoval recebe 404; ids estranhos também.
  const stranger = { cookie: "" };
  assert.equal((await call("/auth/register", "POST", { email: "chave-intrusa@example.invalid", password: strongPassword() }, stranger)).status, 201);
  assert.equal((await call(`/enxovais/${enxovalId}/handover`, "GET", undefined, stranger)).status, 404);
  assert.equal((await call(`/enxovais/${enxovalId}/handover`, "PUT", { keysExpectedOn: KEYS }, stranger)).status, 404);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps`, "POST", { title: "Invasão", month: `${nextYear}-02` }, stranger)).status, 404);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps/${vistoria.id}`, "PATCH", { done: true }, stranger)).status, 404);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps/nao-e-um-id`, "PATCH", { done: true })).status, 404);
  // Etapa de outro enxoval não se mexe por este endereço.
  const strangerHome = await call("/enxovais", "POST", { name: "Casa da intrusa", useDefaultTemplate: false }, stranger);
  assert.equal(strangerHome.status, 201, JSON.stringify(strangerHome.data));
  const strangerId = strangerHome.data.enxoval.id;
  assert.equal((await call(`/enxovais/${strangerId}/handover/steps/${vistoria.id}`, "PATCH", { done: true }, stranger)).status, 404);
  const untouched = await getPool().query("SELECT done_at FROM handover_steps WHERE id = $1", [vistoria.id]);
  assert.equal(untouched.rows[0].done_at, null);
  console.log("PASS: só quem participa do enxoval vê e mexe nas etapas.");

  // 10. Quem foi convidado mexe nas etapas, mas a previsão é de quem criou o enxoval.
  await getPool().query("INSERT INTO enxoval_members (enxoval_id, user_id, role) VALUES ($1, (SELECT id FROM users WHERE email = $2), 'editor')", [enxovalId, "chave-intrusa@example.invalid"]);
  const asEditor = await call(`/enxovais/${enxovalId}/handover`, "GET", undefined, stranger);
  assert.equal(asEditor.status, 200);
  assert.equal(asEditor.data.canEditDate, false);
  assert.equal((await call(`/enxovais/${enxovalId}/handover`, "PUT", { keysExpectedOn: KEYS }, stranger)).status, 403);
  assert.equal((await call(`/enxovais/${enxovalId}/handover/steps/${vistoria.id}`, "PATCH", { done: true }, stranger)).status, 200);
  console.log("PASS: quem mora junto marca as etapas; a previsão fica com quem criou o enxoval.");

  // 11. Sem previsão mas com data da mudança: as etapas nascem ancoradas nela.
  // A casa da intrusa (plano gratuito, um enxoval só) não tem previsão: usa a data da mudança.
  const moveOnlyId = strangerId;
  assert.equal((await call(`/enxovais/${moveOnlyId}`, "PATCH", { moveDate: `${nextYear}-04-20` }, stranger)).status, 200);
  const anchoredByMove = await call(`/enxovais/${moveOnlyId}/handover`, "GET", undefined, stranger);
  assert.equal(anchoredByMove.data.keysExpectedOn, null);
  assert.equal(anchoredByMove.data.moveDate, `${nextYear}-04-20`);
  assert.equal(anchoredByMove.data.steps.length, HANDOVER_STEPS.length);
  // Apagar o enxoval leva junto as etapas.
  assert.equal((await call(`/enxovais/${moveOnlyId}`, "DELETE", undefined, stranger)).status, 204);
  const leftovers = await getPool().query("SELECT COUNT(*)::int AS total FROM handover_steps WHERE enxoval_id = $1", [moveOnlyId]);
  assert.equal(leftovers.rows[0].total, 0);
  console.log("PASS: a data da mudança ancora as etapas quando não há previsão; apagar o enxoval apaga tudo.");

  // 12. Limpar a previsão volta a usar a data da mudança (ou nada).
  const cleared = await call(`/enxovais/${enxovalId}/handover`, "PUT", { keysExpectedOn: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.keysExpectedOn, null);
  assert.ok(cleared.data.steps.length > 0, "as etapas e o que foi feito continuam guardados");
  console.log("PASS: limpar a previsão não apaga o que já foi feito.");
} finally {
  setJevTransportForTests(undefined);
  if (server) await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await getPool().end();
  if (created) await control.query(`DROP SCHEMA "${schema}" CASCADE`);
  await control.end();
}
