/* npm run qa:draft-coverage [-- --lang zh|en --theme dark|light --width 1440|420 --level lean --out <dir> --check]
   The draft page and the 任务 console of a draft whose PLAN is met while the material has a section the plan never reached (#662, #663), and the draft page's own layout (#668 #669 #670: the questions
   first, the publish bar at the foot, the danger menu, one row per question), in the browser preview with the fake model on a seeded temporary library: one recording of five headed parts and a
   question run of 精简 that ends on its plan with two sections left. One screenshot per step and <out>/summary.json. `--check` also asserts the layout (the first question on the first screen, the bar
   in view at every scroll position, no 删除 beside the primary action, one row layout, rows within 72px); without it the script only takes the pictures (so it can run on an older build for a "before").
   Fake model, Chromium, every key/token/base-url variable removed. Nothing here touches a real library. */
/* global document, getComputedStyle, innerHeight */
import assert from "node:assert/strict";
import { Store } from "../../lib/store.js";
import { previewCall } from "../preview-server.mjs";
import { createFakeModel } from "../fake-model.mjs";
import { finishCli, overflowProbe, parseQaArgs, runQa, sleep } from "./harness.mjs";
import { mergedTranscript } from "../../tests/helpers/merged-transcript.mjs";
import { revealNavRow } from "./nav-reveal.mjs";
import { controlName } from "./control-name.mjs";

const world = mergedTranscript({ recordings: 1, parts: 5, paragraphs: 3 });

/* The fullest closed row (#890): a question with the kind, 未自动审阅, AI 撰写 · 未核对 (it cites an AI-written note) and the near-duplicate notice of a
   published deck of the course with a long title. It must stay as high as the others. */
const AI_NOTE = { id: "qa-ai-note", text: "间隔重复在快要忘记之前安排复习。Spaced repetition schedules a review just before you would forget." };
const SIMILAR_DECK = { id: "qa-similar-deck", title: { zh: "操作系统原理与设计第二版·第三章进程管理与调度算法（含历年真题）", en: "Operating Systems, Principles and Design, 2nd edition: chapter 3, processes and scheduling (with past papers)" } };
const SIMILAR_PROMPT = {
  zh: "关于「操作系统的进程调度」，下列哪一项最准确地说明了时间片轮转调度在交互式系统中的作用：它让每个就绪进程轮流获得一小段处理器时间，从而缩短响应时间、避免某个进程长期独占处理器？",
  en: "About process scheduling, which option best explains the role of round-robin scheduling in an interactive system: every ready process gets a short slice of processor time in turn, which shortens the response time and keeps any one process from holding the processor for long?",
};

async function seed(root, lang) {
  const store = new Store(root), iso = new Date(Date.now() - 60000).toISOString(), pick = (text) => (lang === "en" ? text.en : text.zh);
  await store.update((state) => {
    world.sources.forEach((source, index) => state.sources.push({ id: source.id, createdAt: iso, text: source.text, courses: ["QA"], title: `${source.title} ${index + 1}` }));
    state.sources.push({ ...AI_NOTE, createdAt: iso, courses: ["QA"], provenance: "ai-drafted-unverified", title: "AI note" });
    state.decks.push({ id: SIMILAR_DECK.id, title: pick(SIMILAR_DECK.title), course: "QA", createdAt: iso, cards: [{ id: "qa-similar-1", kind: "quiz", topic: "Scheduling", objective: "Explain round robin",
      prompt: pick(SIMILAR_PROMPT), answer: "a", hint: "h", explanation: "e", misconception: "m", citations: [], options: [{ id: "a", text: "Right", correct: true }, { id: "b", text: "Wrong", correct: false }] }] });
  });
  return world.sources.map((source) => source.id);
}

export function parseArgs(argv) {
  return parseQaArgs(argv, "draft-coverage", { level: "lean", check: argv.includes("--check") ? "true" : "" });
}

/** The panel the app scrolls inside: the tallest element that scrolls vertically. */
const scrollerProbe = () => {
  let best = null;
  for (const element of document.querySelectorAll("main, main *, .study-app, [class*=scroll]")) {
    const overflow = getComputedStyle(element).overflowY;
    if (/auto|scroll/.test(overflow) && element.scrollHeight > element.clientHeight + 4 && element.clientHeight > innerHeight / 2 && (!best || element.scrollHeight > best.scrollHeight)) best = element;
  }
  if (best) best.setAttribute("data-qa-scroller", "");
  return !!best;
};

