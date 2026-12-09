/* node scripts/qa/perf-browser.mjs [--library <dir> | --seed 600] [--lang zh|en] [--theme dark|light] [--width 1440|420]
                                    [--cards 10000 --decks 20] [--manage-only [--manage-depth] | --catalogue-only] [--out output/perf/browser] [--idle-seconds 15] [--json <file>]
   Browser-side cost of the study panel against a large library. The panel (dist/app.js, so run `npm run build`
   first) is served by the real preview host (fake model, no network, secrets removed) and driven in Chromium.
   Measured, per page of the sidebar: DOM nodes, JS heap (after a forced collection), long tasks (> 50 ms) and the
   script/layout/style time spent while the page opens; plus the first render (time until the sidebar is enabled),
   the snapshot payload (bytes and JSON.parse time in the page) and the main-thread cost of polling for a while.
   --library copies a real library to --work first (read-only on the original); --seed N writes a synthetic one
   (scripts/qa/perf-seed.mjs, default 600 sources). Screenshots land in --out.
   --manage-only measures Manage with the synthetic one-deck, 10,000-question seed.
   --manage-depth adds an accelerated traversal of that deck after the early scroll sample. */
/* global window, document, performance, PerformanceObserver */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPreviewServer, previewCall } from "../preview-server.mjs";
import { createFakeModel } from "../fake-model.mjs";
import { launchChromium } from "./browser.mjs";
import { openPopup, pick } from "./pick.mjs";
import { openManagePage, openQaPage, revealNavRow } from "./nav-reveal.mjs";
import { scrubProcessEnv } from "./env.mjs";
import { seedLibrary } from "./perf-seed.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const round = (value, digits = 1) => Number(Number(value).toFixed(digits));

const PAGES = ["library", "sources", "generate", "wrongbook", "exam", "dashboard", "skeleton", "workflows", "settings"];

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const [name, inline] = argv[i].slice(2).split("=");
    values[name] = inline ?? (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true);
  }
  return values;
}

async function metrics(cdp) {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map((item) => [item.name, item.value]));
}
async function settledHeapMb(cdp) {
  await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
  return (await metrics(cdp)).JSHeapUsedSize / 1048576;
}

async function measureCatalogue(page) {
  const trigger = page.locator('[data-tour="home-course"] [role="combobox"]');
  const search = page.locator('.map-toolbar input[type="search"]');
  const row = id => page.locator('[data-deck-id="' + id + '"]');
  const courseSwitches = [];
  for (const [course, id, hidden] of [
    ['Course 02', 'deck-1', 'deck-2'],
    ['Course 03', 'deck-2', 'deck-1'],
    ['Course 02', 'deck-1', 'deck-2'],
  ]) {
    await trigger.click();
    const popup = openPopup(page);
    const option = popup.getByRole('option', { name: new RegExp('^' + course + '(?:\\s|$)') }).first();
    await option.waitFor();
    const started = performance.now();
    await option.click();
    await Promise.all([row(id).waitFor(), row(hidden).waitFor({ state: 'hidden' })]);
    const readyMs = round(performance.now() - started);
    await popup.waitFor({ state: 'hidden' });
    const focus = await trigger.evaluate(node => document.activeElement === node ? 'trigger' : document.activeElement?.tagName);
    courseSwitches.push({ course, readyMs, visibleDecks: await page.locator('[data-deck-id]').count(), focus });
  }
  const started = performance.now();
  await search.fill('Course 03');
  await row('deck-2').waitFor();
  await row('deck-1').waitFor({ state: 'hidden' });
  const searchMs = round(performance.now() - started);
  await search.press('Escape');
  await row('deck-1').waitFor();
  assert.equal(await search.inputValue(), '');
  return { courseSwitches, searchMs };
}

