import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mapProps } from './helpers/study-map-props.mjs';

// D1 / P08 / P12 / P15 / P26 / P28 / P29: the library home guides a newcomer
// from materials to a first deck, shows generation progress at the top in
// plain words, and keeps advanced blocks out of an empty library.
const compiled = await build({ stdin: { contents: `export { default as StudyMap, preloadHomePanels } from './ui/StudyMap.jsx'; export { StudyServicesContext } from './ui/study-context.jsx';
  export { ModelSettingsContext } from './ui/ModelErrorNote.jsx'; export { setUiLanguage } from './ui/i18n.js';`,
  resolveDir: process.cwd() }, bundle: true, write: false, platform: "node", format: "cjs", external: ["react"],
  loader: { ".css": "text" }, logLevel: "silent" });
const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { StudyMap, preloadHomePanels, StudyServicesContext, ModelSettingsContext, setUiLanguage } = module.exports;
await preloadHomePanels();
const noop = () => {};
const deck = { id: "d1", title: "行为型模式", folder: "CS3219", course: "CS3219", topics: ["Memento"],
  available: 5, count: 5, quizCount: 3, createdAt: "2026-09-01T00:00:00Z" };
const progress = { d1: { counts: { mastered: 1, familiar: 1, learning: 1, weak: 1, new: 1 }, total: 5,
  mastery: 60, due: 1, status: "active", topics: [] } };
const pdfPages = [{ id: "p1", title: "讲义 第 1 页", text: "x", document: { id: "pdf", page: 1 } },
  { id: "p2", title: "讲义 第 2 页", text: "x", document: { id: "pdf", page: 2 } }];
const MODEL = { ready: true, reason: "ok", label: "DeepSeek · V4 Flash" };
const empty = { decks: [], progress: {}, sources: [], drafts: [], jobs: [], runs: [],
  today: { due: 0, weak: 0, new: 0, size: 0 }, focus: { mode: "class", course: "", courses: [], fresh: [] } };
/* The home reads its services from the app (chat ability, the model settings entry); the test supplies just those. */
function render(patch = {}, props = {}) {
  const data = { root: "/tmp/lib", ...empty, ...patch };
  const { canChat = false, openModelSettings = noop, ...rest } = props;
  const services = { call: async () => undefined, act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: { capabilities: { chat: canChat } },
    openSettings: noop, navigate: noop, openModal: noop };
  const home = React.createElement(StudyMap, mapProps({
    data, start: noop, resume: noop, manage: noop, openDraft: noop,
    continueDraft: noop, retryGeneration: noop, addSource: noop, createManual: noop, importLibrary: noop,
    notebooks: { notebooks: [] }, generateFromSources: noop, ...rest,
  }));
  return renderToStaticMarkup(React.createElement(ModelSettingsContext.Provider, { value: openModelSettings },
    React.createElement(StudyServicesContext.Provider, { value: services }, home)));
}
const primaries = (html) => (html.match(/class="[^"]*sh-btn--primary[^"]*"/g) || []).length;
const primaryLabel = (html) => html.match(/<button[^>]*class="[^"]*sh-btn--primary[^"]*today-go[^"]*"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?([^<]*)/)?.[1];
// Technical details may keep raw provider wording; everything else must read in the UI language.
const withoutTechDetails = (html) => html.replace(/<details class="sh-disclosure tech-details"[\s\S]*?<\/details>/g, "");
const visibleText = (html) => html.replace(/<[^>]+>/g, " ");

