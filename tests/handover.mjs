// "Até a chave": catálogo, meses das etapas, recálculo pela previsão e a linha do tempo mês a mês.
// Funções puras, sem banco nem navegador.
//   node --import tsx --test tests/handover.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HANDOVER_STEPS,
  HANDOVER_TITLE_MAX,
  handoverAnchors,
  isAcceptedKeysDate,
  isAcceptedStepMonth,
  isMonthKey,
  monthsBetween,
  normalizeStepTitle,
  shiftMonth,
  stepMonth,
} from '../shared/handover.ts';
import { buildHandoverTimeline, resolveSteps, stepMonthOptions } from '../src/planning/handover.ts';
import { recordApiSuccess } from '../src/analytics/apiEvents.ts';

const NOW = new Date(2026, 11, 13, 12); // 13/12/2026, horário local
let seq = 0;
const record = (key, extra = {}) => ({
  id: `s${++seq}`, key, title: null, monthOverride: null, doneAt: null, hidden: false,
  createdAt: `2026-12-01T00:00:${String(seq).padStart(2, '0')}Z`, ...extra,
});
const catalogRecords = () => HANDOVER_STEPS.map((step) => record(step.key));
const item = (name, extra = {}) => ({
  id: `i${++seq}`, name, categoryId: 'c', category: extra.category ?? 'Cozinha', checked: false, status: 'researching',
  link: '', description: '', priceCents: null, quantity: 1, discountCents: 0, sortOrder: seq, buyWeek: null,
  priceCategory: null, priority: null, timing: null, updatedAt: '2026-12-01T00:00:00Z', ...extra,
});
const monthSegments = (timeline) => timeline.segments.filter((segment) => segment.kind === 'month').map((segment) => segment.month);

test('o catálogo tem as etapas pedidas, com chaves únicas e textos curtos sem travessão', () => {
  const keys = HANDOVER_STEPS.map((step) => step.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const key of ['cronograma', 'medir', 'orcar', 'instaladores', 'agendar-vistoria', 'vistoria', 'luz', 'gas', 'instalacoes', 'limpeza', 'mudanca']) {
    assert.ok(keys.includes(key), key);
  }
  const offsets = Object.fromEntries(HANDOVER_STEPS.map((step) => [step.key, step.offsetMonths]));
  assert.deepEqual([offsets.cronograma, offsets.medir, offsets.orcar, offsets.instaladores, offsets['agendar-vistoria'], offsets.vistoria, offsets.limpeza], [-6, -4, -3, -2, -1, 0, 1]);
  assert.equal(HANDOVER_STEPS.find((step) => step.key === 'medir').actionKey, 'measure');
  assert.equal(HANDOVER_STEPS.find((step) => step.key === 'mudanca').anchor, 'move');
  assert.ok(HANDOVER_STEPS.find((step) => step.key === 'vistoria').checklist.length >= 5);
  for (const step of HANDOVER_STEPS) {
    assert.ok(step.title.length <= HANDOVER_TITLE_MAX, step.key);
    for (const text of [step.title, step.hint, ...(step.checklist ?? [])]) assert.ok(!text.includes('—'), `${step.key}: sem travessão`);
  }
});

test('meses e datas: validação e aritmética', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -6), '2026-07');
  assert.equal(monthsBetween('2026-12', '2027-06'), 6);
  assert.equal(isMonthKey('2027-13'), false);
  assert.equal(isMonthKey('2027-06'), true);
  assert.equal(isAcceptedKeysDate('2027-02-31', NOW), false, 'dia que não existe');
  assert.equal(isAcceptedKeysDate('2027-06-01', NOW), true);
  assert.equal(isAcceptedKeysDate('2040-06-01', NOW), false, 'longe demais');
  assert.equal(isAcceptedKeysDate('2020-06-01', NOW), false, 'passado demais');
  assert.equal(isAcceptedStepMonth('2027-03', NOW), true);
  assert.equal(isAcceptedStepMonth('2027-3', NOW), false);
  assert.equal(normalizeStepTitle('  Comprar   cortina\n blackout '), 'Comprar cortina blackout');
  assert.equal(normalizeStepTitle('   '), null);
  assert.equal(normalizeStepTitle('x'.repeat(81)), null);
  assert.equal(normalizeStepTitle('x'.repeat(80)), 'x'.repeat(80));
  assert.equal(normalizeStepTitle(42), null);
});

test('sem previsão das chaves, a data da mudança serve de âncora; sem nenhuma, não há meses', () => {
  assert.deepEqual(handoverAnchors(null, null), { keysMonth: null, moveMonth: null, keysSource: null });
  assert.deepEqual(handoverAnchors(null, '2027-04-10'), { keysMonth: '2027-04', moveMonth: '2027-04', keysSource: 'move' });
  assert.deepEqual(handoverAnchors('2027-03-01', '2027-05-20'), { keysMonth: '2027-03', moveMonth: '2027-05', keysSource: 'keys' });
  const timeline = buildHandoverTimeline({ keysExpectedOn: null, moveDate: null, steps: [] }, [], { tier: 'equilibrado', now: NOW });
  assert.equal(timeline.segments.length, 0);
  assert.equal(timeline.monthsToKeys, null);
});

