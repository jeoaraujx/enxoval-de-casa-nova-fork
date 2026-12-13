// "Cole a lista que você já tem": leitura do texto colado, cômodo de cada item e limites do plano.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  defaultPasteRoom,
  fitPasteToPlan,
  isRoomHeading,
  matchHeadingToCategory,
  parsePastedList,
  PASTE_LIMITS,
  resolvePasteRooms,
} from '../src/utils/pasteList.ts';
import { MAX_ITEM_NAME_LENGTH } from '../src/data.ts';

const summary = (text) => parsePastedList(text).items.map(item => [item.room, item.name, item.quantity, item.priceCents, item.status]);
const one = (text) => {
  const { items } = parsePastedList(text);
  assert.equal(items.length, 1, `esperava 1 item em ${JSON.stringify(text)}: ${JSON.stringify(items)}`);
  return items[0];
};

test('lista do ChatGPT em Markdown: títulos, negrito, faixa de preço, explicação e conversa ignorada', () => {
  const text = `Claro! Aqui está uma lista de enxoval para sua casa nova, organizada por cômodo:

## Cozinha 🍳
- **Jogo de panelas** antiaderente (R$ 300 a R$ 450)
- Liquidificador – para sucos e vitaminas
- 2 jogos de pratos
- Geladeira frost free 2 portas: R$ 3.500

### Quarto
1. Jogo de cama casal x2
2. Travesseiros (2)
3. Edredom

**Banheiro:**
* Toalhas de banho 4 un
* Tapete antiderrapante

Espero que ajude! Se quiser, posso montar um orçamento.`;
  const result = parsePastedList(text);
  assert.deepEqual(result.rooms, ['Cozinha', 'Quarto', 'Banheiro']);
  assert.deepEqual(summary(text), [
    ['Cozinha', 'Jogo de panelas antiaderente', 1, 45000, 'researching'],
    ['Cozinha', 'Liquidificador', 1, null, 'researching'],
    ['Cozinha', 'Jogo de pratos', 2, null, 'researching'],
    ['Cozinha', 'Geladeira frost free 2 portas', 1, 350000, 'researching'],
    ['Quarto', 'Jogo de cama casal', 2, null, 'researching'],
    ['Quarto', 'Travesseiros', 2, null, 'researching'],
    ['Quarto', 'Edredom', 1, null, 'researching'],
    ['Banheiro', 'Toalhas de banho', 4, null, 'researching'],
    ['Banheiro', 'Tapete antiderrapante', 1, null, 'researching'],
  ]);
  assert.equal(result.items[1].note, 'para sucos e vitaminas');
  assert.deepEqual(result.skipped.map(skip => skip.reason), ['text', 'text']);
});

test('lista do WhatsApp: MAIÚSCULAS, ✅, [x], riscado, "comprado" e repetidos', () => {
  const text = `*Lista da casa nova* 🏠
COZINHA
✅ Geladeira 2.800
~fogão~
[x] micro-ondas
[ ] airfryer por 400
- panela de pressão

QUARTO
cama box casal R$1.299,90
cabides x20
guarda-roupa - comprado

Banheiro -
lixeira
lixeira
toalha (4)`;
  const result = parsePastedList(text);
  assert.deepEqual(result.rooms, ['Cozinha', 'Quarto', 'Banheiro']);
  assert.deepEqual(summary(text), [
    ['Cozinha', 'Geladeira', 1, 280000, 'bought'],
    ['Cozinha', 'Fogão', 1, null, 'bought'],
    ['Cozinha', 'Micro-ondas', 1, null, 'bought'],
    ['Cozinha', 'Airfryer', 1, 40000, 'researching'],
    ['Cozinha', 'Panela de pressão', 1, null, 'researching'],
    ['Quarto', 'Cama box casal', 1, 129990, 'researching'],
    ['Quarto', 'Cabides', 20, null, 'researching'],
    ['Quarto', 'Guarda-roupa', 1, null, 'bought'],
    ['Banheiro', 'Lixeira', 1, null, 'researching'],
    ['Banheiro', 'Toalha', 4, null, 'researching'],
  ]);
  assert.ok(result.skipped.some(skip => skip.reason === 'duplicate' && skip.line === 16));
});

