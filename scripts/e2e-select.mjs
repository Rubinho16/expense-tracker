// E2E da seleção múltipla, filtros e apagar em lote. Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
import { afterUpload, answerDups, closeEditor } from './e2e-helpers.mjs';
import { fileURLToPath } from 'node:url';

const APP = process.env.APP_URL ?? 'http://localhost:4173/';
const CHROME = process.env.CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const FIXTURE = fileURLToPath(new URL('../fixtures/revolut-exemplo-testes.csv', import.meta.url));

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-PT', hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && problems.push('console: ' + m.text()));
const ok = (cond, msg) => {
  if (!cond) problems.push('FALHOU: ' + msg);
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
};
const rows = () => page.locator('.tx-row').count();
const selbar = async () => (await page.innerText('.screen-head h1')).replace(/\s+/g, ' ');

// Preparação: 15 transações importadas, 4 de Mercadona em "Supermercado"
await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button.chip:has-text("Casa")');
await page.click('button.chip:has-text("Lazer")');
await page.click('button:has-text("Criar 3")');
await page.click('button:has-text("Importar CSV")');
await page.setInputFiles('input[type=file]', FIXTURE);
await afterUpload(page);
await page.locator('.vrow:has-text("Mercadona") .pill.cat').first().click();
await page.click('.sheet button.chip:has-text("Supermercado")');
await closeEditor(page);
await page.click('.sheet button:has-text("Aplicar")');
// o resto vai para "Lazer" e valida-se tudo; depois conclui-se a importação
await page.click('.counter:has-text("por classificar")');
await page.check('.selectall input');
await page.click('.bulkbar button:has-text("Categoria")');
await page.click('.sheet button.chip:has-text("Lazer")');
await closeEditor(page);
await page.click('.counter:has-text("linhas")');
await page.click('.vfooter .btn.primary');
await page.waitForSelector('.vfooter .btn.primary:has-text("Concluir importação")');
await page.click('.vfooter .btn.primary');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');
ok((await rows()) === 15, '15 transações na lista');
// o convite para criar contas pode ser fechado (aqui, para as linhas ficarem longe da barra de ações)
await page.click('.acc-intro button:has-text("Agora não")');
await page.waitForFunction(() => !document.querySelector('.acc-intro'));

// Filtro por categoria
await page.selectOption('.cat-filter', { label: '🛒 Supermercado' });
ok((await rows()) === 4, 'filtro por categoria Supermercado: 4 transações');
ok((await page.innerText('.results')).includes('4 de 15'), 'contador "4 de 15 transações"');

// Filtro por descrição (combinado com a categoria)
await page.fill('input.search', 'lidl');
ok((await page.isVisible('text=Nenhuma transação encontrada')), 'categoria + descrição "lidl" = nenhuma');
await page.selectOption('.cat-filter', '');
ok((await rows()) === 1, 'descrição "lidl" sozinha: 1 transação');
await page.fill('input.search', '');
ok((await rows()) === 15, 'limpar filtros volta às 15');

// Modo de seleção
await page.click('button[aria-label="Selecionar várias"]');
await page.waitForSelector('.selbar');
await page.locator('.tx-row').first().click();
ok((await selbar()).includes('1 selecionadas'), 'tocar numa linha seleciona-a (sem abrir a edição)');
ok(await page.isVisible('.tx-row.sel'), 'linha marcada como selecionada');

// Selecionar todas (de um filtro) e apagar
await page.click('.selbar button:has-text("Limpar")');
await page.selectOption('.cat-filter', { label: '🛒 Supermercado' });
await page.click('.selbar button:has-text("Selecionar todas (4)")');
ok((await selbar()).includes('4 selecionadas'), 'selecionar todas do filtro: 4 selecionadas');
await page.selectOption('.cat-filter', '');
ok((await selbar()).includes('4 selecionadas'), 'a seleção mantém-se ao mudar o filtro');
await page.selectOption('.cat-filter', { label: '🏠 Casa' });
ok((await selbar()).includes('0 selecionadas'), 'o que está escondido pelos filtros não conta como selecionado');
await page.selectOption('.cat-filter', { label: '🛒 Supermercado' });
await page.click('.selbar button:has-text("Apagar (4)")');
await page.waitForSelector('.sheet:has-text("Apagar 4 transações?")');
await page.click('.sheet .btn.danger');
await page.waitForSelector('.toast:has-text("4 transações apagadas")');
ok(true, 'apagadas 4 transações com toast');
ok(!(await page.isVisible('.selbar')), 'sai do modo de seleção depois de apagar');
await page.selectOption('.cat-filter', '');
ok((await rows()) === 11, 'restam 11 transações');

// Desfazer
await page.click('.toast button:has-text("Desfazer")');
await page.waitForFunction(() => document.querySelectorAll('.tx-row').length === 15);
ok(true, 'Desfazer repõe as 4 transações (15)');

// Selecionar todas sem filtros
await page.click('button[aria-label="Selecionar várias"]');
await page.click('.selbar button:has-text("Selecionar todas (15)")');
ok((await selbar()).includes('15 selecionadas'), 'selecionar todas (15)');
await page.click('.screen-head button:has-text("Cancelar")');
ok(!(await page.isVisible('.selbar')) && (await page.locator('.tx-row.sel').count()) === 0, 'Cancelar limpa a seleção');