export async function runDraftQa(options) {
  return runQa({ name: "draft-coverage", options, model: createFakeModel({ latencyMs: 20, usage: true }), latencyMs: 20,
    localStorageSeed: { "study-interface": JSON.stringify({ accent: "cinnabar" }) },
    seed: async (root) => { options.ids = await seed(root, options.lang); },
    async run({ page, server, t, step, summary }) {
      const call = (action, args = {}) => previewCall(server, action, { ...args, uiLanguage: options.lang });
      const facts = {}, narrow = options.width < 700, strict = !!options.check;
      summary.facts = facts;
      const goto = async (nav) => { const entry = await revealNavRow(page, nav); await entry.click(); await sleep(900); };
      const idle = async () => { for (let guard = 0; guard < 600; guard += 1) { if (!(await call("snapshot", {})).jobs.some((job) => ["queued", "running", "cancelling"].includes(job.status))) return; await sleep(250); } throw new Error("the jobs did not finish"); };
      const noOverflow = async (label) => { const probe = await page.evaluate(overflowProbe); assert.ok(probe.scrollWidth <= probe.clientWidth + 1, `horizontal overflow on ${label}: ${JSON.stringify(probe)}`); };
      const settle = async (ms = 600) => {
        await page.waitForLoadState("networkidle").catch(() => {});
        await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getTiming?.().iterations === Infinity), null, { timeout: 4000 }).catch(() => {});
        await sleep(ms);
      };
      const scrollTo = async (where) => {
        await page.evaluate(scrollerProbe);
        // The panel the app scrolls inside; on a narrow screen the page itself may be what scrolls.
        facts.scrolled = await page.evaluate((at) => {
          const element = document.querySelector("[data-qa-scroller]") || document.scrollingElement;
          element.scrollTop = at === "end" ? element.scrollHeight : at;
          return { scrollTop: Math.round(element.scrollTop), of: element.scrollHeight, tag: element.tagName };
        }, where);
        await sleep(500);
      };

      await call("generate", { sourceIds: options.ids, coverageLevel: options.level, kind: "quiz", title: t("覆盖演示", "Coverage demo") });
      await idle();
      let snapshot = await call("snapshot", {});
      // Two of the questions are long (the rows are cut at two lines), one is short: the rows must be alike whatever the question says.
      const long = t("关于「间隔重复与遗忘曲线」，哪一项最准确地概括了这句话：「间隔重复的核心做法是在快要忘记之前安排下一次复习，从而用较少的次数维持长期记忆，这样复习负担不会随着卡片数量增加而失控，而且每次成功回忆之后下一次复习的间隔都会被拉长。」？",
        "About spaced repetition and the forgetting curve, which option best sums up this sentence: 'The core of spaced repetition is to schedule the next review just before you would forget, so that a long-term memory is kept with few reviews and the load does not grow without bound as the cards pile up, and each successful recall stretches the next interval.'?");
      const current = snapshot.drafts.at(-1);
      // The first question is the fullest row: like the seeded deck's question, and citing the AI-written note too (#890).
      const fullest = (card) => ({ ...card, prompt: t(SIMILAR_PROMPT.zh, SIMILAR_PROMPT.en), citations: [...(card.citations || []), { sourceId: AI_NOTE.id, quote: AI_NOTE.text.slice(0, 16) }] });
      await call("draft.save", { deck: { ...current, course: current.course || "QA", cards: current.cards.map((card, index) => (index === 0 ? fullest(card) : index === 1 ? { ...card, prompt: t("短题？", "A short one?") } : { ...card, prompt: long })) } });
      snapshot = await call("snapshot", {});
      const draft = snapshot.drafts.at(-1), view = await call("coverage.get", { draftId: draft.id }), coverage = view.coverage;
      facts.draft = { cards: draft.cards.length, run: draft.editorial?.coverageRun?.state, stop: draft.editorial?.coverageRun?.stop?.reason, goal: draft.editorial?.coverageSpec?.goal };
      facts.coverage = { covered: coverage.covered, leaves: coverage.leaves, percent: coverage.percentLeaves };
      assert.ok(coverage.covered < coverage.leaves, "the plan left a section out");
      const figure = `${coverage.covered}/${coverage.leaves}`;

      await step("console", async () => {
        await goto("tasks");
        await page.locator(".tc-detail").first().waitFor({ state: "attached", timeout: 30000 });
        await page.locator(".tc-row").first().dispatchEvent("click");
        await page.locator(".tc-run").first().waitFor({ timeout: 15000 });
        // The run can draw its provisional percentage before coverage.get supplies the section counts.
        if (strict) await page.locator(".tc-detail .tc-run [data-coverage-line]").first().waitFor({ timeout: 15000 });
        await settle();
        const said = (await page.locator(".tc-detail").first().innerText()).replace(/\s+/g, " ");
        facts.console = said.slice(said.indexOf(t("出题计划", "Plan")), said.indexOf(t("出题计划", "Plan")) + 400);
        if (strict) {
          assert.equal(said.split(figure).length - 1, 1, `the coverage ${figure} is written once in the console: ${facts.console}`);
          assert.doesNotMatch(said, /每个小节都有题|Every section has questions/, "the console does not say every section has a question");
          assert.match(said, t(/不在计划里/, /outside the plan/), "the console names what the plan left out");
        }
        await noOverflow("console");
      });

      await step("draft", async () => {
        await goto("library");
        const fromLine = page.locator('.first-run [data-first-run="look"], .first-run [data-first-run="review"]').first();
        if (await fromLine.count()) await fromLine.click();
        else {
          const fold = page.locator("details.home-drafts").first();
          if (await fold.count() && !await fold.evaluate((element) => element.open)) await fold.locator("summary").first().click();
          await page.locator(".draft-row .draft-open").first().click();
        }
        await page.getByRole("button", { name: controlName((zh) => t(zh, "Publish and practise"), "发布并开始练") }).first().waitFor({ timeout: 15000 });
        if (strict) await page.locator(".draft-page [data-coverage-line]").first().waitFor({ timeout: 15000 });
        await settle();
        const said = (await page.locator(".draft-page").first().innerText()).replace(/\s+/g, " ");
        facts.draftPage = said.slice(0, 700);
        const { top, promptBottom, barTop } = await page.evaluate(() => {
          const card = document.querySelector(".draft-card");
          const prompt = card?.querySelector(".draft-card__prompt");
          const bar = document.querySelector("[data-draft-bar]");
          return {
            top: card ? Math.round(card.getBoundingClientRect().top) : null,
            promptBottom: prompt?.getBoundingClientRect().bottom,
            barTop: bar?.getBoundingClientRect().top,
          };
        });
        facts.firstQuestionTop = top; facts.viewport = options.height;
        facts.firstPrompt = { promptBottom, barTop };
        if (strict) {
          assert.equal(said.split(figure).length - 1, 1, `the coverage ${figure} is written once on the draft page`);
          assert.doesNotMatch(said, /每个小节都有题|Every section has questions/);
          assert.match(said, t(/不在计划里/, /outside the plan/));
          assert.ok(top !== null && top < options.height - 60, `the first question starts at ${top}px of a ${options.height}px screen`);
          assert.ok(promptBottom <= Math.min(barTop, options.height), `the first prompt must clear the publish bar (prompt bottom ${promptBottom}px, bar top ${barTop}px)`);
        }
        await noOverflow("draft");
      });

      await step("draft-scrolled", async () => {
        await scrollTo(400);
        const bar = await page.evaluate(() => { const bar = document.querySelector("[data-draft-bar]"); if (!bar) return null; const rect = bar.getBoundingClientRect(); return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: Math.round(rect.height) }; });
        facts.barMiddle = bar;
        if (strict) assert.ok(bar && bar.bottom <= options.height + 1 && bar.top >= 0, `the publish bar is in view in the middle of the page: ${JSON.stringify(bar)}`);
      });

      await step("draft-end", async () => {
        await scrollTo("end");
        const bar = await page.evaluate(() => { const bar = document.querySelector("[data-draft-bar]"); if (!bar) return null; const rect = bar.getBoundingClientRect(); return { top: Math.round(rect.top), bottom: Math.round(rect.bottom) }; });
        facts.barEnd = bar;
        if (strict) assert.ok(bar && bar.bottom <= options.height + 1 && bar.top >= 0, `the publish bar is in view at the end of the page: ${JSON.stringify(bar)}`);
      });

      await step("draft-rows", async () => {
        await scrollTo(0);
        await page.locator("[data-similar-title]").first().waitFor({ state: "attached", timeout: 15000 }).catch(() => {});
        const rows = await page.evaluate(() => [...document.querySelectorAll(".draft-card")].map((card) => { const rect = card.getBoundingClientRect(); return { height: Math.round(rect.height), summary: card.querySelector("summary")?.children.length,
          tags: [...card.querySelectorAll(".draft-card__tags small")].map((tag) => tag.textContent), notice: card.querySelector("summary [data-similar]")?.textContent ?? null, deckNotice: !!card.querySelector("[data-similar-title]") }; }));
        facts.rows = rows;
        const fullest = rows.find((row) => row.deckNotice);
        facts.fullestRow = fullest ?? null;
        if (strict) {
          // The draft.similar notice (#890) is asked for once the page is open: wait for it, then the fullest row must be as high as the others.
          assert.ok(fullest, `a row names the seeded deck as similar: ${JSON.stringify(rows.map((row) => row.tags))}`);
          assert.ok(fullest.tags.length >= 3 && fullest.notice, `the fullest row has the kind, 未自动审阅, AI 撰写 · 未核对 and the notice: ${JSON.stringify(fullest)}`);
          assert.ok(rows.length >= 3, "the draft has several questions");
          assert.ok(rows.every((row) => row.height <= 72 + (narrow ? 44 : 0)), `every closed row is at most 72px${narrow ? " (+44 on a phone: the kind goes under the question, and in English may take two lines)" : ""}: ${JSON.stringify(rows)}`);
          assert.equal(new Set(rows.map((row) => row.summary)).size, 1, "every row has the same structure");
        }
        // #1971: expand the first quiz card in a real browser and verify its choice radio stays natural width,
        // the "正确选项" / "Correct option" label stays on a single line, and no repeating red danger buttons appear.
        const firstCard = page.locator(".draft-card").first();
        await firstCard.locator("summary").first().click();
        await settle(250);
        const optionBox = await page.evaluate(() => {
          const card = document.querySelector(".draft-card[open]");
          const choice = card?.querySelector(".edit-option .edit-option__choice");
          const label = card?.querySelector(".edit-option .inline");
          if (!choice || !label) return null;
          const cr = choice.getBoundingClientRect();
          const lr = label.getBoundingClientRect();
          return {
            choiceWidth: Math.round(cr.width),
            labelHeight: Math.round(lr.height),
            dangerCount: card.querySelectorAll(".edit-option .sh-btn--danger, .citations .sh-btn--danger").length,
          };
        });
        facts.optionLayout = optionBox;
        await firstCard.locator("summary").first().click();
        await settle(200);
        if (strict && optionBox) {
          assert.ok(optionBox.choiceWidth <= 28, `option radio/checkbox keeps natural width (got ${optionBox.choiceWidth}px)`);
          assert.ok(optionBox.labelHeight <= 32, `option correctness label stays on one line (got ${optionBox.labelHeight}px)`);
          assert.equal(optionBox.dangerCount, 0, "no repeating danger-bordered buttons inside expanded options or citations");
        }
      });

      await step("draft-more", async () => {
        const more = page.locator("[data-draft-more] button").first();
        const present = await more.count();
        facts.more = !!present;
        if (strict) {
          assert.ok(present, "the bar has a 更多 menu");
          assert.equal(await page.locator("[data-draft-bar]").getByRole("button", { name: t("删除草稿", "Delete draft"), exact: true }).count(), 0, "no 删除草稿 button beside the primary action");
        }
        if (present) {
          await more.click();
          const item = page.getByRole("menuitem", { name: t("删除草稿", "Delete draft") });
          await item.waitFor({ timeout: 5000 });
          facts.menuItem = await item.evaluate((element) => ({ danger: element.classList.contains("is-danger"), top: Math.round(element.getBoundingClientRect().top) }));
          if (strict) assert.ok(facts.menuItem.danger, "删除草稿 is in the danger colour");
          await sleep(400);
        }
      });

      // A notice stands above the bar, not behind it (the top-up says that it started).
      await step("draft-notice", async () => {
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: t("为没覆盖的部分补题", "Add questions for the uncovered parts"), exact: true }).click();
        const toast = page.locator(".sh-toast").first();
        await toast.waitFor({ timeout: 8000 });
        await sleep(600);
        const boxes = await page.evaluate(() => { const toast = document.querySelector(".sh-toast"), bar = document.querySelector("[data-draft-bar]"); return toast && bar ? { toastBottom: Math.round(toast.getBoundingClientRect().bottom), barTop: Math.round(bar.getBoundingClientRect().top) } : null; });
        facts.notice = boxes;
        if (strict) assert.ok(boxes && boxes.toastBottom <= boxes.barTop + 1, `the notice is above the bar: ${JSON.stringify(boxes)}`);
      });
    } });
}

if (process.argv[1]?.endsWith("draft-coverage.mjs")) {
  const options = parseArgs(process.argv.slice(2));
  runDraftQa(options).then((summary) => { console.log(JSON.stringify(summary.facts, null, 1)); finishCli("draft-coverage", options, summary); });
}
