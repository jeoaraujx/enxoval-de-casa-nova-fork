// Meu condomínio no celular: tela sem condomínio, entrada pelo link de convite (código preenchido), página com
// indicações e compras em grupo, chips que rolam sem alargar a página e diálogos que cabem na tela. Também as
// Medidas da planta: cartão de abertura, compartilhar e copiar com um seletor por cômodo (cômodo trancado desativado).
// Precisa do app rodando (npm run dev) e de um navegador do Playwright instalado (npx playwright install chromium).
// Rodar: CONDO_UI_URL=http://localhost:3000 node tests/condo-ui.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const WIDTHS = [320, 375, 390, 414, 768];
const BASE = process.env.CONDO_UI_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chromium' });

/**
 * Nada sai da largura da tela; todo botão visível cabe inteiro nela e tem alvo de 44 px; nenhum elemento fixo
 * (além da barra inferior do app) cobre o conteúdo.
 */
async function assertFits(page, label, scope = 'main, [role=dialog]') {
  const report = await page.evaluate((selector) => {
    const width = innerWidth;
    const outside = [];
    const small = [];
    for (const root of document.querySelectorAll(selector)) {
      for (const element of root.querySelectorAll('button, a.button, input, select, textarea')) {
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        if (element.closest('.condo-chips, .condo-switch')) continue; // rolam dentro da faixa, de propósito
        if (box.left < -1 || box.right > width + 1) outside.push(`${element.tagName}.${element.className} ${Math.round(box.left)}..${Math.round(box.right)}`);
        if (element.matches('button, a.button') && box.height < 43.5) small.push(`${element.tagName} "${element.textContent?.trim().slice(0, 30)}" ${Math.round(box.height)}px`);
      }
      for (const field of root.querySelectorAll('input:not([type=checkbox]):not([type=radio]), select, textarea')) {
        const size = parseFloat(getComputedStyle(field).fontSize);
        if (size < 16) small.push(`campo ${field.id} com ${size}px`);
      }
    }
    const fixed = [...document.querySelectorAll('body *')].filter((element) => {
      const style = getComputedStyle(element);
      if (style.position !== 'fixed' || style.display === 'none' || style.visibility === 'hidden') return false;
      if (element.closest('.mobile-bottom-nav, [role=dialog], .dialog-layer, .dialog-backdrop, [data-radix-popper-content-wrapper]')) return false;
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight;
    }).map((element) => `${element.tagName}.${element.className}`);
    return { scroll: document.documentElement.scrollWidth <= width, outside, small, fixed };
  }, scope);
  assert.equal(report.scroll, true, `${label}: a página não rola para o lado`);
  assert.deepEqual(report.outside, [], `${label}: nada fica fora da tela`);
  assert.deepEqual(report.small, [], `${label}: alvos de 44 px e campos com 16 px`);
  assert.deepEqual(report.fixed.filter((name) => !/skip-link|consent|toast|sr-only/i.test(name)), [], `${label}: nada fixo novo cobrindo o conteúdo`);
}

