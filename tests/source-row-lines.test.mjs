import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nativeSelects } from './helpers/native-selects.mjs';
import { loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

/* A 资料 row has the title, one line of facts and the status line. The facts are the course, the format, the pages and the characters; a reminder the learner has
   to act on (文字偏少，核对正文) is its own warning Badge beside the title, not a grey phrase inside the facts; the start of the text is not in the row at all (#676). */

const require = createRequire(import.meta.url);
const compiled = await build({ stdin: { contents: `
  export { default as Sources } from './ui/Sources.jsx';
  export { setUiLanguage } from './ui/i18n.js';`, resolveDir: process.cwd() },
bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react-dom'], plugins: [nativeSelects], loader: { '.css': 'text', '.json': 'json' }, logLevel: 'silent' });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);
const { Sources, setUiLanguage } = module.exports;
const h = React.createElement;
const han = /[㐀-鿿]/;
const render = (element, language = 'zh') => { setUiLanguage(language); try { return renderToStaticMarkup(element); } finally { setUiLanguage('zh'); } };
const text = html => html.replace(/<span[^>]*role="tooltip"[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const EXCERPT = '索引是一种额外维护的数据结构，它让数据库在查询时不必逐行扫描整张表';
const now = new Date().toISOString();
const scanned = (extra = {}) => Array.from({ length: 3 }, (_, index) => ({ id: `idx-p${index + 1}`, title: `数据库索引入门 · p.${index + 1}`, text: `${EXCERPT}${'。第'.repeat(20)}`, createdAt: now,
  courses: [], document: { id: 'a'.repeat(64), page: index + 1, totalPages: 3, format: 'pdf', filename: 'idx.pdf', bookTitle: '数据库索引入门', extractionVersion: 2, materialId: `document-${'a'.repeat(64)}-pdf`, ...extra } }));
const plain = { id: 'note-1', title: '观察者模式笔记', text: '观察者模式定义了一种一对多的依赖关系。'.repeat(10), createdAt: now, courses: [] };
const page = (sources, language = 'zh') => render(h(Sources, { data: { root: '/lib', sources, focus: { courses: [] }, contexts: ['materials'] }, busy: false, act() {}, call() {}, setModal() {}, onGenerate() {} }), language);
/** The markup of one row: from its <article> to the next one. */
const rows = html => html.split('<article ').slice(1).map(row => `<article ${row.split('</article>')[0]}`);
/** The facts line: from its span to the status line that follows it. */
const factsOf = row => row.split('<span class="source-doc__meta">')[1]?.split('<span class="source-doc__status">')[0] ?? '';

test('the facts line holds the course, format, pages and characters, and nothing the learner has to act on or read', () => {
  const [row] = rows(page(scanned({ sparseText: true })));
  const facts = text(factsOf(row));
  assert.ok(facts.length > 0, 'the facts line is there');
  assert.match(facts, /未分类/);
  assert.match(facts, /PDF/);
  assert.match(facts, /3 页/);
  assert.match(facts, /字符/);
  assert.doesNotMatch(facts, /文字偏少|核对正文/, 'the reminder is not a grey phrase among the facts');
  assert.doesNotMatch(row, new RegExp(EXCERPT.slice(0, 12)), 'the start of the text is not in the row');
  const [note] = rows(page([plain]));
  assert.doesNotMatch(note, /观察者模式定义了/, 'neither is it for a pasted note');
});

test('a reminder is a warning Badge beside the title, one for each thing to check', () => {
  const [row] = rows(page(scanned({ sparseText: true, warnings: ['layout'] })));
  const title = row.match(/<strong class="source-title"[\s\S]*?<\/strong>/)[0];
  const badges = [...title.matchAll(/<span class="sh-badge[^"]*"[^>]*data-tone="warning"[^>]*>([\s\S]*?)<\/span>/g)].map(match => text(match[1]).trim());
  assert.ok(badges.some(label => label.includes('文字偏少，核对正文')), `the sparse-text reminder is a Badge in the title line: ${JSON.stringify(badges)}`);
  assert.ok(badges.some(label => label.includes('排版复杂，建议对照原文')), `so is the layout one: ${JSON.stringify(badges)}`);
});

test('renaming a row in place says nothing more: the row shows the new name when the field closes (#677)', async () => {
  const interactive = await loadInteractiveUi(`
    export { default as Sources } from './ui/Sources.jsx';
    export { ToastContext } from './ui/components/index.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { Sources, ToastContext, StudyServicesContext, setUiLanguage } = interactive.exports;
  // RenameField selects its text input on mount; give the harness input ref stub a no-op select().
  const origCreateElement = interactive.React.createElement;
  interactive.React.createElement = (type, props, ...children) => {
    if (type === 'input' && props?.ref && typeof props.ref === 'object') {
      const targetRef = props.ref;
      return origCreateElement(type, {
        ...props,
        ref: (el) => {
          if (el && typeof el.select !== 'function') el.select = () => {};
          targetRef.current = el;
        },
      }, ...children);
    }
    return origCreateElement(type, props, ...children);
  };
  const ih = interactive.React.createElement;
  setUiLanguage('zh');

  const actCalls = [];
  const toastCalls = [];
  const notifyCalls = [];
  const toastSpy = {
    show: (...args) => toastCalls.push(['show', ...args]),
    info: (...args) => toastCalls.push(['info', ...args]),
    success: (...args) => toastCalls.push(['success', ...args]),
    warning: (...args) => toastCalls.push(['warning', ...args]),
    error: (...args) => toastCalls.push(['error', ...args]),
    dismiss: () => {},
  };
  const act = async (action, args, onResult, options) => {
    actCalls.push({ action, args, options });
    return { ok: true };
  };
  const call = async () => ({});
  const study = {
    act,
    call,
    busy: false,
    notify: (...args) => notifyCalls.push(args),
    askInChat: () => {},
    host: {},
    openSettings: () => {},
    navigate: () => {},
    openModal: () => {},
  };

  await withBrowserGlobals(async () => {
    const renamedSource = { ...plain, document: undefined, renamedFrom: '原始笔记.md' };
    const mounted = interactive.mount(ih(
      ToastContext.Provider,
      { value: toastSpy },
      ih(StudyServicesContext.Provider, { value: study }, ih(Sources, {
        data: { root: '/lib', sources: [renamedSource], focus: { courses: [] }, contexts: ['materials'] },
        setModal() {},
        onGenerate() {},
      })),
    ));
    try {
      // Press F2 on the row title to open the inline rename editor.
      const titleBtn = mounted.find(n => n.type === 'button' && String(n.props?.className || '').includes('source-main'));
      assert.ok(titleBtn, 'source row title button renders');
      await mounted.act(() => {
        titleBtn.props.onKeyDown(syntheticEvent({ key: 'F2', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }));
      });
      const input = mounted.find(n => n.type === 'input' && n.props?.className === 'rename-field__input');
      assert.ok(input, 'inline rename input opens on F2');
      await mounted.act(() => { input.props.onChange({ target: { value: '观察者模式详解' } }); });
      const form = mounted.find(n => n.type === 'form' && String(n.props?.className || '').includes('rename-field'));
      await mounted.act(() => { form.props.onSubmit(syntheticEvent()); });
      await mounted.flush(6);

      assert.equal(actCalls.length, 1, 'rename sends materials.document.rename');
      assert.equal(actCalls[0].action, 'materials.document.rename');
      assert.deepEqual(actCalls[0].args, { sourceId: 'note-1', expectedTitle: '观察者模式笔记', title: '观察者模式详解' });
      assert.equal(mounted.find(n => n.type === 'form' && String(n.props?.className || '').includes('rename-field')), null, 'rename field closes after save');
      assert.deepEqual(toastCalls, [], 'no toast repeats the name the row now shows');
      assert.deepEqual(notifyCalls, [], 'no notify banner repeats the name the row now shows');
    } finally {
      mounted.unmount();
    }
  });
});

test('a row with nothing to check has no warning Badge, and the English rows are English', () => {
  const [row] = rows(page([plain]));
  assert.doesNotMatch(row, /data-tone="warning"/);
  const [english] = rows(page(scanned({ sparseText: true }), 'en'));
  const title = english.match(/<strong class="source-title"[\s\S]*?<\/strong>/)[0];
  assert.match(title, /data-tone="warning"/);
  assert.doesNotMatch(text(english.replace(/数据库索引入门/g, '').replace(new RegExp(EXCERPT, 'g'), '')), han);
});
