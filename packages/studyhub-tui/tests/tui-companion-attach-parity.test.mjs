// Behavioral & E2E parity regression suite for TUI CompanionsModal attach (#2349).
// Verifies CWD-relative path resolution + `allowRememberTrusted: true` parity with Desktop/Web
// against real `createDesktopHost` (`lib/host.js` + `lib/companion/companions.js`) and real rendered `CompanionsModal`.
// Run: node --test packages/studyhub-tui/tests/tui-companion-attach-parity.test.mjs
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [
  { resolveCompanionAttachPath, buildCompanionAttachArgs, describeCompanionAttachSuccess },
  { CompanionsModal },
  { expandHomePath },
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { createDesktopHost },
  { createConfigStore },
  { createInProcessJobExecutor },
  { readTrustedCompanionRoots },
] = await Promise.all([
  import('../src/views/sources/companion-attach.ts'),
  import('../src/views/sources/CompanionsModal.tsx'),
  import('../src/views/sources/path-complete.ts'),
  import('../src/state/store.ts'),
  import('../src/input/hooks.ts'),
  import('../../studyhub-desktop/application/desktop-host.js'),
  import('../../studyhub-desktop/adapters/storage/config-store.mjs'),
  import('../../studyhub-desktop/adapters/runtime/job-executor.mjs'),
  import('../../../lib/companion/companions.js'),
]);