const home = { id: 'home', name: 'Nossa casa nova', ownerId: 'owner', role: 'owner', discountCents: 0, moveDate: null, state: 'BA', city: null, spendingTier: 'equilibrado' };
const LONG = 'Residencial Jardim das Flores Torre Norte Edifício Mirante do Atlântico';
const detail = (overrides = {}) => ({
  condo: { id: 'c1', name: LONG, city: 'Salvador', state: 'BA', role: 'organizer', memberCount: 12, inviteCode: 'ABCDEF23' },
  me: { nickname: 'Ana do 302', block: null, unit: null },
  recommendations: [
    { id: 'r1', service: 'box', providerName: 'Vidraçaria Boa Vista Instalações e Reparos de Vidro Temperado', contact: '(71) 99876-5432', rating: 5,
      comment: 'Instalou o box em dois dias e deixou tudo limpo. Recomendo muito!', priceRange: '500_2000', createdAt: '2026-12-01T12:00:00Z',
      authorName: 'Bia', mine: false, hidden: false, averageRating: 4.5,
      endorsements: [{ id: 'e1', authorName: 'Vizinho(a)', rating: 4, comment: 'Fez o meu também.', createdAt: '2026-12-05T12:00:00Z', mine: false, hidden: false }] },
    { id: 'r2', service: 'armario', providerName: 'Marcenaria Sob Medida', contact: 'https://marcenaria.example.com/orcamento-com-um-endereco-bem-comprido', rating: 4,
      comment: '', priceRange: null, createdAt: '2026-11-20T12:00:00Z', authorName: 'Ana do 302', mine: true, hidden: false, averageRating: 4, endorsements: [] },
  ],
  lists: [
    { id: 'l1', title: 'Tela de proteção para as varandas de todos os apartamentos', description: 'Vamos pedir desconto juntos.', service: 'tela',
      interestCount: 7, interested: false, mine: false, closed: false, hidden: false, createdAt: '2026-12-02T12:00:00Z', authorName: 'Vizinho(a)' },
  ],
  ...overrides,
});

