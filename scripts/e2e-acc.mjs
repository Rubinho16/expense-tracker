// E2E: contas (Fase B). Requer `npm run build` + `npx vite preview --port 4173`.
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
const goto = (h) => page.evaluate((x) => (location.hash = x), h);
const addManual = async (amount, desc) => {
  await goto('/new');
  await page.waitForSelector('.amount-input');
  await page.fill('.amount-input', amount);
  await page.click('.chips button.chip:has-text("Supermercado")');
  await page.fill('input[aria-label="Descrição (opcional)"]', desc);
  await page.click('button[type=submit]');
  await page.waitForSelector(`.tx-row:has-text("${desc}")`);
};

await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button:has-text("Criar 1")');
await page.waitForSelector('h1:has-text("Transações")');

// 1. Sem contas: o formulário não mostra o seletor; aparece o convite
await addManual('10', 'Antes das contas');
ok(await page.isVisible('.acc-intro'), 'convite para criar a primeira conta');
await page.click('.acc-intro button:has-text("Criar conta")');
await page.waitForSelector('h1:has-text("Contas")');
ok(await page.isVisible('text=Ainda não tens contas'), 'a app não cria contas sozinha');

// 2. Criar a primeira conta e pôr nela as transações sem conta
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Nome") input', 'Dia a dia');
ok(await page.isVisible('.sheet .switch:has-text("Pôr nesta conta a transação que ainda não tem conta")'), 'oferece pôr a transação sem conta nesta conta');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await page.innerText('.cat-tree')).includes('Dia a dia') && (await page.innerText('.cat-tree')).includes('1 transação'), 'conta criada, com a transação');
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Nome") input', 'Partilhada');
await page.fill('.sheet .emoji-input', '👫');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await page.innerText('.cat-tree')).includes('👫'), 'segunda conta com emoji próprio');

// 3. Registo manual com conta; a seguinte lembra a última
await goto('/new');
await page.waitForSelector('.acc-btn');
ok((await page.innerText('.acc-btn')).includes('Dia a dia'), 'formulário: conta por defeito = a primeira');
await page.fill('.amount-input', '40');
await page.click('.acc-btn');
await page.click('.sheet .row-btn:has-text("Partilhada")');
await page.click('.chips button.chip:has-text("Supermercado")');
await page.fill('input[aria-label="Descrição (opcional)"]', 'Jantar');
await page.click('button[type=submit]');
await page.waitForSelector('.tx-row:has-text("Jantar")');
ok((await page.locator('.tx-row:has-text("Jantar")').innerText()).includes('Partilhada'), 'a lista mostra a conta da transação');
await goto('/new');
await page.waitForSelector('.acc-btn');
ok((await page.innerText('.acc-btn')).includes('Partilhada'), 'a transação seguinte abre na última conta usada');
await page.click('button[aria-label="Voltar"]');
await page.waitForSelector('.tx-row');
ok(!(await page.isVisible('.acc-intro')), 'com contas, o convite já não aparece');

