// Issue #2334: DeckOpsModal JSON import proposal parity — pass `into: proposal.mergeTargetId`
// to `deck.import` when valid and invalidate stale proposals on filePath / courseOverride changes.
// Run: node --test packages/studyhub-tui/tests/tui-deckops-import-proposal-parity.test.mjs
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import chalk from 'chalk';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';
import { createTempTracker, installNoNetworkGuard, sanitizedTestEnv } from './helpers/virtual-tty.mjs';

const prevChalkLevel = chalk.level;
if (chalk.level < 1) chalk.level = 1;
const unregisterTsx = register();
const restoreNetworkGuard = installNoNetworkGuard();
const temps = createTempTracker('studyhub-tui-2334-');

after(async () => {
  restoreNetworkGuard();
  chalk.level = prevChalkLevel;
  unregisterTsx?.();
  await temps.cleanup();
});

const [
  deckOpsImport,
  { DeckOpsModal },
  { createTuiHost },
  { useTuiStore, DEFAULT_PREFERENCES },
  { ShellActionsContext },
  { useKeyDispatcherBridge },
] = await Promise.all([
  import('../src/views/library/deck-ops-import.ts'),
  import('../src/views/library/DeckOpsModal.tsx'),
  import('../src/host/tui-host.ts'),
  import('../src/state/store.ts'),
  import('../src/shell/actions.ts'),
  import('../src/input/hooks.ts'),
]);

const {
  buildDeckImportArgs,
  clearProposalMergeOnCourseChange,
  formatImportProposalBanner,
  repairTexEscapes,
  resolveProposalMergeDeck,
  stripJsonWrapper,
  validateDeckJsonText,
} = deckOpsImport;

function fakeDiscovery() {
  const rows = () => [
    { id: 'agy', supported: true, status: 'not-installed', executablePath: null, version: null, reasonCode: 'not-installed', reason: '' },
    { id: 'codex', supported: true, status: 'not-installed', executablePath: null, version: null, reasonCode: 'not-installed', reason: '' },
  ];
  return { async scan() { return rows(); }, getCached: () => rows(), findReadyPath: () => '', findReadyAgyPath: () => '', findReadyCodexPath: () => '' };
}

function KeyBridgeWrapper({ children, width = 104, height = 30 }) {
  useKeyDispatcherBridge();
  return React.createElement(Box, { width, height }, children);
}

function createInkHarness(element, { cols = 104, rows = 30 } = {}) {
  const stdin = new PassThrough();
  Object.assign(stdin, { isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin });
  const stdout = new PassThrough();
  Object.assign(stdout, { isTTY: true, columns: cols, rows, getColorDepth: () => 4 });

  let latest = '';
  const listeners = new Set();
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim()) {
      latest = plain;
      for (const fn of [...listeners]) fn();
    }
  });

  const instance = render(React.createElement(KeyBridgeWrapper, { width: cols, height: rows }, element), {
    stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true,
  });

  const waitFor = (pred, timeoutMs = 12000, label = 'condition') => {
    if (pred(latest)) return Promise.resolve(latest);
    return new Promise((resolve, reject) => {
      const done = () => { clearTimeout(timer); listeners.delete(onFrame); };
      const onFrame = () => { if (pred(latest)) { done(); resolve(latest); } };
      const timer = setTimeout(() => { done(); reject(new Error(`waitFor(${label}) timed out. Last frame:\n${latest}`)); }, timeoutMs);
      listeners.add(onFrame);
    });
  };

  const waitReady = (timeoutMs = 4000) => {
    const has = () => stdin.listenerCount('readable') > 0 || stdin.listenerCount('data') > 0;
    if (has()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = () => { clearTimeout(timer); stdin.off('newListener', onNew); };
      const onNew = (ev) => { if (ev === 'readable' || ev === 'data') { done(); queueMicrotask(resolve); } };
      const timer = setTimeout(() => { done(); reject(new Error('waitReady timed out')); }, timeoutMs);
      stdin.on('newListener', onNew);
      if (has()) { done(); queueMicrotask(resolve); }
    });
  };

  return {
    write: (data) => stdin.write(data),
    sendKey: (data) => new Promise((resolve) => { stdin.write(data); setImmediate(resolve); }),
    frame: () => latest,
    waitReady,
    waitFor,
    cleanup() { listeners.clear(); instance.unmount(); stdin.destroy(); stdout.destroy(); },
  };
}

