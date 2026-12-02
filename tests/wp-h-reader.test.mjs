import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { readText } from '../scripts/qa/css-tools.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

// UI wave 2 · WP-H: the reader's overlays use the shared primitives (#81 #88 #102 #79 #83 #146).
const readCss = (path) => parseCss(readText(path));
const m = await loadUi(`
  export { default as TranslationBlock } from './ui/document-preview/translation/TranslationBlock.jsx';
  export { default as FloatingTranslation } from './ui/document-preview/translation/FloatingTranslation.jsx';
  export { default as GlossaryDialog } from './ui/document-preview/translation/GlossaryDialog.jsx';
  export { default as PagePeekView } from './ui/document-preview/peek/PagePeekView.jsx';
  export { default as OutlinePanel } from './ui/document-preview/reader/OutlinePanel.jsx';
  export { default as Composer } from './ui/board/Composer.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);
const h = React.createElement;
const noop = () => {};
const html = (type, props = {}, ...children) => renderToStaticMarkup(h(type, props, ...children));
const item = { key: 'p1', kind: 'paragraph', text: '平台让两类用户找到彼此。', version: 1, history: [], warnings: [] };
const classesOf = (node) => String(node?.props?.className || '').split(/\s+/).filter(Boolean);

const dompurifyStubPlugin = {
  name: 'dompurify-stub',
  setup(builder) {
    builder.onResolve({ filter: /^dompurify$/ }, () => ({ path: 'dompurify-stub', namespace: 'dompurify-stub' }));
    builder.onLoad({ filter: /.*/, namespace: 'dompurify-stub' }, () => ({ contents: 'export default { sanitize: (s) => s };', loader: 'js' }));
  },
};

const interactive = await loadInteractiveUi(`
  export { default as TranslationBlock } from './ui/document-preview/translation/TranslationBlock.jsx';
  export { default as FloatingTranslation } from './ui/document-preview/translation/FloatingTranslation.jsx';
  export { default as useBilingual } from './ui/document-preview/translation/useBilingual.jsx';
  export { default as OutlinePanel } from './ui/document-preview/reader/OutlinePanel.jsx';
  export { default as DocumentViewer } from './ui/document-preview/DocumentViewer.jsx';
  export { default as Dialog } from './ui/components/Dialog.jsx';
  export { default as Menu } from './ui/components/Menu.jsx';
  export { ToastContext, createToastApi } from './ui/components/Feedback.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`, { plugins: [dompurifyStubPlugin] });

function createEventDoc() {
  const listeners = new Map();
  return {
    body: { contains: () => false, addEventListener() {}, removeEventListener() {} },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      listeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    },
    dispatch(type, event, capture = false) {
      for (const fn of [...(listeners.get(`${type}:${Boolean(capture)}`) || [])]) {
        fn(event);
      }
    },
  };
}

