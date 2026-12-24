// E2E: conferência de saldos por conta (lembrete, conferir, histórico, diferença e causa).
// Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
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
const txt = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');
const addExpense = async (amount, desc, income = false) => {
  await goto('/new');
  await page.waitForSelector('.amount-input');
  await page.fill('.amount-input', amount);
  if (income) await page.click('.type-seg button:has-text("Receita")');
  await page.click('.chips button.chip:has-text("Supermercado")');
  await page.fill('input[aria-label="Descrição (opcional)"]', desc);
  await page.click('button[type=submit]');
  await page.waitForSelector(`.tx-row:has-text("${desc}")`);
};
const saveBalance = async (value) => {
  await page.fill('.sheet .bal-input', value);
  await page.click('.sheet button:has-text("Guardar saldo")');
  await page.waitForSelector('.toast:has-text("Saldo")');
  const toast = await txt('.toast');
  return toast;
};

await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button:has-text("Criar 1")');
await page.waitForSelector('h1:has-text("Transações")');
await goto('/accounts');
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Nome") input', 'Activo');
ok((await page.locator('.sheet label:has-text("Lembrete") select').inputValue()) === '7', 'lembrete semanal por defeito');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await txt('.cat-tree .row:has-text("Activo")')).includes('Nunca verificada · Conferir saldo'), 'conta nova: "Nunca verificada · Conferir saldo"');

// 1. Lembrete no topo da lista; "Conferir" abre logo a folha
await goto('/');
await page.waitForSelector('.bal-remind');
ok((await txt('.bal-remind')).includes('Activo: ainda não conferiste o saldo'), 'aviso no topo: ainda não conferiste o saldo');
await page.click('.bal-remind button:has-text("Conferir")');
await page.waitForSelector('.sheet .bal-input');
await page.waitForSelector('.sheet:has-text("primeira vez")', { timeout: 5000 }).catch(() => {});
ok((await page.innerText('.sheet')).includes('primeira vez'), 'primeira conferência: ponto de partida');
let toast = await saveBalance('100');
ok(toast.includes('ponto de partida'), 'guardado como ponto de partida: ' + toast);
await page.click('.sheet .sheet-head button[aria-label="Fechar"]');
await page.waitForFunction(() => !document.querySelector('.bal-remind'), null, { timeout: 5000 }).catch(() => {});
ok(!(await page.isVisible('.bal-remind')), 'depois de conferir, o aviso desaparece');

// 2. Despesa de 8,87 registada duas vezes: o banco diz 91,13 → diferença +8,87
await addExpense('8,87', 'Lidl');
await addExpense('8,87', 'Lidl outra vez');
await goto('/accounts');
await page.click('.cat-tree .row:has-text("Activo") .bal-status');
await page.waitForSelector('.sheet .bal-input');
ok((await txt('.sheet .bal-now')).includes('82,26'), 'saldo calculado agora: 82,26 € (100 − 2 × 8,87)');
toast = await saveBalance('91,13');
ok(toast.includes('diferença de +8,87'), 'guardado com diferença: ' + toast);
const hist = await txt('.sheet .bal-history');
ok(hist.includes('91,13') && hist.includes('Diferença +8,87') && hist.includes('calculado 82,26') && hist.includes('Ponto de partida') && hist.includes('100,00'), 'o histórico guarda os dois saldos: ' + hist);
ok((await page.locator('.sheet .bal-cause .bal-tx').count()) === 2, 'mostra só as 2 transações entre as conferências');
await page.screenshot({ path: join(tmpdir(), 'e2e-balance-sheet.png') });
await page.click('.sheet .sheet-head button[aria-label="Fechar"]');
const row = await txt('.cat-tree .row:has-text("Activo")');
ok(row.includes('Banco: 91,13') && row.includes('diferença +8,87') && row.includes('Ver causa'), 'ecrã Contas: faixa com a diferença: ' + row);
await page.screenshot({ path: join(tmpdir(), 'e2e-balance-accounts.png') });

