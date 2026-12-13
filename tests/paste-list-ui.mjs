// "Colar uma lista" no celular: abre pela folha Adicionar, lê o texto, mostra a prévia por cômodo com o aviso do plano
// gratuito, adiciona e desfaz, sem nada vazando da tela. Também confere o atalho no estado vazio da lista.
// Precisa do app rodando (npm run dev) e de um navegador do Playwright instalado (npx playwright install chromium).
// Rodar: PASTE_UI_URL=http://localhost:3000 node tests/paste-list-ui.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const WIDTHS = [320, 375, 390, 414, 768];
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chromium' });

const PASTED = `Lista do enxoval (feita no ChatGPT)
Escorredor de louça

## Cozinha
- Jogo de panelas antiaderente R$ 350
- 2 jogos de pratos
✅ Liquidificador por 189,90

QUARTO
- Jogo de cama casal
- Travesseiros x2

Banheiro:
- Toalhas de banho (4)
- Tapete`;

/** Nada sai da largura da tela; botões, campos e linhas do diálogo cabem inteiros; botões e campos com 44 px. */
async function assertFits(page, label) {
  const report = await page.evaluate(() => {
    const width = innerWidth;
    const outside = [];
    const small = [];
    for (const element of document.querySelectorAll('[role=dialog] button, [role=dialog] textarea, [role=dialog] select, [role=dialog] .paste-row, [role=dialog] .paste-opening')) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.left < -1 || box.right > width + 1) outside.push(`${element.tagName}.${element.className} ${Math.round(box.left)}..${Math.round(box.right)}`);
      if (/^(BUTTON|SELECT)$/.test(element.tagName) && box.height < 43.5) small.push(`${element.tagName} ${element.textContent?.trim().slice(0, 30)} ${Math.round(box.height)}px`);
    }
    const fonts = [...document.querySelectorAll('[role=dialog] textarea, [role=dialog] select')]
      .map((element) => parseFloat(getComputedStyle(element).fontSize))
      .filter((size) => size < 16);
    return { scroll: document.documentElement.scrollWidth <= width, outside, small, fonts };
  });
  assert.equal(report.scroll, true, `${label}: a página não rola para o lado`);
  assert.deepEqual(report.outside, [], `${label}: nada do diálogo fica fora da tela`);
  assert.deepEqual(report.small, [], `${label}: alvos de toque com 44 px`);
  assert.deepEqual(report.fonts, [], `${label}: campos com 16 px (sem zoom no iPhone)`);
}

