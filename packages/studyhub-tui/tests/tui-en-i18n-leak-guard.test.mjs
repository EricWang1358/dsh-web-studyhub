// #2437: Behavioral bilingual i18n leak guard for TUI clipboard fallback, Book modals,
// global keymap mouse token, wrongbook math placeholder, reader/task fallbacks, and tui-host errors.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, Text, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => unregisterTsx?.());

const [
  { copyTextWithFallback },
  { NotificationHistoryModal },
  { BookRetellModal },
  { BookExplainModal },
  { formatGlobalKeyHint, buildGlobalHelpShortcuts },
  { plainSnippet, buildDetailMarkdown },
  { WrongBookView },
  { useReaderPageState },
  { mergeNormalizedJobs },
  { TasksView },
  { createTuiHost },
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { getHub, dispatchToHub },
  { useMouseClickInputFallback },
  { groupSourcesFromSnapshot },
  { sortAvailableSupplementDocs },
  { SourcesView },
] = await Promise.all([
  import('../src/render/clipboard.ts'),
  import('../src/shell/NotificationHistoryModal.tsx'),
  import('../src/views/book/BookRetellModal.tsx'),
  import('../src/views/book/BookExplainModal.tsx'),
  import('../src/shell/global-keymap.ts'),
  import('../src/views/wrongbook/helpers.ts'),
  import('../src/views/wrongbook/WrongBookView.tsx'),
  import('../src/views/sources/useReaderPageState.ts'),
  import('../src/views/tasks/tasks-model.ts'),
  import('../src/views/tasks/TasksView.tsx'),
  import('../src/host/tui-host.ts'),
  import('../src/state/store.ts'),
  import('../src/input/hooks.ts'),
  import('../src/input/dispatcher.ts'),
  import('../src/components/mouse.tsx'),
  import('../src/views/sources/source-helpers.ts'),
  import('../src/views/library/deck-manage-model.ts'),
  import('../src/views/sources/SourcesView.tsx'),
]);

const CJK_RE = /[\u4e00-\u9fff]/;

function KeyBridgeRoot({ width, height, children }) {
  useKeyDispatcherBridge();
  useMouseClickInputFallback(true);
  return React.createElement(Box, { width, height }, children);
}

function createHarness(element, { cols = 100, rows = 30 } = {}) {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true, setRawMode() { return this; }, ref() { return this; }, unref() { return this; },
  });
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: cols, rows, getColorDepth: () => 1 });
  let latest = '';
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim()) latest = plain;
  });
  const instance = render(
    React.createElement(KeyBridgeRoot, { width: cols, height: rows }, element),
    { stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true },
  );
  return {
    write: (data) => stdin.write(data),
    dispatchKey: (input, key = {}) => dispatchToHub(getHub(stdin), input, key),
    async waitFor(pred, timeoutMs = 4000, label = 'frame condition') {
      const start = performance.now();
      while (performance.now() - start < timeoutMs) {
        if (pred(latest)) return latest;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`Timed out waiting for ${label}. Last frame:\n${latest}`);
    },
    cleanup() { instance.unmount(); stdin.destroy(); stdout.destroy(); },
  };
}

function setStore({ language, asciiMode = false, snapshot = null, binding = null, toastHistory = [] }) {
  useTuiStore.setState({ preferences: { ...DEFAULT_PREFERENCES, language, asciiMode }, snapshot, binding, toasts: [], toastHistory });
}

function makeHost(handlers = {}) {
  return {
    call: async (action, args = {}) => (handlers[action] ? handlers[action](args) : { ok: true, value: {} }),
    subscribeEvents: () => () => {},
    getLibraryRoot: () => null,
    getConfig: () => null,
  };
}

function withNonTtyStdout(fn) {
  const desc = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
  Object.defineProperty(process.stdout, 'isTTY', { value: false, configurable: true, writable: true });
  return Promise.resolve().then(fn).finally(() => {
    if (desc) Object.defineProperty(process.stdout, 'isTTY', desc);
    else delete process.stdout.isTTY;
  });
}