test("an empty library asks for a first material, with JSON import as the second way in", () => {
  // A model is set up (with none, the compact card marks the model step and offers no other step's button: tests/first-run-line.test.mjs).
  const html = render({ model: MODEL });
  assert.equal(primaries(html), 1);
  assert.equal(primaryLabel(html), "添加资料");
  assert.match(html, /<button[^>]*class="sh-btn sh-btn--link[^"]*"[^>]*>已有题目？导入 JSON 题组<\/button>/);
  assert.doesNotMatch(html, /还没有卡片/);
  // A file handed over (the shared 「发给主会话」, hand-off S3): offered with or without a chat (without one the message is copied), never primary.
  // Each host's lead says where the file is: DSH has a workspace; the desktop, with no chat, has neither, so it speaks of this computer's files.
  for (const [shown, lead] of [[html, /用这台电脑上的文件出题：/], [render({ model: MODEL }, { canChat: true }), /用工作区里的文件出题：/]]) {
    assert.match(shown, lead);
    assert.match(shown, /data-hand-off="import\.file"/);
    assert.doesNotMatch(shown, /在对话中用工作区文件出题/);
  }
  assert.doesNotMatch(html, /工作区|主会话/);
  assert.equal(primaries(html), 1, "still one primary button");
});

test("an empty library hides advanced blocks", () => {
  const html = render();
  assert.doesNotMatch(html, /全局笔记本/);
  assert.doesNotMatch(html, /切换当前课程/);
  assert.doesNotMatch(html, /查看图谱/);
  const elsewhere = render({}, { notebooks: { notebooks: [{ root: "/other", title: "别的学习库", workspace: "/w", exists: true, current: false, decks: [], deckCount: 2 }] } });
  assert.match(elsewhere, /全局笔记本/, "published notebooks elsewhere stay reachable");
  const full = render({ decks: [deck], progress, sources: pdfPages, today: { due: 1, weak: 2, new: 0, size: 3 },
    focus: { mode: "class", course: "CS3219", courses: [{ name: "CS3219" }], fresh: [] } });
  assert.match(full, /全局笔记本/);
  assert.match(full, /切换当前课程/);
});

test("with materials and no decks the home offers to generate from them, counted per document", () => {
  const generated = [];
  // 出第一组题 runs the app's generate request (the line's firstRun.on.generate, 3.6 D4); the compact card says what it makes and its estimate first.
  const firstRun = { form: "compact", on: { generate: (ids) => generated.push(ids) }, plan: { summary: "将从 2 份资料出 12 题 · 混合难度", estimate: { status: "loading" } } };
  const html = render({ model: MODEL, sources: [...pdfPages, { id: "m", title: "笔记.md", text: "y" }] }, { firstRun });
  assert.equal(primaries(html), 1);
  assert.equal(primaryLabel(html), "出第一组题", "the first-run line's compact card (以后再说): one name for the third step");
  assert.match(html, /将从 2 份资料出 12 题 · 混合难度/, "what will be made, before anything is spent");
  assert.match(html, /正在估算…/, "and the estimate's line, held while it is asked");
  // Without the app's request the card does not offer 出第一组题 as a way to open the form: one name, one meaning.
  assert.equal(primaryLabel(render({ model: MODEL, sources: pdfPages }, { generateFromSources: noop })), undefined);
  assert.match(html, /笔记\.md 等 2 份资料 · 已添加/, "a PDF is one material");
  assert.doesNotMatch(html, /还没有卡片/);
  assert.match(html, /已有题目？导入 JSON 题组/);
  // No model yet: the card marks the model step, so it offers no 出第一组题 (that form could not generate).
  assert.equal(primaryLabel(render({ sources: pdfPages })), undefined);
});

test("while the first deck is generating or waiting in drafts the home says so", () => {
  const generating = render({ sources: pdfPages, jobs: [{ id: "j", status: "running", stageCode: "authoring", deckTitle: "索引小测", steps: [] }] });
  assert.equal(primaries(generating), 0, "a run has nothing to press but its own card (no 查看进度 beside it)");
  assert.doesNotMatch(generating, /查看进度/);
  assert.match(generating, /正在出第一组题/);
  assert.equal((generating.match(/class="cjc"/g) || []).length, 1, "the run's card is drawn once");
  const drafted = render({ sources: pdfPages, drafts: [{ id: "dr", title: "索引小测", cards: [{ id: "c" }], editorial: {} }] });
  assert.equal(primaries(drafted), 1);
  assert.equal(primaryLabel(drafted), "检查草稿");
});

