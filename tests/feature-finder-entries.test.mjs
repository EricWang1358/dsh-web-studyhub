/* 找功能 (#653): the finder's data (ui/finder/entries.js) is checked against the registries it is made from and against the UI it points into:
   a page, a settings category or a glossary term that has no entry fails here, an anchor that no longer exists in the UI source fails here, and every
   sentence has an English translation, so a later fold or rename cannot quietly make a feature unfindable. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { anchorLocationsInSource } from "./helpers/tour-anchors.mjs";
import { PAGES, sectionLabelOf } from "../ui/pages.js";
import { SETTINGS_CATEGORIES } from "../ui/settings-groups.js";
import { GLOSSARY } from "../ui/mastery-terms.js";
import { FINDER_AREAS, FINDER_ENTRIES, FEATURES, PREPARE_STEPS, finderCopy, entryTags } from "../ui/finder/entries.js";

const han = /[㐀-鿿]/;
const catalogue = Object.assign({}, ...await Promise.all((await readdir("ui/locales")).filter((name) => /^en(\..+)?\.json$/.test(name))
  .map(async (name) => JSON.parse(await readFile(join("ui/locales", name), "utf8")))));
const byId = new Map(FINDER_ENTRIES.map((entry) => [entry.id, entry]));
const areaIds = FINDER_AREAS.map((area) => area.id);

test("every page with a sidebar group or a purpose has a page entry made from its registry row", () => {
  for (const [id, page] of Object.entries(PAGES)) {
    if (!page.group && !page.purpose) continue;
    const entry = byId.get(`page-${id}`);
    assert.ok(entry, `no finder entry for the page ${id}`);
    assert.equal(entry.kind, "page");
    assert.equal(entry.title, page.label, `${id}: the title is the sidebar label`);
    assert.equal(entry.what, page.purpose, `${id}: the sentence is the page's purpose`);
    assert.equal(entry.page, id);
    // The sidebar row first; in a narrow window the sidebar is a drawer, so the top bar's menu button stands in for it (#657).
    assert.deepEqual(entry.anchors, page.parent ? [page.anchor] : [`nav-${id}`, "nav-menu"], `${id}: the sidebar row, then the menu button`);
    // A page folded into 「更多」 says so: 更多 › its section › its label (#654).
    assert.deepEqual(entry.path, page.parent ? [PAGES[page.parent].label, page.label] : page.main || !page.group ? [page.label] : ["更多", sectionLabelOf(page.group), page.label], `${id}: the path`);
    assert.ok(areaIds.includes(entry.area), `${id}: area ${entry.area}`);
  }
});

test("the folds and the menu button of the sidebar (#654–#657) are entries; the old group names and the moved controls still find them", () => {
  const aliases = (id) => byId.get(id).aliases;
  const more = byId.get("nav-more");
  assert.deepEqual(more.anchors, ["nav-more", "nav-menu"]);
  for (const word of ["每天", "阶段性", "课程准备与管理", "more"]) assert.ok(aliases("nav-more").includes(word), `更多: ${word}`);
  assert.deepEqual(byId.get("nav-help").anchors, ["nav-help", "nav-menu"]);
  assert.deepEqual(byId.get("nav-menu").anchors, ["nav-menu", "nav-collapse"]);
  // What moved into 「帮助」 says so, and is lit through it in a narrow window.
  for (const id of ["shortcuts", "tour", "glossary"]) {
    assert.deepEqual(byId.get(id).path.slice(0, 2), ["侧栏", "帮助"], `${id}: under 帮助`);
    assert.equal(byId.get(id).anchors.at(-1), "nav-menu", `${id}: the menu button stands in`);
  }
  // Language and appearance are in Settings only (#656): their sentences no longer send the learner to the sidebar.
  for (const id of ["ui-language", "appearance-theme"]) assert.doesNotMatch(byId.get(id).what, /侧栏/, id);
});

test("every settings category has an entry that goes to its first anchor under 设置", () => {
  for (const category of SETTINGS_CATEGORIES) {
    const entry = byId.get(`setting-${category.id}`);
    assert.ok(entry, `no finder entry for the settings category ${category.id}`);
    assert.equal(entry.kind, "setting");
    assert.equal(entry.title, category.title);
    assert.equal(entry.area, "settings");
    assert.equal(entry.page, "settings");
    assert.deepEqual(entry.path, ["设置", category.title]);
    assert.equal(entry.anchors[0], category.anchors[0]);
    assert.ok(entry.what && han.test(entry.what), `${category.id}: a sentence (the category's purpose in ui/settings-groups.js)`);
    if (category.needs) assert.equal(entry.needs?.capability, category.needs, `${category.id}: what the category needs`);
  }
});

test("every glossary term is an entry of kind term: it shows its meaning and has nowhere to go", () => {
  for (const [key, term] of Object.entries(GLOSSARY)) {
    const entry = byId.get(`term-${key}`);
    assert.ok(entry, `no finder entry for the term ${key}`);
    assert.equal(entry.kind, "term");
    assert.equal(entry.title, term.label);
    assert.equal(entry.what, term.hint);
    assert.equal(entry.area, "terms");
    assert.deepEqual(entry.anchors, []);
    assert.equal(entry.page, undefined);
    assert.deepEqual(entry.needs, key === "mainChat" ? { chat: true } : {});
  }
});

test("ids are unique and every entry has an area, a title, a path and a sentence", () => {
  assert.equal(byId.size, FINDER_ENTRIES.length, "unique ids");
  for (const entry of FINDER_ENTRIES) {
    assert.ok(["page", "setting", "feature", "term"].includes(entry.kind), entry.id);
    assert.ok(areaIds.includes(entry.area), `${entry.id}: area ${entry.area}`);
    assert.ok(entry.title && han.test(entry.title + entry.what), entry.id);
    assert.ok(Array.isArray(entry.aliases) && Array.isArray(entry.path) && Array.isArray(entry.anchors), entry.id);
    assert.ok(entry.path.length >= 1 && entry.what.length >= 6, `${entry.id}: a path and a sentence`);
    if (entry.prepare) assert.ok(Object.hasOwn(PREPARE_STEPS, entry.prepare), `${entry.id}: unknown prepare ${entry.prepare}`);
    if (entry.kind !== "term") assert.ok(entry.page !== undefined, `${entry.id}: where it lives (a page id, or null for the whole app)`);
  }
});

test("every anchor of every entry exists in the UI source, including both placements of the graph entry", async () => {
  const locations = await anchorLocationsInSource();
  const missing = FINDER_ENTRIES.flatMap((entry) => entry.anchors.filter((anchor) => !locations.has(anchor)).map((anchor) => `${entry.id}: ${anchor}`));
  assert.deepEqual(missing, []);
  assert.deepEqual(locations.get("home-graph"), new Set([join("ui", "study-map", "DeskIntro.jsx"), join("ui", "study-map", "CatalogHeading.jsx")]));
});

test("an entry's page is a page of the registry, and a settings anchor belongs to a settings category", () => {
  for (const entry of FINDER_ENTRIES) {
    if (entry.page) assert.ok(Object.hasOwn(PAGES, entry.page), `${entry.id}: page ${entry.page}`);
    if (entry.page === "settings" && entry.kind !== "page") for (const anchor of entry.anchors)
      assert.ok(SETTINGS_CATEGORIES.some((category) => category.anchors.includes(anchor)), `${entry.id}: ${anchor} is no anchor of any settings category (the link could not select its category)`);
    if (entry.settingsFallback) {
      assert.equal(entry.page, null, `${entry.id}: only a global entry needs a settings fallback`);
      assert.ok(entry.anchors.includes(entry.settingsFallback));
      assert.ok(SETTINGS_CATEGORIES.some((category) => category.anchors.includes(entry.settingsFallback)));
    }
  }
});

test("every Chinese string an entry can show has an English translation without Han", () => {
  const strings = finderCopy(FINDER_ENTRIES);
  assert.ok(strings.length > 200, "the finder says a lot");
  for (const text of strings) {
    assert.match(text, han, `source text is Chinese: ${text}`);
    assert.ok(Object.hasOwn(catalogue, text), `missing English for 「${text}」`);
    assert.doesNotMatch(catalogue[text], han, `English copy of 「${text}」`);
  }
  for (const step of Object.values(PREPARE_STEPS)) for (const copy of [step.text, step.hidden].filter(Boolean))
    assert.ok(Object.hasOwn(catalogue, copy), `missing English for 「${copy}」`);
});

test("the features that are about to be folded away or are hard to find today all have an entry", () => {
  const required = ["translation", "original-file", "practice-pages", "original-pdf", "selection-ask", "selection-quiz", "generate-from-source", "archive", "organize-courses",
    "pdf-convert", "json-import", "case-exam", "coverage", "custom-count", "budget", "difficulty", "question-language", "notation", "generate-focus", "generate-assist",
    "reference-questions", "target-role", "top-up", "publish-draft", "draft-advanced", "hint", "help-me-understand", "autopilot", "en-toggle", "font-size", "thumbs", "write-note",
    "slay", "retrain", "similar", "variants", "recommend", "exam-formats", "course-settings", "daily-recap", "task-controls", "mailbox", "library-folder", "choose-model", "model-in-use",
    "audio-keys", "live-local", "retrieval", "appearance-theme", "appearance-accent", "appearance-scale", "appearance-font", "appearance-density", "appearance-radius",
    "appearance-motion", "appearance-contrast", "appearance-transfer", "ui-language", "shortcuts", "tour", "glossary", "sample-remove", "backup", "legacy-import", "update",
    "usage-record", "experimental", "hand-off", "finder"];
  for (const id of required) assert.ok(byId.get(id)?.kind === "feature", `the feature ${id} is missing`);
  assert.ok(FEATURES.length >= required.length);
});

test("the words a learner types for the old names and the English words are aliases (so a later rename keeps finding them)", () => {
  const aliases = (id) => byId.get(id).aliases.map((alias) => alias.toLowerCase());
  for (const word of ["译", "中英对照", "双语", "translate", "translation", "bilingual"]) assert.ok(aliases("translation").includes(word), `translation: ${word}`);
  for (const word of ["token", "预算", "上限"]) assert.ok(aliases("budget").includes(word), `budget: ${word}`);
  assert.ok(aliases("tour").includes("导览") && aliases("tour").includes("tour"));
  assert.ok(aliases("finder").includes("ctrl k"));
  // #1182: the type and category filters of 创建题组 moved behind a button on the list's filter line; the finder lights that button and knows their names.
  for (const word of ["类型", "内容分类", "ai 智能分类", "category", "ai classify"]) assert.ok(aliases("material-facets").includes(word), `material-facets: ${word}`);
  assert.equal(byId.get("material-facets").anchors[0], "source-filters");
});

test("the folder and model lookups keep their old search names and the environment capsule points to settings", () => {
  const words = (id) => byId.get(id).aliases.map((alias) => alias.toLowerCase());
  for (const word of ["放在哪", "系统盘", "c 盘", "已有学习库", "确认学习库", "system drive", "existing library"]) assert.ok(words("library-folder").includes(word), `library-folder: ${word}`);
  const model = byId.get("model-in-use");
  for (const word of ["当前用的模型", "模型：…", "当前模型", "用哪个模型", "费用", "which model", "billing"]) assert.ok(words("model-in-use").includes(word), `model-in-use: ${word}`);
  assert.deepEqual(model.anchors, ["topbar-environment", "settings-model"]);
  assert.deepEqual(model.path, ["页面顶栏", "环境状态"]);
  assert.equal(model.page, null, "every page has the top bar");
  assert.equal(model.settingsFallback, "settings-model", "minimal view can hide the capsule");
});

test("the merged home features retain their old names and direct anchors", () => {
  for (const [id, anchor, aliases] of [
    ["home-next-step", "home-today", ["推荐下一步", "只学这个主题", "study this topic only"]],
    ["home-daily-plan", "home-daily-plan", ["今天先做什么", "what to study next"]],
    ["home-study-plans", "home-study-plans", ["期末一周", "本周", "final week", "this week"]],
    ["home-graph", "home-graph", ["掌握图谱", "查看图谱"]],
  ]) {
    const entry = byId.get(id);
    assert.equal(entry.page, "library", id);
    assert.equal(entry.anchors[0], anchor, id);
    for (const alias of aliases) assert.ok(entry.aliases.includes(alias), `${id}: ${alias}`);
  }
});

test("the tags say what an entry needs, never hide it", () => {
  assert.deepEqual(entryTags({ needs: { model: true } }), ["需要 AI 模型"]);
  assert.deepEqual(entryTags({ needs: { flag: "examBlueprint" } }), ["需要 DSH 开启备考补习"]);
  assert.deepEqual(entryTags({ needs: { install: "MinerU" } }), ["需要先安装 MinerU"]);
  assert.deepEqual(entryTags({ needs: {} }), []);
  assert.deepEqual(entryTags({}), []);
  assert.ok(byId.get("translation").needs.model, "translation needs a model");
  assert.equal(byId.get("page-examprep").needs.flag, "examBlueprint");
});

test("course-term-list targets 更多 › 生词表… with run-more prepare so it works with 0 marked terms (#1221)", () => {
  const entry = byId.get("course-term-list");
  assert.ok(entry);
  assert.deepEqual(entry.path, ["练习", "题目下方", "更多", "生词表…"]);
  assert.deepEqual(entry.anchors, ["review-more"]);
  assert.equal(entry.prepare, "run-more");
});

test("question-place and read-book-section are registered with conditional anchors and aliases (#1222)", () => {
  const place = byId.get("question-place");
  assert.ok(place);
  assert.equal(place.title, "这道题的出处");
  assert.equal(place.page, "review");
  assert.deepEqual(place.anchors, ["review-place", "review-question"]);
  assert.equal(place.prepare, "run-place");
  for (const word of ["出处", "出自哪一章", "在总纲里的位置"]) assert.ok(place.aliases.includes(word), `question-place alias: ${word}`);
  assert.match(place.what, /页头/);
  assert.match(place.what, /总纲/);

  const section = byId.get("read-book-section");
  assert.ok(section);
  assert.equal(section.title, "读全书这一节");
  assert.equal(section.page, "review");
  assert.deepEqual(section.anchors, ["review-book-section", "review-question"]);
  assert.equal(section.prepare, "run-book-section");
  for (const word of ["对应的全书", "读讲解"]) assert.ok(section.aliases.includes(word), `read-book-section alias: ${word}`);
  assert.match(section.what, /已经写好/);
  assert.match(section.what, /反馈下面/);
  assert.match(section.what, /问答下面/);
});
