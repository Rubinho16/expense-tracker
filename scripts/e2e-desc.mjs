// E2E das regras de descrição. Requer `npm run build` + `npx vite preview --port 4173`.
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
const goto = (h) => page.evaluate((x) => (location.hash = x), h);
const upload = async (file) => {
  await goto('/');
  await page.click('button:has-text("Importar CSV")');
  await page.setInputFiles('input[type=file]', file);
  await afterUpload(page);
};

await page.goto(APP);
await page.click('button.chip:has-text("Casa")');
await page.click('button.chip:has-text("Restaurantes")');
await page.click('button:has-text("Criar 2")');
await page.waitForSelector('h1:has-text("Transações")');

// 1. Criar uma regra em Definições
await page.click('button[aria-label="Definições"]');
await page.click('button:has-text("Regras de descrição")');
await page.waitForSelector('h1:has-text("Regras de descrição")');
ok(await page.isVisible('text=Ainda não tens regras de descrição'), 'sem regras no início');
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Quando a descrição for") input', 'senhorio exemplo');
await page.fill('.sheet label:has-text("Substituir por") input', 'Renda');
await page.click('.sheet button[type=submit]');
await page.waitForSelector('.list .drule');
ok((await page.innerText('.list')).includes('senhorio exemplo') && (await page.innerText('.list')).includes('→ Renda'), 'regra criada: senhorio exemplo → Renda');
// regra duplicada recusada
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Quando a descrição for") input', 'SENHORIO Exemplo');
await page.fill('.sheet label:has-text("Substituir por") input', 'Outra');
await page.click('.sheet button[type=submit]');
await page.waitForSelector('.sheet .error:has-text("Já existe uma regra")');
ok(true, 'regra duplicada (sem distinguir maiúsculas) recusada');
await page.click('.sheet button:has-text("Cancelar")');

// 2. Importar: a linha já aparece com a nova descrição
await upload(FIXTURE);
const renda = page.locator('.vrow:has-text("Renda")');
ok((await renda.count()) === 1, 'a linha do senhorio aparece como "Renda"');
ok((await renda.innerText()).includes('Original: Senhorio Exemplo') && (await renda.innerText()).includes('regra'), 'mostra a descrição original e que foi por regra');
ok((await page.locator('.vrow .v-title:text-is("Senhorio Exemplo")').count()) === 0, 'a descrição original já não é o título');

// 3. Renomear na validação, criando regra e aplicando às outras linhas iguais
await page.locator('.vrow .v-title:text-is("Mercadona")').first().click();
await page.waitForSelector('.sheet .desc-edit');
await page.fill('.sheet .desc-edit input[type=text]', 'Supermercado Mercadona');
ok((await page.innerText('.sheet .desc-edit')).includes('Usar também nas outras 3 linhas iguais'), 'oferece aplicar às outras 3 linhas iguais');
ok(!(await page.isChecked('.sheet .desc-edit .switch input')), 'a opção da regra vem desligada por defeito');
await page.check('.sheet .desc-edit .switch input');
await closeEditor(page); // fechar a ficha guarda a descrição (já não há botão "Guardar descrição")
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await page.locator('.vrow .v-title:text-is("Supermercado Mercadona")').count()) === 4, 'as 4 linhas Mercadona passaram a "Supermercado Mercadona"');

// 4. Renomear só uma linha (sem regra)
await page.locator('.vrow .v-title:text-is("Xuixo Castelló")').click();
await page.fill('.sheet .desc-edit input[type=text]', 'Pequeno-almoço');
ok(!(await page.isChecked('.sheet .desc-edit .switch input')), 'ao abrir de novo, a opção volta desligada');
await closeEditor(page); // fechar a ficha guarda a descrição (já não há botão "Guardar descrição")
await page.waitForFunction(() => !document.querySelector('.sheet'));
ok((await page.locator('.vrow .v-title:text-is("Pequeno-almoço")').count()) === 1, 'renomeada só esta linha');