test("the first screen of an empty library is the line alone; its third step carries the run's card", () => {
  const page = { form: "page", on: { importFirst: noop, later: noop } };
  const running = { id: "j", status: "running", stageCode: "authoring", deckTitle: "索引小测", steps: [] };
  const html = render({ sources: pdfPages, jobs: [running], drafts: [] }, { firstRun: page });
  assert.match(html, /data-first-run="page"/);
  assert.doesNotMatch(html, /class="desk|home-drafts|course-heading|map-empty|data-tour="home-today"/, "the desk, 待发布, the course heading and the catalogue wait for the first deck");
  const deckBody = html.slice(html.indexOf('data-body="deck"'));
  assert.equal((html.match(/class="cjc"/g) || []).length, 1, "one card");
  assert.ok(deckBody.includes('class="cjc"'), "inside the third step");
  assert.doesNotMatch(html, /查看进度/);
  const published = render({ decks: [deck], progress, sources: pdfPages, today: { due: 1, weak: 2, new: 0, size: 3 },
    focus: { mode: "class", course: "CS3219", courses: [{ name: "CS3219" }], fresh: [] } }, { firstRun: page });
  assert.doesNotMatch(published, /data-first-run/, "a deck of their own: the home is back, unchanged");
  assert.match(published, /data-tour="home-hero"/);
  assert.match(published, /data-tour="home-today"/);
  assert.match(published, /data-tour="home-catalog"/);
});

test("tour anchors mark the hero, today's card and the catalogue", () => {
  for (const html of [render(), render({ decks: [deck], progress, sources: pdfPages, today: { due: 1, weak: 2, new: 0, size: 3 },
    focus: { mode: "class", course: "CS3219", courses: [{ name: "CS3219" }], fresh: [] } })]) {
    for (const id of ["home-hero", "home-today", "home-catalog"]) assert.match(html, new RegExp(`data-tour="${id}"`), id);
  }
});

test("running jobs sit under the desk and pending drafts are a folded section under them, naming the deck in plain words", () => {
  const job = { id: "j1", status: "running", stageCode: "authoring", deckTitle: "索引小测", parts: 2, savedCount: 0, requestedTotal: 4,
    stage: "Parallel generation · up to 3 batches",
    steps: [{ id: "s1", stage: "Part 1/2 · Writing and self-checking questions", part: 1, status: "running", runtime: "subagent", childId: "child-1",
      startedAt: "2026-10-01T00:00:00Z" }] };
  const html = render({ sources: pdfPages, jobs: [job], drafts: [{ id: "dr", title: "旧草稿", cards: [{ id: "c" }], editorial: {} }] });
  const jobAt = html.indexOf('class="cjc"'), draftAt = html.indexOf('class="draft-row"'), deskAt = html.indexOf('class="desk');
  assert.ok(deskAt > 0 && jobAt > deskAt, "the desk comes first; the job card comes after it");
  assert.ok(draftAt > jobAt, "pending drafts come after the running jobs, not as a block above them");
  assert.match(html, /<details class="sh-disclosure home-drafts"(?![^>]*\sopen)/, "the drafts are folded until the learner opens them");
  assert.match(html, /正在生成「索引小测」/);
  assert.match(html, /正在出题/);
  assert.match(html, /查看详情/, "the card opens the job in the 任务 console");
  const plain = visibleText(withoutTechDetails(html));
  assert.doesNotMatch(plain, /Writing|Parallel|Part \d|batches/, "no English stage text in the Chinese UI");
  assert.doesNotMatch(plain, /子代理|直接模型调用|本地核验/, "engineering jargon stays in the technical details");
});

test("each active job has exactly one stop control", () => {
  const running = (id) => ({ id, status: "running", stageCode: "authoring", deckTitle: "题组 " + id, steps: [] });
  const html = render({ sources: pdfPages, jobs: [running("a"), running("b")] });
  assert.equal((html.match(/>停止<\/button>/g) || []).length, 2);
  assert.doesNotMatch(html, /停止后台任务，保留草稿/);
});

test("a finished job opens its draft, and a stopped one says what was kept", () => {
  const drafts = [{ id: "dr", title: "索引小测", cards: [{ id: "a" }, { id: "b" }, { id: "c" }], editorial: {} }];
  const done = render({ sources: pdfPages, drafts, jobs: [{ id: "j", status: "complete", stageCode: "done", draftId: "dr", deckTitle: "索引小测",
    savedCount: 3, requestedTotal: 3, steps: [] }] });
  assert.match(done, /<button[^>]*>检查草稿<svg[^>]*>(?:<path[^>]*><\/path>)+<\/svg><\/button>/);
  const stoppedWithDraft = render({ sources: pdfPages, drafts, jobs: [{ id: "j", status: "cancelled", stageCode: "cancelled", draftId: "dr",
    deckTitle: "索引小测", savedCount: 3, stage: "Generation cancelled; approved questions were retained", steps: [] }] });
  assert.match(stoppedWithDraft, /已生成的 3 题保存在草稿里/);
  const stopped = render({ sources: pdfPages, jobs: [{ id: "j", status: "cancelled", stageCode: "cancelled", deckTitle: "索引小测",
    stage: "Generation cancelled; approved questions were retained", steps: [] }] });
  assert.match(stopped, /还没有生成题目/);
  for (const html of [stoppedWithDraft, stopped]) assert.doesNotMatch(visibleText(withoutTechDetails(html)), /approved|retained/);
});

test("a failure without a key says so in plain words with a fix; the raw message is in the console", () => {
  const raw = 'Study subagent error: llm-deepseek: no API key for provider route "deepseek/deepseek-chat"';
  const html = render({ sources: pdfPages, jobs: [{ id: "j", status: "failed", stageCode: "failed", deckTitle: "索引小测", stage: raw, steps: [] }] });
  assert.match(html, /还没有可用的模型密钥/);
  assert.match(html, /<button[^>]*>去配置模型<svg[^>]*>(?:<path[^>]*><\/path>)+<\/svg><\/button>/);
  assert.doesNotMatch(html, /no API key|llm-deepseek/, "the raw message is in the console's log, not on the card");
});

test("the English home reads in English, job cards included", () => {
  try {
    setUiLanguage("en");
    const html = render({ sources: pdfPages, jobs: [
      { id: "j1", status: "running", stageCode: "reviewing", deckTitle: "Indexes", steps: [] },
      { id: "j2", status: "failed", stageCode: "failed", deckTitle: "Joins", stage: "fetch failed", steps: [] }] });
    const visible = visibleText(withoutTechDetails(html)).replace(/讲义 第 \d 页/g, "");
    assert.doesNotMatch(visible, /[㐀-鿿]/, visible.match(/.{0,30}[㐀-鿿].{0,30}/)?.[0]);
  } finally { setUiLanguage("zh"); }
});

test("课程准备 stays off the home until the learner has a deck of their own; the sample course does not count", () => {
  const withMaterial = { sources: pdfPages, focus: { mode: "class", course: "CS3219", courses: [{ name: "CS3219" }], fresh: [] } };
  assert.doesNotMatch(render(withMaterial), /data-setup-checklist/, "material only: the first step is the only thing on the page");
  assert.doesNotMatch(render({ ...withMaterial, decks: [{ ...deck, id: "sample-deck-patterns", sample: true }], sample: { loaded: true, deckId: "sample-deck-patterns" } }), /data-setup-checklist/, "a sample deck is not a deck of their own");
  assert.match(render({ ...withMaterial, decks: [deck], progress }), /data-setup-checklist/, "their own deck brings it back");
});
