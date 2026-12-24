// E2E: lista de transações limpa (sem etiquetas, 2 linhas, total do dia) e filtros (pesquisa + folha + chips).
// Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
import { afterUpload, closeEditor, setFilter } from './e2e-helpers.mjs';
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
const txt = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');

const csvPath = join(tmpdir(), 'e2e-list.csv');
writeFileSync(
  csvPath,
  'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
    'Card Payment,Current,2026-12-22 10:00:00,2026-12-22 10:00:05,Lidl 4521 Budapest,-8.87,0.00,EUR,COMPLETED,100.00\n' +
    'Card Payment,Current,2026-12-22 11:00:00,2026-12-22 11:00:05,Cafe Central,-3.00,0.00,EUR,COMPLETED,97.00\n' +
    'Exchange,Current,2026-12-22 12:00:00,2026-12-22 12:00:05,Exchange to USD,-1100.00,0.00,EUR,COMPLETED,90.00\n' +
    'Transfer,Current,2026-12-21 09:00:00,2026-12-21 09:00:05,Salario Empresa,2781.93,0.00,EUR,COMPLETED,2900.00\n' +
    'Card Refund,Current,2026-12-20 09:00:00,2026-12-20 09:00:05,Ikea,12.00,0.00,EUR,COMPLETED,2912.00\n',
);

await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button:has-text("Criar 1")');
await page.waitForSelector('h1:has-text("Transações")');
// contas: o nome curto deriva do que está entre parênteses
await goto('/accounts');
for (const name of ['Pessoal', 'Revolut (conta casal)']) {
  await page.click('button:has-text("Adicionar")');
  await page.fill('.sheet label:has-text("Nome") input', name);
  if (name.startsWith('Revolut')) ok((await page.inputValue('.sheet label:has-text("Nome curto") input')) === '' && (await page.getAttribute('.sheet label:has-text("Nome curto") input', 'placeholder')) === 'Conta casal', 'nome curto sugerido: "Conta casal"');
  await page.click('.sheet button[type=submit]');
  await page.waitForFunction(() => !document.querySelector('.sheet'));
}
await goto('/import');
await page.setInputFiles('input[type=file]', csvPath);
await afterUpload(page, 'Pessoal');
await page.click('.counter:has-text("por classificar")');
await page.check('.selectall input');
await page.click('.bulkbar button:has-text("Categoria")');
await page.click('.sheet button.chip:has-text("Supermercado")');
await closeEditor(page);
await page.click('.counter:has-text("linhas")');
await page.click('.vfooter .btn.primary');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');

// 1. Sem etiquetas nem emojis de conta; 2 linhas de texto
ok((await page.locator('.type-tag, .acc-tag').count()) === 0, 'nenhuma linha tem etiquetas de tipo nem de conta');
const lidl = await txt('.tx-row:has-text("Lidl")');
ok(lidl.includes('Lidl') && !lidl.includes('4521') && lidl.includes('Supermercado · Pessoal') && lidl.includes('-8,87'), 'despesa: nome do comerciante, "categoria · conta", -8,87: ' + lidl);
ok((await page.locator('.tx-row:has-text("Lidl") .tx-main > span').count()) === 2, 'duas linhas de texto');
ok(!(await page.locator('.tx-row:has-text("Lidl") .amt-pos, .tx-row:has-text("Lidl") .amt-muted').count()), 'despesa: cor normal');
const sal = await txt('.tx-row:has-text("Salario")');
ok(sal.includes('+2781,93') && (await page.locator('.tx-row:has-text("Salario") .amt-pos').count()) === 1, 'receita: +2781,93 a verde: ' + sal);
const ex = await txt('.tx-row:has-text("Exchange")');
ok(ex.includes('⇄') && ex.includes('-1100,00') && (await page.locator('.tx-row:has-text("Exchange") .amt-muted').count()) === 1 && (await page.locator('.tx-row:has-text("Exchange") .dot.neutral').count()) === 1, 'transferência: ⇄, cinzento: ' + ex);
const ik = await txt('.tx-row:has-text("Ikea")');
ok(ik.includes('+12,00') && (await page.locator('.tx-row:has-text("Ikea") .amt-pos').count()) === 1, 'reembolso: +12,00 a verde: ' + ik);

