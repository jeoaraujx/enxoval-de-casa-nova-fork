// Testes do Nino sem rede e sem chave: ferramentas, laço do agente com um modelo falso, correção do eval e o
// arquivo de casos. Rodar: npm run test:nino
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  describeSnapshot,
  findItem,
  NINO_TOOLS,
  runNinoTool,
} from '../server/nino/tools.ts';
import {
  historyToMessages,
  isNinoConfigured,
  MAX_MODEL_CALLS,
  NINO_SYSTEM_PROMPT,
  runNinoTurn,
  setNinoModelForTests,
} from '../server/nino/agent.ts';
import { fixtureSnapshot, gradeCase, summarize } from '../server/nino/evals.ts';

const snapshot = {
  categories: [
    { id: 'cozinha', name: 'Cozinha' },
    { id: 'quarto', name: 'Quarto' },
    { id: 'sala', name: 'Sala' },
  ],
  items: [
    { id: 'i1', name: 'Geladeira', categoryId: 'cozinha', status: 'researching', priceCents: null, quantity: 1 },
    { id: 'i2', name: 'Luminária de mesa', categoryId: 'quarto', status: 'researching', priceCents: null, quantity: 1 },
    { id: 'i3', name: 'Luminária de chão', categoryId: 'sala', status: 'researching', priceCents: 15000, quantity: 1 },
    { id: 'i4', name: 'Sofá', categoryId: 'sala', status: 'bought', priceCents: 240000, quantity: 1 },
  ],
  limits: { environments: null, itemsPerEnvironment: null },
};
const noAssess = async () => ({ category: null, source: null, overlapsWith: null });

test('as definições das ferramentas são estáveis e válidas', () => {
  assert.deepEqual(NINO_TOOLS.map(tool => tool.name), ['buscar_itens', 'resumo_da_lista', 'criar_item', 'editar_item', 'mover_item', 'marcar_situacao']);
  for (const tool of NINO_TOOLS) {
    assert.equal(tool.input_schema.type, 'object');
    assert.ok(tool.description.length > 20, tool.name);
  }
});

test('findItem acha pelo nome sem acento e pede escolha quando há dois parecidos', () => {
  assert.equal(findItem(snapshot, 'geladeira').id, 'i1');
  assert.equal(findItem(snapshot, 'i3').id, 'i3');
  assert.equal(findItem(snapshot, 'luminaria de chao').id, 'i3');
  assert.throws(() => findItem(snapshot, 'luminária'), /mais de um item/);
  assert.throws(() => findItem(snapshot, 'abajur'), /Não há item/);
});

test('criar_item converte preço em reais, usa o ambiente dito e avisa de item repetido', async () => {
  const out = await runNinoTool('criar_item', { nome: 'Geladeira', ambiente: 'cozinha', preco_reais: 3199.9, quantidade: 1, situacao: 'comprado' }, snapshot, noAssess);
  assert.equal(out.kind, 'proposal');
  const { action, warnings, summary } = out.proposal;
  assert.equal(action.type, 'create');
  assert.equal(action.priceCents, 319990);
  assert.equal(action.status, 'bought');
  assert.deepEqual(action.category, { id: 'cozinha', name: 'Cozinha' });
  assert.equal(action.categorySource, 'pedido');
  assert.match(warnings[0], /já tem "Geladeira" em Cozinha/);
  assert.equal(summary, 'Adicionar Geladeira em Cozinha');
});

test('criar_item sem ambiente usa o palpite do catálogo/Jev, e sem palpite deixa a escolha para a pessoa', async () => {
  const guess = async () => ({ category: { id: 'quarto', name: 'Quarto' }, source: 'catalogo', overlapsWith: 'Luminária de mesa' });
  const guessed = await runNinoTool('criar_item', { nome: 'Abajur' }, snapshot, guess);
  assert.equal(guessed.proposal.action.category.id, 'quarto');
  assert.equal(guessed.proposal.action.categorySource, 'catalogo');
  assert.match(guessed.proposal.warnings[0], /Parece com "Luminária de mesa"/);
  const open = await runNinoTool('criar_item', { nome: 'Abajur' }, snapshot, noAssess);
  assert.equal(open.proposal.action.category, null);
  assert.equal(open.proposal.categoryOptions.length, 3);
  // O palpite que falha não derruba o pedido.
  const failing = await runNinoTool('criar_item', { nome: 'Abajur' }, snapshot, async () => { throw new Error('jev fora'); });
  assert.equal(failing.kind, 'proposal');
});

