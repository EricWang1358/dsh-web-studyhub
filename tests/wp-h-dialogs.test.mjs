import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { readText } from '../scripts/qa/css-tools.mjs';
import { spineFixture } from '../scripts/qa/spine-fixture.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

// UI wave 2 · WP-H: the last hand-made modals use Dialog (#75), the candidate picker too (#82), tooltips carry the nav details (#86).
const readCss = (path) => parseCss(readText(path));
const m = await loadUi(`
  export { default as Dialog, needsOwnScope, ownScope } from './ui/components/Dialog.jsx';
  export { default as StudyImage } from './ui/StudyImage.jsx';
  export { NavItem } from './ui/SideNav.jsx';
  export { default as SkeletonSpine } from './ui/SkeletonSpine.jsx';
  export { Tabs } from './ui/components/Tabs.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);
const h = React.createElement;
const html = (type, props = {}, ...children) => renderToStaticMarkup(h(type, props, ...children));

const classesOf = (node) => String(node?.props?.className || '').split(/\s+/).filter(Boolean);

function withDeterministicTimers(fn) {
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const scheduled = [];
  let nextId = 1;
  globalThis.setTimeout = (cb, ms = 0, ...args) => {
    const entry = { id: nextId++, cb, ms, args, cleared: false };
    scheduled.push(entry);
    return {
      id: entry.id,
      unref() { return this; },
    };
  };
  globalThis.clearTimeout = (handle) => {
    const id = typeof handle === 'object' && handle !== null ? handle.id : handle;
    const entry = scheduled.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };
  return Promise.resolve()
    .then(() => fn({ scheduled }))
    .finally(() => {
      globalThis.setTimeout = prevSetTimeout;
      globalThis.clearTimeout = prevClearTimeout;
    });
}

const appStubPlugin = {
  name: 'study-app-stub',
  setup(builder) {
    builder.onResolve({ filter: /[\\/]App\.jsx$/ }, () => ({ path: 'study-app-stub', namespace: 'study-app-stub' }));
    builder.onLoad({ filter: /.*/, namespace: 'study-app-stub' }, () => ({
      loader: 'js',
      contents: "import React from 'react'; export default function App() { return React.createElement('div', { 'data-stub': 'app' }); }",
    }));
  },
};

const interactive = await loadInteractiveUi(`
  export { default as Dialog, needsOwnScope, ownScope } from './ui/components/Dialog.jsx';
  export { default as StudyImage } from './ui/StudyImage.jsx';
  export { createDocumentLearning } from './ui/document-preview/native.jsx';
  export { createWorkspaceHost } from './ui/host/workspace.jsx';
  export { NavItem } from './ui/SideNav.jsx';
  export { default as SkeletonSpine } from './ui/SkeletonSpine.jsx';
  export { Tabs } from './ui/components/Tabs.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`, { plugins: [appStubPlugin] });

test('Dialog knows when it sits outside every study surface and then wears its own scope (#75)', async () => {
  const insideApp = { parentElement: { closest: (selector) => (/\.study-app/.test(selector) ? {} : null) } };
  const insideSeat = { parentElement: { closest: (selector) => (/\.study-seat/.test(selector) ? {} : null) } };
  const outside = { parentElement: { closest: () => null } };
  assert.equal(m.needsOwnScope(insideApp), false);
  assert.equal(m.needsOwnScope(insideSeat), false);
  assert.equal(m.needsOwnScope(outside), true);
  assert.equal(m.needsOwnScope({ parentElement: null }), true);
  const own = m.ownScope();
  assert.match(own.attrs['data-theme'], /^(dark|light)$/, 'the saved theme, never a hard-coded colour');
  assert.ok(Object.keys(own.attrs).every((key) => key.startsWith('data-')));
  assert.equal(typeof own.style, 'object');

  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => { cb(0); return 1; };
  try {
    await withBrowserGlobals(async () => {
      interactive.exports.setUiLanguage('zh');
      const reasons = [];
      const mounted = interactive.mount(() => interactive.React.createElement(
        interactive.exports.Dialog,
        { title: '测试框', size: 'unknown', onClose: (reason) => reasons.push(reason) },
        '正文',
      ));
      try {
        const dialog = mounted.find((node) => node.type === 'dialog');
        assert.ok(dialog, 'Dialog renders a native <dialog>');
        const classes = classesOf(dialog);
        assert.ok(classes.includes('sh-dialog'));
        assert.ok(classes.includes('sh-dialog--md'), 'unknown size falls back to md');
        assert.ok(classes.includes('study-app'), 'outside any study surface, Dialog wears .study-app');
        assert.match(String(dialog.props['data-theme'] || ''), /^(dark|light)$/);
        assert.equal(dialog.props.role, 'dialog');
        assert.equal(dialog.props['aria-modal'], 'true');
        assert.equal(dialog.ref?.current?.open, true, 'Dialog opens via showModal()');

        const closeBtn = mounted.find((node) => node.type === 'button' && node.props['aria-label'] === '关闭');
        assert.ok(closeBtn, 'Dialog renders named close button');
        await mounted.act(() => click(closeBtn));
        await mounted.act(() => dialog.props.onCancel(syntheticEvent({ cancelable: true })));
        await mounted.act(() => dialog.props.onPointerDown(syntheticEvent({ target: dialog.ref.current })));
        await mounted.act(() => dialog.props.onClick(syntheticEvent({ target: dialog.ref.current, clientX: 0, clientY: 0 })));
        assert.deepEqual(reasons, ['button', 'escape', 'backdrop']);
      } finally {
        mounted.unmount();
      }
    });
  } finally {
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
  }
});

test('Dialog has a media size that fits its content and keeps images below 70dvh (#75)', () => {
  const rendered = html(m.Dialog, { title: '图', size: 'media', onClose() {} }, 'x');
  assert.match(rendered, /<dialog\b[^>]*class="[^"]*\bsh-dialog--media\b/);

  const mediaSheet = readCss('ui/components/dialog-media.css');
  assert.ok(
    mediaSheet.declarations.some((d) => d.ctx.some((c) => c.includes('.sh-dialog--media')) && d.prop === 'width' && d.value === 'fit-content'),
    'dialog-media.css defines .sh-dialog--media width: fit-content',
  );
  assert.ok(
    mediaSheet.declarations.some((d) => d.ctx.some((c) => c.includes('.sh-dialog--media')) && d.ctx.at(-1)?.includes('img') && d.prop === 'max-height' && d.value === '70dvh'),
    'dialog-media.css caps media dialog images at max-height: 70dvh',
  );
  assert.equal(
    mediaSheet.declarations.some((d) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(d.value)),
    false,
    'dialog-media.css uses tokens only, no raw hex/rgb colors',
  );

  const baseSheet = readCss('ui/components/components.css');
  assert.ok(
    baseSheet.declarations.some((d) => /(?:^|,\s*)&\.sh-dialog(?:\s*,|$)/.test(d.ctx.at(-1) || '')),
    'the dialog rules also match a dialog that is itself the study surface',
  );
});