// ── Gesto: manter premido + arrastar (eventos de toque reais) ──
const cdp = await ctx.newCDPSession(page);
const center = async (i) => {
  const b = await page.locator('.tx-row').nth(i).boundingBox();
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
};
const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
await page.evaluate(() => window.scrollTo(0, 0));
ok(!(await page.isVisible('.selbar')), 'fora do modo de seleção');
const p1 = await center(1);
await touch('touchStart', p1);
await page.waitForTimeout(700);
ok(await page.isVisible('.selbar'), 'manter premido entra no modo de seleção (sem carregar no botão)');
ok((await selbar()).includes('1 selecionadas'), 'seleciona a linha premida');
const p1b = await center(1);
ok(Math.abs(p1b.y - p1.y) < 2, 'a lista não se mexeu ao entrar no modo de seleção');
const p3 = await center(3);
for (let k = 1; k <= 6; k++) await touch('touchMove', { x: p1.x, y: Math.round(p1.y + ((p3.y - p1.y) * k) / 6) });
ok((await selbar()).includes('3 selecionadas'), 'arrastar para baixo seleciona o intervalo (3)');
await touch('touchMove', await center(2));
ok((await selbar()).includes('2 selecionadas'), 'arrastar de volta para cima encolhe o intervalo (2)');
await touch('touchEnd');
await page.waitForTimeout(150);
ok((await selbar()).includes('2 selecionadas'), 'levantar o dedo mantém a seleção (sem clique fantasma)');
ok((await page.locator('.tx-row.sel').count()) === 2, '2 linhas marcadas');
await page.waitForTimeout(450);
await page.locator('.tx-row').nth(5).tap();
ok((await selbar()).includes('3 selecionadas'), 'tocar noutra linha junta-a à seleção');
ok(!(await page.isVisible('.hint')), 'a dica desaparece depois do primeiro gesto');
await page.click('.screen-head button:has-text("Cancelar")');

// ── Arrastar até ao fundo: a lista desliza sozinha e continua a selecionar por baixo da barra ──
await page.evaluate(() => window.scrollTo(0, 0));
const q0 = await center(0);
await touch('touchStart', q0);
await page.waitForTimeout(700);
for (let k = 1; k <= 8; k++) await touch('touchMove', { x: q0.x, y: Math.round(q0.y + ((790 - q0.y) * k) / 8) });
await page.waitForTimeout(2500); // dedo parado junto à barra: deslize automático
await touch('touchEnd');
const scrolled = await page.evaluate(() => window.scrollY);
const nSel = Number((await selbar()).match(/\d+/)[0]);
ok(scrolled > 100, 'a lista deslizou sozinha (scrollY=' + scrolled + ')');
ok(nSel >= 13, 'a seleção acompanhou o deslize (' + nSel + ' de 15)');
await page.click('.screen-head button:has-text("Cancelar")');

// ── Mudar a categoria de várias de uma vez ──
await page.fill('input.search', 'mercadona');
await page.click('button[aria-label="Selecionar várias"]');
await page.click('.selbar button:has-text("Selecionar todas (4)")');
await page.click('.selbar button:has-text("Categoria")');
await page.click('.sheet button.chip:has-text("Casa")');
await closeEditor(page);
await page.waitForSelector('.toast:has-text("Categoria alterada em 4 transações")');
ok(!(await page.isVisible('.selbar')), 'categoria alterada em 4 transações');
await page.fill('input.search', '');
await page.selectOption('.cat-filter', { label: '🏠 Casa' });
ok((await rows()) === 4, 'as 4 passaram para Casa');
await page.click('.toast button:has-text("Desfazer")');
await page.waitForFunction(() => document.querySelectorAll('.tx-row').length === 0);
await page.selectOption('.cat-filter', { label: '🛒 Supermercado' });
ok((await rows()) === 4, 'Desfazer devolveu as 4 a Supermercado');
await page.evaluate(() => (location.hash = '/rules'));
await page.waitForSelector('h1:has-text("Regras aprendidas")');
await page.fill('input.search', 'mercadona');
const ruleBefore = await page.innerText('.list');
ok(ruleBefore.includes('Supermercado') && ruleBefore.includes('4× confirmada · 0 correções'), 'Desfazer repôs também a regra: ' + ruleBefore.replace(/\s+/g, ' '));

await page.evaluate(() => (location.hash = '/'));
await page.waitForSelector('.tx-row');
await page.fill('input.search', 'mercadona');
await page.click('button[aria-label="Selecionar várias"]');
await page.click('.selbar button:has-text("Selecionar todas (4)")');
await page.click('.selbar button:has-text("Categoria")');
await page.click('.sheet button.chip:has-text("Casa")');
await closeEditor(page);
await page.waitForSelector('.toast:has-text("Categoria alterada")');
await page.evaluate(() => (location.hash = '/rules'));
await page.waitForSelector('h1:has-text("Regras aprendidas")');
await page.fill('input.search', 'mercadona');
const ruleAfter = await page.innerText('.list');
ok(ruleAfter.includes('Casa') && ruleAfter.includes('1 correções'), 'a mudança em lote ensinou a regra (MERCADONA → Casa): ' + ruleAfter.replace(/\s+/g, ' '));

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