// 5. Classificar e validar a Renda e o Pequeno-almoço
await page.locator('.vrow:has-text("Renda") .pill.cat').click();
await page.click('.sheet button.chip:has-text("Casa")');
await closeEditor(page);
await page.locator('.vrow:has-text("Renda") .pill.validate').click();
await page.waitForSelector('.toast:has-text("validada")');
await page.locator('.vrow:has-text("Pequeno-almoço") .pill.cat').click();
await page.click('.sheet button.chip:has-text("Restaurantes")');
await closeEditor(page);
await page.locator('.vrow:has-text("Pequeno-almoço") .pill.validate').click();
await page.waitForSelector('.toast:has-text("2 validada")', { timeout: 3000 }).catch(() => {});
await page.click('button[aria-label^="Sair"]');
await page.waitForSelector('.tx-row');
const titles = await page.locator('.tx-title').allInnerTexts();
ok(titles.includes('Renda') && titles.includes('Pequeno-almoço'), 'na lista geral ficaram "Renda" e "Pequeno-almoço": ' + titles.join(', '));
ok(!titles.includes('Senhorio Exemplo') && !titles.includes('Xuixo Castelló'), 'as descrições originais não aparecem na lista');

// 6. A regra criada na validação aparece em Definições
await goto('/desc-rules');
await page.waitForSelector('.list .drule');
const list = await page.innerText('.list');
ok(list.includes('Mercadona') && list.includes('→ Supermercado Mercadona'), 'regra Mercadona → Supermercado Mercadona criada a partir da validação');
ok(!list.includes('Pequeno-almoço'), 'renomear sem regra não criou regra');

// 7. Regra criada com uma importação por terminar: aplica-se às linhas por validar
await page.click('button:has-text("Adicionar")');
await page.fill('.sheet label:has-text("Quando a descrição for") input', 'Warner Bros.');
await page.fill('.sheet label:has-text("Substituir por") input', 'Cinema');
await page.click('.sheet button[type=submit]');
await page.waitForSelector('.list .drule:has-text("Cinema")');
await goto('/');
await page.click('.pending button:has-text("Continuar")');
await page.waitForSelector('.counters');
ok((await page.locator('.vrow .v-title:text-is("Cinema")').count()) === 1, 'a regra nova aplicou-se à linha por validar (Warner Bros. → Cinema)');
await page.click('.vfooter button:has-text("Descartar restantes")');
await page.click('.sheet button:has-text("Descartar restantes")');
await page.waitForSelector('.tx-row');

// 8. Próxima importação: aplica as regras automaticamente; a mesma linha continua a ser duplicada
const next = join(tmpdir(), 'e2e-desc.csv');
writeFileSync(
  next,
  'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
    'Transfer,Current,2026-11-09 01:00:00,2026-11-09 10:12:00,Senhorio Exemplo,-950.00,0.00,EUR,COMPLETED,902.57\n' +
    'Transfer,Current,2026-12-09 01:00:00,2026-12-09 10:12:00,Senhorio Exemplo,-950.00,0.00,EUR,COMPLETED,500.00\n' +
    'Card Payment,Current,2026-12-10 10:00:00,2026-12-11 10:00:00,MERCADONA,-9.99,0.00,EUR,COMPLETED,490.01\n',
);
await upload(next);
const c = (await page.innerText('.counters')).replace(/\s+/g, ' ');
ok(c.includes('1 duplicadas'), 'a renda de novembro (já validada) volta como duplicada: ' + c);
const newRenda = page.locator('.vrow:has-text("Renda"):not(.off)');
ok((await newRenda.count()) === 1 && (await newRenda.innerText()).includes('Casa') && (await newRenda.innerText()).includes('Alta'), 'a renda de dezembro já vem como "Renda", em Casa, confiança alta');
ok((await page.locator('.vrow .v-title:text-is("Supermercado Mercadona")').count()) === 1, '"MERCADONA" (maiúsculas) também foi substituída');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