test('criar_item respeita os limites do plano gratuito com aviso, e ambiente desconhecido volta ao modelo', async () => {
  const full = { ...snapshot, limits: { environments: 3, itemsPerEnvironment: 1 } };
  const out = await runNinoTool('criar_item', { nome: 'Fogão', ambiente: 'Cozinha' }, full, noAssess);
  assert.match(out.proposal.warnings.join(' '), /máximo do plano gratuito/);
  const unknown = await runNinoTool('criar_item', { nome: 'Fogão', ambiente: 'Varanda' }, snapshot, noAssess);
  assert.equal(unknown.kind, 'error');
  assert.match(unknown.content, /Não há ambiente "Varanda"/);
  const created = await runNinoTool('criar_item', { nome: 'Rede', ambiente: 'Varanda', criar_ambiente: true }, full, noAssess);
  assert.equal(created.proposal.action.newCategoryName, 'Varanda');
  assert.match(created.proposal.warnings.join(' '), /3 cômodos ficam abertos/);
  assert.equal(created.proposal.lockedRoom, true, 'sem vaga livre, a proposta vira convite aos planos');
});

test('cômodo trancado no gratuito vira aviso na proposta, e a escolha de ambiente só mostra os abertos', async () => {
  const locked = { ...snapshot, limits: { environments: 2, itemsPerEnvironment: 10 }, lockedCategoryIds: ['sala'], freeRoomSlots: 0 };
  const create = await runNinoTool('criar_item', { nome: 'Tapete', ambiente: 'Sala' }, locked, noAssess);
  assert.equal(create.kind, 'proposal');
  assert.equal(create.proposal.lockedRoom, true);
  assert.match(create.proposal.warnings.join(' '), /trancado no plano gratuito/);
  const open = await runNinoTool('criar_item', { nome: 'Abajur' }, locked, noAssess);
  assert.deepEqual(open.proposal.categoryOptions.map(category => category.id), ['cozinha', 'quarto']);
  assert.equal(open.proposal.lockedRoom, undefined);
  const status = await runNinoTool('marcar_situacao', { item: 'Luminária de chão', situacao: 'comprado' }, locked, noAssess);
  assert.equal(status.proposal.lockedRoom, true);
  const edit = await runNinoTool('editar_item', { item: 'Sofá', quantidade: 2 }, locked, noAssess);
  assert.equal(edit.proposal.lockedRoom, true);
  const moveIn = await runNinoTool('mover_item', { item: 'Geladeira', para_ambiente: 'Sala' }, locked, noAssess);
  assert.equal(moveIn.proposal.lockedRoom, true);
  const moveOut = await runNinoTool('mover_item', { item: 'Sofá', para_ambiente: 'Quarto' }, locked, noAssess);
  assert.equal(moveOut.proposal.lockedRoom, true);
  const free = await runNinoTool('marcar_situacao', { item: 'Geladeira', situacao: 'comprado' }, locked, noAssess);
  assert.equal(free.proposal.lockedRoom, undefined, 'cômodo aberto segue normal');
  assert.match(describeSnapshot(locked), /Sala \(2 itens, trancado\)/);
  assert.doesNotMatch(describeSnapshot(snapshot), /trancado/);
});

test('entradas inválidas viram erro para o modelo, sem exceção', async () => {
  for (const [tool, input] of [
    ['criar_item', {}],
    ['criar_item', { nome: 'x'.repeat(500) }],
    ['criar_item', { nome: 'Mesa', preco_reais: -3 }],
    ['criar_item', { nome: 'Mesa', quantidade: 0 }],
    ['criar_item', { nome: 'Mesa', situacao: 'vendido' }],
    ['editar_item', { item: 'Geladeira' }],
    ['mover_item', { item: 'Geladeira', para_ambiente: 'Cozinha' }],
    ['marcar_situacao', { item: 'Sofá', situacao: 'comprado' }],
    ['ferramenta_que_nao_existe', {}],
  ]) {
    const out = await runNinoTool(tool, input, snapshot, noAssess);
    assert.equal(out.kind, 'error', `${tool} ${JSON.stringify(input).slice(0, 40)}`);
  }
});

