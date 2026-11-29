/* Browser test: the practice page's header does not change its number of lines when the library catches up with an answer (#1897).
   Registered in tests/slow-tests.json.
   An answer does not reload the library (useReviewSession: the snapshot catches up on the next poll), so the 本组 figure under the title changes
   from "New · 5 questions" to "Mastery 9% · 5 questions" some time after the answer. In English at 1280 px the longer text used to wrap the header
   (32 -> 53 px) and move the question down, a word being tapped in 标生词 mode could then land on the line above. */
/* global document, window, requestAnimationFrame, cancelAnimationFrame */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";
import { buildPreview } from "../scripts/build.mjs";
import { launchChromium } from "../scripts/qa/browser.mjs";
import { frames, holdActions, openPage, settleAnimations, startLateServer } from "../scripts/qa/layout-late.mjs";

const flash = (id, lang) => ({
  id, kind: "flashcard", topic: lang === "en" ? "Distributed Consistency" : "分布式一致性",
  objective: lang === "en" ? "Understand consistency trade-offs" : "理解一致性权衡",
  prompt: lang === "en" ? `Explain how contrapositive reasoning interacts with consistency guarantees (${id}).` : `请说明分布式系统里常见推理与一致性的权衡（${id}）。`,
  answer: lang === "en" ? "Linearizability gives a single global order." : "线性一致性给出单一的全局顺序。",
  hint: lang === "en" ? "Think about ordering." : "想一想顺序。",
  explanation: lang === "en" ? "Idempotency makes retries safe." : "幂等让重试安全。",
  misconception: lang === "en" ? "Treating consensus and idempotency as identical." : "把共识和幂等混为一谈。",
  citations: [],
});

async function seedDeck(root, lang) {
  const service = new StudyService(root);
  await service.call("snapshot");
  await service.store.update((state) => {
    state.decks.push({
      id: "d", title: lang === "en" ? "Distributed Systems" : "分布式系统", course: lang === "en" ? "Systems" : "系统课", folder: "",
      publishedAt: "2026-10-01T00:00:00.000Z", cards: ["c1", "c2", "c3", "c4", "c5"].map((id) => flash(id, lang)),
    });
  });
  await service.dispose();
}

/** Record the header and question positions at each frame where they or the 本组 figure change. */
const startSampling = (page) => page.evaluate(() => {
  window.__headerSamples = [];
  const read = () => {
    const row = document.querySelector(".review-heading-links");
    const figure = document.querySelector("[data-review-context] .review-context__part");
    const question = document.querySelector(".question-area");
    if (row && question) {
      const box = row.getBoundingClientRect();
      const sample = { height: Math.round(box.height * 10) / 10, top: Math.round((question.getBoundingClientRect().top + window.scrollY) * 10) / 10, figure: figure?.textContent || "" };
      const last = window.__headerSamples.at(-1);
      if (!last || last.height !== sample.height || last.top !== sample.top || last.figure !== sample.figure) window.__headerSamples.push(sample);
    }
    window.__headerSampler = requestAnimationFrame(read);
  };
  read();
});

test("the practice header keeps its lines when the 本组 figure catches up with an answer (#1897)", async (t) => {
  let browser;
  try {
    browser = await launchChromium();
  } catch (error) {
    t.skip(`no Chromium to look with: ${String(error.message).split("\n")[0]}`);
    return;
  }
  const dist = await mkdtemp(join(tmpdir(), "study-header-stable-dist-"));
  t.after(async () => {
    await browser.close();
    await rm(dist, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await buildPreview({ outdir: dist });

  for (const lang of ["zh", "en"]) {
    for (const width of [1280, 420]) {
      const tag = `${lang}@${width}`;
      const running = await startLateServer({ distDir: dist, lang, seed: (root) => seedDeck(root, lang) });
      let context, hold;
      try {
        const opened = await openPage(browser, running, { lang, theme: "light", width, height: 900, selfGradeAdvance: false });
        context = opened.context;
        const { page, errors } = opened;
        await page.goto(running.server.url);
        await page.locator('[data-usage="home.start"]').first().click({ timeout: 30000 });
        await page.locator('[data-usage="review.flip"]').click({ timeout: 15000 });
        await page.locator('.flip-back[aria-hidden="false"]').waitFor({ state: "visible", timeout: 15000 });
        hold = await holdActions(page, ["snapshot"]);
        await page.locator(".grade-scale .grade").nth(4).click({ timeout: 15000 });
        await page.locator(".next-due").waitFor({ timeout: 15000 });
        await settleAnimations(page);
        const before = await page.locator("[data-review-context] .review-context__part").first().textContent();
        assert.doesNotMatch(before, /\d+\s*%/, `${tag}: the figure starts without a mastery number (${before})`);

        await startSampling(page);
        hold.release("snapshot");
        await page.waitForFunction(() => /\d+\s*%/.test(document.querySelector("[data-review-context] .review-context__part")?.textContent || ""), null, { timeout: 30000 });
        await frames(page);
        const samples = await page.evaluate(() => { cancelAnimationFrame(window.__headerSampler); return window.__headerSamples; });

        assert.ok(samples.some((s) => !/\d+\s*%/.test(s.figure)), `${tag}: sampled the figure before the number`);
        assert.ok(samples.some((s) => /\d+\s*%/.test(s.figure)), `${tag}: sampled the figure after the number`);
        assert.deepEqual([...new Set(samples.map((s) => s.height))].length, 1,
          `${tag}: the header row keeps its height while the figure changes (${JSON.stringify(samples)})`);
        assert.deepEqual([...new Set(samples.map((s) => s.top))].length, 1,
          `${tag}: the question position holds (${JSON.stringify(samples)})`);
        assert.deepEqual(errors, [], `${tag}: no page errors`);
      } finally {
        hold?.release("snapshot");
        await context?.close();
        await running.close();
      }
    }
  }
});
