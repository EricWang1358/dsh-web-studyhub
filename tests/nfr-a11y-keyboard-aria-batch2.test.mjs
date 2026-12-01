import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { click, loadInteractiveUi, syntheticEvent, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';

const HAN_RE = /[\u3400-\u9fff]/;

const EXPORTS_SRC = `
  export { setUiLanguage } from './ui/i18n.js';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { Field } from './ui/components/Field.jsx';
  export { default as FindBar } from './ui/document-preview/reader/FindBar.jsx';
  export { default as MineruSettings } from './ui/MineruSettings.jsx';
  export { default as TopicChips } from './ui/TopicChips.jsx';
  export { default as TodayMemos } from './ui/board/TodayMemos.jsx';
  export { CoachSection } from './ui/settings/CoachSection.jsx';
  export { default as TodayTimer } from './ui/board/TodayTimer.jsx';
  export { default as CardEditor } from './ui/board/CardEditor.jsx';
  export { default as CourseField } from './ui/CourseField.jsx';
  export { default as PlanTable } from './ui/tasks/PlanTable.jsx';
  export { default as SealAlbumView } from './ui/seal-press/SealAlbumView.jsx';
  export { jobContract } from './lib/job-contract.js';
  export { emptyLearner } from './lib/learner.js';
`;

const ssrMod = await loadUi(EXPORTS_SRC);
const ui = await loadInteractiveUi(EXPORTS_SRC);

const {
  FindBar, TopicChips, TodayMemos,
  CoachSection, TodayTimer, CardEditor, PlanTable, SealAlbumView,
  jobContract, emptyLearner,
} = ui.exports;

const h = ui.React.createElement;
const ssr = (el, lang = 'zh') => {
  ssrMod.setUiLanguage(lang);
  try {
    return renderToStaticMarkup(el);
  } finally {
    ssrMod.setUiLanguage('zh');
  }
};

function withRafAndBrowser(fn) {
  return withBrowserGlobals(async () => {
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;
    let nextId = 1;
    const queue = new Map();
    const cancelled = [];
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      if (queue.delete(id)) cancelled.push(id);
    };
    const flushRaf = () => {
      const items = [...queue.entries()];
      queue.clear();
      for (const [, cb] of items) cb(16);
    };
    try {
      return await fn({ flushRaf, pendingRafIds: () => [...queue.keys()], cancelledRafIds: () => [...cancelled] });
    } finally {
      if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
      else globalThis.requestAnimationFrame = prevRaf;
      if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
      else globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  });
}

function collectNodes(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, pred, out);
    return out;
  }
  if (pred(node)) out.push(node);
  if ('rendered' in node) collectNodes(node.rendered, pred, out);
  else if (node.props?.children !== undefined) collectNodes(node.props.children, pred, out);
  return out;
}

function wireQuerySelectorAll(mounted, containerPred) {
  const handles = new WeakMap();
  const handleFor = (btnNode) => {
    let handle = handles.get(btnNode);
    if (!handle) {
      handle = {
        tagName: String(btnNode.type || 'button').toUpperCase(),
        ariaLabel: btnNode.props?.['aria-label'] || '',
        isConnected: true,
        focus() { globalThis.document.activeElement = this; },
      };
      handles.set(btnNode, handle);
    }
    return handle;
  };
  const sync = () => {
    const containers = mounted.findAll(containerPred);
    for (const container of containers) {
      if (!container.ref?.current) continue;
      container.ref.current.querySelectorAll = (selector) => {
        const cls = selector.replace(/^\./, '').split('.').filter(Boolean);
        const liveContainer = mounted.findAll(containerPred).find((c) => c.ref?.current === container.ref.current);
        if (!liveContainer) return [];
        const buttons = collectNodes(liveContainer, (n) => {
          if (typeof n.type !== 'string') return false;
          const className = String(n.props?.className || '').split(/\s+/);
          return cls.every((c) => className.includes(c));
        });
        return buttons.map(handleFor);
      };
    }
  };
  sync();
  return sync;
}

function keyEvent(key, extra = {}) {
  let prevented = false;
  let stopped = false;
  return {
    event: syntheticEvent({
      key,
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
      ...extra,
    }),
    get prevented() { return prevented; },
    get stopped() { return stopped; },
  };
}

test('1. FindBar handles IME-guarded Escape on container and exposes localized role="search" aria-label', () => {
  const zhHtml = ssr(React.createElement(ssrMod.FindBar, {
    query: 'test', onQuery: () => {}, total: 1, index: 0, onStep: () => {}, onClose: () => {},
  }), 'zh');
  assert.match(zhHtml, /<div[^>]*class="reader-find"[^>]*role="search"[^>]*aria-label="在文中查找"/);

  const enHtml = ssr(React.createElement(ssrMod.FindBar, {
    query: 'test', onQuery: () => {}, total: 1, index: 0, onStep: () => {}, onClose: () => {},
  }), 'en');
  assert.match(enHtml, /<div[^>]*class="reader-find"[^>]*role="search"[^>]*aria-label="Find in text"/);
  assert.doesNotMatch(enHtml.replace(/test/g, ''), HAN_RE);

  let closed = 0;
  const mounted = ui.mount(() => h(FindBar, {
    query: 'hit',
    onQuery: () => {},
    total: 2,
    index: 0,
    onStep: () => {},
    onClose: () => { closed += 1; },
    onCaseSensitive: () => {},
    elsewhere: [{ key: 'c2', title: 'Ch 2', detail: '1 match', onGo: () => {} }],
  }));
  try {
    const root = mounted.find((n) => n.type === 'div' && n.props?.className === 'reader-find');
    assert.ok(root, 'FindBar container renders');
    const findInput = mounted.find((n) => n.type === 'input' && n.props?.className === 'reader-find__input');
    assert.ok(findInput, 'FindBar input renders');

    const inputEsc = keyEvent('Escape');
    findInput.props.onKeyDown(inputEsc.event);
    assert.equal(closed, 0, 'input onKeyDown does not call onClose directly (no double-close; Escape bubbles to container)');

    const ime1 = keyEvent('Escape', { isComposing: true });
    root.props.onKeyDown(ime1.event);
    const ime2 = keyEvent('Escape', { nativeEvent: { isComposing: true } });
    root.props.onKeyDown(ime2.event);
    const ime3 = keyEvent('Escape', { keyCode: 229 });
    root.props.onKeyDown(ime3.event);
    const alreadyPrevented = keyEvent('Escape', { defaultPrevented: true });
    root.props.onKeyDown(alreadyPrevented.event);
    assert.equal(closed, 0, 'IME or defaultPrevented Escape never closes FindBar');

    const esc = keyEvent('Escape');
    root.props.onKeyDown(esc.event);
    assert.equal(closed, 1, 'Escape on container (bubbled from Aa / prev / next / chapter hit) closes FindBar');
    assert.equal(esc.prevented, true);
    assert.equal(esc.stopped, true);
  } finally {
    mounted.unmount();
  }
});

