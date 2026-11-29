/* 标生词 on the practice page, the way a learner reaches it (#1752): a checkable item of 更多 (W is its key). The page says that marking is on with the
   mode bar and `.review-body.is-marking`; the menu item says it with aria-checked. */

export const isMarking = async (page) => await page.locator('.review-body.is-marking').count() > 0;

/** Picks 更多 › 标生词 with the mouse: turns marking on, or off when it is on. */
export async function pickMarkTerms(page, { timeout = 15000 } = {}) {
  await page.locator('.review-more-trigger').click({ timeout });
  await page.locator('[role="menu"] [data-usage="review.terms"]').click({ timeout });
}

/** What the menu item reports, read from the open menu; the menu is closed again. */
export async function markTermsChecked(page) {
  await page.locator('.review-more-trigger').click();
  const checked = await page.locator('[role="menu"] [data-usage="review.terms"]').getAttribute('aria-checked');
  await page.keyboard.press('Escape');
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  return checked;
}
