/* The day's practice start on the home page, pressed the way a learner presses it (#1751): the home has one paper card with one filled button. While
   that button is the practice itself (a round to resume, today's round) the start is on the card. While the card says something else first (no model yet,
   a draft to check, a new material, wrong answers, an exam), the same start is the first of the links under 其他开始方式. */

/**
 * The home's start button, visible, opening 其他开始方式 when it stands there: the one with the role name `name` (a string or a RegExp), or, without a
 * name, the one recorded as the home start (data-usage="home.start"). Waits for the card to be drawn and settled, so a fold is never opened on a card
 * that is still loading.
 */
export async function homeStartButton(page, name, { timeout = 30000, exact = false } = {}) {
  await page.locator('.desk .today-card:not([aria-busy])').first().waitFor({ timeout });
  const within = (scope) => (name === undefined ? scope.locator('[data-usage="home.start"]') : scope.getByRole('button', { name, exact })).first();
  const onCard = within(page.locator('.desk .today-card'));
  if (await onCard.isVisible()) return onCard;
  const more = page.locator('.desk-more').first();
  if (!await more.evaluate((element) => element.open)) await more.locator(':scope > summary').click({ timeout });
  const button = within(more);
  await button.waitFor({ timeout });
  return button;
}

export async function pressHomeStart(page, name, options = {}) {
  await (await homeStartButton(page, name, options)).click({ timeout: options.timeout ?? 30000 });
}
