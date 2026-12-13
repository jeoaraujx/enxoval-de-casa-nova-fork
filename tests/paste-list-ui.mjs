// "Colar uma lista" no celular: abre pela folha Adicionar, lê o texto, mostra a prévia por cômodo com o aviso do plano
// gratuito (cômodo trancado da casa toda com cadeado, com "Abrir todos os cômodos" e a opção de mover as linhas para
// um cômodo aberto), adiciona e desfaz, sem nada vazando da tela. Também confere o atalho no estado vazio da lista.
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
    // Gratuito com 2 vagas: Cozinha aberta, Quarto trancado e 1 vaga livre para um cômodo novo.
    let categories = [{ id: 'kitchen', name: 'Cozinha', sortOrder: 0 }, { id: 'bedroom', name: 'Quarto', sortOrder: 1, locked: true }];
    let freeSlots = 1;
    let items = [];
    const created = [];
    const undoBodies = [];
    await page.route('**/api/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/bootstrap') return route.fulfill({ json: {
        user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true },
        enxovais: [home], activeEnxoval: home, members: [], categories, items,
        roomSlots: { limit: 2, open: 2 - freeSlots, free: freeSlots },
      } });
      if (path === '/api/nino/status') return route.fulfill({ json: { available: false, dailyLimit: 0, remainingToday: 0 } });
      if (path === '/api/enxovais/home/paste-list/limits') return route.fulfill({ json: {
        free: true, environments: 2, itemsPerEnvironment: 10,
        roomSlots: { limit: 2, open: 2 - freeSlots, free: freeSlots }, lockedCategoryIds: ['bedroom'],
      } });
      if (path === '/api/catalog/match') {
        const { names } = request.postDataJSON();
        return route.fulfill({ json: { results: names.map((name) => (/escorredor/i.test(name) ? { match: 'exact', id: 'c1', name: 'Escorredor de louça', room: 'cozinha' } : null)) } });
      }
      if (path === '/api/items' && request.method() === 'POST') {
        const body = request.postDataJSON();
        let category = categories.find((entry) => entry.id === body.categoryId || entry.name === body.categoryName);
        if (category?.locked) return route.fulfill({ status: 403, json: { error: 'Cômodo trancado.', code: 'LIMIT_REACHED_LOCKED_ROOM' } });
        if (!category) {
          if (freeSlots <= 0) return route.fulfill({ status: 403, json: { error: 'Sem vaga.', code: 'LIMIT_REACHED_ENVIRONMENTS' } });
          freeSlots -= 1;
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
        freeSlots += categories.filter((category) => body.categoryIds.includes(category.id)).length;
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

    // Cozinha está aberta, Quarto está trancado (não é enviado) e Banheiro ocupa a vaga livre.
    await dialog.getByRole('heading', { name: '2 itens não entram no plano gratuito' }).waitFor();
    assert.equal(await dialog.getByText('Cômodo trancado', { exact: true }).count(), 2, 'os 2 itens do Quarto ficam marcados');
    await dialog.getByText('Quarto está trancado no plano gratuito.', { exact: false }).waitFor();
    await dialog.getByRole('button', { name: 'Abrir todos os cômodos', exact: true }).waitFor();
    assert.match(await dialog.getByRole('option', { name: /^Quarto/ }).first().textContent(), /\(trancado\)/, 'o seletor marca o cômodo trancado');

    // Desmarcar um item tira da contagem; o botão principal diz quantos entram (sem os do cômodo trancado).
    await dialog.getByRole('checkbox', { name: /Tapete/ }).uncheck();
    await dialog.getByRole('button', { name: 'Adicionar 5 itens', exact: true }).waitFor();
    await assertFits(page, `${width}px desmarcado`);

    // Escolha da pessoa: levar as linhas do Quarto para um cômodo aberto.
    await dialog.getByLabel(/para um cômodo aberto/).selectOption('Cozinha');
    await dialog.getByRole('button', { name: 'Mover 2 itens', exact: true }).click();
    assert.equal(await dialog.getByText('Cômodo trancado', { exact: true }).count(), 0, 'nada mais em cômodo trancado');
    const add = dialog.getByRole('button', { name: 'Adicionar 7 itens', exact: true });
    await add.waitFor();
    await assertFits(page, `${width}px linhas movidas`);

    await add.click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('7 itens entraram na sua lista.').waitFor();
    assert.equal(created.length, 7);
    assert.ok(created.every((body) => body.placement === 'end'), 'a ordem do texto é mantida');
    assert.ok(created.some((body) => body.name === 'Liquidificador' && body.status === 'bought' && body.priceCents === 18990));
    assert.ok(created.some((body) => body.name === 'Jogo de pratos' && body.quantity === 2));
    assert.ok(created.some((body) => body.name === 'Jogo de cama casal' && body.categoryId === 'kitchen'), 'linha movida para o cômodo aberto');
    assert.ok(!created.some((body) => body.categoryId === 'bedroom' || body.categoryName === 'Quarto'), 'nada vai para o cômodo trancado');
    assert.ok(created.some((body) => body.categoryName === 'Banheiro'), 'o cômodo novo usa a vaga livre');

    await page.getByRole('button', { name: 'Desfazer', exact: true }).click();
    await page.getByText('7 itens entraram na sua lista.').waitFor({ state: 'hidden' });
    assert.equal(undoBodies.length, 1);
    assert.equal(undoBodies[0].itemIds.length, 7);
    assert.deepEqual(undoBodies[0].categoryIds, ['cat-2'], 'o cômodo novo e vazio sai junto');
    await page.getByRole('button', { name: 'Colar uma lista que já tenho', exact: true }).waitFor();
    console.log(`PASS: colar uma lista cabe na tela, respeita o cadeado, adiciona e desfaz em ${width}px.`);
    await page.close();
  }
} finally {
  await browser.close();
}