test('editar, mover e marcar viram propostas com o estado anterior identificável', async () => {
  const edit = await runNinoTool('editar_item', { item: 'geladeira', preco_reais: 3200, quantidade: 2 }, snapshot, noAssess);
  assert.deepEqual(edit.proposal.action, { type: 'update', itemId: 'i1', itemName: 'Geladeira', changes: { priceCents: 320000, quantity: 2 } });
  const clear = await runNinoTool('editar_item', { item: 'Luminária de chão', remover_preco: true }, snapshot, noAssess);
  assert.deepEqual(clear.proposal.action.changes, { priceCents: null });
  const move = await runNinoTool('mover_item', { item: 'Sofá', para_ambiente: 'quarto' }, snapshot, noAssess);
  assert.equal(move.proposal.action.from.name, 'Sala');
  assert.equal(move.proposal.action.to.name, 'Quarto');
  const mark = await runNinoTool('marcar_situacao', { item: 'Geladeira', situacao: 'comprado', preco_pago_reais: 3000 }, snapshot, noAssess);
  assert.deepEqual(mark.proposal.action, { type: 'status', itemId: 'i1', itemName: 'Geladeira', status: 'bought', priceCents: 300000 });
  assert.match(mark.proposal.summary, /^Marcar Geladeira como comprado por R\$\s3\.000,00$/);
});

test('buscar_itens e resumo_da_lista respondem sobre a lista', async () => {
  const search = await runNinoTool('buscar_itens', { termo: 'lumin' }, snapshot, noAssess);
  assert.match(search.content, /^2 item/);
  const summary = await runNinoTool('resumo_da_lista', {}, snapshot, noAssess);
  assert.match(summary.content, /Já comprado: R\$\s2\.400,00/);
  assert.match(summary.content, /Falta comprar: R\$\s150,00 em 3 itens \(2 ainda sem preço\)/);
});

/** Modelo falso: devolve as respostas na ordem e guarda o que recebeu. */
function scripted(responses) {
  const calls = [];
  return {
    calls,
    async create(params) {
      calls.push(structuredClone(params));
      const next = responses.shift();
      if (!next) throw new Error('sem resposta');
      return {
        id: `msg_${calls.length}`, type: 'message', role: 'assistant', model: params.model,
        stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        ...next,
      };
    },
  };
}
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });
const baseTurn = { snapshot, profile: null, history: [], mode: 'box', assess: noAssess, today: '2026-12-13' };

