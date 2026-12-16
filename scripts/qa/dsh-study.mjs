/* DSH can open StudyHub before it restores the selected session. A visible
   app shell at boot need not be the page still active after that restore. */
import { revealNavRow } from "./nav-reveal.mjs";

/** Wait for a usable navigation control, including the collapsed menu at 900px. */
export async function ensureStudy(page, { timeout = 60000 } = {}) {
  const app = page.locator(".study-app:visible").first();
  const ready = app.locator('.sidebar:visible [data-tour="nav"]:visible, .nav-menu-toggle:visible').first();
  const start = page.locator(".studyhub-page-empty:visible button:visible").first();
  const entry = page.getByRole("button", { name: "StudyHub", exact: true })
    .or(page.getByRole("tab", { name: /学习|Study/ })).first();
  const end = Date.now() + timeout;
  const left = () => Math.max(1, end - Date.now());
  while (Date.now() < end) {
    if (await ready.isVisible()) return app;
    if (await start.isVisible()) await start.click({ timeout: left() });
    else if (!await app.isVisible() && await entry.isVisible()) await entry.click({ timeout: left() });
    // A host may be mounting the plugin or switching back to a session.
    // Re-check which action is available instead of assuming either finished.
    try {
      await ready.waitFor({ timeout: Math.min(2500, left()) });
      return app;
    } catch (error) {
      if (error.name !== "TimeoutError" || Date.now() >= end) throw error;
    }
  }
  throw new Error("DSH did not open the StudyHub navigation");
}

/** Only replay read-only navigation when DSH itself has left the plugin.
 * Never repeat a download, upload or installation. */
export async function openStudyData(page, selector) {
  const away = page.locator('body:not(:has(.study-app:visible)) [role="textbox"]:visible').first();
  for (let attempt = 0; attempt < 2; attempt++) {
    const app = await ensureStudy(page);
    const category = app.locator('.settings-nav [data-category="data"]:visible').first();
    const pane = app.locator(selector).first();
    try {
      await (await revealNavRow(app, "settings")).click();
      await category.or(away).first().waitFor();
      if (await away.isVisible()) continue;
      await category.click();
      await pane.or(away).first().waitFor();
      if (await away.isVisible()) continue;
      await pane.waitFor({ state: "visible", timeout: 30000 });
      return pane;
    } catch (error) {
      if (attempt || error.name !== "TimeoutError" || !await away.isVisible()) throw error;
    }
  }
  throw new Error("DSH returned to the chat while opening StudyHub settings");
}
