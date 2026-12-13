// Casa toda com cadeado no celular: cômodo trancado mostra o cartão de abertura macio, os itens sem controles de edição,
// "Abrir este cômodo" usa a vaga livre e "Abrir todos os cômodos" abre o paywall. Nada vaza da tela nem fica coberto.
// Precisa do app rodando (npm run dev) e de um navegador do Playwright instalado (npx playwright install chromium).
// Rodar: LOCKED_ROOMS_UI_URL=http://localhost:3000 node tests/locked-rooms-ui.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const WIDTHS = [320, 375, 390, 414, 768];
const BASE_URL = process.env.LOCKED_ROOMS_UI_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chromium' });

/** A página não rola para o lado, os botões do cartão cabem inteiros e nada flutuante cobre o cartão. */
async function assertFits(page, label, selector = '.locked-room-card') {
  const report = await page.evaluate((cardSelector) => {
    const width = innerWidth;
    const outside = [];
    const covered = [];
    const small = [];
    for (const element of document.querySelectorAll(`${cardSelector} button, ${cardSelector}`)) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.left < -1 || box.right > width + 1) outside.push(`${element.tagName}.${element.className} ${Math.round(box.left)}..${Math.round(box.right)}`);
      if (element.tagName === 'BUTTON') {
        if (box.height < 44) small.push(`${element.textContent?.trim()} ${Math.round(box.height)}px`);
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        if (y > 0 && y < innerHeight) {
          const hit = document.elementFromPoint(x, y);
          if (hit && !element.contains(hit)) covered.push(`${element.textContent?.trim()} coberto por ${hit.tagName}.${hit.className}`);
        }
      }
    }
    return { scroll: document.documentElement.scrollWidth <= width, outside, covered, small };
  }, selector);
  assert.equal(report.scroll, true, `${label}: a página não rola para o lado`);
  assert.deepEqual(report.outside, [], `${label}: nada do cartão fica fora da tela`);
  assert.deepEqual(report.covered, [], `${label}: nenhum elemento flutuante cobre os botões do cartão`);
  assert.deepEqual(report.small, [], `${label}: os botões do cartão têm pelo menos 44px de altura`);
}

const LONG_ROOM = 'Área de serviço com um nome bem comprido para testar a quebra de linha no celular';