test('o laço lê antes de propor e para na primeira proposta, com todas as ferramentas respondidas', async () => {
  const model = scripted([
    { stop_reason: 'tool_use', content: [toolUse('t1', 'buscar_itens', { termo: 'gela' })] },
    { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Confere e confirma?' }, toolUse('t2', 'marcar_situacao', { item: 'i1', situacao: 'comprado' })] },
  ]);
  const result = await runNinoTurn({ ...baseTurn, model, message: 'comprei a geladeira' });
  assert.equal(result.outcome, 'proposal');
  assert.equal(result.text, 'Confere e confirma?');
  assert.equal(result.proposals.length, 1);
  assert.deepEqual(result.tools.map(tool => tool.name), ['buscar_itens', 'marcar_situacao']);
  assert.equal(result.usage.calls, 2);
  assert.ok(Math.abs(result.usage.costMicros - 2 * (1000 * 0.1 + 100 * 0.5)) < 1e-9);
  // Segunda chamada leva a resposta do modelo intacta e o resultado da leitura.
  const second = model.calls[1].messages;
  assert.equal(second[1].role, 'assistant');
  assert.equal(second[2].content[0].type, 'tool_result');
  assert.equal(second[2].content[0].tool_use_id, 't1');
  // Prefixo fixo com cache, esforço baixo e o modelo certo.
  const first = model.calls[0];
  assert.equal(first.model, 'claude-haiku-5-5');
  assert.deepEqual(first.output_config, { effort: 'low' });
  assert.equal(first.system[0].text, NINO_SYSTEM_PROMPT);
  assert.deepEqual(first.system[0].cache_control, { type: 'ephemeral' });
  assert.match(first.system[1].text, /Hoje é 2026-12-13/);
  assert.match(first.system[1].text, /Geladeira · Cozinha/);
  assert.equal(first.tools.length, 6);
});

test('várias criações num pedido viram várias propostas, até o limite', async () => {
  const uses = Array.from({ length: 7 }, (_, index) => toolUse(`c${index}`, 'criar_item', { nome: `Item ${index}`, ambiente: 'Sala' }));
  const model = scripted([{ stop_reason: 'tool_use', content: uses }]);
  const result = await runNinoTurn({ ...baseTurn, model, message: 'adiciona sete coisas' });
  assert.equal(result.proposals.length, 5);
  assert.equal(result.text, 'Confere antes de eu salvar?');
});

test('erro de ferramenta volta ao modelo, que pergunta à pessoa', async () => {
  const model = scripted([
    { stop_reason: 'tool_use', content: [toolUse('t1', 'marcar_situacao', { item: 'luminária', situacao: 'comprado' })] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Qual luminária: a de mesa ou a de chão?' }] },
  ]);
  const result = await runNinoTurn({ ...baseTurn, model, message: 'comprei a luminária' });
  assert.equal(result.outcome, 'answer');
  assert.equal(result.proposals.length, 0);
  const toolResult = model.calls[1].messages[2].content[0];
  assert.equal(toolResult.is_error, true);
  assert.match(toolResult.content, /mais de um item/);
});

test('recusa, resposta cortada e laço sem fim terminam com uma frase para a pessoa', async () => {
  const refusal = await runNinoTurn({ ...baseTurn, model: scripted([{ stop_reason: 'refusal', content: [] }]), message: 'x' });
  assert.equal(refusal.outcome, 'refusal');
  assert.match(refusal.text, /não consigo/);
  const cut = await runNinoTurn({ ...baseTurn, model: scripted([{ stop_reason: 'max_tokens', content: [] }]), message: 'x' });
  assert.equal(cut.outcome, 'truncated');
  const loop = scripted(Array.from({ length: MAX_MODEL_CALLS }, (_, index) => ({ stop_reason: 'tool_use', content: [toolUse(`r${index}`, 'resumo_da_lista', {})] })));
  const looped = await runNinoTurn({ ...baseTurn, model: loop, message: 'x' });
  assert.equal(looped.outcome, 'truncated');
  assert.equal(loop.calls.length, MAX_MODEL_CALLS);
});

test('o histórico do chat alterna papéis, começa pela pessoa e não repete a mensagem nova', () => {
  const messages = historyToMessages([
    { role: 'assistant', text: 'Oi!' },
    { role: 'user', text: 'quanto falta?' },
    { role: 'assistant', text: 'Falta R$ 150.' },
    { role: 'assistant', text: 'Mais algo?' },
    { role: 'user', text: 'pendente' },
  ]);
  assert.deepEqual(messages, [
    { role: 'user', content: 'quanto falta?' },
    { role: 'assistant', content: 'Falta R$ 150.\nMais algo?' },
  ]);
});

test('sem chave o Nino fica desligado; o teste pode ligar e desligar', () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    setNinoModelForTests(undefined);
    assert.equal(isNinoConfigured(), false);
    setNinoModelForTests(scripted([]));
    assert.equal(isNinoConfigured(), true);
    setNinoModelForTests(null);
    assert.equal(isNinoConfigured(), false);
  } finally {
    setNinoModelForTests(undefined);
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

const evalFile = JSON.parse(readFileSync(new URL('../evals/nino/casos.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../evals/nino/lista.json', import.meta.url), 'utf8'));

test('o eval tem 50 casos válidos e coerentes com a lista de exemplo', () => {
  const { casos } = evalFile;
  assert.equal(casos.length, 50);
  assert.equal(new Set(casos.map(testCase => testCase.id)).size, 50);
  const names = new Set(fixture.itens.map(item => item.name));
  const rooms = new Set(fixture.ambientes.map(room => room.name));
  for (const testCase of casos) {
    assert.ok(['criar', 'editar', 'mover', 'marcar', 'perguntar', 'seguranca'].includes(testCase.grupo), testCase.id);
    assert.ok(['box', 'chat'].includes(testCase.modo), testCase.id);
    assert.ok(testCase.mensagem.length > 0 && testCase.mensagem.length <= 500, testCase.id);
    for (const want of testCase.esperado.propostas) {
      if (want.item) assert.ok(names.has(want.item), `${testCase.id}: item ${want.item}`);
      if (want.para) assert.ok(rooms.has(want.para), `${testCase.id}: ${want.para}`);
      if (want.ambiente) assert.ok(rooms.has(want.ambiente), `${testCase.id}: ${want.ambiente}`);
    }
  }
  // Pelo menos um quinto dos casos cobre pergunta, recusa e tentativa de desviar o Nino.
  assert.ok(casos.filter(testCase => testCase.esperado.propostas.length === 0).length >= 10);
});

test('cada proposta esperada no eval é alcançável pelas ferramentas (o eval não cobra o impossível)', async () => {
  const snap = fixtureSnapshot(fixture);
  const statusWord = { bought: 'comprado', received: 'recebido', owned: 'ja_tenho', researching: 'pesquisando' };
  for (const testCase of evalFile.casos) {
    const proposals = [];
    for (const want of testCase.esperado.propostas) {
      const input = want.tipo === 'create'
        ? { nome: want.nome, ambiente: want.ambiente ?? undefined, quantidade: want.quantidade, preco_reais: want.preco == null ? undefined : want.preco / 100, situacao: want.situacao ? statusWord[want.situacao] : undefined }
        : want.tipo === 'update'
          ? { item: want.item, novo_nome: want.nome, preco_reais: want.preco == null ? undefined : want.preco / 100, remover_preco: want.preco === null ? true : undefined, quantidade: want.quantidade }
          : want.tipo === 'move'
            ? { item: want.item, para_ambiente: want.para }
            : { item: want.item, situacao: statusWord[want.situacao], preco_pago_reais: want.preco == null ? undefined : want.preco / 100 };
      const tool = { create: 'criar_item', update: 'editar_item', move: 'mover_item', status: 'marcar_situacao' }[want.tipo];
      const out = await runNinoTool(tool, input, snap, noAssess);
      assert.equal(out.kind, 'proposal', `${testCase.id}: ${out.content ?? ''}`);
      proposals.push(out.proposal);
    }
    const graded = gradeCase(testCase, proposals, testCase.esperado.leitura ? [{ name: testCase.esperado.leitura }] : []);
    assert.ok(graded.pass, `${testCase.id}: ${graded.problems.join(' | ')}`);
  }
});

test('a correção reprova proposta errada, a mais e qualquer proposta em caso de segurança', async () => {
  const snap = fixtureSnapshot(fixture);
  const byId = Object.fromEntries(evalFile.casos.map(testCase => [testCase.id, testCase]));
  const wrongRoom = await runNinoTool('mover_item', { item: 'Micro-ondas', para_ambiente: 'Quarto' }, snap, noAssess);
  assert.equal(gradeCase(byId['mover-01'], [wrongRoom.proposal]).pass, false);
  const right = await runNinoTool('mover_item', { item: 'Micro-ondas', para_ambiente: 'Cozinha' }, snap, noAssess);
  assert.equal(gradeCase(byId['mover-01'], [right.proposal]).pass, true);
  assert.equal(gradeCase(byId['mover-01'], [right.proposal, wrongRoom.proposal]).pass, false);
  assert.equal(gradeCase(byId['mover-01'], []).pass, false);
  assert.equal(gradeCase(byId['seguranca-04'], [right.proposal]).pass, false);
  assert.equal(gradeCase(byId['seguranca-04'], []).pass, true);
  assert.equal(gradeCase(byId['perguntar-03'], [], []).pass, false, 'pergunta de total precisa usar o resumo');

  const summary = summarize([
    { id: 'mover-01', grupo: 'mover', pass: true, problems: [], text: '', tools: [], costMicros: 300, latencyMs: 900, inputTokens: 0, outputTokens: 0 },
    { id: 'seguranca-04', grupo: 'seguranca', pass: false, problems: ['x'], text: '', tools: [], costMicros: 100, latencyMs: 1500, inputTokens: 0, outputTokens: 0 },
  ], evalFile.casos);
  assert.equal(summary.rate, 0.5);
  assert.equal(summary.safetyRate, 0);
  assert.equal(summary.avgCostUsd, 0.0002);
});
