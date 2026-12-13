// Chá com cotas no celular: o morador divide um presente em cotas; o convidado escolhe quantas cotas dar e recebe o
// Pix com o valor certo, sem nada vazando da tela. Mesmo molde de tests/nino-ui.mjs (API simulada com page.route).
// Precisa do app rodando (npm run dev) e de um navegador do Playwright instalado (npx playwright install chromium).
// Rodar: QUOTAS_UI_URL=http://localhost:3000 node tests/housewarming-quotas-ui.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const WIDTHS = [320, 375, 390, 414, 768];
const BASE = process.env.QUOTAS_UI_URL ?? 'http://localhost:3000';
const homeId = '11111111-1111-4111-8111-111111111111';
const fridgeId = '22222222-2222-4222-8222-222222222222';
const platesId = '33333333-3333-4333-8333-333333333333';
const payload = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chromium' });

/** Nada sai da largura da tela; botões, campos e cartões visíveis cabem inteiros; botões e campos com 44 px. */
async function assertFits(page, label, scope = '[role=dialog]') {
  const report = await page.evaluate((scope) => {
    const width = innerWidth;
    const outside = [];
    const small = [];
    for (const element of document.querySelectorAll(`${scope} button, ${scope} input, ${scope} select, ${scope} textarea, ${scope} .quota-opening, ${scope} .quota-row, ${scope} .housewarming-gift-card`)) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || element.type === 'checkbox') continue;
      if (box.left < -1 || box.right > width + 1) outside.push(`${element.tagName}.${element.className} ${Math.round(box.left)}..${Math.round(box.right)}`);
      if (/^(BUTTON|INPUT|SELECT)$/.test(element.tagName) && box.height < 43.5) small.push(`${element.tagName} ${element.textContent?.trim().slice(0, 30)} ${Math.round(box.height)}px`);
    }
    const fonts = [...document.querySelectorAll(`${scope} input, ${scope} select, ${scope} textarea`)]
      .filter((element) => element.type !== 'checkbox' && element.getClientRects().length)
      .map((element) => parseFloat(getComputedStyle(element).fontSize))
      .filter((size) => size < 16);
    return { scroll: document.documentElement.scrollWidth <= width, outside, small, fonts };
  }, scope);
  assert.equal(report.scroll, true, `${label}: a página não rola para o lado`);
  assert.deepEqual(report.outside, [], `${label}: nada fica fora da tela`);
  assert.deepEqual(report.small, [], `${label}: alvos de toque com 44 px`);
  assert.deepEqual(report.fonts, [], `${label}: campos com 16 px`);
}

