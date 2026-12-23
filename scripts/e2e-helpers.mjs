// Passos comuns dos testes ponta a ponta da importação.

/** Responde à pergunta "Para que conta é este ficheiro?" (Nenhuma, se nada vier escolhido) e espera pela validação. */
export async function afterUpload(page, account = null, timeout = 30000) {
  const q = page.locator('text=Para que conta é este ficheiro?');
  await Promise.race([q.waitFor({ timeout }), page.locator('.counters').waitFor({ timeout })]).catch(() => {});
  if (await q.isVisible()) {
    if (account) await page.click(`.acc-list .row-btn:has-text("${account}")`);
    else if ((await page.locator('.acc-list .row-btn.selected').count()) === 0) await page.click('.acc-list .row-btn:has-text("Nenhuma")');
    await page.click('button:has-text("Continuar")');
  }
  await page.waitForSelector('.counters', { timeout });
  await answerDups(page);
}

/** Aceita as respostas sugeridas na pergunta dos duplicados (se aparecer). */
export async function answerDups(page) {
  if (await page.isVisible('.dup-ask')) {
    await page.click('.dup-ask .dup-none');
    await page.waitForFunction(() => !document.querySelector('.dup-ask'));
  }
}

/** Na validação, escolher a categoria deixa a ficha aberta (para validar lá): fecha-a. */
export async function closeEditor(page) {
  if ((await page.locator('.sheet .sheet-validate').count()) > 0) {
    await page.click('.sheet .sheet-head button[aria-label="Fechar"]');
  }
}
