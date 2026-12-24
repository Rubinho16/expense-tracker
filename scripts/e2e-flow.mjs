// E2E: conta na importação (incluindo "Nenhuma"), validar dentro da ficha, validar as semelhantes,
// pergunta dos duplicados e etiqueta "Despesa". Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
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
const HEAD = 'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n';
const file = (name, body) => {
  const p = join(tmpdir(), name);
  writeFileSync(p, HEAD + body);
  return p;
};
const FILE = file('e2e-flow.csv',
  'Card Payment,Current,2026-11-02 10:00:00,2026-11-02 10:00:05,Cafe Central,-1.50,0.00,EUR,COMPLETED,98.50\n' +
  'Card Payment,Current,2026-11-02 11:00:00,2026-11-02 11:00:05,Cafe Central,-1.50,0.00,EUR,COMPLETED,97.00\n' +
  'Card Payment,Current,2026-11-03 10:00:00,2026-11-03 10:00:05,Cafe Central,-2.00,0.00,EUR,COMPLETED,95.00\n' +
  'Card Payment,Current,2026-11-04 10:00:00,2026-11-04 10:00:05,Cafe Central,-2.50,0.00,EUR,COMPLETED,92.50\n' +
  'Card Payment,Current,2026-11-05 10:00:00,2026-11-05 10:00:05,Livraria,-12.00,0.00,EUR,COMPLETED,80.50\n');

await page.goto(APP);
await page.click('button.chip:has-text("Supermercado")');
await page.click('button.chip:has-text("Restaurantes")');
await page.click('button:has-text("Criar 2")');
await page.waitForSelector('h1:has-text("Transações")');

// 1. Sem contas: pergunta na mesma, com "Nenhuma"; Continuar só depois de escolher
await goto('/import');
await page.setInputFiles('input[type=file]', FILE);
await page.waitForSelector('text=Para que conta é este ficheiro?');
ok(await page.isVisible('.acc-list .row-btn:has-text("Nenhuma (outros ficheiros)")'), 'sem contas criadas: pergunta a conta, com "Nenhuma"');
ok(await page.isDisabled('button:has-text("Continuar")'), 'Continuar fica desativado até escolher');
await page.click('.acc-list .row-btn:has-text("Nenhuma")');
await page.click('button:has-text("Continuar")');
await page.waitForSelector('.counters');

// 2. Duplicados: as duas linhas de 2/11 com -1,50
await page.waitForSelector('.dup-ask');
const dupText = (await page.innerText('.dup-ask')).replace(/\s+/g, ' ');
ok(dupText.includes('2 transações parecem duplicadas (mesma data e valor)') && dupText.includes('Há outra igual neste ficheiro'), 'pergunta pelas 2 linhas iguais: ' + dupText);
ok((await page.locator('.vrow:has-text("Duplicada?")').count()) === 2, 'as 2 linhas mostram "Duplicada?"');
await page.screenshot({ path: join(tmpdir(), 'e2e-flow-dups.png') });
await page.locator('.dup-row').nth(1).locator('select').selectOption('yes');
await page.click('.dup-ask button:has-text("Aplicar")');
ok(!(await page.isVisible('.dup-ask')), 'respondido: a pergunta desaparece');
const c = (await page.innerText('.counters')).replace(/\s+/g, ' ');
ok(c.includes('1 ignoradas'), 'a marcada como duplicada fica ignorada: ' + c);

