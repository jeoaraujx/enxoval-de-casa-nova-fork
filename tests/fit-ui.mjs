// "Cabe no meu apê" no celular: selo de "Não cabe" na linha do item, diálogo "Medidas do cômodo" e cadastro de um
// nicho, sem nada vazando da tela nem coberto por elemento flutuante. API toda simulada com page.route.
// Precisa do app rodando (npm run dev) e de um navegador do Playwright instalado (npx playwright install chromium).
// Rodar: FIT_UI_URL=http://localhost:3000 node tests/fit-ui.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const WIDTHS = [320, 375, 390, 414, 768];
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chromium' });

/**
 * Nada sai da largura da tela, todo botão e campo visível do diálogo cabe inteiro nela, os alvos de toque têm 44px
 * e nenhum elemento flutuante (botão de adicionar, aviso) fica por cima dos botões do diálogo.
 */
async function assertFits(page, label) {
  const report = await page.evaluate(() => {
    const width = innerWidth;
    const outside = [];
    const small = [];
    const covered = [];
    for (const element of document.querySelectorAll('[role=dialog] button, [role=dialog] input, [role=dialog] .fit-opening, [role=dialog] .fit-space')) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const name = `${element.tagName}.${element.className || element.getAttribute('aria-label') || ''}`;
      if (box.left < -1 || box.right > width + 1) outside.push(`${name} ${Math.round(box.left)}..${Math.round(box.right)}`);
      const touch = element.matches('button:not(.fit-link-button), input[type=text]');
      if (touch && box.height < 43.5) small.push(`${name} ${Math.round(box.height)}px`);
      if (element.matches('button') && box.top >= 0 && box.bottom <= innerHeight) {
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        if (hit && !element.contains(hit) && !hit.contains(element)) covered.push(`${name} coberto por ${hit.tagName}.${hit.className}`);
      }
    }
    const inputs = [...document.querySelectorAll('[role=dialog] input[type=text]')]
      .filter((input) => input.getBoundingClientRect().width > 0)
      .map((input) => parseFloat(getComputedStyle(input).fontSize))
      .filter((size) => size < 16);
    return { scroll: document.documentElement.scrollWidth <= width, outside, small, covered, inputs };
  });
  assert.equal(report.scroll, true, `${label}: a página não rola para o lado`);
  assert.deepEqual(report.outside, [], `${label}: nada do diálogo fica fora da tela`);
  assert.deepEqual(report.small, [], `${label}: alvos de toque com pelo menos 44px`);
  assert.deepEqual(report.covered, [], `${label}: nenhum elemento flutuante cobre os botões`);
  assert.deepEqual(report.inputs, [], `${label}: campos com fonte de 16px (sem zoom no iOS)`);
}

