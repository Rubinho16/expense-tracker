// E2E: modelo de importação e importação de Excel. Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
import { writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import writeExcelFile from 'write-excel-file/node';
import readExcelFile from 'read-excel-file/node';

const APP = process.env.APP_URL ?? 'http://localhost:4173/';
const CHROME = process.env.CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
// Sem Web Share (como no PC): o modelo é descarregado
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-PT', acceptDownloads: true });
await ctx.addInitScript(() => {
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
});
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && problems.push('console: ' + m.text()));
const ok = (cond, msg) => {
  if (!cond) problems.push('FALHOU: ' + msg);
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
};
const goto = (h) => page.evaluate((x) => (location.hash = x), h);
const D = (iso) => ({ value: new Date(iso + 'T00:00:00.000Z'), format: 'dd/mm/yyyy' });
const HEADER = ['Data', 'Descrição', 'Montante', 'Moeda', 'Categoria', 'Subcategoria', 'Tipo'];
const writeXlsx = async (rows, name) => {
  const p = join(tmpdir(), name);
  writeFileSync(p, await writeExcelFile([{ sheet: 'Transações', data: rows }]).toBuffer());
  return p;
};

await page.goto(APP);
await page.click('button.chip:has-text("Casa")');
await page.click('button.chip:has-text("Supermercado")');
await page.click('button:has-text("Criar 2")');
await page.waitForSelector('h1:has-text("Transações")');
await goto('/categories');
await page.click('button[aria-label="Adicionar subcategoria: Casa"]');
await page.fill('.sheet label:has-text("Nome") input', 'Renda');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));

// 1. Descarregar o modelo no ecrã de importação
await goto('/import');
await page.waitForSelector('button:has-text("Descarregar modelo de importação"):not([disabled])');
const dl = page.waitForEvent('download');
await page.click('button:has-text("Descarregar modelo de importação")');
const download = await dl;
ok(download.suggestedFilename() === 'expense-tracker-modelo-importacao.xlsx', 'modelo descarregado: ' + download.suggestedFilename());
const tplPath = join(tmpdir(), 'modelo.xlsx');
await download.saveAs(tplPath);
const sheets = await readExcelFile(readFileSync(tplPath));
ok(sheets.map((s) => s.sheet).join(',') === 'Transações,Categorias,Como preencher', 'folhas: ' + sheets.map((s) => s.sheet).join(', '));
ok(JSON.stringify(sheets[0].data[0]) === JSON.stringify(HEADER), 'cabeçalho do modelo: ' + sheets[0].data[0].join(', '));
const catRows = sheets[1].data.slice(1).map((r) => r.filter(Boolean).join(' › '));
ok(catRows.includes('Casa') && catRows.includes('Casa › Renda') && catRows.includes('Supermercado'), 'folha Categorias com os nomes exatos: ' + catRows.join(', '));

