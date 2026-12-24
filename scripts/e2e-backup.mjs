// E2E de exportar, partilhar, restaurar e lembrete. Requer `npm run build` + `npx vite preview --port 4173`.
import { chromium } from 'playwright-core';
import { afterUpload, answerDups, closeEditor } from './e2e-helpers.mjs';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { createHash } from 'node:crypto';

const APP = process.env.APP_URL ?? 'http://localhost:4173/';
const CHROME = process.env.CHROME ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const FIXTURE = fileURLToPath(new URL('../fixtures/revolut-exemplo-testes.csv', import.meta.url));

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const problems = [];
const ok = (cond, msg) => {
  if (!cond) problems.push('FALHOU: ' + msg);
  console.log((cond ? 'ok   ' : 'FAIL ') + msg);
};
const newPage = async (opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-PT', hasTouch: true, isMobile: true, acceptDownloads: true, ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push('console: ' + m.text()));
  return { ctx, page };
};
const goto = async (page, hash) => {
  await page.evaluate((h) => (location.hash = h), hash);
};

/** 15 transações via importação do CSV (todas validadas). */
async function seed(page) {
  await page.goto(APP);
  await page.click('button.chip:has-text("Casa")');
  await page.click('button.chip:has-text("Lazer")');
  await page.click('button:has-text("Criar 2")');
  await page.click('button:has-text("Importar CSV")');
  await page.setInputFiles('input[type=file]', FIXTURE);
  await afterUpload(page);
  await page.click('.counter:has-text("por classificar")');
  await page.check('.selectall input');
  await page.click('.bulkbar button:has-text("Categoria")');
  await page.click('.sheet button.chip:has-text("Casa")');
  await closeEditor(page);
  await page.click('.counter:has-text("linhas")');
  await page.click('.vfooter .btn.primary');
  await page.waitForSelector('.vfooter .btn.primary:has-text("Concluir importação")');
  await page.click('.vfooter .btn.primary');
  await page.click('.sheet button:has-text("Concluir")');
  await page.waitForSelector('.sheet:has-text("Importação concluída")');
  await page.click('.sheet button:has-text("Concluir")');
  await page.waitForSelector('.tx-row');
}

// ── Dispositivo A: com partilha de ficheiros (simulada) ──
const A = await newPage();
await A.ctx.addInitScript(() => {
  window.__shared = [];
  const b64 = (buf) => {
    let s = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  Object.defineProperty(navigator, 'canShare', { value: (d) => !!d?.files?.length, configurable: true });
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: async (d) => {
      const files = await Promise.all(d.files.map(async (f) => ({ name: f.name, type: f.type, size: f.size, b64: b64(await f.arrayBuffer()) })));
      window.__shared.push({ title: d.title, files });
    },
  });
});
await seed(A.page);
ok((await A.page.locator('.tx-row').count()) === 15, 'dispositivo A: 15 transações');

// Menu ⋮ → Exportar e backup
await A.page.click('button[aria-label="Mais opções"]');
await A.page.click('.sheet button:has-text("Exportar e backup")');
await A.page.waitForSelector('h1:has-text("Exportar e backup")');
ok((await A.page.innerText('#last-backup')).includes('Ainda não fizeste backup'), 'antes de partilhar: "Ainda não fizeste backup"');

// Excel sozinho não conta como backup
await A.page.click('.opt:has(strong:text-is("Excel"))');
await A.page.waitForSelector('.opt.on:has(strong:text-is("Excel"))');
await A.page.waitForSelector('button.primary:not([disabled]):has-text("Partilhar")');
await A.page.click('button.primary:has-text("Partilhar")');
await A.page.waitForSelector('.ok-msg');
let shared = await A.page.evaluate(() => window.__shared);
ok(shared.length === 1 && shared[0].files.length === 1 && /^expense-tracker-\d{4}-\d{2}-\d{2}\.xlsx$/.test(shared[0].files[0].name), 'Excel: 1 ficheiro ' + shared[0]?.files[0]?.name);
ok(shared[0].files[0].type.includes('spreadsheetml'), 'tipo MIME do Excel');
ok((await A.page.innerText('#last-backup')).includes('Ainda não fizeste backup'), 'partilhar só o Excel não regista backup');