test('a translation block\'s ⋯ is the shared Menu, and its warnings are InlineMessages (#79 #88)', async () => {
  m.setUiLanguage('zh');
  const out = html(m.TranslationBlock, { state: 'ok', item: { ...item, warnings: ['numbers'], outdated: true }, target: 'zh', open: true, onToggle: noop, onCopy: noop, onDelete: noop,
    onRetranslate: noop, onGlossary: noop, onCancel: noop });
  assert.match(out, /<button[^>]*aria-haspopup="menu"[^>]*aria-label="这段译文的更多操作"|<button[^>]*aria-label="这段译文的更多操作"[^>]*aria-haspopup="menu"/);
  assert.doesNotMatch(out, /tr-menu__list|tr-iconbtn|class="tr-menu"/);
  assert.doesNotMatch(out, /is-warning/);
  assert.match(out, /sh-inline--warning[^]*译文里的数字和原文对不上/);
  assert.match(out, /sh-inline--warning[^]*术语表改过了，这段译文可能不一致/);

  await withBrowserGlobals(async () => {
    interactive.exports.setUiLanguage('zh');
    let glossaryOpened = 0;
    const mounted = interactive.mount(() => interactive.React.createElement(interactive.exports.TranslationBlock, {
      state: 'ok',
      item: { ...item, warnings: ['numbers'], outdated: true },
      target: 'zh',
      open: true,
      onToggle: noop,
      onDelete: noop,
      onRetranslate: noop,
      onGlossary: () => { glossaryOpened += 1; },
      onCancel: noop,
    }));
    try {
      assert.equal(mounted.find((n) => n.props?.role === 'menu'), null, 'menu starts closed');
      const trigger = mounted.find((n) => n.type === 'button' && n.props['aria-haspopup'] === 'menu');
      assert.ok(trigger, 'Menu trigger renders');
      assert.equal(trigger.props['aria-expanded'], false);

      await mounted.act(() => click(trigger));
      const menu = mounted.find((n) => n.props?.role === 'menu');
      assert.ok(menu, 'clicking ⋯ opens shared role="menu"');
      const openTrigger = mounted.find((n) => n.type === 'button' && n.props['aria-haspopup'] === 'menu');
      assert.equal(openTrigger.props['aria-expanded'], true);
      assert.equal(openTrigger.props['aria-controls'], menu.props.id);

      const items = mounted.findAll((n) => n.props?.role === 'menuitem', menu);
      assert.deepEqual(items.map((n) => mounted.text(n)), ['复制译文', '重新翻译…', '术语表…', '删除这段翻译']);

      const glossaryItem = items.find((n) => mounted.text(n) === '术语表…');
      await mounted.act(() => click(glossaryItem));
      assert.equal(glossaryOpened, 1);
      assert.equal(mounted.find((n) => n.props?.role === 'menu'), null, 'selecting item closes Menu');

      const retranslateBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '重新翻译');
      assert.ok(retranslateBtn, 'outdated InlineMessage offers retranslate action');
      await mounted.act(() => click(retranslateBtn));
      assert.ok(mounted.find((n) => n.type === 'form' && classesOf(n).includes('tr-ask')), 'retranslate action opens AskForm');
    } finally {
      mounted.unmount();
    }
  });
});

test('a pending translation shows the shared Spinner and no private tr-spin keyframes remain (#102)', async () => {
  m.setUiLanguage('zh');
  const pending = html(m.TranslationBlock, { state: 'pending', target: 'zh', onCancel: noop });
  assert.match(pending, /role="status"[^]*sh-spinner/);

  await withBrowserGlobals(async () => {
    interactive.exports.setUiLanguage('zh');
    let cancelled = 0;
    const mounted = interactive.mount(() => interactive.React.createElement(interactive.exports.TranslationBlock, {
      state: 'pending',
      item,
      target: 'zh',
      open: true,
      onToggle: noop,
      onDelete: noop,
      onRetranslate: noop,
      onGlossary: noop,
      onCancel: () => { cancelled += 1; },
    }));
    try {
      const status = mounted.find((n) => n.props?.role === 'status');
      assert.ok(status, 'pending retranslation renders status region');
      assert.ok(mounted.find((n) => classesOf(n).includes('sh-spinner'), status), 'pending retranslation uses shared Spinner');
      const cancelBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '取消', status);
      await mounted.act(() => click(cancelBtn));
      assert.equal(cancelled, 1);
    } finally {
      mounted.unmount();
    }
  });

  const trSheet = readCss('ui/document-preview/translation/translation.css');
  assert.equal(
    trSheet.blocks.some((b) => /tr-spin/.test(b.prelude)) || trSheet.declarations.some((d) => /tr-spin/.test(d.value)),
    false,
    'translation.css has no private tr-spin keyframes or animation',
  );
  assert.ok(
    trSheet.declarations.some((d) => d.ctx.at(-1)?.includes(".tr-mark[data-tr-state='translating']") && d.prop === 'animation' && /^sh-spin\b/.test(d.value)),
    'the 译 mark spinner reuses the shared sh-spin keyframes',
  );
});