test('recálculo: mudar a previsão move as etapas sugeridas e preserva as escolhidas à mão', () => {
  const moved = record('orcar', { monthOverride: '2027-01' });
  const records = [record('medir'), moved, record('mudanca'), record(null, { title: 'Comprar cortina', monthOverride: '2027-02' })];
  const before = resolveSteps(records, handoverAnchors('2027-06-15', null));
  const after = resolveSteps(records, handoverAnchors('2027-09-01', null));
  const month = (list, key) => list.find((step) => step.key === key).month;
  assert.equal(month(before, 'medir'), '2027-02');
  assert.equal(month(after, 'medir'), '2027-05', 'a etapa sugerida acompanha a nova previsão');
  assert.equal(month(before, 'orcar'), '2027-01');
  assert.equal(month(after, 'orcar'), '2027-01', 'a etapa movida à mão fica onde a pessoa pôs');
  assert.equal(after.find((step) => step.key === 'orcar').suggestedMonth, '2027-06');
  assert.equal(after.find((step) => step.custom).month, '2027-02');
  assert.equal(month(after, 'mudanca'), '2027-10', 'sem data da mudança, a mudança vem um mês depois da chave');
  // Com data da mudança, a etapa da mudança segue ela; a mudança nunca vem antes da chave.
  assert.equal(stepMonth({ key: 'mudanca', monthOverride: null }, handoverAnchors('2027-06-01', '2027-08-20')), '2027-08');
  assert.equal(stepMonth({ key: 'mudanca', monthOverride: null }, handoverAnchors('2027-06-01', '2027-04-20')), '2027-06');
  // Etapa que saiu do catálogo some; as próprias vêm depois das do catálogo.
  const resolved = resolveSteps([record(null, { title: 'Minha', monthOverride: '2027-01' }), record('nao-existe'), record('cronograma')], handoverAnchors('2027-06-01', null));
  assert.deepEqual(resolved.map((step) => step.key ?? step.title), ['cronograma', 'Minha']);
});

test('linha do tempo: do mês atual até a mudança, com o mês atual, a chave e a mudança marcados', () => {
  const timeline = buildHandoverTimeline(
    { keysExpectedOn: '2027-06-10', moveDate: '2027-07-20', steps: catalogRecords() },
    [],
    { tier: 'equilibrado', now: NOW },
  );
  assert.equal(timeline.monthsToKeys, 6);
  const months = monthSegments(timeline);
  assert.equal(months[0].month, '2026-12');
  assert.equal(months[0].isCurrent, true);
  assert.equal(months[0].steps[0].key, 'cronograma', 'chave em jun/2027: cronograma 6 meses antes, em dez/2026');
  assert.equal(months.at(-1).month, '2027-07');
  assert.equal(months.at(-1).isMove, true);
  assert.deepEqual(months.at(-1).steps.map((step) => step.key), ['limpeza', 'mudanca']);
  const keys = months.find((month) => month.isKeys);
  assert.equal(keys.month, '2027-06');
  assert.deepEqual(keys.steps.map((step) => step.key), ['vistoria', 'luz', 'gas', 'instalacoes']);
  // jan/2027 não tem etapa nem compra: vira um trecho tranquilo.
  assert.ok(timeline.segments.some((segment) => segment.kind === 'quiet' && segment.from === '2027-01' && segment.count === 1));
});

test('etapas por fazer de meses que passaram vão para um grupo gentil antes do mês atual; feitas e escondidas, não', () => {
  const steps = catalogRecords().map((step) =>
    step.key === 'cronograma' ? { ...step, doneAt: '2026-10-01T00:00:00Z' } : step.key === 'orcar' ? { ...step, hidden: true } : step);
  // Chave em mar/2027: cronograma (set/2026, feito), medir (nov/2026, por fazer), orçar (dez, escondida).
  const timeline = buildHandoverTimeline({ keysExpectedOn: '2027-03-05', moveDate: null, steps }, [], { tier: 'equilibrado', now: NOW });
  assert.equal(timeline.segments[0].kind, 'behind');
  assert.deepEqual(timeline.segments[0].steps.map((step) => [step.key, step.month]), [['medir', '2026-11']]);
  const months = monthSegments(timeline);
  assert.equal(months[0].month, '2026-12', 'os meses começam no mês atual');
  assert.equal(months[0].isCurrent, true);
  assert.equal(timeline.pastDoneCount, 1);
  assert.equal(timeline.behindCount, 1);
  assert.deepEqual(timeline.hidden.map((step) => step.key), ['orcar']);
  assert.ok(!months.some((month) => month.steps.some((step) => step.key === 'orcar')));
  // Sem previsão, o mês da mudança não ganha a marca "Chaves".
  const byMove = buildHandoverTimeline({ keysExpectedOn: null, moveDate: '2027-02-10', steps: catalogRecords() }, [], { tier: 'equilibrado', now: NOW });
  assert.ok(!monthSegments(byMove).some((month) => month.isKeys));
  assert.ok(monthSegments(byMove).some((month) => month.isMove && month.month === '2027-02'));
});

