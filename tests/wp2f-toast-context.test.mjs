import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

// UI wave 2 · WP-F (#91 #90): one toast context, one feedback region, and Board's undo goes through it.
const m = await loadUi(`export { ToastContext, useToast, createToastApi, shouldAutoDismiss } from './ui/components/index.js'; export * from './ui/components/Feedback.jsx';
  export { noticeToToast, errorToToast } from './ui/ActionFeedback.jsx'; export { setUiLanguage } from './ui/i18n.js';`);

test('useToast without a provider is silent, so a component can render alone (tests, previews)', () => {
  let api;
  const Probe = () => { api = m.useToast(); return null; };
  renderToStaticMarkup(React.createElement(Probe));
  for (const name of ['show', 'success', 'info', 'warning', 'error', 'dismiss']) assert.equal(typeof api[name], 'function', name);
  assert.doesNotThrow(() => { api.show({ message: 'x' }); api.success('x'); api.error(new Error('x')); api.dismiss(); });
});

test('the context hands the provider\'s api to every consumer', () => {
  const api = { marker: true };
  let seen;
  const Probe = () => { seen = m.useToast(); return null; };
  renderToStaticMarkup(React.createElement(m.ToastContext.Provider, { value: api }, React.createElement(Probe)));
  assert.equal(seen, api);
});

const recorder = () => {
  const log = [];
  return { log, api: m.createToastApi({ setNotice: (value) => log.push(['notice', value]), setError: (value) => log.push(['error', value]) }) };
};

test('success, info and warning are notices with their tone', () => {
  const { log, api } = recorder();
  api.success('已保存'); api.info('提示'); api.warning('注意', { persistent: true });
  assert.deepEqual(log, [
    ['notice', { text: '已保存', tone: 'success' }],
    ['notice', { text: '提示', tone: 'info' }],
    ['notice', { text: '注意', tone: 'warning', persistent: true }],
  ]);
});

test('show carries action, undo, timeout and scope through to the notice protocol', () => {
  const { log, api } = recorder();
  const undo = () => {};
  api.show({ tone: 'success', message: '已删除', action: { label: '撤销', onClick: undo }, undo: true, timeout: 8000, scope: 's' });
  assert.deepEqual(log[0], ['notice', { text: '已删除', tone: 'success', undo: true, timeout: 8000, scope: 's', action: { label: '撤销', run: undo } }]);
  api.show({ message: 'plain' });
  assert.deepEqual(log[1], ['notice', { text: 'plain', tone: 'info' }], 'no empty fields');
  api.dismiss();
  assert.deepEqual(log[2], ['notice', '']);
});

test('error reads the message of whatever was thrown and offers a retry', () => {
  const { log, api } = recorder();
  api.error(new Error('磁盘已满'));
  api.error('plain text');
  const retry = () => {};
  api.error({ message: 'nope' }, { retry });
  assert.deepEqual(log[0], ['error', { text: '磁盘已满' }]);
  assert.deepEqual(log[1], ['error', { text: 'plain text' }]);
  assert.deepEqual(log[2], ['error', { text: 'nope', action: { label: '重试', run: retry } }]);
  api.error(undefined);
  assert.equal(log[3][1].text, '这次没有成功，也没有拿到具体原因。可以再试一次。');
});

test('the region shows an undo notice as a toast that may leave by itself but is held while hovered', () => {
  const toast = m.noticeToToast({ text: '已删除', tone: 'success', undo: true, timeout: 8000, action: { label: '撤销', run() {} }, key: 7 }, false);
  assert.equal(toast.undo, true);
  assert.equal(toast.timeout, 8000);
  assert.equal(m.shouldAutoDismiss(toast), true, 'an undo offer expires, like Board\'s eight seconds');
  assert.equal(toast.action.label, '撤销');
  assert.equal(m.shouldAutoDismiss(m.noticeToToast({ text: 'x', tone: 'success', action: { label: 'go', run() {} } }, false)), false, 'any other action toast stays');
  assert.equal(m.noticeToToast({ text: 'x', action: { label: 'a', run() {} } }, true).action.disabled, true, 'busy disables the action');
  assert.equal(m.errorToToast({ text: 'bad' }, false).tone, 'error');
});

