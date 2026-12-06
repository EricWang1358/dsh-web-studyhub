import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nativeSelects } from './helpers/native-selects.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

/* WP28b: the one-click path. The card and Settings lead with "安装检索扩展" and "为这门课建立检索索引";
   MinerU's desktop client is the first converter; command-line, Docker and hand-written configuration sit under 高级. */

const require = createRequire(import.meta.url);
const compiled = await build({ stdin: { contents: `
  export { default as ExtensionPanel, ExtensionUpdateNotice } from './ui/ExtensionPanel.jsx';
  export { default as LargeDocumentCard } from './ui/LargeDocumentCard.jsx';
  export { default as ExtensionsSettings } from './ui/ExtensionsSettings.jsx';
  export * from './ui/retrieval-extension-flow.js';
  export { TOOLS, EXTENSION } from './lib/large-documents.js';
  export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd() },
bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react-dom'], plugins: [nativeSelects], loader: { '.css': 'text', '.json': 'json' }, logLevel: 'silent' });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);
const { ExtensionPanel, ExtensionUpdateNotice, LargeDocumentCard, ExtensionsSettings, runInstall, runUninstall, startIndex, indexProgress, TOOLS, EXTENSION, setUiLanguage } = module.exports;
const h = React.createElement;
const han = /[㐀-鿿]/;
const noop = () => {};
const render = (element, language = 'zh') => { setUiLanguage(language); try { return renderToStaticMarkup(element); } finally { setUiLanguage('zh'); } };
const base = { selected: 'builtin', effective: 'builtin', hostCanSearch: false, providers: [], otherTools: [], companion: { id: 'x', running: false } };
const fresh = { ...base, extension: { canInstall: true, installed: false, enabled: false, desktop: false } };
const installed = { ...base, extension: { canInstall: true, installed: true, enabled: true, version: '2.1.1', desktop: false } };
const running = { ...installed, companion: { id: 'mcp:mcp__studyhub__query_documents', running: true }, hostCanSearch: true };
const plan = { course: '操作系统', pages: 48, toIndex: 48, unchanged: 0, toRemove: 0, chars: 24000, firstRun: true, modelMb: 90, canIndex: true };
const panel = (props, language) => render(h(ExtensionPanel, { call: noop, courses: ['操作系统', '数据库'], defaultCourse: '操作系统', ...props }), language);

/* ---------- the panel ---------- */

test('no host status yet: the panel says nothing rather than guessing', () => {
  assert.equal(panel({ status: null }), '');
});

test('a DSH that cannot install plugins is told so, with the hand-made route named', () => {
  const html = panel({ status: { ...base, extension: { canInstall: false, installed: false, enabled: false, desktop: false } } });
  assert.match(html, /不能在应用内安装/);
  assert.match(html, /高级：手动配置/);
  assert.doesNotMatch(html, /<button[^>]*>(?:<svg.*?<\/svg>)?安装检索扩展/);
});

test('not installed: one primary button, and an honest account of what it does', () => {
  const html = panel({ status: fresh });
  assert.match(html, /sh-btn--primary[^>]*>(?:<svg.*?<\/svg>)?安装检索扩展/);
  assert.equal((html.match(/sh-btn--primary/g) || []).length, 1);
  assert.match(html, /不需要命令行/);
  assert.match(html, /组件/);
  assert.doesNotMatch(html, /为这门课建立检索索引/, 'there is nothing to index with until it is installed');
  assert.doesNotMatch(html, /cordis\.patch\.yml|npx|Docker/);
});

test('the approval dialog lists the build scripts DSH holds back and asks before allowing them', () => {
  const html = panel({ status: fresh, initialApproval: ['onnxruntime-node', 'sharp'] });
  assert.match(html, /role="dialog"|<dialog/);
  assert.match(html, /onnxruntime-node/);
  assert.match(html, /sharp/);
  assert.match(html, /允许并继续/);
  assert.match(html, /取消/);
});

test('installed but not started yet: says so and offers nothing to build with', () => {
  const html = panel({ status: installed });
  assert.match(html, /检索扩展已安装/);
  assert.match(html, /正在启动|重启/);
  assert.doesNotMatch(html, /为这门课建立检索索引/);
});

test('running: the index builder leads, naming the course, the first-run model download and the language caveat', () => {
  const html = panel({ status: running, initialPlan: plan });
  assert.match(html, /为这门课建立检索索引/);
  assert.match(html, /<select/);
  assert.match(html, /操作系统/);
  assert.match(html, /48 页/);
  assert.match(html, /首次需要下载约 90 MB 的检索模型/);
  assert.match(html, /偏英文/);
  assert.match(html, /sh-btn--primary/);
});

test('up to date: nothing to do is said, and the button is off', () => {
  const html = panel({ status: running, initialPlan: { ...plan, toIndex: 0, unchanged: 48, firstRun: false } });
  assert.match(html, /索引已是最新/);
  assert.doesNotMatch(html, /首次需要下载/);
  assert.match(html, /<button[^>]*disabled[^>]*>(?:<svg.*?<\/svg>)?为这门课建立检索索引/);
});

test('progress: the model preparation, then pages counted, with a way to stop', () => {
  const model = panel({ status: running, initialPlan: plan, initialRun: { status: 'running', stage: 'model', done: 0, total: 48, firstRun: true } });
  assert.match(model, /正在准备检索模型/);
  assert.match(model, /首次需要下载/);
  const indexing = panel({ status: running, initialPlan: plan, initialRun: { status: 'running', stage: 'indexing', done: 12, total: 48 } });
  assert.match(indexing, /role="progressbar"[^>]*aria-label="索引进度"[^>]*aria-valuemax="48"[^>]*aria-valuenow="12"/);
  assert.doesNotMatch(indexing, /<progress/);
  assert.match(indexing, /12 \/ 48/);
  assert.match(indexing, /停止/);
  assert.doesNotMatch(indexing, /为这门课建立检索索引/, 'one build at a time');
  assert.deepEqual(indexProgress({ status: 'running', stage: 'indexing', done: 12, total: 48 }).percent, 25);
  assert.equal(indexProgress({ status: 'running', stage: 'model', done: 0, total: 0 }).percent, 0);
});

test('finished, failed and stopped builds each say what happened', () => {
  const complete = panel({ status: running, initialPlan: { ...plan, toIndex: 0, unchanged: 48 }, initialRun: { status: 'complete', course: '操作系统', added: 48, removed: 0, unchanged: 0, failed: [], failedCount: 0, done: 48, total: 48 } });
  assert.match(complete, /已为「操作系统」建立索引/);
  assert.match(complete, /新增 48 页/);
  const failed = panel({ status: running, initialPlan: plan, initialRun: { status: 'failed', error: '没能下载检索模型（网络）', errorCode: 'retrieval-model-download' } });
  assert.match(failed, /没能下载检索模型/);
  assert.match(failed, /下载地址/);
  assert.match(failed, /重试|建立检索索引/);
  assert.match(panel({ status: running, initialPlan: plan, initialRun: { status: 'cancelled' } }), /已停止/);
  const partial = panel({ status: running, initialPlan: plan, initialRun: { status: 'complete', course: 'X', added: 40, removed: 0, unchanged: 0, failed: [{ id: 'a', message: 'parse' }], failedCount: 2 } });
  assert.match(partial, /2 页没能写入/);
});

test('a finished build names the pages with no searchable text once, in its own words, and never as not indexed (#521)', () => {
  const run = { status: 'complete', course: '操作系统', added: 40, removed: 0, unchanged: 0, skipped: 58, failed: [], failedCount: 0, done: 40, total: 40 };
  const html = panel({ status: running, initialPlan: { ...plan, toIndex: 0, unchanged: 48, skipped: 58 }, initialRun: run });
  assert.match(html, /58 页无检索文字（跳过）/);
  assert.doesNotMatch(html, /没建索引|没能写入/);
  assert.doesNotMatch(panel({ status: running, initialPlan: plan, initialRun: { ...run, skipped: 0 } }), /无检索文字/);
  const en = panel({ status: running, initialPlan: { ...plan, toIndex: 0, unchanged: 48, skipped: 58 }, initialRun: { ...run, course: 'OS' }, courses: ['OS'], defaultCourse: 'OS' }, 'en');
  assert.match(en, /58 pages have no searchable text \(skipped\)/);
  assert.doesNotMatch(en, han);
});

test('the panel in English has no Chinese in its own text', () => {
  const states = [{ status: fresh }, { status: fresh, initialApproval: ['sharp'] }, { status: installed }, { status: running, initialPlan: plan },
    { status: running, initialPlan: plan, initialRun: { status: 'running', stage: 'model', done: 0, total: 5 } },
    { status: running, initialPlan: plan, initialRun: { status: 'failed', error: 'x', errorCode: 'retrieval-model-download' } },
    { status: { ...base, extension: { canInstall: false, installed: false, enabled: false, desktop: false } } }];
  for (const props of states) assert.doesNotMatch(panel({ ...props, courses: ['OS'], defaultCourse: 'OS' }, 'en'), han, JSON.stringify(props).slice(0, 80));
});

/* ---------- the flows behind the buttons ---------- */

const answers = values => { const calls = []; return { calls, call: async (action, args) => { calls.push([action, args]); const next = values.shift(); if (next instanceof Error) throw next; return next; } }; };

test('install: straight through, or via the approval step, or refused in words', async () => {
  const direct = answers([{ status: 'installed', restartRequired: false }, { ...running }]);
  assert.deepEqual(await runInstall(direct.call), { phase: 'installed', restartRequired: false, status: running });
  assert.deepEqual(direct.calls.map(entry => entry[0]), ['retrieval.extension.install', 'retrieval.status']);
  const approval = answers([{ status: 'needs-approval', pending: ['sharp'] }]);
  assert.deepEqual(await runInstall(approval.call), { phase: 'approval', pending: ['sharp'] });
  const approved = answers([{ status: 'installed', restartRequired: true }, installed]);
  assert.equal((await runInstall(approved.call, ['sharp'])).restartRequired, true);
  assert.deepEqual(approved.calls[0], ['retrieval.extension.install', { approvedBuilds: ['sharp'] }]);
  const refused = answers([new Error('网络不可用')]);
  assert.deepEqual(await runInstall(refused.call), { phase: 'error', message: '网络不可用' });
});

test('uninstall and start-index report their outcome without throwing', async () => {
  const removed = answers([{ status: 'removed' }, base]);
  assert.deepEqual(await runUninstall(removed.call), { phase: 'removed', status: base });
  assert.equal((await runUninstall(answers([new Error('x')]).call)).phase, 'error');
  const started = answers([{ status: 'running', total: 4 }]);
  assert.deepEqual(await startIndex(started.call, '操作系统'), { phase: 'started', run: { status: 'running', total: 4 } });
  assert.deepEqual(started.calls[0], ['retrieval.index.start', { course: '操作系统' }]);
  const failed = await startIndex(answers([Object.assign(new Error('还没有运行'), { code: 'retrieval-index-unavailable' })]).call, '');
  assert.deepEqual([failed.phase, failed.code], ['error', 'retrieval-index-unavailable']);
});

/* ---------- the card and Settings ---------- */

const card = (props, language) => render(h(LargeDocumentCard, { reason: 'selection', detail: { chars: 700000 }, retrieval: fresh, runnable: true, courses: ['操作系统'], ...props }), language);
const at = (html, pattern) => html.search(pattern);
/* The converter in the card is a deferred view (ui/pdf-conversion-lazy.jsx): the first draw asks for its chunk and shows nothing in its place; wait for it, so every draw below is the card the learner sees once it has loaded. */
card({}); await new Promise(resolve => setTimeout(resolve, 20));

test('the card leads with local MinerU and PaddleOCR online as Option 2; Marker, the desktop client and the rest stay folded', () => {
  const html = card({ reason: 'pdf-size', detail: { name: 'book.pdf', file: { name: 'book.pdf', size: 10_000_000 } } });
  // The old primary card said "download and install the MinerU client, export, drag back"; that is now one of the manual routes.
  assert.match(html, /方案一：本机一键解析/);
  assert.match(html, /开始本地解析/);
  assert.match(html, /方案二：PaddleOCR 在线解析/);
  assert.match(html, /https:\/\/www\.paddleocr\.ai/);
  assert.match(html, /<details class="sh-disclosure mineru-more"(?![^>]* open )[\s\S]*换用其他本机引擎：Marker/, 'Marker stays folded by default');
  assert.doesNotMatch(html, /用 MinerU 解析/, 'the step names the button the card really has');
  assert.doesNotMatch(html, /下载并安装 MinerU 客户端/);
  assert.ok(at(html, /安装检索扩展/) > 0);
  const advanced = at(html, /高级：其他方式（桌面客户端、命令行、Docker）/);
  assert.ok(advanced > 0, 'a disclosure holds the harder routes');
  assert.ok(at(html, /MinerU/) < advanced, 'MinerU comes first');
  assert.ok(at(html, /PaddleOCR 在线解析/) < advanced, 'PaddleOCR online comes before the advanced section');
  assert.ok(at(html, /安装检索扩展/) < advanced, 'the one-click install comes before the advanced part');
  for (const word of ['Docling', 'RAGFlow', 'mcp-local-rag', 'MinerU 桌面客户端 / 本地命令行']) assert.ok(at(html, new RegExp(word)) > advanced, `${word} is under 高级`);
  assert.match(html, /需要命令行/);
  assert.match(html, /需要 Docker/);
});

test('the configuration text is only ever behind 高级：手动配置', () => {
  const html = card({});
  const manual = at(html, /高级：手动配置/);
  assert.ok(manual > 0);
  assert.ok(at(html, /cordis\.patch\.yml/) > manual);
  assert.ok(at(html, /@deepseek-ai\/dsh-mcp-client/) > manual);
  assert.ok(at(html, /复制配置/) > manual);
  assert.equal((html.match(/cordis\.patch\.yml/g) || []).length, 1, 'mentioned once, in the manual section');
});

test('the card offers the install and the index builder where it is shown', () => {
  assert.match(card({ retrieval: fresh }), /sh-btn--primary[^>]*>(?:<svg.*?<\/svg>)?安装检索扩展/);
  assert.match(card({ retrieval: running, initialPlan: plan }), /为这门课建立检索索引/);
  // Without a way to call the host (a static preview) there is no button to press: only the words.
  assert.doesNotMatch(card({ runnable: false, retrieval: fresh }), /sh-btn--primary[^>]*>(?:<svg.*?<\/svg>)?安装检索扩展/);
});

test('while the extension runs but holds no index yet, the status line says it will be used once built', () => {
  assert.match(card({ retrieval: running, initialPlan: plan }), /检索扩展已就绪；建好索引后会自动用它挑选页面/);
  assert.doesNotMatch(card({ retrieval: running, initialPlan: plan }), /还没有选择/);
  assert.doesNotMatch(card({ retrieval: running, initialPlan: plan, courses: ['OS'] }, 'en'), han);
});

test('the card in English', () => {
  for (const reason of ['pdf-size', 'selection', 'long-document']) {
    const html = card({ reason, detail: { name: 'book.pdf', chars: 700000, pages: 400 }, courses: ['OS'] }, 'en');
    assert.doesNotMatch(html, han, reason);
    assert.match(html, /Install the search extension/);
  }
});

test('the catalogue says what each route needs', () => {
  const need = id => TOOLS.find(tool => tool.id === id).needs;
  assert.deepEqual([need('mineru-local'), need('mineru'), need('docling'), need('ragflow'), need('mcp-local-rag')], ['one-click', 'download', 'command-line', 'docker', 'manual']);
  assert.equal(EXTENSION.package, '@ericwang1358/studyhub-retrieval');
});

test('Settings: the extension is the first thing in the section; the choice of other tools and the download address are under 高级', () => {
  const html = render(h(ExtensionsSettings, { initialStatus: fresh, call: noop, courses: ['操作系统'] }));
  assert.match(html, /<legend class="settings-section__title">检索扩展<\/legend>/);
  assert.ok(at(html, /安装检索扩展/) > 0);
  assert.ok(at(html, /安装检索扩展/) < at(html, /高级/));
  assert.match(html, /模型下载地址/);
  const withTool = render(h(ExtensionsSettings, { initialStatus: { ...fresh, hostCanSearch: true, providers: [{ id: 'mcp:mcp__rag__q', kind: 'mcp', label: 'q', server: 'rag' }] }, call: noop, courses: [] }));
  assert.ok(at(withTool, /<select/) > at(withTool, /高级/), 'the provider choice is an advanced setting');
  assert.doesNotMatch(render(h(ExtensionsSettings, { initialStatus: fresh, call: noop, courses: [] }), 'en'), han);
});

test('an outdated extension is said to be outdated and offers the update, not just an uninstall', () => {
  const stale = { ...installed, extension: { ...installed.extension, version: '2.1.2', outdated: true, expected: '2.1.3' } };
  const html = panel({ status: stale });
  assert.match(html, /2\.1\.2/);
  assert.match(html, /2\.1\.3/);
  // It is outdated because this StudyHub brings a changed extension, not because its number is below StudyHub's (every release repacks it).
  assert.match(html, /这一版 StudyHub 带了更新过的检索扩展/);
  assert.doesNotMatch(html, /比当前 StudyHub/);
  assert.match(html, /sh-btn--primary[^>]*>(?:<svg.*?<\/svg>)?更新检索扩展/);
  assert.doesNotMatch(panel({ status: installed }), /更新检索扩展/, 'a current extension has nothing to update');
  const en = panel({ status: stale }, 'en');
  assert.match(en, /Update the search extension/);
  assert.doesNotMatch(en, han);
});

test('the update notice (used in About & updates too) shows only for an outdated extension', () => {
  const stale = { ...installed, extension: { ...installed.extension, version: '2.1.2', outdated: true, expected: '2.1.3' } };
  assert.match(render(h(ExtensionUpdateNotice, { call: noop, status: stale })), /更新检索扩展/);
  assert.equal(render(h(ExtensionUpdateNotice, { call: noop, status: installed })), '');
  assert.equal(render(h(ExtensionUpdateNotice, { call: noop, status: null })), '');
});

/* ---------- single-owner flow rendering between ExtensionPanel and ExtensionUpdateNotice (#2393) ---------- */

const createExtensionHarness = async () => {
  const harness = await loadInteractiveUi(`
    export { default as ExtensionPanel, ExtensionUpdateNotice, extensionUpdateNoticeState, resetExtensionInstallStore } from './ui/ExtensionPanel.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  harness.exports.setUiLanguage('zh');
  return harness;
};

const servicesValue = (call, host = { capabilities: { edition: 'dsh', chat: true } }) => ({
  call,
  act: async () => undefined,
  busy: false,
  notify: noop,
  askInChat: noop,
  host,
  openSettings: noop,
  navigate: noop,
  openModal: noop,
});

const countDialogs = (mounted) => mounted.findAll((node) => node.type === 'dialog' || (node.type === 'div' && node.props?.role === 'dialog')).length;
const countErrors = (mounted) => mounted.findAll((node) => node.type === 'strong' && mounted.text(node) === '没能完成').length;
const countDiagBars = (mounted) => mounted.findAll((node) => node.type === 'span' && /\bsh-diag-actions\b/.test(node.props?.className || '')).length;
const countCancelled = (mounted) => mounted.findAll((node) => node.type === 'div' && /\bsh-inline--info\b/.test(node.props?.className || '') && mounted.text(node).includes('已取消安装。')).length;

async function readDiagnosticText(mounted) {
  const summary = mounted.find((node) => node.type === 'summary' && mounted.text(node).includes('看看会复制什么'));
  assert.ok(summary, 'expected diagnostic preview toggle');
  const details = mounted.find((node) => node.type === 'details' && /\bsh-diagnostic-copy__fold\b/.test(node.props?.className || ''));
  assert.ok(details?.props?.onToggle, 'expected details onToggle');
  await mounted.act(() => details.props.onToggle({ currentTarget: { open: true } }));
  const textarea = mounted.find((node) => node.type === 'textarea' && /\bsh-diagnostic-copy__text\b/.test(node.props?.className || ''));
  assert.ok(textarea, 'expected diagnostic textarea after opening fold');
  return textarea.props.value;
}

test('outdated ExtensionPanel renders exactly one ApprovalDialog, one error banner, and one update DiagnosticBar', async (t) => {
  await withBrowserGlobals(async () => {
    const ui = await createExtensionHarness();
    const { ExtensionPanel: Panel, StudyServicesContext, resetExtensionInstallStore } = ui.exports;
    t.after(() => resetExtensionInstallStore());
    const R = ui.React;
    const stale = { ...installed, extension: { ...installed.extension, version: '2.1.2', outdated: true, expected: '2.1.3' } };

    // 1. needs-approval -> single modal (not two stacked dialogs).
    let mode = 'approval';
    const call = async (action) => {
      if (action !== 'retrieval.extension.install') return null;
      if (mode === 'approval') return { status: 'needs-approval', pending: ['onnxruntime-node', 'sharp'] };
      if (mode === 'cancel') throw Object.assign(new Error('cancelled'), { code: 'extension-install-cancelled' });
      throw new Error('registry unreachable');
    };
    const mounted = ui.mount(() => R.createElement(StudyServicesContext.Provider, { value: servicesValue(call) },
      R.createElement(Panel, { status: stale, courses: ['操作系统'], defaultCourse: '操作系统' })));
    t.after(() => mounted.unmount());

    const updateBtn = mounted.find((node) => node.type === 'button' && mounted.text(node).includes('更新检索扩展'));
    assert.ok(updateBtn);
    await mounted.act(() => click(updateBtn));
    await mounted.flush();
    assert.equal(countDialogs(mounted), 1, 'outdated panel must render exactly one ApprovalDialog');

    // 2. failure -> single 没能完成 banner and single DiagnosticBar carrying extension-update-failed (not extension-install-failed).
    mode = 'error';
    resetExtensionInstallStore();
    mounted.rerender();
    const retryBtn = mounted.find((node) => node.type === 'button' && mounted.text(node).includes('更新检索扩展'));
    await mounted.act(() => click(retryBtn));
    await mounted.flush();
    assert.equal(countErrors(mounted), 1, 'outdated panel must render exactly one error banner');
    assert.equal(countDiagBars(mounted), 1, 'outdated panel must render exactly one DiagnosticBar');
    const diagText = await readDiagnosticText(mounted);
    assert.match(diagText, /code: extension-update-failed/);
    assert.doesNotMatch(diagText, /code: extension-install-failed/);

    // 3. initialApproval preview prop on a fresh outdated panel mount also renders exactly one dialog.
    mounted.unmount();
    resetExtensionInstallStore();
    const previewMount = ui.mount(() => R.createElement(StudyServicesContext.Provider, { value: servicesValue(call) },
      R.createElement(Panel, { status: stale, initialApproval: ['sharp'] })));
    t.after(() => previewMount.unmount());
    assert.equal(countDialogs(previewMount), 1, 'outdated panel with initialApproval must render exactly one ApprovalDialog');
  });
});

test('stuck (restartFailed) ExtensionPanel and Desktop non-updatable outdated panel never duplicate modal, error, diagnostic bar, or cancel notice', async (t) => {
  await withBrowserGlobals(async () => {
    const ui = await createExtensionHarness();
    const { ExtensionPanel: Panel, StudyServicesContext, resetExtensionInstallStore } = ui.exports;
    t.after(() => resetExtensionInstallStore());
    const R = ui.React;
    const stuckStatus = {
      ...installed,
      extension: { ...installed.extension, version: '2.1.2', restartFailed: { pending: '2.1.3', running: '2.1.2' } },
    };

    let mode = 'approval';
    const call = async (action) => {
      if (action !== 'retrieval.extension.install') return null;
      if (mode === 'approval') return { status: 'needs-approval', pending: ['onnxruntime-node'] };
      if (mode === 'cancel') throw Object.assign(new Error('cancelled'), { code: 'extension-install-cancelled' });
      throw new Error('reinstall failed');
    };
    const mounted = ui.mount(() => R.createElement(StudyServicesContext.Provider, { value: servicesValue(call) },
      R.createElement(Panel, { status: stuckStatus, courses: ['操作系统'], defaultCourse: '操作系统' })));
    t.after(() => mounted.unmount());

    const clickReinstall = async () => {
      const btn = mounted.find((node) => node.type === 'button' && mounted.text(node).includes('重新安装检索扩展'));
      assert.ok(btn, 'expected reinstall button in stuck branch');
      await mounted.act(() => click(btn));
      await mounted.flush();
    };

    await clickReinstall();
    assert.equal(countDialogs(mounted), 1, 'stuck panel must render exactly one ApprovalDialog');

    mode = 'error';
    resetExtensionInstallStore();
    mounted.rerender();
    await clickReinstall();
    assert.equal(countErrors(mounted), 1, 'stuck panel must render exactly one error banner');
    assert.equal(countDiagBars(mounted), 1, 'stuck panel must render exactly one DiagnosticBar');
    assert.match(await readDiagnosticText(mounted), /code: extension-update-failed/);

    mode = 'cancel';
    resetExtensionInstallStore();
    mounted.rerender();
    await clickReinstall();
    assert.equal(countCancelled(mounted), 1, 'stuck panel must render exactly one cancelled notice');

    // Desktop host where extension.canInstall === false still mounts ExtensionUpdateNotice in outdated mode:
    // the shared cancelled/error/dialog state must still render once, never twice, and IndexBuilder keeps its primary button.
    const desktopHost = { capabilities: { edition: 'desktop', chat: false } };
    const desktopNonUpdatable = {
      ...running,
      extension: {
        ...running.extension,
        desktop: true,
        desktopHost: true,
        source: 'dsh',
        canInstall: false,
        canUninstall: false,
        canInstallStandalone: false,
        outdated: true,
        version: '4.7.0',
        expected: '4.15.1',
      },
    };
    mounted.rerender(() => R.createElement(StudyServicesContext.Provider, { value: servicesValue(call, desktopHost) },
      R.createElement(Panel, { status: desktopNonUpdatable, courses: ['操作系统'], defaultCourse: '操作系统', initialPlan: plan })));
    assert.equal(countCancelled(mounted), 1, 'Desktop non-updatable outdated panel must not duplicate cancelled notice');
    const primaryIndexBtns = mounted.findAll((node) => node.type === 'button' && /\bsh-btn--primary\b/.test(node.props?.className || '') && mounted.text(node).includes('为这门课建立检索索引'));
    assert.equal(primaryIndexBtns.length, 1, 'IndexBuilder stays primary when ExtensionUpdateNotice has no primary update button');
  });
});

test('non-update ExtensionPanel flows (fresh install, up-to-date standalone install) and standalone ExtensionUpdateNotice keep single modal, error, and DiagnosticBar', async (t) => {
  await withBrowserGlobals(async () => {
    const ui = await createExtensionHarness();
    const { ExtensionPanel: Panel, ExtensionUpdateNotice: Notice, StudyServicesContext, resetExtensionInstallStore } = ui.exports;
    t.after(() => resetExtensionInstallStore());
    const R = ui.React;

    let mode = 'approval';
    const call = async (action) => {
      if (action !== 'retrieval.extension.install') return null;
      if (mode === 'approval') return { status: 'needs-approval', pending: ['sharp'] };
      if (mode === 'cancel') throw Object.assign(new Error('cancelled'), { code: 'extension-install-cancelled' });
      throw new Error('download timed out');
    };

    // 1. Fresh install (not installed): ExtensionPanel owns dialog, error + install diagnostic, and cancelled notice.
    const freshMount = ui.mount(() => R.createElement(StudyServicesContext.Provider, { value: servicesValue(call) },
      R.createElement(Panel, { status: fresh, courses: ['操作系统'], defaultCourse: '操作系统' })));
    t.after(() => freshMount.unmount());

    await freshMount.act(() => click(freshMount.find((node) => node.type === 'button' && freshMount.text(node).includes('安装检索扩展'))));
    await freshMount.flush();
    assert.equal(countDialogs(freshMount), 1, 'fresh install panel still renders ApprovalDialog');

    mode = 'error';
    resetExtensionInstallStore();
    freshMount.rerender();
    await freshMount.act(() => click(freshMount.find((node) => node.type === 'button' && freshMount.text(node).includes('安装检索扩展'))));
    await freshMount.flush();
    assert.equal(countErrors(freshMount), 1, 'fresh install panel still renders error banner');
    assert.equal(countDiagBars(freshMount), 1, 'fresh install panel still renders DiagnosticBar');
    assert.match(await readDiagnosticText(freshMount), /code: extension-install-failed/);

    // 2. Installed & up-to-date Desktop reusing DSH (standalone install button): ExtensionPanel owns flow.
    const desktopHost = { capabilities: { edition: 'desktop', chat: false } };
    const desktopReusing = {
      ...running,
      extension: {
        ...running.extension,
        desktop: true,
        desktopHost: true,
        source: 'dsh',
        canInstall: true,
        canUninstall: false,
        canInstallStandalone: true,
        outdated: false,
      },
    };
    mode = 'approval';
    resetExtensionInstallStore();
    freshMount.rerender(() => R.createElement(StudyServicesContext.Provider, { value: servicesValue(call, desktopHost) },
      R.createElement(Panel, { status: desktopReusing, courses: ['操作系统'], defaultCourse: '操作系统', initialPlan: plan })));
    await freshMount.act(() => click(freshMount.find((node) => node.type === 'button' && freshMount.text(node).includes('独立安装到桌面版'))));
    await freshMount.flush();
    assert.equal(countDialogs(freshMount), 1, 'up-to-date panel still renders ApprovalDialog for standalone install');

    mode = 'error';
    resetExtensionInstallStore();
    freshMount.rerender();
    await freshMount.act(() => click(freshMount.find((node) => node.type === 'button' && freshMount.text(node).includes('独立安装到桌面版'))));
    await freshMount.flush();
    assert.equal(countErrors(freshMount), 1, 'up-to-date panel still renders error banner for standalone install');
    assert.equal(countDiagBars(freshMount), 1, 'up-to-date panel still renders DiagnosticBar for standalone install');
    assert.match(await readDiagnosticText(freshMount), /code: extension-install-failed/);
    freshMount.unmount();

    // 3. Standalone ExtensionUpdateNotice (UpdateCenter.jsx caller): remains self-contained.
    const stale = { ...installed, extension: { ...installed.extension, version: '2.1.2', outdated: true, expected: '2.1.3' } };
    mode = 'approval';
    resetExtensionInstallStore();
    const standalone = ui.mount(() => R.createElement(StudyServicesContext.Provider, { value: servicesValue(call) },
      R.createElement(Notice, { status: stale })));
    t.after(() => standalone.unmount());
    await standalone.act(() => click(standalone.find((node) => node.type === 'button' && standalone.text(node).includes('更新检索扩展'))));
    await standalone.flush();
    assert.equal(countDialogs(standalone), 1, 'standalone ExtensionUpdateNotice renders its own ApprovalDialog');

    mode = 'error';
    resetExtensionInstallStore();
    standalone.rerender();
    await standalone.act(() => click(standalone.find((node) => node.type === 'button' && standalone.text(node).includes('更新检索扩展'))));
    await standalone.flush();
    assert.equal(countErrors(standalone), 1, 'standalone ExtensionUpdateNotice renders its own error banner');
    assert.equal(countDiagBars(standalone), 1, 'standalone ExtensionUpdateNotice renders its own DiagnosticBar');
    assert.match(await readDiagnosticText(standalone), /code: extension-update-failed/);

    // 4. pendingRestart (updated branch): ExtensionUpdateNotice does not own the flow, so ExtensionPanel still surfaces shared error once.
    const pendingRestartStatus = {
      ...installed,
      extension: { ...installed.extension, version: '2.1.2', outdated: true, expected: '2.1.3', pendingRestart: '2.1.3' },
    };
    const pendingMount = ui.mount(() => R.createElement(StudyServicesContext.Provider, { value: servicesValue(call) },
      R.createElement(Panel, { status: pendingRestartStatus })));
    t.after(() => pendingMount.unmount());
    assert.equal(countErrors(pendingMount), 1, 'pendingRestart panel still surfaces shared error once via ExtensionPanel');
    assert.equal(countDiagBars(pendingMount), 1, 'pendingRestart panel still surfaces DiagnosticBar once via ExtensionPanel');

    // 5. Pure single-source-of-truth state helper covers every branch including post-restart stuck recovery.
    const { extensionUpdateNoticeState: stateOf } = ui.exports;
    assert.deepEqual(stateOf(fresh), { mode: 'none', stuck: null, pendingRestart: null, appliedNow: false, canUpdate: false, ownsFlow: false, showsPrimary: false });
    assert.equal(stateOf(stale).ownsFlow, true);
    assert.equal(stateOf(stale).showsPrimary, true);
    assert.equal(stateOf({ ...stale, extension: { ...stale.extension, canInstall: false } }).ownsFlow, true);
    assert.equal(stateOf({ ...stale, extension: { ...stale.extension, canInstall: false } }).showsPrimary, false);
    assert.equal(stateOf(pendingRestartStatus).mode, 'updated');
    assert.equal(stateOf(pendingRestartStatus).ownsFlow, false);
    const restartedStuck = stateOf(
      { ...installed, boot: 'boot-2', extension: { ...installed.extension, restartFailed: { pending: '2.1.3', running: '2.1.2' } } },
      { done: true, restart: true, boot: 'boot-1' },
    );
    assert.equal(restartedStuck.mode, 'stuck');
    assert.equal(restartedStuck.ownsFlow, true);
    assert.equal(restartedStuck.showsPrimary, true);
  });
});
