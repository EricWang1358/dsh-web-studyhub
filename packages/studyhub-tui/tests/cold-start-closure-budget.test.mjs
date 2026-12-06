// Cold-start static closure & identifier-safe minification budgets (#2382):
// `node --test packages/studyhub-tui/tests/cold-start-closure-budget.test.mjs`
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { render, Text } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';
import ts from 'typescript';
import { createBuildOptions, ensureBuilt } from '../scripts/build.mjs';
import { createTempTracker, waitForJsonFile } from './helpers/virtual-tty.mjs';

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(pkgRoot, 'dist');

const BUDGETS = {
  appMjsBytes: 52 * 1024,
  appClosureBytes: 220 * 1024,
  distTotalBytes: Math.round(3.35 * 1024 * 1024),
};

const FORBIDDEN_STATIC_MODULES = [
  'src/host/tui-prefs.ts',
  'src/host/tui-usage.ts',
  'src/host/atomic-write.ts',
  'src/shell/assistant-chips.ts',
  'src/shell/CommandPaletteFrame.tsx',
  'src/components/TextInput.tsx',
  'src/render/charts.ts',
];

const FORBIDDEN_CHUNK_SYMBOLS = [
  /\bfunction\s+loadTuiPreferences\b/,
  /\bfunction\s+saveTuiPreferences\b/,
  /\bfunction\s+loadTuiUsage\b/,
  /\bfunction\s+atomicWriteFile\b/,
  /\bRECOMMENDED_ASSISTANT_CHIPS\b/,
  /\bfunction\s+CommandPaletteFrame\b/,
  /\bfunction\s+TextInput\b/,
  /\bfunction\s+renderProgressBar\b/,
];

function extractStaticRelativeImports(filePath, code) {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const specs = [];
  for (const stmt of sf.statements) {
    if (
      (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.moduleSpecifier.text.startsWith('.')
    ) {
      specs.push(stmt.moduleSpecifier.text);
    }
  }
  return specs;
}

function walkDistStaticClosure(entryPath) {
  const visited = new Set();
  const queue = [entryPath];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (visited.has(cur) || !fs.existsSync(cur)) continue;
    visited.add(cur);
    const code = fs.readFileSync(cur, 'utf8');
    for (const spec of extractStaticRelativeImports(cur, code)) {
      const target = path.resolve(path.dirname(cur), spec);
      if (fs.existsSync(target)) queue.push(target);
    }
  }
  return [...visited];
}

function createPipeTty(cols = 100, rows = 30) {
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
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(String(chunk));
    if (plain.trim().length > 0) frames.push(plain);
  });

  const waitForFrame = async (predicate, label, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const frame = frames.at(-1) ?? '';
      if (predicate(frame)) return frame;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail(`Timed out waiting for ${label}.\nLast frame:\n${frames.at(-1) ?? ''}`);
  };

  return { stdin, stdout, frames, waitForFrame, dispose: () => { stdin.destroy(); stdout.destroy(); } };
}

const temps = createTempTracker('studyhub-tui-cold-start-');
const unregisterTsx = register();

after(async () => {
  unregisterTsx?.();
  await temps.cleanup();
});