test('Board no longer owns a toast region or a timer: its undo goes through the shared toast', async () => {
  const prevIframe = globalThis.HTMLIFrameElement;
  if (typeof globalThis.HTMLIFrameElement === 'undefined') globalThis.HTMLIFrameElement = class HTMLIFrameElement {};
  try {
    await withBrowserGlobals(async () => {
      const ui = await loadInteractiveUi(`
        export { default as Board } from './ui/Board.jsx';
        export { ToastContext, ToastRegion } from './ui/components/Feedback.jsx';
        export { StudyServicesContext } from './ui/study-context.jsx';
        export { setUiLanguage } from './ui/i18n.js';
      `);
      const { React: R, exports: ex, mount } = ui;
      ex.setUiLanguage('zh');
      const h = R.createElement;
      const noop = () => {};

      const shown = [];
      let dismissed = 0;
      const toastApi = {
        show: (opts) => shown.push(opts),
        success: noop,
        info: noop,
        warning: noop,
        error: noop,
        dismiss: () => { dismissed += 1; },
      };

      const mutateCalls = [];
      const board = {
        revision: 1,
        columns: [{ id: 'todo', title: '待办', cardIds: ['c1'] }],
        cards: { c1: { id: 'c1', title: '复习图论', labels: [], updatedAt: '2026-12-01T00:00:00Z' } },
        archived: [],
        timeLog: [],
      };
      const state = {
        board,
        error: '',
        conflict: false,
        busy: false,
        mutate: async (action, args) => {
          mutateCalls.push([action, args]);
          return true;
        },
        refresh: noop,
        clearError: noop,
      };
      const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop };

      const app = mount(() => h(ex.ToastContext.Provider, { value: toastApi },
        h(ex.StudyServicesContext.Provider, { value: services },
          h(ex.Board, { state, library: { root: '/lib', decks: [], sources: [], focus: { course: '*', courses: [] } }, view: 'all' }))));

      assert.equal(app.findAll((n) => n.type === ex.ToastRegion).length, 0, 'Board renders no ToastRegion of its own');
      assert.equal(app.findAll((n) => typeof n.props?.className === 'string' && n.props.className.includes('sh-toasts')).length, 0);

      const cardMenuBtn = app.find((n) => n.type === 'button' && n.props?.['aria-label'] === '更多操作：复习图论');
      assert.ok(cardMenuBtn, 'card menu button found');
      await app.act(() => click(cardMenuBtn));

      const deleteItem = app.find((n) => n.type === 'button' && n.props?.role === 'menuitem' && app.text(n).includes('删除'));
      assert.ok(deleteItem, 'delete menu item found');
      await app.act(() => click(deleteItem));

      const confirmBtn = app.find((n) => n.type === 'button' && app.text(n) === '确认删除');
      assert.ok(confirmBtn, 'delete confirmation button found');
      await app.act(() => click(confirmBtn));
      await app.flush();

      assert.deepEqual(mutateCalls[0], ['board.card.remove', { id: 'c1' }]);
      assert.equal(shown.length, 1, 'Board delegates undo notice to shared ToastContext');
      assert.equal(shown[0].tone, 'success');
      assert.equal(shown[0].message, '已删除：复习图论');
      assert.equal(shown[0].undo, true);
      assert.equal(shown[0].timeout, 8000);
      assert.equal(shown[0].action?.label, '撤销');

      await app.act(() => shown[0].action.onClick());
      assert.equal(dismissed, 1, 'clicking undo dismisses shared toast');
      assert.equal(mutateCalls[1][0], 'board.card.undelete', 'clicking undo restores deleted card');
      app.unmount();
    });
  } finally {
    if (prevIframe === undefined) delete globalThis.HTMLIFrameElement;
    else globalThis.HTMLIFrameElement = prevIframe;
  }
});

test('App renders the single feedback region and offers the toast api to every page', async () => {
  const prevIframe = globalThis.HTMLIFrameElement;
  if (typeof globalThis.HTMLIFrameElement === 'undefined') globalThis.HTMLIFrameElement = class HTMLIFrameElement {};
  try {
    await withBrowserGlobals(async () => {
      const ui = await loadInteractiveUi(`
        export { default as App } from './ui/App.jsx';
        export { default as ActionFeedback } from './ui/ActionFeedback.jsx';
        export { ToastContext, ToastRegion } from './ui/components/Feedback.jsx';
        export { UI_BUILD_VERSION } from './ui/UpdateCenter.jsx';
        export { setUiLanguage } from './ui/i18n.js';
      `);
      const { React: R, exports: ex, mount } = ui;
      ex.setUiLanguage('zh');
      const h = R.createElement;

      const call = async (op) => {
        if (op === 'binding.get') return { root: '/lib', provider: '', model: '' };
        if (op === 'snapshot') {
          return {
            root: '/lib',
            fingerprint: 'fp-1',
            decks: [],
            sources: [],
            runs: [],
            jobs: [],
            settings: {},
            focus: { course: '*', courses: [] },
            capabilities: [{ id: 'board', operations: [{ name: 'view', available: true }] }],
          };
        }
        if (op === 'board.get') {
          return { revision: 1, columns: [{ id: 'todo', title: '待办', cardIds: [] }], cards: {}, archived: [], timeLog: [] };
        }
        if (op === 'dailyPlan.get') return { date: '2026-12-01', tasks: [], budgetMinutes: 30 };
        if (op === 'update.check') return { current: ex.UI_BUILD_VERSION, latest: ex.UI_BUILD_VERSION, upgraded: ex.UI_BUILD_VERSION };
        return {};
      };

      const app = mount(() => h(ex.App, { call, host: {} }));
      await app.flush(8);

      const feedbackRegions = app.findAll((n) => n.type === ex.ActionFeedback);
      assert.equal(feedbackRegions.length, 1, 'App renders exactly one ActionFeedback region');
      const toastRegions = app.findAll((n) => n.type === ex.ToastRegion);
      assert.equal(toastRegions.length, 1, 'App renders exactly one ToastRegion');

      // UpdateWatch consumes ToastContext inside App and renders its toast into App's single ActionFeedback region
      const toastMsg = app.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('sh-toast--success'));
      assert.ok(toastMsg, 'UpdateWatch toast delivered through App ToastContext.Provider into ActionFeedback');
      assert.match(app.text(toastMsg), new RegExp(`已升级到 ${ex.UI_BUILD_VERSION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));

      app.unmount();
    });
  } finally {
    if (prevIframe === undefined) delete globalThis.HTMLIFrameElement;
    else globalThis.HTMLIFrameElement = prevIframe;
  }
});
