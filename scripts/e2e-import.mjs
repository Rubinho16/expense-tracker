// E2E da importação de CSV (validação linha a linha). Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
import { afterUpload, answerDups, closeEditor } from './e2e-helpers.mjs';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
const counters = async () => (await page.locator('.counters').innerText()).replace(/\s+/g, ' ');
const upload = async (file = FIXTURE) => {
  await page.click('button:has-text("Importar CSV")');
  await page.waitForSelector('input[type=file]', { state: 'attached' });
  await page.setInputFiles('input[type=file]', file);
  await afterUpload(page);
};
const txRows = () => page.locator('.tx-row').count();
const toast = async () => (await page.locator('.toast').innerText()).replace(/\s+/g, ' ');

await page.goto(APP);
await page.waitForSelector('text=Vamos criar as tuas categorias');
for (const c of ['Supermercado', 'Casa', 'Lazer']) await page.click(`button.chip:has-text("${c}")`);
await page.click('button:has-text("Criar 3 categorias")');
await page.waitForSelector('h1:has-text("Transações")');

// 1. Importar: nada vai para a lista geral
await upload();
let c = await counters();
ok(c.includes('17 linhas') && c.includes('3 alta') && c.includes('12 por classificar'), 'resumo inicial: ' + c);
ok((await page.innerText('.vaccept')).includes('12 linhas por classificar (ficam em stand-by)'), 'aviso de que as 12 ficam em stand-by');
ok((await page.innerText('.vfooter .btn.primary')).includes('Validar todas as classificadas (3)'), 'botão "Validar todas as classificadas (3)"');
ok(await page.locator('.vrow:has-text("Mercadona") .pill.validate').first().isDisabled(), 'Validar desativado numa linha sem categoria');
ok(!(await page.locator('.vrow:has-text("Top-up") .pill.validate').isDisabled()), 'Validar ativo numa transferência (Topup)');

// 2. Classificar uma Mercadona + aplicar às semelhantes, depois validar só essa linha
await page.locator('.vrow:has-text("Mercadona") .pill.cat').first().click();
await page.click('.sheet button.chip:has-text("Supermercado")');
await closeEditor(page);
await page.waitForSelector('text=Aplicar Supermercado às outras 3 linhas de MERCADONA?');
await page.click('.sheet button:has-text("Aplicar")');
c = await counters();
ok(c.includes('8 por classificar'), 'após aplicar: 8 por classificar: ' + c);
await page.locator('.vrow:has-text("Mercadona") .pill.validate').first().click();
await page.waitForSelector('.toast:has-text("validad")');
await page.waitForSelector('.sheet:has-text("Transações semelhantes")');
ok((await page.innerText('.sheet')).includes('Validar também as outras 3 transações de "MERCADONA" como Supermercado?'), 'pergunta se valida as 3 semelhantes');
await page.click('.sheet button:has-text("Só esta")');
ok((await toast()).includes('1 validada · 8 ficam em stand-by'), 'toast: ' + (await toast()));
c = await counters();
ok(c.includes('16 linhas') && c.includes('✔ 1 validadas'), 'a linha validada saiu da importação: ' + c);

// 3. Sair: a lista geral só tem a transação validada; o resto fica na importação
await page.click('button[aria-label^="Sair"]');
await page.waitForSelector('.pending');
ok((await txRows()) === 1, 'lista geral: só 1 transação (a validada)');
ok((await page.innerText('.pending')).includes('16 por validar'), 'aviso "16 por validar"');
ok(!(await page.isVisible('.uncat-btn')), 'sem transações por classificar na lista geral (o stand-by fica na importação)');

// 4. Recarregar a app e continuar: o rascunho mantém tudo
await page.reload();
await page.waitForSelector('.pending');
await page.click('.pending button:has-text("Continuar")');
await page.waitForSelector('.counters');
c = await counters();
ok(c.includes('16 linhas') && c.includes('✔ 1 validadas') && c.includes('8 por classificar'), 'depois de recarregar o rascunho está igual: ' + c);

// 5. Seleção múltipla: classificar o resto como "Casa" e validar as selecionadas
await page.click('.counter:has-text("por classificar")');
await page.check('.selectall input');
await page.click('.bulkbar button:has-text("Categoria")');
await page.click('.sheet button.chip:has-text("Casa")');
await closeEditor(page);
c = await counters();
ok(c.includes('0 por classificar'), 'nenhuma por classificar: ' + c);
await page.click('.counter:has-text("linhas")');
await page.locator('.vrow:has-text("Ikea") .v-check').check();
await page.locator('.vrow:has-text("Warner") .v-check').check();
await page.click('.bulkbar button:has-text("Validar (2)")');
await page.waitForSelector('.toast:has-text("2 validadas")');
ok(true, 'validar as 2 selecionadas (Ikea e Warner Bros)');
c = await counters();
ok(c.includes('14 linhas') && c.includes('✔ 3 validadas'), '3 validadas no total: ' + c);

