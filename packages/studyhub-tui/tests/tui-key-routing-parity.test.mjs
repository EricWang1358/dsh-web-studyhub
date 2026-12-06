// Behavioral parity & regression tests for Issue #2316:
//   1. Single-source GLOBAL_PAGE_LEAVE_KEYS in global-router.ts
//   2. DocumentReader key dispatch (single-consumption, !ctrl && !meta, Backspace in ask-view/translate-view,
//      GLOBAL_PAGE_LEAVE_KEYS + '/' containment while preserving reserved global keys)
//   3. BookView rebuild-pending claims '/' alongside 'a' and base keys
//   4. ExamRunner claims all GLOBAL_PAGE_LEAVE_KEYS while preserving exam keys & reserved global keys
//   5. CommandPalette /model includes codex in EN/ZH labels & search keywords
//
// Run: node --test packages/studyhub-tui/tests/tui-key-routing-parity.test.mjs
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Text, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [
  globalRouterMod,
  { PAGE_REGISTRY },
  focusMod,
  dispatcherMod,
  { AppShell },
  { DocumentReader },
  { BookView },
  { ExamRunner },
  { buildPaletteItems, filterPaletteItems, parsePaletteScope },
  { useTuiStore, DEFAULT_PREFERENCES },
  readerKeysMod,
] = await Promise.all([
  import('../src/input/global-router.ts'),
  import('../src/types/contracts.ts'),
  import('../src/components/focus.ts'),
  import('../src/input/dispatcher.ts'),
  import('../src/shell/AppShell.tsx'),
  import('../src/views/sources/DocumentReader.tsx'),
  import('../src/views/book/BookView.tsx'),
  import('../src/views/exam/ExamRunner.tsx'),
  import('../src/shell/CommandPalette.tsx'),
  import('../src/state/store.ts'),
  import('../src/views/sources/document-reader-keys.ts'),
]);

const { resolveGlobalKeyRoute } = globalRouterMod;
const { RESERVED_GLOBAL_KEYS, RESERVED_GLOBAL_KEY_SET, claimKeys, getClaimedKeysSnapshot, isKeyClaimed } = focusMod;
const { KEY_LAYER_WIDGET, getHub, registerTestHandler } = dispatcherMod;

const EMPTY_KEY = {
  upArrow: false, downArrow: false, leftArrow: false, rightArrow: false,
  pageDown: false, pageUp: false, return: false, escape: false,
  ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false,
};

const flush = (ms = 35) => new Promise((r) => setTimeout(r, ms));

const BASE_SNAPSHOT = {
  revision: 1,
  courses: [{ id: 'c1', name: 'OS' }],
  decks: [],
  focus: { course: 'OS' },
  sources: [{
    id: 'src-1', title: 'Lecture 1 Memory.pdf', filename: 'Lecture 1 Memory.pdf',
    format: 'pdf', course: 'OS', pageCount: 3,
  }],
  jobs: [],
  notes: [],
  exams: [],
};

function makeHost(callImpl = async () => ({ ok: true, value: {} }), modelReady = false) {
  return {
    mode: 'embedded',
    call: callImpl,
    snapshot: async () => BASE_SNAPSHOT,
    getConfig: () => ({ effective: { ready: modelReady } }),
    subscribe: () => () => {},
    close: async () => {},
  };
}

function makeReaderPageResponse(text, page = 1) {
  return {
    ok: true,
    value: {
      documentId: 'doc-1', revision: 'rev-1', title: 'Lecture 1 Memory.pdf', format: 'pdf', pages: '1-3',
      shown: [{ sourceId: 'src-1', page, text, chars: text.length }],
    },
  };
}

function resetStore(overrides = {}) {
  useTuiStore.setState({
    page: 'sources', navContext: {}, history: ['library'],
    inputCaptured: false, commandPaletteOpen: false, helpOpen: false,
    coursePickerOpen: false, voicePackOpen: false, inboxOpen: false,
    notificationHistoryOpen: false, quitConfirmOpen: false, quitGuard: null,
    assistantOpen: false, assistantFocused: false, assistantFullscreen: false,
    showLaunchpad: false, practiceStack: [], snapshot: BASE_SNAPSHOT,
    binding: { root: '/tmp' }, desktopConfig: null, loading: false, refreshing: false,
    lastError: null, activeRunId: 'run-42', toasts: [], footerHints: [],
    preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: true },
    ...overrides,
  });
}