try {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 640 }, reducedMotion: 'reduce' });
    const home = { id: 'home', name: 'Nossa casa nova', ownerId: 'owner', role: 'owner', discountCents: 0, moveDate: null, state: 'BA', city: null, spendingTier: 'equilibrado' };
    let categories = [{ id: 'kitchen', name: 'Cozinha', sortOrder: 0 }];
    let items = [];
    const created = [];
    const undoBodies = [];
    await page.route('**/api/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/bootstrap') return route.fulfill({ json: {
        user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true },
        enxovais: [home], activeEnxoval: home, members: [], categories, items,
      } });
      if (path === '/api/nino/status') return route.fulfill({ json: { available: false, dailyLimit: 0, remainingToday: 0 } });
      if (path === '/api/enxovais/home/paste-list/limits') return route.fulfill({ json: { free: true, environments: 2, itemsPerEnvironment: 10 } });
      if (path === '/api/catalog/match') {
        const { names } = request.postDataJSON();
        return route.fulfill({ json: { results: names.map((name) => (/escorredor/i.test(name) ? { match: 'exact', id: 'c1', name: 'Escorredor de louça', room: 'cozinha' } : null)) } });
      }
      if (path === '/api/items' && request.method() === 'POST') {
        const body = request.postDataJSON();
        let category = categories.find((entry) => entry.id === body.categoryId || entry.name === body.categoryName);
        if (!category) {
          if (categories.length >= 2) return route.fulfill({ status: 403, json: { error: 'Limite de ambientes.', code: 'LIMIT_REACHED_ENVIRONMENTS' } });
          category = { id: `cat-${categories.length}`, name: body.categoryName, sortOrder: categories.length };
          categories = [...categories, category];
        }
        const item = {
          id: `item-${items.length}`, name: body.name, categoryId: category.id, category: category.name, checked: body.status !== 'researching',
          status: body.status, link: '', description: body.description ?? '', priceCents: body.priceCents ?? null, quantity: body.quantity ?? 1,
          discountCents: 0, sortOrder: items.length, buyWeek: null, priceCategory: null, priority: null, timing: null, updatedAt: '2026-12-13T12:00:00Z',
        };
        items = [...items, item];
        created.push(body);
        return route.fulfill({ status: 201, json: { item, category } });
      }
      if (path === '/api/enxovais/home/paste-list/undo') {
        const body = request.postDataJSON();
        undoBodies.push(body);
        items = items.filter((item) => !body.itemIds.includes(item.id));
        categories = categories.filter((category) => !body.categoryIds.includes(category.id));
        return route.fulfill({ json: { removedItems: body.itemIds, removedCategories: body.categoryIds } });
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(`${process.env.PASTE_UI_URL ?? 'http://localhost:3000'}/app`);
    await page.locator('.workspace-app').waitFor();
    if (width < 768) await page.locator('.mobile-bottom-nav').getByRole('button', { name: 'Meu enxoval', exact: true }).click();

    // Estado vazio: o atalho secundário aparece e abre a mesma folha.
    const emptyShortcut = page.getByRole('button', { name: 'Colar uma lista que já tenho', exact: true });
    await emptyShortcut.waitFor();
    await emptyShortcut.click();
    let dialog = page.getByRole('dialog', { name: 'Colar uma lista' });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Fechar janela', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });

    // Pela folha Adicionar (botão da barra inferior no celular).
    if (width < 768) {
      await page.getByRole('button', { name: 'Adicionar item ou ambiente', exact: true }).click();
      await page.getByRole('button', { name: /Colar uma lista/ }).click();
    } else {
      await emptyShortcut.click();
    }
    dialog = page.getByRole('dialog', { name: 'Colar uma lista' });
    await dialog.waitFor();
    await assertFits(page, `${width}px texto vazio`);
    assert.equal(await dialog.getByRole('button', { name: 'Separar os itens', exact: true }).isDisabled(), true, 'sem texto não separa');

    await dialog.getByLabel('Sua lista').fill(PASTED);
    await dialog.getByRole('button', { name: 'Separar os itens', exact: true }).click();
    await dialog.getByRole('heading', { name: '8 itens encontrados' }).waitFor();
    await assertFits(page, `${width}px prévia`);

    // Cozinha existe, Quarto entra como cômodo novo (2 de 2) e Banheiro passa do limite do gratuito.
    await dialog.getByRole('heading', { name: /itens não cabem no plano gratuito/ }).waitFor();
    assert.equal(await dialog.getByText('Cômodo além do gratuito').count(), 2, 'os 2 itens do Banheiro ficam marcados');
    await dialog.getByRole('button', { name: 'Conhecer os planos', exact: true }).waitFor();

    // Desmarcar um item tira da contagem; o botão principal diz quantos entram.
    await dialog.getByRole('checkbox', { name: /Tapete/ }).uncheck();
    const add = dialog.getByRole('button', { name: 'Adicionar 6 itens', exact: true });
    await add.waitFor();
    await assertFits(page, `${width}px desmarcado`);

    // Trocar o cômodo de um item leva o item para o grupo escolhido.
    await dialog.getByRole('combobox', { name: 'Cômodo de Jogo de cama casal' }).selectOption('Cozinha');

    await add.click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('6 itens entraram na sua lista.').waitFor();
    assert.equal(created.length, 6);
    assert.ok(created.every((body) => body.placement === 'end'), 'a ordem do texto é mantida');
    assert.ok(created.some((body) => body.name === 'Liquidificador' && body.status === 'bought' && body.priceCents === 18990));
    assert.ok(created.some((body) => body.name === 'Jogo de pratos' && body.quantity === 2));
    assert.ok(created.some((body) => body.name === 'Jogo de cama casal' && body.categoryId === 'kitchen'), 'cômodo trocado na prévia');
    assert.ok(!created.some((body) => body.categoryName === 'Banheiro'), 'o que não cabe não é enviado');

    await page.getByRole('button', { name: 'Desfazer', exact: true }).click();
    await page.getByText('6 itens entraram na sua lista.').waitFor({ state: 'hidden' });
    assert.equal(undoBodies.length, 1);
    assert.equal(undoBodies[0].itemIds.length, 6);
    assert.deepEqual(undoBodies[0].categoryIds, ['cat-1'], 'o cômodo novo e vazio sai junto');
    await page.getByRole('button', { name: 'Colar uma lista que já tenho', exact: true }).waitFor();
    console.log(`PASS: colar uma lista cabe na tela, avisa o limite, adiciona e desfaz em ${width}px.`);
    await page.close();
  }
} finally {
  await browser.close();
}
