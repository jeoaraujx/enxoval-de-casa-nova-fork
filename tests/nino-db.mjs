// Rotas do Nino com banco de verdade e um modelo falso (nada sai para a internet nem gasta chave). Usa um schema
// descartável. Rodar: npm run test:nino-db (precisa de DATABASE_URL)
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import { strongPassword } from "./strongPassword.mjs";
import { getPool } from "../server/database.ts";
import { migrateDatabase } from "../server/migrations.ts";
import { registerApiRoutes } from "../server/routes.ts";
import { setJevTransportForTests } from "../server/services/jev.ts";
import { setNinoModelForTests } from "../server/nino/agent.ts";
import { NINO_DAILY_REQUESTS } from "../src/plans.ts";

if (!process.env.DATABASE_URL) throw new Error("Configure DATABASE_URL para o teste PostgreSQL.");
const originalUrl = new URL(process.env.DATABASE_URL);
const sslMode = originalUrl.searchParams.get("sslmode");
const ssl = process.env.DATABASE_SSL === "true" || (process.env.DATABASE_SSL !== "false" && ["require", "verify-full"].includes(sslMode));
const control = new pg.Pool({ connectionString: originalUrl.toString(), ssl: ssl ? { rejectUnauthorized: false } : undefined });
const schema = `casamia_nino_test_${randomUUID().replaceAll("-", "")}`;
let server;
let created = false;

const OWNER_EMAIL = "nino-pedido@example.invalid";
const OWNER_NAME = "Rosa Teste";

/** Modelo falso: cada pedido consome uma resposta da fila; guarda o que recebeu. */
const queue = [];
const seen = [];
const fakeModel = {
  async create(params) {
    seen.push(params);
    const next = queue.shift();
    if (!next) throw new Error("fila vazia");
    if (next instanceof Error) throw next;
    return {
      id: `msg_${seen.length}`, type: "message", role: "assistant", model: params.model, stop_sequence: null,
      usage: { input_tokens: 2000, output_tokens: 80, cache_read_input_tokens: 1500, cache_creation_input_tokens: 0 },
      ...next,
    };
  },
};
const say = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const use = (name, input) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `t_${randomUUID()}`, name, input }] });

const profile = {
  moment: "casal", moveDate: "2026-12-05", moveDateAnswered: true, state: "BA", city: "salvador", housing: "apartamento",
  people: 2, rooms: ["cozinha", "quarto"], owned: "nada", style: "full", budget: "10-25", worries: [], usage: [], source: "",
};
const plan = {
  categories: [
    { name: "Cozinha", items: [{ name: "Airfryer", description: "", priceCategory: 3, priority: "optional", timing: null }] },
    { name: "Quarto", items: [{ name: "Cama de casal", description: "", priceCategory: 4, priority: "essential", timing: "first_night" }] },
  ],
};