test('the floating translation card is a Popover with a CloseButton, not a bare × (#81 #83)', async () => {
  m.setUiLanguage('zh');
  const out = html(m.FloatingTranslation, { onClose: noop }, h('p', null, '译文'));
  assert.match(out, /class="tr-float"/);
  assert.doesNotMatch(out, /class="tr-float"[^>]*style=/, 'the card is placed against the selection by the shared anchoring, not by coordinates in state (#231)');
  assert.match(out, /role="dialog"/);
  assert.match(out, /aria-label="关闭"/);
  assert.match(out, /sh-btn--icon/);
  assert.doesNotMatch(out, />×</);
  assert.match(out, /译文/);

  const eventDoc = createEventDoc();
  await withBrowserGlobals(async () => {
    interactive.exports.setUiLanguage('zh');
    let closed = 0;
    const mounted = interactive.mount(() => interactive.React.createElement(
      interactive.exports.FloatingTranslation,
      { onClose: () => { closed += 1; } },
      interactive.React.createElement('p', null, '浮动译文'),
    ));
    try {
      const dialog = mounted.find((n) => n.props?.role === 'dialog' && classesOf(n).includes('sh-popover'));
      assert.ok(dialog, 'FloatingTranslation mounts shared Popover dialog');
      assert.equal(dialog.props['data-placement'], 'bottom-start');
      const closeBtn = mounted.find((n) => n.type === 'button' && classesOf(n).includes('tr-float__close'));
      assert.ok(closeBtn, 'FloatingTranslation renders CloseButton');
      assert.ok(classesOf(closeBtn).includes('sh-btn--icon'));
      assert.equal(closeBtn.props['aria-label'], '关闭');
      assert.ok(mounted.find((n) => n.type === 'svg', closeBtn), 'CloseButton renders SVG icon');
      assert.doesNotMatch(mounted.text(closeBtn), /×/);

      await mounted.act(() => click(closeBtn));
      assert.equal(closed, 1);

      await mounted.act(() => {
        eventDoc.dispatch('keydown', syntheticEvent({ key: 'Escape', target: eventDoc.body }), true);
      });
      assert.equal(closed, 2, 'Escape closes FloatingTranslation Popover via useDismiss');
    } finally {
      mounted.unmount();
    }

    // Exercise useBilingual in 原文 (view === 'text') mode to verify it renders FloatingTranslation (not a bare button)
    const viewerListeners = new Map();
    const pageEl = {
      dataset: {},
      closest: (sel) => (sel === '.reader-page' ? pageEl : sel === '.study-document-viewer' ? viewerEl : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 600, bottom: 800, width: 600, height: 800 }),
    };
    const viewerEl = {
      addEventListener(type, fn) {
        if (!viewerListeners.has(type)) viewerListeners.set(type, new Set());
        viewerListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        viewerListeners.get(type)?.delete(fn);
      },
    };
    const textNode = {
      nodeType: 3,
      data: 'Platform connects two sides.',
      textContent: 'Platform connects two sides.',
      parentElement: null,
    };
    const bodyEl = {
      ownerDocument: globalThis.document,
      contains: (node) => node === bodyEl || node === textNode,
      closest: (sel) => (sel === '.reader-page' ? pageEl : sel === '.study-document-viewer' ? viewerEl : null),
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 600, bottom: 800, width: 600, height: 800 }),
    };
    textNode.parentElement = bodyEl;
    const scrollerEl = {
      clientWidth: 900,
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 600, bottom: 800, width: 600, height: 800 }),
    };
    const range = {
      startContainer: textNode,
      startOffset: 0,
      endContainer: textNode,
      endOffset: 17,
      commonAncestorContainer: bodyEl,
      toString: () => 'Platform connects',
      cloneRange: () => range,
      selectNodeContents() {},
      setEnd() {},
      setStart() {},
      comparePoint: () => 0,
      getClientRects: () => [{ left: 10, top: 20, right: 110, bottom: 40, width: 100, height: 20 }],
      getBoundingClientRect: () => ({ left: 10, top: 20, right: 110, bottom: 40, width: 100, height: 20 }),
    };
    globalThis.window.getSelection = () => ({
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => range,
      removeAllRanges() {},
      addRange() {},
    });
    globalThis.document.createTreeWalker = () => {
      let done = false;
      return {
        nextNode() {
          if (done) return null;
          done = true;
          return textNode;
        },
      };
    };

    const hookBodyRef = { current: bodyEl };
    const hookScrollerRef = { current: scrollerEl };
    const bilingualCall = async (action) => {
      if (action === 'materials.translation.list') return { items: [], target: 'zh', glossary: [], modelAvailable: true };
      if (action === 'materials.translation.translate') {
        return {
          results: [{
            index: 0,
            key: 'sel-1',
            status: 'translated',
            item: {
              key: 'sel-1',
              kind: 'selection',
              sourceId: 's1',
              quote: 'Platform connects',
              text: '平台连接两端。',
              version: 1,
              history: [],
              warnings: [],
            },
          }],
        };
      }
      return {};
    };

    const hook = interactive.mountHook(
      (props) => interactive.exports.useBilingual(props),
      {
        call: bilingualCall,
        document: { id: 'doc-1', revision: 'rev-1' },
        source: { id: 's1', text: 'Platform connects two sides.' },
        view: 'text',
        paged: false,
        narrow: false,
        body: hookBodyRef,
        scroller: hookScrollerRef,
        rendered: 1,
        outline: [],
        activeId: null,
        chapterLevel: 1,
      },
      (el) => interactive.React.createElement(
        interactive.exports.ToastContext.Provider,
        { value: interactive.exports.createToastApi({ setNotice: noop, setError: noop }) },
        el,
      ),
    );
    try {
      await hook.flush(6);
      assert.equal(hook.current.supported, true);
      await hook.act(async () => {
        for (const fn of [...(viewerListeners.get('keydown') || [])]) {
          fn(syntheticEvent({ key: 't', altKey: true, ctrlKey: false, metaKey: false }));
        }
      });
      await hook.flush(6);

      const floatTree = interactive.mount(() => hook.current.layer);
      try {
        const floatWrap = floatTree.find((n) => classesOf(n).includes('tr-float'));
        assert.ok(floatWrap, 'useBilingual renders FloatingTranslation for selection in 原文 view');
        assert.equal(floatWrap.props.style, undefined, 'FloatingTranslation uses anchoring, no inline style');
        const popover = floatTree.find((n) => n.props?.role === 'dialog' && classesOf(n).includes('sh-popover'), floatWrap);
        assert.ok(popover, 'FloatingTranslation wraps translation in Popover');
        const closeBtn = floatTree.find((n) => n.type === 'button' && classesOf(n).includes('tr-float__close'), floatWrap);
        assert.ok(closeBtn && classesOf(closeBtn).includes('sh-btn--icon'), 'FloatingTranslation uses CloseButton');
        assert.match(floatTree.text(floatWrap), /平台连接两端/);

        await hook.act(() => click(closeBtn));
      } finally {
        floatTree.unmount();
      }
      const afterClose = interactive.mount(() => hook.current.layer);
      try {
        assert.equal(afterClose.find((n) => classesOf(n).includes('tr-float')), null, 'clicking CloseButton closes FloatingTranslation');
      } finally {
        afterClose.unmount();
      }
    } finally {
      hook.unmount();
    }
  }, { document: eventDoc });
});

