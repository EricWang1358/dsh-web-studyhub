// Behavioral & anti-drift regression suite for #2316:
//   1. GLOBAL_PAGE_LEAVE_KEYS single-source & ExamRunner page-leave protection (written/case/oral + live Ink mount).
//   2. BookView REBUILD_CLAIMED_KEYS superset of BASE_CLAIMED_KEYS ('/' stays claimed in rebuild-pending).
//   3. DocumentReader single-consumption, Ctrl+F safety, Backspace return in ask-view/translate-view,
//      and sub-view global leak blocking (dispatcher hub + live Ink AppShell mount).
//   4. CommandPalette /model codex parity in zh/en labels & search keywords.
//   5. Docs (KEYBINDINGS.md, GUIDE.md) & TypeScript AST anti-drift guards.
// Run: node --test packages/studyhub-tui/tests/tui-keybinding-routing-parity.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { render } from 'ink';
import ts from 'typescript';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const srcRoot = path.join(pkgRoot, 'src');

const { PAGE_REGISTRY } = await import('../src/types/contracts.ts');
const { RESERVED_GLOBAL_KEY_SET, claimKeys, isKeyClaimed } = await import('../src/components/focus.ts');
const {
  GLOBAL_PAGE_LEAVE_KEYS,
  GLOBAL_PAGE_SHORTCUTS,
  GLOBAL_SINGLE_KEY_ROUTES,
  resolveGlobalKeyRoute,
} = await import('../src/input/global-router.ts');
const {
  KEY_LAYER_GLOBAL,
  KEY_LAYER_VIEW,
  KEY_LAYER_WIDGET,
  createTestKeyHub,
  dispatchToHub,
  registerTestHandler,
} = await import('../src/input/dispatcher.ts');
const {
  READER_ASK_VIEW_CLAIMED_KEYS,
  READER_READ_CLAIMED_KEYS,
  READER_SUBVIEW_BLOCKED_KEYS,
  READER_TRANSLATE_VIEW_CLAIMED_KEYS,
  getReaderClaimedKeys,
  handleDocumentReaderKey,
} = await import('../src/views/sources/document-reader-keys.ts');
const { DocumentReader } = await import('../src/views/sources/DocumentReader.tsx');
const { BASE_CLAIMED_KEYS, REBUILD_CLAIMED_KEYS } = await import('../src/views/book/BookView.tsx');
const { BASE_CLAIMED: EXAM_BASE_CLAIMED, CASE_CLAIMED: EXAM_CASE_CLAIMED, ExamRunner } = await import(
  '../src/views/exam/ExamRunner.tsx'
);
const { buildPaletteItems, filterPaletteItems, parsePaletteScope } = await import(
  '../src/shell/CommandPalette.tsx'
);
const { AppShell } = await import('../src/shell/AppShell.tsx');
const { useTuiStore } = await import('../src/state/store.ts');

const EMPTY_KEY = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};

function makeGlobalCtx(page) {
  return {
    overlayOpen: false,
    inputCaptured: false,
    showLaunchpad: false,
    page,
    passiveAssistantOpen: false,
    isKeyClaimed,
  };
}

function createMockStreams(columns = 120, rows = 36) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = rows;
  const chunks = [];
  stdout.on('data', (d) => chunks.push(d.toString('utf8')));
  return { stdin, stdout, output: () => chunks.join('') };
}

