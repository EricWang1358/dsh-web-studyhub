/* 找功能 (#653) in static markup and pure rules: the sheet (results, groups, greyed entries, the empty state), the sidebar row in both widths, the keys, the
   shortcut sheet, the usage names, the tour's sidebar step and where 「带我去」 stands. The keyboard and the lit target in a real browser are
   tests/feature-finder-browser.test.mjs. */
import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadUi } from "./helpers/ui-module.mjs";

const m = await loadUi(`
  export { default as FinderSheet } from './ui/finder/FinderSheet.jsx';
  export { default as FinderNavItem } from './ui/finder/FinderNavItem.jsx';
  export { FINDER_ENTRIES, PREPARE_STEPS } from './ui/finder/entries.js';
  export { opensFinder, moveActive, finderShortcutLabel, isMacPlatform } from './ui/finder/keys.js';
  export { planTrip, tripNotice, pathText } from './ui/finder/trip.js';
  export { readRecentFinderIds, recordRecentFinderId, clearRecentFinderIds, recentFinderEntries } from './ui/finder/recent.js';
  export { searchLibraryHits } from './ui/finder/library-hits.js';
  export { formatDocumentTitle, shellTitleOf } from './ui/app/shell-title.js';
  export { default as ShortcutHelp } from './ui/ShortcutHelp.jsx';
  export { TOUR_STEPS } from './ui/tour/steps.js';
  export { shortcutKeyFor } from './ui/usage/capture.js';
  export { USAGE_REGISTRY_BY_KEY } from './ui/usage/registry.js';
  export { setUiLanguage } from './ui/i18n.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
`);
const han = /[㐀-鿿]/;
const noop = () => {};
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const inLanguage = (language, render) => { m.setUiLanguage(language); try { return render(); } finally { m.setUiLanguage("zh"); } };
const HOST = { features: { examBlueprint: true }, contexts: ["bank", "study", "materials", "generation", "authoring", "audio", "recording", "notes", "workflows", "skeleton", "system"] };
const sheet = (props = {}) => renderToStaticMarkup(React.createElement(m.FinderSheet, { data: HOST, onGo: noop, onClose: noop, onTour: noop, ...props }));
const rows = (html) => [...html.matchAll(/<div[^>]*role="option"[^>]*>/g)].map((match) => match[0]);

test("the sheet is a dialog with a search field and a listbox; the empty query is the index: groups of <details>, every area once, the first one open", () => {
  const html = sheet();
  assert.match(html, /<dialog[^>]*role="dialog"/);
  assert.match(html, />找功能</);
  assert.match(html, /<input[^>]*role="combobox"[^>]*aria-autocomplete="list"/, "the field drives the list");
  assert.match(html, /role="listbox"/);
  const groups = [...html.matchAll(/<details[^>]*class="finder-group"[^>]*>/g)].map((match) => match[0]);
  assert.equal(groups.length, 8, "eight areas");
  assert.equal(groups.filter((group) => /\sopen=""/.test(group)).length, 1, "only the first is open");
  for (const label of ["每天学习", "资料与阅读", "出题", "练习与复习", "考试与统计", "课程与录音", "设置", "名词"]) assert.ok(html.includes(`>${label}<`), label);
  assert.ok(rows(html).length > 5, "the open group lists its entries");
  assert.equal((html.match(/sh-btn--primary/g) || []).length, 0, "no accent: 带我去 is not the page's one primary action");
});

test("a result shows its title, its path as crumbs, one sentence and the tags of what it needs; 带我去 is there for an entry that can be reached", () => {
  const html = sheet({ initialQuery: "翻译" });
  const first = html.slice(html.indexOf('role="option"'));
  assert.match(text(first.slice(0, first.indexOf('role="option"', 10) > 0 ? first.indexOf('role="option"', 10) : undefined)), /翻译 资料 › 打开一份资料 › 工具栏 › 更多 › 翻译… 在阅读器工具栏最右边的「更多」里点「翻译…」：把这一页或这一章译成中文或英文/);
  assert.match(html, /需要 AI 模型/);
  assert.match(html, /<button[^>]*finder-row__go[^>]*>带我去</);
  assert.match(html, /aria-selected="true"/, "one row is the selected one");
  assert.equal((html.match(/aria-selected="true"/g) || []).length, 1);
  assert.doesNotMatch(html, /<details[^>]*class="finder-group"/, "a search is one ranked list, not groups");
});

