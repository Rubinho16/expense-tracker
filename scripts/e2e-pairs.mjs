// E2E: transferências entre contas (Fase D). Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
import { afterUpload, answerDups, closeEditor, setFilter } from './e2e-helpers.mjs';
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
const sel = (d) => (d === 'Para Casal' ? '.tx-row:has-text("Para Casal"):not(:has-text("Extra"))' : `.tx-row:has-text("${d}")`);
const row = async (d) => (await page.locator(sel(d)).first().innerText()).replace(/\s+/g, ' ');
const HEAD = 'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n';
const file = (name, body) => {
  const p = join(tmpdir(), name);
  writeFileSync(p, HEAD + body);
  return p;
};
const importInto = async (path, account) => {
  await goto('/import');
  await page.setInputFiles('input[type=file]', path);
  await page.waitForSelector('text=Para que conta é este ficheiro?');
  await page.click(`.acc-list .row-btn:has-text("${account}")`);
  await page.click('button:has-text("Continuar")');
  await page.waitForSelector('.counters');
  await answerDups(page);
};
const finishImport = async () => {
  await page.click('.vfooter .btn.primary:has-text("Validar todas as classificadas")');
  await page.waitForSelector('.sheet:has-text("Importação concluída")');
  await page.click('.sheet button:has-text("Concluir")');
};