describe('#2437 #1: clipboard fallback errors & NotificationHistoryModal', () => {
  test('copyTextWithFallback localizes empty, unbound, and write-failure errors in en/zh', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'studyhub-2437-clip-'));
    try {
      const notDirPath = join(tmp, 'file-not-dir');
      writeFileSync(notDirPath, 'x', 'utf8');
      const nonTty = { isTTY: false, write: () => false };

      const enEmpty = await copyTextWithFallback('   ', { lang: 'en', stdout: nonTty });
      assert.equal(enEmpty.error, 'Nothing to copy');
      assert.equal(CJK_RE.test(enEmpty.error ?? ''), false);

      const enNoRoot = await copyTextWithFallback('hello', { lang: 'en', stdout: nonTty, libraryRoot: null });
      assert.equal(enNoRoot.error, 'Clipboard is unavailable and no library directory is bound to save the file');
      assert.equal(CJK_RE.test(enNoRoot.error ?? ''), false);

      const enWriteFail = await copyTextWithFallback('hello', { lang: 'en', stdout: nonTty, libraryRoot: notDirPath });
      assert.ok(enWriteFail.error?.startsWith('Failed to save copied text: '), enWriteFail.error);
      assert.equal(CJK_RE.test(enWriteFail.error ?? ''), false);

      assert.equal((await copyTextWithFallback('   ', { lang: 'zh', stdout: nonTty })).error, '没有可复制的内容');
      assert.equal((await copyTextWithFallback('hello', { stdout: nonTty, libraryRoot: null })).error, '当前终端不支持剪贴板且未绑定学习库目录，无法落盘保存');
      assert.ok((await copyTextWithFallback('hello', { lang: 'zh', stdout: nonTty, libraryRoot: notDirPath })).error?.startsWith('复制落盘失败：'));
    } finally {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  test('NotificationHistoryModal passes lang to copyTextWithFallback with 0 CJK in en', async (t) => {
    await withNonTtyStdout(async () => {
      const sampleToast = { id: 't1', text: 'Sync completed', tone: 'info', createdAt: Date.now() };
      for (const [language, expected] of [
        ['en', 'Clipboard is unavailable and no library directory is bound'],
        ['zh', '当前终端不支持剪贴板且未绑定学习库目录'],
      ]) {
        setStore({ language, toastHistory: [sampleToast], binding: null, snapshot: null });
        const h = createHarness(React.createElement(NotificationHistoryModal, { isActive: true, onClose: () => {} }), { cols: 96, rows: 24 });
        t.after(() => h.cleanup());
        await h.waitFor((s) => s.includes('Sync completed'), 3000, `${language} modal ready`);
        h.dispatchKey('c');
        const frame = await h.waitFor((s) => s.includes(expected), 3000, `${language} copy fallback status`);
        if (language === 'en') assert.equal(CJK_RE.test(frame), false, `EN modal leaked CJK:\n${frame}`);
        h.cleanup();
      }
    });
  });
});

describe('#2437 #2 & #3: BookRetellModal & BookExplainModal error badges', () => {
  const leafItem = { hid: 'h1', number: '1.1', title: 'Virtual Memory', depth: 1, leaf: true, node: { hid: 'h1' } };

  for (const asciiMode of [false, true]) {
    const prefix = asciiMode ? '!' : '▲';

    test(`BookRetellModal renders "${prefix} Unavailable" / "${prefix} 评估暂不可用" (asciiMode=${asciiMode})`, async (t) => {
      for (const [language, expectedBadge, confirmPhrase] of [
        ['en', `${prefix} Unavailable`, 'Confirm Feynman Retell Check'],
        ['zh', `${prefix} 评估暂不可用`, '确认提交费曼复述评估'],
      ]) {
        setStore({ language, asciiMode });
        const host = makeHost({ 'book.retell': async () => ({ ok: false, error: { message: 'Model timed out' } }) });
        const h = createHarness(
          React.createElement(BookRetellModal, { host, course: 'OS', selectedItem: leafItem, isActive: true, width: 96, height: 28, mathUnicode: !asciiMode, onClose: () => {} }),
          { cols: 98, rows: 30 },
        );
        t.after(() => h.cleanup());
        await h.waitFor((s) => s.includes('0/4000'), 3000, `${language} BookRetellModal ready`);
        h.write('Page tables map virtual addresses');
        await h.waitFor((s) => s.includes('33/4000'), 3000, `${language} retell draft`);
        h.write('\r');
        await h.waitFor((s) => s.includes(confirmPhrase), 3000, `${language} retell confirm`);
        h.write('y');
        const frame = await h.waitFor((s) => s.includes(expectedBadge), 3000, `${language} retell error badge`);
        if (language === 'en') assert.equal(CJK_RE.test(frame), false, `EN BookRetellModal leaked CJK:\n${frame}`);
        h.cleanup();
      }
    });

    test(`BookExplainModal renders "${prefix} Error" / "${prefix} 错误" (asciiMode=${asciiMode})`, async (t) => {
      for (const [language, expectedBadge, confirmPhrase] of [
        ['en', `${prefix} Error`, 'This will start 1 AI background job'],
        ['zh', `${prefix} 错误`, '将发起 1 次 AI 模型调用'],
      ]) {
        setStore({ language, asciiMode });
        const host = makeHost({ 'generation.courseBook.explain': async () => ({ ok: false, error: { message: '401 Unauthorized' } }) });
        const h = createHarness(
          React.createElement(BookExplainModal, { host, course: 'OS', selectedItem: leafItem, isActive: true, width: 96, height: 28, onClose: () => {} }),
          { cols: 98, rows: 30 },
        );
        t.after(() => h.cleanup());
        await h.waitFor((s) => s.includes('0/600'), 3000, `${language} BookExplainModal ready`);
        h.write('Add TLB hit example');
        await h.waitFor((s) => s.includes('19/600'), 3000, `${language} explain draft`);
        h.write('\r');
        await h.waitFor((s) => s.includes(confirmPhrase), 3000, `${language} explain confirm`);
        h.write('y');
        const frame = await h.waitFor((s) => s.includes(expectedBadge), 3000, `${language} explain error badge`);
        if (language === 'en') assert.equal(CJK_RE.test(frame), false, `EN BookExplainModal leaked CJK:\n${frame}`);
        h.cleanup();
      }
    });
  }
});

