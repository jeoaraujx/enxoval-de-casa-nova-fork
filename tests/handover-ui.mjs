// "Até a chave" no celular e no tablet: informar a previsão, ver o plano mês a mês, marcar uma etapa e desfazer,
// mudar o mês e criar uma etapa própria, sem rolagem lateral nem nada fixo cobrindo o conteúdo.
// Precisa do app rodando (npm run dev) e de um navegador do Playwright instalado (npx playwright install chromium).
// Rodar: HANDOVER_UI_URL=http://localhost:3000 node tests/handover-ui.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const WIDTHS = [320, 375, 390, 414, 768];
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chromium' });
const base = process.env.HANDOVER_UI_URL ?? 'http://localhost:3000';

const today = new Date();
const pad = (value) => String(value).padStart(2, '0');
const monthAhead = (count) => {
  const date = new Date(today.getFullYear(), today.getMonth() + count, 15);
  return { year: String(date.getFullYear()), month: pad(date.getMonth() + 1) };
};
const KEYS = monthAhead(5);
const CATALOG_KEYS = ['cronograma', 'medir', 'orcar', 'instaladores', 'agendar-vistoria', 'vistoria', 'luz', 'gas', 'instalacoes', 'limpeza', 'mudanca'];

/** Nada sai da largura da tela; botões e campos da seção cabem inteiros e têm pelo menos 44 px de altura. */
async function assertFits(page, label) {
  const report = await page.evaluate(() => {
    const width = innerWidth;
    const outside = [];
    const small = [];
    for (const element of document.querySelectorAll('.hv button, .hv input, [role=dialog] button, [role=dialog] input')) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.left < -1 || box.right > width + 1) outside.push(`${element.tagName}.${element.className} ${Math.round(box.left)}..${Math.round(box.right)}`);
      if (box.height < 43.5 && element.type !== 'checkbox') small.push(`${element.tagName} "${element.textContent?.trim().slice(0, 30)}" ${Math.round(box.height)}px`);
    }
    // Nada fixo novo: só a barra inferior e o botão de adicionar que o app já tem.
    const fixed = [...document.querySelectorAll('.hv *')].filter((element) => ['fixed', 'sticky'].includes(getComputedStyle(element).position));
    const inputs = [...document.querySelectorAll('[role=dialog] input:not([type=checkbox])')].map((input) => parseFloat(getComputedStyle(input).fontSize));
    return { scroll: document.documentElement.scrollWidth <= width, outside, small, fixed: fixed.length, inputs };
  });
  assert.equal(report.scroll, true, `${label}: a página não rola para o lado`);
  assert.deepEqual(report.outside, [], `${label}: nada fica fora da tela`);
  assert.deepEqual(report.small, [], `${label}: alvos de toque com 44 px`);
  assert.equal(report.fixed, 0, `${label}: a seção não cria nada fixo`);
  assert.ok(report.inputs.every((size) => size >= 16), `${label}: campos com 16 px (o iPhone não dá zoom)`);
}

