// E2E da seleção múltipla, filtros e apagar em lote. Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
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
const selbar = async () => (await page.innerText('.selbar')).replace(/\s+/g, ' ');

// Preparação: 15 transações importadas, 4 de Mercadona em "Supermercado"
await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button.chip:has-text("Casa")');
await page.click('button:has-text("Criar 2")');
await page.click('button:has-text("Importar CSV")');
await page.setInputFiles('input[type=file]', FIXTURE);
await page.waitForSelector('.counters');
await page.locator('.vrow:has-text("Mercadona") .pill.cat').first().click();
await page.click('.sheet button.chip:has-text("Supermercado")');
await page.click('.sheet button:has-text("Aplicar")');
await page.click('.vfooter .btn.primary');
await page.click('.sheet button:has-text("Importar e classificar depois")');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');
ok((await rows()) === 15, '15 transações na lista');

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
await page.click('.selbar button:has-text("Cancelar")');
ok(!(await page.isVisible('.selbar')) && (await page.locator('.tx-row.sel').count()) === 0, 'Cancelar limpa a seleção');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