// 3. Abrir uma linha, escolher a categoria: a ficha fica aberta, com Validar
await page.locator('.vrow:has-text("Cafe Central") .v-title').first().click();
await page.waitForSelector('.sheet .sheet-validate');
ok(await page.isDisabled('.sheet .sheet-validate'), 'sem categoria, Validar (na ficha) está desativado');
await page.click('.sheet button.chip:has-text("Restaurantes")');
ok(await page.isVisible('.sheet .sheet-validate'), 'depois de escolher a categoria, a ficha continua aberta');
ok(await page.isEnabled('.sheet .sheet-validate'), 'e Validar fica ativo');
await page.screenshot({ path: join(tmpdir(), 'e2e-flow-sheet.png') });
await page.click('.sheet .sheet-validate');
await page.waitForSelector('.sheet:has-text("Transações semelhantes")');
const q = (await page.innerText('.sheet')).replace(/\s+/g, ' ');
ok(q.includes('Validar também as outras 2 transações de "CAFE CENTRAL" como Restaurantes?'), 'pergunta se valida as semelhantes: ' + q);
await page.screenshot({ path: join(tmpdir(), 'e2e-flow-similar.png') });
await page.click('.sheet button:has-text("Validar as 2")');
await page.waitForFunction(() => document.querySelectorAll('.vrow').length === 1, null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.vrow:has-text("Cafe Central")').count()) === 0, 'as 3 linhas do Cafe Central saíram da importação');
ok((await page.locator('.vrow:has-text("Livraria")').count()) === 1, 'a Livraria continua por validar');

// 4. Fechar a ficha sem validar: aparece a sugestão de categoria para as semelhantes (comportamento antigo)
await page.locator('.vrow:has-text("Livraria") .pill.cat').click();
await page.click('.sheet button.chip:has-text("Supermercado")');
await page.click('.sheet .sheet-validate');
ok(!(await page.isVisible('.sheet:has-text("Transações semelhantes")')), 'sem semelhantes: não pergunta');
// sobra a linha marcada como duplicada: concluir a importação descarta-a
await page.click('.vfooter .btn.primary:has-text("Concluir importação")');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
await page.click('.sheet button:has-text("Concluir")');

// 5. Lista: as despesas têm etiqueta "Despesa"
await page.waitForSelector('.tx-row:has-text("Livraria")');
ok((await page.locator('.tx-row:has-text("Livraria")').count()) === 1 && !(await page.isVisible('.type-tag')), 'a despesa já não tem etiqueta de tipo');
ok((await page.locator('.tx-row').count()) === 4, '4 transações na lista (a duplicada ficou de fora)');
await page.screenshot({ path: join(tmpdir(), 'e2e-flow-list.png') });

// 6. Com contas criadas: as contas e "Nenhuma"; reimportar o mesmo ficheiro = duplicados automáticos
await goto('/accounts');
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Nome") input', 'Pessoal');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
await goto('/import');
await page.setInputFiles('input[type=file]', FILE);
await page.waitForSelector('text=Para que conta é este ficheiro?');
ok(await page.isVisible('.acc-list .row-btn:has-text("Pessoal")') && await page.isVisible('.acc-list .row-btn:has-text("Nenhuma")'), 'mostra as contas criadas e "Nenhuma"');
// a primeira conta ficou com as transações sem conta: reimportar para ela
await page.click('.acc-list .row-btn:has-text("Pessoal")');
await page.click('button:has-text("Continuar")');
await page.waitForSelector('.counters');
const c2 = (await page.innerText('.counters')).replace(/\s+/g, ' ');
ok(c2.includes('4 duplicadas'), 'o mesmo ficheiro outra vez: as 4 importadas são duplicados automáticos: ' + c2);
// a linha que foi marcada como duplicada volta a ser perguntada, agora contra a transação registada
await page.waitForFunction(() => document.querySelector('.dup-ask')?.textContent?.includes('Igual a "Cafe Central"'), null, { timeout: 5000 }).catch(() => {});
const d2 = (await page.innerText('.dup-ask')).replace(/\s+/g, ' ');
ok(d2.includes('1 transação parece duplicada') && d2.includes('Igual a "Cafe Central", já registada'), 'a outra linha de 2/11 é perguntada: ' + d2);
ok((await page.locator('.dup-row select').inputValue()) === 'yes', 'igual a uma já registada: sugere "É duplicada"');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