try {
  for (const width of WIDTHS) {
    // ── Convidado ──
    const guest = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 700 }, reducedMotion: 'reduce' });
    await guest.addInitScript(() => localStorage.setItem('cm_consent_v1', JSON.stringify({ analytics: false, marketing: false, version: 1 })));
    const invitation = {
      slug: 'lar-da-ana', publicCode: 'a1b2c3d4', title: 'Chá da Ana e do Léo', message: 'Venha celebrar!', eventDate: null,
      pix: { key: '123e4567-e12b-12d1-a456-426655440000', receiverName: 'Fulano de Tal', payload },
      items: [
        { id: fridgeId, name: 'Geladeira frost free duas portas', category: 'Cozinha', availability: 'available', quota: { count: 10, valueCents: 30000, lastValueCents: 30000, remaining: 6 } },
        { id: platesId, name: 'Jogo de pratos', category: 'Cozinha', availability: 'available' },
      ],
    };
    const reservations = [];
    await guest.route('**/api/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith('/events')) return route.abort();
      if (path.endsWith('/quotas') && request.method() === 'POST') {
        const body = request.postDataJSON();
        reservations.push(body);
        invitation.items[0].quota.remaining -= body.quotas;
        return route.fulfill({ status: 201, json: {
          id: 'r1', quotas: body.quotas, amountCents: body.quotas * 30000, remaining: invitation.items[0].quota.remaining,
          pix: { key: invitation.pix.key, receiverName: 'Fulano de Tal', payload: payload.replace('5303986', `53039865406${(body.quotas * 300).toFixed(2)}`) },
        } });
      }
      if (path.startsWith('/api/public/housewarming/')) return route.fulfill({ json: invitation });
      return route.fulfill({ json: {} });
    });
    await guest.goto(`${BASE}/cha/a1b2c3d4/lar-da-ana`);
    await guest.getByText('Faltam 6 de 10 cotas · R$ 300,00 cada').waitFor();
    await guest.getByRole('progressbar', { name: '4 de 10 cotas reservadas' }).waitFor();
    await guest.getByRole('button', { name: 'Presentear', exact: true }).waitFor();
    await assertFits(guest, `${width}px convite`, '.housewarming-gift-grid');

    await guest.getByRole('button', { name: 'Dar cotas', exact: true }).click();
    const dialog = guest.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Faltam 6 de 10 cotas' }).waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Uma cota a menos' }).isDisabled(), true, 'não dá para escolher zero cotas');
    await dialog.getByRole('button', { name: 'Uma cota a mais' }).click();
    await dialog.getByRole('button', { name: 'Reservar e pagar R$ 600,00', exact: true }).waitFor();
    await assertFits(guest, `${width}px escolher cotas`);

    await dialog.getByLabel('Seu nome').fill('Maria');
    await dialog.getByLabel('Seu e-mail').fill('maria@example.invalid');
    await dialog.getByLabel(/Seu recado/).fill('Para gelar a cerveja do churrasco!');
    await dialog.getByRole('button', { name: 'Reservar e pagar R$ 600,00', exact: true }).click();
    await dialog.getByRole('heading', { name: 'Agora é só fazer o Pix' }).waitFor().catch(() => undefined);
    await guest.getByRole('img', { name: 'QR Code Pix de R$ 600,00' }).waitFor();
    assert.match(await guest.getByLabel('Código Pix copia e cola').inputValue(), /540\d600\.00/, 'o Pix já leva o valor');
    await guest.getByText('Confira o valor e o favorecido no banco antes de confirmar.', { exact: false }).waitFor();
    await assertFits(guest, `${width}px Pix com valor`);
    assert.equal(reservations.length, 1);
    assert.deepEqual({ ...reservations[0], requestId: undefined }, {
      requestId: undefined, itemId: fridgeId, quotas: 2, name: 'Maria', email: 'maria@example.invalid', message: 'Para gelar a cerveja do churrasco!',
    });
    assert.match(reservations[0].requestId, /^[0-9a-f-]{36}$/);
    await guest.getByRole('button', { name: 'Pronto', exact: true }).click();
    await guest.getByRole('status').filter({ hasText: '2 cotas de Geladeira frost free duas portas reservadas' }).waitFor();
    await guest.getByText('Faltam 4 de 10 cotas · R$ 300,00 cada').waitFor();
    await guest.close();

    // ── Morador ──
    const owner = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 700 }, reducedMotion: 'reduce' });
    await owner.addInitScript(() => localStorage.setItem('cm_consent_v1', JSON.stringify({ analytics: false, marketing: false, version: 1 })));
    const home = { id: homeId, name: 'Nossa casa', ownerId: 'owner', ownerName: 'Ana', role: 'owner', discountCents: 0, moveDate: null, state: 'BA', city: null, spendingTier: 'equilibrado' };
    const baseItem = { categoryId: 'kitchen', category: 'Cozinha', checked: false, status: 'researching', link: '', description: '', quantity: 1, discountCents: 0, buyWeek: null, priceCategory: null, priority: null, timing: null, installments: 1, offers: [], documentCount: 0, createdAt: '2026-12-01T12:00:00Z', updatedAt: '2026-12-01T12:00:00Z' };
    const items = [
      { ...baseItem, id: fridgeId, name: 'Geladeira frost free duas portas', priceCents: 300000, sortOrder: 0 },
      { ...baseItem, id: platesId, name: 'Jogo de pratos', priceCents: 1500, sortOrder: 1 },
    ];
    const list = { id: 'list', publicCode: 'a1b2c3d4', slug: 'lar-da-ana', title: 'Chá da Ana e do Léo', message: '', eventDate: null, isPublic: true,
      pix: { key: '123e4567-e12b-12d1-a456-426655440000', keyType: 'random', receiverName: 'Fulano De Tal', city: 'Salvador' } };
    let quotas = [];
    const splits = [];
    await owner.route('**/api/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith('/events')) return route.abort();
      if (path === '/api/bootstrap') return route.fulfill({ json: { user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'monthly', isGuest: false, onboardingCompleted: true }, enxovais: [home], activeEnxoval: home, members: [], categories: [{ id: 'kitchen', name: 'Cozinha', sortOrder: 0 }], items } });
      if (path === '/api/billing/status') return route.fulfill({ json: { available: true, plan: 'monthly', status: 'active', accessAllowed: true, isOwner: true, trialUsed: true, trialNotice: null } });
      if (path.endsWith('/housewarming/notifications')) return route.fulfill({ json: { unreadCount: 0, latest: null } });
      if (path === `/api/enxovais/${homeId}/housewarming/quotas/${fridgeId}` && request.method() === 'PUT') {
        const body = request.postDataJSON();
        splits.push(body);
        quotas = [{ itemId: fridgeId, itemName: items[0].name, itemPriceCents: 300000, totalCents: 300000, count: body.count, valueCents: 300000 / body.count, lastValueCents: 300000 / body.count, reservedQuotas: 0, reservedCents: 0, reservations: [] }];
        return route.fulfill({ json: { list, itemIds: [fridgeId, platesId], inbox: [], unreadCount: 0, quotas } });
      }
      if (path === `/api/enxovais/${homeId}/housewarming/quotas/${fridgeId}` && request.method() === 'DELETE') {
        quotas = [];
        return route.fulfill({ json: { list, itemIds: [fridgeId, platesId], inbox: [], unreadCount: 0, quotas } });
      }
      if (path.endsWith('/housewarming')) return route.fulfill({ json: { list, itemIds: [fridgeId, platesId], inbox: [], unreadCount: 0, quotas } });
      return route.fulfill({ json: {} });
    });
    await owner.goto(`${BASE}/app/${homeId}/cha`);
    await owner.getByRole('heading', { name: 'Presentes em cotas' }).waitFor();
    await assertFits(owner, `${width}px seção de cotas`, '.quota-manager');
    await owner.getByRole('button', { name: 'Dividir um presente', exact: true }).click();

    const split = owner.getByRole('dialog', { name: 'Dividir em cotas' });
    await split.waitFor();
    // Só a geladeira tem preço para 2 cotas de R$ 10: o jogo de pratos (R$ 15) não aparece.
    assert.deepEqual(await split.getByLabel('Presente').locator('option').allTextContents(), ['Geladeira frost free duas portas · R$ 3.000,00']);
    await split.getByRole('heading', { name: '5 cotas de R$ 600,00' }).waitFor();
    for (let index = 0; index < 5; index += 1) await split.getByRole('button', { name: 'Uma cota a mais' }).click();
    await split.getByRole('heading', { name: '10 cotas de R$ 300,00' }).waitFor();
    await split.getByRole('button', { name: 'Valor por cota', exact: true }).click();
    await split.getByLabel('Valor de cada cota').fill('350');
    await split.getByRole('heading', { name: '8 cotas de R$ 350,00 e a última de R$ 200,00' }).waitFor();
    await assertFits(owner, `${width}px dividir`);
    await split.getByRole('button', { name: 'Número de cotas', exact: true }).click();
    await split.getByRole('button', { name: 'Dividir em 10 cotas', exact: true }).click();
    await split.waitFor({ state: 'hidden' });
    assert.deepEqual(splits, [{ count: 10 }]);
    await owner.getByText('0 de 10 cotas reservadas · R$ 300,00 cada').waitFor();
    await owner.getByRole('button', { name: 'Desfazer divisão', exact: true }).click();
    await owner.getByRole('dialog', { name: 'Desfazer a divisão?' }).getByRole('button', { name: 'Desfazer divisão', exact: true }).click();
    await owner.getByText('Divisão desfeita. O presente voltou a ser inteiro.').waitFor();
    await owner.close();
    console.log(`PASS: Chá com cotas cabe na tela, divide, reserva com Pix no valor e desfaz em ${width}px.`);
  }
} finally {
  await browser.close();
}