function waitUntil(pred, timeoutMs = 12000, label = 'condition') {
  if (pred()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      clearInterval(pollTimer);
      unsub();
      if (err) reject(err); else resolve();
    };
    const check = () => { try { if (pred()) finish(); } catch (err) { finish(err); } };
    const unsub = useTuiStore.subscribe(check);
    const pollTimer = setInterval(check, 15);
    const timeoutTimer = setTimeout(() => finish(new Error(`waitUntil(${label}) timed out`)), timeoutMs);
    queueMicrotask(check);
  });
}

async function setupDeckOpsScenario({ label, language = 'en', asciiMode = true, proposalForDeck }) {
  const base = await temps.make(label);
  const env = sanitizedTestEnv({ DSH_HOME: join(base, 'dsh-home') });
  let aiCalls = 0;
  let targetDeckId = null;

  const host = await createTuiHost({
    libraryRoot: join(base, 'library'),
    env,
    home: join(base, 'home'),
    documentsDir: base,
    providerDiscovery: fakeDiscovery(),
    injectedComplete: async () => { aiCalls += 1; return JSON.stringify(proposalForDeck(targetDeckId)); },
    skipAutoProbe: true,
    language,
    eventDebounceMs: 25,
  });

  const seed = await host.call('deck.import', {
    text: JSON.stringify({
      title: 'Calculus Ch1',
      course: 'Calculus',
      cards: [{ kind: 'flashcard', prompt: 'State the epsilon-delta definition of a limit.', answer: 'For every eps > 0 there exists delta > 0.', topic: 'Limits' }],
    }),
    course: 'Calculus',
  });
  assert.equal(seed.ok, true, seed.error?.message);

  const initialSnap = await host.refreshSnapshot();
  const existingDeck = (initialSnap.snapshot?.decks ?? []).find((d) => d.title === 'Calculus Ch1');
  assert.ok(existingDeck?.id, 'Seeded Calculus Ch1 deck must exist');
  targetDeckId = existingDeck.id;

  const importCalls = [];
  const realCall = host.call.bind(host);
  host.call = async (action, args) => {
    if (action === 'deck.import') importCalls.push(structuredClone(args));
    return realCall(action, args);
  };

  useTuiStore.setState({
    preferences: { ...DEFAULT_PREFERENCES, language, asciiMode },
    snapshot: initialSnap.snapshot,
    inputCaptured: false,
    footerHints: [],
    toasts: [],
    commandPaletteOpen: false,
    helpOpen: false,
    coursePickerOpen: false,
    inboxOpen: false,
  });

  let closed = false;
  const noop = async () => {};
  const shellActions = {
    refresh: async () => { const next = await host.refreshSnapshot(); useTuiStore.setState({ snapshot: next.snapshot }); },
    loadSample: noop, importSource: () => {}, openModelSettings: () => {}, setCourse: noop, createCourse: noop, quit: () => {},
  };

  const harness = createInkHarness(
    React.createElement(
      ShellActionsContext.Provider,
      { value: shellActions },
      React.createElement(DeckOpsModal, {
        host, selectedDeckId: existingDeck.id, initialTab: 'import', isActive: true, width: 100, height: 28,
        onClose: () => { closed = true; },
      }),
    ),
    { cols: 104, rows: 30 },
  );

  await harness.waitReady();
  await harness.waitFor((f) => f.includes('Deck Operations') || f.includes('题组操作中心'), 6000, 'DeckOpsModal open');

  return {
    base, host, existingDeck, harness, importCalls,
    getAiCalls: () => aiCalls,
    isClosed: () => closed,
    async dispose() { harness.cleanup(); await host.dispose(); },
  };
}