// 6. Validar todas as classificadas
const allBtn = await page.innerText('.vfooter .btn.primary');
ok(allBtn.includes('Validar todas as classificadas (12)'), 'botão com as 12 restantes: ' + allBtn.replace(/\s+/g, ' '));
await page.click('.vfooter .btn.primary');
await page.waitForSelector('.toast:has-text("12 validadas")');
c = await counters();
ok(c.includes('2 linhas') && c.includes('✔ 15 validadas'), 'sobram só as 2 ignoradas: ' + c);
ok((await page.innerText('.vfooter .btn.primary')).includes('Concluir importação'), 'botão passa a "Concluir importação"');

// 7. Concluir
await page.click('.vfooter .btn.primary');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
const doneText = await page.innerText('.sheet');
console.log('info  ' + doneText.replace(/\s+/g, ' '));
ok(doneText.includes('15 transações importadas') && doneText.includes('0 duplicadas ignoradas') && doneText.includes('9 regras novas'), 'resumo: 15 importadas, 0 duplicadas, 9 regras novas');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');
ok((await txRows()) === 15, '15 transações na lista geral');
ok(!(await page.isVisible('.pending')), 'sem rascunho pendente');
const days = await page.locator('.day-title').allInnerTexts();
ok(days.some((d) => /31 de outubro/i.test(d)) && !days.some((d) => /1 de novembro/i.test(d)), 'datas por Started Date: ' + days.slice(-2).join(' / '));

// 8. Mesma importação outra vez: tudo duplicado; descartar
await upload();
c = await counters();
ok(c.includes('15 duplicadas'), 'segunda importação: 15 duplicadas: ' + c);
await page.click('.vfooter button:has-text("Descartar restantes")');
await page.click('.sheet button:has-text("Descartar restantes")');
await page.waitForSelector('.tx-row');
ok((await txRows()) === 15 && !(await page.isVisible('.pending')), 'descartar não altera as 15 transações');

// 9. Regras
await page.click('button[aria-label="Definições"]');
await page.click('button:has-text("Regras aprendidas")');
await page.waitForSelector('.list .tx-row');
ok((await page.locator('.list .tx-row').count()) === 9, '9 regras na lista');
await page.fill('input.search', 'mercadona');
ok((await page.innerText('.list')).includes('4× confirmada'), 'regra MERCADONA confirmada 4×');

// 10. Stand-by: validar só o que está pronto; o resto continua na importação
await page.evaluate(() => (location.hash = '/'));
await page.reload();
await page.waitForSelector('h1:has-text("Transações")');
const csvPath = join(tmpdir(), 'e2e-standby.csv');
writeFileSync(
  csvPath,
  'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
    'Card Payment,Current,2027-01-02 10:00:00,2027-01-03 10:00:00,Mercadona,-10.00,0.00,EUR,COMPLETED,500.00\n' +
    'Card Payment,Current,2027-01-03 10:00:00,2027-01-04 10:00:00,Loja Um,-20.00,0.00,EUR,COMPLETED,480.00\n' +
    'Card Payment,Current,2027-01-04 10:00:00,2027-01-05 10:00:00,Loja Dois,-30.00,0.00,EUR,COMPLETED,450.00\n',
);
await upload(csvPath);
c = await counters();
ok(c.includes('2 por classificar') && c.includes('1 alta'), 'Mercadona já aprendida (alta); 2 lojas novas por classificar: ' + c);
await page.click('.vfooter .btn.primary');
await page.waitForSelector('.toast:has-text("1 validada · 2 ficam em stand-by")');
ok(true, 'validou só a Mercadona; 2 ficam em stand-by');
await page.click('button[aria-label^="Sair"]');
await page.waitForSelector('.pending');
ok((await txRows()) === 16, 'lista geral: 16 transações');
ok((await page.innerText('.pending')).includes('2 por validar'), 'a importação guarda 2 por validar');
await page.click('.pending button:has-text("Continuar")');
await page.waitForSelector('.counters');
await page.locator('.vrow:has-text("Loja Um") .pill.cat').click();
await page.click('.sheet button.chip:has-text("Lazer")');
await closeEditor(page);
await page.locator('.vrow:has-text("Loja Um") .pill.validate').click();
await page.waitForSelector('.toast:has-text("validada")');
await page.click('button[aria-label^="Sair"]');
await page.waitForSelector('.pending');
ok((await txRows()) === 17, 'lista geral: 17 transações (Loja Um validada mais tarde)');
ok((await page.innerText('.pending')).includes('1 por validar'), 'Loja Dois continua em stand-by na importação');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