// 3. "Ver causa" → apagar o duplicado → a conta fica verificada
await page.click('.cat-tree .row:has-text("Activo") .bal-status.warn');
await page.waitForSelector('.sheet .bal-cause .bal-tx');
await page.click('.sheet .bal-cause .bal-tx:has-text("Lidl outra vez")');
await page.waitForSelector('text=Editar transação');
await page.click('button:has-text("Apagar")');
await page.click('.sheet .confirm-yes');
await page.waitForSelector('.tx-row');
await goto('/accounts');
await page.waitForFunction(() => document.querySelector('.cat-tree .row')?.textContent?.includes('Verificada'), null, { timeout: 5000 }).catch(() => {});
ok((await txt('.cat-tree .row:has-text("Activo")')).includes('Verificada · hoje'), 'apagar o duplicado: a conferência volta a bater certo ("Verificada · hoje")');

// 4. Receita de 20 que devia ser despesa: diferença −40
await addExpense('20', 'Farmácia', true);
await goto('/accounts');
await page.click('.cat-tree .row:has-text("Activo") .bal-status');
await page.waitForSelector('.sheet .bal-input');
toast = await saveBalance('71,13');
ok(toast.includes('diferença de -40,00') || toast.includes('diferença de −40,00'), 'sinal trocado: diferença de −40,00: ' + toast);
await page.click('.sheet .sheet-head button[aria-label="Fechar"]');
// corrigir o tipo: a última conferência fica certa
await goto('/');
await page.click('.tx-row:has-text("Farmácia")');
await page.waitForSelector('text=Editar transação');
await page.click('.type-seg button:has-text("Despesa")');
await page.click('button[type=submit]');
await page.waitForSelector('.toast:has-text("Alterações guardadas")');
await goto('/accounts');
await page.waitForFunction(() => document.querySelector('.cat-tree .row')?.textContent?.includes('Verificada'), null, { timeout: 5000 }).catch(() => {});
ok((await txt('.cat-tree .row:has-text("Activo")')).includes('Verificada'), 'corrigir a transação antiga atualiza a conferência');
await page.click('.cat-tree .row:has-text("Activo") .bal-status');
await page.waitForFunction(() => document.querySelectorAll('.sheet .bal-item').length === 3, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.sheet .bal-item').count()) === 3, 'histórico com os 3 saldos');

// 5. Apagar um saldo do histórico e desfazer
await page.locator('.sheet .bal-item').first().locator('button[aria-label="Apagar este saldo"]').click();
await page.waitForSelector('.sheet:has-text("Tens a certeza?")');
ok((await page.innerText('.sheet:has-text("Tens a certeza?")')).includes('Vais apagar do histórico o saldo'), 'pergunta antes de apagar um saldo');
await page.click('.sheet .confirm-yes');
await page.waitForFunction(() => document.querySelectorAll('.sheet .bal-item').length === 2, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.sheet .bal-item').count()) === 2, 'apagar um saldo');
await page.click('.toast button:has-text("Desfazer")');
await page.waitForFunction(() => document.querySelectorAll('.sheet .bal-item').length === 3, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.sheet .bal-item').count()) === 3, 'desfazer repõe o saldo');
await page.click('.sheet .sheet-head button[aria-label="Fechar"]');

// 6. Lembrar amanhã e frequência desligada
await page.locator('.cat-tree .row:has-text("Activo") button[aria-label="Editar"]').click();
await page.selectOption('.sheet label:has-text("Lembrete") select', '0');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Nome") input', 'Casal');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
await goto('/');
await page.waitForSelector('.bal-remind');
const remind = await txt('.bal-remind');
ok(remind.includes('Casal') && !remind.includes('Activo'), 'só lembra as contas com lembrete ligado: ' + remind);
await page.click('.bal-remind button[aria-label="Lembrar amanhã"]');
await page.waitForFunction(() => !document.querySelector('.bal-remind'), null, { timeout: 5000 }).catch(() => {});
ok(!(await page.isVisible('.bal-remind')), '✕ = lembrar amanhã: o aviso desaparece');
await page.reload();
await page.waitForSelector('h1:has-text("Transações")');
await page.waitForTimeout(300);
ok(!(await page.isVisible('.bal-remind')), 'e continua escondido depois de reabrir a app');
await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