test('bloco de notas: "Cômodo: a, b, c", título sozinho e itens soltos sem cômodo', () => {
  const text = `Cozinha: panela, pratos, copos, talheres
Sala: sofá, tapete
Lavanderia:
varal
ferro de passar`;
  assert.deepEqual(summary(text).map(([room, name]) => `${room}/${name}`), [
    'Cozinha/Panela', 'Cozinha/Pratos', 'Cozinha/Copos', 'Cozinha/Talheres', 'Sala/Sofá', 'Sala/Tapete', 'Lavanderia/Varal', 'Lavanderia/Ferro de passar',
  ]);
  assert.deepEqual(summary('panela\ncopos\nvassoura').map(([room, name]) => [room, name]), [[null, 'Panela'], [null, 'Copos'], [null, 'Vassoura']]);
});

test('títulos de cômodo em vários formatos', () => {
  for (const [text, room] of [
    ['Cozinha:\n- panela', 'Cozinha'], ['## Quarto\n- cama', 'Quarto'], ['QUARTO\ncama', 'Quarto'], ['Banheiro -\ntoalha', 'Banheiro'],
    ['Banheiro –\ntoalha', 'Banheiro'], ['# Área de serviço 🧺\n- varal', 'Área de serviço'], ['Cozinha\n- panela', 'Cozinha'],
    ['**Sala de estar**\n- sofá', 'Sala de estar'], ['🛏️ Quarto do casal:\n- cama', 'Quarto do casal'], ['Para a cozinha:\n- panela', 'Cozinha'],
    ['Itens do banheiro:\n- toalha', 'Banheiro'], ['QUARTO DO BEBÊ\nberço', 'Quarto do bebê'], ['CAMA, MESA E BANHO\nlençol', 'Cama, mesa e banho'],
    ['*Cozinha*\npanela', 'Cozinha'], ['Escritório:\n- cadeira', 'Escritório'],
  ]) assert.equal(one(text).room, room, text);
});

test('títulos que só agrupam não trocam o cômodo; o cômodo de antes continua valendo', () => {
  const text = `## Cozinha
### Essenciais
- panela
### Opcionais
- airfryer
Lista de compras:
- detergente`;
  assert.deepEqual(summary(text).map(([room, name]) => `${room}/${name}`), ['Cozinha/Panela', 'Cozinha/Airfryer', 'Cozinha/Detergente']);
  assert.deepEqual(parsePastedList(text).rooms, ['Cozinha']);
});

test('marcadores ignorados: -, *, •, números, letras, caixas e emojis', () => {
  for (const line of ['- Panela', '* Panela', '• Panela', '1. Panela', '1) Panela', '12. Panela', 'a) Panela', '[ ] Panela', '☐ Panela',
    '🍳 Panela', '1️⃣ Panela', '➜ Panela', '-- Panela', '    - Panela', '> Panela', '▪️ Panela', '01 - Panela', '"Panela"'])
    assert.equal(one(line).name, 'Panela', line);
});

test('quantidade em muitos formatos', () => {
  for (const [line, name, quantity] of [
    ['2x Toalha de banho', 'Toalha de banho', 2], ['2 x Toalha de banho', 'Toalha de banho', 2], ['Toalha de banho x2', 'Toalha de banho', 2],
    ['Toalha de banho 2x', 'Toalha de banho', 2], ['x2 toalha de banho', 'Toalha de banho', 2], ['2 un toalha de banho', 'Toalha de banho', 2],
    ['Toalha de banho 2 un', 'Toalha de banho', 2], ['Toalha de banho - 4 unidades', 'Toalha de banho', 4], ['Toalha de banho (2)', 'Toalha de banho', 2],
    ['Toalha de banho (x2)', 'Toalha de banho', 2], ['Toalha de banho (3 un)', 'Toalha de banho', 3], ['2 jogos de toalha', 'Jogo de toalha', 2],
    ['3 pares de chinelo', 'Par de chinelo', 3], ['dois jogos de lençol', 'Jogo de lençol', 2], ['meia dúzia de copos', 'Copos', 6],
    ['6 copos', 'Copos', 6], ['Pano de chão - 6', 'Pano de chão', 6], ['10 cabides', 'Cabides', 10], ['Toalha ×3', 'Toalha', 3],
  ]) {
    const item = one(line);
    assert.equal(item.name, name, line);
    assert.equal(item.quantity, quantity, line);
  }
});