describe('StudyHub TUI Cold-Start Closure & Identifier-Safe Minification Budgets (#2382)', () => {
  test('1. dist/App.mjs static closure excludes decoupled non-first-frame chains and satisfies tight byte budgets', async () => {
    await ensureBuilt({ silent: true });

    const buildOpts = createBuildOptions();
    assert.equal(buildOpts.minifyWhitespace, true, 'build must enable minifyWhitespace');
    assert.equal(buildOpts.minifySyntax, true, 'build must enable minifySyntax');
    assert.equal(buildOpts.minifyIdentifiers, false, 'build must preserve identifiers for readable stacks & exports');

    const appPath = path.join(distDir, 'App.mjs');
    assert.ok(fs.existsSync(appPath), 'missing dist/App.mjs');

    const appBytes = fs.statSync(appPath).size;
    assert.ok(
      appBytes <= BUDGETS.appMjsBytes,
      `dist/App.mjs is ${appBytes} B (${(appBytes / 1024).toFixed(1)} KiB), exceeding budget ${BUDGETS.appMjsBytes} B`,
    );

    const closureFiles = walkDistStaticClosure(appPath);
    const closureBytes = closureFiles.reduce((sum, f) => sum + fs.statSync(f).size, 0);
    assert.ok(
      closureBytes <= BUDGETS.appClosureBytes,
      `dist/App.mjs static closure is ${closureBytes} B (${(closureBytes / 1024).toFixed(1)} KiB across ${closureFiles.length} chunks), exceeding budget ${BUDGETS.appClosureBytes} B`,
    );

    const allDistMjs = fs.readdirSync(distDir).filter((f) => f.endsWith('.mjs'));
    const distTotalBytes = allDistMjs.reduce((sum, f) => sum + fs.statSync(path.join(distDir, f)).size, 0);
    assert.ok(
      distTotalBytes <= BUDGETS.distTotalBytes,
      `dist/*.mjs total is ${distTotalBytes} B (${(distTotalBytes / (1024 * 1024)).toFixed(2)} MiB), exceeding budget ${BUDGETS.distTotalBytes} B`,
    );

    const appCode = await readFile(appPath, 'utf8');
    assert.match(
      appCode,
      /import\s*\{[^}]*\bdisplayWidth\b[^}]*\}\s*from\s*["']\.\/[^"']+\.mjs["']/,
      'dist/App.mjs must preserve exported identifier name displayWidth under identifier-safe minification',
    );

    for (const chunkFile of closureFiles) {
      const code = fs.readFileSync(chunkFile, 'utf8');
      for (const symbolRe of FORBIDDEN_CHUNK_SYMBOLS) {
        assert.equal(
          symbolRe.test(code),
          false,
          `${path.basename(chunkFile)} in dist/App.mjs static closure must not contain ${symbolRe}`,
        );
      }
    }

    // Exact esbuild metafile BFS over static import-statement edges from App.mjs
    const metaResult = await build({ ...buildOpts, write: false, metafile: true });
    const outputs = metaResult.metafile.outputs;
    const appOutputKey = Object.keys(outputs).find((k) => k.endsWith('/App.mjs') || k === 'dist/App.mjs');
    assert.ok(appOutputKey, 'metafile must include App.mjs output');

    const visitedOut = new Set();
    const queue = [appOutputKey];
    const staticInputs = new Set();
    const dynamicTargets = new Set();
    while (queue.length > 0) {
      const key = queue.shift();
      if (visitedOut.has(key) || !outputs[key]) continue;
      visitedOut.add(key);
      for (const inp of Object.keys(outputs[key].inputs)) staticInputs.add(inp.replace(/\\/g, '/'));
      for (const imp of outputs[key].imports) {
        if (imp.external) continue;
        if (imp.kind === 'import-statement') queue.push(imp.path);
        else if (imp.kind === 'dynamic-import') dynamicTargets.add(imp.path);
      }
    }

    for (const forbidden of FORBIDDEN_STATIC_MODULES) {
      const leaked = [...staticInputs].filter((inp) => inp.endsWith(forbidden));
      assert.deepEqual(leaked, [], `dist/App.mjs static closure must not reach ${forbidden}`);
    }

    const dynamicList = [...dynamicTargets];
    for (const expectedLazy of ['tui-prefs-', 'tui-usage-', 'CommandPaletteOverlay-', 'CommandPalette-']) {
      assert.ok(
        dynamicList.some((p) => path.basename(p).startsWith(expectedLazy)),
        `dist/App.mjs closure must dynamically import ${expectedLazy}*.mjs`,
      );
    }
  });

  test('2. Badge.tsx re-exports all shell-chrome primitives with exact identity while keeping ProgressBar isolated', async () => {
    const [badgeMod, chromeMod] = await Promise.all([
      import('../src/components/Badge.tsx'),
      import('../src/components/shell-chrome.tsx'),
    ]);

    const sharedExports = [
      'Badge', 'StatusPill', 'Spinner', 'EmptyState', 'KeyHintBar', 'ToastStack', 'Divider',
      'normalizeAsciiChrome', 'computeKeyHintBarLayout', 'wrapToastLines',
      'toastAutoDismissMs', 'estimateToastStackHeight', 'SPINNER_FRAMES', 'ASCII_SPINNER_FRAMES',
    ];
    for (const name of sharedExports) {
      assert.ok(chromeMod[name] !== undefined, `shell-chrome.tsx must export ${name}`);
      assert.strictEqual(badgeMod[name], chromeMod[name], `Badge.tsx ${name} must match shell-chrome.tsx by identity`);
    }
    assert.ok(badgeMod.ProgressBar !== undefined, 'Badge.tsx must still export ProgressBar');
    assert.equal('ProgressBar' in chromeMod, false, 'shell-chrome.tsx must not export ProgressBar');
  });

  test('3. AppShell mounts CommandPaletteOverlay -> CommandPaletteFrame -> CommandPalette inside its own Suspense and closes on Esc', async () => {
    const [{ AppShell }, { useTuiStore, DEFAULT_PREFERENCES }] = await Promise.all([
      import('../src/shell/AppShell.tsx'),
      import('../src/state/store.ts'),
    ]);
    const prevState = useTuiStore.getState();
    const tty = createPipeTty(100, 30);
    let inst = null;
    let outerSuspenseHits = 0;

    function OuterFallback() {
      outerSuspenseHits += 1;
      return React.createElement(Text, null, 'OUTER_FALLBACK_HIT');
    }

    try {
      useTuiStore.setState({
        page: 'library', loading: false, showLaunchpad: false, commandPaletteOpen: false,
        helpOpen: false, coursePickerOpen: false, inboxOpen: false, notificationHistoryOpen: false,
        voicePackOpen: false, quitConfirmOpen: false, assistantOpen: false, assistantFocused: false, toasts: [],
        snapshot: { decks: [], sources: [], jobs: [], archivedJobs: [], focus: { courses: [] }, inbox: { items: [] } },
        preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: true },
      });

      const stubHost = {
        call: async () => ({ ok: true, value: {} }),
        subscribe: () => () => {},
        dispose: async () => {},
        getLibraryRoot: () => '',
      };

      inst = render(
        React.createElement(
          React.Suspense,
          { fallback: React.createElement(OuterFallback) },
          React.createElement(AppShell, {
            host: stubHost,
            autoLaunchpad: false,
            renderPage: () => React.createElement(Text, null, 'BASE_PAGE_READY'),
          }),
        ),
        { stdout: tty.stdout, stdin: tty.stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
      );

      await tty.waitForFrame((f) => f.includes('BASE_PAGE_READY'), 'base AppShell frame');

      useTuiStore.setState({ commandPaletteOpen: true });
      const paletteFrame = await tty.waitForFrame(
        (f) => f.includes('命令面板') && f.includes('搜索页面'),
        'CommandPaletteOverlay mount',
      );
      assert.equal(outerSuspenseHits, 0, 'CommandPaletteOverlay must not bubble suspension to outer Suspense');
      assert.equal(tty.frames.some((f) => f.includes('OUTER_FALLBACK_HIT')), false);
      assert.ok(paletteFrame.includes('Esc'), 'CommandPaletteFrame footer must display Esc close hint');

      tty.stdin.write('\u001b');
      await tty.waitForFrame(() => !useTuiStore.getState().commandPaletteOpen, 'Escape closes command palette');
      assert.equal(useTuiStore.getState().commandPaletteOpen, false);
    } finally {
      inst?.unmount();
      tty.dispose();
      useTuiStore.setState(prevState);
    }
  });

  test('4. StudyHubTuiApp dynamically loads tui-prefs & tui-usage on boot and saves preferences via lazy loader', async () => {
    const [{ StudyHubTuiApp }, { useTuiStore, DEFAULT_PREFERENCES }] = await Promise.all([
      import('../src/App.tsx'),
      import('../src/state/store.ts'),
    ]);
    const prevState = useTuiStore.getState();

    const dir = await temps.make('app-prefs');
    const studyDir = path.join(dir, 'study');
    await mkdir(studyDir, { recursive: true });
    const prefsPath = path.join(studyDir, 'tui.json');
    const usagePath = path.join(studyDir, 'tui-usage.json');

    await writeFile(prefsPath, JSON.stringify({ theme: 'nord', language: 'en', asciiMode: true }), 'utf8');
    await writeFile(
      usagePath,
      JSON.stringify({
        version: 1,
        assistantChipStats: { library: { 'chip:stats': { count: 3, lastUsedAt: 1_700_000_000_000 } } },
        lastPracticeContext: { runId: 'run-42', cardId: 'card-7', cardIndex: 2, savedAt: 1_700_000_000_000 },
      }),
      'utf8',
    );

    const languages = [];
    const unhandled = [];
    const onUnhandled = (err) => unhandled.push(err);
    process.on('unhandledRejection', onUnhandled);
    const tty = createPipeTty(100, 30);
    let inst = null;

    try {
      useTuiStore.setState({
        page: 'library', loading: true, snapshot: null, showLaunchpad: false, commandPaletteOpen: false, toasts: [],
        preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: false },
      });

      const fakeHost = {
        dshHome: dir,
        autoProbe: Promise.resolve({ outcome: 'skipped' }),
        setLanguage: (l) => languages.push(l),
        getConfig: () => null,
        refreshSnapshot: async () => ({
          snapshot: { decks: [{ id: 'd1', name: 'Deck 1', course: 'CS', cards: [] }], sources: [], jobs: [], archivedJobs: [], focus: { courses: [] }, inbox: { items: [] } },
          binding: null, config: null, error: null,
        }),
        subscribeEvents: () => () => {},
        call: async () => ({ ok: true, value: {} }),
        rescanProviders: async () => [],
      };

      inst = render(
        React.createElement(StudyHubTuiApp, { host: fakeHost, initialPage: 'library', autoLaunchpad: false }),
        { stdout: tty.stdout, stdin: tty.stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
      );

      await tty.waitForFrame(
        () => {
          const prefs = useTuiStore.getState().preferences;
          return (
            prefs.theme === 'nord' &&
            prefs.language === 'en' &&
            prefs.assistantCommandStats?.library?.['chip:stats']?.count === 3 &&
            prefs.lastPracticeContext?.runId === 'run-42'
          );
        },
        'dynamic tui-prefs & tui-usage hydration',
      );
      assert.ok(languages.includes('en'), 'host.setLanguage must receive hydrated language');

      useTuiStore.setState({ commandPaletteOpen: true });
      await tty.waitForFrame((f) => f.includes('Command Palette'), 'palette open in English');
      tty.stdin.write('Toggle LaTeX');
      await tty.waitForFrame((f) => f.includes('Toggle LaTeX'), 'filter toggle-math command');
      tty.stdin.write('\r');

      const saved = await waitForJsonFile(
        prefsPath,
        (json) => json.mathUnicode === false && json.theme === 'nord',
        { timeoutMs: 8000, label: 'lazy saved tui.json' },
      );
      assert.equal(saved.mathUnicode, false);
      assert.equal(saved.theme, 'nord');
      assert.deepEqual(unhandled, [], 'lazy prefs/usage loading and saving must not emit unhandled rejections');
    } finally {
      process.off('unhandledRejection', onUnhandled);
      inst?.unmount();
      tty.dispose();
      useTuiStore.setState(prevState);
    }
  });
});