test('2. MineruSettings binds Field id and aria-describedby directly to url input with no duplicate id', () => {
  const cloudSettings = {
    mode: 'cloud',
    baseUrl: '',
    defaultBaseUrl: 'https://mineru.net/api/v4',
    effectiveBaseUrl: 'https://mineru.net/api/v4',
    token: { set: false, hint: '' },
  };
  for (const [lang, labelText] of [['zh', '接口地址（baseUrl）'], ['en', 'Endpoint URL (baseUrl)']]) {
    const html = ssr(inApp(ssrMod, React.createElement(ssrMod.MineruSettings, {
      initialLocal: { state: 'not-installed', next: 'install', origin: null },
      initialSettings: cloudSettings,
    })), lang);
    const labelMatch = html.match(new RegExp(`<label[^>]*for="([^"]+)"[^>]*>${labelText.replace(/[()]/g, '\\$&')}<\\/label>`));
    assert.ok(labelMatch, `${lang}: label has htmlFor`);
    const targetId = labelMatch[1];
    const idMatches = html.match(new RegExp(`id="${targetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'g')) || [];
    assert.equal(idMatches.length, 1, `${lang}: no duplicate id across wrapper div and input`);
    const rowTag = html.match(/<div class="mineru-cloud__url-row"[^>]*>/)?.[0] || '';
    assert.doesNotMatch(rowTag, /\bid="/, `${lang}: wrapper div has no id`);
    assert.doesNotMatch(rowTag, /aria-describedby=/, `${lang}: wrapper div has no aria-describedby`);
    const urlInputTag = html.match(/<input[^>]*type="url"[^>]*>/)?.[0] || '';
    assert.match(urlInputTag, new RegExp(`id="${targetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`), `${lang}: url input owns label htmlFor id`);
    assert.match(urlInputTag, /aria-describedby="[^"]+"/, `${lang}: url input receives aria-describedby`);
    if (lang === 'en') assert.doesNotMatch(html.replace(/mineru\.net\/api\/v4|mineru\.net|PDF|MinerU|API|URL|Key|baseUrl|https:\/\/|http:\/\/127\.0\.0\.1|http:\/\/localhost/g, ''), HAN_RE);
  }
});

test('3. TopicChips forwards id/aria-describedby in Field, shifts focus on remove, and cancels pending RAF on unmount', async () => {
  const standaloneZh = ssr(React.createElement(ssrMod.TopicChips, { value: 'Saga', onChange: () => {} }), 'zh');
  assert.match(standaloneZh, /<input[^>]*aria-label="添加重点知识点"/);
  const standaloneEn = ssr(React.createElement(ssrMod.TopicChips, { value: 'Saga', onChange: () => {} }), 'en');
  assert.match(standaloneEn, /<input[^>]*aria-label="Add a focus topic"/);

  const wrappedHtml = ssr(
    React.createElement(ssrMod.Field, { label: '重点条目', hint: '提示' },
      React.createElement(ssrMod.TopicChips, { value: 'Saga', onChange: () => {} })),
    'zh',
  );
  const labelFor = wrappedHtml.match(/<label[^>]*for="([^"]+)"/)?.[1];
  assert.ok(labelFor);
  const inputTag = wrappedHtml.match(/<input[^>]*class="[^"]*topic-field__input[^"]*"[^>]*>/)?.[0] || '';
  assert.match(inputTag, new RegExp(`id="${labelFor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(inputTag, /aria-describedby="[^"]+"/);
  assert.doesNotMatch(inputTag, /aria-label="添加重点知识点"/);

  await withRafAndBrowser(async ({ flushRaf, pendingRafIds, cancelledRafIds }) => {
    function Harness() {
      const [val, setVal] = ui.React.useState('Saga; CQRS; Outbox');
      return h(TopicChips, { value: val, onChange: setVal });
    }
    const mounted = ui.mount(() => h(Harness));
    try {
      assert.equal(globalThis.document.activeElement, null, 'initial mount never steals focus');
      const syncQueries = wireQuerySelectorAll(mounted, (n) => n.type === 'ul' && String(n.props?.className || '').includes('topic-field__list'));

      const removeBtn = (topic) => mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === `删除「${topic}」`);
      await mounted.act(() => click(removeBtn('Saga')));
      syncQueries();
      flushRaf();
      assert.equal(globalThis.document.activeElement?.ariaLabel, '删除「CQRS」', 'removing first chip focuses next chip remove button');

      await mounted.act(() => click(removeBtn('Outbox')));
      syncQueries();
      flushRaf();
      assert.equal(globalThis.document.activeElement?.ariaLabel, '删除「CQRS」', 'removing last chip in list focuses previous chip remove button');

      await mounted.act(() => click(removeBtn('CQRS')));
      flushRaf();
      const inputNode = mounted.find((n) => n.type === 'input' && String(n.props?.className || '').includes('topic-field__input'));
      assert.equal(globalThis.document.activeElement, inputNode.ref.current, 'removing final chip focuses TextInput');
    } finally {
      mounted.unmount();
    }

    // Verify pending RAF on unmount is cancelled
    function UnmountHarness() {
      const [val, setVal] = ui.React.useState('Alpha; Beta');
      return h(TopicChips, { value: val, onChange: setVal });
    }
    const mounted2 = ui.mount(() => h(UnmountHarness));
    const removeAlpha = mounted2.find((n) => n.type === 'button' && n.props?.['aria-label'] === '删除「Alpha」');
    await mounted2.act(() => click(removeAlpha));
    const pendingBeforeUnmount = pendingRafIds();
    mounted2.unmount();
    for (const id of pendingBeforeUnmount) {
      assert.ok(cancelledRafIds().includes(id), 'pending RAF is cancelled on unmount');
    }
  });
});

test('4. TodayMemos manages edit/composer focus transitions without initial focus theft and cancels RAF on unmount', async () => {
  await withRafAndBrowser(async ({ flushRaf, pendingRafIds, cancelledRafIds }) => {
    const today = '2026-11-08';
    function Harness({ disappearOnSave = false }) {
      const [memos, setMemos] = ui.React.useState([
        { id: 'm1', kind: 'memo', title: 'First memo', note: '', createdAt: '2026-11-08T10:00:00Z', updatedAt: '2026-11-08T10:00:00Z' },
        { id: 'm2', kind: 'memo', title: 'Second memo', note: '', createdAt: '2026-11-08T09:00:00Z', updatedAt: '2026-11-08T09:00:00Z' },
      ]);
      const board = {
        columns: [{ id: 'todo', title: 'Todo', done: false, cardIds: memos.map((m) => m.id) }],
        cards: Object.fromEntries(memos.map((m) => [m.id, m])),
      };
      return h(TodayMemos, {
        board,
        today,
        onAddMemo: async ({ title }) => {
          setMemos((prev) => [{ id: 'm3', kind: 'memo', title, note: '', createdAt: '2026-11-08T11:00:00Z', updatedAt: '2026-11-08T11:00:00Z' }, ...prev]);
          return true;
        },
        onEditMemo: async (memo, patch) => {
          if (disappearOnSave) {
            setMemos((prev) => prev.filter((item) => item.id !== memo.id));
          } else {
            setMemos((prev) => prev.map((item) => (item.id === memo.id ? { ...item, ...patch } : item)));
          }
          return true;
        },
      });
    }

    const mounted = ui.mount(() => h(Harness));
    try {
      assert.equal(globalThis.document.activeElement, null, 'initial render does not steal focus');

      // (a) Click 编辑备忘 -> focuses edit textarea
      const editBtn1 = () => mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '编辑备忘：First memo');
      await mounted.act(() => click(editBtn1()));
      flushRaf();
      const editArea = () => mounted.find((n) => n.type === 'textarea' && n.props?.['aria-label'] === '编辑备忘：First memo');
      assert.ok(editArea(), 'edit textarea renders');
      assert.equal(globalThis.document.activeElement, editArea().ref.current, '(a) 编辑备忘 focuses edit textarea');

      // (b) Escape (IME-guarded) and 取消 restore focus to memo's 编辑备忘 button
      const imeEsc = keyEvent('Escape', { isComposing: true });
      await mounted.act(() => editArea().props.onKeyDown(imeEsc.event));
      assert.ok(editArea(), 'IME Escape does not cancel memo edit');

      const esc = keyEvent('Escape');
      await mounted.act(() => editArea().props.onKeyDown(esc.event));
      flushRaf();
      assert.equal(editArea(), null, 'Escape cancels memo edit');
      assert.equal(globalThis.document.activeElement, editBtn1().ref.current, '(b) Escape restores focus to 编辑备忘 button');

      await mounted.act(() => click(editBtn1()));
      flushRaf();
      const cancelEditBtn = mounted.find((n) => n.type === 'button' && textOf(n) === '取消');
      await mounted.act(() => click(cancelEditBtn));
      flushRaf();
      assert.equal(globalThis.document.activeElement, editBtn1().ref.current, '(b) 取消 restores focus to 编辑备忘 button');

      // Save edit restores focus to 编辑备忘 button
      await mounted.act(() => click(editBtn1()));
      flushRaf();
      const editForm = mounted.find((n) => n.type === 'form' && String(n.props?.className || '').includes('board-memo__edit'));
      await mounted.act(() => editForm.props.onSubmit(syntheticEvent()));
      flushRaf();
      assert.equal(globalThis.document.activeElement, editBtn1().ref.current, '(b) saving edit restores focus to 编辑备忘 button');

      // (c) Open new-memo composer and close via Escape / 取消 / submit -> restores focus to 新备忘 trigger
      const newBtn = () => mounted.find((n) => n.type === 'button' && textOf(n) === '新备忘');
      await mounted.act(() => click(newBtn()));
      flushRaf();
      const composerArea = () => mounted.find((n) => n.type === 'textarea' && n.props?.['aria-label'] === '备忘内容');
      assert.equal(globalThis.document.activeElement, composerArea().ref.current);
      await mounted.act(() => composerArea().props.onKeyDown(keyEvent('Escape').event));
      flushRaf();
      assert.equal(globalThis.document.activeElement, newBtn().ref.current, '(c) Escape in composer restores focus to 新备忘');

      await mounted.act(() => click(newBtn()));
      flushRaf();
      const cancelComposerBtn = mounted.find((n) => n.type === 'button' && textOf(n) === '取消');
      await mounted.act(() => click(cancelComposerBtn));
      flushRaf();
      assert.equal(globalThis.document.activeElement, newBtn().ref.current, '(c) 取消 in composer restores focus to 新备忘');

      await mounted.act(() => click(newBtn()));
      flushRaf();
      await mounted.act(() => composerArea().props.onChange({ target: { value: 'New thought' } }));
      const composerForm = mounted.find((n) => n.type === 'form' && n.props?.['aria-label'] === '新备忘');
      await mounted.act(() => composerForm.props.onSubmit(syntheticEvent()));
      flushRaf();
      assert.equal(globalThis.document.activeElement, newBtn().ref.current, '(c) submitting composer restores focus to 新备忘');
    } finally {
      mounted.unmount();
    }

    // Disappearing memo fallback + unmount RAF cancellation
    const mountedDisappear = ui.mount(() => h(Harness, { disappearOnSave: true }));
    try {
      const editFirst = mountedDisappear.find((n) => n.type === 'button' && n.props?.['aria-label'] === '编辑备忘：First memo');
      await mountedDisappear.act(() => click(editFirst));
      flushRaf();
      const editForm = mountedDisappear.find((n) => n.type === 'form' && String(n.props?.className || '').includes('board-memo__edit'));
      await mountedDisappear.act(() => editForm.props.onSubmit(syntheticEvent()));
      flushRaf();
      const editSecond = mountedDisappear.find((n) => n.type === 'button' && n.props?.['aria-label'] === '编辑备忘：Second memo');
      const newBtn = mountedDisappear.find((n) => n.type === 'button' && textOf(n) === '新备忘');
      assert.ok(
        globalThis.document.activeElement === editSecond?.ref.current || globalThis.document.activeElement === newBtn?.ref.current,
        'disappeared memo falls back safely to remaining memo or 新备忘 trigger',
      );
    } finally {
      mountedDisappear.unmount();
    }

    const mountedUnmount = ui.mount(() => h(Harness));
    const newBtn2 = mountedUnmount.find((n) => n.type === 'button' && textOf(n) === '新备忘');
    await mountedUnmount.act(() => click(newBtn2));
    const pendingBefore = pendingRafIds();
    mountedUnmount.unmount();
    for (const id of pendingBefore) {
      assert.ok(cancelledRafIds().includes(id), 'TodayMemos cancels pending RAF on unmount');
    }
  });
});

test('5. CoachSection restores focus for bullet edit/cancel/save/delete and preference chip removal across busy transitions', async () => {
  await withRafAndBrowser(async ({ flushRaf, pendingRafIds, cancelledRafIds }) => {
    let releaseBusy = null;
    let lastAct = Promise.resolve();
    function Harness({ holdBusy = false } = {}) {
      const [busy, setBusy] = ui.React.useState(false);
      const [profile, setProfile] = ui.React.useState(() => ({
        ...emptyLearner(),
        goal: 'exam',
        preferences: ['Pref A', 'Pref B'],
        bullets: [
          { id: 'b1', text: 'Bullet one', source: 'user', refs: [] },
          { id: 'b2', text: 'Bullet two', source: 'user', refs: [] },
        ],
        memoryRevision: 1,
      }));
      const act = (action, args, after) => {
        lastAct = (async () => {
          setBusy(true);
          if (action === 'coach.preferences') {
            setProfile((prev) => ({ ...prev, preferences: args.preferences }));
            await after?.();
          } else if (action === 'coach.profile') {
            let nextProfile = profile;
            setProfile((prev) => {
              if (args.updateBullet) {
                nextProfile = {
                  ...prev,
                  bullets: prev.bullets.map((b) => (b.id === args.updateBullet.id ? { ...b, text: args.updateBullet.text } : b)),
                };
              } else if (args.removeBullet) {
                nextProfile = { ...prev, bullets: prev.bullets.filter((b) => b.id !== args.removeBullet) };
              }
              return nextProfile;
            });
            await after?.(nextProfile);
          }
          if (holdBusy) {
            await new Promise((resolve) => { releaseBusy = () => { setBusy(false); resolve(); }; });
          } else {
            setBusy(false);
          }
        })();
        return lastAct;
      };
      const call = async () => null;
      return inApp(ui.exports, h(CoachSection, { profile, setProfile }), { busy, act, call, host: { capabilities: { chat: true } } });
    }

    const mounted = ui.mount(() => h(Harness));
    try {
      assert.equal(globalThis.document.activeElement, null, 'CoachSection never steals focus on initial render');
      const syncPrefsQuery = wireQuerySelectorAll(mounted, (n) => n.type === 'div' && String(n.props?.className || '').includes('coach-prefs__list'));

      const bulletRow = (id) => mounted.find((n) => n.type === 'li' && n.props?.['data-bullet-id'] === id);
      const bulletEditBtn = (id) => collectNodes(bulletRow(id), (n) => n.type === 'button' && textOf(n) === '编辑')[0];
      const bulletDelBtn = (id) => collectNodes(bulletRow(id), (n) => n.type === 'button' && textOf(n) === '删除')[0];

      // (a) Click 编辑 on bullet b1 -> focuses edit TextInput
      await mounted.act(() => click(bulletEditBtn('b1')));
      flushRaf();
      const editInput = () => mounted.find((n) => n.type === 'input' && n.props?.['aria-label'] === '编辑');
      assert.equal(globalThis.document.activeElement, editInput().ref.current, '(a) 编辑 focuses bullet edit TextInput');

      // (b) Escape / 取消 / 保存 restore focus to that bullet's 编辑 button
      await mounted.act(() => editInput().props.onKeyDown(keyEvent('Escape').event));
      flushRaf();
      assert.equal(globalThis.document.activeElement, bulletEditBtn('b1').ref.current, '(b) Escape restores focus to 编辑 button');

      await mounted.act(() => click(bulletEditBtn('b1')));
      flushRaf();
      const cancelBtn = mounted.find((n) => n.type === 'button' && textOf(n) === '取消');
      await mounted.act(() => click(cancelBtn));
      flushRaf();
      assert.equal(globalThis.document.activeElement, bulletEditBtn('b1').ref.current, '(b) 取消 restores focus to 编辑 button');

      await mounted.act(() => click(bulletEditBtn('b1')));
      flushRaf();
      await mounted.act(() => editInput().props.onChange({ target: { value: 'Bullet one updated' } }));
      const saveBtn = mounted.find((n) => n.type === 'button' && textOf(n) === '保存');
      await mounted.act(async () => { click(saveBtn); await lastAct; });
      flushRaf();
      assert.equal(globalThis.document.activeElement, bulletEditBtn('b1').ref.current, '(b) 保存 restores focus to 编辑 button');

      // (c) Deleting b1 focuses b2's action button; deleting last bullet b2 focuses add-bullet input
      await mounted.act(async () => { click(bulletDelBtn('b1')); await lastAct; });
      flushRaf();
      assert.equal(globalThis.document.activeElement, bulletEditBtn('b2').ref.current, '(c) deleting bullet moves focus to adjacent bullet action button');

      await mounted.act(async () => { click(bulletDelBtn('b2')); await lastAct; });
      flushRaf();
      const addBulletInput = mounted.find((n) => n.type === 'input' && n.props?.['aria-label'] === '新增画像要点');
      assert.equal(globalThis.document.activeElement, addBulletInput.ref.current, '(c) deleting final bullet falls back to add-bullet input');

      // (d) Removing pref chip moves focus to adjacent chip remove button, then pref input
      const removePrefBtn = (label) => mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === `移除「${label}」`);
      await mounted.act(async () => { click(removePrefBtn('Pref A')); await lastAct; });
      syncPrefsQuery();
      flushRaf();
      assert.equal(globalThis.document.activeElement?.ariaLabel, '移除「Pref B」', '(d) removing preference chip focuses adjacent chip remove button');

      await mounted.act(async () => { click(removePrefBtn('Pref B')); await lastAct; });
      flushRaf();
      const prefInput = mounted.find((n) => n.type === 'input' && String(n.props?.className || '').includes('learner-pref-input'));
      assert.equal(globalThis.document.activeElement, prefInput.ref.current, '(d) removing final preference chip focuses preference input');
    } finally {
      mounted.unmount();
    }

    // Verify busy: true -> false gating across act() + unmount RAF cancellation
    const mountedBusy = ui.mount(() => h(Harness, { holdBusy: true }));
    try {
      const syncBusyPrefs = wireQuerySelectorAll(mountedBusy, (n) => n.type === 'div' && String(n.props?.className || '').includes('coach-prefs__list'));
      const removePrefA = mountedBusy.find((n) => n.type === 'button' && n.props?.['aria-label'] === '移除「Pref A」');
      const otherEl = { focus() { globalThis.document.activeElement = this; } };
      globalThis.document.activeElement = otherEl;

      await mountedBusy.act(() => click(removePrefA));
      await mountedBusy.flush(3);
      syncBusyPrefs();
      flushRaf();
      // While busy is still true, focus must NOT attempt to jump to disabled/unmounted controls
      assert.equal(globalThis.document.activeElement, otherEl, 'CoachSection waits until busy clears before focusing');
      assert.equal(pendingRafIds().length, 0, 'no premature RAF scheduled while busy');

      await mountedBusy.act(async () => {
        releaseBusy();
        await lastAct;
      });
      syncBusyPrefs();
      flushRaf();
      assert.equal(globalThis.document.activeElement?.ariaLabel, '移除「Pref B」', 'focus lands on enabled chip remove button once busy clears');

      // Unmount while RAF is pending cancels RAF
      const removePrefB = mountedBusy.find((n) => n.type === 'button' && n.props?.['aria-label'] === '移除「Pref B」');
      await mountedBusy.act(() => click(removePrefB));
      await mountedBusy.flush(3);
      await mountedBusy.act(async () => {
        releaseBusy();
        await lastAct;
      });
      const pendingBeforeUnmount = pendingRafIds();
      assert.ok(pendingBeforeUnmount.length > 0, 'RAF is scheduled once busy clears');
      mountedBusy.unmount();
      for (const id of pendingBeforeUnmount) {
        assert.ok(cancelledRafIds().includes(id), 'CoachSection cancels pending RAF on unmount');
      }
    } finally {
      mountedBusy.unmount();
    }
  });
});

test('6. TodayTimer manages log-edit focus, IME-guarded Escape, and prefs/manual panel trigger focus restoration', async () => {
  await withRafAndBrowser(async ({ flushRaf }) => {
    const today = '2026-11-08';
    function Harness() {
      const [board, setBoard] = ui.React.useState({
        timer: null,
        timerPrefs: { workMinutes: 25, breakMinutes: 5, sound: false, notify: false },
        timeLog: [{ id: 'log1', cardId: 'c1', cardTitle: 'Read Ch 1', minutes: 20, date: today, startedAt: '2026-11-08T10:00:00Z' }],
        columns: [],
        cards: {},
      });
      return inApp(ui.exports, h(TodayTimer, {
        board,
        today,
        todayCards: [{ id: 'c1', title: 'Read Ch 1' }],
        nowMs: Date.parse('2026-11-08T10:20:00Z'),
        onSavePrefs: async (prefs) => { setBoard((prev) => ({ ...prev, timerPrefs: prefs })); return true; },
        onAddLog: async () => true,
        onEditLog: async (entry, minutes) => {
          setBoard((prev) => ({ ...prev, timeLog: prev.timeLog.map((e) => (e.id === entry.id ? { ...e, minutes } : e)) }));
          return true;
        },
      }));
    }

    const mounted = ui.mount(() => h(Harness));
    try {
      assert.equal(globalThis.document.activeElement, null, 'initial render does not steal focus');

      // (a) Click 修改时长 -> focuses .board-timer__log-edit NumberInput
      const editLogTrigger = () => mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '修改时长：Read Ch 1');
      await mounted.act(() => click(editLogTrigger()));
      flushRaf();
      const logEditForm = () => mounted.find((n) => n.type === 'form' && String(n.props?.className || '').includes('board-timer__log-edit'));
      const logEditInput = () => collectNodes(logEditForm(), (n) => n.type === 'input')[0];
      assert.equal(globalThis.document.activeElement, logEditInput().ref.current, '(a) 修改时长 focuses log-edit NumberInput');

      // (b) IME-guarded Escape on .board-timer__log-edit
      const imeEsc = keyEvent('Escape', { isComposing: true });
      await mounted.act(() => logEditForm().props.onKeyDown(imeEsc.event));
      assert.ok(logEditForm(), '(b) IME Escape does not cancel log edit');

      const preventedEsc = keyEvent('Escape', { defaultPrevented: true });
      await mounted.act(() => logEditForm().props.onKeyDown(preventedEsc.event));
      assert.ok(logEditForm(), '(b) defaultPrevented Escape does not cancel log edit');

      // (c) Escape and 取消 and save restore focus to 修改时长 button
      const esc = keyEvent('Escape');
      await mounted.act(() => logEditForm().props.onKeyDown(esc.event));
      flushRaf();
      assert.equal(logEditForm(), null);
      assert.equal(esc.prevented, true);
      assert.equal(esc.stopped, true);
      assert.equal(globalThis.document.activeElement, editLogTrigger().ref.current, '(c) Escape restores focus to 修改时长 button');

      await mounted.act(() => click(editLogTrigger()));
      flushRaf();
      const cancelLogBtn = collectNodes(logEditForm(), (n) => n.type === 'button' && textOf(n) === '取消')[0];
      await mounted.act(() => click(cancelLogBtn));
      flushRaf();
      assert.equal(globalThis.document.activeElement, editLogTrigger().ref.current, '(c) 取消 restores focus to 修改时长 button');

      await mounted.act(() => click(editLogTrigger()));
      flushRaf();
      await mounted.act(() => logEditForm().props.onSubmit(syntheticEvent()));
      flushRaf();
      assert.equal(globalThis.document.activeElement, editLogTrigger().ref.current, '(c) saving log edit restores focus to 修改时长 button');

      // (d) 改时长 (prefs) 取消 & submit restore focus to 改时长 trigger
      const prefsTrigger = () => mounted.find((n) => n.type === 'button' && textOf(n).includes('改时长'));
      await mounted.act(() => click(prefsTrigger()));
      const prefsForm = () => mounted.find((n) => n.type === 'form' && n.props?.['aria-label'] === '改时长');
      const prefsCancel = collectNodes(prefsForm(), (n) => n.type === 'button' && textOf(n) === '取消')[0];
      await mounted.act(() => click(prefsCancel));
      flushRaf();
      assert.equal(globalThis.document.activeElement, prefsTrigger().ref.current, '(d) prefs 取消 restores focus to 改时长');

      await mounted.act(() => click(prefsTrigger()));
      await mounted.act(() => prefsForm().props.onSubmit(syntheticEvent()));
      flushRaf();
      assert.equal(globalThis.document.activeElement, prefsTrigger().ref.current, '(d) prefs submit restores focus to 改时长');

      // (d) 补记一段 (manual) 取消 & submit restore focus to 补记一段 trigger
      const manualTrigger = () => mounted.find((n) => n.type === 'button' && textOf(n).includes('补记一段'));
      await mounted.act(() => click(manualTrigger()));
      const manualForm = () => mounted.find((n) => n.type === 'form' && n.props?.['aria-label'] === '补记一段');
      const manualCancel = collectNodes(manualForm(), (n) => n.type === 'button' && textOf(n) === '取消')[0];
      await mounted.act(() => click(manualCancel));
      flushRaf();
      assert.equal(globalThis.document.activeElement, manualTrigger().ref.current, '(d) manual 取消 restores focus to 补记一段');

      await mounted.act(() => click(manualTrigger()));
      await mounted.act(() => manualForm().props.onSubmit(syntheticEvent()));
      flushRaf();
      assert.equal(globalThis.document.activeElement, manualTrigger().ref.current, '(d) manual submit restores focus to 补记一段');
    } finally {
      mounted.unmount();
    }
  });
});

test('7. CardEditor restores focus after clear due/plannedDate, remove label, and delete checklist item', async () => {
  await withRafAndBrowser(async ({ flushRaf }) => {
    const today = '2026-11-08';
    const card = {
      id: 'c1',
      title: 'Review OS',
      note: '',
      due: '2026-11-10',
      plannedDate: today,
      labels: ['exam', 'os'],
      checklist: [
        { id: 'i1', text: 'Read notes', done: false },
        { id: 'i2', text: 'Solve problems', done: false },
      ],
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-01T10:00:00Z',
    };
    const board = { revision: 1, columns: [{ id: 'todo', title: 'Todo', done: false, cardIds: ['c1'] }], cards: { c1: card }, archived: [] };
    const mounted = ui.mount(() => h(CardEditor, {
      card, board, today, onSave: async () => true, onArchive: () => {}, onDelete: async () => true, onClose: () => {},
    }));
    try {
      const clearDueBtn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '清除截止日期');
      await mounted.act(() => click(clearDueBtn));
      flushRaf();
      const dueInput = mounted.find((n) => n.type === 'input' && n.props?.['aria-label'] === '截止日期');
      assert.ok(dueInput.ref?.current && globalThis.document.activeElement === dueInput.ref.current, '清除截止日期 restores focus to due input');

      const clearPlanBtn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '取消排期');
      await mounted.act(() => click(clearPlanBtn));
      flushRaf();
      const planInput = mounted.find((n) => n.type === 'input' && n.props?.['aria-label'] === '排在哪天');
      assert.ok(planInput.ref?.current && globalThis.document.activeElement === planInput.ref.current, '取消排期 restores focus to plannedDate input');

      const removeExamBtn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '移除标签 exam');
      await mounted.act(() => click(removeExamBtn));
      flushRaf();
      const removeOsBtn = () => mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '移除标签 os');
      assert.ok(removeOsBtn()?.ref?.current && globalThis.document.activeElement === removeOsBtn().ref.current, 'removing label focuses adjacent label remove button');

      await mounted.act(() => click(removeOsBtn()));
      flushRaf();
      const labelInput = mounted.find((n) => n.type === 'input' && n.props?.['aria-label'] === '添加标签');
      assert.ok(labelInput.ref?.current && globalThis.document.activeElement === labelInput.ref.current, 'removing final label focuses label input');

      const delItem1Btn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '删除子项：Read notes');
      await mounted.act(() => click(delItem1Btn));
      flushRaf();
      const delItem2Btn = () => mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '删除子项：Solve problems');
      assert.ok(delItem2Btn()?.ref?.current && globalThis.document.activeElement === delItem2Btn().ref.current, 'deleting checklist item focuses adjacent remove button');

      await mounted.act(() => click(delItem2Btn()));
      flushRaf();
      const addItemInput = mounted.find((n) => n.type === 'input' && n.props?.['aria-label'] === '添加子项');
      assert.ok(addItemInput.ref?.current && globalThis.document.activeElement === addItemInput.ref.current, 'deleting final checklist item focuses add-item input');
    } finally {
      mounted.unmount();
    }
  });
});

test('8. CourseField omits aria-controls when closed, empty-filtered, or group-hidden and sets valid IDs when open', () => {
  const courses = [
    { name: 'OS / Ch1', count: 1, active: true },
    { name: 'OS / Ch2', count: 1, active: true },
    ...Array.from({ length: 6 }, (_, i) => ({ name: `Course ${i + 1}`, count: 1, active: true })),
  ];
  const closedHtml = ssr(React.createElement(ssrMod.CourseField, { courses, value: 'OS / Ch1', onChange: () => {}, initialOpen: false }));
  const closedInput = closedHtml.match(/<input[^>]*role="combobox"[^>]*>/)?.[0] || '';
  const closedMore = closedHtml.match(/<button[^>]*course-field__more[^>]*>/)?.[0] || '';
  const closedGroup = closedHtml.match(/<button[^>]*course-field__pick--group[^>]*>/)?.[0] || '';
  assert.doesNotMatch(closedInput, /aria-controls=/, 'closed combobox input never emits dangling aria-controls');
  assert.doesNotMatch(closedMore, /aria-controls=/, 'closed 全部课程 button never emits dangling aria-controls');
  assert.match(closedGroup, /aria-expanded="true"/, 'group chip expanded when closed and group chosen');
  assert.match(closedGroup, /aria-controls="[^"]+"/, 'group chip points to mounted chapters panel when closed');

  const openHtml = ssr(React.createElement(ssrMod.CourseField, { courses, value: 'OS / Ch1', onChange: () => {}, initialOpen: true }));
  const openInput = openHtml.match(/<input[^>]*role="combobox"[^>]*>/)?.[0] || '';
  const openMore = openHtml.match(/<button[^>]*course-field__more[^>]*>/)?.[0] || '';
  const openGroup = openHtml.match(/<button[^>]*course-field__pick--group[^>]*>/)?.[0] || '';
  const inputControls = openInput.match(/aria-controls="([^"]+)"/)?.[1];
  const moreControls = openMore.match(/aria-controls="([^"]+)"/)?.[1];
  assert.ok(inputControls, 'open combobox input sets aria-controls');
  assert.ok(moreControls, 'open 全部课程 button sets aria-controls');
  assert.match(openHtml, new RegExp(`role="listbox"[^>]*id="${inputControls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"|id="${inputControls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*role="listbox"`));
  assert.match(openHtml, new RegExp(`class="course-field__panel"[^>]*id="${moreControls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(openGroup, /aria-expanded="false"/, 'group chip collapsed while all-courses panel is open');
  assert.doesNotMatch(openGroup, /aria-controls=/, 'group chip omits aria-controls while chapters panel is unmounted');

  // Empty filter while open: ScrollWindow renders empty paragraph without role="listbox"
  const emptyOpenHtml = ssr(React.createElement(ssrMod.CourseField, { courses, value: 'zzzz-no-course', onChange: () => {}, initialOpen: true }));
  const emptyInput = emptyOpenHtml.match(/<input[^>]*role="combobox"[^>]*>/)?.[0] || '';
  const emptyMore = emptyOpenHtml.match(/<button[^>]*course-field__more[^>]*>/)?.[0] || '';
  assert.doesNotMatch(emptyOpenHtml, /role="listbox"/, 'ScrollWindow omits listbox when empty');
  assert.doesNotMatch(emptyInput, /aria-controls=/, 'open empty-filtered combobox omits dangling aria-controls');
  assert.match(emptyMore, /aria-controls="[^"]+"/, 'panel container still exists so more button keeps aria-controls');
});

test('9. PlanTable fixes goal section landmark, empty row, rowheader group, and moves more button outside table', async () => {
  const mkPoint = (i, extra = {}) => ({
    part: Math.floor(i / 5) + 1,
    id: `p${i}`,
    objective: `Objective ${i}`,
    state: 'kept',
    source: { sourceId: 's1', title: 'Notes', page: i + 1 },
    ...extra,
  });
  const bigList = Array.from({ length: 90 }, (_, i) => mkPoint(i));
  const c = jobContract({
    id: 'j1',
    status: 'complete',
    deckTitle: 'Deck',
    requestedTotal: 90,
    savedCount: 90,
    parts: 18,
    startedAt: '2026-11-08T10:00:00Z',
    planTargets: { list: bigList },
    steps: [],
  });

  await withBrowserGlobals(() => {
    for (const [lang, goalLabel] of [['zh', '这次任务的目标'], ['en', 'Goal of this job']]) {
      const html = ssr(inApp(ssrMod, React.createElement(ssrMod.PlanTable, { contract: c, task: { id: 'j1', status: 'complete' } })), lang);
      assert.match(html, new RegExp(`<section class="tc-plan__goal" aria-label="${goalLabel}"`), `${lang}: .tc-plan__goal is a <section> with aria-label`);
      assert.doesNotMatch(html, /<div class="tc-plan__goal"/, `${lang}: .tc-plan__goal is no longer a div`);

      // Group header children wrapped in <div role="rowheader" aria-colspan="4">
      assert.match(html, /<div role="row" class="tc-plan__group"><div role="rowheader" aria-colspan="4"/, `${lang}: group row wraps children in rowheader with aria-colspan=4`);

      // .tc-plan__more sits AFTER closing </div> of role="table"
      const tableStart = html.indexOf('role="table"');
      const moreIdx = html.indexOf('<div class="tc-plan__more"');
      assert.ok(tableStart > -1 && moreIdx > tableStart, `${lang}: both role=table and .tc-plan__more render for 90 rows`);
      const between = html.slice(tableStart, moreIdx);
      // Verify table closed before .tc-plan__more by checking a balanced div count or absence of open table
      let depth = 1;
      for (const m of between.matchAll(/<div\b|<\/div>/g)) {
        depth += m[0] === '<div' ? 1 : -1;
      }
      assert.equal(depth, 0, `${lang}: .tc-plan__more sits outside the closing </div> of role="table"`);
    }
  });

  // Empty filter state: no role="row" inside role="table" without role="cell"
  const mounted = ui.mount(() => inApp(ui.exports, h(PlanTable, {
    contract: jobContract({
      id: 'j2',
      status: 'complete',
      deckTitle: 'Deck',
      requestedTotal: 1,
      savedCount: 1,
      parts: 1,
      startedAt: '2026-11-08T10:00:00Z',
      planTargets: { list: [mkPoint(0)] },
      steps: [],
    }),
    task: { id: 'j2', status: 'complete' },
  })));
  try {
    const searchInput = mounted.find((n) => n.type === 'input' && String(n.props?.className || '').includes('tc-plan__search'));
    await mounted.act(() => searchInput.props.onChange({ target: { value: 'zzzz-no-match' } }));
    const emptyEl = mounted.find((n) => String(n.props?.className || '').includes('tc-empty'));
    assert.ok(emptyEl, 'empty filter message renders');
    const tableNode = mounted.find((n) => n.props?.role === 'table');
    if (tableNode) {
      const badRow = collectNodes(tableNode, (n) => {
        if (n.props?.role !== 'row') return false;
        const cells = collectNodes(n, (c) => ['cell', 'columnheader', 'rowheader'].includes(c.props?.role));
        return cells.length === 0;
      });
      assert.equal(badRow.length, 0, 'every role="row" inside role="table" owns a cell/header');
    }
  } finally {
    mounted.unmount();
  }
});

test('10. SealAlbumView manages confirm focus, IME-guarded Escape, cancel return focus, and post-remove focus', async () => {
  await withRafAndBrowser(async ({ flushRaf }) => {
    const mkEntry = (id, title) => ({
      id,
      title,
      edition: 'letterpress',
      sealId: 'clean-sweep',
      sealChars: ['全', '胜'],
      sealStyle: 'yang',
      seed: 123,
      correct: 5,
      answered: 5,
      total: 5,
      accuracy: 100,
      dateLabel: '2026.11.21',
    });
    const palette = { ink: '#c93d22', paper: '#ece4d6', accent: '#c93d22' };
    let goStudioCount = 0;

    function Harness() {
      const [entries, setEntries] = ui.React.useState([
        mkEntry('e1', 'Deck One'),
        mkEntry('e2', 'Deck Two'),
      ]);
      return h(SealAlbumView, {
        entries,
        palette,
        reducedMotion: true,
        onRemove: (id) => setEntries((prev) => prev.filter((item) => item.id !== id)),
        onGoStudio: () => { goStudioCount += 1; },
      });
    }

    const mounted = ui.mount(() => h(Harness));
    try {
      assert.equal(globalThis.document.activeElement, null, 'initial render does not steal focus');
      assert.equal(mounted.findAll((n) => typeof n.props?.onKeyDown === 'function').length, 0, 'no Escape interceptor when inline confirm is closed so Escape bubbles to Dialog');
      const removeTrigger = () => mounted.find((n) => n.type === 'button' && textOf(n).includes('移出印谱') && !textOf(n).includes('确认'));
      const confirmBtn = () => mounted.find((n) => n.type === 'button' && textOf(n).includes('确认移出印谱'));
      const cancelBtn = () => mounted.find((n) => n.type === 'button' && textOf(n) === '取消');

      // (a) Clicking 移出印谱 focuses inline 取消 button
      await mounted.act(() => click(removeTrigger()));
      flushRaf();
      assert.ok(cancelBtn()?.ref?.current && globalThis.document.activeElement === cancelBtn().ref.current, '(a) 移出印谱 focuses inline 取消 button');

      // (b) IME-guarded Escape on confirm container
      const container = mounted.find((n) => typeof n.props?.onKeyDown === 'function' && collectNodes(n, (c) => c.type === 'button' && textOf(c) === '取消').length > 0);
      assert.ok(container, 'inline confirm container handles Escape onKeyDown');

      await mounted.act(() => container.props.onKeyDown(keyEvent('Escape', { isComposing: true }).event));
      assert.ok(cancelBtn(), '(b) IME Escape does not close inline confirm');

      await mounted.act(() => container.props.onKeyDown(keyEvent('Escape', { defaultPrevented: true }).event));
      assert.ok(cancelBtn(), '(b) defaultPrevented Escape does not close inline confirm');

      const esc = keyEvent('Escape');
      await mounted.act(() => container.props.onKeyDown(esc.event));
      flushRaf();
      assert.equal(esc.prevented, true);
      assert.equal(esc.stopped, true);
      assert.equal(cancelBtn(), null, '(b) Escape closes inline confirm');
      assert.ok(removeTrigger()?.ref?.current && globalThis.document.activeElement === removeTrigger().ref.current, '(c) Escape returns focus to 移出印谱 button');

      // (c) Clicking 取消 returns focus to 移出印谱 button
      await mounted.act(() => click(removeTrigger()));
      flushRaf();
      await mounted.act(() => click(cancelBtn()));
      flushRaf();
      assert.ok(removeTrigger()?.ref?.current && globalThis.document.activeElement === removeTrigger().ref.current, '(c) 取消 returns focus to 移出印谱 button');

      // (d) Confirming removal moves focus to remaining item's 移出印谱 button
      await mounted.act(() => click(removeTrigger()));
      flushRaf();
      await mounted.act(() => click(confirmBtn()));
      flushRaf();
      assert.match(mounted.text(), /Deck Two/);
      assert.ok(removeTrigger()?.ref?.current && globalThis.document.activeElement === removeTrigger().ref.current, '(d) confirming removal moves focus to remaining item 移出印谱 button');

      // (d) Confirming final removal moves focus to empty-state 去制作一张明信片 button
      await mounted.act(() => click(removeTrigger()));
      flushRaf();
      await mounted.act(() => click(confirmBtn()));
      flushRaf();
      const goStudioBtn = mounted.find((n) => n.type === 'button' && textOf(n).includes('去制作一张明信片'));
      assert.ok(goStudioBtn, 'empty state renders 去制作一张明信片');
      assert.ok(goStudioBtn.ref?.current && globalThis.document.activeElement === goStudioBtn.ref.current, '(d) confirming last removal focuses 去制作一张明信片');
      assert.equal(goStudioCount, 0);
    } finally {
      mounted.unmount();
    }

    // Check English labels render with zero Han
    const enHtml = ssr(React.createElement(ssrMod.SealAlbumView, {
      entries: [mkEntry('e1', 'Deck One')],
      palette,
      reducedMotion: true,
      onRemove: () => {},
      onGoStudio: () => {},
    }), 'en');
    assert.match(enHtml, /Remove from album/);
    assert.doesNotMatch(enHtml.replace(/Deck One|2026\.11\.21/g, ''), HAN_RE);
  });
});
