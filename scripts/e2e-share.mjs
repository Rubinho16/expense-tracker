// E2E: a tua parte (Fase C). Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
import { afterUpload, answerDups, closeEditor } from './e2e-helpers.mjs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
const row = async (d) => (await page.locator(`.tx-row:has-text("${d}")`).first().innerText()).replace(/\s+/g, ' ');

await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button:has-text("Criar 1")');
await page.waitForSelector('h1:has-text("Transações")');

// 1. Contas: pessoal (100%) e partilhada (50%, perguntar as entradas)
await goto('/accounts');
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Nome") input', 'Pessoal');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Nome") input', 'Casal');
await page.click('.sheet .share-input button:has-text("50%")');
await page.selectOption('.sheet select:near(:text("O dinheiro que entra"))', 'ask');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await page.innerText('.cat-tree')).includes('a tua parte: 50%'), 'conta Casal com a tua parte 50%');

// 2. Registo manual na conta partilhada: escreve-se o total, conta metade
await goto('/new');
await page.waitForSelector('.acc-btn');
ok(!(await page.isVisible('.share-input')), 'conta pessoal: o registo normal não mostra a parte');
await page.click('.acc-btn');
await page.click('.sheet .row-btn:has-text("Casal")');
await page.fill('.amount-input', '40');
ok(await page.isVisible('.share-input .btn.on:has-text("50%")'), 'conta Casal: parte 50% por defeito');
ok((await page.innerText('.share-box')).includes('Conta para ti: 20,00'), 'mostra "Conta para ti: 20,00 €"');
await page.click('.chips button.chip:has-text("Supermercado")');
await page.fill('input[aria-label="Descrição (opcional)"]', 'Jantar');
await page.click('button[type=submit]');
await page.waitForSelector('.tx-row:has-text("Jantar")');
ok((await row('Jantar')).includes('-20,00') && !(await row('Jantar')).includes('40'), 'a lista mostra só a tua parte (-20,00), sem etiqueta: ' + (await row('Jantar')));

// 3. Abrir a transação: total e parte; mudar para 100%
await page.click('.tx-row:has-text("Jantar")');
await page.waitForSelector('text=Editar transação');
ok((await page.inputValue('.amount-input')) === '40', 'ao abrir, o montante é o total (40)');
await page.click('.share-input button:has-text("100%")');
await page.click('button[type=submit]');
await page.waitForSelector('.toast:has-text("Alterações guardadas")');
await page.waitForFunction(() => document.querySelector('.tx-row')?.textContent?.includes('-40,00'), null, { timeout: 5000 }).catch(() => {});
ok((await row('Jantar')).includes('-40,00'), 'mudar para 100%: a lista mostra -40,00');

// 4. Importar para a conta partilhada: metade nas despesas; as entradas são perguntadas
const csvPath = join(tmpdir(), 'e2e-casal.csv');
writeFileSync(
  csvPath,
  'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
    'Card Payment,Current,2026-11-02 10:00:00,2026-11-03 10:00:00,Mercadona,-50.00,0.00,EUR,COMPLETED,950.00\n' +
    'Transfer,Current,2026-11-03 10:00:00,2026-11-03 10:00:05,Eu Mesmo,500.00,0.00,EUR,COMPLETED,1450.00\n' +
    'Transfer,Current,2026-11-04 10:00:00,2026-11-04 10:00:05,A Outra Pessoa,500.00,0.00,EUR,COMPLETED,1950.00\n',
);
await goto('/import');
await page.setInputFiles('input[type=file]', csvPath);
await page.waitForSelector('text=Para que conta é este ficheiro?');
await page.click('.acc-list .row-btn:has-text("Casal")');
await page.click('button:has-text("Continuar")');
await page.waitForSelector('.counters');
await answerDups(page);
ok((await page.locator('.vrow:has-text("Mercadona")').innerText()).includes('-25,00') && (await page.locator('.vrow:has-text("Mercadona")').innerText()).includes('de -50,00'), 'na validação: -25,00 (de -50,00)');
const ask = await page.innerText('.incoming-ask');
ok(ask.includes('Entrou dinheiro nesta conta em 2 linhas') && ask.includes('Eu Mesmo') && ask.includes('A Outra Pessoa'), 'pergunta sobre as 2 entradas');
ok(!(await page.locator('.vrow:has-text("Eu Mesmo") .pill.validate').isEnabled()), 'as entradas não podem ser validadas antes de responder');
const first = page.locator('.incoming-row:has-text("Eu Mesmo")');
ok((await first.locator('select').first().inputValue()) === 'transfer', 'sugere "Transferência"');
await first.locator('select').nth(1).selectOption({ label: 'De 🏦 Pessoal' });
await page.click('.incoming-ask button:has-text("Aplicar")');
ok(!(await page.isVisible('.incoming-ask')), 'respondido: a pergunta desaparece');
ok((await page.locator('.vrow:has-text("Eu Mesmo")').innerText()).includes('500,00'), 'a transferência mostra o montante inteiro (500,00)');
await page.locator('.vrow:has-text("Mercadona") .pill.cat').click();
await page.click('.sheet button.chip:has-text("Supermercado")');
await closeEditor(page);
await page.click('.vfooter .btn.primary:has-text("Validar todas as classificadas (3)")');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row:has-text("Mercadona")');
ok((await row('Mercadona')).includes('-25,00'), 'na lista: Mercadona -25,00');
ok((await row('Eu Mesmo')).includes('Transferência') && (await row('Eu Mesmo')).includes('500,00'), 'na lista: a contribuição é uma transferência de 500,00');

// 5. Mudar a parte da conta, aplicando às transações existentes
await goto('/accounts');
await page.locator('.cat-tree .row:has-text("Casal") button[aria-label="Editar"]').click();
await page.fill('.sheet .share-input .pct input', '60');
ok(await page.isVisible('.sheet .switch:has-text("Aplicar também às 4 transações")'), 'oferece aplicar a nova parte às 4 transações existentes da conta');
await page.click('.sheet .switch:has-text("Aplicar também")');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
await goto('/');
await page.waitForSelector('.tx-row:has-text("Mercadona")');
await page.waitForFunction(() => document.body.textContent.includes('-30,00'), null, { timeout: 5000 }).catch(() => {});
ok((await row('Mercadona')).includes('-30,00'), 'com 60%: Mercadona -30,00');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