test('the reader\'s other closes and steppers are icon buttons with names (#83 #145)', () => {
  m.setUiLanguage('zh');
  const peek = html(m.PagePeekView, { phase: 'ready', page: 2, total: 9, zoom: 1, onClose: noop, onPrev: noop, onNext: noop, onZoom: noop, onFit: noop });
  for (const name of ['上一页', '下一页', '缩小', '放大', '适合宽度', '关闭']) assert.match(peek, new RegExp(`aria-label="${name}"`), name);
  assert.doesNotMatch(peek, /[‹›−＋⤢×]/);
  assert.ok((peek.match(/<svg/g) || []).length >= 6);
  const glossary = html(m.GlossaryDialog, { glossary: [{ term: 'CQRS', to: '' }], target: 'zh', onSave: noop, onPrice: noop, onRetranslate: noop, onClose: noop });
  assert.match(glossary, /aria-label="删除术语 1"[^>]*>|<button[^>]*aria-label="删除术语 1"/);
  assert.doesNotMatch(glossary, />×</);
  const composer = html(m.Composer, { columnTitle: '待办', onSubmit: noop, onClose: noop, studyRef: { root: '/lib', deckId: 'd' }, onClearStudyRef: noop, library: {}, labelSuggestions: [] });
  assert.doesNotMatch(composer, />×</);
  assert.match(composer, /aria-label="取消关联"/);
});

