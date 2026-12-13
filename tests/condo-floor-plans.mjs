// Regras puras das medidas da planta (shared/condoFloorPlans.ts). Rodar: node --import tsx --test tests/condo-floor-plans.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOOR_PLAN_LIMITS,
  floorPlanNameError,
  foldName,
  mergeFloorPlanSpaces,
  suggestFloorPlanTarget,
  validateFloorPlanRooms,
} from '../shared/condoFloorPlans.ts';

test('nome da planta: curto, sem e-mail e sem caracteres de controle', () => {
  assert.equal(floorPlanNameError('Final 03, 2 quartos'), null);
  assert.match(floorPlanNameError(''), /nome curto/);
  assert.match(floorPlanNameError('x'.repeat(FLOOR_PLAN_LIMITS.name + 1)), /até 80/);
  assert.match(floorPlanNameError('ana@exemplo.com'), /sem e-mail/);
  assert.match(floorPlanNameError('Final‮03'), /caracteres/);
});

test('cômodos da planta: espaços no formato portátil, conferidos e arredondados', () => {
  const result = validateFloorPlanRooms([
    { name: '  Cozinha ', spaces: [
      { kind: 'comodo', name: '', widthCm: 280.04, depthCm: 320, heightCm: 260 },
      { kind: 'porta', name: 'Porta', widthCm: 80, heightCm: 210, depthCm: 15 },
    ] },
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.spaceCount, 2);
  assert.deepEqual(result.rooms[0], {
    name: 'Cozinha',
    spaces: [
      { kind: 'comodo', name: 'Cômodo', widthCm: 280, heightCm: 260, depthCm: 320 },
      // Porta não guarda profundidade.
      { kind: 'porta', name: 'Porta', widthCm: 80, heightCm: 210, depthCm: null },
    ],
  });
  for (const rooms of [
    null,
    [],
    [{ name: 'Sala', spaces: [{ kind: 'nicho', widthCm: '80' }] }],
    [{ name: 'Sala', spaces: [{ kind: 'nicho', widthCm: 0.5 }] }],
    [{ name: 'Sala', spaces: [{ kind: 'porta', heightCm: 210 }] }],
    [{ name: 'Sala<script>', spaces: [{ kind: 'nicho', name: 'a'.repeat(41), widthCm: 80 }] }],
    [{ name: 'contato@x.com', spaces: [{ kind: 'nicho', widthCm: 80 }] }],
  ]) assert.equal(validateFloorPlanRooms(rooms).ok, false, JSON.stringify(rooms));
});

test('sugestão de destino: mesmo nome sem acento e sem caixa; nunca cômodo trancado', () => {
  const categories = [
    { id: 'c1', name: 'COZINHA' },
    { id: 'c2', name: 'Quarto casal' },
    { id: 'c3', name: 'Área de serviço', locked: true },
    { id: 'c4', name: 'Banheiro social' },
  ];
  assert.equal(suggestFloorPlanTarget('cozinha', categories), 'c1');
  assert.equal(suggestFloorPlanTarget('Quarto', categories), 'c2');
  assert.equal(suggestFloorPlanTarget('Quarto casal', categories), 'c2');
  assert.equal(suggestFloorPlanTarget('Area de Servico', categories), null);
  assert.equal(suggestFloorPlanTarget('Banheiro', categories), 'c4');
  assert.equal(suggestFloorPlanTarget('Varanda', categories), null);
  assert.equal(foldName('  Área   de  SERVIÇO '), 'area de servico');
});

test('copiar soma sem apagar: pula nome repetido, cômodo inteiro repetido e o que passa do máximo', () => {
  const existing = [{ kind: 'comodo', name: 'Cozinha' }, { kind: 'nicho', name: 'Nicho da Geladeira' }];
  const incoming = [
    { kind: 'comodo', name: 'Cômodo', widthCm: 300, heightCm: 260, depthCm: 300 },
    { kind: 'nicho', name: 'nicho da geladeira', widthCm: 72, heightCm: 190, depthCm: 70 },
    { kind: 'nicho', name: 'Vão do micro-ondas', widthCm: 60, heightCm: 40, depthCm: 45 },
    { kind: 'porta', name: 'Porta', widthCm: 80, heightCm: 210, depthCm: null },
  ];
  const merge = mergeFloorPlanSpaces(existing, incoming, 3);
  assert.deepEqual(merge.toAdd.map((space) => space.name), ['Vão do micro-ondas']);
  assert.equal(merge.skippedRoom, 1);
  assert.equal(merge.skippedSameName, 1);
  assert.equal(merge.skippedLimit, 1);
  // Destino vazio: entra tudo, mas só um "cômodo inteiro".
  const empty = mergeFloorPlanSpaces([], [...incoming, { kind: 'comodo', name: 'Outro', widthCm: 1, heightCm: null, depthCm: null }]);
  assert.equal(empty.toAdd.length, 4);
  assert.equal(empty.skippedRoom, 1);
});