test('StudyImage and the document tools open a Dialog: no private showModal, text close or violet fallback (#75 #83)', async () => {
  const portalHost = { nodeType: 1, tagName: 'DIV' };

  await withBrowserGlobals(async () => {
    interactive.exports.setUiLanguage('zh');
    const mountedImage = interactive.mount(() => interactive.React.createElement(interactive.exports.StudyImage, {
      src: 'https://example.org/a.png',
      alt: '示意图',
      interactive: true,
    }));
    try {
      assert.equal(mountedImage.find((n) => n.type === 'dialog'), null, 'dialog closed initially');
      const enlargeBtn = mountedImage.find((n) => n.type === 'button' && classesOf(n).includes('md-image-open'));
      assert.ok(enlargeBtn, 'interactive StudyImage renders enlarge button');
      await mountedImage.act(() => click(enlargeBtn, { currentTarget: { focus() {} } }));

      const dialog = mountedImage.find((n) => n.type === 'dialog');
      assert.ok(dialog, 'clicking enlarge opens a real <dialog>');
      assert.ok(classesOf(dialog).includes('sh-dialog--media'), 'StudyImage opens Dialog with size="media"');
      const closeBtnZh = mountedImage.find((n) => n.type === 'button' && classesOf(n).includes('sh-dialog__close'));
      assert.ok(closeBtnZh, 'StudyImage dialog uses shared IconButton close control');
      assert.equal(closeBtnZh.props['aria-label'], '关闭');
      assert.ok(mountedImage.find((n) => n.type === 'svg', closeBtnZh), 'close button renders SVG icon, not bare × text');
      assert.equal(mountedImage.find((n) => classesOf(n).includes('md-image-close')), null);

      await mountedImage.act(() => interactive.exports.setUiLanguage('en'));
      mountedImage.rerender();
      const closeBtnEn = mountedImage.find((n) => n.type === 'button' && classesOf(n).includes('sh-dialog__close'));
      assert.equal(closeBtnEn.props['aria-label'], 'Close', 'StudyImage dialog localizes close label via i18n catalog');
      assert.match(mountedImage.text(mountedImage.find((n) => n.type === 'dialog')), /Zoom out.*100%.*Zoom in/);

      await mountedImage.act(() => click(closeBtnEn));
      assert.equal(mountedImage.find((n) => n.type === 'dialog'), null, 'closing StudyImage dialog unmounts it');
    } finally {
      mountedImage.unmount();
      interactive.exports.setUiLanguage('zh');
    }

    const previewTarget = { sessionId: 's1', paneId: 'p1', tabId: 't1', occurrence: 1, navigationRevision: 1 };
    const ctx = {
      get: (key) => (key === 'sidebarRight'
        ? { focusedTarget: () => previewTarget, isTargetCurrent: (target) => target === previewTarget }
        : null),
    };
    const makeCall = () => async (action) => {
      if (action === 'runtime.capabilities') return [{ api: 'materials.v1' }];
      if (action === 'materials.document.get') return { documentId: 'doc-1', title: 'Sample', sources: [{ id: 'src-1', text: 'text' }] };
      if (action === 'materials.links.list') return { links: [] };
      return {};
    };
    const { DocumentActions } = interactive.exports.createDocumentLearning(ctx, makeCall, async () => {}, { effect: () => {} });
    const mountedActions = interactive.mount(() => interactive.React.createElement(DocumentActions, { sessionId: 's1', absolutePath: '/tmp/notes.md' }));
    try {
      await mountedActions.flush(5);
      const trigger = mountedActions.find((n) => n.type === 'button' && classesOf(n).includes('study-document-native__open'));
      assert.ok(trigger, 'DocumentActions renders toolbar button when materials.v1 is available');
      assert.equal(trigger.props['aria-label'], '选段学习');

      await mountedActions.act(async () => {
        await trigger.props.onClick(syntheticEvent({ detail: 0 }));
      });
      await mountedActions.flush(5);

      const dialog = mountedActions.find((n) => n.type === 'dialog');
      assert.ok(dialog, 'DocumentActions opens a real <dialog>');
      assert.ok(classesOf(dialog).includes('sh-dialog--md'));
      assert.match(mountedActions.text(dialog), /资料选段学习/);
      const closeBtn = mountedActions.find((n) => n.type === 'button' && classesOf(n).includes('sh-dialog__close'));
      assert.ok(closeBtn, 'DocumentActions dialog uses IconButton close control');
      assert.equal(closeBtn.props['aria-label'], '关闭');
      assert.ok(mountedActions.find((n) => n.type === 'svg', closeBtn), 'close button renders SVG icon, not bare × text');

      await mountedActions.act(() => dialog.props.onCancel(syntheticEvent({ cancelable: true })));
      assert.equal(mountedActions.find((n) => n.type === 'dialog'), null, 'Escape closes DocumentActions dialog');
    } finally {
      mountedActions.unmount();
    }
  }, {
    document: {
      querySelector: (selector) => (selector === '.study-app' ? portalHost : null),
    },
  });

  const docCss = readCss('ui/document-preview/document-preview.css');
  assert.equal(
    docCss.declarations.some((d) => d.ctx.some((c) => c.includes('study-document-native-dialog')) || /7284ef/i.test(d.value))
      || docCss.blocks.some((b) => b.prelude.includes('study-document-native-dialog')),
    false,
    'document-preview.css has no private native dialog rule or #7284ef violet fallback',
  );
});