test("an entry this host cannot take you to is greyed with its reason and has no 带我去; a term shows its meaning and has none", () => {
  const off = { ...HOST, features: {} };
  const html = sheet({ data: off, initialQuery: "备考补习" });
  const row = rows(html).find((tag) => /page-examprep/.test(tag));
  assert.ok(row, "the entry is still listed");
  assert.match(row, /aria-disabled="true"/);
  const body = html.slice(html.indexOf(row), html.indexOf("</div></div>", html.indexOf(row)) + 12);
  assert.match(text(body), /这个 DSH 里没有开启备考补习/);
  assert.match(text(body), /需要 DSH 开启备考补习/, "the tag says it too");
  assert.doesNotMatch(body, /带我去/);
  const term = sheet({ initialQuery: "主会话" });
  const termRow = term.slice(term.indexOf("term-mainChat"));
  assert.match(text(termRow.slice(0, 700)), /主会话 .*DSH 里和你对话的那个窗口/);
  assert.doesNotMatch(termRow.slice(0, termRow.indexOf("</div></div>") > 0 ? termRow.indexOf("</div></div>") : 700), /带我去/);
});

test("the glossary opens a searchable terms view and omits the main chat term on hosts without chat", () => {
  const props = { data: HOST, initialView: 'terms', onGo: noop, onClose: noop, onTour: noop };
  assert.match(sheet(props), /data-entry="term-mainChat"/);
  const withoutChat = React.createElement(m.StudyServicesContext.Provider, { value: { host: { capabilities: { chat: false } } } },
    React.createElement(m.FinderSheet, props));
  const html = inLanguage('en', () => renderToStaticMarkup(withoutChat));
  assert.match(html, /data-mode="terms"/);
  assert.match(html, /Search terms/);
  assert.equal(rows(html).length, 5);
  assert.match(html, /data-entry="term-outline"/);
  assert.doesNotMatch(html, /data-entry="term-mainChat"|data-entry="page-|finder-row__go|[㐀-鿿]/);
  assert.match(inLanguage('en', () => sheet({ ...props, initialQuery: 'zzqx' })), /No matching terms\./);
});

test("nothing found: one line that names the query, and a button that starts the tour", () => {
  const html = sheet({ initialQuery: "zzqx" });
  assert.match(text(html), /没找到『zzqx』。试试换个说法，或打开功能导览。/);
  assert.match(html, /<button[^>]*>打开功能导览</);
  assert.equal(rows(html).length, 0);
});

test("the English interface: no Chinese anywhere in the sheet, in the index or in a result, and the English words find the entry", () => {
  const index = inLanguage("en", () => sheet());
  assert.doesNotMatch(text(index), han);
  const result = inLanguage("en", () => sheet({ initialQuery: "translate" }));
  assert.doesNotMatch(text(result), han);
  assert.match(result, /needs an AI model|Needs an AI model/i);
  assert.match(text(result), /Go there|Take me there/);
  const empty = inLanguage("en", () => sheet({ initialQuery: "zzqx" }));
  assert.doesNotMatch(text(empty), han);
});

test("the sidebar row 找功能 sits in the wide sidebar with its shortcut as a quiet hint and in the narrow rail as an icon with a tooltip", () => {
  const wide = renderToStaticMarkup(React.createElement(m.FinderNavItem, { narrow: false, onOpen: noop }));
  assert.match(wide, /data-usage="nav\.finder"/);
  assert.match(wide, /data-tour="nav-finder"/);
  assert.match(wide, />找功能</);
  assert.match(wide, /Ctrl K|⌘K/);
  assert.match(wide, /<svg/, "an icon");
  const narrow = renderToStaticMarkup(React.createElement(m.FinderNavItem, { narrow: true, onOpen: noop }));
  assert.match(narrow, /data-usage="nav\.finder"/);
  assert.match(narrow, /nav-label/, "the label stays in the tree for assistive technology");
  assert.doesNotMatch(wide, /title="/, "no title attribute: the words are the Tooltip's");
});

test("the keys: Ctrl K and ⌘K open it anywhere in the app, / only outside a text field, nothing else does", () => {
  const press = (key, extra = {}, options) => m.opensFinder({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...extra }, options);
  assert.equal(press("k", { ctrlKey: true }), true);
  assert.equal(press("K", { ctrlKey: true }), true);
  assert.equal(press("k", { metaKey: true }), true);
  assert.equal(press("k", { ctrlKey: true }, { typing: true }), true, "a text field does not use Ctrl K");
  assert.equal(press("/"), true);
  assert.equal(press("/", {}, { typing: true }), false, "typing a slash is typing");
  assert.equal(press("?", { shiftKey: true }), false, "? is the shortcut sheet");
  assert.equal(press("k"), false);
  assert.equal(press("k", { ctrlKey: true, shiftKey: true }), false);
  assert.equal(press("k", { ctrlKey: true, altKey: true }), false);
  assert.equal(press("k", { ctrlKey: true, repeat: true }), false, "a held key opens it once");
  assert.equal(press("k", { ctrlKey: true, isComposing: true }), false);
  assert.equal(m.finderShortcutLabel(true), "⌘K");
  assert.equal(m.finderShortcutLabel(false), "Ctrl K");
  assert.equal(m.isMacPlatform({ platform: "MacIntel" }), true);
  assert.equal(m.isMacPlatform({ platform: "Win32" }), false);
});

test("↑ and ↓ move one row and wrap; a vanished row starts at an end", () => {
  const ids = ["a", "b", "c"];
  assert.equal(m.moveActive(ids, "a", "ArrowDown"), "b");
  assert.equal(m.moveActive(ids, "c", "ArrowDown"), "a");
  assert.equal(m.moveActive(ids, "a", "ArrowUp"), "c");
  assert.equal(m.moveActive(ids, "gone", "ArrowDown"), "a");
  assert.equal(m.moveActive(ids, "gone", "ArrowUp"), "c");
  assert.equal(m.moveActive([], "a", "ArrowDown"), null);
  assert.equal(m.moveActive(ids, "gone", "x"), "a");
});

test("the shortcut sheet lists Ctrl K, ⌘K and / everywhere, on the practice page too", () => {
  for (const page of ["library", "review", "book"]) {
    const html = renderToStaticMarkup(React.createElement(m.ShortcutHelp, { page, onClose: noop }));
    assert.match(html, /<kbd>Ctrl K<\/kbd><kbd>⌘K<\/kbd><kbd>\/<\/kbd>/, page);
    assert.match(text(html), /找功能/, page);
  }
  const english = inLanguage("en", () => text(renderToStaticMarkup(React.createElement(m.ShortcutHelp, { page: "library", onClose: noop }))));
  assert.match(english, /Find a feature/);
  assert.doesNotMatch(english, han);
});

test("the usage record knows the row and the keys: nav.finder and shortcut.finder", () => {
  assert.ok(m.USAGE_REGISTRY_BY_KEY["nav.finder"], "the row");
  assert.ok(m.USAGE_REGISTRY_BY_KEY["shortcut.finder"], "the shortcut");
  const target = { tagName: "DIV", parentElement: null, getAttribute: () => null, hasAttribute: () => false };
  const event = (extra) => ({ key: "k", code: "KeyK", target, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...extra });
  assert.equal(m.shortcutKeyFor(event({ ctrlKey: true })), "shortcut.finder");
  assert.equal(m.shortcutKeyFor(event({ metaKey: true })), "shortcut.finder");
  assert.equal(m.shortcutKeyFor(event({ key: "/", code: "Slash" })), "shortcut.finder");
  assert.equal(m.shortcutKeyFor(event({ key: "k" })), null);
  assert.equal(m.shortcutKeyFor(event({ ctrlKey: true, repeat: true })), null);
  const field = { ...target, tagName: "INPUT", getAttribute: () => null };
  assert.equal(m.shortcutKeyFor(event({ key: "/", code: "Slash", target: field })), null, "typing a slash is not a shortcut");
});

// The pages it names are checked in tests/wp5-tour-steps.test.mjs (the main list and every section of 「更多」, #654).
test("the tour's sidebar step points at 找功能: its key and that it takes you there", () => {
  const step = m.TOUR_STEPS.find((item) => item.id === "nav");
  assert.match(step.body, /「找功能」（Ctrl K，选中后直接带你过去）/);
});

test("where 带我去 stands: on the page already, on the page of the entry, on the page the prepare step names; a settings anchor is a settings link", () => {
  const entry = (id) => m.FINDER_ENTRIES.find((item) => item.id === id);
  assert.deepEqual(m.planTrip(entry("budget"), { page: "generate" }), { here: true, land: null, settings: null });
  assert.deepEqual(m.planTrip(entry("budget"), { page: "library" }), { here: false, land: "generate", settings: null });
  assert.deepEqual(m.planTrip(entry("hint"), { page: "sources" }), { here: false, land: "library", settings: null }, "a round of practice cannot be opened for you: the library is where one starts");
  assert.deepEqual(m.planTrip(entry("hint"), { page: "review" }), { here: true, land: null, settings: null });
  assert.deepEqual(m.planTrip(entry("update"), { page: "library" }), { here: false, land: "settings", settings: "settings-update" });
  assert.deepEqual(m.planTrip(entry("mailbox"), { page: "dashboard" }), { here: true, land: null, settings: null }, "the top bar is on every page");
  assert.deepEqual(m.planTrip(entry("model-in-use"), { page: "dashboard" }), { here: true, land: null, settings: "settings-model" }, "look for the capsule before opening settings");
  assert.deepEqual(m.planTrip(entry("question-place"), { page: "library" }), { here: false, land: "library", settings: null });
  assert.deepEqual(m.planTrip(entry("question-place"), { page: "review" }), { here: true, land: null, settings: null });
  assert.deepEqual(m.planTrip(entry("read-book-section"), { page: "library" }), { here: false, land: "library", settings: null });
  assert.deepEqual(m.planTrip(entry("read-book-section"), { page: "review" }), { here: true, land: null, settings: null });
});

test("the toast says the path, then what is left to do: nothing when the control was lit where the entry says it is", () => {
  const entry = (id) => m.FINDER_ENTRIES.find((item) => item.id === id);
  assert.equal(m.tripNotice(entry("budget"), 0), null);
  assert.equal(m.tripNotice(entry("update"), 0), null);
  assert.equal(m.tripNotice(entry("update"), -1).text, "在「设置 › 备份导入与更新 › 关于与更新」里。");
  assert.equal(m.tripNotice(entry("budget"), -1).text, "在「创建题组 › 更多选项 › 高级 › 花费上限」里。先在「资料」里添加资料，这一项才会出现。");
  assert.equal(m.tripNotice(entry("budget"), 1).text, "在「创建题组 › 更多选项 › 高级 › 花费上限」里。先在「资料」里添加资料，这一项才会出现。", "only the first tab of the page was lit: there are no materials yet");
  assert.equal(m.tripNotice(entry("translation"), -1).text, "在「资料 › 打开一份资料 › 工具栏 › 更多 › 翻译…」里。先在「资料」里打开一份资料。");
  assert.match(m.tripNotice(entry("translation"), 1).text, /先在「资料」里打开一份资料。/, "only the list of materials was lit");
  assert.equal(m.tripNotice(entry("translation"), 0), null, "the control itself was lit");
  assert.match(m.tripNotice(entry("write-note"), 0).text, /点题目下方的「更多」，菜单里就有这一项。/, "a menu item behind a button that was lit");
  assert.equal(m.pathText(entry("pdf-convert")), "资料 › 添加资料 › PDF 解析");
  const english = inLanguage("en", () => m.tripNotice(entry("budget"), -1).text);
  assert.doesNotMatch(english, han);
  assert.equal(m.tripNotice(entry("question-place"), 0), null);
  assert.match(m.tripNotice(entry("question-place"), 1).text, /题目页页头/);
  assert.equal(m.tripNotice(entry("read-book-section"), 0), null);
  assert.match(m.tripNotice(entry("read-book-section"), 1).text, /复习全书这一节已经写好/);
  assert.doesNotMatch(inLanguage("en", () => m.tripNotice(entry("question-place"), 1).text), han);
  assert.doesNotMatch(inLanguage("en", () => m.tripNotice(entry("read-book-section"), 1).text), han);
});

test("recent finder entries deduplicate, move to front, cap at 4, clear cleanly, and drop terms or unavailable items", () => {
  const store = new Map();
  const mem = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  assert.deepEqual(m.readRecentFinderIds(mem), []);
  mem.setItem('studyhub:finder-recent', '{bad-json');
  assert.deepEqual(m.readRecentFinderIds(mem), [], 'corrupt storage is ignored');
  for (const id of ['a', 'b', 'c', 'd', 'e', 'b']) m.recordRecentFinderId(id, mem);
  assert.deepEqual(m.readRecentFinderIds(mem), ['b', 'e', 'd', 'c'], 'moves b to front and caps at 4');
  const marked = [
    { id: 'b', kind: 'entry' },
    { id: 'e', kind: 'term' },
    { id: 'd', kind: 'entry', unavailable: '未开启' },
    { id: 'c', kind: 'entry' },
  ];
  assert.deepEqual(m.recentFinderEntries(marked, ['b', 'e', 'd', 'c', 'missing']).map((e) => e.id), ['b', 'c']);
  m.clearRecentFinderIds(mem);
  assert.deepEqual(m.readRecentFinderIds(mem), []);
});

test("FinderSheet renders 最近去过 above the 8 groups in browse mode, uses unique slot ids, hides on search, and translates to English", () => {
  const firstAreaEntry = m.FINDER_ENTRIES.find((entry) => entry.kind !== 'term' && !entry.unavailable);
  const html = sheet({ initialRecentIds: [firstAreaEntry.id, 'translation'] });
  const recentIdx = html.indexOf('finder-recent');
  const firstGroupIdx = html.indexOf('finder-group');
  assert.ok(recentIdx > 0 && firstGroupIdx > recentIdx, '最近去过 appears above the 8 groups');
  assert.match(html, /最近去过/);
  assert.match(html, /清除记录/);
  assert.equal([...html.matchAll(/<details[^>]*class="finder-group"/g)].length, 8, 'still 8 area <details>');
  assert.equal((html.match(/aria-selected="true"/g) || []).length, 1, 'exactly one row is selected');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'every row id in the DOM is unique even when duplicated in an open area');
  const searching = sheet({ initialRecentIds: [firstAreaEntry.id], initialQuery: '翻译' });
  assert.doesNotMatch(searching, /finder-recent/, 'hides 最近去过 when searching');
  const en = inLanguage('en', () => sheet({ initialRecentIds: [firstAreaEntry.id, 'translation'] }));
  assert.doesNotMatch(text(en), han, 'English recent section has no Chinese characters');
  assert.match(text(en), /\bRecent\b/);
  assert.match(text(en), /\bClear\b/);
});

test("searchLibraryHits returns up to 6 scored non-archived hits across courses, decks, materials, and notes", () => {
  const sampleData = {
    ...HOST,
    focus: {
      course: "Operating Systems",
      courses: [
        { name: "Operating Systems", focusTopics: ["Scheduling"] },
        { name: "Systems Design" },
      ],
    },
    decks: [
      { id: "d-active", title: "OS Scheduling", course: "Operating Systems", available: 12 },
      { id: "d-archived", title: "OS Old Scheduling", course: "Operating Systems", available: 5, archived: true },
      { id: "d-1", title: "OS Memory", course: "Operating Systems", available: 8 },
      { id: "d-2", title: "OS Concurrency", course: "Operating Systems", available: 6 },
      { id: "d-3", title: "OS Filesystem", course: "Operating Systems", available: 7 },
    ],
    sources: [
      { id: "s1", documentId: "doc1", title: "OS Lecture Notes", page: 1, text: "Virtual memory and OS", courses: ["Operating Systems"] },
      { id: "s2", documentId: "doc1", title: "OS Lecture Notes", page: 2, text: "Paging details", courses: ["Operating Systems"] },
      { id: "s-arch", documentId: "doc-arch", title: "OS Archived Slides", archived: true, text: "archived" },
      { id: "s-hist", documentId: "doc-hist", title: "OS Superseded", historical: true, text: "old revision" },
      { id: "s-list", documentId: "doc-list", title: "OS Exam Point List", systemKind: "exam-point-list", text: "points" },
    ],
    notes: [
      { id: "n1", title: "OS Lab Review", course: "Operating Systems" },
      { id: "n-arch", title: "OS Archived Note", archived: true },
    ],
  };

  assert.deepEqual(m.searchLibraryHits(sampleData, "   "), []);
  const hits = m.searchLibraryHits(sampleData, "OS");
  assert.equal(hits.length, 6, "caps live library hits at 6");
  const ids = hits.map((h) => h.id);
  assert.ok(!ids.some((id) => id.includes("archived") || id.includes("doc-arch") || id.includes("doc-hist") || id.includes("doc-list")),
    "filters out archived, historical, and exam-point-list items");

  const courseHits = m.searchLibraryHits(sampleData, "Operating Systems");
  assert.equal(courseHits[0].libraryKind, "course");
  assert.deepEqual(courseHits[0].target, { kind: "course", course: "Operating Systems" });
  const schedHits = m.searchLibraryHits(sampleData, "Scheduling");
  assert.ok(schedHits.some((h) => h.libraryKind === "deck" && h.target.kind === "deck" && h.target.id === "d-active"));
  const noteHits = m.searchLibraryHits(sampleData, "Lab Review");
  assert.deepEqual(noteHits.map((h) => h.target), [{ kind: "note", id: "n1" }]);
  const sourceHits = m.searchLibraryHits(sampleData, "Lecture Notes");
  assert.equal(sourceHits[0].libraryKind, "source");
  assert.deepEqual(sourceHits[0].target, { kind: "source", id: "s1" });
});

test("FinderSheet shows 学习库内容 below feature results with unique ids and seamless selection", () => {
  const richData = {
    ...HOST,
    focus: { course: "操作系统", courses: [{ name: "操作系统" }] },
    decks: [{ id: "deck-tr", title: "翻译练习题组", course: "操作系统", available: 10 }],
    sources: [{ id: "src-1", documentId: "doc-1", title: "操作系统讲义", page: 1, text: "讲义正文", courses: ["操作系统"] }],
    notes: [{ id: "note-1", title: "调度复习笔记", course: "操作系统" }],
  };
  const mixed = sheet({ data: richData, initialQuery: "翻译" });
  assert.match(mixed, /学习库内容/);
  assert.ok(mixed.indexOf("finder-library") > mixed.indexOf('data-entry="translation"'), "appears below feature hits");
  assert.match(mixed, /翻译练习题组/);
  assert.equal(rows(mixed).length, 4, "3 feature hits + 1 library hit");
  assert.match(mixed, /找到 4 项/);
  const domIds = [...mixed.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(domIds).size, domIds.length, "unique DOM ids across feature and library rows");

  const libraryOnly = sheet({ data: richData, initialQuery: "讲义" });
  assert.match(libraryOnly, /学习库内容/);
  assert.match(libraryOnly, /操作系统讲义/);
  assert.doesNotMatch(libraryOnly, /finder-empty/, "library matches suppress empty state");
  assert.equal((libraryOnly.match(/aria-selected="true"/g) || []).length, 1, "first library hit is active when no features match");
});

test("formatDocumentTitle shows running job count and hidden-tab completion notice", () => {
  assert.equal(m.formatDocumentTitle("今日学习 · StudyHub", { runningJobs: 0, completedWhileHidden: false }), "今日学习 · StudyHub");
  assert.equal(m.formatDocumentTitle("今日学习 · StudyHub", { runningJobs: 2, completedWhileHidden: false }), "[2 项进行中] 今日学习 · StudyHub");
  assert.equal(m.formatDocumentTitle("今日学习 · StudyHub", { runningJobs: 0, completedWhileHidden: true }), "[已完成 ✓] 今日学习 · StudyHub");
  assert.equal(m.formatDocumentTitle("", { runningJobs: 1, completedWhileHidden: false }), "[1 项进行中] StudyHub");
});
