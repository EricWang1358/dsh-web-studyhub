import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mapProps } from './helpers/study-map-props.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';
import { createActRunner } from '../ui/act-runner.js';

/* WP19: "知道了" must not freeze the page. Cards leave at once through the light path
   (ui/quick-actions.js), nothing is disabled, failures come back next to the card. */

const compiled = await build({
  stdin: { contents: `export { default as StudyMap, preloadHomePanels } from './ui/StudyMap.jsx';
    export { AudioJobs } from './ui/audio/AudioJobs.jsx';
    export { QuickActionsContext } from './ui/quick-actions.js';
    export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: "node", format: "cjs", external: ["react"], loader: { ".json": "json", ".css": "text" },
});
const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { StudyMap, preloadHomePanels, AudioJobs, QuickActionsContext, setUiLanguage } = module.exports;
await preloadHomePanels();

const noop = () => {};
const deck = { id: "d1", title: "行为型模式", folder: "CS3219", course: "CS3219", topics: ["Memento"],
  available: 5, count: 5, quizCount: 3, createdAt: "2026-09-01T00:00:00Z" };
const progress = { d1: { counts: { mastered: 1, familiar: 1, learning: 1, weak: 1, new: 1 }, total: 5, mastery: 60, due: 1, status: "active", topics: [] } };
const generation = (id, status, extra = {}) => ({ id, status, type: "generate", stage: "", parts: 1, trace: [], ...extra });
const audio = (id, status, extra = {}) => ({ id, status, type: "audio-import", filename: `${id}.mp3`, phase: "done", ...extra });
const quickValue = (failures = {}, run = noop) => ({ failures, run, clearFailure: noop });
const map = (jobs, { busy = false, quick, dismissJob = noop } = {}) => {
  const tree = React.createElement(StudyMap, mapProps({
    data: { root: "/tmp/lib", decks: [deck], progress, sources: [{ id: "s" }], drafts: [], jobs, runs: [],
      today: { due: 0, weak: 0, new: 0, size: 0 }, focus: { mode: "class", course: "CS3219", courses: [{ name: "CS3219" }], fresh: [] } },
    busy, start: noop, resume: noop, endRun: noop, manage: noop, openDraft: noop, continueDraft: noop, retryGeneration: noop,
    addSource: noop, createManual: noop, importLibrary: noop, askInChat: noop, notebooks: [], onFocus: noop, cancelJob: noop, dismissJob }));
  return renderToStaticMarkup(quick ? React.createElement(QuickActionsContext.Provider, { value: quick }, tree) : tree);
};

test("归档 stays clickable while another action is busy: it is not part of the single-flight act", () => {
  const html = map([generation("a", "failed"), generation("b", "complete")], { busy: true });
  const buttons = html.match(/<button[^>]*aria-label="归档：[^"]*"[^>]*>/g) || [];
  assert.equal(buttons.length, 2);
  for (const button of buttons) assert.doesNotMatch(button, /disabled/);
  assert.match(html, /class="[^"]*jobs-dismiss-all"(?![^>]*disabled)/);
});

test("a card that is leaving is animated out and no longer counted for 全部归档", () => {
  const html = map([generation("a", "failed", { leaving: true }), generation("b", "complete")]);
  assert.match(html, /<article[^>]*class="cjc is-leaving[^"]*"[^>]*data-job-id="a"/);
  assert.doesNotMatch(html, /is-leaving[^>]*data-job-id="b"/);
  assert.doesNotMatch(html, /全部归档/, "only one visible finished card is left, so the bulk action goes away");
  const leavingButton = html.match(/data-job-id="a"[\s\S]*?<\/article>/)[0];
  assert.match(leavingButton, /aria-hidden="true"/, "a card on its way out is hidden from assistive tech");
});

test("the dismiss-all button hands the whole decision to the light path", () => {
  const calls = [];
  const html = map([generation("a", "failed"), generation("b", "complete")], { dismissJob: (id) => calls.push(id) });
  assert.match(html, /全部归档/);
  assert.deepEqual(calls, []);
});

test("a failed dismissal puts a short error next to the card that came back", () => {
  const html = map([generation("a", "failed")], { quick: quickValue({ a: "磁盘忙" }) });
  const section = html.match(/data-job-id="a"[\s\S]*?<\/article>/)[0];
  assert.match(section, /role="alert"[^>]*>[^]*磁盘忙/, "an alert inside the card, not in a page-level banner");
});

test("a failed dismiss-all puts its error beside the bulk button", () => {
  const html = map([generation("a", "failed"), generation("b", "complete")], { quick: quickValue({ "jobs:all": "网络中断" }) });
  const actions = html.match(/class="jobs-actions"[\s\S]*?<\/div>/)[0];
  assert.match(actions, /网络中断/);
});

test("audio cards: 归档 is never disabled, leaving cards animate out, errors appear inside the card", () => {
  const jobs = [audio("one", "complete", { sourceIds: ["s"] }), audio("two", "failed", { retryable: true, leaving: true })];
  const render = (quick) => {
    const tree = React.createElement(AudioJobs, { data: { jobs }, busy: true, act: noop, openAgent: noop });
    return renderToStaticMarkup(quick ? React.createElement(QuickActionsContext.Provider, { value: quick }, tree) : tree);
  };
  const html = render();
  const buttons = html.match(/<button[^>]*aria-label="归档：[^"]*"[^>]*>/g) || [];
  assert.equal(buttons.length, 2);
  for (const button of buttons) assert.doesNotMatch(button, /disabled/);
  assert.match(html, /class="cjc"[^>]*data-job-id="one"/);
  assert.match(html, /class="cjc is-leaving"[^>]*data-job-id="two"/);
  const withError = render(quickValue({ one: "写入失败" }));
  assert.match(withError.match(/one\.mp3[\s\S]*?(?=two\.mp3)/)[0], /写入失败/);
});

test("the English strings exist for the new error labels", async () => {
  const en = JSON.parse(await readFile("ui/locales/en.snappy.json", "utf8"));
  assert.ok(Object.keys(en).length >= 1);
  setUiLanguage("en");
  try {
    const html = map([generation("a", "failed")], { quick: quickValue({ a: "disk busy" }) });
    assert.match(html, /Could not remove this card/);
  } finally { setUiLanguage("zh"); }
});

test("StudyMap wires single 归档 and 全部归档 through quick (job.archive), CompactJobCard uses quick or falls back to act, and AppTopbar marks inbox 全部已读 lightly", async () => {
  const ui = await loadInteractiveUi(`
    export { default as StudyMap } from './ui/StudyMap.jsx';
    export { default as AppTopbar } from './ui/app/AppTopbar.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { QuickActionsContext, createQuickActions } from './ui/quick-actions.js';
    export { default as CompactJobCard } from './ui/tasks/CompactJobCard.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { StudyMap, AppTopbar, AppContext, StudyServicesContext, QuickActionsContext, createQuickActions, CompactJobCard, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  const prevCss = globalThis.CSS;
  globalThis.CSS = { escape: (value) => String(value) };

  await withBrowserGlobals(async () => {
    setUiLanguage("zh");
    try {
      // 1) Mounted StudyMap inside QuickActionsContext.Provider -> clicking single 归档 and 全部归档 both use quick -> job.archive, never act
      const mapQuickCalls = [];
      const mapActCalls = [];
      const mapQuick = createQuickActions({
        call: async (action, args) => {
          mapQuickCalls.push({ action, args });
          return { ok: true, archived: [], skipped: [] };
        },
        timers: false,
      });
      const serverData = {
        root: "/tmp/lib",
        decks: [deck],
        progress,
        sources: [{ id: "s" }],
        drafts: [],
        jobs: [
          generation("j-a", "failed", { draftId: "draft-a" }),
          generation("j-b", "complete", { draftId: "draft-b" }),
          generation("j-c", "complete", { draftId: "draft-c" }),
        ],
        runs: [],
        today: { due: 0, weak: 0, new: 0, size: 0 },
        focus: { mode: "class", course: "CS3219", courses: [{ name: "CS3219" }], fresh: [] },
      };
      const mapStudy = {
        call: async () => ({}),
        act: async (action, args) => { mapActCalls.push({ action, args }); return { ok: true }; },
        busy: false,
        notify: noop,
        askInChat: noop,
        host: {},
        openSettings: noop,
        navigate: noop,
        openModal: noop,
      };

      function StudyMapHarness() {
        ui.React.useSyncExternalStore(mapQuick.subscribe, mapQuick.version, mapQuick.version);
        const viewData = mapQuick.view(serverData);
        const appVal = {
          data: viewData,
          host: {},
          core: { act: mapStudy.act, refresh: async () => {}, quick: mapQuick, quickApi: mapQuick.snapshot() },
          nav: { show: { task: noop } },
          settingsEntry: { setCourseSettings: noop, openSettings: noop, openModelSettings: noop },
        };
        return h(
          StudyServicesContext.Provider,
          { value: mapStudy },
          h(
            AppContext.Provider,
            { value: appVal },
            h(
              QuickActionsContext.Provider,
              { value: mapQuick.snapshot() },
              h(StudyMap, { data: viewData, actions: { start: noop, resume: noop, manage: noop, openDraft: noop, retryGeneration: noop, addSource: noop, createManual: noop, importLibrary: noop }, notebooks: {} }),
            ),
          ),
        );
      }

      const mountedMap = ui.mount(() => h(StudyMapHarness));
      try {
        await mountedMap.flush(4);
        const cardA = mountedMap.find((node) => node.type === "article" && node.props?.["data-job-id"] === "j-a");
        assert.ok(cardA, "StudyMap renders CompactJobCard for j-a");
        const firstArchiveBtn = mountedMap.find((node) => node.type === "button" && /^归档：/.test(node.props?.["aria-label"] || ""), cardA);
        assert.ok(firstArchiveBtn, "StudyMap renders single 归档 button for j-a");
        await mountedMap.act(() => click(firstArchiveBtn));
        await mountedMap.flush(4);
        assert.deepEqual(mapQuickCalls, [{ action: "job.archive", args: { jobId: "j-a" } }]);
        assert.deepEqual(mapActCalls, [], "single 归档 on StudyMap never touches act");
        const leavingCard = mountedMap.find((node) => node.type === "article" && node.props?.["data-job-id"] === "j-a");
        assert.match(leavingCard?.props?.className || "", /\bis-leaving\b/, "archived job card leaves immediately");

        const archiveAllBtn = mountedMap.find((node) => node.type === "button" && /\bjobs-dismiss-all\b/.test(node.props?.className || ""));
        assert.ok(archiveAllBtn, "StudyMap still renders 全部归档 when multiple visible finished jobs remain");
        await mountedMap.act(() => click(archiveAllBtn));
        await mountedMap.flush(4);
        assert.deepEqual(mapQuickCalls, [
          { action: "job.archive", args: { jobId: "j-a" } },
          { action: "job.archive", args: { all: true } },
        ]);
        assert.deepEqual(mapActCalls, [], "全部归档 on StudyMap never touches act");
      } finally {
        mountedMap.unmount();
      }

      // 2) WITH QuickActionsContext.Provider -> CompactJobCard clicking 归档 uses the light path (dismissJobs -> job.archive), never act
      const quickCalls = [];
      const actCallsWithQuick = [];
      const quickController = createQuickActions({
        call: async (action, args) => {
          quickCalls.push({ action, args });
          return { ok: true };
        },
        timers: false,
      });
      const lightJob = generation("j-light", "failed");
      quickController.view({ jobs: [lightJob] });

      const withQuick = ui.mount(() => h(
        AppContext.Provider,
        { value: { host: {}, core: { act: async (action, args) => { actCallsWithQuick.push({ action, args }); return { ok: true }; }, refresh: async () => {} }, nav: { show: { task: noop } } } },
        h(
          QuickActionsContext.Provider,
          { value: quickController.snapshot() },
          h(CompactJobCard, { job: lightJob }),
        ),
      ));
      try {
        const dismissBtn = withQuick.find((node) => node.type === "button" && /^归档：/.test(node.props?.["aria-label"] || ""));
        assert.ok(dismissBtn, "finished CompactJobCard renders 归档 button");
        await withQuick.act(() => click(dismissBtn));
        await withQuick.flush(3);
        assert.deepEqual(quickCalls, [{ action: "job.archive", args: { jobId: "j-light" } }]);
        assert.deepEqual(actCallsWithQuick, [], "light path never touches single-flight act");
      } finally {
        withQuick.unmount();
      }

      // 3) WITHOUT QuickActionsContext.Provider -> CompactJobCard clicking 归档 falls back to app.core.act('job.archive', ...)
      const actCallsFallback = [];
      const fallbackJob = generation("j-fallback", "complete");
      const withoutQuick = ui.mount(() => h(
        AppContext.Provider,
        { value: { host: {}, core: { act: async (action, args) => { actCallsFallback.push({ action, args }); return { ok: true }; }, refresh: async () => {} }, nav: { show: { task: noop } } } },
        h(CompactJobCard, { job: fallbackJob }),
      ));
      try {
        const dismissBtn = withoutQuick.find((node) => node.type === "button" && /^归档：/.test(node.props?.["aria-label"] || ""));
        assert.ok(dismissBtn, "standalone CompactJobCard renders 归档 button");
        await withoutQuick.act(() => click(dismissBtn));
        await withoutQuick.flush(3);
        assert.deepEqual(actCallsFallback, [{ action: "job.archive", args: { jobId: "j-fallback" } }]);
      } finally {
        withoutQuick.unmount();
      }

      // 4) Mounted AppTopbar -> clicking 全部已读 in Inbox uses markInboxRead(quick) (inbox.read), clearing unread count immediately without act
      const inboxQuickCalls = [];
      const inboxActCalls = [];
      const inboxQuick = createQuickActions({
        call: async (action, args) => {
          inboxQuickCalls.push({ action, args });
          return { ok: true };
        },
        timers: false,
      });
      const inboxServerData = {
        root: "/tmp/lib",
        model: { ready: true, label: "Model" },
        inbox: {
          unread: 2,
          items: [
            { id: "m1", kind: "rewrite", label: "按反馈改题", deckTitle: "OS", prompt: "Prompt 1", at: "2026-12-01T10:00:00Z", read: false },
            { id: "m2", kind: "rewrite", label: "按反馈改题", deckTitle: "OS", prompt: "Prompt 2", at: "2026-12-01T10:01:00Z", read: false },
          ],
        },
      };
      const inboxStudy = {
        call: async () => ({}),
        act: async (action, args) => { inboxActCalls.push({ action, args }); return { ok: true }; },
        busy: false,
        notify: noop,
        askInChat: noop,
        host: {},
        openSettings: noop,
        navigate: noop,
        openModal: noop,
      };
      function TopbarHarness() {
        ui.React.useSyncExternalStore(inboxQuick.subscribe, inboxQuick.version, inboxQuick.version);
        const viewData = inboxQuick.view(inboxServerData);
        const appVal = {
          data: viewData,
          core: { act: inboxStudy.act, quick: inboxQuick, quickApi: inboxQuick.snapshot(), busy: false },
          nav: { page: "library", navigate: noop },
          connection: { binding: { root: "/tmp/lib" }, running: false, publishing: false, syncIssue: "", syncTransient: false },
          inbox: { openInboxItem: noop },
          settingsEntry: { setSettingsFocus: noop },
          shell: { navDrawer: false, navOpen: false, setNavOpen: noop },
          learn: null,
          session: {},
          lib: {},
        };
        return h(
          StudyServicesContext.Provider,
          { value: inboxStudy },
          h(
            AppContext.Provider,
            { value: appVal },
            h(
              QuickActionsContext.Provider,
              { value: inboxQuick.snapshot() },
              h(AppTopbar, { title: "学习库" }),
            ),
          ),
        );
      }

      const mountedTopbar = ui.mount(() => h(TopbarHarness));
      try {
        await mountedTopbar.flush(4);
        const mailboxToggle = mountedTopbar.find((node) => node.type === "button" && node.props?.["data-tour"] === "topbar-mailbox");
        assert.ok(mailboxToggle, "AppTopbar renders mailbox toggle");
        assert.equal(mountedTopbar.text(mountedTopbar.find((node) => node.props?.className === "mailbox__count")), "2");
        await mountedTopbar.act(() => click(mailboxToggle));
        await mountedTopbar.flush(4);

        const readAllBtn = mountedTopbar.find((node) => node.type === "button" && /\bmailbox__read-all\b/.test(node.props?.className || ""));
        assert.ok(readAllBtn, "opening mailbox renders 全部已读 button");
        await mountedTopbar.act(() => click(readAllBtn));
        await mountedTopbar.flush(4);

        assert.deepEqual(inboxQuickCalls, [{ action: "inbox.read", args: { all: true } }]);
        assert.deepEqual(inboxActCalls, [], "inbox 全部已读 never touches single-flight act");
        assert.equal(mountedTopbar.find((node) => node.props?.className === "mailbox__count"), null, "unread badge clears immediately");
      } finally {
        mountedTopbar.unmount();
      }
    } finally {
      setUiLanguage("zh");
      if (prevCss === undefined) delete globalThis.CSS;
      else globalThis.CSS = prevCss;
    }
  });
});

test("act itself still serialises heavy actions and keeps its busy flag", async () => {
  // Real useAppCore hook check: verifies App's act() uses single-flight createActRunner and sets busyStore while running.
  const coreUi = await loadInteractiveUi(`
    export { useAppCore } from './ui/app/use-app-core.js';
    export { markInboxRead } from './ui/quick-actions.js';
  `);
  const { useAppCore, markInboxRead } = coreUi.exports;

  let releaseCore;
  const coreGate = new Promise((resolve) => { releaseCore = resolve; });
  const transportCalls = [];
  const transportCall = async (action, args) => {
    transportCalls.push({ action, args });
    if (action === "review.answer") return coreGate;
    return { ok: true };
  };
  const hook = coreUi.mountHook(() => useAppCore(transportCall, {}));
  try {
    hook.current.refs.refreshRef.current = async () => {};
    const pendingAct = hook.current.act("review.answer", { grade: 4 }, undefined, { refreshAfter: false });
    assert.equal(hook.current.busyStore.get(), true, "useAppCore sets busyStore while act is in flight");
    const dropped = await hook.current.act("review.move", { direction: 1 }, undefined, { refreshAfter: false });
    assert.equal(dropped, undefined, "re-entrant act on useAppCore is dropped while busy");
    assert.deepEqual(transportCalls.map((c) => c.action), ["review.answer"]);

    // Light quick action still proceeds independently while act is busy without touching busyStore.
    await markInboxRead(hook.current.quick);
    assert.deepEqual(transportCalls.map((c) => c.action), ["review.answer", "inbox.read"]);
    assert.equal(hook.current.busyStore.get(), true, "busy remains owned by in-flight act");

    releaseCore({ ok: true });
    assert.deepEqual(await pendingAct, { ok: true });
    assert.equal(hook.current.busyStore.get(), false, "busyStore clears once act settles");
  } finally {
    hook.unmount();
  }

  // Behavioral single-flight check on createActRunner (also covered in depth by tests/act-runner.test.mjs)
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const busyStates = [];
  const runner = createActRunner(() => ({
    call: (action) => {
      calls.push(action);
      return gate;
    },
    refresh: async () => {},
    epoch: () => 0,
    navigation: () => 0,
    setBusy: (value) => busyStates.push(value),
    setError: () => {},
    holdMs: 20,
  }));

  const first = runner.act("review.answer", { grade: 4 }, undefined, { refreshAfter: false });
  assert.equal(runner.busy(), true);
  assert.deepEqual(busyStates, [true]);
  assert.equal(await runner.act("review.move", { direction: 1 }, undefined, { refreshAfter: false }), undefined, "re-entrant act is dropped while busy");
  assert.deepEqual(calls, ["review.answer"]);

  release({ ok: true });
  assert.deepEqual(await first, { ok: true });
  assert.equal(runner.busy(), false);
  assert.deepEqual(busyStates, [true, false]);
});
