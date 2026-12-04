import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { click, loadInteractiveUi, syntheticEvent, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

// O-3 / P19: after an import the dialog closes, a success toast offers the
// next step and the new material is highlighted in 资料 — unless the learner
// came from 创建题组, where the new material is ticked in place.
const require = createRequire(import.meta.url);
const compiled = await build({ stdin: { contents: `export { importOutcome } from './ui/ImportHub.jsx'; export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react-dom'], loader: { '.css': 'text' }, logLevel: 'silent' });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);
const { importOutcome, setUiLanguage } = module.exports;
const pdf = { title: 'lecture.pdf', format: 'pdf', pages: 6, sourceIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] };
const summary = (extra = {}) => ({ done: 1, failed: 0, documents: [pdf], decks: [], subtitles: [], sourceIds: pdf.sourceIds, ...extra });

test('documents take the learner to 资料 with the new item highlighted and a 用它出题 toast', () => {
  setUiLanguage('zh');
  const outcome = importOutcome(summary(), { page: 'library' });
  assert.equal(outcome.page, 'sources');
  assert.deepEqual(outcome.highlight, pdf.sourceIds);
  assert.deepEqual(outcome.select, pdf.sourceIds);
  assert.equal(outcome.notice.tone, 'success');
  assert.equal(outcome.notice.text, '已导入「lecture.pdf」（6 页）');
  assert.equal(outcome.notice.action, 'generate');
});

test('from 创建题组 the new material is ticked in place instead', () => {
  setUiLanguage('zh');
  const outcome = importOutcome(summary(), { page: 'generate' });
  assert.equal(outcome.page, undefined);
  assert.equal(outcome.highlight, undefined);
  assert.deepEqual(outcome.select, pdf.sourceIds);
  assert.match(outcome.notice.text, /已勾选/);
});

test('a single JSON deck opens its draft; several decks land in 题库', () => {
  setUiLanguage('zh');
  const deck = { id: 'd1', title: '期中复习', cards: [{}, {}, {}] };
  const draft = importOutcome(summary({ documents: [], sourceIds: [], decks: [deck] }), { page: 'sources' });
  assert.equal(draft.openDraft, deck);
  assert.match(draft.notice.text, /期中复习/);
  const many = importOutcome(summary({ documents: [], sourceIds: [], decks: [deck, { ...deck, id: 'd2' }] }), { page: 'sources' });
  assert.equal(many.page, 'library');
  assert.equal(importOutcome(summary({ done: 0, documents: [], sourceIds: [] }), { page: 'library' }), null);
});

test('App wires the hub into the dialog and the empty state, counts documents, and generates from the whole document', async () => {
  const appUi = await loadInteractiveUi(`
    export { default as App } from './ui/App.jsx';
    export { default as ImportHub } from './ui/ImportHub.jsx';
    export { default as Generate } from './ui/Generate.jsx';
    export { appearanceStore } from './ui/use-appearance.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { App, ImportHub, Generate, appearanceStore, setUiLanguage: setAppLanguage } = appUi.exports;
  setAppLanguage('zh');

  const multiPageSources = () => ([
    { id: 'p1', title: '操作系统讲义.pdf · 第 1 页', text: '第一页：进程与线程', courses: ['操作系统'], document: { id: 'doc-os', title: '操作系统讲义.pdf', format: 'pdf', page: 1, totalPages: 3 } },
    { id: 'p2', title: '操作系统讲义.pdf · 第 2 页', text: '第二页：CPU 调度算法', courses: ['操作系统'], document: { id: 'doc-os', title: '操作系统讲义.pdf', format: 'pdf', page: 2, totalPages: 3 } },
    { id: 'p3', title: '操作系统讲义.pdf · 第 3 页', text: '第三页：死锁与同步', courses: ['操作系统'], document: { id: 'doc-os', title: '操作系统讲义.pdf', format: 'pdf', page: 3, totalPages: 3 } },
    { id: 'n1', title: '独立笔记', text: '虚拟内存摘要', courses: ['操作系统'] },
  ]);

  const mountApp = async (initialSources, run) => {
    const store = new Map();
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;
    const root = '/tmp/wp3-app-wiring-test';
    let currentSources = [...initialSources];
    let revision = 1;
    const call = async (action, args) => {
      if (action === 'binding.get') return { root, provider: '', model: '' };
      if (action === 'snapshot') {
        return {
          root,
          fingerprint: `fp-wp3-${revision}`,
          revision,
          contexts: ['system', 'bank', 'study', 'materials', 'authoring', 'generation'],
          courses: [{ id: 'c-os', name: '操作系统' }],
          focus: { mode: 'class', course: '操作系统', courseId: 'c-os', courses: [{ name: '操作系统' }] },
          sources: currentSources,
          decks: [{ id: 'd1', title: 'OS 基础', course: '操作系统', count: 3, available: 3, archived: false }],
          drafts: [],
          runs: [],
          jobs: [],
          settings: {},
          model: { ready: true, label: 'DeepSeek' },
        };
      }
      if (action === 'source.add') {
        const created = { id: 'added-1', title: args.title, text: args.text, courses: args.courses || ['操作系统'] };
        currentSources = [...currentSources, created];
        revision += 1;
        return created;
      }
      if (action === 'usage.frequency.status') return { enabled: false, paused: false };
      if (action === 'board.get') return { revision: 1, columns: [], cards: {} };
      if (action === 'dailyPlan.get') return { date: '2026-10-03', tasks: [], budgetMinutes: 30 };
      if (action === 'notebooks.list') return { notebooks: [] };
      if (action === 'materials.marks.list') return { marks: [] };
      if (action === 'runtime.capabilities') return [];
      return {};
    };

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: (key) => store.delete(key),
      },
    });
    globalThis.requestAnimationFrame = () => 0;
    globalThis.cancelAnimationFrame = () => {};

    try {
      appearanceStore.update({ motion: 'reduced' });
      await withBrowserGlobals(async () => {
        const mounted = appUi.mount(() => appUi.React.createElement(App, { call, host: {} }));
        try {
          await mounted.flush(10);
          await run(mounted);
        } finally {
          mounted.unmount();
        }
      });
    } finally {
      appearanceStore.reset();
      if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
      else delete globalThis.localStorage;
      if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
      else globalThis.requestAnimationFrame = prevRaf;
      if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
      else globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  };

  // 1. Empty Sources page mounts ImportHub directly (no legacy Markdown/text or DocumentImport entry)
  await mountApp([], async (mounted) => {
    const sourcesNav = mounted.find((node) => node.type === 'button' && node.props?.['data-tour'] === 'nav-sources');
    assert.ok(sourcesNav, 'sidebar renders 资料 nav row');
    await mounted.act(() => click(sourcesNav));
    await mounted.flush(8);

    const emptySection = mounted.find((node) => node.type === 'section' && String(node.props?.className || '').includes('sources-empty'));
    assert.ok(emptySection, 'empty Sources page renders .sources-empty');
    assert.ok(mounted.find((node) => node.type === ImportHub, emptySection), 'empty Sources page renders ImportHub');
    assert.ok(mounted.find((node) => node.props?.['data-tour'] === 'import-drop', emptySection), 'ImportHub dropzone is visible in empty Sources');
    assert.doesNotMatch(textOf(emptySection), /导入 Markdown \/ 文本/, 'legacy text import entry is gone');
    assert.equal(mounted.find((node) => typeof node.type === 'function' && node.type.name === 'DocumentImport'), null, 'legacy DocumentImport is not mounted');
  });

  // 2. Populated library: sidebar counts documents (2), dialog uses ImportHub and finishes with highlight, and reader generates from all documentSourceIds
  await mountApp(multiPageSources(), async (mounted) => {
    const sourcesNav = mounted.find((node) => node.type === 'button' && node.props?.['data-tour'] === 'nav-sources');
    assert.ok(sourcesNav, 'sidebar renders 资料 nav row');
    const countBadge = mounted.find((node) => String(node.props?.className || '').includes('nav-count'), sourcesNav);
    assert.ok(countBadge, '资料 nav row renders a trailing document count hint');
    assert.equal(textOf(countBadge).trim(), '2', 'sidebar 资料 row shows 2 documents instead of 4 source pages');

    await mounted.act(() => click(sourcesNav));
    await mounted.flush(8);

    // Open the 添加资料 dialog and confirm ImportHub is mounted inside it and wired to finishImport + highlight
    const addBtn = mounted.find((node) => node.type === 'button' && node.props?.['data-tour'] === 'sources-add');
    assert.ok(addBtn, 'Sources page renders 添加资料 button');
    await mounted.act(() => click(addBtn));
    await mounted.flush(6);

    const dialog = mounted.find((node) => node.type === 'dialog');
    assert.ok(dialog, 'clicking 添加资料 opens a dialog');
    assert.ok(mounted.find((node) => node.type === ImportHub, dialog), '添加资料 dialog renders ImportHub');
    assert.doesNotMatch(textOf(dialog), /导入 Markdown \/ 文本/, 'dialog has no legacy Markdown/text entry');
    assert.equal(mounted.find((node) => typeof node.type === 'function' && node.type.name === 'DocumentImport', dialog), null, 'dialog has no legacy DocumentImport');

    // Paste a new note inside ImportHub to verify onComplete={sources.finishImport} and sourceHighlight
    const pasteTab = mounted.find((node) => node.type === 'button' && textOf(node).includes('粘贴文本'), dialog);
    assert.ok(pasteTab, 'ImportHub offers 粘贴文本 tab');
    await mounted.act(() => click(pasteTab));
    await mounted.flush(4);
    const titleInput = mounted.find((node) => node.type === 'input' && String(node.props?.placeholder || '').includes('设计模式'), mounted.find((n) => n.type === 'dialog'));
    assert.ok(titleInput, 'paste form renders title field');
    await mounted.act(() => titleInput.props.onChange(syntheticEvent({ target: { value: '新增重点笔记' } })));
    await mounted.flush(4);
    const bodyInput = mounted.find((node) => node.type === 'textarea' && String(node.props?.className || '').includes('import-hub__paste-input'), mounted.find((n) => n.type === 'dialog'));
    assert.ok(bodyInput, 'paste form renders text field');
    await mounted.act(() => bodyInput.props.onChange(syntheticEvent({ target: { value: '页表与 TLB 命中率说明。' } })));
    await mounted.flush(4);
    const pasteForm = mounted.find((node) => node.type === 'form' && String(node.props?.className || '').includes('import-hub__paste'));
    await mounted.act(() => pasteForm.props.onSubmit(syntheticEvent()));
    await mounted.flush(10);

    assert.equal(mounted.find((node) => node.type === 'dialog'), null, 'finishing import closes the dialog');
    const highlightedRow = mounted.find((node) => node.type === 'article' && node.props?.['data-new'] === 'true');
    assert.ok(highlightedRow, 'newly imported source is highlighted in 资料');
    assert.match(textOf(highlightedRow), /新增重点笔记/);

    // Open the 3-page PDF document detail and click AI 出题 to verify all documentSourceIds are passed
    const pdfRow = mounted.find((node) => node.type === 'article' && String(node.props?.className || '').includes('source-doc') && textOf(node).includes('操作系统讲义.pdf'));
    assert.ok(pdfRow, 'Sources lists the multi-page PDF document');
    const openBtn = mounted.find((node) => node.type === 'button' && String(node.props?.className || '').includes('source-main'), pdfRow);
    assert.ok(openBtn, 'PDF document row has a main open button');
    await mounted.act(() => click(openBtn));
    await mounted.flush(10);

    const readerDialog = mounted.find((node) => node.type === 'dialog');
    assert.ok(readerDialog, 'clicking the multi-page PDF opens the source reader dialog');
    const readerGenWrap = mounted.find((node) => node.props?.['data-tour'] === 'reader-generate', readerDialog);
    assert.ok(readerGenWrap, 'source reader renders [data-tour="reader-generate"]');
    const readerGenBtn = mounted.find((node) => node.type === 'button' && String(node.props?.className || '').includes('reader-split__main'), readerGenWrap);
    assert.ok(readerGenBtn, 'source reader renders AI 出题 button');
    await mounted.act(() => click(readerGenBtn));
    await mounted.flush(10);

    assert.equal(mounted.find((node) => node.type === 'dialog'), null, 'clicking AI 出题 closes the reader dialog');
    assert.ok(mounted.find((node) => node.props?.['data-usage-area'] === 'generate'), 'App navigates to 创建题组');
    const generateEl = mounted.find((node) => node.type === Generate);
    assert.ok(generateEl, 'Generate view is mounted');
    assert.deepEqual(
      [...generateEl.props.selectedSources].sort(),
      ['p1', 'p2', 'p3'],
      'generating from a multi-page document detail passes all documentSourceIds of that document',
    );
  });
});
