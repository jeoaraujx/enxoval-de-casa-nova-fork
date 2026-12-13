// Meu condomínio com banco de verdade, num schema descartável. Rodar: node --import tsx tests/condo-db.mjs
// (precisa de DATABASE_URL). Cobre: criar, entrar com código certo/errado, limite de 3, limite de tentativas,
// não membro 404, contato só com autorização, "também contratei" único, interesse e contagem, autor apaga,
// organização oculta, denúncia registrada, sair (conteúdo fica como Vizinho(a)) e troca de código.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import { strongPassword } from "./strongPassword.mjs";
import { getPool } from "../server/database.ts";
import { migrateDatabase } from "../server/migrations.ts";
import { registerApiRoutes } from "../server/routes.ts";
import { resetCondoJoinFailuresForTests } from "../server/condo/routes.ts";

if (!process.env.DATABASE_URL) throw new Error("Configure DATABASE_URL para o teste PostgreSQL.");
const originalUrl = new URL(process.env.DATABASE_URL);
const sslMode = originalUrl.searchParams.get("sslmode");
const ssl = process.env.DATABASE_SSL === "true" || (process.env.DATABASE_SSL !== "false" && ["require", "verify-full"].includes(sslMode));
const control = new pg.Pool({ connectionString: originalUrl.toString(), ssl: ssl ? { rejectUnauthorized: false } : undefined });
const schema = `casamia_condo_test_${randomUUID().replaceAll("-", "")}`;
let server;
let created = false;

