// Casa toda com cadeado no plano gratuito. Usa um schema descartável. Rodar: node --import tsx tests/locked-rooms-db.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { strongPassword } from "./strongPassword.mjs";
import express from "express";
import pg from "pg";
import { getPool } from "../server/database.ts";
import { migrateDatabase } from "../server/migrations.ts";
import { registerApiRoutes } from "../server/routes.ts";
import { emptyAnswers, generatePlan, toPayload } from "../src/onboarding/plan.ts";

if (!process.env.DATABASE_URL) throw new Error("Configure DATABASE_URL para o teste PostgreSQL.");
const originalUrl = new URL(process.env.DATABASE_URL);
const sslMode = originalUrl.searchParams.get("sslmode");
const ssl = process.env.DATABASE_SSL === "true" || (process.env.DATABASE_SSL !== "false" && ["require", "verify-full"].includes(sslMode));
const control = new pg.Pool({ connectionString: originalUrl.toString(), ssl: ssl ? { rejectUnauthorized: false } : undefined });
const schema = `casamia_locked_rooms_test_${randomUUID().replaceAll("-", "")}`;
let server;
let created = false;

try {
  await control.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  originalUrl.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = originalUrl.toString();
  process.env.COOKIE_SECURE = "false";
  await migrateDatabase();

  const app = express();
  app.use(express.json({ limit: "1mb" }));
  registerApiRoutes(app);
  server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const query = async (sql, params = []) => (await getPool().query(sql, params)).rows;

  /** Cada pessoa tem a própria sessão. */
  const person = () => {
    let cookie = "";
    const call = async (path, method = "GET", body, headers = {}) => {
      const raw = body instanceof Uint8Array;
      const response = await fetch(`${base}/api${path}`, {
        method,
        headers: { "Content-Type": raw ? "image/png" : "application/json", Cookie: cookie, ...headers },
        body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      });
      const setCookie = response.headers.getSetCookie().find((value) => value.startsWith("enxoval_session="));
      if (setCookie) cookie = setCookie.split(";")[0];
      const text = response.status === 204 ? "" : await response.text();
      return { status: response.status, data: text ? JSON.parse(text) : undefined };
    };
    return call;
  };
  const register = async (call, email) => {
    const result = await call("/auth/register", "POST", { email, password: strongPassword() });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data.user;
  };
  const expectCode = (result, status, code, label) => {
    assert.equal(result.status, status, `${label}: ${JSON.stringify(result.data)}`);
    if (code) assert.equal(result.data?.code, code, label);
  };
  const expectLocked = (result, label) => {
    expectCode(result, 403, "LIMIT_REACHED_LOCKED_ROOM", label);
    assert.ok(result.data.error, `${label}: a recusa explica o motivo`);
  };

  const answers = {
    ...emptyAnswers, name: "Casa toda", moment: "casal", moveDate: "2027-03-12", moveDateAnswered: true,
    state: "SP", housing: "apartamento", people: 2,
    rooms: ["cozinha", "banheiro", "sala", "quarto", "servico", "escritorio"],
    owned: "algumas", style: "full", budget: "10-25", worries: ["waste"], usage: ["buy"], source: "instagram",
  };
  const plan = generatePlan(answers);
  const payload = toPayload(plan);
  assert.ok(payload.categories.length >= 6, `o plano do teste tem pelo menos 6 ambientes (${payload.categories.length})`);
  const planItems = payload.categories.reduce((total, category) => total + category.items.length, 0);

  // 1. Gratuito: o enxoval nasce com a casa inteira, e só os 2 primeiros ambientes do plano ficam abertos.
  const owner = person();
  const ownerUser = await register(owner, "casa-toda@example.invalid");
  assert.equal(ownerUser.plan, "free");
  const createdFree = await owner("/enxovais", "POST", { name: plan.enxovalName, plan: payload, profile: answers, userName: "Casa Toda" });
  expectCode(createdFree, 201, undefined, "criação no gratuito");
  const enxovalId = createdFree.data.enxoval.id;
  assert.deepEqual(createdFree.data.categories.map((c) => c.name), payload.categories.map((c) => c.name), "todos os ambientes do plano");
  assert.equal(createdFree.data.items.length, planItems, "todos os itens do plano, sem corte");
  assert.deepEqual(createdFree.data.categories.map((c) => c.locked), payload.categories.map((_, index) => index >= 2), "os 2 primeiros abertos, os outros trancados");
  assert.deepEqual(createdFree.data.roomSlots, { limit: 2, open: 2, free: 0 });
  const marked = await query("SELECT name FROM categories WHERE enxoval_id = $1 AND free_slot ORDER BY sort_order", [enxovalId]);
  assert.deepEqual(marked.map((row) => row.name), payload.categories.slice(0, 2).map((c) => c.name), "as vagas ficam gravadas");

  const categories = createdFree.data.categories;
  const [openA, openB] = categories;
  const lockedRoom = categories[2];
  const lockedRoom2 = categories[3];
  const itemIn = (category) => createdFree.data.items.find((item) => item.categoryId === category.id);
  const lockedItem = itemIn(lockedRoom);
  const openItem = itemIn(openA);
  assert.ok(lockedItem && openItem, "há itens nos cômodos abertos e trancados");

  // 2. Leitura continua liberada.
  expectCode(await owner(`/enxovais/${enxovalId}`), 200, undefined, "ler o enxoval");
  const listed = await owner(`/categories?enxovalId=${enxovalId}`);
  expectCode(listed, 200, undefined, "listar ambientes");
  assert.equal(listed.data.find((c) => c.id === lockedRoom.id).locked, true, "a lista de ambientes diz o que está trancado");
  expectCode(await owner(`/items?enxovalId=${enxovalId}`), 200, undefined, "listar itens");
  expectCode(await owner(`/items/${lockedItem.id}/documents`), 200, undefined, "ver documentos de item trancado");
  const boot = await owner(`/bootstrap?enxovalId=${enxovalId}`);
  expectCode(boot, 200, undefined, "bootstrap");
  assert.deepEqual(boot.data.roomSlots, { limit: 2, open: 2, free: 0 }, "o bootstrap traz as vagas");
  assert.equal(boot.data.categories.filter((c) => c.locked).length, categories.length - 2);

  // 3. Toda escrita em cômodo trancado é recusada pelo servidor.
  expectLocked(await owner("/items", "POST", { enxovalId, categoryId: lockedRoom.id, name: "Item novo" }), "criar item em trancado");
  expectLocked(await owner("/items", "POST", { enxovalId, categoryName: lockedRoom.name, name: "Item novo" }), "criar item pelo nome de um trancado");
  expectLocked(await owner(`/items/${lockedItem.id}`, "PATCH", { status: "bought" }), "marcar situação em trancado");
  expectLocked(await owner(`/items/${lockedItem.id}`, "PATCH", { name: "Outro nome" }), "editar item trancado");
  expectLocked(await owner(`/items/${lockedItem.id}`, "PATCH", { installments: 3 }), "parcelas em trancado");
  expectLocked(await owner(`/items/${lockedItem.id}`, "PATCH", { trackedProductUrl: "https://www.example.com/produto" }), "preço acompanhado em trancado");
  expectLocked(await owner(`/items/${lockedItem.id}`, "PATCH", { categoryId: openA.id }), "mover de trancado para aberto");
  expectLocked(await owner(`/items/${openItem.id}`, "PATCH", { categoryId: lockedRoom.id }), "mover de aberto para trancado");
  expectLocked(await owner(`/items/${lockedItem.id}`, "DELETE"), "excluir item trancado");
  const lockedIds = createdFree.data.items.filter((item) => item.categoryId === lockedRoom.id).map((item) => item.id);
  expectLocked(await owner("/items/order", "PATCH", { enxovalId, categoryId: lockedRoom.id, itemIds: [...lockedIds].reverse() }), "reordenar itens de trancado");
  expectLocked(await owner(`/categories/${lockedRoom.id}`, "PATCH", { enxovalId, name: "Novo nome" }), "renomear trancado");
  expectLocked(await owner(`/categories/${lockedRoom.id}?enxovalId=${enxovalId}`, "DELETE"), "excluir trancado");
  expectLocked(await owner(`/items/${lockedItem.id}/offers`, "POST", { url: "https://www.example.com/outra-loja" }), "loja nova em trancado");
  expectLocked(await owner(`/items/${lockedItem.id}/offers/${randomUUID()}`, "PATCH", { isPrimary: true }), "loja principal em trancado");
  expectLocked(await owner(`/items/${lockedItem.id}/offers/${randomUUID()}`, "DELETE"), "remover loja de trancado");
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
  expectLocked(await owner(`/items/${lockedItem.id}/documents?kind=invoice&name=nota.png`, "POST", png), "nota fiscal em trancado");
  expectLocked(await owner(`/categories/${lockedRoom.id}/open`, "POST", { enxovalId }), "abrir trancado sem vaga livre");
  expectCode(await owner("/categories", "POST", { enxovalId, name: "Varanda" }), 403, "LIMIT_REACHED_ENVIRONMENTS", "criar cômodo sem vaga livre");
  const untouched = await query("SELECT name, status, category_id FROM items WHERE id = $1", [lockedItem.id]);
  assert.deepEqual(untouched[0], { name: lockedItem.name, status: lockedItem.status, category_id: lockedRoom.id }, "o item trancado ficou como estava");
  // Documento já guardado num item que depois ficou trancado: dá para baixar, não para apagar nem ler de novo.
  const documentId = randomUUID();
  await query(`INSERT INTO item_documents (id, item_id, enxoval_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
    VALUES ($1, $2, $3, 'invoice', $4, 'nota.png', 'image/png', 16, $5)`, [documentId, lockedItem.id, enxovalId, `db:${documentId}`, ownerUser.id]);
  expectLocked(await owner(`/documents/${documentId}`, "DELETE"), "apagar documento de trancado");
  expectLocked(await owner(`/documents/${documentId}/read-receipt`, "POST"), "ler nota de trancado");
  await query("DELETE FROM item_documents WHERE id = $1", [documentId]);

  // 4. Reordenar os ambientes não troca as vagas.
  const reversed = [...categories].reverse().map((c) => c.id);
  const reordered = await owner("/categories/order", "PATCH", { enxovalId, categoryIds: reversed });
  expectCode(reordered, 200, undefined, "reordenar ambientes");
  assert.deepEqual(reordered.data.filter((c) => !c.locked).map((c) => c.id).sort(), [openA.id, openB.id].sort(), "as vagas seguem nos mesmos cômodos");

  // 5. Nos cômodos abertos tudo funciona; itens do plano podem passar de 10, mas item novo respeita o limite.
  expectCode(await owner(`/items/${openItem.id}`, "PATCH", { status: "bought" }), 200, undefined, "marcar em aberto");
  const openCount = createdFree.data.items.filter((item) => item.categoryId === openA.id).length;
  let count = openCount;
  while (count < 10) {
    expectCode(await owner("/items", "POST", { enxovalId, categoryId: openA.id, name: `Extra ${count}` }), 201, undefined, "item novo em aberto");
    count++;
  }
  expectCode(await owner("/items", "POST", { enxovalId, categoryId: openA.id, name: "Um a mais" }), 403, "LIMIT_REACHED_ITEMS", "limite de itens novos");
  const fullRoomItem = (await query("SELECT id FROM items WHERE category_id = $1 ORDER BY sort_order DESC LIMIT 1", [openA.id]))[0];
  expectCode(await owner(`/items/${fullRoomItem.id}`, "PATCH", { quantity: 2 }), 200, undefined, "item de cômodo cheio continua editável");

  // 6. Excluir um cômodo aberto libera a vaga; a pessoa escolhe qual trancado abrir.
  expectCode(await owner(`/categories/${openB.id}?enxovalId=${enxovalId}`, "DELETE"), 204, undefined, "excluir aberto");
  const afterDelete = await owner(`/enxovais/${enxovalId}`);
  assert.deepEqual(afterDelete.data.roomSlots, { limit: 2, open: 1, free: 1 }, "uma vaga livre");
  const opened = await owner(`/categories/${lockedRoom2.id}/open`, "POST", { enxovalId });
  expectCode(opened, 200, undefined, "abrir trancado com vaga livre");
  assert.equal(opened.data.categories.find((c) => c.id === lockedRoom2.id).locked, false);
  assert.deepEqual(opened.data.roomSlots, { limit: 2, open: 2, free: 0 });
  expectCode(await owner(`/categories/${lockedRoom2.id}/open`, "POST", { enxovalId }), 200, undefined, "abrir de novo não gasta vaga");
  expectLocked(await owner(`/categories/${lockedRoom.id}/open`, "POST", { enxovalId }), "sem vaga para um terceiro");
  const lockedRoom2Item = itemIn(lockedRoom2);
  expectCode(await owner(`/items/${lockedRoom2Item.id}`, "PATCH", { status: "bought" }), 200, undefined, "cômodo aberto pela vaga fica editável");
  expectCode(await owner(`/categories/${lockedRoom2.id}`, "PATCH", { enxovalId, name: "Cômodo aberto" }), 200, undefined, "renomear aberto");

  // Criar cômodo à mão usa uma vaga livre.
  expectCode(await owner(`/categories/${lockedRoom2.id}?enxovalId=${enxovalId}`, "DELETE"), 204, undefined, "excluir outro aberto");
  const varanda = await owner("/categories", "POST", { enxovalId, name: "Varanda" });
  expectCode(varanda, 201, undefined, "cômodo novo com vaga livre");
  assert.equal(varanda.data.locked, false, "o cômodo novo nasce aberto");
  expectCode(await owner("/categories", "POST", { enxovalId, name: "Varanda" }), 201, undefined, "mesmo nome devolve o mesmo cômodo");
  expectCode(await owner("/categories", "POST", { enxovalId, name: "Lavabo" }), 403, "LIMIT_REACHED_ENVIRONMENTS", "sem vaga de novo");
  const sameLocked = await owner("/categories", "POST", { enxovalId, name: lockedRoom.name });
  expectCode(sameLocked, 201, undefined, "nome de um trancado devolve o trancado");
  assert.equal(sameLocked.data.locked, true, "e diz que segue trancado");

  // 7. Autorização da rota de abrir cômodo.
  const anonymous = person();
  expectCode(await anonymous(`/categories/${lockedRoom.id}/open`, "POST", { enxovalId }), 401, undefined, "sem sessão");
  const stranger = person();
  await register(stranger, "estranha@example.invalid");
  expectCode(await stranger(`/categories/${lockedRoom.id}/open`, "POST", { enxovalId }), 404, undefined, "quem não participa");
  expectCode(await stranger(`/items/${lockedItem.id}`, "PATCH", { status: "bought" }), 404, undefined, "item de outro enxoval");
  expectCode(await owner(`/categories/${lockedRoom.id}/open`, "POST", {}), 400, undefined, "sem enxoval");
  expectCode(await owner(`/categories/${randomUUID()}/open`, "POST", { enxovalId }), 404, undefined, "cômodo que não existe");

  // 8. Pago: nada trancado.
  const paid = person();
  const paidUser = await register(paid, "paga@example.invalid");
  await query("UPDATE users SET plan = 'monthly', subscription_status = 'active' WHERE id = $1", [paidUser.id]);
  const paidCreated = await paid("/enxovais", "POST", { name: "Casa paga", plan: payload, profile: answers, userName: "Paga" });
  expectCode(paidCreated, 201, undefined, "criação no pago");
  assert.ok(paidCreated.data.categories.every((c) => c.locked === false), "pago não tem cadeado");
  assert.equal(paidCreated.data.roomSlots.limit, null);
  const paidId = paidCreated.data.enxoval.id;
  const paidCats = paidCreated.data.categories;
  const paidItemIn = (category) => paidCreated.data.items.find((item) => item.categoryId === category.id);
  expectCode(await paid(`/items/${paidItemIn(paidCats[4]).id}`, "PATCH", { status: "bought" }), 200, undefined, "pago edita qualquer cômodo");
  // A pessoa reordena enquanto paga: na volta ao gratuito, valem os 2 primeiros da ordem de agora.
  const paidOrder = [paidCats[3].id, paidCats[5].id, ...paidCats.filter((_, index) => index !== 3 && index !== 5).map((c) => c.id)];
  expectCode(await paid("/categories/order", "PATCH", { enxovalId: paidId, categoryIds: paidOrder }), 200, undefined, "reordenar no pago");

  // 9. Convidado herda o plano do dono.
  const editor = person();
  const editorUser = await register(editor, "convidada@example.invalid");
  await query("UPDATE users SET plan = 'monthly', subscription_status = 'active' WHERE id = $1", [editorUser.id]);
  await query("INSERT INTO enxoval_members (enxoval_id, user_id, role) VALUES ($1, $2, 'editor')", [paidId, editorUser.id]);
  expectCode(await editor(`/items/${paidItemIn(paidCats[0]).id}`, "PATCH", { quantity: 3 }), 200, undefined, "convidada edita no pago");

  // 10. Volta ao gratuito: as vagas são marcadas na primeira escrita (aqui, antes de qualquer leitura).
  await query("UPDATE users SET subscription_cancel_at_period_end = true WHERE id = $1", [paidUser.id]);
  assert.equal((await query("SELECT free_slots_assigned_at FROM enxovais WHERE id = $1", [paidId]))[0].free_slots_assigned_at, null);
  expectLocked(await editor(`/items/${paidItemIn(paidCats[0]).id}`, "PATCH", { quantity: 4 }), "convidada herda o cadeado na volta ao gratuito");
  expectCode(await editor(`/items/${paidItemIn(paidCats[3]).id}`, "PATCH", { quantity: 4 }), 200, undefined, "1º da ordem segue aberto");
  expectCode(await paid(`/items/${paidItemIn(paidCats[5]).id}`, "PATCH", { quantity: 4 }), 200, undefined, "2º da ordem segue aberto");
  const downgraded = await paid(`/enxovais/${paidId}`);
  assert.deepEqual(downgraded.data.categories.filter((c) => !c.locked).map((c) => c.id), [paidCats[3].id, paidCats[5].id], "abertos: os 2 primeiros pela ordem");
  assert.equal(downgraded.data.items.length, paidCreated.data.items.length, "nada se perde na volta ao gratuito");
  assert.deepEqual(downgraded.data.roomSlots, { limit: 2, open: 2, free: 0 });
  // Leitura repetida não marca mais vagas.
  expectCode(await paid(`/enxovais/${paidId}`), 200, undefined, "reler");
  assert.equal((await query("SELECT COUNT(*)::int AS total FROM categories WHERE enxoval_id = $1 AND free_slot", [paidId]))[0].total, 2);

  // Volta a pagar: cadeado some, inclusive para a convidada.
  await query("UPDATE users SET subscription_cancel_at_period_end = false WHERE id = $1", [paidUser.id]);
  expectCode(await editor(`/items/${paidItemIn(paidCats[0]).id}`, "PATCH", { quantity: 5 }), 200, undefined, "assinatura de volta libera tudo");

  // 11. Enxoval antigo do gratuito (sem vaga marcada): a primeira leitura escolhe as vagas sem perder nada.
  const legacy = person();
  const legacyUser = await register(legacy, "antiga@example.invalid");
  const legacyCreated = await legacy("/enxovais", "POST", { name: "Antiga", useDefaultTemplate: false });
  expectCode(legacyCreated, 201, undefined, "enxoval vazio");
  const legacyId = legacyCreated.data.enxoval.id;
  for (const [index, name] of ["Cozinha", "Sala", "Quarto"].entries()) {
    await query("INSERT INTO categories (id, user_id, enxoval_id, name, sort_order) VALUES ($1, $2, $3, $4, $5)", [randomUUID(), legacyUser.id, legacyId, name, index]);
  }
  await query("UPDATE enxovais SET free_slots_assigned_at = NULL WHERE id = $1", [legacyId]);
  const legacyRead = await legacy(`/enxovais/${legacyId}`);
  assert.deepEqual(legacyRead.data.categories.map((c) => [c.name, c.locked]), [["Cozinha", false], ["Sala", false], ["Quarto", true]]);

  console.log("PASS: casa toda com cadeado (criação, escrita recusada, leitura livre, vagas, pago, volta ao gratuito, convidada).");
} finally {
  if (server) await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  await getPool().end();
  if (created) await control.query(`DROP SCHEMA "${schema}" CASCADE`);
  await control.end();
}