// 4. Filtro por conta e mudança de conta em lote
const accVal = async (name) => page.locator(`.acc-filter option:has-text("${name}")`).getAttribute('value');
await page.selectOption('.acc-filter', await accVal('Partilhada'));
ok((await page.locator('.tx-row').count()) === 1, 'filtro Partilhada: 1');
await page.selectOption('.acc-filter', '');
await page.click('button[aria-label="Selecionar várias"]');
await page.click('.selbar button:has-text("Selecionar todas (2)")');
await page.click('.selbar button:has-text("Conta")');
await page.click('.sheet .row-btn:has-text("Partilhada")');
await page.waitForSelector('.toast:has-text("Conta alterada em 1 transação")');
ok(true, 'em lote: só a que mudou conta como alterada');
await page.selectOption('.acc-filter', await accVal('Partilhada'));
ok((await page.locator('.tx-row').count()) === 2, 'agora as 2 estão na Partilhada');
await page.click('.toast button:has-text("Desfazer")');
await page.waitForFunction(() => document.querySelectorAll('.tx-row').length === 1, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.tx-row').count()) === 1, 'Desfazer repõe a conta');
await page.selectOption('.acc-filter', '');

// 5. Importar: perguntar a conta; duplicados por conta; aviso de conta errada
const importTo = async (accName) => {
  await goto('/import');
  await page.setInputFiles('input[type=file]', FIXTURE);
  await page.waitForSelector('text=Para que conta é este ficheiro?');
  await page.click(`.acc-list .row-btn:has-text("${accName}")`);
  await page.click('button:has-text("Continuar")');
  await page.waitForSelector('.counters');
  await answerDups(page);
};
await importTo('Dia a dia');
ok((await page.innerText('.screen-head')).includes('Dia a dia'), 'a validação mostra a conta');
await page.click('.counter:has-text("por classificar")');
await page.check('.selectall input');
await page.click('.bulkbar button:has-text("Categoria")');
await page.click('.sheet button.chip:has-text("Supermercado")');
await closeEditor(page);
await page.click('.counter:has-text("linhas")');
await page.click('.vfooter .btn.primary');
await page.waitForSelector('.vfooter .btn.primary:has-text("Concluir importação")');
await page.click('.vfooter .btn.primary');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');
await page.selectOption('.acc-filter', await accVal('Dia a dia'));
ok((await page.locator('.tx-row').count()) === 16, 'as 15 importadas ficaram em "Dia a dia" (+1 manual)');
await page.selectOption('.acc-filter', '');

await goto('/import');
await page.setInputFiles('input[type=file]', FIXTURE);
await page.waitForSelector('text=Para que conta é este ficheiro?');
ok(await page.isVisible('.acc-list .row-btn.selected:has-text("Dia a dia")'), 'sugere a última conta usada com este formato');
await page.click('.acc-list .row-btn:has-text("Partilhada")');
await page.click('button:has-text("Continuar")');
await page.waitForSelector('.counters');
await answerDups(page);
const c = (await page.innerText('.counters')).replace(/\s+/g, ' ');
ok(c.includes('0 duplicadas'), 'noutra conta, as linhas não são duplicadas: ' + c);
ok((await page.innerText('.warn')).includes('já existem na conta "Dia a dia"'), 'aviso: o ficheiro parece ser de outra conta');
await page.click('.vfooter button:has-text("Descartar restantes")');
await page.click('.sheet button:has-text("Descartar restantes")');
await page.waitForSelector('.tx-row');

// 6. Apagar uma conta movendo as transações; desfazer
await goto('/accounts');
await page.locator('.cat-tree .row:has-text("Partilhada") button[aria-label="Apagar"]').click();
await page.waitForSelector('.sheet:has-text("Esta conta tem 1 transação")');
await page.selectOption('.sheet select', await page.locator('.sheet select option:has-text("Dia a dia")').getAttribute('value'));
await page.click('.sheet .btn.danger');
await page.waitForSelector('.toast:has-text("Conta \\"Partilhada\\" apagada")');
ok((await page.locator('.cat-tree .row').count()) === 1 && (await page.innerText('.cat-tree')).includes('17 transações'), 'Partilhada apagada; a transação foi para Dia a dia');
await page.click('.toast button:has-text("Desfazer")');
await page.waitForFunction(() => document.querySelectorAll('.cat-tree .row').length === 2, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.cat-tree .row').count()) === 2, 'Desfazer repõe a conta');
// apagar as transações exige confirmação
await page.locator('.cat-tree .row:has-text("Partilhada") button[aria-label="Apagar"]').click();
await page.click('.sheet .switch:has-text("Apagar também")');
ok(await page.isDisabled('.sheet .btn.danger'), 'apagar as transações exige confirmação explícita');
await page.click('.sheet button:has-text("Cancelar")');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
