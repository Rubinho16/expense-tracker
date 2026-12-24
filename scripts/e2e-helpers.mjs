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

/** Filtros da lista: abre a folha, limpa o grupo (cats | types | accs | period), escolhe os rótulos e fecha. */
export async function setFilter(page, group, ...labels) {
  await page.click('.filter-btn');
  await page.waitForSelector('.fsheet');
  const on = page.locator(`.fsheet [data-fgroup="${group}"] .fchip.on`);
  while ((await on.count()) > 0) await on.first().click();
  for (const l of labels) await page.locator(`.fsheet [data-fgroup="${group}"] .fchip`, { hasText: l }).first().click();
  await page.click('.fsheet .btn.primary');
  await page.waitForFunction(() => !document.querySelector('.fsheet'));
}

/** Entra no modo de seleção como no iPhone: toque longo numa linha (e deixa a seleção vazia). */
export async function enterSelect(page, index = 0) {
  const cdp = await page.context().newCDPSession(page);
  await page.locator('.tx-row').nth(index).scrollIntoViewIfNeeded();
  const b = await page.locator('.tx-row').nth(index).boundingBox();
  const p = { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForSelector('.selbar');
  await page.waitForTimeout(450);
  await page.click('.selbar button:has-text("Limpar")');
  await cdp.detach();
}
