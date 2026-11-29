import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadInteractiveUi, click, withBrowserGlobals } from "./helpers/react-harness.mjs";

const compiled = await build({
  stdin: { contents: "export { default as ReviewToolbar } from './ui/ReviewToolbar.jsx'; export { StudyServicesContext } from './ui/study-context.jsx'; export { setUiLanguage } from './ui/i18n.js';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: "node", format: "cjs", external: ["react"], loader: { ".css": "text" }, logLevel: "silent" });
const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { ReviewToolbar, StudyServicesContext, setUiLanguage } = module.exports;
const han = /[㐀-鿿]/;

const baseRun = { id: "r", index: 0, total: 2, mode: "path", card: { id: "q", kind: "quiz", topic: "T", prompt: "P?", options: [] } };
// `busy` is the app's (useStudy): the toolbar reads it from the services, so the tests give it there.
const render = (run, { busy = false, ...props } = {}) => renderToStaticMarkup(React.createElement(StudyServicesContext.Provider, { value: { busy } }, React.createElement(ReviewToolbar, {
  run: { ...baseRun, ...run }, onToggleHelp() {}, onAsk() {}, onImprove() {}, onSlay() {}, onNote() {}, onReviewAction() {}, ...props })));
const nextButton = (html) => html.match(/<button[^>]*data-usage="review.next"[^>]*>/)?.[0] || "";

test("an unanswered question says why 下一题 is unavailable, in words next to the button", () => {
  setUiLanguage("zh");
  const html = render({ feedback: null });
  assert.match(nextButton(html), /disabled=""/);
  assert.match(html, /请先作答，才能进入下一题/);
  assert.match(nextButton(html), /aria-describedby="review-next-hint"/);
  assert.match(html, /id="review-next-hint"/);
});

test("an answered question has an enabled 下一题 and no hint", () => {
  setUiLanguage("zh");
  const html = render({ feedback: { correct: true, nextDue: "2026-10-03T00:00:00Z" } });
  assert.doesNotMatch(nextButton(html), /disabled/);
  assert.doesNotMatch(html, /请先作答|review-next-hint/);
});

test("while a step is saving the disabled button names the reason instead of staying silent", () => {
  setUiLanguage("zh");
  const html = render({ feedback: { correct: true } }, { busy: true });
  assert.match(nextButton(html), /disabled=""/);
  assert.match(nextButton(html), /title="正在保存上一步，稍等一下"/);
  assert.doesNotMatch(html, /请先作答/, "the answer is in; only the save is pending");
});

test("a mock exam may move on without an answer and shows no hint", () => {
  setUiLanguage("zh");
  const html = render({ mode: "exam", feedback: null });
  assert.doesNotMatch(nextButton(html), /disabled/);
  assert.doesNotMatch(html, /请先作答/);
});

test("the hint and busy reason are English in the English UI", () => {
  setUiLanguage("en");
  try {
    const hint = render({ feedback: null });
    assert.match(hint, /Answer first to continue to the next question/);
    assert.doesNotMatch(hint, han);
    const busy = render({ feedback: { correct: true } }, { busy: true });
    assert.match(busy, /Saving the previous step, one moment/);
    assert.doesNotMatch(busy, han);
  } finally { setUiLanguage("zh"); }
});

test('the More chevron is drawn, not a text glyph: the "⌄" character sits below the baseline and looks like a subscript', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../ui/review/review.css', import.meta.url), 'utf8');
  const after = /\.review-more-trigger::after\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.ok(after, 'the chevron rule exists');
  assert.doesNotMatch(after, /content:\s*"[^"]/, 'no text glyph as content');
  assert.match(after, /border-right:/); assert.match(after, /border-bottom:/);
  assert.match(after, /transform:[^;]*rotate\(45deg\)/);
  const open = /\.review-more-trigger\[aria-expanded="true"\]::after\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(open, /rotate\(-135deg\)/, 'it turns up while the menu is open');
});

test("更多 is a menu (#79): a button with aria-haspopup, not a details element, and its list is a role=menu", () => {
  setUiLanguage("zh");
  const closed = render({ feedback: null });
  assert.doesNotMatch(closed, /<details|<summary/);
  assert.match(closed, /<button[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"[^>]*>更多<\/button>|<button[^>]*aria-expanded="false"[^>]*aria-haspopup="menu"[^>]*>更多<\/button>/);
  const open = render({ feedback: null }, { moreDefaultOpen: true });
  assert.match(open, /role="menu"/);
  assert.deepEqual([...open.matchAll(/<span class="sh-menu__label">([^<]*)<\/span>/g)].map((match) => match[1]), ["显示英文", "答错后列出生词", "字号与版心…", "写笔记", "斩掉此题"], "修题 is no item of 更多 any more: it is a button on the toolbar");
  assert.match(open, /<button[^>]*role="menuitem"[^>]*class="sh-menu__item is-danger"[^>]*>(?:(?!<\/button>).)*斩掉此题/, 'slaying is marked as the dangerous one');
  const withTask = render({ feedback: null }, { onTask() {}, moreDefaultOpen: true });
  assert.ok(withTask.indexOf("记待办") > withTask.indexOf("写笔记") && withTask.indexOf("记待办") < withTask.indexOf("斩掉此题"));
});

test("the More menu has 出前置题… between 写笔记 and 斩掉此题 (only when the page can start it), in both languages", () => {
  setUiLanguage("zh");
  const withIt = render({ feedback: null }, { onDerive() {}, moreDefaultOpen: true });
  assert.match(withIt, /<button[^>]*data-usage="review\.derive"[^>]*>(?:(?!<\/button>).)*出前置题…<\/span><\/button>/);
  assert.ok(withIt.indexOf("写笔记") < withIt.indexOf("出前置题…") && withIt.indexOf("出前置题…") < withIt.indexOf("斩掉此题"), "between 写笔记 and 斩掉此题");
  assert.doesNotMatch(render({ feedback: null }, { moreDefaultOpen: true }), /出前置题/, "no handler, no entry");
  setUiLanguage("en");
  try {
    const english = render({ feedback: null }, { onDerive() {}, moreDefaultOpen: true });
    assert.match(english, />Generate a prerequisite question…</);
    assert.doesNotMatch(english.replace(/data-usage="[^"]*"/g, ""), han);
  } finally { setUiLanguage("zh"); }
});

const menuOf = (run, props = {}) => render(run, { moreDefaultOpen: true, ...props });
const item = (html, label) => html.match(new RegExp(`<button[^>]*role="menuitemcheckbox"[^>]*>(?:(?!</button>).)*${label}</span>(?:(?!</button>).)*</button>`))?.[0] || "";

test("自动跳下一步 is an item of 更多 with its key A, bound to what the page gives it (#671: the toolbar keeps five controls)", () => {
  setUiLanguage("zh");
  const off = menuOf({ feedback: null }, { autopilot: false, onToggleAutopilot() {} });
  assert.match(item(off, "自动跳下一步"), /aria-checked="false"/);
  assert.match(item(off, "自动跳下一步"), /aria-keyshortcuts="A"/);
  assert.match(item(off, "自动跳下一步"), /sh-menu__hint">A</);
  assert.match(item(menuOf({ feedback: null }, { autopilot: true, onToggleAutopilot() {} }), "自动跳下一步"), /aria-checked="true"/);
  assert.doesNotMatch(render({ feedback: null }, { autopilot: true, onToggleAutopilot() {} }), /自动跳下一步|自动驾驶/, "not a control of the toolbar itself");
  assert.doesNotMatch(menuOf({ feedback: null }), /自动跳下一步/, "a page without the setting draws no dead switch");
  assert.doesNotMatch(menuOf({ mode: "exam", feedback: null }, { autopilot: true, onToggleAutopilot() {} }), /自动跳下一步/, "a mock exam does not move on by itself");
});

test("the toolbar keeps at most seven controls (提示, 帮我弄懂, 修题, 标生词, 更多, 上一题, 下一题), and every folded one is an item of 更多 with its key", () => {
  setUiLanguage("zh");
  const props = { autopilot: false, onToggleAutopilot() {}, onThumb() {}, thumbVote: null, onToggleEn() {} };
  const closed = render({ feedback: null }, props);
  const buttons = [...closed.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
  assert.ok(buttons.length <= 7, `${buttons.length} controls: ${buttons.join(" ")}`);
  const open = menuOf({ feedback: null }, props);
  for (const label of ["显示英文", "自动跳下一步", "字号与版心…", "这题不错", "这题有问题…"]) assert.match(open, new RegExp(`>${label}<`), `${label} is in 更多`);
  assert.match(item(open, "这题不错"), /aria-keyshortcuts="G"/);
  assert.match(open, /<button[^>]*aria-keyshortcuts="B"[^>]*>(?:(?!<\/button>).)*这题有问题…/);
  assert.match(item(menuOf({ feedback: null }, { ...props, thumbVote: "up" }), "这题不错"), /aria-checked="true"/, "the recorded vote shows as checked");
  assert.match(item(menuOf({ feedback: null }, { ...props, enOn: true }), "显示英文"), /aria-checked="true"/);
});

test("the autopilot item flips a setting, so a saving step does not disable it; the English words are English", () => {
  setUiLanguage("zh");
  const html = menuOf({ feedback: { correct: true } }, { autopilot: false, onToggleAutopilot() {}, busy: true });
  assert.doesNotMatch(item(html, "自动跳下一步"), /disabled/);
  setUiLanguage("en");
  try {
    const english = menuOf({ feedback: null }, { autopilot: true, onToggleAutopilot() {}, onThumb() {}, onToggleEn() {} });
    assert.match(english, />Auto-advance</);
    assert.match(english, />Good question</);
    assert.doesNotMatch(english.replace(/data-usage="[^"]*"/g, ""), han);
  } finally { setUiLanguage("zh"); }
});

const improveButton = (html) => html.match(/<button[^>]*data-usage="review\.improve"[^>]*>(?:(?!<\/button>).)*<\/button>/)?.[0] || "";

test("修题 is a button on the toolbar, next to 帮我弄懂 and not behind 更多; it opens the box and shows when it is open", () => {
  setUiLanguage("zh");
  const closed = render({ feedback: null });
  assert.match(improveButton(closed), />修题<\/button>$/);
  assert.match(improveButton(closed), /data-tour="review-improve"/, "the 找功能 anchor");
  assert.match(improveButton(closed), /aria-expanded="false"/);
  assert.match(improveButton(closed), /class="[^"]*sh-btn--quiet[^"]*tool-action/, "the shared Button, quiet, like its neighbours");
  assert.match(improveButton(render({ feedback: null }, { assistMode: "improve" })), /aria-expanded="true"/);
  assert.match(improveButton(render({ feedback: null }, { assistMode: "ask" })), /aria-expanded="false"/, "only its own box counts as open");
  assert.ok(closed.indexOf("帮我弄懂") < closed.indexOf("data-usage=\"review.improve\"") && closed.indexOf("data-usage=\"review.improve\"") < closed.indexOf("review-more"), "between 帮我弄懂 and 更多");
  assert.doesNotMatch(menuOf({ feedback: null }).replace(improveButton(closed), ""), /修题/, "and it is not in the menu");
  assert.match(improveButton(render({ mode: "exam", feedback: null })), /修题/, "an exam question can be fixed too, as before");
});

test("修题 reads Improve question in English and is no item of the English menu either", () => {
  setUiLanguage("en");
  try {
    assert.match(improveButton(render({ feedback: null })), />Improve question<\/button>$/);
    const menu = menuOf({ feedback: null });
    assert.doesNotMatch(menu.replace(improveButton(menu), ""), /Improve question/);
  } finally { setUiLanguage("zh"); }
});

test("autopilot countdown renders a progress bar on 下一题 and freezes with .is-paused when paused (#2)", () => {
  setUiLanguage("zh");
  const base = render({ feedback: { correct: true } }, { autopilot: true, onToggleAutopilot() {}, autoAdvanceActive: false });
  assert.doesNotMatch(base, /next-question__bar/, "no bar before countdown starts");
  assert.doesNotMatch(base, /is-autopilot/);

  const active = render({ feedback: { correct: true } }, { autopilot: true, onToggleAutopilot() {}, autoAdvanceActive: true, autoAdvancePaused: false, autoAdvanceMs: 1500 });
  assert.match(active, /class="[^"]*next-question[^"]*is-autopilot[^"]*"/, "marks next button with .next-question.is-autopilot");
  assert.doesNotMatch(active, /is-paused/);
  assert.match(active, /class="next-question__bar"[^>]*style="[^"]*--autopilot-ms:1500ms/);

  const paused = render({ feedback: { correct: true } }, { autopilot: true, onToggleAutopilot() {}, autoAdvanceActive: true, autoAdvancePaused: true, autoAdvanceMs: 900 });
  assert.match(paused, /class="[^"]*next-question[^"]*is-autopilot[^"]*is-paused/);
  assert.match(paused, /--autopilot-ms:900ms/);
});

test("#1752: six regular controls keep the term action and its shortcut in More", () => {
  setUiLanguage("zh");
  const props = { onToggleMarkTerms() {}, onToggleSocratic() {} };
  const idle = render({ feedback: null }, props);
  assert.equal([...idle.matchAll(/<button\b/g)].length, 6);
  assert.doesNotMatch(idle, /data-usage="review\.(?:terms|socratic)"/);
  const btn = item(menuOf({ feedback: null }, props), "标生词");
  assert.match(btn, /data-tour="review-terms"/);
  assert.match(btn, /role="menuitemcheckbox"/);
  assert.match(btn, /aria-checked="false"/);
  assert.match(btn, /aria-keyshortcuts="W"/);
  assert.match(item(menuOf({ feedback: null }, { ...props, markingTerms: true }), "标生词"), /aria-checked="true"/);
  assert.doesNotMatch(menuOf({ mode: "exam", feedback: null }, props), /data-usage="review\.terms"/);
  assert.doesNotMatch(menuOf({ complete: true, feedback: null }, props), /data-usage="review\.terms"/);

  setUiLanguage("en");
  try {
    assert.match(item(menuOf({ feedback: null }, props), "Mark words"), /review\.terms/);
  } finally { setUiLanguage("zh"); }
});

test("答错后列出生词 sits in 更多 below 显示英文, reflects aria-checked/busy/exam, and translates to English (#1204)", () => {
  setUiLanguage("zh");
  const off = menuOf({ feedback: null }, { autoTerms: false, onToggleAutoTerms() {} });
  const offBtn = item(off, "答错后列出生词");
  assert.match(offBtn, /aria-checked="false"/);
  assert.match(offBtn, /data-usage="review\.terms-auto"/);
  assert.match(offBtn, /打开后，每道答错的题第一次会多一次轻量调用/);
  assert.ok(off.indexOf("显示英文") < off.indexOf("答错后列出生词"), "after 显示英文");

  const on = menuOf({ feedback: null }, { autoTerms: true, onToggleAutoTerms() {} });
  assert.match(item(on, "答错后列出生词"), /aria-checked="true"/);

  const busy = menuOf({ feedback: null }, { autoTerms: false, autoTermsBusy: true, onToggleAutoTerms() {} });
  assert.match(item(busy, "答错后列出生词"), /\bdisabled\b/);

  assert.doesNotMatch(menuOf({ mode: "exam", feedback: null }, { autoTerms: true }), /答错后列出生词/);

  setUiLanguage("en");
  try {
    const english = menuOf({ feedback: null }, { autoTerms: false, onToggleAutoTerms() {} });
    assert.match(english, />List unfamiliar words after wrong answers</);
    assert.match(english, />When on, the first wrong answer on a question runs one light model call</);
    assert.doesNotMatch(english.replace(/data-usage="[^"]*"/g, ""), han);
  } finally { setUiLanguage("zh"); }
});

test("the More menu has 生词表… beside 出前置题… (only for non-exam runs with onTermList), in both languages (#1221)", () => {
  setUiLanguage("zh");
  const withIt = render({ feedback: null }, { onDerive() {}, onTermList() {}, moreDefaultOpen: true });
  assert.match(withIt, /<button[^>]*data-usage="review\.term-list"[^>]*>(?:(?!<\/button>).)*生词表…<\/span><\/button>/);
  assert.ok(
    withIt.indexOf("出前置题…") < withIt.indexOf("生词表…") && withIt.indexOf("生词表…") < withIt.indexOf("斩掉此题"),
    "beside 出前置题… and before 斩掉此题",
  );
  assert.doesNotMatch(render({ feedback: null }, { moreDefaultOpen: true }), /生词表/, "no course / handler, no entry");
  assert.doesNotMatch(
    render({ mode: "exam", feedback: null }, { onTermList() {}, moreDefaultOpen: true }),
    /生词表/,
    "mock exam hides term list",
  );
  setUiLanguage("en");
  try {
    const english = render({ feedback: null }, { onDerive() {}, onTermList() {}, moreDefaultOpen: true });
    assert.match(english, />Word list…</);
    assert.doesNotMatch(english.replace(/data-usage="[^"]*"/g, ""), han);
  } finally { setUiLanguage("zh"); }
});

const undoButton = (html) => html.match(/<button[^>]*data-usage="review\.undo"[^>]*>(?:(?!<\/button>).)*<\/button>/)?.[0] || "";

test("on a question not yet answered, the undo says it is the previous question's grade, in the quiet ink of its neighbours (#1685)", () => {
  setUiLanguage("zh");
  const html = render({ feedback: null, undoable: { attemptId: "a1" } }, { onUndo() {} });
  const undo = undoButton(html);
  assert.match(undo, />撤销上一题评分 \(Z\)<\/button>$/, "it names the previous question, not 已记分 (which read as this question being graded)");
  assert.match(undo, /aria-keyshortcuts="Z"/);
  const classes = (button) => button.match(/class="([^"]*)"/)?.[1];
  assert.equal(classes(undo), classes(improveButton(html)), "the same quiet tool as 修题: no accent class of its own");
  assert.equal(undoButton(render({ feedback: { correct: true }, undoable: { attemptId: "a1" } }, { onUndo() {} })), "", "an answered question has no undo here");
  setUiLanguage("en");
  try {
    assert.match(undoButton(render({ feedback: null, undoable: { attemptId: "a1" } }, { onUndo() {} })), />Undo last grade \(Z\)<\/button>$/);
  } finally { setUiLanguage("zh"); }
});

test("the undo of an unanswered question sits in the navigation beside 上一题, gates on state, and clicks through (#1685)", async () => {
  setUiLanguage("zh");
  const undoable = { attemptId: "a1", cardId: "q0", entryIndex: 0 };
  const html = render({ index: 1, feedback: null, undoable }, { onUndo() {} });
  const navIdx = html.indexOf('class="question-navigation"');
  const moreIdx = html.indexOf("review-more-trigger");
  const undoIdx = html.indexOf('data-usage="review.undo"');
  const prevIdx = html.indexOf('data-usage="review.prev"');
  const nextIdx = html.indexOf('data-usage="review.next"');
  assert.ok(navIdx > 0 && moreIdx > navIdx && undoIdx > moreIdx && undoIdx < prevIdx && prevIdx < nextIdx,
    "undo sits inside .question-navigation right before 上一题");
  const tools = html.slice(html.indexOf('class="question-tools"'), navIdx);
  assert.doesNotMatch(tools, /review\.undo/, "no longer in the tool row");
  // Gating: hidden once answered, when not undoable, in a mock exam, and without the handler.
  assert.equal(undoButton(render({ index: 1, feedback: { correct: true }, undoable }, { onUndo() {} })), "", "answered");
  assert.equal(undoButton(render({ index: 1, feedback: null, undoable: null }, { onUndo() {} })), "", "not undoable");
  assert.equal(undoButton(render({ index: 1, mode: "exam", feedback: null, undoable }, { onUndo() {} })), "", "mock exam");
  assert.equal(undoButton(render({ index: 1, feedback: null, undoable })), "", "no handler");
  setUiLanguage("en");
  try {
    const english = render({ index: 1, feedback: null, undoable }, { onUndo() {} });
    assert.match(undoButton(english), />Undo last grade \(Z\)<\/button>$/);
    assert.ok(english.indexOf('class="question-navigation"') < english.indexOf('data-usage="review.undo"')
      && english.indexOf('data-usage="review.undo"') < english.indexOf('data-usage="review.prev"'), "en: same place");
    assert.doesNotMatch(english.replace(/data-usage="[^"]*"/g, ""), han);
  } finally { setUiLanguage("zh"); }

  // Click calls onUndo; a busy page locks it.
  const ui = await loadInteractiveUi(`
    export { default as ReviewToolbar } from './ui/ReviewToolbar.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage("zh");
    let undoCalls = 0;
    const mountToolbar = (busy) => ui.mount(() => ui.React.createElement(
      ui.exports.StudyServicesContext.Provider,
      { value: { busy } },
      ui.React.createElement(ui.exports.ReviewToolbar, {
        run: { ...baseRun, index: 1, feedback: null, undoable },
        onToggleHelp() {}, onAsk() {}, onImprove() {}, onSlay() {}, onNote() {}, onReviewAction() {},
        onUndo: () => { undoCalls += 1; },
      }),
    ));
    const idle = mountToolbar(false);
    try {
      const target = idle.find((n) => n.type === "button" && n.props?.["data-usage"] === "review.undo");
      assert.ok(target, "the undo button mounts");
      assert.equal(target.props["aria-keyshortcuts"], "Z");
      await idle.act(() => click(target));
      assert.equal(undoCalls, 1, "clicking calls onUndo");
    } finally { idle.unmount(); }
    const locked = mountToolbar(true);
    try {
      const target = locked.find((n) => n.type === "button" && n.props?.["data-usage"] === "review.undo");
      assert.ok(target, "the locked undo button mounts");
      assert.equal(target.props.disabled || target.props["aria-disabled"] === "true", true, "busy locks it");
    } finally { locked.unmount(); }
  });
});

// Issue #1449 item 12: a question being graded or sitting in a running exam is not slain; the control says so, in both languages.
const slayButton = (html) => html.match(/<button[^>]*role="menuitem"[^>]*>(?:(?!<\/button>).)*(?:斩掉此题|Retire question)<\/span><\/button>/)?.[0] || "";

test("斩掉此题 is disabled while the question is graded in the background and in a running exam, and enabled otherwise", () => {
  setUiLanguage("zh");
  assert.doesNotMatch(slayButton(menuOf({ feedback: null })), /disabled/);
  assert.match(slayButton(menuOf({ feedback: null, grading: true })), /disabled/);
  assert.match(slayButton(menuOf({ feedback: null, mode: "exam" })), /disabled/);
  assert.match(menuOf({ feedback: null, grading: true }), /这道题正在批改，等结果出来再斩/);
  assert.match(menuOf({ feedback: null, mode: "exam" }), /模拟考试里的题不能斩/);
  setUiLanguage("en");
  try {
    const grading = menuOf({ feedback: null, grading: true });
    assert.match(slayButton(grading), /disabled/);
    assert.match(grading, /This question is being graded\. Retire it once the result is in/);
    assert.doesNotMatch(grading.replace(/data-usage="[^"]*"/g, ""), han);
  } finally { setUiLanguage("zh"); }
});

test("#1752: an item of 更多 that is still working shows it on 更多, which is what stays on screen after the menu closes", () => {
  setUiLanguage("zh");
  const trigger = (resourceActions) => render({ feedback: null }, { resourceActions }).match(/<button[^>]*review-more-trigger[^>]*>/)?.[0] || "";
  assert.match(trigger([{ id: "sidebar-run", label: "在右栏打开", busy: true, disabled: true, run() {} }]), /aria-busy="true"/);
  assert.doesNotMatch(trigger([{ id: "sidebar-run", label: "在右栏打开", busy: false, run() {} }]), /aria-busy/);
});