await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button:has-text("Criar 1")');
await page.waitForSelector('h1:has-text("Transações")');
// 1. Contas: Pessoal, Casal (50%, perguntar) e Corretora
await goto('/accounts');
for (const [name, extra] of [['Pessoal'], ['Casal', 'joint'], ['Corretora', 'broker']]) {
  await page.click('button:has-text("Adicionar")');
  await page.fill('.sheet label:has-text("Nome") input', name);
  if (extra === 'joint') {
    await page.click('.sheet .share-input button:has-text("50%")');
    await page.selectOption('.sheet select:near(:text("O dinheiro que entra"))', 'ask');
  }
  if (extra === 'broker') await page.click('.sheet label:has-text("Conta de corretora")');
  await page.click('.sheet button[type=submit]');
  await page.waitForFunction(() => !document.querySelector('.sheet'));
}
ok((await page.innerText('.cat-tree')).includes('Corretora'), 'três contas criadas');
// 2. Conta pessoal: duas saídas (500 e 300) e uma para a corretora
await importInto(
  file('e2e-pessoal.csv',
    'Transfer,Current,2026-11-02 10:00:00,2026-11-02 10:00:05,Para Casal,-500.00,0.00,EUR,COMPLETED,500.00\n' +
    'Transfer,Current,2026-11-05 10:00:00,2026-11-05 10:00:05,Para Casal Extra,-300.00,0.00,EUR,COMPLETED,200.00\n' +
    'Transfer,Current,2026-11-06 10:00:00,2026-11-06 10:00:05,Para Corretora,-100.00,0.00,EUR,COMPLETED,100.00\n'),
  'Pessoal',
);
ok(!(await page.isVisible('.pair-ask')), 'primeira conta: sem sugestões de par');
// saídas classificadas como despesa (ao ligar, passam a transferência)
for (const d of ['Para Casal Extra', 'Para Corretora']) {
  await page.locator(`.vrow:has-text("${d}") .pill.cat`).click();
  await page.click('.sheet button.chip:has-text("Supermercado")');
  await closeEditor(page);
}
if (await page.locator('.vrow:has-text("Para Casal"):not(:has-text("Extra")) .pill.cat').count()) {
  await page.locator('.vrow:has-text("Para Casal"):not(:has-text("Extra")) .pill.cat').click();
  await page.click('.sheet button.chip:has-text("Supermercado")');
  await closeEditor(page);
}
await finishImport();
await page.waitForSelector('.tx-row:has-text("Para Casal")');
// 3. Conta partilhada: as entradas de 500 e 300 são a outra ponta; +100 na corretora não é sugerido
await importInto(
  file('e2e-casal2.csv',
    'Transfer,Current,2026-11-03 10:00:00,2026-11-03 10:00:05,Eu Mesmo,500.00,0.00,EUR,COMPLETED,500.00\n' +
    'Transfer,Current,2026-11-05 12:00:00,2026-11-05 12:00:05,Eu Outra Vez,300.00,0.00,EUR,COMPLETED,800.00\n' +
    'Card Payment,Current,2026-11-07 10:00:00,2026-11-07 10:00:05,Mercadona,-60.00,0.00,EUR,COMPLETED,740.00\n'),
  'Casal',
);
await page.waitForSelector('.pair-ask');
const ask = await page.innerText('.pair-ask');
ok(ask.includes('2 linhas parecem transferências') && ask.includes('Eu Mesmo') && ask.includes('Transferência de Pessoal'), 'sugere 2 pares com a conta Pessoal: ' + ask.replace(/\s+/g, ' '));
ok(!(await page.isVisible('.incoming-ask')), 'com sugestão de par, não pergunta "receita ou transferência"');
await page.screenshot({ path: join(tmpdir(), 'e2e-pairs-validation.png') });
// desmarcar a segunda: fica por ligar (e passa à pergunta das entradas)
await page.locator('.pair-ask .pair-line:has-text("Eu Outra Vez") input').uncheck();
await page.click('.pair-ask button:has-text("Ligar as marcadas")');
ok(!(await page.isVisible('.pair-ask')), 'respondido: a pergunta dos pares desaparece');
ok((await page.locator('.vrow:has-text("Eu Mesmo")').innerText()).includes('🔗'), 'a linha ligada mostra 🔗');
ok(await page.isVisible('.incoming-ask:has-text("Eu Outra Vez")'), 'a linha recusada passa à pergunta das entradas');
await page.click('.incoming-ask button:has-text("Aplicar")');
await page.locator('.vrow:has-text("Mercadona") .pill.cat').click();
await page.click('.sheet button.chip:has-text("Supermercado")');
await closeEditor(page);
await finishImport();
await page.waitForSelector('.tx-row:has-text("Pessoal → Casal")');
const merged = await row('Pessoal → Casal');
ok(merged.includes('500,00') && merged.includes('Transferência entre as tuas contas') && !merged.includes('-500') && !merged.includes('+500'), 'na lista: as duas pontas numa só linha, "Pessoal → Casal" 500,00: ' + merged);
ok((await page.locator('.tx-row:has-text("Eu Mesmo")').count()) === 0 && (await page.locator('.tx-row:has-text("Para Casal"):not(:has-text("Extra")):not(:has-text("→"))').count()) === 0, 'e as pontas já não aparecem em separado');
await setFilter(page, 'accs', 'Casal');
const oneLeg = await row('Pessoal');
ok(oneLeg.includes('← Pessoal') && oneLeg.includes('+500,00'), 'com o filtro "Casal": só a entrada, "← Pessoal +500,00": ' + oneLeg);
ok(!oneLeg.includes('Casal ·') && !oneLeg.includes('· Casal'), 'com uma só conta filtrada, a conta não se repete');
await setFilter(page, 'accs');
// 4. Desligar no formulário
await page.click('.tx-row:has-text("Pessoal → Casal")');
await page.waitForSelector('.pair-info');
const legs = (await page.innerText('.pair-info')).replace(/\s+/g, ' ');
ok(legs.includes('Pessoal (-500,00') && legs.includes('→ Casal (500,00'), 'o detalhe mostra as duas pontas: ' + legs);
await page.click('.pair-info button:has-text("Desligar")');
await page.waitForSelector('.toast:has-text("Transferência desligada")');
await goto('/');
// 5. Aviso na lista e ecrã de pares: 500 (desligado) e 300 (recusado na importação)
await page.waitForFunction(() => document.querySelector('.pairs-banner')?.textContent?.includes('2 transferências'), null, { timeout: 5000 }).catch(() => {});
ok((await page.innerText('.pairs-banner')).includes('Encontrei 2 transferências'), 'a lista avisa de 2 pares por ligar');
await page.click('.pairs-banner button:has-text("Rever")');
await page.waitForSelector('.pair-row');
ok((await page.locator('.pair-row').count()) === 2, 'o ecrã de pares mostra 2 pares');
ok(!(await page.innerText('.pairs')).includes('Corretora'), 'a corretora não entra nos pares');
await page.screenshot({ path: join(tmpdir(), 'e2e-pairs-screen.png') });
await page.click('button:has-text("Ligar 2 pares")');
await page.waitForSelector('.toast:has-text("2 transferências ligadas")');
await page.waitForFunction(() => document.body.textContent.includes('Não há transferências por ligar'), null, { timeout: 5000 }).catch(() => {});
ok(await page.isVisible('text=Não há transferências por ligar'), 'depois de ligar, não sobra nada');
await goto('/');
await page.waitForSelector('.tx-row:has-text("Pessoal → Casal")');
await page.waitForFunction(() => document.querySelectorAll('.tx-row').length > 0 && [...document.querySelectorAll('.tx-row')].filter((r) => r.textContent.includes('Pessoal → Casal')).length === 2, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.tx-row:has-text("Pessoal → Casal")').count()) === 2 && (await page.locator('.tx-row:has-text("Pessoal → Casal"):has-text("300,00")').count()) === 1, 'as duas transferências ligadas aparecem como duas linhas "Pessoal → Casal" (500 e 300)');
ok(!(await page.isVisible('.pairs-banner')), 'o aviso desaparece');
await page.screenshot({ path: join(tmpdir(), 'e2e-pairs-list.png') });
await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
