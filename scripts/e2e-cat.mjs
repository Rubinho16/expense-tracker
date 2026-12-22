// E2E: subcategorias, emojis nas categorias e botão ✕ da descrição. Requer `npm run build` + `npx vite preview --port 4173`.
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
const goto = (h) => page.evaluate((x) => (location.hash = x), h);

await page.goto(APP);
await page.click('button.chip:has-text("Casa")');
await page.click('button:has-text("Criar 1")');
await page.waitForSelector('h1:has-text("Transações")');
await goto('/categories');
await page.waitForSelector('h1:has-text("Categorias")');

// 1. Emoji sugerido pelo nome
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Nome") input', 'Supermercado');
ok((await page.innerText('.sheet .emoji-picker .label')).includes('🛒') && (await page.innerText('.sheet .emoji-picker .label')).includes('sugerido pelo nome'), 'emoji sugerido pelo nome: 🛒');
await page.fill('.sheet label:has-text("Nome") input', 'Viagens');
ok((await page.innerText('.sheet .emoji-picker .label')).includes('✈️'), 'muda com o nome: Viagens → ✈️');

// 2. Escrever um emoji com vários códigos (o que antes ficava bloqueado)
await page.fill('.sheet .emoji-input', '👨‍👩‍👧');
ok((await page.innerText('.sheet .emoji-picker .label')).includes('👨‍👩‍👧') && !(await page.innerText('.sheet .emoji-picker .label')).includes('sugerido'), 'escrever 👨‍👩‍👧 funciona e deixa de ser automático');
await page.fill('.sheet .emoji-input', '🇵🇹');
ok((await page.innerText('.sheet .emoji-picker .label')).includes('🇵🇹'), 'escrever 🇵🇹 (bandeira) também funciona');
// escolher na grelha
await page.click('.sheet .emoji-btn:text-is("✈️")');
ok(await page.isVisible('.sheet .emoji-btn.on:text-is("✈️")'), 'escolher ✈️ na grelha');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await page.innerText('.cat-tree')).includes('✈️') && (await page.innerText('.cat-tree')).includes('Viagens'), 'categoria Viagens ✈️ criada');

// 3. Subcategoria pelo botão ＋ da categoria Casa
await page.click('button[aria-label="Adicionar subcategoria: Casa"]');
await page.waitForSelector('.sheet:has-text("Nova subcategoria de Casa")');
await page.fill('.sheet label:has-text("Nome") input', 'Renda');
ok((await page.innerText('.sheet .emoji-picker .label')).includes('🔑'), 'subcategoria Renda: emoji 🔑 sugerido');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
await page.click('button[aria-label="Adicionar subcategoria: Casa"]');
await page.fill('.sheet label:has-text("Nome") input', 'Eletricidade');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
const tree = await page.locator('.cat-tree .row').allInnerTexts();
const names = tree.map((r) => r.replace(/[^\p{L}\s-]/gu, '').trim().split(/\s+/)[0]);
ok(JSON.stringify(names) === JSON.stringify(['Casa', 'Renda', 'Eletricidade', 'Viagens']), 'árvore: Casa > Renda, Eletricidade; Viagens: ' + names.join(', '));
ok((await page.locator('.cat-tree .row.sub').count()) === 2, '2 subcategorias indentadas');

// 4. Editar uma categoria existente e mudar o emoji (antes não dava)
await page.locator('.cat-tree .row:has-text("Viagens") button[aria-label="Editar"]').click();
await page.fill('.sheet .emoji-input', '🏖️');
await page.click('.sheet button[type=submit]');
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await page.innerText('.cat-tree')).includes('🏖️'), 'editar: emoji mudado para 🏖️');