test('the enlarge button still names the image and the unavailable fallback speaks both languages', () => {
  m.setUiLanguage('zh');
  const interactive = html(m.StudyImage, { src: 'https://example.org/a.png', alt: '示意图', interactive: true });
  assert.match(interactive, /aria-label="放大图片: 示意图"/);
  const out = html(m.StudyImage, { src: 'https://example.org/a.png', alt: '示意图', interactive: false });
  assert.match(out, /class="md-image md-image-static"/);
  const missing = html(m.StudyImage, { src: 'javascript:alert(1)', alt: '示意图' });
  assert.match(missing, /aria-label="示意图: 图片不可用"/);
  m.setUiLanguage('en');
  assert.match(html(m.StudyImage, { src: 'javascript:alert(1)', alt: 'diagram' }), /aria-label="diagram: Image unavailable"/);
  m.setUiLanguage('zh');
});

test('the candidate picker is a Dialog: Escape, focus and an inert background come with it (#82)', async () => {
  await withDeterministicTimers(async ({ scheduled }) => {
    await withBrowserGlobals(async () => {
      interactive.exports.setUiLanguage('zh');
      const effects = [];
      let pendingIntent = {
        type: 'candidates',
        intentId: 'intent-1',
        candidates: [
          { deckId: 'd1', cardId: 'c1', deckTitle: 'OS', topic: 'Paging', prompt: 'What is a page fault?' },
        ],
      };
      const ctx = {
        get: (key) => {
          if (key === 'sidebarRight') return { openTab() {} };
          if (key === 'connection') {
            return {
              rpc: {
                call: async (_prefix, _endpoint, payload) => {
                  if (payload?.action === 'panel.intent.next') {
                    const intent = pendingIntent;
                    pendingIntent = null;
                    return { ok: true, value: intent ? { intent } : {} };
                  }
                  return { ok: true, value: {} };
                },
              },
            };
          }
          return null;
        },
      };
      const { SidebarSeat } = interactive.exports.createWorkspaceHost(ctx, {
        effect: (fn, label) => {
          effects.push({ label, cleanup: fn() });
        },
      });
      const mounted = interactive.mount(() => interactive.React.createElement(SidebarSeat, { sessionId: 'sess-1' }));
      try {
        await mounted.flush(5);
        // The bridge poller scheduled a timer with ms === 1800; fire it deterministically without sleeping.
        const pollIdx = scheduled.findIndex((item) => !item.cleared && item.ms === 1800);
        assert.ok(pollIdx >= 0, 'workspace poller scheduled its poll timer');
        await mounted.act(async () => {
          const entry = scheduled[pollIdx];
          entry.cleared = true;
          await entry.cb(...entry.args);
        });
        await mounted.flush(5);

        const dialog = mounted.find((node) => node.type === 'dialog');
        assert.ok(dialog, 'candidate picker opens inside a real <dialog>');
        assert.ok(classesOf(dialog).includes('sh-dialog--md'));
        assert.equal(dialog.props.role, 'dialog');
        assert.equal(dialog.props['aria-modal'], 'true');
        assert.match(mounted.text(dialog), /选择要打开的题目/);
        assert.match(mounted.text(dialog), /OS · Paging/);
        assert.match(mounted.text(dialog), /What is a page fault\?/);
        assert.equal(mounted.find((node) => classesOf(node).includes('study-panel-candidates-head')), null);

        // Escape closes the candidate Dialog via onClose(() => deliverCandidates(sessionId, null))
        await mounted.act(() => dialog.props.onCancel(syntheticEvent({ cancelable: true })));
        await mounted.flush(3);
        assert.equal(mounted.find((node) => node.type === 'dialog'), null, 'Escape dismisses candidate Dialog');
      } finally {
        mounted.unmount();
        for (const item of effects) if (typeof item.cleanup === 'function') item.cleanup();
      }
    });
  });

  const bridgeSheet = readCss('ui/panel-bridge.css');
  assert.equal(
    bridgeSheet.declarations.some((d) => (d.prop === 'inset' && d.value === '0') || (d.prop === 'position' && d.value === 'absolute') || d.prop === 'z-index'),
    false,
    'panel-bridge.css has no full-panel overlay rules (inset: 0, position: absolute, z-index)',
  );
  assert.equal(
    bridgeSheet.declarations.some((d) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(d.value)),
    false,
    'panel-bridge.css uses tokens only, no raw hex/rgb colors',
  );
});