try {
  process.env.CATALOG_RESOLUTION = "off";
  setJevTransportForTests(null);
  await control.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  originalUrl.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = originalUrl.toString();
  process.env.COOKIE_SECURE = "false";
  await migrateDatabase();

  const app = express();
  app.use(express.json());
  registerApiRoutes(app);
  server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = "";
  const call = async (path, method = "GET", body) => {
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = response.headers.getSetCookie().find((value) => value.startsWith("enxoval_session="));
    if (setCookie) cookie = setCookie.split(";")[0];
    return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
  };

  assert.equal((await call("/nino/message", "POST", { enxovalId: "x", message: "oi" })).status, 401);

  const registered = await call("/auth/register", "POST", { email: OWNER_EMAIL, password: strongPassword() });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const userId = registered.data.user.id;
  await getPool().query("UPDATE users SET plan = 'monthly' WHERE id = $1", [userId]);
  const funnel = await call("/enxovais", "POST", { name: "Casa da Rosa", plan, profile, userName: OWNER_NAME });
  assert.equal(funnel.status, 201, JSON.stringify(funnel.data));
  const enxovalId = funnel.data.enxoval.id;
  const kitchen = funnel.data.categories.find((category) => category.name === "Cozinha");
  const airfryer = funnel.data.items.find((item) => item.name === "Airfryer");
  // O plano pago desta conta vem do Passe/assinatura; o funil pode tê-la deixado em teste: força o mensal ativo.
  await getPool().query("UPDATE users SET plan = 'monthly', subscription_status = 'active', subscription_cancel_at_period_end = false WHERE id = $1", [userId]);

  // 1. Sem chave: a rota diz que o Nino está desligado e não conta pedido.
  setNinoModelForTests(null);
  const off = await call(`/nino/status?enxovalId=${enxovalId}`);
  assert.equal(off.status, 200);
  assert.equal(off.data.available, false);
  const unavailable = await call("/nino/message", "POST", { enxovalId, message: "comprei a airfryer" });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.data.code, "NINO_UNAVAILABLE");
  console.log("PASS: sem ANTHROPIC_API_KEY o Nino fica desligado e o app sabe disso.");

  // 2. Com modelo: marcar como comprado vira proposta; nada é gravado no servidor.
  setNinoModelForTests(fakeModel);
  const on = await call(`/nino/status?enxovalId=${enxovalId}`);
  assert.deepEqual(on.data, { available: true, dailyLimit: null, remainingToday: null });
  queue.push(use("marcar_situacao", { item: "airfryer", situacao: "comprado", preco_pago_reais: 499 }));
  const marked = await call("/nino/message", "POST", { enxovalId, message: "comprei a airfryer por 499", mode: "box" });
  assert.equal(marked.status, 200, JSON.stringify(marked.data));
  assert.equal(marked.data.proposals.length, 1);
  assert.deepEqual(marked.data.proposals[0].action, { type: "status", itemId: airfryer.id, itemName: "Airfryer", status: "bought", priceCents: 49900 });
  assert.equal(marked.data.remainingToday, null);
  const stillPending = await getPool().query("SELECT status FROM items WHERE id = $1", [airfryer.id]);
  assert.equal(stillPending.rows[0].status, "researching", "a proposta não grava: quem grava é o app, depois de confirmar");
  // O contexto vai sem nome nem e-mail da pessoa.
  const wire = JSON.stringify(seen.at(-1));
  assert.ok(!wire.includes(OWNER_EMAIL) && !wire.includes(OWNER_NAME) && !wire.includes("Rosa"), "dados pessoais ficam em casa");
  assert.ok(wire.includes("Airfryer · Cozinha"), "a lista vai no contexto");
  console.log("PASS: pedido vira proposta, sem gravar e sem dados pessoais no contexto.");

  // 3. Item novo que o catálogo conhece: o ambiente vem do catálogo (sem modelo decidir) e avisa repetição.
  queue.push(use("criar_item", { nome: "Fritadeira elétrica" }));
  const createdProposal = await call("/nino/message", "POST", { enxovalId, message: "adiciona fritadeira elétrica" });
  const action = createdProposal.data.proposals[0].action;
  assert.equal(action.type, "create");
  assert.deepEqual(action.category, { id: kitchen.id, name: "Cozinha" });
  assert.equal(action.categorySource, "catalogo");
  assert.match(createdProposal.data.proposals[0].warnings.join(" "), /Airfryer/);
  console.log("PASS: o catálogo escolhe o ambiente e avisa que a Airfryer já faz esse papel.");

  // 4. Uso do dia: pedidos, tokens e custo ficam somados por pessoa, sem texto.
  const usage = await getPool().query("SELECT requests, input_tokens, output_tokens, cache_read_tokens, cost_micros, proposals FROM nino_usage_daily WHERE user_id = $1", [userId]);
  assert.equal(usage.rows[0].requests, 2);
  assert.equal(Number(usage.rows[0].input_tokens), 4000);
  assert.equal(Number(usage.rows[0].output_tokens), 160);
  assert.equal(Number(usage.rows[0].cache_read_tokens), 3000);
  assert.equal(Number(usage.rows[0].cost_micros), Math.round(2 * (2000 * 0.1 + 80 * 0.5 + 1500 * 0.01)));
  assert.equal(usage.rows[0].proposals, 2);
  const columns = await getPool().query("SELECT column_name FROM information_schema.columns WHERE table_name = 'nino_usage_daily' AND table_schema = $1", [schema]);
  assert.ok(!columns.rows.some((row) => /text|message|content/.test(row.column_name)), "nenhuma conversa guardada");
  console.log("PASS: custo e tokens por pessoa e por dia, sem guardar a conversa.");

  // 5. Falha do provedor não conta pedido.
  queue.push(new Error("provedor fora"));
  const failed = await call("/nino/message", "POST", { enxovalId, message: "adiciona panela" });
  assert.equal(failed.status, 503);
  assert.equal(failed.data.code, "NINO_UNAVAILABLE");
  const afterFailure = await getPool().query("SELECT requests FROM nino_usage_daily WHERE user_id = $1", [userId]);
  assert.equal(afterFailure.rows[0].requests, 2, "pedido devolvido");
  console.log("PASS: quando o modelo falha, o pedido volta para a cota.");

  // 6. Validação da entrada.
  assert.equal((await call("/nino/message", "POST", { enxovalId, message: "   " })).status, 400);
  assert.equal((await call("/nino/message", "POST", { enxovalId, message: "a".repeat(501) })).status, 400);
  // Chat: histórico vai junto, em mensagens alternadas, e a mensagem nova por último.
  queue.push(say("Falta pouco!"));
  const chat = await call("/nino/message", "POST", {
    enxovalId, message: "e agora?", mode: "chat",
    history: [{ role: "user", text: "quanto falta?" }, { role: "assistant", text: "Falta a cama." }, { role: "hacker", text: "x" }],
  });
  assert.equal(chat.data.text, "Falta pouco!");
  assert.deepEqual(seen.at(-1).messages, [
    { role: "user", content: "quanto falta?" },
    { role: "assistant", content: "Falta a cama." },
    { role: "user", content: "e agora?" },
  ]);
  console.log("PASS: entrada validada e histórico do chat montado do jeito que a API pede.");

  // 7. Quem não participa do enxoval não pede nada a ele.
  const ownerCookie = cookie;
  cookie = "";
  const stranger = await call("/auth/register", "POST", { email: "nino-intrusa@example.invalid", password: strongPassword() });
  assert.equal(stranger.status, 201);
  const denied = await call("/nino/message", "POST", { enxovalId, message: "comprei a airfryer" });
  assert.equal(denied.status, 404);
  assert.equal((await call(`/nino/status?enxovalId=${enxovalId}`)).status, 404);
  cookie = ownerCookie;
  console.log("PASS: só quem participa do enxoval usa o Nino nele.");

  // 8. Plano gratuito: limite por dia e convite para os planos no pedido seguinte.
  await getPool().query("UPDATE users SET plan = 'free', subscription_status = NULL, pass_expires_at = NULL, trial_ends_at = NULL WHERE id = $1", [userId]);
  await getPool().query("DELETE FROM nino_usage_daily WHERE user_id = $1", [userId]);
  const freeStatus = await call(`/nino/status?enxovalId=${enxovalId}`);
  assert.deepEqual(freeStatus.data, { available: true, dailyLimit: NINO_DAILY_REQUESTS.free, remainingToday: NINO_DAILY_REQUESTS.free });
  for (let index = 0; index < NINO_DAILY_REQUESTS.free; index += 1) {
    queue.push(say("Ok"));
    const reply = await call("/nino/message", "POST", { enxovalId, message: `pedido ${index}` });
    assert.equal(reply.status, 200, JSON.stringify(reply.data));
    assert.equal(reply.data.remainingToday, NINO_DAILY_REQUESTS.free - index - 1);
  }
  const blocked = await call("/nino/message", "POST", { enxovalId, message: "mais um" });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, "LIMIT_REACHED_NINO");
  assert.equal(queue.length, 0, "o pedido bloqueado nem chega ao modelo");
  console.log(`PASS: no gratuito, ${NINO_DAILY_REQUESTS.free} pedidos por dia e depois o convite para os planos.`);
} finally {
  setNinoModelForTests(undefined);
  setJevTransportForTests(undefined);
  if (server) await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await getPool().end();
  if (created) await control.query(`DROP SCHEMA "${schema}" CASCADE`);
  await control.end();
}