try {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 640 }, reducedMotion: 'reduce' });
    const home = { id: 'home', name: 'Nossa casa nova', ownerId: 'owner', role: 'owner', discountCents: 0, moveDate: null, state: 'BA', city: null, spendingTier: 'equilibrado' };
    const items = [
      { name: 'Geladeira frost free com nome bem comprido para quebrar a linha', categoryId: 'kitchen', category: 'Cozinha' },
      { name: 'Sofá retrátil', categoryId: 'living', category: 'Sala' },
    ].map((item, index) => ({
      id: `item-${index}`, ...item, checked: false, status: 'researching', link: '', description: '', priceCents: null, quantity: 1,
      discountCents: 0, sortOrder: index, buyWeek: null, priceCategory: null, priority: null, timing: null, updatedAt: '2026-12-13T12:00:00Z',
    }));
    let spaces = [
      { id: 'space-room', categoryId: 'kitchen', kind: 'comodo', name: 'Cozinha', widthCm: 300, heightCm: 260, depthCm: 280, sortOrder: 0 },
      { id: 'space-niche', categoryId: 'kitchen', kind: 'nicho', name: 'Nicho da geladeira', widthCm: 70, heightCm: 180, depthCm: 75, sortOrder: 1 },
      { id: 'space-door', categoryId: 'kitchen', kind: 'porta', name: 'Porta da cozinha', widthCm: 80, heightCm: 210, depthCm: null, sortOrder: 2 },
    ];
    // 75 cm de largura num nicho de 70: não cabe.
    const measurements = [{ itemId: 'item-0', widthCm: 75, heightCm: 185, depthCm: 70, spaceId: 'space-niche', source: 'manual' }];
    const created = [];
    await page.route('**/api/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/bootstrap') return route.fulfill({ json: {
        user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true },
        enxovais: [home], activeEnxoval: home, members: [],
        categories: [{ id: 'kitchen', name: 'Cozinha', sortOrder: 0 }, { id: 'living', name: 'Sala', sortOrder: 1 }], items,
      } });
      if (path === '/api/enxovais/home/fit') return route.fulfill({ json: { spaces, measurements } });
      if (path === '/api/categories/kitchen/spaces' && request.method() === 'POST') {
        const body = request.postDataJSON();
        const space = { id: `space-${created.length + 10}`, categoryId: 'kitchen', sortOrder: spaces.length, depthCm: null, ...body };
        created.push(body);
        spaces = [...spaces, space];
        return route.fulfill({ status: 201, json: space });
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(`${process.env.FIT_UI_URL ?? 'http://localhost:3000'}/app`);
    await page.locator('.workspace-app').waitFor();
    await page.locator('.mobile-bottom-nav').getByRole('button', { name: 'Meu enxoval', exact: true }).click().catch(() => {});

    // Selo discreto na linha, com texto para leitor de tela.
    const badge = page.locator('[data-item-id="item-0"] .item-fit-tag');
    await badge.waitFor();
    assert.match(await badge.innerText(), /Não cabe/);
    assert.match(await badge.locator('.sr-only').textContent(), /não cabe em Nicho da geladeira/i);
    assert.equal(await page.locator('[data-item-id="item-1"] .item-fit-tag').count(), 0, 'item sem medidas não ganha selo');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px: lista sem rolagem lateral`);

    // Abre o diálogo pelo evento público (o mesmo que o menu do ambiente e a jornada "Da assinatura à chave" usam).
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('casamia:open-room-measures', { detail: { categoryId: 'kitchen', entry: 'test' } })));
    const dialog = page.getByRole('dialog', { name: 'Medidas do cômodo' });
    await dialog.waitFor();
    await dialog.getByText('Nicho da geladeira').waitFor();
    await dialog.getByText('Itens para conferir').waitFor();
    await assertFits(page, `${width}px lista`);

    await dialog.getByRole('button', { name: /Anotar outro espaço/ }).click();
    await dialog.getByRole('radio', { name: 'Nicho ou vão' }).check();
    await dialog.getByLabel('Nome (opcional)').fill('Vão do micro-ondas');
    await dialog.getByLabel('Largura').fill('0,6 m');
    await dialog.getByLabel('Altura').fill('45');
    await dialog.getByLabel('Profundidade').fill('400 mm');
    await assertFits(page, `${width}px formulário`);
    await dialog.getByRole('button', { name: 'Guardar espaço', exact: true }).click();
    await dialog.getByText('Vão do micro-ondas').waitFor();
    assert.deepEqual(created.at(-1), { kind: 'nicho', name: 'Vão do micro-ondas', widthCm: 60, heightCm: 45, depthCm: 40 });
    await assertFits(page, `${width}px depois de guardar`);

    // Porta pede só largura e altura.
    await dialog.getByRole('button', { name: /Anotar outro espaço/ }).click();
    await dialog.getByRole('radio', { name: 'Porta ou passagem' }).check();
    assert.equal(await dialog.getByLabel('Profundidade').count(), 0, 'porta não pede profundidade');
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    console.log(`PASS: medidas cabem na tela, avisam e guardam um nicho em ${width}px.`);
    await page.close();
  }
} finally {
  await browser.close();
}