try {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 640 }, reducedMotion: 'reduce' });
    const home = { id: 'home', name: 'Apê na planta', ownerId: 'owner', ownerName: 'Ana', role: 'owner', discountCents: 0, moveDate: null, state: 'BA', city: null, spendingTier: 'equilibrado', monthlyBudgetCents: 300000 };
    const items = [{
      id: 'item-1', name: 'Geladeira frost free com um nome bem comprido para quebrar a linha', categoryId: 'kitchen', category: 'Cozinha', checked: false,
      status: 'researching', link: '', description: '', priceCents: 350000, quantity: 1, discountCents: 0, sortOrder: 0, buyWeek: -6,
      priceCategory: null, priority: null, timing: null, updatedAt: '2026-12-13T12:00:00Z',
    }];
    let handover = { keysExpectedOn: null, offPlan: null, moveDate: null, canEditDate: true, steps: [] };
    const writes = [];
    let seq = 0;
    await page.route('**/api/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const method = request.method();
      if (path === '/api/bootstrap') return route.fulfill({ json: {
        user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true },
        enxovais: [home], activeEnxoval: home, members: [],
        categories: [{ id: 'kitchen', name: 'Cozinha', sortOrder: 0 }], items,
      } });
      if (path === '/api/enxovais/home/handover' && method === 'GET') return route.fulfill({ json: handover });
      if (path === '/api/enxovais/home/handover' && method === 'PUT') {
        const body = request.postDataJSON();
        writes.push(['PUT', body]);
        handover = {
          ...handover,
          ...body,
          steps: handover.steps.length ? handover.steps : CATALOG_KEYS.map((key) => ({ id: `s-${key}`, key, title: null, monthOverride: null, doneAt: null, hidden: false, createdAt: '2026-12-13T12:00:00Z' })),
        };
        return route.fulfill({ json: handover });
      }
      if (path === '/api/enxovais/home/handover/steps' && method === 'POST') {
        const body = request.postDataJSON();
        writes.push(['POST', body]);
        const step = { id: `custom-${++seq}`, key: null, title: body.title, monthOverride: body.month, doneAt: null, hidden: false, createdAt: new Date().toISOString() };
        handover = { ...handover, steps: [...handover.steps, step] };
        return route.fulfill({ status: 201, json: step });
      }
      if (path.startsWith('/api/enxovais/home/handover/steps/') && method === 'PATCH') {
        const id = path.split('/').at(-1);
        const body = request.postDataJSON();
        writes.push(['PATCH', id, body]);
        handover = {
          ...handover,
          steps: handover.steps.map((step) => step.id !== id ? step : {
            ...step,
            ...('done' in body ? { doneAt: body.done ? new Date().toISOString() : null } : {}),
            ...('hidden' in body ? { hidden: body.hidden } : {}),
            ...('month' in body ? { monthOverride: body.month } : {}),
          }),
        };
        return route.fulfill({ json: handover.steps.find((step) => step.id === id) });
      }
      return route.fulfill({ json: {} });
    });

    await page.goto(`${base}/app/plano`);
    const section = page.locator('section.hv');
    await section.waitFor();
    await section.getByRole('heading', { name: 'Até a chave', level: 2 }).waitFor();
    await assertFits(page, `${width}px sem previsão`);

    // 1. Uma ação principal no cartão de abertura: informar a previsão.
    await section.getByRole('button', { name: 'Informar a previsão das chaves' }).click();
    const dateDialog = page.getByRole('dialog', { name: 'Previsão das chaves' });
    await dateDialog.waitFor();
    await assertFits(page, `${width}px diálogo da previsão`);
    await dateDialog.getByLabel('Mês').click();
    await page.getByRole('option').nth(Number(KEYS.month) - 1).click();
    await dateDialog.getByLabel('Ano').click();
    await page.getByRole('option', { name: KEYS.year, exact: true }).click();
    await dateDialog.getByRole('button', { name: 'Salvar previsão' }).click();
    await dateDialog.waitFor({ state: 'hidden' });
    assert.deepEqual(writes.at(-1), ['PUT', { keysExpectedOn: `${KEYS.year}-${KEYS.month}-15`, offPlan: true }]);

    // 2. Linha do tempo: mês atual destacado, mês da chave marcado.
    await section.getByRole('heading', { name: /Faltam 5 meses para a chave/ }).waitFor();
    await section.locator('.hv-month.is-current').waitFor();
    await section.locator('.hv-tag.is-keys').first().waitFor();
    await assertFits(page, `${width}px com a linha do tempo`);

    // 3. Marcar uma etapa como feita e desfazer.
    const firstStep = section.locator('.hv-step').first();
    await firstStep.getByRole('button', { name: 'Marcar como feita' }).click();
    await firstStep.getByRole('button', { name: 'Desfazer' }).waitFor();
    await assertFits(page, `${width}px etapa feita`);
    await firstStep.getByRole('button', { name: 'Desfazer' }).click();
    await firstStep.getByRole('button', { name: 'Marcar como feita' }).waitFor();
    assert.deepEqual(writes.slice(-2).map((write) => write[2]), [{ done: true }, { done: false }]);

    // 4. Mudar o mês de uma etapa.
    await firstStep.getByRole('button', { name: 'Mudar o mês' }).click();
    const moveDialog = page.getByRole('dialog', { name: 'Mudar o mês da etapa' });
    await moveDialog.waitFor();
    await assertFits(page, `${width}px mudar o mês`);
    await moveDialog.getByLabel('Mês').click();
    await page.getByRole('option').last().click();
    await moveDialog.getByRole('button', { name: 'Salvar mês' }).click();
    await moveDialog.waitFor({ state: 'hidden' });
    assert.equal(writes.at(-1)[0], 'PATCH');
    assert.match(writes.at(-1)[2].month, /^\d{4}-\d{2}$/);

    // 5. Etapa própria com título longo: quebra a linha, sem rolagem lateral.
    await section.getByRole('button', { name: 'Adicionar etapa' }).first().click();
    const addDialog = page.getByRole('dialog', { name: 'Nova etapa' });
    await addDialog.waitFor();
    await addDialog.getByLabel('O que precisa ser feito').fill('Pedir orçamento de cortinas blackout para todos os quartos');
    await assertFits(page, `${width}px nova etapa`);
    await addDialog.getByRole('button', { name: 'Adicionar etapa' }).click();
    await addDialog.waitFor({ state: 'hidden' });
    await section.getByText('Pedir orçamento de cortinas blackout para todos os quartos').waitFor();
    await assertFits(page, `${width}px com etapa própria`);

    // 6. Esconder e desfazer.
    const hideTarget = section.locator('.hv-step').first();
    await hideTarget.getByRole('button', { name: 'Esconder' }).click();
    await section.getByRole('button', { name: 'Desfazer' }).first().click();
    assert.deepEqual(writes.slice(-2).map((write) => write[2]), [{ hidden: true }, { hidden: false }]);
    await assertFits(page, `${width}px depois de esconder e desfazer`);

    console.log(`PASS: Até a chave cabe na tela e funciona em ${width}px.`);
    await page.close();
  }
} finally {
  await browser.close();
}
