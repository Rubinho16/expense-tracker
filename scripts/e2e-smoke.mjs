// Teste ponta a ponta de fumo. Requer `npm run build` + `npx vite preview --port 4173` a correr.
// Usa o Chrome instalado (sem descarregar browsers).
import { chromium } from 'playwright-core';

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

await page.goto(APP);
await page.waitForSelector('text=Vamos criar as tuas categorias');
ok(true, 'ecrã de primeiro arranque');

await page.click('button.chip:has-text("Supermercado")');
await page.click('button.chip:has-text("Transportes")');
await page.click('button:has-text("Criar 2 categorias")');
await page.waitForSelector('h1:has-text("Transações")');
ok(true, 'categorias criadas e lista aberta');

// Registo: + -> montante -> categoria -> guardar
await page.click('button.fab');
await page.waitForSelector('.amount-input');
ok(await page.evaluate(() => document.activeElement?.classList.contains('amount-input')), 'foco no montante');
ok((await page.textContent('.currency-btn')).includes('EUR'), 'moeda EUR por defeito');
await page.keyboard.type('12,5');
await page.click('button.chip:has-text("Supermercado")');
await page.click('button[type=submit]');
await page.waitForSelector('.tx-row');
ok((await page.textContent('.tx-row')).includes('12,50'), 'despesa de 12,50 € na lista');
ok((await page.textContent('.toast')).includes('Desfazer'), 'toast com Desfazer');

// Desfazer
await page.click('.toast button');
await page.waitForSelector('text=Ainda não há transações');
ok(true, 'Desfazer remove a transação');

// Segunda despesa em HUF + guardar e adicionar outra
await page.click('button.fab');
await page.waitForSelector('.amount-input');
await page.keyboard.type('8450');
await page.click('.currency-btn');
await page.fill('input[placeholder="Pesquisar moeda"]', 'huf');
await page.click('.row-btn:has-text("HUF")');
ok((await page.textContent('.currency-btn')).includes('HUF'), 'moeda mudada para HUF');
await page.click('button.chip:has-text("Transportes")');
await page.click('button:has-text("Guardar e adicionar outra")');
await page.waitForSelector('.toast:has-text("Despesa guardada")');
ok((await page.textContent('.currency-btn')).includes('EUR'), 'a transação seguinte volta a EUR');
ok((await page.inputValue('.amount-input')) === '', 'formulário limpo');

// Validação
await page.click('button[type=submit]');
ok(await page.isVisible('.error-list'), 'validação mostra erros');
await page.click('button[aria-label="Voltar"]');
await page.waitForSelector('.tx-row');
const row = await page.textContent('.tx-row');
ok(row.includes('HUF') || row.includes('Ft'), 'linha HUF na lista: ' + row.replace(/\s+/g, ' '));

// Editar e apagar
await page.click('.tx-row');
await page.waitForSelector('text=Editar transação');
await page.fill('input[aria-label="Descrição (opcional)"]', 'Lidl Budapest');
await page.click('button[type=submit]');
await page.waitForSelector('.tx-row');
ok((await page.textContent('.tx-row')).includes('Lidl Budapest'), 'edição guardada');
await page.fill('input.search', 'xyz');
ok(await page.isVisible('text=Nenhuma transação encontrada'), 'pesquisa sem resultados');
await page.fill('input.search', 'lidl');
ok(await page.isVisible('.tx-row'), 'pesquisa encontra');
await page.fill('input.search', '');
// Sugestões de descrição: escrever as primeiras letras mostra as já usadas; tocar escolhe
await page.click('button.fab');
await page.waitForSelector('.amount-input');
await page.keyboard.type('3');
await page.click('input[aria-label="Descrição (opcional)"]');
await page.keyboard.type('li');
await page.waitForSelector('.suggest button:has-text("Lidl Budapest")');
ok((await page.locator('.suggest button').count()) === 1, 'escrever "li" sugere "Lidl Budapest"');
await page.click('.suggest button:has-text("Lidl Budapest")');
ok((await page.inputValue('input[aria-label="Descrição (opcional)"]')) === 'Lidl Budapest', 'tocar na sugestão preenche a descrição');
ok(!(await page.isVisible('.suggest')), 'depois de escolher, a lista fecha');
ok(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Descrição (opcional)'), 'o campo continua com o foco (teclado aberto)');
await page.fill('input[aria-label="Descrição (opcional)"]', 'xq');
ok(!(await page.isVisible('.suggest')), 'sem descrições começadas por "xq": sem lista');
await page.click('button[aria-label="Voltar"]');
await page.waitForSelector('.tx-row');

// Ditado: sem suporte -> sem botão (Chrome headless pode ter a API; apenas reporta)
await page.click('.tx-row');
await page.waitForSelector('text=Editar transação');
console.log('info  botão de ditado visível:', await page.isVisible('.mic-btn'));
await page.click('button:has-text("Apagar")');
await page.waitForSelector('.sheet:has-text("Tens a certeza?")');
ok((await page.innerText('.sheet')).includes('Vais apagar a transação "Lidl Budapest"'), 'pergunta "Tens a certeza?" antes de apagar');
await page.click('.sheet button:has-text("Cancelar")');
ok(await page.isVisible('text=Editar transação'), 'Cancelar não apaga');
await page.click('button:has-text("Apagar")');
await page.click('.sheet .confirm-yes');
await page.waitForSelector('text=Ainda não há transações');
ok(true, 'apagar funciona');

// Manifest + service worker
const manifest = await page.evaluate(async () => (await fetch('manifest.webmanifest')).json());
ok(manifest.display === 'standalone' && manifest.icons.length >= 2, 'manifest válido');
await page.evaluate(() => navigator.serviceWorker.ready);
ok(true, 'service worker ativo');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
