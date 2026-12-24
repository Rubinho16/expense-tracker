// E2E: ver e mudar o tipo das transações; etiqueta e filtro na lista.
import { chromium } from 'playwright-core';
import { setFilter } from './e2e-helpers.mjs';

const APP = process.env.APP_URL ?? 'http://localhost:4173/';
const CHROME = process.env.CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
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
const goto = (h) => page.evaluate((x) => (location.hash = x), h);
const add = async (amount, cat, desc, type) => {
  await goto('/new');
  await page.waitForSelector('.amount-input');
  await page.fill('.amount-input', amount);
  if (type) await page.click(`.type-seg button:has-text("${type}")`);
  if (cat) await page.click(`.chips button.chip:has-text("${cat}")`);
  await page.fill('input[aria-label="Descrição (opcional)"]', desc);
  await page.click('button[type=submit]');
  await page.waitForSelector(`.tx-row:has-text("${desc}")`);
};

await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button:has-text("Criar 1")');
await page.waitForSelector('h1:has-text("Transações")');

// 1. O formulário mostra o tipo (Despesa por defeito) e o caso normal continua com 3 toques
await goto('/new');
await page.waitForSelector('.amount-input');
ok(await page.isVisible('.type-seg button.on:has-text("Despesa")'), 'nova transação: tipo Despesa por defeito');
await add('12,50', 'Supermercado', 'Compras', null);
await add('1500', 'Supermercado', 'Salário', 'Receita');
await add('300', null, 'Para a poupança', 'Transferência');
await add('250', null, 'ETF mensal', 'Investimento');
ok(true, 'transferência guardada sem categoria (não é obrigatória)');

// 2. A lista mostra o tipo
const row = async (d) => (await page.locator(`.tx-row:has-text("${d}")`).innerText()).replace(/\s+/g, ' ');
ok(!(await row('Compras')).includes('Despesa') && (await row('Compras')).includes('-12,50'), 'despesa: sem etiqueta, montante negativo');
ok(!(await row('Salário')).includes('Receita') && (await row('Salário')).includes('+1500,00') && (await page.locator('.tx-row:has-text("Salário") .amt-pos').count()) === 1, 'receita: sem etiqueta, +1500,00 a verde');
ok((await row('Para a poupança')).includes('Transferência') && (await row('Para a poupança')).includes('-300,00'), 'transferência: etiqueta e montante (saída)');
ok((await row('ETF mensal')).includes('Investimento') && (await row('ETF mensal')).includes('-250,00'), 'investimento: etiqueta 📈 Investimento e montante (saída)');

// 3. Ao abrir uma transação, o tipo está lá e pode ser mudado
await page.click('.tx-row:has-text("Salário")');
await page.waitForSelector('text=Editar transação');
ok(await page.isVisible('.type-seg button.on:has-text("Receita")'), 'abrir a receita: tipo Receita selecionado');
await page.click('.type-seg button:has-text("Despesa")');
await page.click('button[type=submit]');
await page.waitForSelector('.toast:has-text("Alterações guardadas")');
await page.waitForFunction(() => document.querySelector('.tx-row')?.closest('main')?.textContent?.includes('-1500,00'));
ok(!(await row('Salário')).includes('Receita'), 'mudar para Despesa: a etiqueta sai e o montante passa a negativo');

// 4. Filtro por tipo
await setFilter(page, 'types', 'Transferência');
ok((await page.locator('.tx-row').count()) === 1, 'filtro Transferência: 1');
await setFilter(page, 'types', 'Despesa');
ok((await page.locator('.tx-row').count()) === 2, 'filtro Despesa: 2');
ok((await page.innerText('.results')).includes('2 de 4'), 'contador "2 de 4"');
await setFilter(page, 'types', 'Investimento');
ok((await page.locator('.tx-row').count()) === 1, 'filtro Investimento: 1');
await setFilter(page, 'types');
await page.fill('input.search', 'transferência');
ok((await page.locator('.tx-row').count()) === 1, 'a pesquisa também encontra pelo tipo');

// 5. Mudar o tipo de várias de uma vez
await page.fill('input.search', '');
await setFilter(page, 'types', 'Despesa');
await page.click('button[aria-label="Selecionar várias"]');
await page.click('.selbar button:has-text("Selecionar todas (2)")');
await page.click('.selbar button:has-text("Tipo")');
await page.click('.sheet button:has-text("Investimento")');
await page.waitForSelector('.toast:has-text("Tipo alterado em 2 transações")');
await setFilter(page, 'types', 'Investimento');
await page.waitForFunction(() => document.querySelectorAll('.tx-row').length === 3, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.tx-row').count()) === 3, 'em lote: as 2 despesas passaram a Investimento (3 no filtro)');
const compras = (await page.locator('.tx-row:has-text("Compras")').innerText()).replace(/\s+/g, ' ');
ok(compras.includes('-12,50') && compras.includes('Investimento') && !compras.includes('Supermercado'), 'mantém a saída (-12,50) e fica sem categoria: ' + compras);
await page.click('.toast button:has-text("Desfazer")');
await setFilter(page, 'types', 'Despesa');
await page.waitForFunction(() => document.querySelectorAll('.tx-row').length === 2, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.tx-row').count()) === 2 && (await page.locator('.tx-row:has-text("Compras")').innerText()).includes('Supermercado'), 'Desfazer repõe o tipo e a categoria');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