// Ambos (por defeito) → regista o backup
await A.page.click('.opt:has(strong:text-is("Ambos"))');
await A.page.waitForSelector('.opt.on:has(strong:text-is("Ambos"))');
await A.page.waitForSelector('button.primary:not([disabled]):has-text("Partilhar")');
await A.page.click('button.primary:has-text("Partilhar")');
await A.page.waitForFunction(() => window.__shared.length === 2);
shared = await A.page.evaluate(() => window.__shared);
const names = shared[1].files.map((f) => f.name);
ok(names.length === 2 && names.some((n) => /^expense-tracker-\d{4}-\d{2}-\d{2}\.xlsx$/.test(n)) && names.some((n) => /^expense-tracker-backup-\d{4}-\d{2}-\d{2}\.zip$/.test(n)), 'Ambos: ' + names.join(' + '));
await A.page.waitForFunction(() => document.querySelector('#last-backup')?.textContent?.includes('hoje'));
ok(true, '"Último backup: hoje" depois de partilhar o backup');

// Conteúdo do ZIP
const zip = shared[1].files.find((f) => f.name.endsWith('.zip'));
const zipBytes = Buffer.from(zip.b64, 'base64');
const files = unzipSync(new Uint8Array(zipBytes));
const manifest = JSON.parse(strFromU8(files['manifest.json']));
ok(manifest.appName === 'expense-tracker' && manifest.schemaVersion === 5, 'manifest: appName e schemaVersion');
ok(manifest.counts.transactions === 15 && manifest.counts.categories === 2 && manifest.counts.rules === 9, 'manifest: 15 transações, 2 categorias, 9 regras');
ok(manifest.checksum === createHash('sha256').update(files['backup.json']).digest('hex'), 'checksum SHA-256 do backup.json confere');
const zipPath = join(tmpdir(), 'e2e-backup.zip');
writeFileSync(zipPath, zipBytes);

// Lembrete: simula 10 dias sem backup (e transações mais recentes)
await A.page.evaluate(async () => {
  await new Promise((resolve, reject) => {
    const open = indexedDB.open('expense-tracker');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('settings', 'readwrite');
      const st = tx.objectStore('settings');
      const get = st.get('main');
      get.onsuccess = () => {
        st.put({ ...get.result, lastBackupAt: new Date(Date.now() - 10 * 86400000).toISOString() });
      };
      tx.oncomplete = () => resolve(undefined);
      tx.onerror = () => reject(tx.error);
    };
  });
});
await goto(A.page, '/');
await A.page.reload();
await A.page.waitForSelector('.reminder');
ok((await A.page.innerText('.reminder')).includes('Não fazes backup há 10 dias'), 'lembrete: "Não fazes backup há 10 dias"');
await A.page.click('.reminder button:has-text("Partilhar agora")');
await A.page.waitForSelector('h1:has-text("Exportar e backup")');
ok(true, '"Partilhar agora" abre o ecrã de backup');
// desligar o lembrete
await A.page.uncheck('.switch input');
await goto(A.page, '/');
await A.page.waitForSelector('h1:has-text("Transações")');
ok(!(await A.page.isVisible('.reminder')), 'com o lembrete desligado não aparece aviso');

// ── Alternativa sem Web Share: descarrega os ficheiros ──
const B = await newPage();
await B.ctx.addInitScript(() => {
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
});
await seed(B.page);
await goto(B.page, '/backup');
await B.page.waitForSelector('button.primary:has-text("Partilhar")');
const downloads = [];
B.page.on('download', (d) => downloads.push(d.suggestedFilename()));
await B.page.click('button.primary:has-text("Partilhar")');
await B.page.waitForFunction(() => document.querySelector('.ok-msg')?.textContent?.includes('descarregados'));
await B.page.waitForTimeout(1200);
ok(downloads.length === 2 && downloads.some((d) => d.endsWith('.xlsx')) && downloads.some((d) => d.endsWith('.zip')), 'sem Web Share: descarrega 2 ficheiros: ' + downloads.join(' + '));
await B.ctx.close();