describe('deck-ops-import pure helpers', () => {
  const decks = [
    { id: 'd-calc', title: 'Calculus Ch1', course: 'Calculus', archived: false },
    { id: 'd-arch', title: 'Archived Calc', course: 'Calculus', archived: true },
    { id: 'd-sys', title: 'Wrongbook', course: 'Calculus', archived: false, systemKind: 'wrongbook' },
  ];
  const baseProposal = {
    title: 'Limits Practice',
    course: 'Calculus',
    mergeTargetId: 'd-calc',
    method: 'ai',
    sourcePath: '/tmp/limits.json',
  };

  test('buildDeckImportArgs passes into only when path, course, and ordinary active target deck all match', () => {
    assert.deepEqual(
      buildDeckImportArgs({ resolvedPath: '/tmp/limits.json', courseOverride: 'Calculus', proposal: baseProposal, decks }),
      { path: '/tmp/limits.json', course: 'Calculus', into: 'd-calc' },
    );
    assert.deepEqual(
      buildDeckImportArgs({ resolvedPath: '/tmp/limits.json', courseOverride: '   ', proposal: baseProposal, decks }),
      { path: '/tmp/limits.json', into: 'd-calc' },
    );
    assert.deepEqual(
      buildDeckImportArgs({ resolvedPath: '/tmp/other.json', courseOverride: 'Calculus', proposal: baseProposal, decks }),
      { path: '/tmp/other.json', course: 'Calculus' },
    );
    assert.deepEqual(
      buildDeckImportArgs({ resolvedPath: '/tmp/limits.json', courseOverride: 'Linear Algebra', proposal: baseProposal, decks }),
      { path: '/tmp/limits.json', course: 'Linear Algebra' },
    );
    for (const badId of ['d-arch', 'd-sys', 'd-missing']) {
      assert.deepEqual(
        buildDeckImportArgs({ resolvedPath: '/tmp/limits.json', courseOverride: 'Calculus', proposal: { ...baseProposal, mergeTargetId: badId }, decks }),
        { path: '/tmp/limits.json', course: 'Calculus' },
      );
    }
    assert.deepEqual(
      buildDeckImportArgs({ resolvedPath: '/tmp/limits.json', courseOverride: 'Calculus', proposal: baseProposal, decks: undefined }),
      { path: '/tmp/limits.json', course: 'Calculus' },
    );
  });

  test('clearProposalMergeOnCourseChange clears mergeTargetId on course divergence and keeps it when matching', () => {
    assert.equal(clearProposalMergeOnCourseChange(null, 'Calculus'), null);
    const sameRef = clearProposalMergeOnCourseChange(baseProposal, '  Calculus  ');
    assert.equal(sameRef, baseProposal);
    assert.equal(sameRef.mergeTargetId, 'd-calc');

    const cleared = clearProposalMergeOnCourseChange(baseProposal, 'Linear Algebra');
    assert.notEqual(cleared, baseProposal);
    assert.equal(cleared.mergeTargetId, null);
    assert.equal(cleared.course, 'Calculus');
    assert.equal(clearProposalMergeOnCourseChange(cleared, 'Physics'), cleared);
  });

  test('resolveProposalMergeDeck filters out archived, system, missing, and null targets', () => {
    assert.equal(resolveProposalMergeDeck(baseProposal, decks)?.id, 'd-calc');
    assert.equal(resolveProposalMergeDeck({ ...baseProposal, mergeTargetId: 'd-arch' }, decks), undefined);
    assert.equal(resolveProposalMergeDeck({ ...baseProposal, mergeTargetId: 'd-sys' }, decks), undefined);
    assert.equal(resolveProposalMergeDeck({ ...baseProposal, mergeTargetId: 'missing' }, decks), undefined);
    assert.equal(resolveProposalMergeDeck({ ...baseProposal, mergeTargetId: null }, decks), undefined);
    assert.equal(resolveProposalMergeDeck(null, decks), undefined);
  });

  test('validateDeckJsonText preserves LaTeX single-backslash repair and markdown fence stripping', () => {
    const fencedLatex = '\uFEFF```json\n{"title":"Calc","course":"Calculus","cards":[{"kind":"flashcard","prompt":"Compute \\alpha + \\sum_{i=1}^n i","answer":"alpha + n(n+1)/2"}]}\n```';
    assert.ok(stripJsonWrapper(fencedLatex).startsWith('{'));
    assert.notEqual(repairTexEscapes('{"prompt":"\\alpha + \\sum"}'), '{"prompt":"\\alpha + \\sum"}');

    const ok = validateDeckJsonText(fencedLatex, 'en');
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.preview, { title: 'Calc', course: 'Calculus', cardCount: 1 });

    const arr = validateDeckJsonText('[{"kind":"flashcard","prompt":"Q","answer":"A"}]', 'zh');
    assert.equal(arr.ok, true);
    assert.deepEqual(arr.preview, { title: '', course: '', cardCount: 1 });

    assert.equal(validateDeckJsonText('   ', 'en').ok, false);
    assert.equal(validateDeckJsonText('{"title":"Empty","cards":[]}', 'zh').ok, false);
  });

  test('formatImportProposalBanner renders bilingual ZH/EN and stays strictly ASCII in asciiMode', () => {
    const enAscii = formatImportProposalBanner({ proposal: baseProposal, decks, lang: 'en', asciiMode: true, ell: '...' });
    assert.equal(enAscii, '* Suggested: Course Calculus - Title Limits Practice - Merge:Calculus Ch1');
    assert.match(enAscii, /^[\x20-\x7e]*$/, 'asciiMode banner must be strictly ASCII');

    const zhUnicode = formatImportProposalBanner({ proposal: baseProposal, decks, lang: 'zh', asciiMode: false, ell: '…' });
    assert.equal(zhUnicode, '✦ 建议归属: 课程 Calculus · 标题 Limits Practice · 可合并:Calculus Ch1');

    const archivedBanner = formatImportProposalBanner({
      proposal: { ...baseProposal, mergeTargetId: 'd-arch' }, decks, lang: 'en', asciiMode: true, ell: '...',
    });
    assert.equal(archivedBanner, '* Suggested: Course Calculus - Title Limits Practice');
  });
});

