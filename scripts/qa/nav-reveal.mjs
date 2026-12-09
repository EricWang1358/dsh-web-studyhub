/* A sidebar row on screen, the way a learner gets to it (#654, #657): in a workspace too narrow for the sidebar it is in a drawer behind the top
   bar's menu button, and a page the main list does not hold is folded into 「更多」. Browser tests and QA walks call this before they click a row,
   so they press what a learner presses instead of reaching into a closed fold. */

/** On the active StudyHub surface, reveal the preferred row or a direct row offered by an older installation. */
async function revealRow(scope, ids, { timeout = 30000 } = {}) {
  // A host can supply the locator for a single mounted StudyHub seat. Its native drawer can live above that seat.
  const page = typeof scope.page === 'function' ? scope.page() : scope;
  const rail = scope.locator('.sidebar:visible').filter({ has: page.locator('[data-tour="nav"]') }).first();
  const menu = scope.locator('.nav-menu-toggle:visible').first();
  const drawer = page.locator('.nav-drawer:visible .sidebar').first();
  await rail.or(menu).or(drawer).first().waitFor({ timeout });
  if (!await rail.count() && !await drawer.count()) {
    await menu.click();
    await drawer.waitFor({ timeout });
  }
  const sidebar = await drawer.count() ? drawer : rail;
  const selector = id => `[data-tour="nav-${id}"]`;
  await sidebar.locator(ids.map(selector).join(', ')).first().waitFor({ state: 'attached', timeout });
  const id = await sidebar.locator(selector(ids[0])).count() ? ids[0] : ids[1];
  const row = sidebar.locator(selector(id)).first();
  const folded = await row.evaluate(element => { const fold = element.closest('details'); return !!fold && !fold.open; });
  if (folded) {
    await sidebar.locator('[data-tour="nav-more"]').first().click();
    await row.waitFor({ state: 'visible', timeout });
  }
  return { id, row };
}

export async function revealNavRow(page, id, options) {
  return (await revealRow(page, [id], options)).row;
}

async function revealGroupedEntry(page, parent, child, usage, options) {
  const { id, row } = await revealRow(page, [parent, child], options);
  if (id === child) return row;
  await row.click(options);
  return page.locator(`[data-usage="${usage}"]`);
}

/** A fresh open, a reload too, starts at 学习库 (#1751): 今日 is reached through the sidebar's 待办 row, as a learner gets there. */
export async function openTodayBoard(page, options = {}) {
  await page.locator('[data-usage-area="library"]').waitFor({ timeout: options.timeout ?? 30000 });
  await (await revealNavRow(page, 'board', options)).click();
}

export function revealCourseView(page, id, options) {
  return revealGroupedEntry(page, 'outline', id, `outline.open-${id}`, options);
}

export function revealExamStep(page, step, options) {
  const oldPage = { coach: 'examcoach', prep: 'examprep', mock: 'exam' }[step];
  return revealGroupedEntry(page, 'examhub', oldPage, `examhub.${step}`, options);
}

/** Open the measured page through the controls present in this build and confirm the route before sampling. */
export async function openQaPage(page, id) {
  const step = { exam: 'mock', examprep: 'prep', examcoach: 'coach' }[id];
  const control = step ? await revealExamStep(page, step)
    : ['book', 'skeleton', 'graph'].includes(id) ? await revealCourseView(page, id) : await revealNavRow(page, id);
  // The former book row opens the outline until the course has a written book.
  const legacyBook = id === 'book' && await control.getAttribute('data-tour') === 'nav-book';
  await control.click();
  const destination = page.locator(legacyBook ? '.study-app:is([data-usage-area="book"], [data-usage-area="outline"])'
    : `.study-app[data-usage-area="${id}"]`);
  await destination.waitFor();
  return destination.getAttribute('data-usage-area');
}

/** Open the first deck's Manage page the way a learner does: the home row's more menu, then 管理题组. */
export async function openManagePage(page) {
  await openQaPage(page, 'library');
  const row = page.locator('[data-deck-id]').first();
  await row.waitFor();
  await row.locator('.sh-menu-anchor button[aria-haspopup="menu"]').click();
  const item = page.getByRole('menuitem', { name: /管理题组|Manage deck/i }).first();
  await item.click();
  const destination = page.locator('.study-app[data-usage-area="manage"]');
  await destination.waitFor();
  return destination.getAttribute('data-usage-area');
}