function makeCompanionHtml(title, body = 'Interactive lesson body') {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title></head>
<body><main><h1>${title}</h1><p>${body}</p></main></body>
</html>
`;
}

async function createIsolatedDesktopHost(t, label) {
  const sandbox = await mkdtemp(path.join(tmpdir(), `tui-comp-attach-${label}-`));
  const libraryRoot = path.join(sandbox, 'library');
  const configDir = path.join(sandbox, 'config');
  const cwdDir = path.join(sandbox, 'terminal-cwd');
  const externalHome = path.join(sandbox, 'external-home');
  await Promise.all([
    mkdir(libraryRoot, { recursive: true }),
    mkdir(configDir, { recursive: true }),
    mkdir(cwdDir, { recursive: true }),
    mkdir(externalHome, { recursive: true }),
  ]);

  const configStore = createConfigStore({
    configPath: path.join(configDir, 'desktop.json'),
    defaultLibraryRoot: libraryRoot,
    env: { ...process.env, STUDYHUB_LIBRARY: libraryRoot },
    home: externalHome,
  });
  const jobExecutor = createInProcessJobExecutor();
  const host = await createDesktopHost({
    configStore,
    providerDiscovery: {
      scan: async () => [],
      getCached: () => [],
      findReadyPath: () => '',
      findReadyAgyPath: () => '',
      findReadyCodexPath: () => '',
    },
    openaiComplete: undefined,
    agyComplete: undefined,
    codexComplete: null,
    jobExecutor,
    openExternal: async () => true,
    ensureDir: async (dir) => {
      await mkdir(dir, { recursive: true });
    },
  });

  t.after(async () => {
    try {
      await host.dispose?.();
    } catch {
      // ignore teardown errors
    }
    await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  return { sandbox, libraryRoot, cwdDir, externalHome, host };
}

function KeyBridgeRoot({ width, height, children }) {
  useKeyDispatcherBridge();
  return React.createElement(Box, { width, height }, children);
}

function mountInk(element, { cols = 110, rows = 32 } = {}) {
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
  const notifyWaiters = () => {
    const latest = frames.at(-1) ?? '';
    for (const w of [...waiters]) {
      if (w.predicate(latest, frames.length)) {
        waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(latest);
      }
    }
  };
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim().length > 0) {
      frames.push(plain);
      notifyWaiters();
    }
  });

  const inst = render(
    React.createElement(KeyBridgeRoot, { width: cols, height: rows }, element),
    { stdout, stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
  );

  function lastFrame() {
    return frames.at(-1) ?? '';
  }

  function frameCount() {
    return frames.length;
  }

  function waitForFrame(predicate, timeoutMs = 4_000, label = 'matching frame') {
    const cur = lastFrame();
    if (predicate(cur, frames.length)) return Promise.resolve(cur);
    return new Promise((resolvePromise, reject) => {
      const entry = {
        predicate,
        resolve: resolvePromise,
        timer: setTimeout(() => {
          waiters.delete(entry);
          reject(new Error(`Timed out waiting for ${label} after ${timeoutMs}ms. Last frame:\n${lastFrame()}`));
        }, timeoutMs),
      };
      waiters.add(entry);
    });
  }

  function send(seq) {
    stdin.write(seq);
  }

  function cleanup() {
    for (const w of waiters) clearTimeout(w.timer);
    waiters.clear();
    inst.unmount();
    stdin.destroy();
    stdout.destroy();
  }

  return { send, lastFrame, frameCount, waitForFrame, cleanup };
}

describe('companion-attach pure path & payload helpers (#2349)', () => {
  test('cleans quotes/escapes, expands ~, and resolves relative paths against cwd (POSIX & Windows)', () => {
    assert.equal(resolveCompanionAttachPath('   '), '');
    assert.equal(buildCompanionAttachArgs({ rawPath: '   ' }), null);

    // POSIX ~ expansion (bare & nested), relative (./ & ../), and absolute paths
    assert.equal(
      resolveCompanionAttachPath('~', {
        home: '/Users/alice',
        cwd: '/work/proj',
        platform: 'linux',
      }),
      '/Users/alice',
    );
    assert.equal(
      resolveCompanionAttachPath('~/companions/lesson.html', {
        home: '/Users/alice',
        cwd: '/work/proj',
        platform: 'linux',
      }),
      '/Users/alice/companions/lesson.html',
    );
    assert.equal(
      resolveCompanionAttachPath('./rel/lesson.html', {
        home: '/Users/alice',
        cwd: '/work/proj',
        platform: 'linux',
      }),
      '/work/proj/rel/lesson.html',
    );
    assert.equal(
      resolveCompanionAttachPath('../sibling/lesson.html', {
        home: '/Users/alice',
        cwd: '/work/proj',
        platform: 'linux',
      }),
      '/work/sibling/lesson.html',
    );
    assert.equal(
      resolveCompanionAttachPath('//abs/lesson.html', {
        home: '/Users/alice',
        cwd: '/work/proj',
        platform: 'linux',
      }),
      '//abs/lesson.html',
    );

    // Quoted & POSIX shell-escaped spaces
    assert.equal(
      resolveCompanionAttachPath("'~/my companions/lesson 1.html'", {
        home: '/Users/alice',
        cwd: '/work/proj',
        platform: 'linux',
      }),
      '/Users/alice/my companions/lesson 1.html',
    );
    assert.equal(
      resolveCompanionAttachPath('./sub\\ dir/lesson\\ 2.html', {
        home: '/Users/alice',
        cwd: '/work/proj',
        platform: 'linux',
      }),
      '/work/proj/sub dir/lesson 2.html',
    );

    // Windows drive, ~\, UNC, drive-root-relative (\rootrel & /rootrel), same-drive C:relative, and relative paths
    assert.equal(
      resolveCompanionAttachPath('~\\companions\\lesson.html', {
        home: 'C:\\Users\\alice',
        cwd: 'D:\\study',
        platform: 'win32',
      }),
      'C:\\Users\\alice\\companions\\lesson.html',
    );
    assert.equal(
      resolveCompanionAttachPath("& 'C:\\Users\\alice\\companions\\lesson.html'", {
        home: 'C:\\Users\\alice',
        cwd: 'D:\\study',
        platform: 'win32',
      }),
      'C:\\Users\\alice\\companions\\lesson.html',
    );
    assert.equal(
      resolveCompanionAttachPath('\\\\server\\share\\lesson.html', {
        home: 'C:\\Users\\alice',
        cwd: 'D:\\study',
        platform: 'win32',
      }),
      '\\\\server\\share\\lesson.html',
    );
    assert.equal(
      resolveCompanionAttachPath('\\rootrel\\a.html', {
        home: 'C:\\Users\\alice',
        cwd: 'D:\\study',
        platform: 'win32',
      }),
      'D:\\rootrel\\a.html',
    );
    assert.equal(
      resolveCompanionAttachPath('/rootrel/a.html', {
        home: 'C:\\Users\\alice',
        cwd: 'D:\\study',
        platform: 'win32',
      }),
      'D:\\rootrel\\a.html',
    );
    assert.equal(
      resolveCompanionAttachPath('C:relative\\a.html', {
        home: 'C:\\Users\\alice',
        cwd: 'C:\\Users\\alice\\study',
        platform: 'win32',
      }),
      'C:\\Users\\alice\\study\\relative\\a.html',
    );
    assert.equal(
      resolveCompanionAttachPath('.\\pack\\lesson.html', {
        home: 'C:\\Users\\alice',
        cwd: 'D:\\study',
        platform: 'win32',
      }),
      'D:\\study\\pack\\lesson.html',
    );
  });

  test('buildCompanionAttachArgs always sets allowRememberTrusted: true and trims optional course', () => {
    const withCourse = buildCompanionAttachArgs({
      rawPath: './lesson.html',
      course: '  Real Analysis  ',
      cwd: '/work/notes',
      platform: 'linux',
    });
    assert.deepEqual(withCourse, {
      path: '/work/notes/lesson.html',
      course: 'Real Analysis',
      allowRememberTrusted: true,
    });

    const withoutCourse = buildCompanionAttachArgs({
      rawPath: '~/pack',
      course: '   ',
      home: '/home/bob',
      cwd: '/work/notes',
      platform: 'linux',
    });
    assert.deepEqual(withoutCourse, {
      path: '/home/bob/pack',
      allowRememberTrusted: true,
    });
    assert.equal('course' in withoutCourse, false);

    assert.equal(
      describeCompanionAttachSuccess({ kind: 'directory', attached: 2, updated: 1 }, '/x', 'en').notice,
      'Attached pack: 2 added, 1 updated',
    );
    assert.deepEqual(
      describeCompanionAttachSuccess({ companion: { id: 'c1', title: 'Limits' } }, '/x', 'zh'),
      { createdId: 'c1', notice: '已挂载伴学页：Limits' },
    );
  });
});

describe('companion.attach E2E parity via real createDesktopHost (#2349)', () => {
  test('attaches external ~/ file, external pack directory, CWD-relative file, and quoted/escaped paths while preserving backend trust gate', async (t) => {
    const { libraryRoot, cwdDir, externalHome, host } = await createIsolatedDesktopHost(t, 'e2e');

    // 1. External ~/... single HTML file (outside both libraryRoot and cwdDir)
    const extSingleDir = path.join(externalHome, 'external-lessons');
    await mkdir(extSingleDir, { recursive: true });
    const extSingleFile = path.join(extSingleDir, 'single-lesson.html');
    await writeFile(extSingleFile, makeCompanionHtml('Single External Lesson'), 'utf8');

    // 2. External companion pack directory (`pages/*.html`)
    const extPackDir = path.join(externalHome, 'external-pack');
    await mkdir(path.join(extPackDir, 'pages'), { recursive: true });
    await writeFile(path.join(extPackDir, 'pages', '01-limits.html'), makeCompanionHtml('Pack Slide 1: Limits'), 'utf8');
    await writeFile(path.join(extPackDir, 'pages', '02-continuity.html'), makeCompanionHtml('Pack Slide 2: Continuity'), 'utf8');

    // 3. CWD-relative file (inside cwdDir, NOT inside libraryRoot)
    const relLessonFile = path.join(cwdDir, 'rel-lesson.html');
    await writeFile(relLessonFile, makeCompanionHtml('CWD Relative Lesson'), 'utf8');

    // 4. Quoted & shell-escaped external paths with spaces
    const spaceDir = path.join(externalHome, 'space dir');
    await mkdir(spaceDir, { recursive: true });
    const quotedFile = path.join(spaceDir, 'quoted lesson.html');
    const escapedFile = path.join(spaceDir, 'escaped lesson.html');
    await writeFile(quotedFile, makeCompanionHtml('Quoted Space Lesson'), 'utf8');
    await writeFile(escapedFile, makeCompanionHtml('Escaped Space Lesson'), 'utf8');

    // 5. Untrusted external file for negative security control (kept in its own directory)
    const untrustedDir = path.join(externalHome, 'untrusted-only');
    await mkdir(untrustedDir, { recursive: true });
    const untrustedFile = path.join(untrustedDir, 'blocked.html');
    await writeFile(untrustedFile, makeCompanionHtml('Untrusted File'), 'utf8');

    const errTextOf = (res) =>
      typeof res?.error === 'string' ? res.error : String(res?.error?.message || '');

    // Negative security control: WITHOUT allowRememberTrusted: true, backend MUST reject untrusted external path
    const blockedRes = await host.call('companion.attach', {
      path: untrustedFile,
      course: 'Security Check',
    });
    assert.equal(blockedRes.ok, false, 'omitting allowRememberTrusted must still be rejected by backend trust gate');
    assert.match(
      errTextOf(blockedRes),
      /不在当前工作区或已授权伴学目录内/,
      'backend trust-gate error message must be preserved',
    );

    // Negative CWD control: unresolved relative path fails because createDesktopHost workspace is libraryRoot (!= cwdDir)
    const unresolvedRelRes = await host.call('companion.attach', {
      path: './rel-lesson.html',
      course: 'Linear Algebra',
      allowRememberTrusted: true,
    });
    assert.equal(unresolvedRelRes.ok, false, 'unresolved relative path must fail when cwd !== libraryRoot');
    assert.match(errTextOf(unresolvedRelRes), /找不到这个伴学文件/);

    // Positive 1: External ~/... single HTML file via buildCompanionAttachArgs
    const singleArgs = buildCompanionAttachArgs({
      rawPath: '~/external-lessons/single-lesson.html',
      course: 'Real Analysis',
      cwd: cwdDir,
      home: externalHome,
    });
    const singleRes = await host.call('companion.attach', singleArgs);
    assert.equal(singleRes.ok, true, `external ~/ file attach failed: ${errTextOf(singleRes)}`);
    assert.equal(singleRes.value?.companion?.title, 'Single External Lesson');
    const trustedAfterSingle = await readTrustedCompanionRoots(libraryRoot);
    assert.ok(
      trustedAfterSingle.includes(await realpath(extSingleDir)),
      'external single-file attach must persist parent directory in trusted companion roots',
    );

    // Positive 2: External pack directory (`pages/*.html`)
    const packArgs = buildCompanionAttachArgs({
      rawPath: '~/external-pack',
      course: 'Real Analysis',
      cwd: cwdDir,
      home: externalHome,
    });
    const packRes = await host.call('companion.attach', packArgs);
    assert.equal(packRes.ok, true, `external pack attach failed: ${errTextOf(packRes)}`);
    assert.equal(packRes.value?.kind, 'directory');
    assert.equal(packRes.value?.attached, 2);
    const trustedAfterPack = await readTrustedCompanionRoots(libraryRoot);
    assert.ok(
      trustedAfterPack.includes(await realpath(extPackDir)),
      'external pack attach must persist pack directory in trusted companion roots',
    );

    // Positive 3: CWD-relative path (`./rel-lesson.html` when cwdDir !== libraryRoot)
    const relArgs = buildCompanionAttachArgs({
      rawPath: './rel-lesson.html',
      course: 'Linear Algebra',
      cwd: cwdDir,
      home: externalHome,
    });
    const relRes = await host.call('companion.attach', relArgs);
    assert.equal(relRes.ok, true, `CWD-relative attach failed: ${errTextOf(relRes)}`);
    assert.equal(relRes.value?.companion?.title, 'CWD Relative Lesson');

    // Positive 4a & 4b: Quoted and shell-escaped space paths
    const quotedArgs = buildCompanionAttachArgs({
      rawPath: "'~/space dir/quoted lesson.html'",
      course: 'Calculus',
      cwd: cwdDir,
      home: externalHome,
    });
    const quotedRes = await host.call('companion.attach', quotedArgs);
    assert.equal(quotedRes.ok, true, `quoted path attach failed: ${errTextOf(quotedRes)}`);
    assert.equal(quotedRes.value?.companion?.title, 'Quoted Space Lesson');

    const escapedArgs = buildCompanionAttachArgs({
      rawPath: '~/space\\ dir/escaped\\ lesson.html',
      course: 'Calculus',
      cwd: cwdDir,
      home: externalHome,
    });
    const escapedRes = await host.call('companion.attach', escapedArgs);
    assert.equal(escapedRes.ok, true, `escaped-space path attach failed: ${errTextOf(escapedRes)}`);
    assert.equal(escapedRes.value?.companion?.title, 'Escaped Space Lesson');
  });
});

describe('CompanionsModal rendered [i] Attach interaction (#2349)', () => {
  test('submitting CWD-relative path and ~ path in CompanionsModal sends resolved path, allowRememberTrusted: true, and trimmed course', async (t) => {
    useTuiStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, language: 'en', asciiMode: true },
      snapshot: null,
      toasts: [],
    });

    const recordedCalls = [];
    const pendingTimers = new Set();
    let resolveNextAttach = null;
    t.after(() => {
      for (const timer of pendingTimers) clearTimeout(timer);
      pendingTimers.clear();
      resolveNextAttach = null;
    });
    const waitForAttachCall = (label) =>
      new Promise((resolvePromise, reject) => {
        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          reject(new Error(`Timed out waiting for companion.attach (${label}). Last frame:\n${h.lastFrame()}`));
        }, 4_000);
        pendingTimers.add(timer);
        resolveNextAttach = (args) => {
          clearTimeout(timer);
          pendingTimers.delete(timer);
          resolvePromise(args);
        };
      });

    const fakeHost = {
      async call(action, args = {}) {
        if (action === 'companion.list') return { ok: true, value: { companions: [] } };
        if (action === 'companion.attach') {
          recordedCalls.push(args);
          resolveNextAttach?.(args);
          resolveNextAttach = null;
          return {
            ok: true,
            value: {
              companion: { id: 'comp-1', title: 'Attached From Modal' },
            },
          };
        }
        return { ok: true, value: {} };
      },
    };

    const h = mountInk(
      React.createElement(CompanionsModal, {
        host: fakeHost,
        defaultCourse: '',
        isActive: true,
        onClose: () => {},
      }),
    );
    t.after(() => h.cleanup());

    // Wait for initial companion.list to settle before opening Attach sub-mode
    await h.waitForFrame((f) => f.includes('No companions'), 4_000, 'initial browse settled');
    h.send('i');
    await h.waitForFrame(
      (f) => f.includes('Attach Local HTML') && f.includes('Matches:'),
      4_000,
      'attach sub-mode with initial completion settled',
    );

    // Paste CWD-relative path, wait for async completeFsPath to clear stale Matches:, then switch to course field
    h.send('\x1b[200~./modal-rel-lesson.html\x1b[201~');
    await h.waitForFrame(
      (f) => f.includes('modal-rel-lesson.html') && !f.includes('Matches:'),
      4_000,
      'relative path typed and completion settled',
    );
    const beforeDown = h.frameCount();
    h.send('\x1b[B'); // Down arrow -> course field
    await h.waitForFrame((_, count) => count > beforeDown, 4_000, 'switched focus to course field');
    h.send('\x1b[200~  Distributed Systems  \x1b[201~');
    await h.waitForFrame((f) => f.includes('Distributed Systems'), 4_000, 'course typed');

    const firstCallPromise = waitForAttachCall('first-relative');
    h.send('\r');

    const firstArgs = await firstCallPromise;
    assert.deepEqual(firstArgs, {
      path: path.resolve(process.cwd(), './modal-rel-lesson.html'),
      course: 'Distributed Systems',
      allowRememberTrusted: true,
    });

    // Wait for return to browse mode, re-open Attach mode with 'i', submit ~/... path
    await h.waitForFrame((f) => !f.includes('Attach Local HTML'), 4_000, 'returned to browse');
    h.send('i');
    await h.waitForFrame(
      (f) => f.includes('Attach Local HTML') && f.includes('Matches:'),
      4_000,
      'attach sub-mode 2 with initial completion settled',
    );

    h.send('\x1b[200~~/companions/home-modal.html\x1b[201~');
    await h.waitForFrame(
      (f) => f.includes('home-modal.html') && !f.includes('Matches:'),
      4_000,
      'tilde path typed and completion settled',
    );
    const secondCallPromise = waitForAttachCall('second-tilde');
    h.send('\r');

    const secondArgs = await secondCallPromise;
    assert.equal(secondArgs.path, expandHomePath('~/companions/home-modal.html', homedir()));
    assert.equal(secondArgs.allowRememberTrusted, true);
    assert.equal(secondArgs.course, 'Distributed Systems');
    assert.equal(recordedCalls.length, 2);
  });

  test('CompanionsModal wired directly to real createDesktopHost attaches an external CWD-relative HTML file end-to-end', async (t) => {
    useTuiStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, language: 'en', asciiMode: true },
      snapshot: null,
      toasts: [],
    });

    const { externalHome, libraryRoot, host } = await createIsolatedDesktopHost(t, 'modal-live');
    const liveDir = path.join(externalHome, 'live-ui-pack');
    await mkdir(liveDir, { recursive: true });
    const liveFile = path.join(liveDir, 'live-lesson.html');
    await writeFile(liveFile, makeCompanionHtml('Live Modal Attached Lesson'), 'utf8');

    // Genuine CWD-relative path pointing to external file outside libraryRoot (never mutates process.cwd())
    const relFromCwd = path.relative(process.cwd(), liveFile);
    assert.equal(path.isAbsolute(relFromCwd), false, 'test path must be CWD-relative');

    const h = mountInk(
      React.createElement(CompanionsModal, {
        host,
        defaultCourse: 'Distributed Systems',
        isActive: true,
        onClose: () => {},
      }),
    );
    t.after(() => h.cleanup());

    await h.waitForFrame((f) => f.includes('No companions'), 4_000, 'live browse settled');
    h.send('i');
    await h.waitForFrame(
      (f) => f.includes('Attach Local HTML') && f.includes('Matches:'),
      4_000,
      'live attach sub-mode settled',
    );

    // Paste CWD-relative path via bracketed paste so Ink delivers it cleanly in one chunk
    h.send(`\x1b[200~${relFromCwd}\x1b[201~`);
    await h.waitForFrame((f) => f.includes('live-lesson.html'), 4_000, 'live relative path entered');
    h.send('\r');

    // Modal should attach through real createDesktopHost, reload list, and display the attached lesson title
    await h.waitForFrame((f) => f.includes('Live Modal Attached Lesson'), 6_000, 'attached lesson visible in modal list');

    const trusted = await readTrustedCompanionRoots(libraryRoot);
    assert.ok(
      trusted.includes(await realpath(liveDir)),
      'live CompanionsModal attach must persist external directory in trusted companion roots',
    );
  });
});