function createInkHarness(element, { cols = 120, rows = 34 } = {}) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;

  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.getColorDepth = () => 1;

  const frames = [];
  const waiters = new Set();
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (!plain.trim()) return;
    frames.push(plain);
    for (const w of [...waiters]) {
      if (w.predicate(plain)) {
        waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(plain);
      }
    }
  });

  const inst = render(element, { stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true });
  return {
    stdin,
    latest: () => frames.at(-1) ?? '',
    write: (s) => stdin.write(s),
    waitFor: (predicate, timeoutMs = 2000) => {
      const cur = frames.at(-1) ?? '';
      if (predicate(cur)) return Promise.resolve(cur);
      return new Promise((resolve, reject) => {
        const entry = {
          predicate,
          resolve,
          timer: setTimeout(() => {
            waiters.delete(entry);
            reject(new Error(`Timed out waiting for frame. Last frame:\n${frames.at(-1) ?? '<empty>'}`));
          }, timeoutMs),
        };
        waiters.add(entry);
      });
    },
    waitUntil: (predicate, label = 'condition', timeoutMs = 2000) => {
      if (predicate()) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const started = Date.now();
        const timer = setInterval(() => {
          if (predicate()) {
            clearInterval(timer);
            resolve();
          } else if (Date.now() - started >= timeoutMs) {
            clearInterval(timer);
            reject(new Error(`Timed out waiting for ${label}. Last frame:\n${frames.at(-1) ?? '<empty>'}`));
          }
        }, 15);
      });
    },
    cleanup: () => {
      inst.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

function attachWidgetSpy(stdin, id) {
  const seen = [];
  const unregister = registerTestHandler(
    getHub(stdin),
    (input, key) => {
      seen.push({ input, ctrl: Boolean(key.ctrl), meta: Boolean(key.meta) });
      return false;
    },
    { layer: KEY_LAYER_WIDGET + 1, id },
  );
  return { seen, unregister };
}

describe('#2316 TUI key-routing & CommandPalette parity', () => {
  test('1. global-router exports deduplicated GLOBAL_PAGE_LEAVE_KEYS that blocks all non-reserved page leaves while keeping reserved keys', () => {
    const leaveKeys = globalRouterMod.GLOBAL_PAGE_LEAVE_KEYS;
    assert.ok(Array.isArray(leaveKeys), 'global-router.ts must export GLOBAL_PAGE_LEAVE_KEYS array');
    assert.equal(Object.isFrozen(leaveKeys), true, 'GLOBAL_PAGE_LEAVE_KEYS must be frozen');
    assert.equal(new Set(leaveKeys).size, leaveKeys.length, 'GLOBAL_PAGE_LEAVE_KEYS must be deduplicated');

    for (const reserved of RESERVED_GLOBAL_KEYS) {
      assert.equal(leaveKeys.includes(reserved), false, `must not include reserved "${reserved}"`);
    }
    const expectedPageKeys = PAGE_REGISTRY.map((p) => p.shortcut).filter((k) => !RESERVED_GLOBAL_KEY_SET.has(k));
    for (const k of [...expectedPageKeys, '[', ']', 'backspace']) {
      assert.ok(leaveKeys.includes(k), `GLOBAL_PAGE_LEAVE_KEYS must include "${k}"`);
    }

    const release = claimKeys(leaveKeys);
    try {
      const ctx = {
        overlayOpen: false, inputCaptured: false, showLaunchpad: false,
        page: 'sources', passiveAssistantOpen: false, isKeyClaimed,
      };
      for (const k of [...expectedPageKeys, '[', ']']) {
        assert.equal(resolveGlobalKeyRoute(k, EMPTY_KEY, ctx), null, `must suppress "${k}"`);
      }
      assert.equal(resolveGlobalKeyRoute('', { ...EMPTY_KEY, backspace: true }, ctx), null);
      assert.deepEqual(resolveGlobalKeyRoute('r', EMPTY_KEY, ctx), { action: 'navigate-review' });
      assert.deepEqual(resolveGlobalKeyRoute('q', EMPTY_KEY, ctx), { action: 'quit-request' });
      assert.deepEqual(resolveGlobalKeyRoute('?', EMPTY_KEY, ctx), { action: 'help-open' });
    } finally {
      release();
    }
  });

  test('2. DocumentReader ask-view: Ctrl+F does not save flashcard, s/f consume single-handedly, page-leave & / are blocked, Backspace returns to read, reserved keys still work', async (t) => {
    const prevState = useTuiStore.getState();
    resetStore({ page: 'sources', history: ['library'], activeRunId: 'run-42' });
    t.after(() => useTuiStore.setState(prevState));

    const calls = [];
    const host = makeHost(async (action, params) => {
      calls.push({ action, params });
      if (action === 'source.pages') {
        return makeReaderPageResponse('Virtual memory maps virtual pages to physical frames via page tables.', params?.from ?? 1);
      }
      if (action === 'materials.document.get') {
        return { ok: true, value: { id: 'doc-1', documentId: 'doc-1', currentRevision: 'rev-1', title: 'Lecture 1 Memory.pdf' } };
      }
      if (action === 'materials.reading.get') return { ok: true, value: { read: [] } };
      if (action === 'materials.selection.ask') {
        return { ok: true, value: { answer: 'Page tables translate virtual addresses into physical frames.' } };
      }
      if (action === 'materials.pages.cards') return { ok: true, value: { cards: [{ deckId: 'd1', cardId: 'card-linked-1' }] } };
      if (action === 'note.qa.save') return { ok: true, value: { noteId: 'note-1', noteSaved: true } };
      if (action === 'generation.selection.saveAnswer') return { ok: true, value: { status: 'complete', deckId: 'd1', cardId: 'card-1' } };
      return { ok: true, value: {} };
    }, true);

    let closeCount = 0;
    const h = createInkHarness(
      React.createElement(AppShell, {
        host,
        autoLaunchpad: false,
        renderPage: (page, view) =>
          page === 'sources'
            ? React.createElement(DocumentReader, {
                ...view, sourceId: 'src-1', initialPage: 1, initialTitle: 'Lecture 1 Memory.pdf', totalPagesHint: 3,
                onClose: () => { closeCount += 1; },
              })
            : React.createElement(Text, null, `LANDED_PAGE:${page}`),
      }),
    );
    t.after(() => h.cleanup());

    const spy = attachWidgetSpy(h.stdin, 'test-reader-widget-spy');
    t.after(() => spy.unregister());

    await h.waitFor((s) => s.includes('Virtual memory maps virtual pages'));
    h.write('a');
    await h.waitFor((s) => s.includes('向 AI 提问本页'));
    h.write('Explain paging');
    await flush(30);
    h.write('\r');
    await h.waitFor((s) => s.includes('Page tables translate'));

    // Ctrl+F must not save flashcard and must pass through to ScrollView
    spy.seen.length = 0;
    calls.length = 0;
    h.write('\x06');
    await flush(50);
    assert.equal(calls.some((c) => c.action === 'generation.selection.saveAnswer'), false, 'Ctrl+F must not save flashcard');
    assert.equal(spy.seen.some((e) => e.ctrl && e.input === 'f'), true, 'Ctrl+F must pass through to lower scroll widget');

    // Plain s and f execute and are consumed
    spy.seen.length = 0;
    h.write('s');
    await h.waitUntil(() => calls.some((c) => c.action === 'note.qa.save'), 'note.qa.save called');
    assert.equal(spy.seen.some((e) => !e.ctrl && e.input === 's'), false, 'plain s must be consumed');

    spy.seen.length = 0;
    h.write('f');
    await h.waitUntil(() => calls.some((c) => c.action === 'generation.selection.saveAnswer'), 'saveAnswer called');
    assert.equal(spy.seen.some((e) => !e.ctrl && e.input === 'f'), false, 'plain f must be consumed');

    // Non-reserved page-leave keys & '/' are blocked
    for (const k of ['1', '0', 'n', 'b', 't', 'a', ',', '[', ']', '/']) {
      h.write(k);
      await flush(20);
      assert.equal(useTuiStore.getState().page, 'sources', `"${k}" in ask-view must not leave sources`);
      assert.equal(useTuiStore.getState().commandPaletteOpen, false, `"${k}" in ask-view must not open palette`);
    }

    // Reserved global keys (?, Ctrl+K) remain usable
    h.write('?');
    await h.waitFor((s) => s.includes('快捷键与帮助'));
    h.write('\u001b');
    await h.waitUntil(() => useTuiStore.getState().helpOpen === false, 'HelpOverlay closed');

    h.write('\x0b');
    await h.waitUntil(() => useTuiStore.getState().commandPaletteOpen === true, 'CommandPalette opened');
    await flush(30);
    h.write('\u001b');
    await h.waitUntil(() => useTuiStore.getState().commandPaletteOpen === false, 'CommandPalette closed');

    // Backspace exits ask-view to read mode without closing DocumentReader
    h.write('\x7f');
    await h.waitUntil(() => useTuiStore.getState().footerHints.some((hint) => hint.key === 't'), 'returned to read mode');
    assert.equal(closeCount, 0, 'Backspace in ask-view must not close DocumentReader');
    assert.equal(useTuiStore.getState().page, 'sources');

    // Read mode consumes 'm' and ignores Ctrl+A
    spy.seen.length = 0;
    const mathBefore = useTuiStore.getState().preferences.mathUnicode;
    h.write('m');
    await h.waitUntil(() => useTuiStore.getState().preferences.mathUnicode !== mathBefore, 'math toggled');
    assert.equal(spy.seen.some((e) => !e.ctrl && e.input === 'm'), false, 'plain m in read must be consumed');

    h.write('\x01');
    await flush(40);
    assert.equal(h.latest().includes('向 AI 提问本页'), false, 'Ctrl+A must not trigger read plain "a"');

    // Reserved 'r' returns to review
    h.write('r');
    await h.waitUntil(() => useTuiStore.getState().page === 'review', 'reserved r navigates to review');
  });

  test('3. DocumentReader translate-view: L/R consume single-handedly, page-leave & / are blocked, Backspace returns to read', async (t) => {
    const prevState = useTuiStore.getState();
    resetStore({ page: 'sources', history: ['library'], activeRunId: 'run-42' });
    t.after(() => useTuiStore.setState(prevState));

    const translateTargets = [];
    const host = makeHost(async (action, params) => {
      if (action === 'source.pages') {
        return makeReaderPageResponse('Virtual memory maps virtual pages to physical frames.', params?.from ?? 1);
      }
      if (action === 'materials.document.get') {
        return { ok: true, value: { id: 'doc-1', documentId: 'doc-1', currentRevision: 'rev-1', title: 'Lecture 1 Memory.pdf' } };
      }
      if (action === 'materials.reading.get') return { ok: true, value: { read: [] } };
      if (action === 'materials.translation.list') {
        translateTargets.push(params?.target);
        return {
          ok: true,
          value: {
            items: [{
              sourceId: 'src-1', target: params?.target ?? 'zh',
              quote: 'Virtual memory maps virtual pages to physical frames.',
              text: params?.target === 'en' ? 'Cached EN translation text.' : '虚拟内存将虚拟页映射到物理帧。',
            }],
          },
        };
      }
      return { ok: true, value: {} };
    }, true);

    let closeCount = 0;
    const h = createInkHarness(
      React.createElement(AppShell, {
        host,
        autoLaunchpad: false,
        renderPage: (page, view) =>
          page === 'sources'
            ? React.createElement(DocumentReader, {
                ...view, sourceId: 'src-1', initialPage: 1, initialTitle: 'Lecture 1 Memory.pdf', totalPagesHint: 3,
                onClose: () => { closeCount += 1; },
              })
            : React.createElement(Text, null, `LANDED_PAGE:${page}`),
      }),
    );
    t.after(() => h.cleanup());

    const spy = attachWidgetSpy(h.stdin, 'test-translate-widget-spy');
    t.after(() => spy.unregister());

    await h.waitFor((s) => s.includes('Virtual memory maps virtual pages'));
    h.write('t');
    await h.waitFor((s) => s.includes('虚拟内存将虚拟页映射到物理帧'));

    spy.seen.length = 0;
    h.write('L');
    await h.waitFor((s) => s.includes('Cached EN translation text'));
    assert.deepEqual(translateTargets, ['zh', 'en']);
    assert.equal(spy.seen.some((e) => !e.ctrl && e.input === 'L'), false, 'plain L in translate-view must be consumed');

    for (const k of ['1', '0', 'n', 'b', 't', 'a', ',', '[', ']', '/']) {
      h.write(k);
      await flush(20);
      assert.equal(useTuiStore.getState().page, 'sources', `"${k}" in translate-view must not leave sources`);
      assert.equal(useTuiStore.getState().commandPaletteOpen, false, `"${k}" in translate-view must not open palette`);
    }

    h.write('\x7f');
    await h.waitUntil(() => useTuiStore.getState().footerHints.some((hint) => hint.key === 't'), 'returned to read mode');
    assert.equal(closeCount, 0);
    assert.equal(useTuiStore.getState().page, 'sources');
  });

  test('4. BookView rebuild-pending claims "/" alongside "a" so global palette does not hijack outline filter', async (t) => {
    const prevState = useTuiStore.getState();
    resetStore({ page: 'book', history: ['library'] });
    t.after(() => useTuiStore.setState(prevState));

    const host = makeHost(async (action) => {
      if (action === 'course.book.open') {
        return {
          ok: true,
          value: {
            status: 'rebuild-pending',
            course: 'OS',
            nodes: [{ hid: 'ch1', key: 'bk:ch1', number: '1', title: 'Virtual Memory', depth: 1, leaf: true, text: 'Paging overview.' }],
          },
        };
      }
      if (action === 'book.qa.list') return { ok: true, value: { course: 'OS', items: [] } };
      return { ok: true, value: {} };
    });

    const h = createInkHarness(
      React.createElement(AppShell, { host, autoLaunchpad: false, renderPage: (_p, view) => React.createElement(BookView, view) }),
    );
    t.after(() => h.cleanup());

    await h.waitUntil(() => useTuiStore.getState().footerHints.some((hint) => hint.key === 'a'), 'rebuild-pending active');
    const claimed = getClaimedKeysSnapshot();
    assert.equal(claimed.has('a'), true, 'BookView rebuild-pending must claim "a"');
    assert.equal(claimed.has('/'), true, 'BookView rebuild-pending must claim "/"');
    assert.equal(
      resolveGlobalKeyRoute('/', EMPTY_KEY, {
        overlayOpen: false, inputCaptured: false, showLaunchpad: false,
        page: 'book', passiveAssistantOpen: false, isKeyClaimed,
      }),
      null,
    );

    h.write('/');
    await flush(45);
    assert.equal(useTuiStore.getState().commandPaletteOpen, false, '"/" in rebuild-pending must not open CommandPalette');
  });

  test('5. ExamRunner written mode blocks all GLOBAL_PAGE_LEAVE_KEYS while preserving exam keys and reserved global keys', async (t) => {
    const prevState = useTuiStore.getState();
    resetStore({
      page: 'exam',
      history: ['library'],
      activeRunId: 'run-42',
      quitGuard: () => {
        useTuiStore.getState().setQuitConfirmOpen(true);
        return true;
      },
    });
    t.after(() => useTuiStore.setState(prevState));

    const picks = [];
    const jumps = [];
    let aborted = 0;
    const writtenRun = {
      id: 'exam-run-1', title: 'OS Midterm', index: 0, total: 2,
      startedAt: new Date().toISOString(), limitMs: 30 * 60 * 1000,
      card: {
        id: 'c1', deckId: 'd1', kind: 'single', prompt: 'What maps virtual pages to frames?',
        options: [{ id: 'A', text: 'Page table' }, { id: 'B', text: 'Scheduler' }],
      },
      picks: [{ cardId: 'c1', deckId: 'd1', selected: [] }, { cardId: 'c2', deckId: 'd1', selected: [] }],
    };

    const h = createInkHarness(
      React.createElement(AppShell, {
        host: makeHost(),
        autoLaunchpad: false,
        renderPage: (page, view) =>
          page === 'exam'
            ? React.createElement(ExamRunner, {
                kind: 'written', run: writtenRun, oral: null, width: view.width, height: view.height,
                lang: 'zh', isActive: view.isActive, busy: false, error: null,
                onSelectPick: (cardId, selected) => picks.push({ cardId, selected }),
                onSaveCaseResponse: () => {}, onJumpWritten: (idx) => jumps.push(idx),
                onSubmitWritten: () => {}, onSaveOralAnswer: () => {}, onOralFollowup: () => {},
                onOralNext: () => {}, onSubmitOral: () => {}, onAbortBack: () => { aborted += 1; },
              })
            : React.createElement(Text, null, `LEFT_EXAM_TO:${page}`),
      }),
    );
    t.after(() => h.cleanup());

    await h.waitFor((s) => s.includes('What maps virtual pages to frames?'));

    for (const k of ['0', 't', ',', '[', ']', '\x7f']) {
      h.write(k);
      await flush(20);
      assert.equal(useTuiStore.getState().page, 'exam', `Key ${JSON.stringify(k)} must not leave active ExamRunner`);
    }

    h.write('1');
    await h.waitUntil(() => picks.length === 1, 'digit 1 selected option');
    assert.deepEqual(picks[0], { cardId: 'c1', selected: ['A'] });

    h.write('n');
    await h.waitUntil(() => jumps.length === 1, 'n stepped question');
    assert.equal(jumps[0], 1);

    h.write('?');
    await h.waitFor((s) => s.includes('快捷键与帮助'));
    h.write('\u001b');
    await h.waitUntil(() => useTuiStore.getState().helpOpen === false, 'HelpOverlay closed');

    h.write('\x0b');
    await h.waitUntil(() => useTuiStore.getState().commandPaletteOpen === true, 'CommandPalette opened');
    await flush(30);
    h.write('\u001b');
    await h.waitUntil(() => useTuiStore.getState().commandPaletteOpen === false, 'CommandPalette closed');

    h.write('q');
    await h.waitUntil(() => useTuiStore.getState().quitConfirmOpen === true, 'q triggered quit confirm');
    await flush(30);
    h.write('\u001b');
    await h.waitUntil(() => useTuiStore.getState().quitConfirmOpen === false, 'quit confirm closed');

    h.write('\u001b');
    await h.waitUntil(() => aborted === 1, 'Esc calls onAbortBack');

    h.write('r');
    await h.waitUntil(() => useTuiStore.getState().page === 'review', 'reserved r navigates to review');
  });

  test('6. CommandPalette /model includes codex in both ZH and EN labels and search keywords', () => {
    const noopActions = { refresh: async () => {}, importSource: () => {}, openModelSettings: () => {}, loadSample: () => {}, quit: () => {} };
    for (const lang of ['zh', 'en']) {
      const state = {
        page: 'library', snapshot: BASE_SNAPSHOT, preferences: { ...DEFAULT_PREFERENCES, language: lang },
        activeRunId: null, navigate: () => {}, setTheme: () => {}, setLanguage: () => {},
        toggleSidebar: () => {}, setHelpOpen: () => {}, setVoicePackOpen: () => {},
        setCoursePickerOpen: () => {}, setInboxOpen: () => {}, setPreferences: () => {}, notify: () => {}, goBack: () => {},
      };
      const items = buildPaletteItems(state, noopActions);
      const modelItem = items.find((item) => item.id === 'cmd:model');
      assert.ok(modelItem, `cmd:model must exist for lang=${lang}`);
      assert.ok(modelItem.hint.toLowerCase().includes('codex'), `hint (${lang}) must mention codex: "${modelItem.hint}"`);
      assert.ok(modelItem.keywords.some((kw) => kw.toLowerCase() === 'codex'), `keywords (${lang}) must include codex`);
      assert.ok(filterPaletteItems(items, parsePaletteScope('codex'), [], lang).some((i) => i.id === 'cmd:model'));
      assert.ok(filterPaletteItems(items, parsePaletteScope('/codex'), [], lang).some((i) => i.id === 'cmd:model'));
    }
  });

  test('7. dispatchDocumentReaderKey enforces single-consumption and modifier guards across read, ask-view, and translate-view', () => {
    const { dispatchDocumentReaderKey, getDocumentReaderClaimedKeys } = readerKeysMod;
    const events = [];
    const makeCtx = (overrides = {}) => ({
      subMode: 'read', isTyping: false, drawerOpen: false, pendingTranslateConfirm: false,
      aiBusy: false, translateBusy: false,
      onExitSubMode: () => events.push('exit-submode'), onCloseReader: () => events.push('close-reader'),
      onSaveAskToNote: () => events.push('save-note'), onSaveAskToCard: () => events.push('save-card'),
      onToggleTranslateTarget: () => events.push('toggle-lang'), onRetranslate: () => events.push('retranslate'),
      onStepPage: (d) => events.push(`step:${d}`), onOpenJump: () => events.push('jump'),
      onOpenSearch: () => events.push('search'), onToggleMath: () => events.push('math'),
      onToggleChapterRead: () => events.push('chapter-read'), onOpenAskInput: () => events.push('ask-input'),
      onOpenTranslate: () => events.push('translate'), onOpenGlossary: () => events.push('glossary'),
      onOpenOutline: () => events.push('outline'), onOpenNotes: () => events.push('notes'),
      onOpenMark: () => events.push('mark'), onOpenGenerate: () => events.push('generate'),
      onPracticeLinkedCards: () => events.push('practice'),
      ...overrides,
    });

    const readPairs = [
      ['[', 'step:-1'], [']', 'step:1'], ['g', 'jump'], ['/', 'search'], ['m', 'math'],
      ['M', 'chapter-read'], ['a', 'ask-input'], ['t', 'translate'], ['G', 'glossary'],
      ['O', 'outline'], ['B', 'notes'], ['H', 'mark'], ['Q', 'generate'], ['p', 'practice'],
    ];
    for (const [keyChar, expectedEvent] of readPairs) {
      events.length = 0;
      assert.equal(dispatchDocumentReaderKey(keyChar, EMPTY_KEY, makeCtx()), true, `read "${keyChar}" must return true`);
      assert.deepEqual(events, [expectedEvent]);
      events.length = 0;
      assert.equal(dispatchDocumentReaderKey(keyChar, { ...EMPTY_KEY, ctrl: true }, makeCtx()), false);
      assert.equal(dispatchDocumentReaderKey(keyChar, { ...EMPTY_KEY, meta: true }, makeCtx()), false);
      assert.deepEqual(events, []);
    }

    for (const subMode of ['ask-view', 'translate-view']) {
      events.length = 0;
      assert.equal(dispatchDocumentReaderKey('', { ...EMPTY_KEY, backspace: true, ctrl: true }, makeCtx({ subMode })), false);
      assert.equal(dispatchDocumentReaderKey('', { ...EMPTY_KEY, backspace: true, meta: true }, makeCtx({ subMode })), false);
      assert.equal(dispatchDocumentReaderKey('', { ...EMPTY_KEY, backspace: true }, makeCtx({ subMode })), true);
      assert.equal(dispatchDocumentReaderKey('', { ...EMPTY_KEY, escape: true, meta: true }, makeCtx({ subMode })), true);
      assert.deepEqual(events, ['exit-submode', 'exit-submode']);
      const claimed = getDocumentReaderClaimedKeys(subMode);
      assert.equal(new Set(claimed).size, claimed.length);
      assert.equal(claimed.includes('/'), true);
      for (const reserved of RESERVED_GLOBAL_KEYS) assert.equal(claimed.includes(reserved), false);
    }

    events.length = 0;
    assert.equal(dispatchDocumentReaderKey('', { ...EMPTY_KEY, backspace: true, ctrl: true }, makeCtx({ subMode: 'read' })), false);
    assert.equal(dispatchDocumentReaderKey('', { ...EMPTY_KEY, backspace: true, meta: true }, makeCtx({ subMode: 'read' })), false);
    assert.equal(dispatchDocumentReaderKey('s', EMPTY_KEY, makeCtx({ subMode: 'ask-view', aiBusy: true })), true);
    assert.equal(dispatchDocumentReaderKey('f', EMPTY_KEY, makeCtx({ subMode: 'ask-view', aiBusy: true })), true);
    assert.equal(dispatchDocumentReaderKey('L', EMPTY_KEY, makeCtx({ subMode: 'translate-view', translateBusy: true })), true);
    assert.equal(dispatchDocumentReaderKey('R', EMPTY_KEY, makeCtx({ subMode: 'translate-view', translateBusy: true })), true);
    assert.deepEqual(events, []);

    events.length = 0;
    assert.equal(dispatchDocumentReaderKey('f', { ...EMPTY_KEY, ctrl: true }, makeCtx({ subMode: 'ask-view' })), false);
    assert.equal(dispatchDocumentReaderKey('f', { ...EMPTY_KEY, meta: true }, makeCtx({ subMode: 'ask-view' })), false);
    assert.equal(dispatchDocumentReaderKey('s', EMPTY_KEY, makeCtx({ subMode: 'ask-view' })), true);
    assert.equal(dispatchDocumentReaderKey('f', EMPTY_KEY, makeCtx({ subMode: 'ask-view' })), true);
    assert.deepEqual(events, ['save-note', 'save-card']);

    events.length = 0;
    assert.equal(dispatchDocumentReaderKey('L', { ...EMPTY_KEY, ctrl: true }, makeCtx({ subMode: 'translate-view' })), false);
    assert.equal(dispatchDocumentReaderKey('L', EMPTY_KEY, makeCtx({ subMode: 'translate-view' })), true);
    assert.equal(dispatchDocumentReaderKey('R', EMPTY_KEY, makeCtx({ subMode: 'translate-view' })), true);
    assert.deepEqual(events, ['toggle-lang', 'retranslate']);
  });

  test('8. ExamRunner case mode claims GLOBAL_PAGE_LEAVE_KEYS plus case keys and blocks page-leave shortcuts', async (t) => {
    const prevState = useTuiStore.getState();
    resetStore({ page: 'exam', history: ['library'] });
    t.after(() => useTuiStore.setState(prevState));

    const caseRun = {
      id: 'exam-case-1', title: 'OS Case Study', index: 0, total: 1,
      startedAt: new Date().toISOString(), limitMs: 30 * 60 * 1000,
      paperCards: [{ id: 'case-c1', kind: 'open', prompt: 'Analyze the TLB miss impact.' }],
      responses: [],
    };

    const h = createInkHarness(
      React.createElement(AppShell, {
        host: makeHost(),
        autoLaunchpad: false,
        renderPage: (page, view) =>
          page === 'exam'
            ? React.createElement(ExamRunner, {
                kind: 'case', run: caseRun, oral: null, width: view.width, height: view.height,
                lang: 'zh', isActive: view.isActive, busy: false, error: null,
                onSelectPick: () => {}, onSaveCaseResponse: () => {}, onJumpWritten: () => {},
                onSubmitWritten: () => {}, onSaveOralAnswer: () => {}, onOralFollowup: () => {},
                onOralNext: () => {}, onSubmitOral: () => {}, onAbortBack: () => {},
              })
            : React.createElement(Text, null, `LEFT_CASE_TO:${page}`),
      }),
    );
    t.after(() => h.cleanup());

    await h.waitFor((s) => s.includes('Analyze the TLB miss impact.'));
    const claimed = getClaimedKeysSnapshot();
    for (const k of [...globalRouterMod.GLOBAL_PAGE_LEAVE_KEYS, 's', 'H', 'j', 'k']) {
      assert.equal(claimed.has(k), true, `ExamRunner case mode must claim "${k}"`);
    }
    for (const k of ['0', 't', ',', '\x7f']) {
      h.write(k);
      await flush(20);
      assert.equal(useTuiStore.getState().page, 'exam');
    }
  });
});