describe('#2437 #4 & #5: global-keymap mouse token & wrongbook math placeholder', () => {
  test('formatGlobalKeyHint and buildGlobalHelpShortcuts agree on mouse key across en/zh and asciiMode', () => {
    for (const asciiMode of [false, true]) {
      const enHint = formatGlobalKeyHint('mouse', 'en', asciiMode);
      const enHelp = buildGlobalHelpShortcuts('en', asciiMode).find((e) => e.label.includes('Alt+click'));
      assert.equal(enHint.key, 'Alt+Click');
      assert.equal(enHelp?.key, 'Alt+Click');
      assert.equal(CJK_RE.test(`${enHint.key} ${enHint.label}`), false);

      const expectedZh = asciiMode ? 'Alt+Click' : 'Alt+点击';
      assert.equal(formatGlobalKeyHint('mouse', 'zh', asciiMode).key, expectedZh);
      assert.equal(buildGlobalHelpShortcuts('zh', asciiMode).find((e) => e.label.includes('Alt+点击'))?.key, expectedZh);
    }
  });

  test('plainSnippet, buildDetailMarkdown, and WrongBookView render [math] in en and [式] in zh', async (t) => {
    const mathPrompt = 'Solve $[a_1 * (b + c)]$ and $$x_0 + y_1$$';
    assert.equal(plainSnippet(mathPrompt, 'en'), 'Solve [math] and [math]');
    assert.equal(CJK_RE.test(plainSnippet(mathPrompt, 'en')), false);
    assert.equal(plainSnippet(mathPrompt), 'Solve [式] and [式]');

    const item = { _view: 'all', deckId: 'd1', cardId: 'c1', kind: 'basic', prompt: 'Solve $x + 1 = 2$' };
    const recs = [{ deckId: 'd1', cardId: 'c2', deckTitle: 'Calc', prompt: 'Evaluate $x^2 + 1$', reasons: [] }];
    const enMd = buildDetailMarkdown(item, null, recs, 'en');
    assert.ok(enMd.includes('Evaluate [math]'), enMd);
    assert.equal(CJK_RE.test(enMd), false, `EN buildDetailMarkdown leaked CJK:\n${enMd}`);
    assert.ok(buildDetailMarkdown(item, null, recs, 'zh').includes('Evaluate [式]'));

    const wbHost = makeHost({
      wrongbook: async ({ view }) => ({
        ok: true,
        value: {
          items: view === 'weak' ? [{ deckId: 'd1', cardId: 'c1', prompt: 'Solve $[a_1 * (b + c)]$', wrongCount: 2, lastGrade: 1 }] : [],
          total: view === 'weak' ? 1 : 0, counts: { weak: 1, history: 0 },
        },
      }),
      'wrongbook.recommend': async () => ({ ok: true, value: { items: [] } }),
      'wrongbook.detail': async () => ({ ok: true, value: { prompt: 'Solve x + 1' } }),
    });
    for (const [language, expected] of [['en', 'Solve [math]'], ['zh', 'Solve [式]']]) {
      setStore({ language, snapshot: { focus: { course: 'Math' }, courses: [{ name: 'Math' }], decks: [] } });
      const h = createHarness(React.createElement(WrongBookView, { host: wbHost, width: 100, height: 24, isActive: true }), { cols: 100, rows: 24 });
      t.after(() => h.cleanup());
      const frame = await h.waitFor((s) => s.includes(expected), 3000, `${language} WrongBookView math row`);
      if (language === 'en') assert.equal(CJK_RE.test(frame), false, `EN WrongBookView leaked CJK:\n${frame}`);
      h.cleanup();
    }
  });
});

