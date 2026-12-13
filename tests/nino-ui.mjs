// Nino no celular: abre pelo botão de adicionar, manda um pedido, confirma e desfaz, sem nada vazando da tela.
// Precisa do app rodando (npm run dev) e de um navegador do Playwright instalado (npx playwright install chromium).
// Rodar: NINO_UI_URL=http://localhost:3000 npm run test:nino-ui
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const WIDTHS = [320, 375, 390, 414, 768];
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chromium' });

/** Nada sai da largura da tela, e todo botão visível do diálogo cabe inteiro nela. */
async function assertFits(page, label) {
  const report = await page.evaluate(() => {
    const width = innerWidth;
    const outside = [];
    for (const element of document.querySelectorAll('[role=dialog] button, [role=dialog] textarea, [role=dialog] .nino-card')) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.left < -1 || box.right > width + 1) outside.push(`${element.tagName}.${element.className} ${Math.round(box.left)}..${Math.round(box.right)}`);
    }
    return { scroll: document.documentElement.scrollWidth <= width, outside };
  });
  assert.equal(report.scroll, true, `${label}: a página não rola para o lado`);
  assert.deepEqual(report.outside, [], `${label}: nada do diálogo fica fora da tela`);
}

try {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 640 }, reducedMotion: 'reduce' });
    const home = { id: 'home', name: 'Nossa casa nova', ownerId: 'owner', role: 'owner', discountCents: 0, moveDate: null, state: 'BA', city: null, spendingTier: 'equilibrado' };
    let items = ['Cama de casal', 'Sofá'].map((name, index) => ({
      id: `item-${index}`, name, categoryId: index === 0 ? 'bedroom' : 'living', category: index === 0 ? 'Quarto' : 'Sala', checked: false,
      status: 'researching', link: '', description: '', priceCents: null, quantity: 1, discountCents: 0, sortOrder: index, buyWeek: null,
      priceCategory: null, priority: null, timing: null, updatedAt: '2026-12-13T12:00:00Z',
    }));
    const patches = [];
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/bootstrap') return route.fulfill({ json: {
        user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true },
        enxovais: [home], activeEnxoval: home, members: [],
        categories: [{ id: 'bedroom', name: 'Quarto', sortOrder: 0 }, { id: 'living', name: 'Sala', sortOrder: 1 }], items,
      } });
      if (path === '/api/nino/status') return route.fulfill({ json: { available: true, dailyLimit: 10, remainingToday: 10 } });
      if (path === '/api/nino/message') return route.fulfill({ json: {
        text: 'Separei isto para você confirmar.', remainingToday: 9,
        proposals: [{
          id: 'p1', tool: 'marcar_situacao', summary: 'Marcar Sofá como comprado por R$ 2.400,00', warnings: [],
          action: { type: 'status', itemId: 'item-1', itemName: 'Sofá', status: 'bought', priceCents: 240000 },
        }],
      } });
      if (path.startsWith('/api/items/') && route.request().method() === 'PATCH') {
        const id = path.split('/').at(-1);
        const body = route.request().postDataJSON();
        patches.push(body);
        items = items.map((item) => (item.id === id ? { ...item, ...body } : item));
        return route.fulfill({ json: items.find((item) => item.id === id) });
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(`${process.env.NINO_UI_URL ?? 'http://localhost:3000'}/app`);
    await page.locator('.workspace-app').waitFor();
    await page.locator('.mobile-bottom-nav').getByRole('button', { name: 'Meu enxoval', exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.getByRole('button', { name: 'Adicionar item ou ambiente', exact: true }).click();
    await page.getByRole('button', { name: /Pedir ao Nino/ }).click();

    const dialog = page.getByRole('dialog', { name: 'Pedir ao Nino' });
    await dialog.waitFor();
    await assertFits(page, `${width}px vazio`);
    assert.equal(await page.getByRole('button', { name: 'Adicionar item ou ambiente', exact: true }).isVisible(), false, 'o botão flutuante some com o Nino aberto');

    await dialog.getByLabel('Seu pedido ao Nino').fill('comprei o sofá por 2.400');
    await dialog.getByRole('button', { name: 'Enviar pedido ao Nino', exact: true }).click();
    await dialog.getByText('Marcar Sofá como comprado por R$ 2.400,00').waitFor();
    await assertFits(page, `${width}px com proposta`);

    await dialog.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await dialog.getByRole('button', { name: 'Desfazer', exact: true }).waitFor();
    assert.equal(items[1].status, 'bought');
    await assertFits(page, `${width}px confirmado`);

    await dialog.getByRole('button', { name: 'Desfazer', exact: true }).click();
    await dialog.getByText('Desfeito. A lista voltou como estava.').waitFor();
    assert.equal(items[1].status, 'researching', 'desfazer volta a situação anterior');
    assert.ok(patches.length >= 2);
    await assertFits(page, `${width}px desfeito`);
    console.log(`PASS: Nino cabe na tela, confirma e desfaz em ${width}px.`);
    await page.close();
  }
} finally {
  await browser.close();
}