test('outline twisties are named DisclosureToggles (#146)', async () => {
  m.setUiLanguage('zh');
  const items = [{ id: 'a', title: '第一章', depth: 0, children: 1, parent: '' }, { id: 'b', title: '第一节', depth: 1, children: 0, parent: 'a' }];
  const out = html(m.OutlinePanel, { items, activeId: 'a', onJump: noop, id: 'o', initialOpen: ['a'] });
  assert.match(out, /<button[^>]*class="[^"]*sh-disclosure-toggle[^"]*reader-outline__twisty|<button[^>]*class="[^"]*reader-outline__twisty[^"]*sh-disclosure-toggle/);
  assert.match(out, /aria-expanded="true"/);
  assert.match(out, /aria-label="收起「第一章」"/);
  assert.doesNotMatch(out, /reader-turn/);

  await withBrowserGlobals(async () => {
    interactive.exports.setUiLanguage('zh');
    const mounted = interactive.mount(() => interactive.React.createElement(interactive.exports.OutlinePanel, {
      items,
      activeId: 'a',
      onJump: noop,
      id: 'o',
      initialOpen: ['a'],
    }));
    try {
      assert.match(mounted.text(), /第一节/, 'child item shown while expanded');
      const twisty = mounted.find((n) => n.type === 'button' && classesOf(n).includes('sh-disclosure-toggle'));
      assert.ok(twisty && classesOf(twisty).includes('reader-outline__twisty'));
      assert.equal(twisty.props['aria-expanded'], true);
      assert.equal(twisty.props['aria-label'], '收起「第一章」');

      await mounted.act(() => click(twisty));
      const foldedTwisty = mounted.find((n) => n.type === 'button' && classesOf(n).includes('sh-disclosure-toggle'));
      assert.equal(foldedTwisty.props['aria-expanded'], false);
      assert.equal(foldedTwisty.props['aria-label'], '展开「第一章」');
      assert.doesNotMatch(mounted.text(), /第一节/, 'clicking DisclosureToggle collapses children');
    } finally {
      mounted.unmount();
    }
  });
});

test('the viewer\'s notices are InlineMessages, not .is-warning paragraphs (#88)', async () => {
  await withBrowserGlobals(async () => {
    interactive.exports.setUiLanguage('zh');
    const source = {
      id: 's1',
      title: 'Note',
      format: 'md',
      text: 'Plain document paragraph.',
      selection: { quote: 'missing quote', revision: 'rev-1' },
    };
    const call = async (action) => {
      if (action === 'materials.document.get') {
        return {
          id: 'doc-1',
          revision: 'rev-2',
          currentRevision: 'rev-3',
          format: 'md',
          original: { status: 'none' },
          sources: [{ id: 's1', text: 'Plain document paragraph.' }],
        };
      }
      if (action === 'runtime.capabilities') return [];
      if (action === 'materials.links.list') return { links: [] };
      if (action === 'materials.annotation.list') return { items: [], stale: [] };
      if (action === 'materials.translation.list') return null;
      return {};
    };
    const mounted = interactive.mount(() => interactive.React.createElement(interactive.exports.DocumentViewer, {
      source,
      quote: 'missing quote',
      initialMode: 'text',
      call,
      data: { decks: [], sources: [source] },
    }));
    try {
      await mounted.flush(6);
      const notices = mounted.find((n) => classesOf(n).includes('study-document-notices'));
      assert.ok(notices, 'DocumentViewer renders notices container');
      const warnings = mounted.findAll((n) => classesOf(n).includes('sh-inline--warning'), notices);
      assert.ok(warnings.length >= 2, 'unplaced quote and stale revision notices render as warning InlineMessages');
      assert.match(mounted.text(notices), /没能精确定位这段引文，已显示所在资料。/);
      assert.match(mounted.text(notices), /此引用来自较早版本，当前资料已有更新。/);
      assert.equal(mounted.find((n) => classesOf(n).includes('is-warning')), null, 'no legacy .is-warning notice remains');
    } finally {
      mounted.unmount();
    }

    const errorCall = async (action) => {
      if (action === 'runtime.capabilities') return [];
      if (action === 'materials.document.get') throw new Error('文档读取失败');
      return {};
    };
    const errorMounted = interactive.mount(() => interactive.React.createElement(interactive.exports.DocumentViewer, {
      source: { id: 's2', title: 'Broken', format: 'md', text: 'Fallback text.' },
      call: errorCall,
      data: { decks: [], sources: [] },
    }));
    try {
      await errorMounted.flush(6);
      const errNotice = errorMounted.find((n) => classesOf(n).includes('sh-inline--error'));
      assert.ok(errNotice, 'document load error renders as error InlineMessage');
      assert.match(errorMounted.text(errNotice), /文档读取失败/);
      assert.equal(errorMounted.find((n) => classesOf(n).includes('is-warning')), null);
    } finally {
      errorMounted.unmount();
    }
  });

  const readerSheet = readCss('ui/document-preview/reader/reader.css');
  assert.equal(
    readerSheet.declarations.some((d) => d.ctx.some((c) => c.includes('.is-warning')))
      || readerSheet.blocks.some((b) => b.prelude.includes('.is-warning')),
    false,
    'reader.css has no legacy .is-warning rule',
  );
});