// 2. Total do dia: só despesas
const titles = await page.locator('.day-title').allInnerTexts();
const d22 = titles.find((d) => /22/.test(d)) ?? '';
const d21 = titles.find((d) => /21/.test(d)) ?? '';
const d20 = titles.find((d) => /20/.test(d)) ?? '';
ok(d22.replace(/\s+/g, ' ').includes('-11,87'), 'dia 22: total -11,87 (sem a transferência): ' + d22.replace(/\s+/g, ' '));
ok(!/[+-]\d/.test(d21), 'dia só com receita: sem total: ' + d21.replace(/\s+/g, ' '));
ok(d20.includes('+12,00'), 'dia só com reembolso: +12,00: ' + d20.replace(/\s+/g, ' '));
await page.screenshot({ path: join(tmpdir(), 'e2e-list-main.png') });

// 3. Última transação visível acima do botão +
await page.locator('.list-end').scrollIntoViewIfNeeded();
await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
const clear = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.tx-row')];
  const last = rows[rows.length - 1].getBoundingClientRect();
  return last.bottom <= document.querySelector('.fab').getBoundingClientRect().top;
});
ok(clear, 'a última transação fica acima do botão +');

// 4. Topo: pesquisa + botão de filtros; sem seletores
await page.evaluate(() => window.scrollTo(0, 0));
ok((await page.locator('.filters select').count()) === 0 && (await page.isVisible('.filters input.search')) && (await page.isVisible('.filter-btn')), 'topo: só a pesquisa e o botão de filtros');
ok((await page.locator('.fbar').count()) === 0, 'sem filtros ativos: sem chips');
await page.fill('input.search', 'lidl');
ok((await page.locator('.tx-row').count()) === 1, 'pesquisa pelo comerciante');
await page.fill('input.search', '');

// 5. Filtros múltiplos + chips removíveis + conta escondida com uma só conta
await page.click('.filter-btn');
await page.waitForSelector('.fsheet');
await page.click('.fsheet [data-fgroup="types"] .fchip:has-text("Despesa")');
await page.click('.fsheet [data-fgroup="types"] .fchip:has-text("Receita")');
await page.click('.fsheet [data-fgroup="accs"] .fchip:has-text("Pessoal")');
ok((await page.innerText('.fsheet .btn.primary')).includes('Ver 4 transações'), 'a folha mostra quantas transações dão: ' + (await page.innerText('.fsheet .btn.primary')));
await page.click('.fsheet .btn.primary');
const chips = (await page.locator('.fbar .fchip').allInnerTexts()).map((c) => c.replace(/\s+/g, ' ').replace('✕', '').trim());
ok(chips.length === 3 && chips.includes('Despesa') && chips.includes('Receita') && chips.includes('Pessoal'), 'chips: ' + chips.join(' | '));
ok((await page.locator('.tx-row').count()) === 4 && (await page.locator('.tx-row:has-text("Exchange")').count()) === 0, 'tipos Despesa + Receita: 4 linhas, sem a transferência');
ok(!(await txt('.tx-row:has-text("Lidl")')).includes('Pessoal'), 'com uma só conta filtrada, a conta não se repete: ' + (await txt('.tx-row:has-text("Lidl")')));
ok((await page.locator('.filter-badge').innerText()) === '3', 'o botão mostra 3 filtros ativos');
// persistência ao sair e voltar
await goto('/settings');
await page.waitForSelector('h1:has-text("Definições")');
await goto('/');
await page.waitForSelector('.tx-row');
ok((await page.locator('.fbar .fchip').count()) === 3 && (await page.locator('.tx-row').count()) === 4, 'os filtros mantêm-se ao sair e voltar');
await page.screenshot({ path: join(tmpdir(), 'e2e-list-filtered.png') });
await page.click('.fbar .fchip:has-text("Receita") button');
ok((await page.locator('.fbar .fchip').count()) === 2 && (await page.locator('.tx-row:has-text("Salario")').count()) === 0, 'o ✕ de um chip remove só esse filtro');
await page.click('.filter-btn');
await page.click('.fsheet button:has-text("Limpar filtros")');
await page.click('.fsheet .btn.primary');
ok((await page.locator('.fbar').count()) === 0 && (await page.locator('.tx-row').count()) === 5, 'limpar filtros: tudo outra vez');

// 6. Período: datas à escolha
await page.click('.filter-btn');
await page.click('.fsheet [data-fgroup="period"] .fchip:has-text("Datas à escolha")');
const dates = page.locator('.fsheet .fdates input[type=date]');
await dates.nth(0).fill('2026-12-21');
await dates.nth(1).fill('2026-12-21');
await page.click('.fsheet .btn.primary');
ok((await page.locator('.tx-row').count()) === 1 && (await page.locator('.tx-row:has-text("Salario")').count()) === 1, 'período 21/12 a 21/12: só o salário');
ok((await page.innerText('.fbar')).includes('2026-12-21'), 'o período aparece como chip');
await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