// 2. Importar o modelo preenchido
const filled = await writeXlsx(
  [
    HEADER,
    [D('2026-10-31'), 'Mercadona', 30.52, 'EUR', 'supermercado', null, 'Despesa'],
    [D('2026-11-01'), 'Renda novembro', -950, null, 'Casa', 'Renda', null],
    [D('2026-11-02'), 'Ginásio', 35, 'EUR', 'Desporto', 'Ginásio', 'Despesa'],
    [D('2026-11-03'), 'Aula de padel', 12, 'EUR', 'Desporto', 'Padel', 'Despesa'],
    [D('2026-11-04'), 'Poupança', -200, 'EUR', null, null, 'Transferência'],
  ],
  'historico.xlsx',
);
await page.setInputFiles('input[type=file]', filled);
await page.waitForSelector('.counters');
let c = (await page.innerText('.counters')).replace(/\s+/g, ' ');
ok(c.includes('5 linhas') && c.includes('3 alta') && c.includes('2 por classificar'), 'resumo: ' + c);
ok((await page.locator('.vrow:has-text("Renda novembro")').innerText()).includes('Casa › Renda'), 'Renda novembro já vem em Casa › Renda');
ok((await page.locator('.vrow:has-text("Mercadona")').innerText()).includes('-30,52'), 'despesa em positivo com Tipo = Despesa fica negativa');
const banner = await page.innerText('.missing-cats');
ok(banner.includes('2 categorias que ainda não existem') && banner.includes('Desporto › Ginásio') && banner.includes('Desporto › Padel'), 'lista das categorias em falta');
ok((await page.locator('.vrow:has-text("Ginásio") .pill.cat').innerText()).includes('📄 Desporto › Ginásio'), 'a linha mostra a categoria do ficheiro por criar');
await page.click('.missing-cats button:has-text("Criar estas categorias")');
await page.waitForSelector('.toast:has-text("Categorias criadas")');
ok(!(await page.isVisible('.missing-cats')), 'categorias criadas: o aviso desaparece');
c = (await page.innerText('.counters')).replace(/\s+/g, ' ');
ok(c.includes('5 alta') && c.includes('0 por classificar'), 'agora tudo classificado: ' + c);
await page.click('.vfooter .btn.primary:has-text("Validar todas as classificadas (5)")');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');
const titles = await page.locator('.tx-row').allInnerTexts();
ok(titles.length === 5 && titles.some((t) => t.includes('Ginásio') && t.includes('Desporto › Ginásio')), '5 transações na lista, com as subcategorias');
await goto('/categories');
const tree = await page.innerText('.cat-tree');
ok(tree.includes('Desporto') && tree.includes('Ginásio') && tree.includes('Padel') && tree.includes('🏋️'), 'Desporto › Ginásio, Padel criadas, com emoji sugerido');

// 3. Excel com outro formato (o teu Excel original, por exemplo): colunas noutra ordem, sem acentos
const other = await writeXlsx(
  [
    ['Valor', 'Categoria', 'Descricao', 'Data'],
    ['-4,50 €', 'Supermercado', 'Pingo Doce', '15/11/2026'],
  ],
  'outro.xlsx',
);
await goto('/import');
await page.setInputFiles('input[type=file]', other);
await page.waitForSelector('.counters');
ok((await page.locator('.vrow:has-text("Pingo Doce")').innerText()).includes('Supermercado'), 'outro Excel com cabeçalhos parecidos também é lido');
await page.click('.vfooter button:has-text("Descartar restantes")');
await page.click('.sheet button:has-text("Descartar restantes")');
await page.waitForSelector('.tx-row');

// 4. Excel sem as colunas certas
const bad = await writeXlsx([['Nome', 'Coisa'], ['x', 1]], 'mau.xlsx');
await goto('/import');
await page.setInputFiles('input[type=file]', bad);
await page.waitForSelector('.error:has-text("Não encontrei as colunas Data, Descrição e Montante")');
ok(true, 'Excel sem as colunas Data/Descrição/Montante: mensagem clara');

// 5. Volume: 1500 linhas
const big = [HEADER];
for (let i = 0; i < 1500; i++) {
  const day = String(1 + (i % 28)).padStart(2, '0');
  const month = String(1 + ((i / 28) | 0) % 12).padStart(2, '0');
  big.push([D(`2025-${month}-${day}`), `Compra ${i}`, -(1 + (i % 50)), 'EUR', i % 2 ? 'Supermercado' : 'Casa', i % 4 === 0 ? 'Renda' : null, 'Despesa']);
}
const bigPath = await writeXlsx(big, 'grande.xlsx');
const t0 = Date.now();
await page.setInputFiles('input[type=file]', bigPath);
await page.waitForSelector('.counters', { timeout: 60000 });
const tRead = Date.now() - t0;
c = (await page.innerText('.counters')).replace(/\s+/g, ' ');
ok(c.includes('1500 linhas') && c.includes('1500 alta'), '1500 linhas lidas e classificadas em ' + tRead + ' ms: ' + c);
ok((await page.locator('.vrow').count()) === 200, 'mostra 200 linhas de cada vez');
ok(await page.isVisible('button:has-text("Mostrar mais (1300)")'), 'botão "Mostrar mais (1300)"');
const t1 = Date.now();
await page.click('.vfooter .btn.primary:has-text("Validar todas as classificadas (1500)")');
await page.waitForSelector('.sheet:has-text("Importação concluída")', { timeout: 60000 });
ok(true, 'validadas 1500 linhas em ' + (Date.now() - t1) + ' ms');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');
ok((await page.locator('.tx-row').count()) === 150 && (await page.isVisible('button:has-text("Mostrar mais")')), 'a lista mostra as primeiras 150 e "Mostrar mais"');