test('números que fazem parte do nome continuam no nome', () => {
  for (const [line, name] of [
    ['Fogão 4 bocas', 'Fogão 4 bocas'], ['Air fryer 4 litros', 'Air fryer 4 litros'], ['Smart TV 50', 'Smart TV 50'],
    ['Ventilador 220v', 'Ventilador 220v'], ['Echo dot 5', 'Echo dot 5'], ['Sofá 3 lugares', 'Sofá 3 lugares'],
    ['5 litros de água sanitária', '5 litros de água sanitária'], ['Jogo de cama 4 peças', 'Jogo de cama 4 peças'],
  ]) {
    const item = one(line);
    assert.equal(item.name, name, line);
    assert.equal(item.quantity, 1, line);
    assert.equal(item.priceCents, null, line);
  }
});

test('preço em muitos formatos', () => {
  for (const [line, name, cents] of [
    ['Geladeira R$ 1.299,90', 'Geladeira', 129990], ['Geladeira R$1299', 'Geladeira', 129900], ['Geladeira 1299', 'Geladeira', 129900],
    ['Geladeira por 300', 'Geladeira', 30000], ['Geladeira - R$ 300', 'Geladeira', 30000], ['Geladeira (R$ 89,90)', 'Geladeira', 8990],
    ['Geladeira 1.299,90', 'Geladeira', 129990], ['Geladeira 89,90', 'Geladeira', 8990], ['Geladeira 300 reais', 'Geladeira', 30000],
    ['Geladeira por 3 mil', 'Geladeira', 300000], ['Geladeira R$ 2 mil', 'Geladeira', 200000], ['Geladeira 2,5 mil', 'Geladeira', 250000],
    ['Geladeira: R$ 3.500', 'Geladeira', 350000], ['Geladeira ~R$ 200', 'Geladeira', 20000], ['Geladeira uns 300 reais', 'Geladeira', 30000],
    ['Geladeira R$ 2.000 a R$ 3.000', 'Geladeira', 300000], ['Geladeira R$ 100-200', 'Geladeira', 20000], ['Panela - 89', 'Panela', 8900],
    ['Geladeira custou 2800', 'Geladeira', 280000],
  ]) {
    const item = one(line);
    assert.equal(item.name, name, line);
    assert.equal(item.priceCents, cents, line);
  }
  const both = one('2x Toalha de banho R$ 49,90');
  assert.deepEqual([both.name, both.quantity, both.priceCents], ['Toalha de banho', 2, 4990]);
});

test('situação: [x], ✅, ✔️, riscado, comprado, já tenho e ganhei', () => {
  for (const [line, status] of [
    ['[x] Panela', 'bought'], ['- [X] Panela', 'bought'], ['✅ Panela', 'bought'], ['Panela ✔️', 'bought'], ['☑️ Panela', 'bought'],
    ['~Panela~', 'bought'], ['~~Panela~~', 'bought'], ['Panela - comprado', 'bought'], ['Panela (comprada)', 'bought'],
    ['Panela comprei', 'bought'], ['Panela - já comprado', 'bought'], ['Panela - já tenho', 'owned'], ['Panela (ganhei)', 'received'],
    ['[ ] Panela', 'researching'], ['Panela', 'researching'],
  ]) {
    const item = one(line);
    assert.equal(item.name, 'Panela', line);
    assert.equal(item.status, status, line);
  }
});

test('linhas descartadas: vazias, longas, sem letras, frases e totais', () => {
  const long = `Jogo de panelas ${'muito '.repeat(25)}bonito`;
  const result = parsePastedList(`\n\n   \n${long}\n12345\n----\n???\nTotal: R$ 5.000\nVocê vai precisar de muitas coisas para a casa nova, então comece pelo básico.\nQuer que eu monte a lista?\nPanela`);
  assert.deepEqual(result.items.map(item => item.name), ['Panela']);
  assert.ok(long.length > PASTE_LIMITS.maxLineLength);
  assert.deepEqual(result.skipped.map(skip => skip.reason).sort(), ['long', 'no-letters', 'no-letters', 'no-letters', 'text', 'text', 'text'].sort());
});