// 5. Registo manual: escolher a subcategoria
await goto('/new');
await page.waitForSelector('.amount-input');
await page.fill('.amount-input', '950');
await page.click('.chips button.chip:has-text("Casa")');
ok(await page.isVisible('.subchips'), 'tocar em Casa mostra as subcategorias');
ok(await page.isVisible('.subchips .chip.selected:has-text("Só Casa")'), 'Casa fica logo selecionada ("Só Casa")');
await page.click('.subchips button.chip:has-text("Renda")');
// 6. ✕ na descrição
await page.fill('input[aria-label="Descrição (opcional)"]', 'texto comprido para apagar de uma vez');
ok(await page.isVisible('.clear-btn'), 'aparece o ✕ quando há texto');
await page.click('.clear-btn');
ok((await page.inputValue('input[aria-label="Descrição (opcional)"]')) === '', 'o ✕ apaga o texto todo');
ok(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Descrição (opcional)'), 'o campo continua com o foco (teclado aberto)');
ok(!(await page.isVisible('.clear-btn')), 'sem texto, o ✕ desaparece');
await page.fill('input[aria-label="Descrição (opcional)"]', 'Renda dezembro');
await page.click('button[type=submit]');
await page.waitForSelector('.tx-row');
ok((await page.innerText('.tx-row')).includes('Casa › Renda'), 'a lista mostra "Casa › Renda"');

// 7. Outra despesa diretamente em Casa (3 toques: montante, Casa, Guardar)
await goto('/new');
await page.waitForSelector('.amount-input');
await page.fill('.amount-input', '20');
await page.click('.chips button.chip:has-text("Casa")');
await page.click('button[type=submit]');
await page.waitForFunction(() => document.querySelectorAll('.tx-row').length === 2);
ok(true, 'despesa em "Casa" com 3 toques mesmo com subcategorias');

// 8. Filtro por Casa inclui a subcategoria; filtro por Renda só a subcategoria
await page.selectOption('.cat-filter', { label: '🏠 Casa' });
ok((await page.locator('.tx-row').count()) === 2, 'filtro "Casa" inclui Casa › Renda (2)');
const rendaOpt = await page.locator('.cat-filter option:has-text("Renda")').getAttribute('value');
await page.selectOption('.cat-filter', rendaOpt);
ok((await page.locator('.tx-row').count()) === 1, 'filtro "Renda" só a subcategoria (1)');
await page.selectOption('.cat-filter', '');
await page.fill('input.search', 'renda');
ok((await page.locator('.tx-row').count()) === 1, 'pesquisa encontra pelo nome da subcategoria');
await page.fill('input.search', '');

// 9. Mudar categoria em lote para uma subcategoria
await page.click('button[aria-label="Selecionar várias"]');
await page.click('.selbar button:has-text("Selecionar todas (2)")');
await page.click('.selbar button:has-text("Categoria")');
await page.click('.sheet .chips button.chip:has-text("Casa")');
ok(await page.isVisible('.sheet .subchips'), 'em lote: tocar em Casa abre as subcategorias (o painel não fecha)');
await page.click('.sheet .subchips button.chip:has-text("Eletricidade")');
await page.waitForSelector('.toast:has-text("Categoria alterada em 2")');
// a lista recarrega logo a seguir ao aviso
await page.waitForFunction(() => [...document.querySelectorAll('.tx-row')].every((r) => r.textContent.includes('Eletricidade')), null, { timeout: 5000 }).catch(() => {});
const rows = await page.locator('.tx-row').allInnerTexts();
ok(rows.every((r) => r.includes('Casa › Eletricidade')), 'as 2 passaram para Casa › Eletricidade');

// 10. Apagar a principal: apaga as subcategorias e move as transações
await goto('/categories');
await page.locator('.cat-tree .row:not(.sub):has-text("Casa") button[aria-label="Apagar"]').click();
await page.waitForSelector('.sheet:has-text("Apagar \\"Casa\\"")');
const dlg = await page.innerText('.sheet');
ok(dlg.includes('2 transações') && dlg.includes('2 subcategorias dela também são apagadas'), 'aviso: 2 transações e 2 subcategorias');
const vOpt = await page.locator('.sheet select option:has-text("Viagens")').getAttribute('value');
await page.selectOption('.sheet select', vOpt);
await page.click('.sheet .btn.danger');
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await page.locator('.cat-tree .row').count()) === 1, 'só sobra Viagens');
await goto('/');
await page.waitForSelector('.tx-row');
ok((await page.locator('.tx-row').allInnerTexts()).every((r) => r.includes('Viagens')), 'as transações foram para Viagens');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