// 6. O caso real: Tipo com income / outcome / investment e montantes todos positivos
const typed = await writeXlsx(
  [
    ['Date', 'Description', 'Amount', 'Category', 'Type'],
    [D('2026-12-01'), 'Salary', 1500, null, 'income'],
    [D('2026-12-02'), 'Continente', 42.1, 'Supermercado', 'outcome'],
    [D('2026-12-03'), 'Uber', 8, 'Supermercado', 'outcome'],
    [D('2026-12-04'), 'ETF', 300, null, 'investment'],
    [D('2026-12-05'), 'Bitcoin', 50, null, 'Investment'],
  ],
  'typed.xlsx',
);
await goto('/import');
await page.setInputFiles('input[type=file]', typed);
await page.waitForSelector('.counters');
ok((await page.locator('.vrow:has-text("Continente")').innerText()).includes('-42,10'), 'outcome → despesa negativa (-42,10)');
ok((await page.locator('.vrow:has-text("Salary")').innerText()).includes('Receita'), 'income → receita');
const ut = await page.innerText('.unknown-types');
ok(ut.includes('"investment" · 2 linhas'), 'pergunta o que significa "investment" (2 linhas)');
ok((await page.locator('.unknown-types select').inputValue()) === 'transfer', 'sugere Transferência para investment');
ok((await page.locator('.vrow:has-text("ETF") .pill.missing').first().innerText()).includes('? investment'), 'a linha mostra "? investment"');
ok(!(await page.locator('.vrow:has-text("ETF") .pill.validate').isEnabled()), 'não se pode validar antes de decidir');
await page.click('.unknown-types button:has-text("Aplicar")');
ok(!(await page.isVisible('.unknown-types')), 'depois de aplicar, a pergunta desaparece');
ok((await page.locator('.vrow:has-text("ETF")').innerText()).includes('Transferência'), 'ETF ficou como Transferência');
// o salário ainda precisa de categoria: classificar como Casa
await page.locator('.vrow:has-text("Salary") .pill.cat').click();
await page.click('.sheet .chips button.chip:has-text("Casa")');
await page.click('.sheet .subchips button.chip:has-text("Só Casa")');
await page.click('.vfooter .btn.primary:has-text("Validar todas as classificadas (5)")');
await page.waitForSelector('.sheet:has-text("Importação concluída")');
await page.click('.sheet button:has-text("Concluir")');
await page.waitForSelector('.tx-row');

// 7. Histórico de importações: apagar esta importação e desfazer
await goto('/batches');
await page.waitForSelector('h1:has-text("Histórico de importações")');
const first = page.locator('.batch-row').first();
ok((await first.innerText()).includes('typed.xlsx') && (await first.innerText()).includes('5 transações'), 'a última importação aparece no topo com 5 transações');
await first.locator('button:has-text("Apagar")').click();
await page.waitForSelector('.sheet:has-text("Apagar esta importação?")');
await page.click('.sheet button:has-text("Apagar as 5 transações")');
await page.waitForSelector('.toast:has-text("5 transações apagadas")');
await page.waitForFunction(() => !document.querySelector('.batch-row')?.textContent?.includes('typed.xlsx'), null, { timeout: 5000 }).catch(() => {});
ok((await page.locator('.batch-row').first().innerText()).includes('grande.xlsx'), 'a importação desapareceu da lista');
await page.click('.toast button:has-text("Desfazer")');
await page.waitForFunction(() => document.querySelector('.batch-row')?.textContent?.includes('typed.xlsx'));
ok(true, 'Desfazer repõe a importação');
// e apagar de vez, para voltar a importar o mesmo ficheiro sem duplicados
await page.locator('.batch-row').first().locator('button:has-text("Apagar")').click();
await page.click('.sheet button:has-text("Apagar as 5 transações")');
await page.waitForSelector('.toast:has-text("5 transações apagadas")');
await goto('/import');
await page.setInputFiles('input[type=file]', typed);
await page.waitForSelector('.counters');
ok((await page.innerText('.counters')).includes('0 duplicadas'), 'depois de apagar, o ficheiro volta a entrar sem duplicados');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