describe('#2437 #6 & #7: useReaderPageState & TasksView/tasks-model fallbacks', () => {
  function ReaderTitleProbe({ host, lang, sourceId, documentId }) {
    const { pageData } = useReaderPageState({
      host, sourceId, documentId, initialPage: 1, initialTitle: '', initialFormat: 'txt', totalPagesHint: 1, lang,
    });
    return React.createElement(Text, null, pageData ? `TITLE:${pageData.title}` : 'LOADING');
  }

  test('useReaderPageState localizes untitled fallback for both source.pages and source.get', async (t) => {
    for (const mode of ['pages', 'get']) {
      for (const [lang, expected] of [['en', 'Document Reader'], ['zh', '文档阅读']]) {
        setStore({ language: lang });
        const host = makeHost(
          mode === 'pages'
            ? { 'source.pages': async () => ({ ok: true, value: { shown: [{ page: 1, sourceId: 's1', text: 'Body', chars: 4 }], pages: '1-1' } }) }
            : { 'source.pages': async () => ({ ok: false, error: { message: 'none' } }), 'source.get': async () => ({ ok: true, value: { id: 's1', text: 'Body', chars: 4 } }) },
        );
        const h = createHarness(
          React.createElement(ReaderTitleProbe, { host, lang, sourceId: 's1', documentId: mode === 'pages' ? 'd1' : undefined }),
          { cols: 60, rows: 6 },
        );
        t.after(() => h.cleanup());
        const frame = await h.waitFor((s) => s.includes(`TITLE:${expected}`), 3000, `${mode} ${lang} title`);
        if (lang === 'en') assert.equal(CJK_RE.test(frame), false, `EN reader title leaked CJK:\n${frame}`);
        h.cleanup();
      }
    }
  });

  test('mergeNormalizedJobs and TasksView localize untitled job fallback in en/zh', async (t) => {
    const activeRaw = [{ contract: { jobId: 'job-1' }, status: 'running' }];
    const archivedRaw = [{ status: 'complete' }];
    const enMerged = mergeNormalizedJobs(activeRaw, archivedRaw, null, {}, 'en');
    assert.equal(enMerged.activeAndRecent[0]?.title, 'Background Job');
    assert.equal(enMerged.archived[0]?.title, 'Background Job');
    const zhMerged = mergeNormalizedJobs(activeRaw, archivedRaw, null, {});
    assert.equal(zhMerged.activeAndRecent[0]?.title, '后台任务');
    assert.equal(zhMerged.archived[0]?.title, '后台任务');

    for (const [language, expected] of [['en', 'Background Job'], ['zh', '后台任务']]) {
      setStore({ language, snapshot: { jobs: activeRaw, archivedJobs: [] } });
      const h = createHarness(
        React.createElement(TasksView, {
          host: makeHost({ 'job.live.list': async () => ({ ok: true, value: { jobs: [] } }) }),
          width: 100, height: 26, isActive: true,
        }),
        { cols: 100, rows: 26 },
      );
      t.after(() => h.cleanup());
      const frame = await h.waitFor((s) => s.includes(expected), 3000, `${language} TasksView fallback`);
      if (language === 'en') assert.equal(CJK_RE.test(frame), false, `EN TasksView leaked CJK:\n${frame}`);
      h.cleanup();
    }
  });
});