test('repetidos: mesmo nome no mesmo cômodo some; em cômodos diferentes fica', () => {
  const result = parsePastedList('Cozinha:\n- Lixeira\n- lixeira\n- LIXEIRA\nBanheiro:\n- Lixeira');
  assert.deepEqual(result.items.map(item => `${item.room}/${item.name}`), ['Cozinha/Lixeira', 'Banheiro/Lixeira']);
  assert.equal(result.skipped.filter(skip => skip.reason === 'duplicate').length, 2);
  assert.equal(parsePastedList('Panela\npanela\nPanela!').items.length, 1);
});

test('nome maior que o do app é cortado numa palavra e o texto inteiro vai para a observação', () => {
  const item = one('Jogo de lençol casal king 4 peças algodão egípcio 400 fios');
  assert.ok(item.name.length <= MAX_ITEM_NAME_LENGTH, item.name);
  assert.equal(item.name, 'Jogo de lençol casal king 4 peças');
  assert.match(item.note, /algodão egípcio 400 fios/);
});

test('tabela em Markdown do ChatGPT usa as colunas pelo título', () => {
  const text = `| Item | Quantidade | Preço estimado | Cômodo |
|---|---|---|---|
| Sofá retrátil | 1 | R$ 2.000 | Sala de estar |
| Cortinas | 3 | R$ 150 | Quarto |
| **Panela de pressão** | 1 | 180 | Cozinha |`;
  assert.deepEqual(summary(text), [
    ['Sala de estar', 'Sofá retrátil', 1, 200000, 'researching'],
    ['Quarto', 'Cortinas', 3, 15000, 'researching'],
    ['Cozinha', 'Panela de pressão', 1, 18000, 'researching'],
  ]);
  assert.deepEqual(summary('| Produto | Obs |\n|--|--|\n| Toalha | macia |').map(row => row[1]), ['Toalha']);
});

test('uma linha só com vírgulas vira vários itens', () => {
  assert.deepEqual(summary('arroz, feijão, panela, prato e copo').map(row => row[1]), ['Arroz', 'Feijão', 'Panela', 'Prato', 'Copo']);
});

test('MAIÚSCULAS seguidas sem nada embaixo são itens, não cômodos', () => {
  const result = parsePastedList('GELADEIRA\nFOGÃO\nMICRO ONDAS\nMESA POSTA BONITA');
  assert.deepEqual(result.items.map(item => [item.room, item.name]), [[null, 'Geladeira'], [null, 'Fogão'], [null, 'Micro ondas'], [null, 'Mesa posta bonita']]);
  assert.deepEqual(result.rooms, []);
});

test('limites: no máximo 200 itens e texto cortado no tamanho máximo', () => {
  const many = Array.from({ length: 230 }, (_, i) => `Item número ${i + 1}a`).join('\n');
  const result = parsePastedList(many);
  assert.equal(result.items.length, PASTE_LIMITS.maxItems);
  assert.equal(result.skipped.filter(skip => skip.reason === 'limit').length, 30);
  assert.equal(parsePastedList('a'.repeat(PASTE_LIMITS.maxChars + 10)).truncated, true);
});

test('texto malicioso ou estranho não quebra a leitura e não vira HTML', () => {
  const result = parsePastedList('<script>alert(1)</script>\n- <b>Panela</b>\n\u0000\u0007 Copo\n| | |\n|---|\n:::');
  for (const item of result.items) assert.equal(typeof item.name, 'string');
  assert.ok(result.items.every(item => item.name.length <= MAX_ITEM_NAME_LENGTH));
});

test('reconhece nomes de cômodo sem confundir itens com cômodos', () => {
  for (const room of ['Cozinha', 'Quarto do casal', 'Área de serviço', 'Lavanderia', 'Home office', 'Banheiro social', 'Cama, mesa e banho', 'Para a sala'])
    assert.equal(isRoomHeading(room), true, room);
  for (const item of ['Saladeira', 'Panela', 'Cortina', 'Mesa de jantar redonda grande com seis cadeiras', 'Toalha'])
    assert.equal(isRoomHeading(item), false, item);
});

