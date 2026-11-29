/* Materials filters remember their open state (#1694). The independent batch organizer opens from its header button. */

const KEY = root => `study-sources-tools-open:v1:${root || ''}`;

/** Run `draw()` with a browser store that says 「筛选与分组」 of the library at `root` was left open; the store there was before is put back. */
export function withOpenSourcesTools(root, draw) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const kept = new Map([[KEY(root), 'true']]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); }, removeItem: key => { kept.delete(key); } } });
  try { return draw(); } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
  }
}

/** In a page showing 资料: open 「筛选与分组」 unless it is open already. */
export async function openSourcesTools(page) {
  const toggle = page.locator('.sources-page [data-tour="sources-tools"]');
  await toggle.waitFor();
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
}

/** 批量整理 in the 资料 header: a button of its own on the title row where it fits, else a checkable item of 更多 beside 添加资料. */
export async function bulkOrganizeControl(page) {
  const beside = page.locator('.sources-page__header .sh-page-header__title-row [data-tour="sources-organize-toggle"]');
  const more = page.locator('.sources-page__header [data-sources-more]');
  await beside.or(more).first().waitFor();
  if (await beside.count()) return { control: beside, folded: false, press: () => beside.press('Enter'), click: () => beside.click() };
  const item = page.getByRole('menuitemcheckbox', { name: /^(批量整理|Batch organize)$/ });
  const pick = async () => { await more.press('Enter'); await item.press('Enter'); };
  return { control: more, folded: true, press: pick, click: pick };
}

/** In a page showing 资料: enter bulk organization unless it is open already. */
export async function openSourcesOrganize(page) {
  const bulk = await bulkOrganizeControl(page);
  if (!await page.locator('.sources-page .source-organize').count()) await bulk.click();
}