test('a Menu inside a dialog opens in that dialog, in the top layer with it', async () => {
  await withBrowserGlobals(async () => {
    interactive.exports.setUiLanguage('zh');
    const seenClosestSelectors = [];
    let dialogRectReads = 0;
    let studyAppRectReads = 0;
    const studyAppHost = {
      getBoundingClientRect: () => {
        studyAppRectReads += 1;
        return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 };
      },
    };
    const matchesSelector = (selector, candidate) => selector.split(',').map((s) => s.trim()).some((part) => {
      if (part === 'dialog[open]') return candidate === 'dialog' && dialogOpen;
      if (part === '.study-app') return candidate === 'study-app';
      if (part === '.study-seat') return false;
      return false;
    });
    let dialogOpen = false;
    let dialogStub = null;

    const mounted = interactive.mount(() => interactive.React.createElement(
      'div',
      { className: 'study-app' },
      interactive.React.createElement(
        interactive.exports.Dialog,
        { title: '设置', onClose: noop },
        interactive.React.createElement(interactive.exports.Menu, {
          label: '操作',
          items: [{ id: 'a', label: '第一项' }],
          onSelect: noop,
        }),
      ),
    ));
    try {
      const dialogNode = mounted.find((n) => n.type === 'dialog');
      dialogStub = dialogNode.ref.current;
      dialogOpen = Boolean(dialogStub?.open);
      assert.equal(dialogOpen, true, 'Dialog opened via showModal()');
      dialogStub.getBoundingClientRect = () => {
        dialogRectReads += 1;
        return { left: 100, top: 80, right: 700, bottom: 580, width: 600, height: 500 };
      };

      const trigger = mounted.find((n) => n.type === 'button' && n.props['aria-haspopup'] === 'menu');
      assert.ok(trigger?.ref?.current, 'Menu trigger mounted with ref');
      trigger.ref.current.closest = (selector) => {
        seenClosestSelectors.push(selector);
        if (matchesSelector(selector, 'dialog')) return dialogStub;
        if (matchesSelector(selector, 'study-app')) return studyAppHost;
        return null;
      };

      await mounted.act(() => click(trigger));
      const menu = mounted.find((n) => n.props?.role === 'menu');
      assert.ok(menu, 'Menu opens inside Dialog');
      assert.ok(seenClosestSelectors.some((sel) => sel.includes('dialog[open]')), 'Menu queries closest("dialog[open], ...")');
      assert.ok(dialogRectReads > 0, 'Menu measures bounds against the open <dialog>, not .study-app');
      assert.equal(studyAppRectReads, 0, 'Menu stays inside dialog top layer instead of falling back to .study-app');
      assert.equal(menu.props.style?.position, 'absolute', 'Menu hosted in dialog[open] uses position: absolute inside the dialog');
    } finally {
      mounted.unmount();
    }

    // Outside any dialog or study surface, Menu falls back to document.body (position: fixed)
    const outsideMounted = interactive.mount(() => interactive.React.createElement(interactive.exports.Menu, {
      label: '操作',
      items: [{ id: 'a', label: '第一项' }],
      onSelect: noop,
    }));
    try {
      const trigger = outsideMounted.find((n) => n.type === 'button' && n.props['aria-haspopup'] === 'menu');
      await outsideMounted.act(() => click(trigger));
      const menu = outsideMounted.find((n) => n.props?.role === 'menu');
      assert.ok(menu, 'standalone Menu opens');
      assert.equal(menu.props.style?.position, 'fixed', 'Menu hosted on document.body uses position: fixed');
    } finally {
      outsideMounted.unmount();
    }
  });
});
