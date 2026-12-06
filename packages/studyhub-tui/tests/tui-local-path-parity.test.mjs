// Regression tests for Issue #2325:
// Unify TUI local input path cleaning + `~` expansion + `cwd` resolution in host/local-path.ts
// so AddFocusModal and importLocalSource expand `~`/`~/...`/`~\...` and resolve relative input paths
// against `process.cwd()` (never `libraryRoot`), while keeping AddFocusModal's fallback staging
// destination under `<libraryRoot>/studyhub-work/focus-intake/...`.
// Run: node --test packages/studyhub-tui/tests/tui-local-path-parity.test.mjs
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import chalk from 'chalk';
import { Box, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const prevChalkLevel = chalk.level;
if (chalk.level < 1) chalk.level = 1;
const unregisterTsx = register();
after(() => {
  chalk.level = prevChalkLevel;
  unregisterTsx?.();
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, '../src');

// Minimal valid 1x1 transparent PNG (67 bytes; starts with 89 50 4E 47 0D 0A 1A 0A).
const MINIMAL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const MINIMAL_PNG_BYTES = Buffer.from(MINIMAL_PNG_BASE64, 'base64');

const [
  localPathMod,
  dshHomeMod,
  sampleActionsMod,
  hostIndexMod,
  pathCompleteMod,
  { AddFocusModal },
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
] = await Promise.all([
  import('../src/host/local-path.ts'),
  import('../src/host/dsh-home.ts'),
  import('../src/host/sample-actions.ts'),
  import('../src/host/index.ts'),
  import('../src/views/sources/path-complete.ts'),
  import('../src/views/examprep/AddFocusModal.tsx'),
  import('../src/state/store.ts'),
  import('../src/input/hooks.ts'),
]);

const { cleanPathInput, expandHomePath, resolveLocalInputPath } = localPathMod;
const { importLocalSource, HostActionError } = sampleActionsMod;

function resetTuiStore({ language = 'en', snapshot = { courses: [], sources: [], decks: [] } } = {}) {
  useTuiStore.setState({
    page: 'examprep',
    navContext: {},
    history: [],
    snapshot,
    binding: null,
    desktopConfig: null,
    loading: false,
    refreshing: false,
    lastError: null,
    toasts: [],
    footerHints: [],
    commandPaletteOpen: false,
    helpOpen: false,
    coursePickerOpen: false,
    inboxOpen: false,
    voicePackOpen: false,
    showLaunchpad: false,
    inputCaptured: false,
    activeRunId: null,
    preferences: {
      ...DEFAULT_PREFERENCES,
      recentCommands: [...DEFAULT_PREFERENCES.recentCommands],
      language,
      asciiMode: false,
    },
  });
}

function KeyBridgeWrapper({ children, width = 112, height = 34 }) {
  useKeyDispatcherBridge();
  return React.createElement(Box, { width, height }, children);
}

function createInkHarness(element, { cols = 112, rows = 34 } = {}) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;

  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.getColorDepth = () => 4;

  let latest = '';
  const frameListeners = new Set();

  stdout.on('data', (chunk) => {
    const raw = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    const plain = stripAnsi(raw);
    if (plain.trim()) {
      latest = plain;
      for (const fn of [...frameListeners]) fn();
    }
  });

  const instance = render(
    React.createElement(KeyBridgeWrapper, { width: cols, height: rows }, element),
    { stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true },
  );

  const waitFor = (pred, timeoutMs = 4000, label = 'condition') => {
    if (pred(latest)) return Promise.resolve(latest);
    return new Promise((resolve, reject) => {
      let timer;
      const cleanupListener = () => {
        clearTimeout(timer);
        frameListeners.delete(onFrame);
      };
      const onFrame = () => {
        if (pred(latest)) {
          cleanupListener();
          resolve(latest);
        }
      };
      timer = setTimeout(() => {
        cleanupListener();
        reject(new Error(`waitFor(${label}) timed out. Last frame:\n${latest}`));
      }, timeoutMs);
      frameListeners.add(onFrame);
    });
  };

  const waitReady = (timeoutMs = 4000, label = 'stdin listener ready') => {
    const hasListener = () => stdin.listenerCount('readable') > 0 || stdin.listenerCount('data') > 0;
    if (hasListener()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let timer;
      const cleanupListener = () => {
        clearTimeout(timer);
        stdin.off('newListener', onNewListener);
      };
      const onNewListener = (event) => {
        if (event === 'readable' || event === 'data') {
          cleanupListener();
          queueMicrotask(resolve);
        }
      };
      timer = setTimeout(() => {
        cleanupListener();
        reject(new Error(`waitReady(${label}) timed out waiting for Ink stdin listener`));
      }, timeoutMs);
      stdin.on('newListener', onNewListener);
      if (hasListener()) {
        cleanupListener();
        queueMicrotask(resolve);
      }
    });
  };

  return {
    write: (data) => stdin.write(data),
    frame: () => latest,
    waitReady,
    waitFor,
    cleanup() {
      frameListeners.clear();
      instance.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

async function collectSrcFiles(dir, out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectSrcFiles(full, out);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('Single-owner local-path module invariants (#2325)', () => {
  test('path-complete, sample-actions, and host/index all re-export the exact functions from host/local-path', () => {
    assert.equal(pathCompleteMod.expandHomePath, expandHomePath);
    assert.equal(sampleActionsMod.expandHomePath, expandHomePath);
    assert.equal(sampleActionsMod.cleanPathInput, cleanPathInput);
    assert.equal(sampleActionsMod.resolveLocalInputPath, resolveLocalInputPath);
    assert.equal(hostIndexMod.expandHomePath, expandHomePath);
    assert.equal(hostIndexMod.cleanPathInput, cleanPathInput);
    assert.equal(hostIndexMod.resolveLocalInputPath, resolveLocalInputPath);
  });

  test('zero duplicate expandHomePath/cleanPathInput definitions and zero host -> views reverse imports across src/', async () => {
    const files = await collectSrcFiles(SRC_ROOT);
    const localPathRel = 'host/local-path.ts';
    const dupExpand = [];
    const dupClean = [];
    const hostViewsImports = [];
    for (const file of files) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, '/');
      const text = await readFile(file, 'utf8');
      if (rel.startsWith('host/') && /from\s+['"][^'"]*views\//.test(text)) {
        hostViewsImports.push(rel);
      }
      if (rel === localPathRel) continue;
      if (/\bfunction\s+expandHomePath\b/.test(text)) dupExpand.push(rel);
      if (/\bfunction\s+cleanPathInput\b/.test(text)) dupClean.push(rel);
    }
    assert.deepEqual(dupExpand, [], 'expandHomePath must have a single definition in host/local-path.ts');
    assert.deepEqual(dupClean, [], 'cleanPathInput must have a single definition in host/local-path.ts');
    assert.deepEqual(hostViewsImports, [], 'host/ modules must never import from views/');
  });

  test('host/dsh-home re-exports host/local-path expandHomePath with blank-home fallback and resolveDshHome tilde parity (#2398)', () => {
    assert.equal(dshHomeMod.expandHomePath, expandHomePath);

    const fakeHome = path.resolve(os.tmpdir(), 'studyhub-2398-home');
    assert.equal(expandHomePath(null, fakeHome), '');
    assert.equal(expandHomePath(undefined, fakeHome), '');
    assert.equal(expandHomePath('   ', fakeHome), '');
    assert.equal(expandHomePath('~otheruser/sub', fakeHome), '~otheruser/sub');
    assert.equal(expandHomePath('~', '   '), os.homedir());
    assert.equal(expandHomePath('~/fallback-home', ''), path.join(os.homedir(), 'fallback-home'));
    assert.equal(expandHomePath('~/fallback-home', '   '), path.join(os.homedir(), 'fallback-home'));

    assert.equal(
      dshHomeMod.resolveDshHome({ env: { DSH_HOME: '~/custom-dsh' }, home: fakeHome }),
      path.resolve(fakeHome, 'custom-dsh'),
    );
    assert.equal(
      dshHomeMod.resolveDshHome({ env: { DSH_HOME: '~/' }, home: fakeHome }),
      path.resolve(fakeHome),
    );
    assert.equal(
      dshHomeMod.resolveDshHome({ env: { DSH_HOME: '~\\' }, home: fakeHome }),
      path.resolve(fakeHome),
    );
    assert.equal(
      dshHomeMod.resolveDshHome({ env: { DSH_HOME: '~///nested/dsh' }, home: fakeHome }),
      path.resolve(fakeHome, 'nested', 'dsh'),
    );
    assert.equal(
      dshHomeMod.resolveDshHome({ env: { DSH_HOME: '~otheruser/dsh' }, home: fakeHome }),
      path.resolve(fakeHome, '~otheruser', 'dsh'),
    );
    assert.equal(
      dshHomeMod.resolveDshHome({ env: { DSH_HOME: '~/custom-dsh' }, home: '   ' }),
      path.resolve(os.homedir(), 'custom-dsh'),
    );
  });
});

describe('resolveLocalInputPath across POSIX and Windows inputs (#2325)', () => {
  test('POSIX paths: ~, ~/a/b, quoted, escaped spaces, relative, absolute, empty', () => {
    const opts = { cwd: '/work/project', home: '/home/alice', platform: 'linux' };
    assert.equal(resolveLocalInputPath('', opts), '');
    assert.equal(resolveLocalInputPath('   ', opts), '');
    assert.equal(resolveLocalInputPath('""', opts), '');
    assert.equal(resolveLocalInputPath("& ''", opts), '');

    assert.equal(resolveLocalInputPath('~', opts), '/home/alice');
    assert.equal(resolveLocalInputPath('~/', opts), '/home/alice/');
    assert.equal(resolveLocalInputPath('~/a/b', opts), '/home/alice/a/b');
    assert.equal(resolveLocalInputPath('~/a/b/', opts), '/home/alice/a/b/');
    assert.equal(resolveLocalInputPath("'~/a b.txt'", opts), '/home/alice/a b.txt');
    assert.equal(resolveLocalInputPath('~/a\\ b.txt', opts), '/home/alice/a b.txt');
    assert.equal(resolveLocalInputPath('~\\a\\b.txt', opts), '/home/alice/a/b.txt');
    assert.equal(resolveLocalInputPath('./rel.txt', opts), '/work/project/rel.txt');
    assert.equal(resolveLocalInputPath('nested/rel.txt', opts), '/work/project/nested/rel.txt');
    assert.equal(resolveLocalInputPath('/abs.txt', opts), '/abs.txt');
  });

  test('Windows paths: ~\\a\\b, PowerShell drag-and-drop, UNC, drive roots, relative', () => {
    const winOpts = { cwd: 'C:\\Users\\Alice\\Work', home: 'C:\\Users\\Alice', platform: 'win32' };
    assert.equal(resolveLocalInputPath('~', winOpts), 'C:\\Users\\Alice');
    assert.equal(resolveLocalInputPath('~\\', winOpts), 'C:\\Users\\Alice\\');
    assert.equal(resolveLocalInputPath('~\\a\\b', winOpts), 'C:\\Users\\Alice\\a\\b');
    assert.equal(resolveLocalInputPath('~\\a\\b\\', winOpts), 'C:\\Users\\Alice\\a\\b\\');
    assert.equal(resolveLocalInputPath("'~\\My Notes\\a.pdf'", winOpts), 'C:\\Users\\Alice\\My Notes\\a.pdf');
    assert.equal(resolveLocalInputPath("& 'C:\\My Files\\a.pdf'", winOpts), 'C:\\My Files\\a.pdf');
    assert.equal(resolveLocalInputPath('\\\\server\\share\\a.pdf', winOpts), '\\\\server\\share\\a.pdf');
    assert.equal(resolveLocalInputPath('//server/share/a.pdf', winOpts), '//server/share/a.pdf');
    assert.equal(resolveLocalInputPath('C:\\Docs\\syllabus.txt', winOpts), 'C:\\Docs\\syllabus.txt');
    assert.equal(resolveLocalInputPath('.\\rel.txt', winOpts), 'C:\\Users\\Alice\\Work\\rel.txt');

    // Drive and UNC paths remain absolute even when resolved on a POSIX host platform.
    const posixOpts = { cwd: '/work/project', home: '/home/alice', platform: 'linux' };
    assert.equal(resolveLocalInputPath("& 'C:\\My Files\\a.pdf'", posixOpts), 'C:\\My Files\\a.pdf');
    assert.equal(resolveLocalInputPath('\\\\server\\share\\a.pdf', posixOpts), '\\\\server\\share\\a.pdf');
  });
});

describe('importLocalSource path resolution parity (#2325)', () => {
  test('expands ~/notes.md, quoted ~/my notes.md, Windows ~\\notes.md, and resolves ./rel.md against cwd', async () => {
    const calls = [];
    const host = {
      async call(action, args) {
        calls.push({ action, args });
        return { ok: true, value: { documentId: `doc-${calls.length}` } };
      },
    };

    const fakeCwd = '/tmp/studyhub-cwd';
    const fakeHome = '/tmp/studyhub-home';

    await importLocalSource(host, { path: '~/notes.md', title: 'Tilde' }, fakeCwd, { home: fakeHome, platform: 'linux' });
    await importLocalSource(host, { path: "'~/my notes.md'", title: 'Quoted' }, fakeCwd, { home: fakeHome, platform: 'linux' });
    await importLocalSource(host, { path: '~\\notes.md', title: 'WinTildePosixHome' }, fakeCwd, { home: fakeHome, platform: 'linux' });
    await importLocalSource(host, { path: '~\\notes.md', title: 'WinTildeWinHome' }, 'C:\\Work', {
      home: 'C:\\Users\\Alice',
      platform: 'win32',
    });
    // Backward-compatible 3-arg call signature:
    await importLocalSource(host, { path: './rel.md', title: 'Rel3Arg' }, fakeCwd);

    assert.equal(calls.length, 5);
    assert.equal(calls[0].action, 'materials.document.import');
    assert.equal(calls[0].args.path, '/tmp/studyhub-home/notes.md');
    assert.equal(calls[0].args.format, 'md');

    assert.equal(calls[1].args.path, '/tmp/studyhub-home/my notes.md');
    assert.equal(calls[2].args.path, '/tmp/studyhub-home/notes.md');
    assert.equal(calls[3].args.path, 'C:\\Users\\Alice\\notes.md');
    assert.equal(calls[4].args.path, path.resolve(fakeCwd, './rel.md'));
  });

  test('rejects empty inputs and unsupported file extensions with typed HostActionError codes', async () => {
    const host = {
      async call() {
        throw new Error('host.call must not be invoked for invalid inputs');
      },
    };

    await assert.rejects(
      importLocalSource(host, { path: '   ' }, '/tmp/cwd', { home: '/tmp/home', platform: 'linux' }),
      (err) => err instanceof HostActionError && err.code === 'invalid-path',
    );
    await assert.rejects(
      importLocalSource(host, { path: '""' }, '/tmp/cwd', { home: '/tmp/home', platform: 'linux' }),
      (err) => err instanceof HostActionError && err.code === 'invalid-path',
    );
    await assert.rejects(
      importLocalSource(host, { path: '~/archive.exe' }, '/tmp/cwd', { home: '/tmp/home', platform: 'linux' }),
      (err) => err instanceof HostActionError && err.code === 'unsupported-format',
    );
    await assert.rejects(
      importLocalSource(host, { path: '~' }, '/tmp/cwd', { home: '/tmp/home', platform: 'linux' }),
      (err) => err instanceof HostActionError && err.code === 'unsupported-format',
    );
  });
});

describe('AddFocusModal mounted behavioral parity (#2325)', () => {
  test('expands ~/ text paths, resolves ./ paths against cwd (not libraryRoot), and stages quoted ~/ PNG with libraryRoot fallback', async (t) => {
    const origHome = process.env.HOME;
    const origUserProfile = process.env.USERPROFILE;
    const origCwd = process.cwd();

    const fakeHome = await mkdtemp(path.join(os.tmpdir(), 'studyhub-2325-home-'));
    const fakeCwd = await mkdtemp(path.join(os.tmpdir(), 'studyhub-2325-cwd-'));
    const fakeLibRoot = await mkdtemp(path.join(os.tmpdir(), 'studyhub-2325-lib-'));

    t.after(async () => {
      process.chdir(origCwd);
      if (origHome === undefined) delete process.env.HOME;
      else process.env.HOME = origHome;
      if (origUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = origUserProfile;
      await Promise.all([
        rm(fakeHome, { recursive: true, force: true }),
        rm(fakeCwd, { recursive: true, force: true }),
        rm(fakeLibRoot, { recursive: true, force: true }),
      ]);
    });

    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;
    process.chdir(fakeCwd);

    // Prepare isolated files:
    // (a) ~/home-focus.txt exists ONLY in fakeHome
    await writeFile(path.join(fakeHome, 'home-focus.txt'), 'Virtual Memory; Page Replacement', 'utf8');
    // (b) ./syllabus.txt exists ONLY in fakeCwd (NOT in fakeLibRoot!)
    await writeFile(path.join(fakeCwd, 'syllabus.txt'), 'Dijkstra; Bellman-Ford', 'utf8');
    // (c) ~/diagram.png exists ONLY in fakeHome (valid minimal PNG)
    await writeFile(path.join(fakeHome, 'diagram.png'), MINIMAL_PNG_BYTES);

    // --- Case (a): ~/home-focus.txt ---
    resetTuiStore({ language: 'en' });
    const extractCallsA = [];
    const hostA = {
      mode: 'embedded',
      snapshot: async () => null,
      getLibraryRoot: () => fakeLibRoot,
      call: async (name, args) => {
        if (name === 'focus.extract') {
          extractCallsA.push(args);
          return { ok: true, value: { topics: ['Virtual Memory', 'Page Replacement'] } };
        }
        return { ok: true, value: {} };
      },
      stream: async () => {},
      close: async () => {},
    };
    const hA = createInkHarness(
      React.createElement(AddFocusModal, {
        host: hostA,
        course: 'OS',
        existingTopics: [],
        width: 100,
        isActive: true,
        onSaved: () => {},
        onClose: () => {},
      }),
    );
    try {
      await hA.waitFor((s) => s.includes('Add Exam Focus'), 4000, 'case (a) modal mounted');
      await hA.waitReady();
      // Ctrl+T switches to image/file mode
      hA.write('\x14');
      await hA.waitFor((s) => s.includes('Local Screenshot / File Path'), 4000, 'case (a) switched to image mode');
      hA.write('~/home-focus.txt');
      await hA.waitFor((s) => s.includes('~/home-focus.txt'), 4000, 'case (a) typed ~/ path');
      hA.write('\r');
      await hA.waitFor((s) => s.includes('Extracted 2 topic(s) from file'), 4000, 'case (a) extracted topics from ~/ file');
      assert.equal(extractCallsA.length, 1);
      assert.match(extractCallsA[0].text, /Virtual Memory; Page Replacement/);
    } finally {
      hA.cleanup();
    }

    // --- Case (b): ./syllabus.txt exists ONLY in cwd, NOT in libraryRoot ---
    resetTuiStore({ language: 'en' });
    const extractCallsB = [];
    const hostB = {
      mode: 'embedded',
      snapshot: async () => null,
      getLibraryRoot: () => fakeLibRoot,
      call: async (name, args) => {
        if (name === 'focus.extract') {
          extractCallsB.push(args);
          return { ok: true, value: { topics: ['Dijkstra', 'Bellman-Ford'] } };
        }
        return { ok: true, value: {} };
      },
      stream: async () => {},
      close: async () => {},
    };
    const hB = createInkHarness(
      React.createElement(AddFocusModal, {
        host: hostB,
        course: 'Algorithms',
        existingTopics: [],
        width: 100,
        isActive: true,
        onSaved: () => {},
        onClose: () => {},
      }),
    );
    try {
      await hB.waitFor((s) => s.includes('Add Exam Focus'), 4000, 'case (b) modal mounted');
      await hB.waitReady();
      hB.write('\x14');
      await hB.waitFor((s) => s.includes('Local Screenshot / File Path'), 4000, 'case (b) switched to image mode');
      hB.write('./syllabus.txt');
      await hB.waitFor((s) => s.includes('./syllabus.txt'), 4000, 'case (b) typed ./ path');
      hB.write('\r');
      await hB.waitFor((s) => s.includes('Extracted 2 topic(s) from file'), 4000, 'case (b) extracted topics from cwd-relative file');
      assert.equal(extractCallsB.length, 1);
      assert.match(extractCallsB[0].text, /Dijkstra; Bellman-Ford/);
    } finally {
      hB.cleanup();
    }

    // --- Case (c1): quoted '~/diagram.png' invokes focus.images.stage with valid PNG dataUrl ---
    resetTuiStore({ language: 'en' });
    const stageCallsC1 = [];
    const hostC1 = {
      mode: 'embedded',
      snapshot: async () => null,
      getLibraryRoot: () => fakeLibRoot,
      call: async (name, args) => {
        if (name === 'focus.images.stage') {
          stageCallsC1.push(args);
          return { ok: true, value: { files: [{ relativePath: 'studyhub-work/staged/diagram.png' }] } };
        }
        return { ok: true, value: {} };
      },
      stream: async () => {},
      close: async () => {},
    };
    const hC1 = createInkHarness(
      React.createElement(AddFocusModal, {
        host: hostC1,
        course: 'Networks',
        existingTopics: [],
        width: 100,
        isActive: true,
        onSaved: () => {},
        onClose: () => {},
      }),
    );
    try {
      await hC1.waitFor((s) => s.includes('Add Exam Focus'), 4000, 'case (c1) modal mounted');
      await hC1.waitReady();
      hC1.write('\x14');
      await hC1.waitFor((s) => s.includes('Local Screenshot / File Path'), 4000, 'case (c1) switched to image mode');
      hC1.write("'~/diagram.png'");
      await hC1.waitFor((s) => s.includes("'~/diagram.png'"), 4000, 'case (c1) typed quoted ~/ PNG path');
      hC1.write('\r');
      await hC1.waitFor((s) => s.includes('Screenshot staged!'), 4000, 'case (c1) staged PNG via host');
      assert.equal(stageCallsC1.length, 1);
      assert.equal(stageCallsC1[0].files[0].name, 'diagram.png');
      assert.equal(stageCallsC1[0].files[0].dataUrl, `data:image/png;base64,${MINIMAL_PNG_BASE64}`);
    } finally {
      hC1.cleanup();
    }

    // --- Case (c2): when focus.images.stage fails, fallback copies into libraryRoot/studyhub-work/focus-intake/ (NOT cwd!) ---
    resetTuiStore({ language: 'en' });
    const hostC2 = {
      mode: 'embedded',
      snapshot: async () => null,
      getLibraryRoot: () => fakeLibRoot,
      call: async (name) => {
        if (name === 'focus.images.stage') {
          return { ok: false, error: { message: 'stage unavailable' } };
        }
        return { ok: true, value: {} };
      },
      stream: async () => {},
      close: async () => {},
    };
    const hC2 = createInkHarness(
      React.createElement(AddFocusModal, {
        host: hostC2,
        course: 'Networks',
        existingTopics: [],
        width: 100,
        isActive: true,
        onSaved: () => {},
        onClose: () => {},
      }),
    );
    try {
      await hC2.waitFor((s) => s.includes('Add Exam Focus'), 4000, 'case (c2) modal mounted');
      await hC2.waitReady();
      hC2.write('\x14');
      await hC2.waitFor((s) => s.includes('Local Screenshot / File Path'), 4000, 'case (c2) switched to image mode');
      hC2.write("'~/diagram.png'");
      await hC2.waitFor((s) => s.includes("'~/diagram.png'"), 4000, 'case (c2) typed quoted ~/ PNG path');
      hC2.write('\r');
      await hC2.waitFor((s) => s.includes('Screenshot staged!'), 4000, 'case (c2) fallback staged PNG');

      const intakeRoot = path.join(fakeLibRoot, 'studyhub-work', 'focus-intake');
      assert.equal(existsSync(intakeRoot), true, 'fallback staging must write inside libraryRoot/studyhub-work/focus-intake');
      const subdirs = await readdir(intakeRoot);
      assert.equal(subdirs.length, 1, 'expected one fallback focus-intake subdir');
      const stagedFile = path.join(intakeRoot, subdirs[0], 'diagram.png');
      const copiedBytes = await readFile(stagedFile);
      assert.deepEqual(copiedBytes, MINIMAL_PNG_BYTES, 'fallback staged PNG bytes must match source');
      assert.equal(
        existsSync(path.join(fakeCwd, 'studyhub-work')),
        false,
        'fallback staging must NOT write into process.cwd()',
      );
    } finally {
      hC2.cleanup();
    }
  });
});
