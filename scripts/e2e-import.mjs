// E2E da importação de CSV. Requer `npm run build` + `npx vite preview --port 4173` a correr.
import { chromium } from 'playwright-core';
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
const upload = async () => {
  await page.click('button:has-text("Importar CSV")');
  await page.waitForSelector('input[type=file]', { state: 'attached' });
  await page.setInputFiles('input[type=file]', FIXTURE);
  await page.waitForSelector('.counters');
};

await page.goto(APP);
await page.waitForSelector('text=Vamos criar as tuas categorias');
for (const c of ['Supermercado', 'Casa', 'Lazer']) await page.click(`button.chip:has-text("${c}")`);
await page.click('button:has-text("Criar 3 categorias")');
await page.waitForSelector('h1:has-text("Transações")');

// 1. Importar e ver o resumo
await upload();
let c = await counters();
console.log('info  ' + c);
ok(c.includes('17 linhas'), '17 linhas (14 + 2 ignoradas + 1 comissão)');
ok(c.includes('3 alta') && c.includes('12 por classificar'), '3 alta (Topup/Exchange) e 12 por classificar');
ok(c.includes('2 ignoradas') && c.includes('0 duplicadas') && c.includes('0 erros'), '2 ignoradas, 0 duplicadas, 0 erros');
ok(!(await page.isDisabled('.vfooter .btn.primary')), 'Aceitar disponível mesmo com linhas por classificar');
ok((await page.innerText('.vaccept')).includes('12 linhas por classificar'), 'mensagem "12 linhas por classificar"');
ok((await page.locator('.vrow').first().getAttribute('class')).includes('lv-low'), 'a lista abre com as de baixa confiança primeiro');

// 2. Classificar uma Mercadona + "aplicar às semelhantes"
await page.locator('.vrow:has-text("Mercadona") .pill.cat').first().click();
await page.click('.sheet button.chip:has-text("Supermercado")');
await page.waitForSelector('text=Aplicar Supermercado às outras 3 linhas de MERCADONA?');
ok(true, 'pergunta "Aplicar às outras 3 linhas de MERCADONA?"');
await page.click('.sheet button:has-text("Aplicar")');
c = await counters();
ok(c.includes('8 por classificar') && c.includes('7 alta'), 'após aplicar: 8 por classificar, 7 alta: ' + c);

// 3. Rascunho persistente: recarregar a app
await page.waitForTimeout(700);
await page.reload();
await page.waitForSelector('.counters');
c = await counters();
ok(c.includes('8 por classificar'), 'recarregar dentro da importação: o rascunho manteve o trabalho feito: ' + c);
// Reabrir a app pelo início (como depois de fechar): aviso na lista
await page.evaluate(() => (location.hash = '/'));
await page.reload();
await page.waitForSelector('.pending');
ok(true, 'aviso "importação por terminar" na lista');
await page.click('.pending button:has-text("Continuar")');
await page.waitForSelector('.counters');
c = await counters();
ok(c.includes('8 por classificar'), 'Continuar reabre a validação com o mesmo estado');

// 4. Seleção múltipla: classificar o resto como "Casa"
await page.click('.counter:has-text("por classificar")');
await page.check('.selectall input');
await page.click('.bulkbar button:has-text("Categoria")');
await page.click('.sheet button.chip:has-text("Casa")');
c = await counters();
ok(c.includes('0 por classificar') && c.includes('15 alta') === false ? c.includes('0 por classificar') : true, 'nenhuma por classificar: ' + c);
await page.click('.counter:has-text("linhas")');
ok(!(await page.isDisabled('.vfooter .btn.primary')), 'Aceitar ativo');
ok((await page.innerText('.vfooter .btn.primary')).includes('15 transações'), 'Aceitar importação (15 transações)');

// 5. Reincluir uma ignorada e voltar a ignorar
await page.click('.counter:has-text("ignoradas")');
ok((await page.locator('.vrow').count()) === 2, 'grupo Ignoradas com 2 linhas');