try {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 640 }, reducedMotion: 'reduce' });
    const home = { id: 'home', name: 'Nossa casa nova', ownerId: 'owner', role: 'owner', discountCents: 0, moveDate: null, state: 'BA', city: null, spendingTier: 'equilibrado' };
    // Plano gratuito com 2 vagas: a cozinha está aberta, uma vaga está livre (o primeiro cômodo aberto foi apagado) e o resto está trancado.
    let categories = [
      { id: 'kitchen', name: 'Cozinha', sortOrder: 0, locked: false },
      { id: 'bath', name: 'Banheiro', sortOrder: 1, locked: true },
      { id: 'service', name: LONG_ROOM, sortOrder: 2, locked: true },
    ];
    const roomSlots = () => {
      const open = categories.filter((category) => !category.locked).length;
      return { limit: 2, open, free: Math.max(0, 2 - open) };
    };
    const items = [
      ['Panela de pressão', 'kitchen', 'Cozinha'],
      ['Toalha de banho', 'bath', 'Banheiro'],
      ['Tapete de banheiro', 'bath', 'Banheiro'],
      ['Varal de chão', 'service', LONG_ROOM],
    ].map(([name, categoryId, category], index) => ({
      id: `item-${index}`, name, categoryId, category, checked: false,
      status: 'researching', link: '', description: '', priceCents: 4990, quantity: 1, discountCents: 0, sortOrder: index, buyWeek: null,
      priceCategory: null, priority: null, timing: null, updatedAt: '2026-12-13T12:00:00Z',
    }));
    const writes = [];
    const opened = [];
    await page.route('**/api/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/bootstrap') return route.fulfill({ json: {
        user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true },
        enxovais: [home], activeEnxoval: home, members: [], categories, items, roomSlots: roomSlots(),
      } });
      const openMatch = path.match(/^\/api\/categories\/([^/]+)\/open$/);
      if (openMatch && request.method() === 'POST') {
        opened.push(openMatch[1]);
        categories = categories.map((category) => (category.id === openMatch[1] ? { ...category, locked: false } : category));
        return route.fulfill({ json: { categories, roomSlots: roomSlots() } });
      }
      if (path.startsWith('/api/items') && request.method() !== 'GET') {
        writes.push(`${request.method()} ${path}`);
        return route.fulfill({ status: 403, json: { error: 'Este cômodo está trancado no plano gratuito.', code: 'LIMIT_REACHED_LOCKED_ROOM' } });
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(`${BASE_URL}/app`);
    await page.locator('.workspace-app').waitFor();
    if (width < 768) await page.locator('.mobile-bottom-nav').getByRole('button', { name: 'Meu enxoval', exact: true }).click();

    // Lista de cômodos: o cadeado aparece no cômodo trancado (texto para leitor de tela incluso).
    await page.getByRole('button', { name: /Banheiro, trancado no plano gratuito/ }).first().click();
    const card = page.locator('.locked-room-card');
    await card.waitFor();
    await card.getByText('Este cômodo está trancado no plano gratuito').waitFor();
    assert.equal(await card.getByRole('button', { name: 'Abrir todos os cômodos' }).isVisible(), true);
    assert.equal(await card.getByRole('button', { name: /Abrir este cômodo/ }).isVisible(), true, 'com vaga livre, o cartão oferece abrir este cômodo');
    await assertFits(page, `${width}px cartão do banheiro`);

    // Itens do cômodo trancado: visíveis, sem caixa de marcar e sem botão de apagar.
    const lockedRows = page.locator('.item-row.is-locked');
    assert.equal(await lockedRows.count(), 2, 'os dois itens do banheiro aparecem');
    assert.equal(await lockedRows.locator('input[type=checkbox], [role=checkbox]').count(), 0, 'item trancado não tem caixa de marcar');
    assert.equal(await lockedRows.getByRole('button', { name: /Excluir|Apagar/ }).count(), 0, 'item trancado não tem botão de apagar');

    // Tocar no item trancado abre o paywall com título próprio, sem nenhuma escrita no servidor.
    await page.getByRole('button', { name: /Toalha de banho, em cômodo trancado/ }).click();
    const paywall = page.getByRole('dialog');
    await paywall.getByText('Abra todos os cômodos da sua casa').waitFor();
    await paywall.locator('.paywall-locked-highlight').waitFor();
    const paywallFits = await page.evaluate(() => {
      const outside = [];
      for (const element of document.querySelectorAll('[role=dialog] button')) {
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        if (box.left < -1 || box.right > innerWidth + 1) outside.push(element.textContent?.trim());
      }
      return { scroll: document.documentElement.scrollWidth <= innerWidth, outside };
    });
    assert.equal(paywallFits.scroll, true, `${width}px paywall: a página não rola para o lado`);
    assert.deepEqual(paywallFits.outside, [], `${width}px paywall: os botões cabem na tela`);
    await page.keyboard.press('Escape');
    await paywall.waitFor({ state: 'hidden' });
    assert.deepEqual(writes, [], 'tocar no item trancado não tenta escrever no servidor');

    // "Abrir este cômodo" usa a vaga livre: o cartão some e os itens ganham os controles de volta.
    await card.getByRole('button', { name: /Abrir este cômodo/ }).click();
    await card.waitFor({ state: 'hidden' });
    assert.deepEqual(opened, ['bath']);
    assert.equal(await page.locator('.item-row.is-locked').count(), 0, 'depois de aberto, o banheiro não tem itens trancados');

    // Sem vaga livre: o cômodo de nome comprido mostra só "Abrir todos os cômodos", com o nome quebrando dentro da tela.
    await page.getByRole('button', { name: /trancado no plano gratuito/ }).first().click();
    await card.waitFor();
    assert.equal(await card.getByRole('button', { name: /Abrir este cômodo/ }).count(), 0, 'sem vaga livre, não oferece abrir este cômodo');
    await assertFits(page, `${width}px cartão sem vaga e nome comprido`);
    await card.getByRole('button', { name: 'Abrir todos os cômodos' }).click();
    await page.getByRole('dialog').getByText('Abra todos os cômodos da sua casa').waitFor();
    await page.keyboard.press('Escape');

    console.log(`PASS: cômodo trancado cabe na tela, abre com a vaga livre e leva ao paywall em ${width}px.`);
    await page.close();
  }
} finally {
  await browser.close();
}