try {
  process.env.CATALOG_RESOLUTION = "off";
  await control.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  originalUrl.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = originalUrl.toString();
  process.env.COOKIE_SECURE = "false";
  await migrateDatabase();
  resetCondoJoinFailuresForTests();

  const app = express();
  app.use(express.json());
  registerApiRoutes(app);
  server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  /** Cada pessoa tem o próprio cookie de sessão. */
  const session = () => {
    const jar = { cookie: "" };
    const call = async (path, method = "GET", body) => {
      const response = await fetch(`${base}/api${path}`, {
        method,
        headers: { "Content-Type": "application/json", Cookie: jar.cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const setCookie = response.headers.getSetCookie().find((value) => value.startsWith("enxoval_session="));
      if (setCookie) jar.cookie = setCookie.split(";")[0];
      return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
    };
    return call;
  };
  const person = async (label, fullName) => {
    const call = session();
    const email = `condo-${label}-${randomUUID().slice(0, 8)}@example.invalid`;
    const registered = await call("/auth/register", "POST", { email, password: strongPassword() });
    assert.equal(registered.status, 201, JSON.stringify(registered.data));
    await getPool().query("UPDATE users SET name = $2 WHERE id = $1", [registered.data.user.id, fullName]);
    return { call, email, id: registered.data.user.id, fullName };
  };

  // 0. Sem sessão: 401.
  const anonymous = session();
  assert.equal((await anonymous("/condos")).status, 401);
  assert.equal((await anonymous("/condos", "POST", { name: "Residencial" })).status, 401);
  assert.equal((await anonymous("/condos/join", "POST", { code: "ABCDEF23" })).status, 401);
  console.log("PASS: sem sessão, nada de condomínio (401).");

  // 1. Criar.
  const ana = await person("ana", "Ana Beatriz Organizadora");
  assert.equal((await ana.call("/condos", "POST", { name: "   " })).status, 400);
  assert.equal((await ana.call("/condos", "POST", { name: "Residencial", state: "XX" })).status, 400);
  const createdCondo = await ana.call("/condos", "POST", { name: "Residencial Jardim das Flores", city: "Salvador", state: "ba", nickname: "Ana do 302" });
  assert.equal(createdCondo.status, 201, JSON.stringify(createdCondo.data));
  const condo = createdCondo.data.condo;
  assert.equal(condo.name, "Residencial Jardim das Flores");
  assert.equal(condo.state, "BA");
  assert.equal(condo.role, "organizer");
  assert.equal(condo.memberCount, 1);
  assert.match(condo.inviteCode, /^[A-HJKMNP-Z2-9]{8}$/);
  const condoId = condo.id;
  const listed = await ana.call("/condos");
  assert.equal(listed.data.maxCondos, 3);
  assert.deepEqual(listed.data.condos.map((entry) => entry.id), [condoId]);
  console.log("PASS: criar condomínio com código de 8 caracteres; quem cria é a organização.");

  // 2. Entrar com código errado e certo.
  const bia = await person("bia", "Beatriz Moradora Completa");
  const wrong = await bia.call("/condos/join", "POST", { code: "ZZZZ-ZZZZ" });
  assert.equal(wrong.status, 404);
  assert.equal(wrong.data.code, "CONDO_CODE_NOT_FOUND");
  assert.equal((await bia.call("/condos/join", "POST", { code: "<script>" })).status, 404);
  const typed = `${condo.inviteCode.slice(0, 4).toLowerCase()}-${condo.inviteCode.slice(4)}`;
  const joined = await bia.call("/condos/join", "POST", { code: typed });
  assert.equal(joined.status, 201, JSON.stringify(joined.data));
  assert.equal(joined.data.condo.role, "member");
  assert.equal(joined.data.condo.memberCount, 2);
  assert.equal((await bia.call("/condos/join", "POST", { code: condo.inviteCode })).status, 200, "entrar de novo não duplica");
  console.log("PASS: código errado recusado, código certo (digitado de qualquer jeito) entra, sem duplicar.");

  // 3. Quem não é membro não vê nada (404), nem por id inválido.
  const caio = await person("caio", "Caio Fora do Prédio");
  for (const [path, method, body] of [
    [`/condos/${condoId}`, "GET"],
    [`/condos/${condoId}/recommendations`, "POST", { service: "box", providerName: "X", rating: 5 }],
    [`/condos/${condoId}/lists`, "POST", { title: "Telas", service: "tela" }],
    [`/condos/${condoId}/me`, "DELETE"],
    [`/condos/${condoId}/reports`, "POST", { targetType: "list", targetId: randomUUID(), reason: "spam" }],
    ["/condos/nao-e-uuid", "GET"],
  ]) {
    const response = await caio.call(path, method, body);
    assert.equal(response.status, 404, `${method} ${path}`);
  }
  console.log("PASS: quem não mora lá recebe 404 em tudo.");

  // 4. Apelido, bloco e unidade.
  const patched = await bia.call(`/condos/${condoId}/me`, "PATCH", { block: "Torre 2", unit: "1203" });
  assert.equal(patched.status, 200);
  assert.deepEqual(patched.data.me, { nickname: null, block: "Torre 2", unit: "1203" });
  assert.equal((await bia.call(`/condos/${condoId}/me`, "PATCH", { nickname: "bia@example.com" })).status, 400);

  // 5. Indicações: contato só com autorização.
  const noAuth = await bia.call(`/condos/${condoId}/recommendations`, "POST", {
    service: "box", providerName: "Vidraçaria Boa Vista", contact: "(71) 99876-5432", contactAuthorized: false, rating: 5,
    comment: "Instalou o box em dois dias.\nRecomendo!", priceRange: "500_2000",
  });
  assert.equal(noAuth.status, 201, JSON.stringify(noAuth.data));
  const biaRec = noAuth.data.recommendations.find((entry) => entry.providerName === "Vidraçaria Boa Vista");
  assert.equal(biaRec.contact, null);
  assert.equal(biaRec.authorName, "Vizinho(a)");
  assert.equal(biaRec.mine, true);
  const storedNoAuth = await getPool().query("SELECT contact, contact_authorized FROM condo_recommendations WHERE id = $1", [biaRec.id]);
  assert.deepEqual(storedNoAuth.rows[0], { contact: null, contact_authorized: false }, "sem a marca, o contato nem é salvo");

  for (const bad of [
    { service: "encanador", providerName: "X", rating: 5 },
    { service: "box", providerName: "", rating: 5 },
    { service: "box", providerName: "X", rating: 6 },
    { service: "box", providerName: "X", rating: 4.5 },
    { service: "box", providerName: "x".repeat(81), rating: 5 },
    { service: "box", providerName: "X", rating: 5, comment: "x".repeat(501) },
    { service: "box", providerName: "X", rating: 5, priceRange: "barato" },
    { service: "box", providerName: "X", rating: 5, contactAuthorized: true, contact: "x".repeat(121) },
    { service: "box", providerName: "X", rating: 5, contactAuthorized: true, contact: "javascript:alert(1)" },
  ]) {
    assert.equal((await ana.call(`/condos/${condoId}/recommendations`, "POST", bad)).status, 400, JSON.stringify(bad));
  }
  const withAuth = await ana.call(`/condos/${condoId}/recommendations`, "POST", {
    service: "armario", providerName: "Marcenaria Sob Medida", contact: " https://marcenaria.example.com ", contactAuthorized: true, rating: 4,
    comment: "<b>Ótimo</b> acabamento",
  });
  assert.equal(withAuth.status, 201);
  const anaRec = withAuth.data.recommendations.find((entry) => entry.providerName === "Marcenaria Sob Medida");
  assert.equal(anaRec.contact, "https://marcenaria.example.com");
  assert.equal(anaRec.comment, "<b>Ótimo</b> acabamento", "texto guardado como texto; a tela não interpreta HTML");
  assert.equal(anaRec.authorName, "Ana do 302");
  console.log("PASS: indicação com e sem autorização de contato; sem a marca o contato não é salvo.");

  // 6. Nada de dados pessoais de vizinhos: sem e-mail, sem nome da conta, sem bloco/unidade de outra pessoa.
  const anaView = await ana.call(`/condos/${condoId}`);
  const anaWire = JSON.stringify(anaView.data);
  for (const secret of [bia.email, bia.fullName, "Beatriz", "1203", "Torre 2", bia.id, ana.email, ana.fullName]) {
    assert.ok(!anaWire.includes(secret), `não vaza ${secret}`);
  }
  assert.ok(!JSON.stringify((await bia.call(`/condos/${condoId}`)).data).includes(ana.email));
  console.log("PASS: só o apelido escolhido aparece; e-mail, nome da conta, bloco e unidade não saem.");

  // 7. Também contratei: um por pessoa; não vale na própria indicação.
  const endorsed = await ana.call(`/condos/${condoId}/recommendations/${biaRec.id}/endorsements`, "POST", { rating: 4, comment: "Fez o meu também." });
  assert.equal(endorsed.status, 201, JSON.stringify(endorsed.data));
  const afterEndorse = endorsed.data.recommendations.find((entry) => entry.id === biaRec.id);
  assert.equal(afterEndorse.endorsements.length, 1);
  assert.equal(afterEndorse.endorsements[0].authorName, "Ana do 302");
  assert.equal(afterEndorse.averageRating, 4.5);
  const again = await ana.call(`/condos/${condoId}/recommendations/${biaRec.id}/endorsements`, "POST", { rating: 5 });
  assert.equal(again.status, 409);
  assert.equal(again.data.code, "CONDO_ALREADY_ENDORSED");
  assert.equal((await bia.call(`/condos/${condoId}/recommendations/${biaRec.id}/endorsements`, "POST", { rating: 5 })).status, 400);
  assert.equal((await bia.call(`/condos/${condoId}/recommendations/${anaRec.id}/endorsements`, "POST", { rating: 5, comment: "x".repeat(201) })).status, 400);
  console.log("PASS: \"também contratei\" único por pessoa e não vale na própria indicação.");

  // 8. Compras em grupo: só a contagem; cada um marca e desmarca o próprio interesse.
  const listCreated = await bia.call(`/condos/${condoId}/lists`, "POST", { title: "Tela de proteção para as varandas", description: "Vamos pedir desconto juntos.", service: "tela" });
  assert.equal(listCreated.status, 201, JSON.stringify(listCreated.data));
  const list = listCreated.data.lists[0];
  assert.equal(list.interestCount, 1, "quem cria já conta");
  assert.equal(list.interested, true);
  assert.deepEqual(Object.keys(list).sort(), ["authorName", "closed", "createdAt", "description", "hidden", "id", "interestCount", "interested", "mine", "service", "title"]);
  assert.equal((await bia.call(`/condos/${condoId}/lists`, "POST", { title: "", service: "tela" })).status, 400);
  assert.equal((await bia.call(`/condos/${condoId}/lists`, "POST", { title: "x".repeat(81), service: "tela" })).status, 400);
  const toggleOn = await ana.call(`/condos/${condoId}/lists/${list.id}/interest`, "POST", { interested: true });
  assert.deepEqual(toggleOn.data, { interestCount: 2, interested: true });
  assert.deepEqual((await ana.call(`/condos/${condoId}/lists/${list.id}/interest`, "POST", { interested: true })).data, { interestCount: 2, interested: true });
  assert.deepEqual((await ana.call(`/condos/${condoId}/lists/${list.id}/interest`, "POST", { interested: false })).data, { interestCount: 1, interested: false });
  assert.equal((await ana.call(`/condos/${condoId}/lists/${list.id}/interest`, "POST", { interested: "sim" })).status, 400);
  assert.deepEqual((await ana.call(`/condos/${condoId}/lists/${list.id}/interest`, "POST", { interested: true })).data, { interestCount: 2, interested: true });
  console.log("PASS: interesse marca e desmarca, e só a contagem sai do servidor.");

  // 9. Autor apaga o que escreveu; outros não.
  const extra = await bia.call(`/condos/${condoId}/recommendations`, "POST", { service: "gas", providerName: "Gás Já", rating: 3 });
  const extraRec = extra.data.recommendations.find((entry) => entry.providerName === "Gás Já");
  assert.equal((await ana.call(`/condos/${condoId}/recommendations/${extraRec.id}`, "DELETE")).status, 403);
  const deleted = await bia.call(`/condos/${condoId}/recommendations/${extraRec.id}`, "DELETE");
  assert.equal(deleted.status, 200);
  assert.ok(!deleted.data.recommendations.some((entry) => entry.id === extraRec.id));
  const endorsementId = afterEndorse.endorsements[0].id;
  assert.equal((await bia.call(`/condos/${condoId}/endorsements/${endorsementId}`, "DELETE")).status, 403);
  console.log("PASS: só quem escreveu apaga.");

  // 10. Limite de 3 condomínios por conta (criados ou entrados); sair libera a vaga.
  const davi = await person("davi", "Davi Três Prédios");
  const own = [];
  for (const name of ["Prédio A", "Prédio B", "Prédio C"]) {
    const response = await davi.call("/condos", "POST", { name });
    assert.equal(response.status, 201);
    own.push(response.data.condo.id);
  }
  const fourth = await davi.call("/condos", "POST", { name: "Prédio D" });
  assert.equal(fourth.status, 409);
  assert.equal(fourth.data.code, "CONDO_LIMIT");
  const blockedJoin = await davi.call("/condos/join", "POST", { code: condo.inviteCode });
  assert.equal(blockedJoin.status, 409);
  assert.equal((await davi.call(`/condos/${own[0]}/me`, "DELETE")).status, 204);
  const gone = await getPool().query("SELECT 1 FROM condos WHERE id = $1", [own[0]]);
  assert.equal(gone.rowCount, 0, "o último a sair leva o condomínio junto");
  assert.equal((await davi.call("/condos/join", "POST", { code: condo.inviteCode })).status, 201);
  console.log("PASS: no máximo 3 condomínios por conta; sair libera.");

  // 11. Organização oculta; membro comum não pode.
  const memberHide = await bia.call(`/condos/${condoId}/moderation`, "POST", { targetType: "recommendation", targetId: anaRec.id, hidden: true });
  assert.equal(memberHide.status, 403);
  const hide = await ana.call(`/condos/${condoId}/moderation`, "POST", { targetType: "recommendation", targetId: biaRec.id, hidden: true });
  assert.equal(hide.status, 200, JSON.stringify(hide.data));
  assert.equal(hide.data.recommendations.find((entry) => entry.id === biaRec.id).hidden, true, "a organização ainda vê, marcado como oculto");
  assert.ok(!(await davi.call(`/condos/${condoId}`)).data.recommendations.some((entry) => entry.id === biaRec.id), "some para os vizinhos");
  assert.equal((await bia.call(`/condos/${condoId}`)).data.recommendations.find((entry) => entry.id === biaRec.id).hidden, true, "quem escreveu vê que foi ocultada");
  assert.equal((await davi.call(`/condos/${condoId}/recommendations/${biaRec.id}/endorsements`, "POST", { rating: 5 })).status, 404);
  assert.equal((await ana.call(`/condos/${condoId}/moderation`, "POST", { targetType: "recommendation", targetId: own[1], hidden: true })).status, 404, "não mexe em conteúdo de outro lugar");
  await ana.call(`/condos/${condoId}/moderation`, "POST", { targetType: "recommendation", targetId: biaRec.id, hidden: false });
  assert.ok((await davi.call(`/condos/${condoId}`)).data.recommendations.some((entry) => entry.id === biaRec.id));
  console.log("PASS: organização oculta e mostra de novo; membro comum não modera.");

  // 12. Denúncia fica registrada (uma por pessoa por conteúdo).
  const report = await davi.call(`/condos/${condoId}/reports`, "POST", { targetType: "list", targetId: list.id, reason: "spam" });
  assert.equal(report.status, 201);
  assert.equal((await davi.call(`/condos/${condoId}/reports`, "POST", { targetType: "list", targetId: list.id, reason: "spam" })).status, 201);
  assert.equal((await davi.call(`/condos/${condoId}/reports`, "POST", { targetType: "list", targetId: list.id, reason: "chato" })).status, 400);
  assert.equal((await davi.call(`/condos/${condoId}/reports`, "POST", { targetType: "item", targetId: list.id, reason: "spam" })).status, 400);
  const reports = await getPool().query("SELECT condo_id, reporter_id, target_type, target_id, reason, status FROM condo_reports");
  assert.deepEqual(reports.rows, [{ condo_id: condoId, reporter_id: davi.id, target_type: "list", target_id: list.id, reason: "spam", status: "open" }]);
  console.log("PASS: denúncia registrada para a equipe, sem duplicar.");

  // 13. Quem criou a lista encerra; depois dela, ninguém marca interesse.
  assert.equal((await ana.call(`/condos/${condoId}/lists/${list.id}/close`, "POST")).status, 403);
  const closed = await bia.call(`/condos/${condoId}/lists/${list.id}/close`, "POST");
  assert.equal(closed.data.lists.find((entry) => entry.id === list.id).closed, true);
  const late = await davi.call(`/condos/${condoId}/lists/${list.id}/interest`, "POST", { interested: true });
  assert.equal(late.status, 409);
  assert.equal(late.data.code, "CONDO_LIST_CLOSED");
  console.log("PASS: quem criou a lista encerra e a contagem para.");

  // 14. Trocar o código: só a organização; o antigo deixa de valer.
  assert.equal((await bia.call(`/condos/${condoId}/code`, "POST")).status, 403);
  const regenerated = await ana.call(`/condos/${condoId}/code`, "POST");
  assert.equal(regenerated.status, 200);
  assert.notEqual(regenerated.data.condo.inviteCode, condo.inviteCode);
  assert.equal((await caio.call("/condos/join", "POST", { code: condo.inviteCode })).status, 404);
  console.log("PASS: código novo invalida o antigo.");

  // 15. Sair: indicações ficam, como Vizinho(a); interesse sai da contagem; organização passa adiante.
  const second = await bia.call(`/condos/${condoId}/lists`, "POST", { title: "Cortinas", service: "cortina" });
  const openList = second.data.lists.find((entry) => entry.title === "Cortinas");
  assert.equal((await bia.call(`/condos/${condoId}/me`, "DELETE")).status, 204);
  assert.equal((await bia.call(`/condos/${condoId}`)).status, 404);
  const afterLeave = (await ana.call(`/condos/${condoId}`)).data;
  const orphan = afterLeave.recommendations.find((entry) => entry.id === biaRec.id);
  assert.equal(orphan.authorName, "Vizinho(a)");
  assert.equal(orphan.mine, false);
  const orphanList = afterLeave.lists.find((entry) => entry.id === openList.id);
  assert.equal(orphanList.closed, true, "lista aberta de quem saiu é encerrada");
  assert.equal(orphanList.interestCount, 0);
  assert.equal(afterLeave.condo.memberCount, 2);
  assert.equal((await getPool().query("SELECT author_id FROM condo_recommendations WHERE id = $1", [biaRec.id])).rows[0].author_id, null);
  assert.equal((await ana.call(`/condos/${condoId}/me`, "DELETE")).status, 204);
  const daviView = await davi.call(`/condos/${condoId}`);
  assert.equal(daviView.data.condo.role, "organizer", "quem entrou antes assume a organização");
  console.log("PASS: sair mantém as indicações anônimas, tira o interesse e passa a organização adiante.");

  // 16. Muitos códigos errados: a conta espera, mesmo depois com o código certo.
  const eva = await person("eva", "Eva Tentativas");
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await eva.call("/condos/join", "POST", { code: `ZZZZZZ${INVITE(attempt)}` })).status, 404);
  }
  const locked = await eva.call("/condos/join", "POST", { code: regenerated.data.condo.inviteCode });
  assert.equal(locked.status, 429);
  console.log("PASS: depois de 5 códigos errados, a conta espera (429).");
} finally {
  if (server) await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await getPool().end();
  if (created) await control.query(`DROP SCHEMA "${schema}" CASCADE`);
  await control.end();
}

function INVITE(index) {
  return "23456789"[index] + "Z";
}
