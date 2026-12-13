// Chá com cotas: contas puras da divisão e o Pix com valor.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseQuotaValue, quotaAmountCents, quotaPlanFromCount, quotaPlanFromValue, QUOTA_LIMITS } from '../src/housewarmingQuotas.ts';
import { housewarmingPixPayload } from '../server/housewarmingPix.ts';

const plan = result => { assert.equal(result.ok, true, result.error); return result.plan; };

test('por número de cotas: arredonda para cima no centavo e a última cota ajusta', () => {
  assert.deepEqual(plan(quotaPlanFromCount(300000, 5)), { totalCents: 300000, count: 5, valueCents: 60000, lastValueCents: 60000 });
  assert.deepEqual(plan(quotaPlanFromCount(100000, 3)), { totalCents: 100000, count: 3, valueCents: 33334, lastValueCents: 33332 });
  assert.deepEqual(plan(quotaPlanFromCount(129990, 7)), { totalCents: 129990, count: 7, valueCents: 18570, lastValueCents: 18570 });
  assert.deepEqual(plan(quotaPlanFromCount(20001, 2)), { totalCents: 20001, count: 2, valueCents: 10001, lastValueCents: 10000 });
  for (let total = 20000; total < 60000; total += 997)
    for (let count = 2; count <= QUOTA_LIMITS.maxCount; count++) {
      const result = quotaPlanFromCount(total, count);
      if (!result.ok) continue;
      const { valueCents, lastValueCents } = result.plan;
      assert.equal(valueCents * (count - 1) + lastValueCents, total);
      assert.ok(lastValueCents > 0 && lastValueCents <= valueCents);
    }
});

test('por valor de cota: a quantidade cobre o preço e a última cota fica menor', () => {
  assert.deepEqual(plan(quotaPlanFromValue(250000, 70000)), { totalCents: 250000, count: 4, valueCents: 70000, lastValueCents: 40000 });
  assert.deepEqual(plan(quotaPlanFromValue(300000, 60000)), { totalCents: 300000, count: 5, valueCents: 60000, lastValueCents: 60000 });
});

test('limites: de 2 a 20 cotas, pelo menos R$ 10 cada, preço obrigatório', () => {
  for (const result of [
    quotaPlanFromCount(300000, 1), quotaPlanFromCount(300000, 21), quotaPlanFromCount(300000, 2.5), quotaPlanFromCount(1500, 2),
    quotaPlanFromCount(0, 2), quotaPlanFromCount(null, 2), quotaPlanFromValue(300000, 999), quotaPlanFromValue(300000, 300000),
    quotaPlanFromValue(300000, 10000), quotaPlanFromValue(-1, 2000),
  ]) assert.equal(result.ok, false);
  assert.match(quotaPlanFromValue(300000, 10000).error, /30 cotas/);
});

test('valor da reserva: quem fecha o presente paga a cota ajustada', () => {
  const sofa = plan(quotaPlanFromValue(250000, 70000));
  assert.equal(quotaAmountCents(sofa, 0, 1), 70000);
  assert.equal(quotaAmountCents(sofa, 0, 3), 210000);
  assert.equal(quotaAmountCents(sofa, 3, 1), 40000);
  assert.equal(quotaAmountCents(sofa, 0, 4), 250000);
  assert.equal(quotaAmountCents(sofa, 2, 3), null);
  assert.equal(quotaAmountCents(sofa, 0, 0), null);
});

test('valor digitado pelos moradores', () => {
  assert.equal(parseQuotaValue('150'), 15000);
  assert.equal(parseQuotaValue('150,50'), 15050);
  assert.equal(parseQuotaValue('R$ 1.200'), 120000);
  assert.equal(parseQuotaValue('1.200,00'), 120000);
  for (const bad of ['', 'abc', '1,2,3', '-5', '0']) assert.equal(parseQuotaValue(bad), null, bad);
});

test('Pix com valor: campo 54 antes do país e CRC refeito; sem valor continua igual ao de antes', () => {
  const pix = { key: '123e4567-e12b-12d1-a456-426655440000', keyType: 'random', receiverName: 'Fulano de Tal', city: 'BRASILIA' };
  assert.equal(housewarmingPixPayload(pix), '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D');
  const withAmount = housewarmingPixPayload(pix, 60000);
  assert.ok(withAmount.includes('5303986' + '5406600.00' + '5802BR'));
  let crc = 0xffff;
  for (const byte of Buffer.from(withAmount.slice(0, -4), 'utf8')) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  assert.equal(withAmount.slice(-4), crc.toString(16).toUpperCase().padStart(4, '0'));
  assert.ok(housewarmingPixPayload(pix, 1).includes('54040.01'));
  for (const bad of [0, -1, 1.5, 2_000_000_001]) assert.throws(() => housewarmingPixPayload(pix, bad));
});