async function waitFor(predicate, label, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function sendKeys(stdin, keys) {
  for (const seq of keys) {
    stdin.write(seq);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function makeSnapshot() {
  return {
    revision: 1,
    courses: [{ id: 'c1', name: 'OS' }],
    decks: [{ id: 'd1', title: 'Virtual Memory', course: 'OS', cardCount: 4, dueCount: 2 }],
    focus: { course: 'OS' },
    stats: { totalCards: 4, dueToday: 2, reviewedToday: 0 },
    sources: [{ id: 's1', title: 'Paging Lecture', format: 'pdf', course: 'OS', pageCount: 12 }],
    tasks: [],
    wrongBook: [],
    notes: [],
    modelReady: false,
  };
}

function resetStore(page) {
  useTuiStore.setState({
    page,
    navContext: {},
    history: [],
    loading: false,
    refreshing: false,
    showLaunchpad: false,
    inputCaptured: false,
    commandPaletteOpen: false,
    helpOpen: false,
    coursePickerOpen: false,
    inboxOpen: false,
    notificationHistoryOpen: false,
    voicePackOpen: false,
    quitConfirmOpen: false,
    assistantOpen: false,
    assistantFocused: false,
    assistantFullscreen: false,
    practiceCardOnScreen: false,
    practiceStack: [],
    footerHints: [],
    toasts: [],
    snapshot: makeSnapshot(),
    preferences: {
      ...useTuiStore.getState().preferences,
      language: 'zh',
      asciiMode: false,
      showKeyHints: true,
    },
  });
}

function parseTsAst(relPath) {
  const fullPath = path.join(srcRoot, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const kind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(fullPath, src, ts.ScriptTarget.Latest, true, kind);
}

describe('#2316 TUI keybinding single-consumption, scope-claiming & /model parity', () => {
  test('1. GLOBAL_PAGE_LEAVE_KEYS and ExamRunner block every non-reserved page-leave key while preserving reserved r/q/?', async () => {
    const nonReservedPageShortcuts = PAGE_REGISTRY
      .map((p) => p.shortcut)
      .filter((k) => !RESERVED_GLOBAL_KEY_SET.has(k));

    for (const k of [...nonReservedPageShortcuts, '[', ']', 'backspace']) {
      assert.ok(GLOBAL_PAGE_LEAVE_KEYS.includes(k), `GLOBAL_PAGE_LEAVE_KEYS must include "${k}"`);
    }
    for (const reserved of RESERVED_GLOBAL_KEY_SET) {
      assert.equal(
        GLOBAL_PAGE_LEAVE_KEYS.includes(reserved),
        false,
        `GLOBAL_PAGE_LEAVE_KEYS must never include reserved key "${reserved}"`,
      );
    }

    // Verify both ExamRunner scopes (written/oral -> EXAM_BASE_CLAIMED, case -> EXAM_CASE_CLAIMED)
    for (const [label, claimed] of [
      ['written/oral BASE_CLAIMED', EXAM_BASE_CLAIMED],
      ['case CASE_CLAIMED', EXAM_CASE_CLAIMED],
    ]) {
      const release = claimKeys(claimed);
      try {
        for (const k of nonReservedPageShortcuts) {
          assert.equal(
            resolveGlobalKeyRoute(k, EMPTY_KEY, makeGlobalCtx('exam')),
            null,
            `${label} must block global page-jump key "${k}"`,
          );
        }
        assert.equal(resolveGlobalKeyRoute('[', EMPTY_KEY, makeGlobalCtx('exam')), null, `${label} must block "["`);
        assert.equal(resolveGlobalKeyRoute(']', EMPTY_KEY, makeGlobalCtx('exam')), null, `${label} must block "]"`);
        assert.equal(
          resolveGlobalKeyRoute('', { ...EMPTY_KEY, backspace: true }, makeGlobalCtx('exam')),
          null,
          `${label} must block Backspace go-back`,
        );
        // Reserved global keys remain reachable
        assert.deepEqual(resolveGlobalKeyRoute('r', EMPTY_KEY, makeGlobalCtx('exam')), { action: 'navigate-review' });
        assert.deepEqual(resolveGlobalKeyRoute('q', EMPTY_KEY, makeGlobalCtx('exam')), { action: 'quit-request' });
        assert.deepEqual(resolveGlobalKeyRoute('?', EMPTY_KEY, makeGlobalCtx('exam')), { action: 'help-open' });
      } finally {
        release();
      }
    }

    // Live Ink AppShell + ExamRunner check: pressing 0, t, ,, [, ], Backspace never leaves 'exam'; Esc calls onAbortBack.
    resetStore('exam');
    useTuiStore.setState({ history: [{ page: 'library', context: {} }] });
    let aborted = 0;
    const examHost = {
      getSnapshot: async () => makeSnapshot(),
      runAction: async () => ({ ok: true, value: {} }),
      call: async () => ({ ok: true, value: {} }),
      subscribe: () => () => {},
    };
    const run = {
      id: 'exam-run-1',
      mode: 'exam',
      index: 0,
      total: 1,
      picks: [],
      startedAt: new Date().toISOString(),
      limitMs: 15 * 60_000,
      card: {
        id: 'c1',
        kind: 'mcq',
        prompt: 'Which page replacement algorithm avoids Belady anomaly?',
        options: [
          { id: 'A', text: 'LRU' },
          { id: 'B', text: 'FIFO' },
        ],
      },
    };
    const { stdin, stdout, output } = createMockStreams(120, 36);
    const inst = render(
      React.createElement(AppShell, {
        host: examHost,
        autoLaunchpad: false,
        renderPage: (_page, view) =>
          React.createElement(ExamRunner, {
            kind: 'written',
            run,
            oral: null,
            width: view.width,
            height: view.height,
            lang: 'zh',
            isActive: true,
            busy: false,
            error: null,
            onSelectPick: () => {},
            onSaveCaseResponse: () => {},
            onJumpWritten: () => {},
            onSubmitWritten: () => {},
            onSaveOralAnswer: () => {},
            onOralFollowup: () => {},
            onOralNext: () => {},
            onSubmitOral: () => {},
            onAbortBack: () => {
              aborted += 1;
            },
          }),
      }),
      { stdin, stdout, interactive: true, exitOnCtrlC: false },
    );
    try {
      await waitFor(
        () => output().includes('Belady') && isKeyClaimed('0') && isKeyClaimed('t') && isKeyClaimed('backspace'),
        'ExamRunner mounted and claimed page-leave keys',
      );
      await sendKeys(stdin, ['0', 't', ',', '[', ']', '\u007f']);
      // Verify help key `?` still opens HelpOverlay and closes cleanly, proving input flushed without navigating away
      stdin.write('?');
      await waitFor(
        () => useTuiStore.getState().helpOpen === true && (output().includes('全局') || output().includes('Global')),
        'reserved ? opens HelpOverlay in ExamRunner',
      );
      assert.equal(useTuiStore.getState().page, 'exam', 'page-leave keys must not navigate out of ExamRunner');
      stdin.write('?');
      await waitFor(() => useTuiStore.getState().helpOpen === false, 'HelpOverlay closed');
      stdin.write('\u001b');
      await waitFor(() => aborted === 1, 'Esc triggers ExamRunner onAbortBack');
      assert.equal(useTuiStore.getState().page, 'exam');
    } finally {
      inst.unmount();
    }
  });

  test('2. BookView REBUILD_CLAIMED_KEYS is a superset of BASE_CLAIMED_KEYS and claims "/" in rebuild-pending', () => {
    for (const k of BASE_CLAIMED_KEYS) {
      assert.ok(
        REBUILD_CLAIMED_KEYS.includes(k),
        `REBUILD_CLAIMED_KEYS must include BASE_CLAIMED_KEYS member "${k}"`,
      );
    }
    assert.ok(REBUILD_CLAIMED_KEYS.includes('/'), 'REBUILD_CLAIMED_KEYS must claim "/" for TOC filter');
    assert.ok(REBUILD_CLAIMED_KEYS.includes('a'), 'REBUILD_CLAIMED_KEYS must claim "a" for apply-rebuild');

    const release = claimKeys(REBUILD_CLAIMED_KEYS);
    try {
      assert.equal(isKeyClaimed('/'), true, '"/" must be claimed during rebuild-pending');
      assert.equal(
        resolveGlobalKeyRoute('/', EMPTY_KEY, makeGlobalCtx('book')),
        null,
        '"/" must route to BookView TOC filter instead of global CommandPalette during rebuild-pending',
      );
      assert.equal(
        resolveGlobalKeyRoute('a', EMPTY_KEY, makeGlobalCtx('book')),
        null,
        '"a" must be claimed for apply-rebuild instead of jumping to Audio',
      );
      assert.deepEqual(resolveGlobalKeyRoute('q', EMPTY_KEY, makeGlobalCtx('book')), { action: 'quit-request' });
    } finally {
      release();
    }
  });

  test('3. DocumentReader enforces single-consumption, Backspace sub-view return, Ctrl+F safety & sub-view leak blocking', async () => {
    function makeReaderHarness(overrides = {}) {
      const calls = [];
      const ctx = {
        subMode: 'read',
        isTyping: false,
        drawerOpen: false,
        pendingTranslateConfirm: false,
        aiBusy: false,
        translateBusy: false,
        onExitSubMode: () => calls.push('exitSubMode'),
        onCloseReader: () => calls.push('closeReader'),
        onSaveAskToNote: () => calls.push('saveAskToNote'),
        onSaveAskToCard: () => calls.push('saveAskToCard'),
        onToggleTranslateTarget: () => calls.push('toggleTranslateTarget'),
        onRetranslate: () => calls.push('retranslate'),
        onPrevPage: () => calls.push('prevPage'),
        onNextPage: () => calls.push('nextPage'),
        onOpenJump: () => calls.push('openJump'),
        onOpenSearch: () => calls.push('openSearch'),
        onToggleMath: () => calls.push('toggleMath'),
        onToggleChapterRead: () => calls.push('toggleChapterRead'),
        onOpenAsk: () => calls.push('openAsk'),
        onOpenTranslate: () => calls.push('openTranslate'),
        onOpenGlossary: () => calls.push('openGlossary'),
        onOpenOutline: () => calls.push('openOutline'),
        onOpenNotes: () => calls.push('openNotes'),
        onOpenMark: () => calls.push('openMark'),
        onGenerateFromPage: () => calls.push('generateFromPage'),
        onPracticePage: () => calls.push('practicePage'),
        ...overrides,
      };
      const hub = createTestKeyHub();
      const leaked = [];
      registerTestHandler(hub, (input, key) => handleDocumentReaderKey(input, key, ctx), {
        layer: KEY_LAYER_VIEW,
        id: 'DocumentReader',
      });
      registerTestHandler(
        hub,
        (input, key) => {
          leaked.push({ layer: 'widget', input, ctrl: key.ctrl, escape: key.escape, backspace: key.backspace });
          return false;
        },
        { layer: KEY_LAYER_WIDGET, id: 'ScrollView:spy' },
      );
      registerTestHandler(
        hub,
        (input, key) => {
          leaked.push({ layer: 'global', input, ctrl: key.ctrl, escape: key.escape, backspace: key.backspace });
          return false;
        },
        { layer: KEY_LAYER_GLOBAL, id: 'AppShell:global:spy' },
      );
      return { hub, calls, leaked, ctx };
    }

    // 3a) Every read-mode handled key returns true (single-consumption, 0 leaks)
    const SHIFT_KEY = { ...EMPTY_KEY, shift: true };
    const readCases = [
      ['[', EMPTY_KEY, 'prevPage'],
      [']', EMPTY_KEY, 'nextPage'],
      ['g', EMPTY_KEY, 'openJump'],
      ['/', EMPTY_KEY, 'openSearch'],
      ['m', EMPTY_KEY, 'toggleMath'],
      ['M', SHIFT_KEY, 'toggleChapterRead'],
      ['a', EMPTY_KEY, 'openAsk'],
      ['t', EMPTY_KEY, 'openTranslate'],
      ['G', SHIFT_KEY, 'openGlossary'],
      ['O', SHIFT_KEY, 'openOutline'],
      ['B', SHIFT_KEY, 'openNotes'],
      ['H', SHIFT_KEY, 'openMark'],
      ['Q', SHIFT_KEY, 'generateFromPage'],
      ['p', EMPTY_KEY, 'practicePage'],
      ['', { ...EMPTY_KEY, escape: true }, 'closeReader'],
      ['', { ...EMPTY_KEY, backspace: true }, 'closeReader'],
    ];
    for (const [input, key, expectedAction] of readCases) {
      const h = makeReaderHarness({ subMode: 'read' });
      const consumed = dispatchToHub(h.hub, input, key);
      assert.equal(consumed, true, `read mode key "${input || (key.escape ? 'Esc' : 'Backspace')}" must be consumed`);
      assert.deepEqual(h.calls, [expectedAction]);
      assert.deepEqual(h.leaked, [], `read mode key "${input}" must never leak to lower layers`);
    }

    // 3b) Unhandled & reserved keys pass through cleanly in read mode
    for (const [input, key] of [
      ['r', EMPTY_KEY],
      ['q', EMPTY_KEY],
      ['?', EMPTY_KEY],
      ['j', EMPTY_KEY],
      ['f', { ...EMPTY_KEY, ctrl: true }],
    ]) {
      const h = makeReaderHarness({ subMode: 'read' });
      assert.equal(dispatchToHub(h.hub, input, key), false);
      assert.deepEqual(h.calls, []);
      assert.equal(h.leaked.length, 2, 'unhandled key must reach widget and global layers');
    }

    // 3c) ask-view: Backspace & Esc return to read; s/f consume (even while aiBusy); Ctrl+F passes to ScrollView
    for (const subMode of ['ask-view', 'translate-view']) {
      for (const [label, key] of [
        ['Backspace', { ...EMPTY_KEY, backspace: true }],
        ['Esc', { ...EMPTY_KEY, escape: true }],
      ]) {
        const h = makeReaderHarness({ subMode });
        assert.equal(dispatchToHub(h.hub, '', key), true, `${subMode} ${label} must be consumed`);
        assert.deepEqual(h.calls, ['exitSubMode'], `${subMode} ${label} must return to read mode`);
        assert.deepEqual(h.leaked, []);
      }
    }

    const askIdle = makeReaderHarness({ subMode: 'ask-view', aiBusy: false });
    assert.equal(dispatchToHub(askIdle.hub, 's', EMPTY_KEY), true);
    assert.equal(dispatchToHub(askIdle.hub, 'f', EMPTY_KEY), true);
    assert.deepEqual(askIdle.calls, ['saveAskToNote', 'saveAskToCard']);
    assert.deepEqual(askIdle.leaked, []);

    const askBusy = makeReaderHarness({ subMode: 'ask-view', aiBusy: true });
    assert.equal(dispatchToHub(askBusy.hub, 's', EMPTY_KEY), true, 's must still be consumed while aiBusy');
    assert.equal(dispatchToHub(askBusy.hub, 'f', EMPTY_KEY), true, 'f must still be consumed while aiBusy');
    assert.deepEqual(askBusy.calls, []);
    assert.deepEqual(askBusy.leaked, []);

    const askCtrlF = makeReaderHarness({ subMode: 'ask-view', aiBusy: false });
    assert.equal(
      dispatchToHub(askCtrlF.hub, 'f', { ...EMPTY_KEY, ctrl: true }),
      false,
      'Ctrl+F in ask-view must NOT trigger save-card and must pass to ScrollView',
    );
    assert.deepEqual(askCtrlF.calls, []);
    assert.equal(askCtrlF.leaked.some((e) => e.layer === 'widget' && e.ctrl && e.input === 'f'), true);

    const transIdle = makeReaderHarness({ subMode: 'translate-view', translateBusy: false });
    assert.equal(dispatchToHub(transIdle.hub, 'L', SHIFT_KEY), true);
    assert.equal(dispatchToHub(transIdle.hub, 'R', SHIFT_KEY), true);
    assert.deepEqual(transIdle.calls, ['toggleTranslateTarget', 'retranslate']);
    assert.deepEqual(transIdle.leaked, []);

    // 3d) Claimed keys in ask-view & translate-view block every non-reserved page-leave key & '/'
    assert.equal(getReaderClaimedKeys('read'), READER_READ_CLAIMED_KEYS);
    assert.equal(getReaderClaimedKeys('ask-view'), READER_ASK_VIEW_CLAIMED_KEYS);
    assert.equal(getReaderClaimedKeys('translate-view'), READER_TRANSLATE_VIEW_CLAIMED_KEYS);
    for (const subMode of ['ask-view', 'translate-view']) {
      const release = claimKeys(getReaderClaimedKeys(subMode));
      try {
        for (const k of READER_SUBVIEW_BLOCKED_KEYS) {
          const route =
            k === 'backspace'
              ? resolveGlobalKeyRoute('', { ...EMPTY_KEY, backspace: true }, makeGlobalCtx('sources'))
              : resolveGlobalKeyRoute(k, EMPTY_KEY, makeGlobalCtx('sources'));
          assert.equal(route, null, `${subMode} must block global leak on "${k}"`);
        }
        assert.deepEqual(resolveGlobalKeyRoute('r', EMPTY_KEY, makeGlobalCtx('sources')), { action: 'navigate-review' });
        assert.deepEqual(resolveGlobalKeyRoute('q', EMPTY_KEY, makeGlobalCtx('sources')), { action: 'quit-request' });
        assert.deepEqual(resolveGlobalKeyRoute('?', EMPTY_KEY, makeGlobalCtx('sources')), { action: 'help-open' });
      } finally {
        release();
      }
    }

    // 3e) Live Ink AppShell + DocumentReader: in translate-view, a/t/[/]//0/, do not navigate away, and Backspace returns to read
    resetStore('sources');
    useTuiStore.setState({ history: [{ page: 'library', context: {} }] });
    let closed = 0;
    const pageText = 'Paging maps virtual addresses to physical frames.';
    const translatedText = 'CACHED_TRANSLATION_OK';
    const readerHost = {
      getSnapshot: async () => makeSnapshot(),
      runAction: async () => ({ ok: true, value: {} }),
      call: async (action) => {
        if (action === 'source.get') {
          return {
            ok: true,
            value: { id: 's1', title: 'Paging Lecture', format: 'pdf', text: pageText, chars: pageText.length },
          };
        }
        if (action === 'materials.translation.list') {
          return { ok: true, value: { items: [{ sourceId: 's1', text: translatedText }] } };
        }
        return { ok: true, value: {} };
      },
      subscribe: () => () => {},
    };
    const { stdin, stdout, output } = createMockStreams(120, 36);
    const inst = render(
      React.createElement(AppShell, {
        host: readerHost,
        autoLaunchpad: false,
        renderPage: (_page, view) =>
          React.createElement(DocumentReader, {
            host: readerHost,
            sourceId: 's1',
            initialTitle: 'Paging Lecture',
            initialFormat: 'pdf',
            initialPage: 1,
            totalPagesHint: 12,
            width: view.width,
            height: view.height,
            isActive: true,
            onClose: () => {
              closed += 1;
            },
          }),
      }),
      { stdin, stdout, interactive: true, exitOnCtrlC: false },
    );
    const hasHint = (key) => useTuiStore.getState().footerHints.some((hint) => hint.key === key);
    try {
      await waitFor(
        () => output().includes('Paging maps virtual addresses') && hasHint('t'),
        'DocumentReader read mode rendered',
      );
      stdin.write('t');
      await waitFor(
        () => output().includes(translatedText) && hasHint('R') && !hasHint('t'),
        'translate-view entered',
      );
      await waitFor(() => isKeyClaimed('a') && isKeyClaimed('0') && isKeyClaimed('/'), 'sub-view keys claimed');
      await sendKeys(stdin, ['a', 't', '0', ',', '[', ']', '/']);
      // Backspace returns cleanly to read mode without closing reader or popping global history
      stdin.write('\u007f');
      await waitFor(() => hasHint('t') && !hasHint('R'), 'Backspace returned from translate-view to read mode');
      assert.equal(closed, 0, 'Backspace in translate-view must return to read, not close reader');
      assert.equal(useTuiStore.getState().page, 'sources', 'sub-view keys must not navigate away from sources');
      assert.equal(useTuiStore.getState().commandPaletteOpen, false, '"/" in translate-view must not open palette');
    } finally {
      inst.unmount();
    }
  });

  test('4. CommandPalette /model surfaces codex in zh/en hints and matches "codex" queries', () => {
    const dummyHost = {
      getSnapshot: async () => makeSnapshot(),
      runAction: async () => ({ ok: true, value: {} }),
      call: async () => ({ ok: true, value: {} }),
      subscribe: () => () => {},
    };
    const dummyActions = {
      refresh: async () => {},
      quit: () => {},
      importSource: () => {},
      openModelSettings: () => {},
      loadSample: async () => {},
      removeSample: async () => {},
    };

    for (const lang of ['zh', 'en']) {
      resetStore('library');
      useTuiStore.setState({
        preferences: { ...useTuiStore.getState().preferences, language: lang },
      });
      const items = buildPaletteItems(useTuiStore.getState(), dummyActions, [], dummyHost);
      const modelItem = items.find((item) => item.id === 'cmd:model');
      assert.ok(modelItem, `cmd:model must exist in ${lang} palette items`);
      assert.match(modelItem.hint ?? '', /agy/i);
      assert.match(modelItem.hint ?? '', /codex/i, `cmd:model (${lang}) hint must mention codex`);
      assert.match(modelItem.hint ?? '', /OpenAI/i);
      assert.ok(
        (modelItem.keywords ?? []).includes('codex'),
        `cmd:model (${lang}) keywords must include "codex"`,
      );

      for (const query of ['codex', '/codex']) {
        const filtered = filterPaletteItems(items, parsePaletteScope(query), [], lang);
        assert.ok(
          filtered.some((item) => item.id === 'cmd:model'),
          `Query "${query}" (${lang}) must surface /model in CommandPalette`,
        );
      }
    }
  });

  test('5. Docs & TypeScript AST anti-drift guards prevent keybinding/claim regression', () => {
    // 5a) BookView.tsx AST: REBUILD_CLAIMED_KEYS must spread BASE_CLAIMED_KEYS
    const bookSf = parseTsAst('views/book/BookView.tsx');
    let spreadsBase = false;
    function visitBook(node) {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'REBUILD_CLAIMED_KEYS' &&
        node.initializer
      ) {
        const expr = ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer;
        if (ts.isArrayLiteralExpression(expr)) {
          spreadsBase = expr.elements.some(
            (el) => ts.isSpreadElement(el) && ts.isIdentifier(el.expression) && el.expression.text === 'BASE_CLAIMED_KEYS',
          );
        }
      }
      ts.forEachChild(node, visitBook);
    }
    visitBook(bookSf);
    assert.equal(spreadsBase, true, 'BookView REBUILD_CLAIMED_KEYS must spread BASE_CLAIMED_KEYS to prevent drift');

    // 5b) DocumentReader.tsx AST: delegates key handling to handleDocumentReaderKey & claimed keys to getReaderClaimedKeys
    const readerSf = parseTsAst('views/sources/DocumentReader.tsx');
    let callsHandleReaderKey = false;
    let callsGetReaderClaimedKeys = false;
    function visitReader(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        if (node.expression.text === 'handleDocumentReaderKey') callsHandleReaderKey = true;
        if (node.expression.text === 'getReaderClaimedKeys') callsGetReaderClaimedKeys = true;
      }
      ts.forEachChild(node, visitReader);
    }
    visitReader(readerSf);
    assert.equal(callsHandleReaderKey, true, 'DocumentReader.tsx must delegate key handling to handleDocumentReaderKey');
    assert.equal(callsGetReaderClaimedKeys, true, 'DocumentReader.tsx must derive claimed keys via getReaderClaimedKeys');

    // 5c) document-reader-keys.ts AST: every case clause in switch(input) must return true and claim global keys
    const keysSf = parseTsAst('views/sources/document-reader-keys.ts');
    let switchCount = 0;
    const handledReadKeys = [];
    function visitKeys(node) {
      if (ts.isSwitchStatement(node)) {
        switchCount += 1;
        for (const clause of node.caseBlock.clauses) {
          if (ts.isCaseClause(clause)) {
            if (ts.isStringLiteral(clause.expression)) handledReadKeys.push(clause.expression.text);
            const lastStmt = clause.statements[clause.statements.length - 1];
            assert.ok(
              lastStmt &&
                ts.isReturnStatement(lastStmt) &&
                lastStmt.expression?.kind === ts.SyntaxKind.TrueKeyword,
              `Case "${clause.expression.getText(keysSf)}" in handleDocumentReaderKey must end with "return true;"`,
            );
          }
        }
      }
      ts.forEachChild(node, visitKeys);
    }
    visitKeys(keysSf);
    assert.equal(switchCount, 1);
    assert.ok(handledReadKeys.length >= 14, `Expected >= 14 read-mode key cases, found ${handledReadKeys.length}`);
    for (const k of handledReadKeys) {
      const isGlobal = GLOBAL_PAGE_SHORTCUTS.has(k) || Object.prototype.hasOwnProperty.call(GLOBAL_SINGLE_KEY_ROUTES, k);
      if (isGlobal) {
        assert.ok(READER_READ_CLAIMED_KEYS.includes(k), `Handled global key "${k}" must be in READER_READ_CLAIMED_KEYS`);
      }
    }
    for (const set of [READER_READ_CLAIMED_KEYS, READER_ASK_VIEW_CLAIMED_KEYS, READER_TRANSLATE_VIEW_CLAIMED_KEYS]) {
      for (const reserved of RESERVED_GLOBAL_KEY_SET) {
        assert.equal(set.includes(reserved), false, `DocumentReader claimed keys must never include reserved "${reserved}"`);
      }
    }

    // 5d) KEYBINDINGS.md & GUIDE.md stay synced with sub-view Backspace return and ExamRunner blocked keys
    const keybindingsDoc = fs.readFileSync(path.join(pkgRoot, 'docs/KEYBINDINGS.md'), 'utf8');
    const guideDoc = fs.readFileSync(path.join(pkgRoot, 'docs/GUIDE.md'), 'utf8');

    assert.ok(
      keybindingsDoc.includes('`Esc`/`Backspace` returns to page') &&
        keybindingsDoc.includes('non-reserved page-leave keys and `/` are blocked'),
      'KEYBINDINGS.md DocumentReader section must document sub-view Backspace return and blocked keys',
    );
    assert.ok(
      keybindingsDoc.includes('non-reserved page-leave keys `1-9`, `0`, `n`, `b`, `t`, `a`, `,`, `[`, `]`, `Backspace` are blocked'),
      'KEYBINDINGS.md Mock Exam section must document blocked page-leave keys',
    );
    assert.ok(
      guideDoc.includes('`Esc`/`Backspace` 返回正文') && guideDoc.includes('屏蔽非保留全局跳页键与 `/`'),
      'GUIDE.md §4.3 must document DocumentReader sub-view Backspace return and blocked keys',
    );
    assert.ok(
      guideDoc.includes('全部非保留全局离页键（`1-9`、`0`、`n`、`b`、`t`、`a`、`,`、`[`/`]`、`Backspace`）'),
      'GUIDE.md §4.6 must document ExamRunner blocked page-leave keys',
    );
  });
});