test('título da lista encontra o ambiente que já existe; cômodo diferente vira ambiente novo', () => {
  const existing = ['Cozinha', 'Eletro Cozinha', 'Quarto', 'Lavanderia', 'Sala'];
  assert.equal(matchHeadingToCategory('cozinha', existing), 'Cozinha');
  assert.equal(matchHeadingToCategory('Área de Serviço', existing), 'Lavanderia');
  assert.equal(matchHeadingToCategory('Sala de Estar', existing), 'Sala');
  assert.equal(matchHeadingToCategory('Quarto do bebê', existing), null);
  assert.equal(matchHeadingToCategory('Garagem', existing), null);
});

test('cômodo de cada item: título manda, depois o catálogo, depois a escolha da pessoa', () => {
  const { items } = parsePastedList('Geladeira\nToalha\nCoisa estranha\n## Quarto\n- abajur\n## Garagem\n- furadeira');
  const matches = [
    { match: 'exact', id: 'a', name: 'Geladeira', room: 'eletro' },
    { match: 'exact', id: 'b', name: 'Toalha de banho', room: 'banheiro' },
    null,
    { match: 'exact', id: 'c', name: 'Abajur', room: 'quarto' },
    null,
  ];
  const entries = resolvePasteRooms(items, ['Cozinha', 'Eletro Cozinha', 'Quarto'], matches, 'Cozinha');
  assert.deepEqual(entries.map(entry => [entry.item.name, entry.categoryName, entry.source]), [
    ['Geladeira', 'Eletro Cozinha', 'catalog'],
    ['Toalha', 'Banheiro', 'catalog'],
    ['Coisa estranha', 'Cozinha', 'choice'],
    ['Abajur', 'Quarto', 'heading'],
    ['Furadeira', 'Garagem', 'heading'],
  ]);
  assert.equal(new Set(entries.map(entry => entry.key)).size, entries.length);
});

test('ambiente sugerido para o que ninguém soube dizer', () => {
  assert.equal(defaultPasteRoom('Quarto', ['Cozinha'], []), 'Quarto');
  assert.equal(defaultPasteRoom(null, ['Cozinha', 'Quarto'], []), 'Cozinha');
  assert.equal(defaultPasteRoom(null, [], ['Banheiro', 'Cozinha', 'Cozinha']), 'Cozinha');
  assert.equal(defaultPasteRoom(null, [], []), 'Casa');
});

test('plano gratuito: ambientes novos contam no limite e cada ambiente aceita até 10 itens', () => {
  const limits = { environments: 2, itemsPerEnvironment: 10 };
  const entries = [
    ...Array.from({ length: 4 }, () => ({ categoryName: 'Cozinha', included: true })),
    { categoryName: 'Quarto', included: true },
    { categoryName: 'Banheiro', included: true },
    { categoryName: 'banheiro', included: true },
    { categoryName: 'Sala', included: false },
  ];
  const fit = fitPasteToPlan(entries, [{ name: 'Cozinha', itemCount: 8 }], limits);
  assert.deepEqual(fit.blocked, [null, null, 'items', 'items', null, 'environments', 'environments', null]);
  assert.deepEqual(fit.newRooms, ['Quarto']);
  assert.deepEqual(fit.blockedRooms, ['Banheiro']);
  assert.equal(fit.fitting, 3);
  const paid = fitPasteToPlan(entries, [{ name: 'Cozinha', itemCount: 8 }], { environments: null, itemsPerEnvironment: null });
  assert.equal(paid.fitting, 7);
  assert.deepEqual(paid.newRooms, ['Quarto', 'Banheiro']);
});