async function scrollSample(page) {
  return page.locator('.manage-cards').evaluate(async node => {
    let scroller = node.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /auto|scroll/.test(window.getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    scroller ||= document.scrollingElement;
    const original = scroller.scrollTop;
    const nextFrame = () => new Promise(resolve => window.requestAnimationFrame(resolve));
    const begin = await nextFrame();
    let last = begin;
    let frames = 0;
    let worstFrameMs = 0;
    while (last - begin < 600) {
      const now = await nextFrame();
      frames++;
      worstFrameMs = Math.max(worstFrameMs, now - last);
      last = now;
      scroller.scrollTop = original + Math.min(600, now - begin);
    }
    const scrollPx = Math.abs(scroller.scrollTop - original);
    scroller.scrollTop = original;
    return { frames, fps: Math.round(frames * 1000 / (last - begin)), worstFrameMs: Math.round(worstFrameMs), scrollPx };
  });
}

async function measureManageDepth(page, cdp) {
  const rowSelector = ".manage-cards .manage-card";
  const rows = page.locator(rowSelector);
  const marker = page.locator(".manage-cards [data-chunk-end]");
  const group = index => page.locator(`.manage-cards [data-manage-window-chunk="${index}"] .manage-card`);
  const sample = async (reachedCards) => ({
    reachedCards, drawnCards: await rows.count(),
    domNodes: await page.evaluate(() => document.getElementsByTagName("*").length),
    heapMb: round(await settledHeapMb(cdp)),
  });
  const checkpoints = new Set([1200, 3000, 6000, 10000]);
  let reached = await rows.count();
  const samples = [await sample(reached)];
  const longBefore = await page.evaluate(() => window.__perf.longTasks.length);
  const started = performance.now();
  const firstGroup = await group(0).count();
  if (firstGroup) {
    for (let index = 0; reached < 10000; index++) {
      await group(index).last().evaluate(node => node.scrollIntoView({ block: "end", behavior: "instant" }));
      const next = group(index + 1);
      await next.first().waitFor();
      reached += await next.count();
      if (checkpoints.has(reached)) samples.push(await sample(reached));
    }
  } else {
    while (await marker.count()) {
      await marker.evaluate(node => node.scrollIntoView({ block: "end", behavior: "instant" }));
      await page.waitForFunction(([selector, previous]) => document.querySelectorAll(selector).length > previous, [rowSelector, reached]);
      reached = await rows.count();
      if (checkpoints.has(reached)) samples.push(await sample(reached));
    }
  }
  assert.equal(reached, 10000, "The depth probe reached all 10,000 cards");
  const elapsedMs = round(performance.now() - started, 0);
  const longTasks = await page.evaluate((from) => window.__perf.longTasks.slice(from), longBefore);
  return { samples, elapsedMs, longTasks: longTasks.length, longTaskMs: round(longTasks.reduce((sum, task) => sum + task.ms, 0), 0),
    worstLongTaskMs: round(Math.max(0, ...longTasks.map(task => task.ms)), 0) };
}

export async function runBrowserBaseline(options = {}) {
  scrubProcessEnv();
  const manageOnly = options["manage-only"] === true;
  const catalogueOnly = options["catalogue-only"] === true;
  const manageDepth = options["manage-depth"] === true;
  if (manageDepth && (!manageOnly || catalogueOnly || (options.cards !== undefined && Number(options.cards) !== 10000)
      || (options.decks !== undefined && Number(options.decks) !== 1))) {
    throw new Error("--manage-depth requires --manage-only with the one-deck, 10,000-card fixture");
  }
  const lang = options.lang ?? "zh", theme = options.theme ?? "dark", width = Number(options.width ?? 1440);
  const out = resolve(options.out ?? join(repoRoot, "output/perf/browser", `${lang}-${theme}-${width}`));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const root = resolve(options.work ?? join(out, "library"));
  const seeded = options.library ? null : await (async () => {
    mkdirSync(root, { recursive: true });
    const seedOptions = { sources: Number(options.seed ?? 600) };
    if (manageOnly) Object.assign(seedOptions, { decks: 1, cards: 10000 });
    if (catalogueOnly) Object.assign(seedOptions, { decks: 20, cards: 10000 });
    if (options.decks !== undefined) seedOptions.decks = Number(options.decks);
    if (options.cards !== undefined) seedOptions.cards = Number(options.cards);
    return seedLibrary(root, seedOptions);
  })();
  if (options.library) { rmSync(root, { recursive: true, force: true }); cpSync(resolve(options.library), root, { recursive: true }); }
  const server = await createPreviewServer({
    libraryRoot: root, home: join(out, "home"), port: 0, model: createFakeModel({ latencyMs: 0 }), measureSnapshot: true,
  });
  let browser;
  const launch = () => launchChromium({ args: [`--lang=${lang === "en" ? "en-US" : "zh-CN"}`, "--enable-precise-memory-info", "--js-flags=--expose-gc"] });
  const result = { lang, theme, width, node: process.version, platform: process.platform, library: seeded || { copiedFrom: "real library" }, consoleErrors: [], pageErrors: [] };
  try {
    browser = await launch();
    result.chromium = browser.version();
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, locale: lang === "en" ? "en-US" : "zh-CN", colorScheme: theme });
    await context.addInitScript(([language, scheme]) => {
      try { localStorage.setItem("study-ui-language", language); localStorage.setItem("study-theme", scheme); } catch { /* storage blocked */ }
      window.__perf = { longTasks: [], snapshots: [] };
      try {
        new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__perf.longTasks.push({ at: entry.startTime, ms: entry.duration }); }).observe({ entryTypes: ["longtask"] });
      } catch { /* longtask unsupported */ }
      const original = window.fetch;
      window.fetch = async (...args) => {
        const requestedAt = performance.now();
        const response = await original(...args);
        try {
          if (String(args[0]).endsWith("/api/call") && JSON.parse(args[1]?.body || "{}").action === "snapshot") {
            const text = await response.clone().text();
            const receivedAt = performance.now();
            const parsed = JSON.parse(text);
            const parsedAt = performance.now();
            const timing = Object.fromEntries((response.headers.get('Server-Timing') || '').split(',').filter(Boolean).map(entry => {
              const [name, duration] = entry.trim().split(';dur=');
              return [name, Number(duration)];
            }));
            const roundTripMs = receivedAt - requestedAt;
            window.__perf.snapshots.push({
              bytes: new window.TextEncoder().encode(text).length,
              parseMs: parsedAt - receivedAt, parsedAt, roundTripMs,
              snapshotHostMs: timing.snapshot ?? null, serializeMs: timing.serialize ?? null,
              httpRemainderMs: timing.snapshot === undefined ? null : Math.max(0, roundTripMs - timing.snapshot - timing.serialize),
              unchanged: !!parsed.value?.unchanged,
            });
          }
        } catch { /* measurement only */ }
        return response;
      };
    }, [lang, theme]);
    const page = await context.newPage();
    page.on("console", (message) => { if (message.type() === "error") result.consoleErrors.push(message.text()); });
    page.on("pageerror", (error) => result.pageErrors.push(String(error?.stack || error)));
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");

    // First render: navigation start until the sidebar is enabled (the first snapshot arrived and rendered).
    const navigationStarted = Date.now();
    await page.goto(server.url, { waitUntil: "commit" });
    await page.waitForFunction(() => {
      const row = document.querySelector('[data-tour="nav-library"]');
      const visible = row ? !row.disabled : document.querySelector('.nav-menu-toggle') && window.__perf.snapshots.some(item => !item.unchanged);
      if (visible) window.__perf.firstInteractiveAt = performance.now();
      return visible;
    }, null, { timeout: 120000 });
    result.firstRenderMs = Date.now() - navigationStarted;
    await sleep(1500);
    result.firstSnapshot = await page.evaluate(() => {
      const snapshot = window.__perf.snapshots.find(item => !item.unchanged);
      if (!snapshot) return null;
      const { parsedAt, ...sample } = snapshot;
      return { ...sample, afterParseToFirstInteractiveMs: Math.max(0, window.__perf.firstInteractiveAt - parsedAt) };
    });
    if (catalogueOnly) {
      const snapshot = result.firstSnapshot;
      assert.ok(snapshot?.bytes > 0, "The catalogue probe received a full snapshot");
      for (const field of ['snapshotHostMs', 'serializeMs', 'httpRemainderMs', 'parseMs', 'afterParseToFirstInteractiveMs']) {
        assert.ok(Number.isFinite(snapshot[field]) && snapshot[field] >= 0, `Missing snapshot measurement: ${field}`);
      }
    }
    result.afterFirstRender = { heapMb: round(await settledHeapMb(cdp)), domNodes: await page.evaluate(() => document.getElementsByTagName("*").length) };

    // Keep measuring the legacy workflow page on builds that offer it in the sidebar.
    await revealNavRow(page, "library");
    const hasWorkflowRow = await page.locator('[data-tour="nav-workflows"]').count() > 0;
    result.pages = [];
    for (const id of manageOnly ? ["manage"] : catalogueOnly ? ["library", "manage"] : PAGES) {
      if (id === "workflows" && !hasWorkflowRow) continue;
      const before = await metrics(cdp), longBefore = await page.evaluate(() => window.__perf.longTasks.length);
      const started = Date.now();
      if (id === 'manage') await openManagePage(page);
      else await openQaPage(page, id);
      if (id === "manage" && (manageOnly || catalogueOnly)) await page.locator(".manage-card").first().waitFor();
      else await page.waitForLoadState("networkidle").catch(() => {});
      const openMs = Date.now() - started;
      await sleep(900);
      // Pages open on the current course; the worst case is every course at once.
      const scope = page.locator('.page-scope [role="combobox"]').first();
      if (await scope.count()) { await pick(page, scope, lang === "en" ? "All courses" : "全部课程").catch(() => {}); await sleep(900); }
      if (id === "sources") {
        const expand = page.getByRole("button", { name: lang === "en" ? /Expand all/i : "全部展开" });
        if (await expand.count()) { await expand.first().click().catch(() => {}); await sleep(900); }
      }
      const after = await metrics(cdp);
      const longTasks = await page.evaluate((from) => window.__perf.longTasks.slice(from), longBefore);
      result.pages.push({ page: id, openMs, drawnCards: id === "manage" ? await page.locator(".manage-cards .manage-card").count() : undefined, domNodes: await page.evaluate(() => document.getElementsByTagName("*").length),
        heapMb: round(await settledHeapMb(cdp)), longTasks: longTasks.length, longTaskMs: round(longTasks.reduce((sum, task) => sum + task.ms, 0), 0),
        scriptMs: round((after.ScriptDuration - before.ScriptDuration) * 1000, 0), layoutMs: round((after.LayoutDuration - before.LayoutDuration) * 1000, 0),
        styleMs: round((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000, 0) });
      await page.screenshot({ path: join(out, `${id}.png`) });
      if (catalogueOnly && id === "library") result.catalogue = await measureCatalogue(page);
    }

    if (catalogueOnly || manageOnly) {
      result.manageScroll = await scrollSample(page);
      assert.ok(result.manageScroll.scrollPx >= 500, "Manage scroll sample moved the list");
      if (manageDepth) result.manageDepth = await measureManageDepth(page, cdp);
      return result;
    }

    // Polling: the panel asks for a snapshot every 2.5 s. Idle (unchanged) first, then while a review action runs every 4 s.
    await openQaPage(page, "library");
    await sleep(800);
    const idleSeconds = Number(options["idle-seconds"] ?? 15);
    let before = await metrics(cdp), polls = await page.evaluate(() => window.__perf.snapshots.length);
    await sleep(idleSeconds * 1000);
    let after = await metrics(cdp);
    result.idlePolling = { seconds: idleSeconds, polls: (await page.evaluate(() => window.__perf.snapshots.length)) - polls,
      taskMsPerPoll: round(((after.TaskDuration - before.TaskDuration) * 1000) / Math.max(1, Math.round(idleSeconds / 2.5)), 1) };
    const snapshot = await previewCall(server, "snapshot");
    const deck = [...snapshot.decks].filter((d) => !d.archived && d.count).sort((a, b) => b.count - a.count)[0];
    let run = await previewCall(server, "review.start", { mode: "flashcard", deckId: deck.id, fresh: true });
    before = await metrics(cdp); polls = await page.evaluate(() => window.__perf.snapshots.length);
    const longBefore = await page.evaluate(() => window.__perf.longTasks.length);
    const busyStarted = Date.now();
    for (let i = 0; i < Math.max(3, Math.round(idleSeconds / 4)); i++) {
      if (run.complete) run = await previewCall(server, "review.start", { mode: "flashcard", deckId: deck.id, fresh: true });
      const common = { runId: run.id, cardId: run.card.id, queueVersion: run.queueVersion };
      run = await previewCall(server, "review.reveal", common);
      run = await previewCall(server, "review.answer", { ...common, grade: 4 });
      run = await previewCall(server, "review.move", { runId: run.id, direction: 1 });
      await sleep(4000);
    }
    after = await metrics(cdp);
    const seconds = (Date.now() - busyStarted) / 1000;
    const changed = (await page.evaluate((from) => window.__perf.snapshots.slice(from), polls)).filter((item) => !item.unchanged);
    result.changingPolling = { seconds: round(seconds), fullSnapshots: changed.length, payloadMb: round((changed.at(-1)?.bytes || 0) / 1048576, 2), parseMs: round(changed.at(-1)?.parseMs || 0),
      taskMsPerFullSnapshot: round(((after.TaskDuration - before.TaskDuration) * 1000) / Math.max(1, changed.length), 0),
      longTasks: (await page.evaluate((from) => window.__perf.longTasks.slice(from), longBefore)).length };
    await page.screenshot({ path: join(out, "after-polling.png") });
    result.finalHeapMb = round(await settledHeapMb(cdp));
  } finally {
    await browser?.close().catch(() => {});
    await server.close();
  }
  return result;
}