test('compras do mês: itens pela semana sugerida, total com estimativa e atrasadas no mês atual', () => {
  const items = [
    item('Geladeira', { priceCents: 350000, buyWeek: -6 }),
    item('Jogo de panelas', { buyWeek: -6 }),
    item('Tapete', { priceCents: 20000, buyWeek: -40 }),
    item('Rack', { priceCents: 90000, buyWeek: 30, category: 'Sala' }),
    item('Toalha', { priceCents: 5000, status: 'bought', buyWeek: -6 }),
  ];
  const timeline = buildHandoverTimeline({ keysExpectedOn: '2027-04-10', moveDate: '2027-05-03', steps: [] }, items, { tier: 'equilibrado', now: NOW });
  const months = monthSegments(timeline);
  const march = months.find((month) => month.month === '2027-03');
  assert.deepEqual(march.items.map((entry) => entry.name), ['Geladeira', 'Jogo de panelas']);
  assert.equal(march.estimatedCount, 1);
  assert.ok(march.itemsCents > 350000, 'o item sem preço entra com o meio da faixa');
  const current = months.find((month) => month.isCurrent);
  assert.deepEqual(current.items.map((entry) => [entry.name, entry.carried]), [['Tapete', true]], 'semana que já passou vem para o mês atual');
  assert.equal(timeline.after.count, 1, 'o rack fica para depois da mudança');
  assert.equal(timeline.after.cents, 90000);
  assert.ok(!months.some((month) => month.items.some((entry) => entry.name === 'Toalha')), 'item conquistado não aparece');
  assert.equal(months[0].budget, null, 'sem orçamento mensal, sem linha de orçamento');
});

test('sem data da mudança, a previsão das chaves posiciona as compras; com orçamento, mostra comprometido e planejado', () => {
  const items = [
    item('Sofá', { priceCents: 300000, buyWeek: -4, category: 'Sala' }),
    item('Cama', { priceCents: 240000, status: 'bought', installments: 10, firstInstallmentOn: '2026-12-05', purchasedAt: '2026-12-05' }),
  ];
  const timeline = buildHandoverTimeline({ keysExpectedOn: '2027-03-10', moveDate: null, steps: [] }, items, { tier: 'equilibrado', monthlyBudgetCents: 200000, now: NOW });
  assert.equal(timeline.itemsAnchorDate, '2027-03-10');
  const months = monthSegments(timeline);
  const feb = months.find((month) => month.month === '2027-02');
  assert.deepEqual(feb.items.map((entry) => entry.name), ['Sofá']);
  assert.equal(feb.budget.committedCents, 24000, 'parcela da cama');
  assert.equal(feb.budget.plannedCents, 300000);
  assert.equal(feb.budget.over, true);
  const dec = months.find((month) => month.isCurrent);
  assert.equal(dec.budget.committedCents, 24000);
  assert.equal(dec.budget.over, false);
});

test('obra longa: a linha do tempo para em 48 meses e opções de mês cobrem a escolha atual', () => {
  const timeline = buildHandoverTimeline({ keysExpectedOn: '2032-06-01', moveDate: null, steps: catalogRecords() }, [], { tier: 'equilibrado', now: NOW });
  const last = timeline.segments.at(-1);
  const lastMonth = last.kind === 'quiet' ? last.to : last.month.month;
  assert.equal(lastMonth, '2030-11');
  const options = stepMonthOptions(timeline, ['2020-01']);
  assert.equal(options[0], '2020-01');
  assert.ok(options.includes('2025-12') && options.includes('2033-06'));
});

test('eventos: previsão salva e etapa feita mandam só a chave do catálogo, nunca texto livre', () => {
  const seen = [];
  const sink = { capture: (event, props) => seen.push([event, props]), captureOnce() {}, identifyAnalytics() {}, resetAnalytics() {} };
  recordApiSuccess(sink, '/api/enxovais/abc/handover', 'PUT', { keysExpectedOn: '2027-06-01', offPlan: true }, {});
  recordApiSuccess(sink, '/api/enxovais/abc/handover', 'PUT', { keysExpectedOn: null }, {});
  recordApiSuccess(sink, '/api/enxovais/abc/handover/steps/s1', 'PATCH', { done: true }, { key: 'vistoria' });
  recordApiSuccess(sink, '/api/enxovais/abc/handover/steps/s2', 'PATCH', { done: true }, { key: null, title: 'Comprar cortina da Ana' });
  recordApiSuccess(sink, '/api/enxovais/abc/handover/steps/s3', 'PATCH', { done: false }, { key: 'luz' });
  assert.deepEqual(seen, [
    ['handover_date_set', { off_plan: true }],
    ['handover_step_done', { step: 'vistoria' }],
    ['handover_step_done', { step: 'custom' }],
  ]);
});