test('SideNav details are Tooltips: reachable by keyboard focus, tied by aria-describedby, in the top layer (#86)', () => {
  m.setUiLanguage('zh');
  const out = html(m.NavItem, { label: '资料', title: '资料\n长按并拖动可调整顺序', hint: 3, hintTitle: '2 项已逾期', glyph: 'sources', 'data-usage': 'nav.sources' });
  assert.doesNotMatch(out, /<button[^>]*\btitle=/, 'no native title on the row');
  const [, id] = out.match(/<button[^>]*aria-describedby="([^"]+)"/);
  assert.match(out, new RegExp(`<span[^>]*id="${id}"[^>]*role="tooltip"|<span[^>]*role="tooltip"[^>]*id="${id}"`));
  assert.match(out, /popover="manual"/);
  assert.match(out, /长按并拖动可调整顺序/);
  assert.match(out, /2 项已逾期/);
  assert.doesNotMatch(out, /<span class="nav-count"[^>]*title=/);
  const plain = html(m.NavItem, { label: '统计', glyph: 'dashboard' });
  assert.doesNotMatch(plain, /role="tooltip"/, 'a row with nothing to add stays a plain button');
});

test('the narrow spine strip names every station in a Tooltip, not a title attribute (#86)', () => {
  m.setUiLanguage('zh');
  const skeleton = spineFixture('zh');
  const out = html(m.SkeletonSpine, { skeleton, stepKind: 'skeleton' });
  const tabs = [...out.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((match) => match[0]);
  assert.equal(tabs.length, 5);
  for (const tab of tabs) {
    assert.doesNotMatch(tab, /\btitle=/, 'station tab has no native title attribute');
    const described = tab.match(/aria-describedby="([^"]+)"/)?.[1];
    assert.ok(described, 'station tab is tied to a Tooltip via aria-describedby');
    assert.match(out, new RegExp(`<span[^>]*id="${described}"[^>]*role="tooltip"[^>]*popover="manual"`));
  }
  for (const station of ['领域驱动的初始服务边界', '服务之间怎样通信', '服务发现与负载均衡', '微服务的数据访问与读写分离', '故障隔离与可观测性']) {
    assert.match(out, new RegExp(`role="tooltip"[^>]*>${station}<`));
  }

  const tabsHtml = html(m.Tabs, {
    id: 't',
    value: 'a',
    label: '标签',
    onChange() {},
    items: [
      { value: 'a', label: '第一项', tooltip: '详细说明' },
      { value: 'b', label: '第二项' },
    ],
  });
  const tabA = tabsHtml.match(/<button[^>]*id="t-tab-a"[^>]*>/)?.[0] || '';
  const tabB = tabsHtml.match(/<button[^>]*id="t-tab-b"[^>]*>/)?.[0] || '';
  const tipId = tabA.match(/aria-describedby="([^"]+)"/)?.[1];
  assert.ok(tipId, 'Tabs item with tooltip gets aria-describedby');
  assert.match(tabsHtml, new RegExp(`<span[^>]*id="${tipId}"[^>]*role="tooltip"[^>]*popover="manual"[^>]*>详细说明<`));
  assert.doesNotMatch(tabB, /aria-describedby=/, 'Tabs item without tooltip stays plain');
});