describe('DeckOpsModal real-backend + Ink import proposal parity (#2334)', () => {
  test('Case 1: confirmed proposal with mergeTargetId passes `into` and merges into existing deck with no duplicate created', async () => {
    const ctx = await setupDeckOpsScenario({
      label: 'case1-merge',
      proposalForDeck: (id) => ({ title: 'Limits Practice', course: 'Calculus', mergeTargetId: id }),
    });
    try {
      const fileA = join(ctx.base, 'limits-practice.json');
      await writeFile(fileA, JSON.stringify({
        title: 'Limits Practice',
        course: 'Calculus',
        cards: [
          { kind: 'flashcard', prompt: 'What is lim_{x->0} sin(x)/x?', answer: '1', topic: 'Limits' },
          { kind: 'flashcard', prompt: 'What is lim_{x->inf} (1 + 1/x)^x?', answer: 'e', topic: 'Limits' },
        ],
      }), 'utf8');

      await ctx.harness.sendKey(fileA);
      await ctx.harness.waitFor((f) => f.includes('Limits Practice') && f.includes('2 cards'), 6000, 'File A preview');

      await ctx.harness.sendKey('\x07');
      await ctx.harness.waitFor((f) => f.includes('draft.import.propose'), 6000, 'propose confirm dialog');
      await ctx.harness.sendKey('y');
      await ctx.harness.waitFor(
        (f) => f.includes('Suggested: Course Calculus') && f.includes('Merge:Calculus Ch1'),
        6000,
        'proposal banner with Merge:Calculus Ch1',
      );
      assert.equal(ctx.getAiCalls(), 1);

      await ctx.harness.sendKey('\r');
      await waitUntil(() => ctx.isClosed(), 12000, 'modal closed after merged import');

      assert.equal(ctx.importCalls.length, 1);
      assert.deepEqual(ctx.importCalls[0], { path: fileA, course: 'Calculus', into: ctx.existingDeck.id });

      const afterSnap = await ctx.host.refreshSnapshot();
      const activeDecks = (afterSnap.snapshot?.decks ?? []).filter((d) => !d.archived && !d.systemKind);
      assert.equal(activeDecks.length, 1, `Expected no duplicate deck; got: ${activeDecks.map((d) => d.title).join(', ')}`);
      assert.equal(activeDecks[0].id, ctx.existingDeck.id);
      assert.equal(activeDecks[0].title, 'Calculus Ch1');

      const mergedDeck = await ctx.host.call('deck.get', { id: ctx.existingDeck.id });
      assert.equal(mergedDeck.ok, true);
      assert.equal(mergedDeck.value.cards.length, 3, 'Existing deck should contain 1 original + 2 imported cards');
    } finally {
      await ctx.dispose();
    }
  });

  test('Case 2: editing filePath after proposal clears the banner and imports File B without `into`', async () => {
    const ctx = await setupDeckOpsScenario({
      label: 'case2-path-change',
      proposalForDeck: (id) => ({ title: 'Limits Practice', course: 'Calculus', mergeTargetId: id }),
    });
    try {
      const fileA = join(ctx.base, 'limits-a.json');
      const fileB = join(ctx.base, 'series-b.json');
      await writeFile(fileA, JSON.stringify({
        title: 'Limits Practice',
        course: 'Calculus',
        cards: [{ kind: 'flashcard', prompt: 'What is lim_{x->0} (1 - cos x)/x^2?', answer: '1/2', topic: 'Limits' }],
      }), 'utf8');
      await writeFile(fileB, JSON.stringify({
        title: 'Series Practice',
        course: 'Calculus',
        cards: [{ kind: 'flashcard', prompt: 'When does a p-series converge?', answer: 'When p > 1.', topic: 'Series' }],
      }), 'utf8');

      await ctx.harness.sendKey(fileA);
      await ctx.harness.waitFor((f) => f.includes('Limits Practice'), 6000, 'File A preview');

      await ctx.harness.sendKey('\x07');
      await ctx.harness.waitFor((f) => f.includes('draft.import.propose'), 6000, 'propose confirm dialog');
      await ctx.harness.sendKey('y');
      await ctx.harness.waitFor((f) => f.includes('Merge:Calculus Ch1'), 6000, 'proposal banner for File A');

      // Send Ctrl+E then Ctrl+U as distinct key events to clear filePath
      await ctx.harness.sendKey('\x05');
      await ctx.harness.sendKey('\x15');
      await ctx.harness.waitFor((f) => !f.includes('Suggested:') && !f.includes('Merge:'), 6000, 'proposal cleared on path change');

      await ctx.harness.sendKey(fileB);
      await ctx.harness.waitFor((f) => f.includes('Series Practice') && !f.includes('Merge:'), 6000, 'File B preview without proposal');

      await ctx.harness.sendKey('\r');
      await waitUntil(() => ctx.isClosed(), 12000, 'modal closed after File B import');

      assert.equal(ctx.importCalls.length, 1);
      assert.equal(ctx.importCalls[0].path, fileB);
      assert.equal(Object.hasOwn(ctx.importCalls[0], 'into'), false, 'File B import must NOT receive stale `into`');

      const afterSnap = await ctx.host.refreshSnapshot();
      const activeDecks = (afterSnap.snapshot?.decks ?? []).filter((d) => !d.archived && !d.systemKind);
      assert.equal(activeDecks.length, 2, 'File B must create a separate deck instead of merging into Calculus Ch1');
      assert.ok(activeDecks.some((d) => d.title === 'Series Practice'));
      const calcDeck = await ctx.host.call('deck.get', { id: ctx.existingDeck.id });
      assert.equal(calcDeck.value.cards.length, 1, 'Calculus Ch1 must remain untouched at 1 card');
    } finally {
      await ctx.dispose();
    }
  });

  test('Case 3: changing courseOverride after proposal drops Merge target from banner and imports without `into`', async () => {
    const ctx = await setupDeckOpsScenario({
      label: 'case3-course-change',
      proposalForDeck: (id) => ({ title: 'Limits Practice', course: 'Calculus', mergeTargetId: id }),
    });
    try {
      const fileA = join(ctx.base, 'limits-refile.json');
      await writeFile(fileA, JSON.stringify({
        title: 'Limits Practice',
        cards: [{ kind: 'flashcard', prompt: 'What is L-Hopital rule?', answer: 'Differentiate numerator and denominator.', topic: 'Limits' }],
      }), 'utf8');

      await ctx.harness.sendKey(fileA);
      await ctx.harness.waitFor((f) => f.includes('Limits Practice'), 6000, 'File A preview');

      await ctx.harness.sendKey('\x07');
      await ctx.harness.waitFor((f) => f.includes('draft.import.propose'), 6000, 'propose confirm dialog');
      await ctx.harness.sendKey('y');
      await ctx.harness.waitFor((f) => f.includes('Merge:Calculus Ch1'), 6000, 'proposal banner with Merge:Calculus Ch1');

      // Down arrow focuses courseOverride (footer drops `Tab Complete` when leaving path field)
      await ctx.harness.sendKey('\x1b[B');
      await ctx.harness.waitFor((f) => !f.includes('Tab Complete'), 6000, 'focus moved to courseOverride');

      await ctx.harness.sendKey('\x05');
      await ctx.harness.sendKey('\x15');
      await ctx.harness.waitFor(
        (f) => f.includes('Suggested: Course Calculus') && !f.includes('Merge:'),
        6000,
        'Merge target cleared from banner on course override edit',
      );
      await ctx.harness.sendKey('Linear Algebra');
      await ctx.harness.waitFor((f) => f.includes('Linear Algebra') && !f.includes('Merge:'), 6000, 'Linear Algebra typed');

      await ctx.harness.sendKey('\r');
      await waitUntil(() => ctx.isClosed(), 12000, 'modal closed after overridden-course import');

      assert.equal(ctx.importCalls.length, 1);
      assert.deepEqual(ctx.importCalls[0], { path: fileA, course: 'Linear Algebra' });
      assert.equal(Object.hasOwn(ctx.importCalls[0], 'into'), false, 'Changed course must NOT pass stale `into`');

      const afterSnap = await ctx.host.refreshSnapshot();
      const activeDecks = (afterSnap.snapshot?.decks ?? []).filter((d) => !d.archived && !d.systemKind);
      assert.equal(activeDecks.length, 2, 'Overridden course must create a separate deck in Linear Algebra');
      const newDeck = activeDecks.find((d) => d.title === 'Limits Practice');
      assert.ok(newDeck && newDeck.course === 'Linear Algebra');
      const calcDeck = await ctx.host.call('deck.get', { id: ctx.existingDeck.id });
      assert.equal(calcDeck.value.cards.length, 1, 'Calculus Ch1 must remain untouched at 1 card');
    } finally {
      await ctx.dispose();
    }
  });
});