describe('#2437 #8: tui-host openExternal & streamComplete abort errors', () => {
  test('createTuiHost localizes link-refused and pre/mid-stream abort errors in en/zh', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'studyhub-2437-host-'));
    let host;
    try {
      const providerDiscovery = { scan: async () => [], scanProvider: async () => null, list: () => [], findReadyPath: () => '', get: () => undefined };
      let abortMidStream = null;
      host = await createTuiHost({
        language: 'en', env: { DSH_HOME: join(tmp, 'dsh') }, home: join(tmp, 'home'), libraryRoot: join(tmp, 'lib'),
        skipAutoProbe: true, retrievalRuntime: null, providerDiscovery, launchExternal: () => {},
        injectedComplete: async () => { abortMidStream?.(); return 'partial'; },
      });

      const enLink = await host.call('app.open', { url: 'javascript:alert(1)' });
      assert.equal(enLink.error?.code, 'link-refused');
      assert.equal(enLink.error?.message, 'Only valid http://, https:// URLs or local HTML files inside the library / trusted companion directory are allowed');
      assert.equal(CJK_RE.test(enLink.error?.message ?? ''), false);

      const enPreAbort = new AbortController();
      enPreAbort.abort('cancelled');
      await assert.rejects(() => host.streamComplete({ prompt: 'hi', signal: enPreAbort.signal }),
        (err) => err?.code === 'aborted' && err?.message === 'Model request cancelled' && !CJK_RE.test(err.message));

      const enMidAbort = new AbortController();
      abortMidStream = () => enMidAbort.abort('cancelled');
      await assert.rejects(() => host.streamComplete({ prompt: 'hi', signal: enMidAbort.signal }),
        (err) => err?.code === 'aborted' && err?.message === 'Model request cancelled' && !CJK_RE.test(err.message));

      host.setLanguage('zh');
      const zhLink = await host.call('app.open', { url: 'javascript:alert(1)' });
      assert.equal(zhLink.error?.code, 'link-refused');
      assert.equal(zhLink.error?.message, '仅允许打开有效的 http://、https:// 链接，或学习库 / 已授权伴学目录内的本地 HTML 文件');
      const explicitEn = await host.call('app.open', { url: 'javascript:alert(1)', uiLanguage: 'en' });
      assert.deepEqual(explicitEn.error, enLink.error);
      host.setLanguage('en');
      const explicitZh = await host.call('app.open', { url: 'javascript:alert(1)', uiLanguage: 'zh' });
      assert.deepEqual(explicitZh.error, zhLink.error);
      host.setLanguage('zh');
      const zhAbort = new AbortController();
      zhAbort.abort('cancelled');
      await assert.rejects(() => host.streamComplete({ prompt: 'hi', signal: zhAbort.signal }),
        (err) => err?.code === 'aborted' && err?.message === '模型调用已取消');
    } finally {
      if (host) await host.dispose();
      rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});

describe('#2494: untitled source fallback localization in en/zh', () => {
  const untitledSnapshot = {
    focus: { course: 'Math' },
    courses: [{ name: 'Math' }],
    sources: [
      { id: 's-empty', title: '', courses: ['Math'], text: 'Linear algebra notes' },
      { id: 's-blank', title: '   ', courses: ['Physics'], text: 'Mechanics notes' },
    ],
    decks: [],
  };

  test('groupSourcesFromSnapshot and sortAvailableSupplementDocs localize untitled fallback in en/zh', () => {
    const enGroups = groupSourcesFromSnapshot(untitledSnapshot, 'en');
    assert.equal(enGroups.length, 2);
    for (const g of enGroups) {
      assert.equal(g.title, 'Untitled');
      assert.equal(CJK_RE.test(g.title), false, `EN group.title leaked CJK: ${g.title}`);
    }

    const zhGroups = groupSourcesFromSnapshot(untitledSnapshot, 'zh');
    assert.equal(zhGroups.length, 2);
    assert.ok(zhGroups.every((g) => g.title === '未命名资料'));
    assert.ok(groupSourcesFromSnapshot(untitledSnapshot).every((g) => g.title === '未命名资料'));

    const enSupp = sortAvailableSupplementDocs(untitledSnapshot, 'Math', 'en');
    assert.equal(enSupp.length, 2);
    assert.equal(enSupp[0]?.courses[0], 'Math');
    assert.ok(enSupp.every((g) => g.title === 'Untitled' && !CJK_RE.test(g.title)));

    const zhSupp = sortAvailableSupplementDocs(untitledSnapshot, 'Math', 'zh');
    assert.ok(zhSupp.every((g) => g.title === '未命名资料'));
  });

  test('SourcesView renders "Untitled" with 0 CJK in en mode and "未命名资料" in zh mode', async (t) => {
    const viewSnapshot = {
      focus: { course: 'Math' },
      courses: [{ name: 'Math' }],
      sources: [{ id: 's-empty', title: '', courses: ['Math'], text: 'Body text' }],
      decks: [],
    };
    const host = makeHost({
      'materials.list': async () => ({ ok: true, value: { sources: viewSnapshot.sources } }),
    });
    for (const [language, expected] of [['en', 'Untitled'], ['zh', '未命名资料']]) {
      setStore({ language, snapshot: viewSnapshot });
      const h = createHarness(
        React.createElement(SourcesView, { host, width: 100, height: 26, isActive: true }),
        { cols: 100, rows: 26 },
      );
      t.after(() => h.cleanup());
      const frame = await h.waitFor((s) => s.includes(expected), 3000, `${language} SourcesView untitled row`);
      if (language === 'en') assert.equal(CJK_RE.test(frame), false, `EN SourcesView leaked CJK:\n${frame}`);
      h.cleanup();
    }
  });
});