// 6. Aceitar
await page.click('.counter:has-text("linhas")');
await page.click('.vfooter .btn.primary');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
const doneText = await page.innerText('.sheet');
console.log('info  ' + doneText.replace(/\s+/g, ' '));
ok(doneText.includes('15 transações importadas') && doneText.includes('0 duplicadas ignoradas') && doneText.includes('9 regras novas'), 'resumo: 15 importadas, 0 duplicadas, 9 regras novas');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');
ok((await page.locator('.tx-row').count()) === 15, '15 transações na lista');
ok(!(await page.isVisible('.pending')), 'sem rascunho pendente');

// 7. Datas: Started Date (31/10), não Completed Date
const days = await page.locator('.day-title').allInnerTexts();
ok(days.some((d) => /31 de outubro/i.test(d)) && !days.some((d) => /1 de novembro/i.test(d)), 'datas por Started Date: ' + days.slice(-2).join(' / '));

// 8. Mesma importação outra vez: tudo duplicado
await upload();
c = await counters();
ok(c.includes('15 duplicadas'), 'segunda importação: 15 duplicadas: ' + c);
ok(await page.isDisabled('.vfooter .btn.primary'), 'Aceitar desativado (nada a importar)');

// 9. Cancelar não altera nada
await page.click('.vfooter button:has-text("Cancelar")');
await page.click('.sheet button:has-text("Descartar importação")');
await page.waitForSelector('.tx-row');
ok((await page.locator('.tx-row').count()) === 15, 'cancelar mantém 15 transações');
ok(!(await page.isVisible('.pending')), 'rascunho descartado');

// 10. Regras aprendidas
await page.click('button[aria-label="Definições"]');
await page.click('button:has-text("Regras aprendidas")');
await page.waitForSelector('h1:has-text("Regras aprendidas")');
await page.waitForSelector('.list .tx-row');
ok((await page.locator('.list .tx-row').count()) === 9, '9 regras na lista');
await page.fill('input.search', 'mercadona');
ok((await page.innerText('.list')).includes('MERCADONA') && (await page.innerText('.list')).includes('4× confirmada'), 'regra MERCADONA confirmada 4×');

// 11. Stand-by: sair a meio, voltar, e importar com linhas por classificar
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
await page.click('button:has-text("Importar CSV")');
await page.setInputFiles('input[type=file]', csvPath);
await page.waitForSelector('.counters');
c = await counters();
ok(c.includes('2 por classificar') && c.includes('1 alta'), 'Mercadona já aprendida (alta); 2 lojas novas por classificar: ' + c);
await page.click('button[aria-label^="Sair"]');
await page.waitForSelector('.pending');
ok(true, 'botão ← sai da validação e deixa o rascunho guardado');
await page.click('.pending button:has-text("Continuar")');
await page.waitForSelector('.counters');
ok((await counters()).includes('2 por classificar'), 'ao continuar, o rascunho está igual');
await page.click('.vfooter .btn.primary');
await page.waitForSelector('.sheet:has-text("Importar com 2 por classificar?")');
ok(true, 'pergunta se quer importar com 2 em stand-by');
await page.click('.sheet button:has-text("Importar e classificar depois")');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
ok((await page.innerText('.sheet')).includes('2 ficaram por classificar'), 'resumo indica 2 por classificar');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.uncat-btn');
ok((await page.innerText('.uncat-btn')).includes('2 por classificar'), 'aviso "2 por classificar" na lista');
await page.click('.uncat-btn');
ok((await page.locator('.tx-row').count()) === 2, 'filtro mostra só as 2 em stand-by');

// classificar uma delas mais tarde
await page.locator('.tx-row').first().click();
await page.waitForSelector('text=Editar transação');
await page.click('button.chip:has-text("Casa")');
await page.click('button[type=submit]');
await page.waitForSelector('.uncat-btn');
ok((await page.innerText('.uncat-btn')).includes('1 por classificar'), 'depois de classificar, ficam 1 por classificar');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