// ── Dispositivo C: vazio → restaurar ──
const C = await newPage();
await C.page.goto(APP);
await C.page.click('button:has-text("Ignorar por agora")');
await C.page.waitForSelector('h1:has-text("Transações")');
await goto(C.page, '/backup');
await C.page.waitForSelector('h1:has-text("Exportar e backup")');
await C.page.setInputFiles('.card input[type=file]', zipPath);
await C.page.waitForSelector('.restore-ready');
const summary = await C.page.innerText('.restore-ready [role=status]');
console.log('info  ' + summary.replace(/\s+/g, ' '));
ok(/Backup de \d{2}\/\d{2}\/\d{4} · 15 transações · 2 categorias · 9 regras/.test(summary.replace(/\u00a0/g, ' ')), 'resumo antes de aplicar');
await C.page.click('.restore-ready button:has-text("Juntar")');
await C.page.waitForSelector('.sheet:has-text("Restauro concluído")');
let result = await C.page.innerText('.sheet');
ok(result.includes('Transações: 15 adicionadas · 0 atualizadas · 0 ignoradas'), 'restaurar num dispositivo vazio: 15 adicionadas (' + result.replace(/\s+/g, ' ') + ')');
await C.page.click('.sheet button:has-text("Concluir")');
await goto(C.page, '/');
await C.page.waitForSelector('.tx-row');
ok((await C.page.locator('.tx-row').count()) === 15, 'dispositivo C: 15 transações (100% das do backup)');
await C.page.click('.filter-btn');
const cats = await C.page.locator('.fsheet [data-fgroup="cats"] .fchip').allInnerTexts();
await C.page.click('.fsheet .btn.primary');
ok(cats.some((c) => c.includes('Casa')) && cats.some((c) => c.includes('Lazer')), 'categorias restauradas');

// restaurar o mesmo backup outra vez em "juntar": nada se duplica
await goto(C.page, '/backup');
await C.page.setInputFiles('.card input[type=file]', zipPath);
await C.page.waitForSelector('.restore-ready');
await C.page.click('.restore-ready button:has-text("Juntar")');
await C.page.waitForSelector('.sheet:has-text("Restauro concluído")');
result = await C.page.innerText('.sheet');
ok(result.includes('Transações: 0 adicionadas · 0 atualizadas · 15 ignoradas'), 'juntar outra vez: 0 adicionadas, 15 ignoradas');
await C.page.click('.sheet button:has-text("Concluir")');
await goto(C.page, '/');
await C.page.waitForSelector('.tx-row');
ok((await C.page.locator('.tx-row').count()) === 15, 'continuam 15 transações (sem duplicados)');

// um ficheiro inválido é recusado sem alterar nada
const badPath = join(tmpdir(), 'e2e-invalido.zip');
writeFileSync(badPath, 'isto não é um zip');
await goto(C.page, '/backup');
await C.page.setInputFiles('.card input[type=file]', badPath);
await C.page.waitForSelector('.error:has-text("não é um ZIP válido")');
ok(true, 'ZIP inválido recusado com mensagem clara');
// um ZIP adulterado (checksum)
const tampered = new Uint8Array(zipBytes);
const files2 = unzipSync(tampered);
const { zipSync, strToU8 } = await import('fflate');
const tamperedZip = zipSync({ 'backup.json': strToU8(strFromU8(files2['backup.json']).replace('Mercadona', 'Mercadonx')), 'manifest.json': files2['manifest.json'] });
const tamperedPath = join(tmpdir(), 'e2e-adulterado.zip');
writeFileSync(tamperedPath, tamperedZip);
await C.page.setInputFiles('.card input[type=file]', tamperedPath);
await C.page.waitForSelector('.error:has-text("corrompido")');
ok(true, 'ZIP adulterado recusado (checksum)');

// substituir: exige confirmação explícita
await C.page.setInputFiles('.card input[type=file]', zipPath);
await C.page.waitForSelector('.restore-ready');
await C.page.click('.restore-ready button:has-text("Substituir")');
await C.page.waitForSelector('.sheet:has-text("Substituir todos os dados?")');
ok(await C.page.isDisabled('.sheet .btn.danger'), 'Substituir tudo desativado até confirmar');
await C.page.check('.sheet .switch input');
ok(!(await C.page.isDisabled('.sheet .btn.danger')), 'ativo depois de marcar a confirmação');
const dl = C.page.waitForEvent('download');
await C.page.click('.sheet button:has-text("Descarregar primeiro um backup")');
ok(/^expense-tracker-backup-\d{4}-\d{2}-\d{2}\.zip$/.test((await dl).suggestedFilename()), 'oferece descarregar o backup dos dados atuais primeiro');
await C.page.click('.sheet .btn.danger');
await C.page.waitForSelector('.sheet:has-text("Restauro concluído")');
result = await C.page.innerText('.sheet');
ok(result.includes('Transações: 15 adicionadas'), 'substituir: dados repostos (' + result.replace(/\s+/g, ' ') + ')');

await browser.close();
if (problems.length) {
  console.log('\nPROBLEMAS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nTudo ok');