test('cadeado: linha em cômodo trancado não é enviada; cômodo novo só com vaga livre, o resto vai para o sugerido', () => {
  const existing = [
    { name: 'Cozinha', itemCount: 9 },
    { name: 'Sala', itemCount: 2 },
    { name: 'Quarto', itemCount: 4, locked: true },
    { name: 'Banheiro', itemCount: 0, locked: true },
  ];
  const limits = { environments: 2, itemsPerEnvironment: 10, freeSlots: 1 };
  const entries = [
    { categoryName: 'quarto', included: true },
    { categoryName: 'Quarto', included: true },
    { categoryName: 'Varanda', included: true },
    { categoryName: 'Escritório', included: true },
    { categoryName: 'Escritorio', included: true },
    { categoryName: 'Cozinha', included: true },
    { categoryName: 'Cozinha', included: true },
    { categoryName: 'Banheiro', included: false },
  ];
  const fit = fitPasteToPlan(entries, existing, limits, { fallback: 'Sala' });
  assert.deepEqual(fit.blocked, ['locked', 'locked', null, null, null, null, 'items', null]);
  assert.deepEqual(fit.lockedRooms, ['Quarto']);
  assert.deepEqual(fit.newRooms, ['Varanda']);
  assert.deepEqual(fit.blockedRooms, ['Escritório']);
  assert.deepEqual(fit.redirected, [{ from: 'Escritório', to: 'Sala', count: 2 }]);
  assert.deepEqual(fit.targets, ['quarto', 'Quarto', 'Varanda', 'Sala', 'Sala', 'Cozinha', 'Cozinha', 'Banheiro']);
  assert.equal(fit.fitting, 4);
  // Para onde levar as linhas trancadas: só cômodos abertos com espaço (a Cozinha encheu).
  assert.deepEqual(fit.openRooms, [{ name: 'Sala', room: 6 }, { name: 'Varanda', room: 9 }]);
  // O sugerido também tem limite de itens: o que passa dele fica marcado como cheio.
  const full = fitPasteToPlan(
    Array.from({ length: 3 }, () => ({ categoryName: 'Lavanderia', included: true })),
    [{ name: 'Cozinha', itemCount: 9 }],
    { environments: 2, itemsPerEnvironment: 10, freeSlots: 0 },
    { fallback: 'Cozinha' },
  );
  assert.deepEqual(full.blocked, [null, 'items', 'items']);
  assert.deepEqual(full.redirected, [{ from: 'Lavanderia', to: 'Cozinha', count: 3 }]);
});

test('cadeado: sem cômodo sugerido aberto, o cômodo novo sem vaga fica de fora; trancado nunca vira sugerido', () => {
  const existing = [{ name: 'Quarto', itemCount: 0, locked: true }];
  const noFallback = fitPasteToPlan([{ categoryName: 'Sala', included: true }], existing, { environments: 2, itemsPerEnvironment: 10, freeSlots: 0 });
  assert.deepEqual(noFallback.blocked, ['environments']);
  assert.deepEqual(noFallback.redirected, []);
  const lockedFallback = fitPasteToPlan([{ categoryName: 'Sala', included: true }], existing, { environments: 2, itemsPerEnvironment: 10, freeSlots: 0 }, { fallback: 'Quarto' });
  assert.deepEqual(lockedFallback.blocked, ['environments']);
  // Sugerido novo (enxoval sem cômodo aberto) ocupa a vaga que sobrar.
  const newFallback = fitPasteToPlan(
    [{ categoryName: 'Sala', included: true }, { categoryName: 'Varanda', included: true }],
    existing,
    { environments: 2, itemsPerEnvironment: 10, freeSlots: 1 },
    { fallback: 'Sala' },
  );
  assert.deepEqual(newFallback.blocked, [null, null]);
  assert.deepEqual(newFallback.newRooms, ['Sala']);
  assert.deepEqual(newFallback.targets, ['Sala', 'Sala']);
  // Plano pago: nada trancado, vagas sem limite.
  const paid = fitPasteToPlan([{ categoryName: 'Sala', included: true }, { categoryName: 'Varanda', included: true }], [], { environments: null, itemsPerEnvironment: null, freeSlots: null });
  assert.deepEqual(paid.blocked, [null, null]);
  assert.deepEqual(paid.openRooms, [{ name: 'Sala', room: null }, { name: 'Varanda', room: null }]);
  // O sugerido nunca é um cômodo trancado, mesmo sendo o mais pedido pela lista.
  assert.equal(defaultPasteRoom(null, [], ['Quarto', 'Quarto', 'Sala'], ['quarto']), 'Sala');
  assert.equal(defaultPasteRoom(null, ['Cozinha'], ['Quarto'], ['Quarto']), 'Cozinha');
});