describe('#2503: the terminal and Desktop use the same interface language', () => {
  async function withHost(run) {
    const tmp = mkdtempSync(join(tmpdir(), 'studyhub-host-language-'));
    const oldHome = process.env.DSH_HOME;
    let host;
    try {
      host = await createTuiHost({
        language: 'en', env: { DSH_HOME: join(tmp, 'dsh') }, home: join(tmp, 'home'), libraryRoot: join(tmp, 'lib'),
        skipAutoProbe: true, retrievalRuntime: null, launchExternal: () => {},
        providerDiscovery: { getCached: () => [], scan: async () => [], findReadyAgyPath: () => '' },
      });
      await run(host);
    } finally {
      try { await host?.dispose(); } finally {
        if (oldHome === undefined) delete process.env.DSH_HOME;
        else process.env.DSH_HOME = oldHome;
        rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    }
  }

  test('binding errors honor the caller, keep details and leave the original arguments alone', () => withHost(async (host) => {
    const args = Object.freeze({ root: 'relative-folder' });
    const en = 'Choose an absolute path for the library folder';
    const zh = '请选择绝对路径的学习库目录';
    for (const [language, override, expected] of [['en', null, en], ['en', 'zh', zh], ['zh', null, zh], ['zh', 'en', en]]) {
      host.setLanguage(language);
      const result = await host.call('binding.set', override ? { ...args, uiLanguage: override } : args);
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'invalid-library-root');
      assert.equal(result.error.message, expected);
      assert.deepEqual(result.error.details, { reasonCode: 'relative-path' });
    }
  }));

  test('forwarded service errors follow language switches and explicit overrides', () => withHost(async (host) => {
    const args = Object.freeze({ provider: 'mcp:mcp__gone__search' });
    for (const [language, override, pattern] of [
      ['en', null, /enabled in the program that provides it/], ['en', 'zh', /现在找不到/],
      ['zh', null, /现在找不到/], ['en', null, /enabled in the program that provides it/],
    ]) {
      host.setLanguage(language);
      const result = await host.call('retrieval.set', override ? { ...args, uiLanguage: override } : args);
      assert.equal(result.error?.code, 'retrieval-missing');
      assert.match(result.error.message, pattern);
    }
  }));

  test('config snapshot, boot, rescan and saved model agree without translating model names', () => withHost(async (host) => {
    for (const [mode, title] of [['agy', 'Antigravity CLI'], ['codex', 'Codex CLI']]) {
      const saved = await host.call('desktop.config.save', { mode, [mode]: { model: '' }, scan: false });
      assert.equal(saved.value?.effective.label, title + ' · Default model');
      for (const language of ['en', 'zh', 'en']) {
        host.setLanguage(language);
        const label = title + (language === 'en' ? ' · Default model' : ' · 默认模型');
        const snapshot = host.getConfig().effective;
        assert.equal(snapshot.label, label);
        assert.equal(snapshot.provider, mode);
        assert.equal(snapshot.model, 'default');
        for (const action of ['desktop.boot', 'desktop.config.get', 'desktop.providers.scan']) {
          const result = await host.call(action, { scan: false });
          assert.equal(result.value?.effective.label, label, action);
        }
      }
      const model = 'My 默认模型 · OpenAI 兼容接口';
      const custom = await host.call('desktop.config.save', { mode, [mode]: { model }, scan: false });
      assert.equal(custom.value?.effective.label, title + ' · ' + model);
      assert.equal(host.getConfig().effective.model, model);
      assert.equal(host.getConfig().effective.label, title + ' · ' + model);
    }
  }));
});