try {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 640 }, reducedMotion: 'reduce' });
    let member = false;
    let joinedWith = null;
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();
      if (url.pathname === '/api/bootstrap') return route.fulfill({ json: {
        user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true, emailVerified: true },
        enxovais: [home], activeEnxoval: home, members: [], categories: [], items: [],
      } });
      if (url.pathname === '/api/condos' && method === 'GET') return route.fulfill({ json: { condos: member ? [detail().condo] : [], maxCondos: 3 } });
      if (url.pathname === '/api/condos/join') {
        joinedWith = route.request().postDataJSON();
        member = true;
        return route.fulfill({ status: 201, json: detail() });
      }
      if (url.pathname === '/api/condos/c1') return route.fulfill({ json: detail() });
      if (url.pathname === '/api/condos/c1/lists/l1/interest') return route.fulfill({ json: { interestCount: 8, interested: true } });
      return route.fulfill({ json: {} });
    });

    // 1. Pelo link de convite: a tela abre com o código preenchido.
    await page.goto(`${BASE}/app/condominio?codigo=abcdef23`);
    const join = page.getByRole('dialog', { name: 'Entrar no condomínio' });
    await join.waitFor();
    assert.equal(await join.getByLabel('Código do condomínio').inputValue(), 'ABCD-EF23');
    await assertFits(page, `${width}px entrar`);
    await join.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.getByRole('heading', { name: LONG }).waitFor();
    assert.deepEqual(joinedWith, { code: 'ABCDEF23' });
    assert.ok(!page.url().includes('codigo='), 'o código sai da barra de endereço depois de usado');

    // 2. Página do condomínio: cartão de abertura, indicações e compras em grupo.
    await assertFits(page, `${width}px página`);
    assert.equal(await page.getByRole('button', { name: 'Adicionar item ou ambiente', exact: true }).isVisible().catch(() => false), false, 'sem o + do enxoval aqui');
    await page.getByRole('link', { name: '(71) 99876-5432' }).waitFor();
    assert.equal(await page.getByRole('link', { name: '(71) 99876-5432' }).getAttribute('href'), 'tel:+5571998765432');
    const chipsFit = await page.evaluate(() => {
      const chips = document.querySelector('.condo-chips');
      return !chips || chips.getBoundingClientRect().right <= innerWidth + 1;
    });
    assert.ok(chipsFit, `${width}px: a faixa de chips não passa da tela`);

    await page.getByRole('button', { name: 'Tenho interesse', exact: true }).click();
    await page.getByText('8').first().waitFor();

    // 3. Diálogos cabem na tela.
    await page.getByRole('button', { name: 'Chamar vizinhos' }).click();
    const invite = page.getByRole('dialog', { name: 'Chamar vizinhos' });
    await invite.waitFor();
    const whatsapp = await invite.getByRole('link', { name: /Enviar no WhatsApp/ }).getAttribute('href');
    assert.ok(whatsapp.startsWith('https://wa.me/?text='));
    assert.ok(decodeURIComponent(whatsapp).includes('ABCD-EF23'));
    await assertFits(page, `${width}px convite`);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Indicar prestador' }).click();
    const recommend = page.getByRole('dialog', { name: 'Indicar prestador' });
    await recommend.waitFor();
    assert.equal(await recommend.getByLabel('Telefone, site (https) ou @perfil').count(), 0, 'contato só depois da marca de autorização');
    await recommend.getByText('O prestador autorizou compartilhar este contato').click();
    await recommend.getByLabel('Telefone, site (https) ou @perfil').waitFor();
    await assertFits(page, `${width}px indicar`);
    await page.keyboard.press('Escape');

    console.log(`PASS: Meu condomínio cabe na tela em ${width}px (convite, página, chips e diálogos).`);
    await page.close();
  }

  // 4. Medidas da planta: cartão de abertura sem planta, compartilhar, lista limpa e copiar com seletor por cômodo.
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: width >= 768 ? 900 : 640 }, reducedMotion: 'reduce' });
    const categories = [
      { id: 'k1', name: 'Cozinha', sortOrder: 0 },
      { id: 'q1', name: 'Quarto do casal com closet e varanda gourmet', sortOrder: 1 },
      { id: 'b1', name: 'Banheiro', sortOrder: 2, locked: true },
    ];
    const spaces = [
      { id: 's1', categoryId: 'k1', kind: 'comodo', name: 'Cozinha', widthCm: 280, heightCm: 260, depthCm: 320, sortOrder: 0 },
      { id: 's2', categoryId: 'k1', kind: 'porta', name: 'Porta', widthCm: 80, heightCm: 210, depthCm: null, sortOrder: 1 },
    ];
    const plan = {
      id: 'p1', name: 'Final 03, 2 quartos, planta do lado do nascente com varanda maior', spaceCount: 3, authorName: 'Ana do 302', mine: true, hidden: false,
      createdAt: '2026-12-10T12:00:00Z',
      rooms: [
        { name: 'Cozinha', spaces: spaces.map(({ kind, name, widthCm, heightCm, depthCm }) => ({ kind, name, widthCm, heightCm, depthCm })) },
        { name: 'Banheiro social', spaces: [{ kind: 'nicho', name: 'Nicho do box', widthCm: 90, heightCm: 200, depthCm: 90 }] },
      ],
    };
    let plans = [];
    let shared = null;
    let copied = null;
    await page.route('**/api/**', (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();
      if (url.pathname === '/api/bootstrap') return route.fulfill({ json: {
        user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true, emailVerified: true },
        enxovais: [home], activeEnxoval: home, members: [], categories, items: [], roomSlots: { limit: 2, open: 2, free: 0 },
      } });
      if (url.pathname === '/api/enxovais/home/fit') return route.fulfill({ json: { spaces, measurements: [] } });
      if (url.pathname === '/api/condos' && method === 'GET') return route.fulfill({ json: { condos: [detail().condo], maxCondos: 3 } });
      if (url.pathname === '/api/condos/c1') return route.fulfill({ json: detail() });
      if (url.pathname === '/api/condos/c1/floor-plans' && method === 'GET') return route.fulfill({ json: { plans, maxPlans: 20, maxPerAuthor: 3 } });
      if (url.pathname === '/api/condos/c1/floor-plans' && method === 'POST') {
        shared = route.request().postDataJSON();
        plans = [plan];
        return route.fulfill({ status: 201, json: { plans, maxPlans: 20, maxPerAuthor: 3 } });
      }
      if (url.pathname === '/api/condos/c1/floor-plans/p1/copy') {
        copied = route.request().postDataJSON();
        return route.fulfill({ json: { results: [], added: 2, skipped: 1 } });
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(`${BASE}/app/condominio`);
    await page.getByRole('heading', { name: 'Compartilhe as medidas da sua planta' }).waitFor();
    await assertFits(page, `${width}px planta vazia`);

    await page.getByRole('button', { name: 'Compartilhar minhas medidas', exact: true }).click();
    const share = page.getByRole('dialog', { name: 'Compartilhar medidas da planta' });
    await share.waitFor();
    await share.getByLabel('Nome da planta').fill('Final 03, 2 quartos');
    await share.getByText('Porta 80 × 210 cm', { exact: false }).waitFor();
    await assertFits(page, `${width}px compartilhar planta`);
    await share.getByRole('button', { name: 'Compartilhar planta', exact: true }).click();
    await share.waitFor({ state: 'hidden' });
    assert.equal(shared.name, 'Final 03, 2 quartos');
    assert.deepEqual(shared.rooms.map((room) => room.name), ['Cozinha'], 'só cômodos com medidas');
    assert.ok(!JSON.stringify(shared).includes('"id"'), 'sem ids do enxoval na planta');

    await page.getByRole('heading', { name: plan.name }).waitFor();
    await assertFits(page, `${width}px lista de plantas`);
    await page.getByRole('button', { name: 'Copiar para o meu enxoval', exact: true }).click();
    const copy = page.getByRole('dialog', { name: 'Copiar medidas da planta' });
    await copy.waitFor();
    assert.equal(await copy.getByLabel(/^Cozinha/).inputValue(), 'k1', 'sugestão pelo nome do cômodo');
    assert.equal(await copy.getByLabel(/^Banheiro social/).inputValue(), '', 'sem sugestão: não copiar');
    assert.equal(await copy.getByRole('option', { name: 'Banheiro (trancado)' }).isDisabled(), true, 'cômodo trancado não recebe');
    await copy.getByRole('button', { name: 'Abrir todos os cômodos', exact: true }).waitFor();
    await assertFits(page, `${width}px copiar planta`);
    await copy.getByRole('button', { name: 'Copiar 1 cômodo', exact: true }).click();
    await copy.waitFor({ state: 'hidden' });
    assert.deepEqual(copied, { enxovalId: 'home', targets: [{ room: 0, categoryId: 'k1' }] });
    await page.getByText('2 medidas copiadas para o seu enxoval.', { exact: false }).waitFor();
    console.log(`PASS: Medidas da planta cabem na tela em ${width}px (abertura, compartilhar, lista e copiar).`);
    await page.close();
  }

  // 5. Sem condomínio: cartão de abertura com uma ação principal.
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/bootstrap') return route.fulfill({ json: {
      user: { id: 'owner', name: 'Ana', email: 'ana@example.invalid', plan: 'free', isGuest: false, onboardingCompleted: true, emailVerified: true },
      enxovais: [home], activeEnxoval: home, members: [], categories: [], items: [],
    } });
    if (path === '/api/condos') return route.fulfill({ json: { condos: [], maxCondos: 3 } });
    return route.fulfill({ json: {} });
  });
  await page.goto(`${BASE}/app/condominio`);
  await page.getByRole('heading', { name: 'Junte os vizinhos do seu prédio' }).waitFor();
  await page.getByRole('button', { name: 'Criar a página do meu condomínio' }).waitFor();
  await page.getByRole('button', { name: 'Entrar com um código' }).waitFor();
  await assertFits(page, '320px sem condomínio');
  await page.getByRole('button', { name: 'Criar a página do meu condomínio' }).click();
  await page.getByRole('dialog', { name: 'Criar a página do condomínio' }).waitFor();
  await assertFits(page, '320px criar');
  console.log('PASS: sem condomínio, convite para criar ou entrar.');
  await page.close();
} finally {
  await browser.close();
}