function table(title, rows, columns) {
  const widths = columns.map(([name, pick]) => Math.max(name.length, ...rows.map((entry) => String(pick(entry)).length)));
  const line = (cells) => `| ${cells.map((cell, index) => String(cell).padEnd(widths[index])).join(" | ")} |`;
  return [`### ${title}`, line(columns.map(([name]) => name)), line(widths.map((width) => "-".repeat(width))), ...rows.map((entry) => line(columns.map(([, pick]) => pick(entry)))), ""].join("\n");
}

export function printBrowserTables(result) {
  const lines = [`# Browser baseline (${result.lang}, ${result.theme}, ${result.width}px)`, ""];
  lines.push(`First render (navigation to enabled sidebar): ${result.firstRenderMs} ms; first snapshot ${result.firstSnapshot ? `${round(result.firstSnapshot.bytes / 1048576, 2)} MB, JSON.parse ${round(result.firstSnapshot.parseMs)} ms` : "n/a"}; ` +
    `after it ${result.afterFirstRender.domNodes} DOM nodes, ${result.afterFirstRender.heapMb} MB JS heap\n`);
  lines.push(table("Pages", result.pages, [["page", (x) => x.page], ["open ms", (x) => x.openMs], ["DOM nodes", (x) => x.domNodes], ["JS heap MB", (x) => x.heapMb],
    ["long tasks", (x) => x.longTasks], ["long task ms", (x) => x.longTaskMs], ["script ms", (x) => x.scriptMs], ["layout ms", (x) => x.layoutMs], ["style ms", (x) => x.styleMs]]));
  if (result.catalogue) {
    lines.push(table("Catalogue", result.catalogue.courseSwitches, [["course", step => step.course], ["ready ms", step => step.readyMs], ["visible decks", step => step.visibleDecks]]));
    lines.push("Catalogue search: " + result.catalogue.searchMs + " ms");
  }
  if (result.manageScroll) {
    const draw = result.pages.find(page => page.page === 'manage')?.drawnCards;
    lines.push("Manage draws " + draw + " cards. Headless scroll: " + result.manageScroll.fps + " callbacks/s, worst frame " + result.manageScroll.worstFrameMs + " ms");
    if (result.manageDepth) {
      lines.push(table("Manage depth", result.manageDepth.samples, [["reached", x => x.reachedCards], ["drawn", x => x.drawnCards], ["DOM nodes", x => x.domNodes], ["heap MiB", x => x.heapMb]]));
      lines.push(`Accelerated traversal: ${result.manageDepth.elapsedMs} ms, ${result.manageDepth.longTasks} long tasks, worst ${result.manageDepth.worstLongTaskMs} ms`);
    }
    lines.push("Console errors " + result.consoleErrors.length + ", page errors " + result.pageErrors.length);
    return lines.join("\n");
  }
  const i = result.idlePolling, c = result.changingPolling;
  lines.push(`Idle polling: ${i.polls} polls in ${i.seconds} s, ${i.taskMsPerPoll} ms main-thread per poll`);
  lines.push(`Polling while a review action runs every 4 s: ${c.fullSnapshots} full snapshots in ${c.seconds} s (${c.payloadMb} MB, page JSON.parse ${c.parseMs} ms), ${c.taskMsPerFullSnapshot} ms main-thread per full snapshot, ${c.longTasks} long tasks`);
  lines.push(`JS heap at the end: ${result.finalHeapMb} MB; console errors ${result.consoleErrors.length}, page errors ${result.pageErrors.length}\n`);
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const values = parseArgs(process.argv.slice(2));
  const result = await runBrowserBaseline(values);
  if (values.json) await writeFile(String(values.json), JSON.stringify(result, null, 2));
  console.log(printBrowserTables(result));
  if (result.consoleErrors.length || result.pageErrors.length) { console.log(JSON.stringify({ consoleErrors: result.consoleErrors, pageErrors: result.pageErrors }, null, 2)); process.exitCode = 1; }
  process.exit(process.exitCode ?? 0);
}
