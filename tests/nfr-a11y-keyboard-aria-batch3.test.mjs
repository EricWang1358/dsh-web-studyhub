import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nativeSelects } from './helpers/native-selects.mjs';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

const require = createRequire(import.meta.url);
const compiled = await build({
  stdin: {
    contents: `
      export { default as CourseMethodCard } from './ui/CourseMethodCard.jsx';
      export { FocusDurationPanel } from './ui/charts/DashboardCharts.jsx';
      export { BackupSection } from './ui/settings/BackupSection.jsx';
      export { default as OutlinePanel } from './ui/document-preview/reader/OutlinePanel.jsx';
      export { default as SourcePicker } from './ui/SourcePicker.jsx';
      export { default as SectionPractice } from './ui/document-preview/practice/SectionPractice.jsx';
      export { TokenEstimateView } from './ui/TokenUsage.jsx';
      export { default as CustomReadiness } from './ui/CustomReadiness.jsx';
      export { default as FlipCard } from './ui/FlipCard.jsx';
      export { ScheduleSection } from './ui/settings/ScheduleSection.jsx';
      export { ExamAlignmentView } from './ui/settings/ExamAlignmentSwitch.jsx';
      export { AppContext } from './ui/app/app-context.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { ToastContext, createToastApi } from './ui/components/index.js';
      export { setUiLanguage } from './ui/i18n.js';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['react', 'react-dom'],
  plugins: [nativeSelects],
  loader: { '.css': 'text' },
  logLevel: 'silent',
});
const ssrMod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, ssrMod, ssrMod.exports);
const uiStatic = ssrMod.exports;

const h = React.createElement;
const noop = () => {};

function withRaf(fn) {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  let seq = 0;
  const queue = new Map();
  const cancelled = [];
  globalThis.requestAnimationFrame = (cb) => {
    const id = ++seq;
    queue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    if (queue.delete(id)) cancelled.push(id);
  };
  const flushRaf = () => {
    const entries = [...queue.entries()];
    queue.clear();
    for (const [, cb] of entries) cb(16);
  };
  return Promise.resolve()
    .then(() => fn({ flushRaf, pendingCount: () => queue.size, cancelled }))
    .finally(() => {
      if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
      else globalThis.requestAnimationFrame = prevRaf;
      if (prevCancel === undefined) delete globalThis.cancelAnimationFrame;
      else globalThis.cancelAnimationFrame = prevCancel;
    });
}

function keyEvent(key, extra = {}) {
  let prevented = false;
  let stopped = false;
  return {
    key,
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; },
    get prevented() { return prevented; },
    get stopped() { return stopped; },
    nativeEvent: extra.nativeEvent || {},
    ...extra,
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function renderStatic(el, lang = 'zh', services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, navigate: noop, host: {} }) {
  uiStatic.setUiLanguage(lang);
  try {
    return renderToStaticMarkup(h(uiStatic.StudyServicesContext.Provider, { value: services }, el));
  } finally {
    uiStatic.setUiLanguage('zh');
  }
}

test('1. CourseMethodCard: focuses name input on edit, handles guarded Escape, restores focus on cancel/save, and gives group role to alternatives', async () => {
  await withBrowserGlobals(() => withRaf(async ({ flushRaf, pendingCount }) => {
    const ui = await loadInteractiveUi(`
      export { default as CourseMethodCard } from './ui/CourseMethodCard.jsx';
      export { AppContext } from './ui/app/app-context.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { CourseMethodCard, AppContext, StudyServicesContext, setUiLanguage } = ui.exports;
    const el = ui.React.createElement;

    const course = {
      id: 'course-net',
      name: 'Net',
      method: {
        version: 1,
        name: 'My Method',
        stages: [{ name: 'Practice', activity: 'practice', alternatives: ['review'], level: 'medium' }],
      },
    };
    const data = {
      courses: [course],
      sources: [{ id: 's1', courses: ['Net'], text: 'material' }],
      decks: [{ id: 'd1', course: 'Net', cards: [{ id: 'c1' }] }],
      attempts: [],
    };
    let saveGate = null;
    const services = {
      call: async () => ({}),
      act: async (action) => {
        if (action === 'course.save' && saveGate) await saveGate.promise;
      },
      busy: false,
      notify: noop,
      navigate: noop,
      host: { capabilities: { chat: true } },
    };

    const renderCard = (lang = 'zh') => {
      setUiLanguage(lang);
      return el(StudyServicesContext.Provider, { value: services },
        el(AppContext.Provider, { value: { data, set: noop, host: services.host } },
          el(CourseMethodCard, { course, data, readout: { index: 0, total: 1 } })));
    };

    const mounted = ui.mount(() => renderCard('zh'));
    await mounted.flush();

    assert.equal(globalThis.document.activeElement, null, 'must not steal focus on initial mount');
    const alsoGroup = mounted.find(n => n.type === 'div' && n.props?.className === 'course-method__also');
    assert.ok(alsoGroup, 'alternatives group is rendered');
    assert.equal(alsoGroup.props.role, 'group');
    assert.equal(alsoGroup.props['aria-label'], '也可以');

    mounted.rerender(() => renderCard('en'));
    const alsoGroupEn = mounted.find(n => n.type === 'div' && n.props?.className === 'course-method__also');
    assert.equal(alsoGroupEn.props.role, 'group');
    assert.equal(alsoGroupEn.props['aria-label'], 'You can also');
    mounted.rerender(() => renderCard('zh'));

    const editBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('改学法'));
    assert.ok(editBtn);
    await mounted.act(() => click(editBtn));

    const form = mounted.find(n => n.type === 'div' && n.props?.className === 'course-method__form');
    assert.ok(form, 'editor form opens');
    const nameInput = mounted.find(n => n.type === 'input' && n.props?.value === 'My Method');
    assert.ok(nameInput?.ref?.current, 'name input has attached ref');
    assert.equal(globalThis.document.activeElement, nameInput.ref.current, 'focus moves to first TextInput on clicking edit');

    const imeEsc = keyEvent('Escape', { isComposing: true, nativeEvent: { isComposing: true } });
    await mounted.act(() => form.props.onKeyDown(imeEsc));
    assert.equal(imeEsc.prevented, false);
    assert.equal(imeEsc.stopped, false);
    assert.ok(mounted.find(n => n.props?.className === 'course-method__form'), 'IME Escape does not cancel');

    const preHandledEsc = keyEvent('Escape', { defaultPrevented: true });
    await mounted.act(() => form.props.onKeyDown(preHandledEsc));
    assert.equal(preHandledEsc.stopped, false);
    assert.ok(mounted.find(n => n.props?.className === 'course-method__form'), 'defaultPrevented Escape does not cancel');

    const esc = keyEvent('Escape');
    await mounted.act(() => form.props.onKeyDown(esc));
    assert.equal(esc.prevented, true);
    assert.equal(esc.stopped, true);
    assert.equal(mounted.find(n => n.props?.className === 'course-method__form'), null, 'Escape closes editor');

    flushRaf();
    const restoredEditBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('改学法'));
    assert.ok(restoredEditBtn?.ref?.current);
    assert.equal(globalThis.document.activeElement, restoredEditBtn.ref.current, 'Escape restores focus via RAF to 改学法');

    await mounted.act(() => click(restoredEditBtn));
    saveGate = deferred();
    const saveBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('保存学法'));
    const savePromise = mounted.act(() => click(saveBtn));
    await mounted.flush();
    const busyForm = mounted.find(n => n.type === 'div' && n.props?.className === 'course-method__form');
    const busyEsc = keyEvent('Escape');
    await mounted.act(() => busyForm.props.onKeyDown(busyEsc));
    assert.equal(busyEsc.stopped, false);
    assert.ok(mounted.find(n => n.props?.className === 'course-method__form'), 'Escape does not cancel while working');

    saveGate.resolve();
    await savePromise;
    await mounted.flush();
    assert.equal(mounted.find(n => n.props?.className === 'course-method__form'), null, 'save closes editor');
    flushRaf();
    const afterSaveBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('改学法'));
    assert.equal(globalThis.document.activeElement, afterSaveBtn.ref.current, 'save restores focus via RAF to 改学法');

    await mounted.act(() => click(afterSaveBtn));
    const formForUnmount = mounted.find(n => n.type === 'div' && n.props?.className === 'course-method__form');
    await mounted.act(() => formForUnmount.props.onKeyDown(keyEvent('Escape')));
    assert.ok(pendingCount() > 0, 'RAF is scheduled');
    mounted.unmount();
    assert.equal(pendingCount(), 0, 'pending RAF is cancelled on unmount');
  }));
});

test('2. DashboardCharts FocusDurationPanel: focuses NumberInput, guards Escape, restores focus to exact row edit button', async () => {
  await withBrowserGlobals(() => withRaf(async ({ flushRaf, pendingCount }) => {
    const ui = await loadInteractiveUi(`
      export { FocusDurationPanel } from './ui/charts/DashboardCharts.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { FocusDurationPanel, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const el = ui.React.createElement;

    const today = '2026-10-02';
    const board = {
      timeLog: [
        { id: 'e1', cardTitle: 'Task One', startedAt: '2026-10-02T09:00:00.000Z', minutes: 25 },
        { id: 'e2', cardTitle: 'Task Two', startedAt: '2026-10-02T10:00:00.000Z', minutes: 30 },
      ],
    };
    let editGate = null;
    const mounted = ui.mount(() => el(StudyServicesContext.Provider, { value: { busy: false } },
      el(FocusDurationPanel, {
        board,
        today,
        timeZone: 'UTC',
        nowMs: Date.parse('2026-10-02T12:00:00.000Z'),
        onEditLog: async () => {
          if (editGate) await editGate.promise;
          return true;
        },
        onRemoveLog: noop,
      })));
    await mounted.flush();

    assert.equal(globalThis.document.activeElement, null, 'initial mount must not steal focus');

    const editBtn1 = mounted.find(n => n.type === 'button' && n.props?.['aria-label'] === '修改时长：Task One');
    assert.ok(editBtn1);
    await mounted.act(() => click(editBtn1));

    const numInput = mounted.find(n => n.type === 'input' && n.props?.type === 'number');
    assert.ok(numInput?.ref?.current, 'NumberInput has ref');
    assert.equal(globalThis.document.activeElement, numInput.ref.current, 'focus moves to NumberInput when editing starts');

    const form = mounted.find(n => n.type === 'form' && n.props?.className === 'dash-focus__log-edit');
    const imeEsc = keyEvent('Escape', { keyCode: 229 });
    await mounted.act(() => form.props.onKeyDown(imeEsc));
    assert.equal(imeEsc.stopped, false);
    assert.ok(mounted.find(n => n.props?.className === 'dash-focus__log-edit'));

    const preHandledEsc = keyEvent('Escape', { defaultPrevented: true });
    await mounted.act(() => form.props.onKeyDown(preHandledEsc));
    assert.equal(preHandledEsc.stopped, false);
    assert.ok(mounted.find(n => n.props?.className === 'dash-focus__log-edit'));

    const esc = keyEvent('Escape');
    await mounted.act(() => form.props.onKeyDown(esc));
    assert.equal(esc.prevented, true);
    assert.equal(esc.stopped, true);
    assert.equal(mounted.find(n => n.props?.className === 'dash-focus__log-edit'), null);

    flushRaf();
    const editBtn1After = mounted.find(n => n.type === 'button' && n.props?.['aria-label'] === '修改时长：Task One');
    assert.ok(editBtn1After?.ref?.current);
    assert.equal(globalThis.document.activeElement, editBtn1After.ref.current, 'Escape restores focus to row 1 edit button');

    const editBtn2 = mounted.find(n => n.type === 'button' && n.props?.['aria-label'] === '修改时长：Task Two');
    await mounted.act(() => click(editBtn2));
    const cancelBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('取消'));
    await mounted.act(() => click(cancelBtn));
    flushRaf();
    const editBtn2After = mounted.find(n => n.type === 'button' && n.props?.['aria-label'] === '修改时长：Task Two');
    assert.equal(globalThis.document.activeElement, editBtn2After.ref.current, 'Cancel restores focus to row 2 edit button');

    await mounted.act(() => click(editBtn1After));
    const inputForSave = mounted.find(n => n.type === 'input' && n.props?.type === 'number');
    await mounted.act(() => inputForSave.props.onChange({ target: { value: '45' } }));
    editGate = deferred();
    const editForm = mounted.find(n => n.type === 'form' && n.props?.className === 'dash-focus__log-edit');
    const submitPromise = mounted.act(() => editForm.props.onSubmit({ preventDefault: noop }));
    await mounted.flush();
    const busyEsc = keyEvent('Escape');
    await mounted.act(() => mounted.find(n => n.props?.className === 'dash-focus__log-edit').props.onKeyDown(busyEsc));
    assert.equal(busyEsc.stopped, false);
    assert.ok(mounted.find(n => n.props?.className === 'dash-focus__log-edit'), 'Escape ignored while savingEdit');

    editGate.resolve();
    await submitPromise;
    await mounted.flush();
    flushRaf();
    const editBtn1Saved = mounted.find(n => n.type === 'button' && n.props?.['aria-label'] === '修改时长：Task One');
    assert.equal(globalThis.document.activeElement, editBtn1Saved.ref.current, 'save restores focus to row 1 edit button');

    await mounted.act(() => click(editBtn1Saved));
    await mounted.act(() => mounted.find(n => n.type === 'form' && n.props?.className === 'dash-focus__log-edit').props.onKeyDown(keyEvent('Escape')));
    assert.ok(pendingCount() > 0);
    mounted.unmount();
    assert.equal(pendingCount(), 0, 'unmount cancels pending RAF');
  }));
});

test('3. BackupSection: InlineConfirm returns focus to newly re-mounted 恢复到这一天 button on Escape and Cancel', async () => {
  await withBrowserGlobals(() => withRaf(async ({ flushRaf }) => {
    const ui = await loadInteractiveUi(`
      export { BackupSection } from './ui/settings/BackupSection.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { BackupSection, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const el = ui.React.createElement;

    const initialRestorePoints = {
      retention: { daily: 7, weekly: 4 },
      totalExtraBytes: 2048,
      points: [
        { id: 'pt-1', date: '2026-10-01', tier: 'daily', extraBytes: 1024, summary: { revision: 2, courses: 1, sources: 1, decks: 1, cards: 2, attempts: 1 } },
        { id: 'pt-2', date: '2026-09-25', tier: 'weekly', extraBytes: 1024, summary: { revision: 1, courses: 1, sources: 1, decks: 1, cards: 2, attempts: 0 } },
      ],
    };
    const services = { busy: false, act: async () => undefined, call: async () => initialRestorePoints, host: {} };

    const mounted = ui.mount(() => el(StudyServicesContext.Provider, { value: services },
      el(BackupSection, { root: '/tmp/lib', exportData: noop, initialRestorePoints, now: Date.parse('2026-10-02T12:00:00Z') })));
    await mounted.flush();

    const rows = () => mounted.findAll(n => n.type === 'li' && n.props?.className === 'restore-point-row');
    const btnRow1 = mounted.find(n => n.type === 'button' && textOf(n).includes('恢复到这一天'), rows()[0]);
    assert.ok(btnRow1);
    await mounted.act(() => click(btnRow1));

    const confirmGroup = mounted.find(n => n.type === 'div' && n.props?.role === 'group' && String(n.props?.className || '').includes('sh-confirm'));
    assert.ok(confirmGroup, 'InlineConfirm mounted');
    await mounted.act(() => confirmGroup.props.onKeyDown(keyEvent('Escape')));
    flushRaf();

    const remountedBtn1 = mounted.find(n => n.type === 'button' && textOf(n).includes('恢复到这一天'), rows()[0]);
    assert.ok(remountedBtn1?.ref?.current, 're-mounted trigger button has live ref');
    assert.equal(globalThis.document.activeElement, remountedBtn1.ref.current, 'Escape focuses re-mounted trigger button of row 1');
    assert.notEqual(globalThis.document.activeElement, globalThis.document.body);

    const btnRow2 = mounted.find(n => n.type === 'button' && textOf(n).includes('恢复到这一天'), rows()[1]);
    await mounted.act(() => click(btnRow2));
    const cancelBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('取消'));
    await mounted.act(() => click(cancelBtn));
    flushRaf();

    const remountedBtn2 = mounted.find(n => n.type === 'button' && textOf(n).includes('恢复到这一天'), rows()[1]);
    assert.ok(remountedBtn2?.ref?.current);
    assert.equal(globalThis.document.activeElement, remountedBtn2.ref.current, 'Cancel focuses re-mounted trigger button of row 2');
  }));
});

test('4. OutlinePanel: role="search" has aria-label in zh/en and clicking read checkmark moves focus to same row link button with preventScroll', async () => {
  const items = Array.from({ length: 14 }, (_, idx) => ({
    id: `ch-${idx}`,
    title: `Chapter ${idx + 1}`,
    kind: 'chapter',
    depth: 0,
    parent: null,
    children: 0,
  }));

  const zhHtml = renderStatic(h(uiStatic.OutlinePanel, { items, activeId: 'ch-0', onJump: noop }), 'zh');
  assert.match(zhHtml, /<div class="reader-outline__filter" role="search" aria-label="在目录中查找">/);
  const enHtml = renderStatic(h(uiStatic.OutlinePanel, { items, activeId: 'ch-0', onJump: noop }), 'en');
  assert.match(enHtml, /<div class="reader-outline__filter" role="search" aria-label="Find in contents">/);

  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as OutlinePanel } from './ui/document-preview/reader/OutlinePanel.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { OutlinePanel, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const el = ui.React.createElement;

    function Host() {
      const [read, setRead] = ui.React.useState(() => new Set(['ch-0', 'ch-1']));
      return el(StudyServicesContext.Provider, { value: { busy: false } },
        el(OutlinePanel, {
          items: items.slice(0, 3),
          activeId: 'ch-0',
          onJump: noop,
          reads: {
            read,
            count: read.size,
            total: 3,
            onUnread: (id) => setRead((prev) => { const next = new Set(prev); next.delete(id); return next; }),
          },
        }));
    }

    const mounted = ui.mount(() => el(Host));
    await mounted.flush();

    const firstRow = mounted.findAll(n => n.type === 'li')[0];
    const linkBtn = mounted.find(n => n.type === 'button' && String(n.props?.className || '').includes('reader-outline__link'), firstRow);
    const readBtn = mounted.find(n => n.type === 'button' && String(n.props?.className || '').includes('reader-outline__read'), firstRow);
    assert.ok(linkBtn && readBtn);

    let focusOpts = null;
    if (linkBtn.ref?.current) {
      const origFocus = linkBtn.ref.current.focus.bind(linkBtn.ref.current);
      linkBtn.ref.current.focus = (opts) => { focusOpts = opts; origFocus(opts); };
    }

    await mounted.act(() => click(readBtn));
    await mounted.flush();

    const updatedFirstRow = mounted.findAll(n => n.type === 'li')[0];
    assert.equal(mounted.find(n => n.type === 'button' && String(n.props?.className || '').includes('reader-outline__read'), updatedFirstRow), null, 'checkmark unmounts');
    const updatedLinkBtn = mounted.find(n => n.type === 'button' && String(n.props?.className || '').includes('reader-outline__link'), updatedFirstRow);
    assert.ok(updatedLinkBtn?.ref?.current, 'row link button keeps live ref');
    assert.equal(globalThis.document.activeElement, updatedLinkBtn.ref.current, 'focus moves to same row link button');
    assert.deepEqual(focusOpts, { preventScroll: true });
  });
});

test('5. SourcePicker: aria-controls on document and page expand buttons is set only when target panel is mounted', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as SourcePicker } from './ui/SourcePicker.jsx';
      export { AppContext } from './ui/app/app-context.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { SourcePicker, AppContext, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const el = ui.React.createElement;

    const shaA = 'a'.repeat(64);
    const shaB = 'b'.repeat(64);
    const chapteredSources = [1, 2].map(p => ({
      id: `ch-p${p}`,
      title: `book.pdf · p.${p}`,
      text: `text ${p}`,
      courses: ['CS'],
      document: {
        id: shaA,
        filename: 'book.pdf',
        page: p,
        totalPages: 2,
        format: 'pdf',
        origin: 'converted',
        converter: 'pandoc',
        materialId: `doc-${shaA}-pdf`,
        chapter: { index: p - 1, title: `Ch ${p}`, level: 1 },
      },
    }));
    const pagedSources = [1, 2].map(p => ({
      id: `pg-p${p}`,
      title: `slides.pdf · p.${p}`,
      text: `slide ${p}`,
      courses: ['CS'],
      document: {
        id: shaB,
        filename: 'slides.pdf',
        page: p,
        totalPages: 2,
        format: 'pdf',
        materialId: `doc-${shaB}-pdf`,
      },
    }));

    const mounted = ui.mount(() => el(StudyServicesContext.Provider, { value: { busy: false } },
      el(AppContext.Provider, { value: { data: null } },
        el(SourcePicker, { sources: [...chapteredSources, ...pagedSources], selected: [], onChange: noop }))));
    await mounted.flush();

    const expandBtns = () => mounted.findAll(n => n.type === 'button' && String(n.props?.className || '').includes('source-picker__expand'));
    assert.equal(expandBtns().length, 2);
    assert.equal(expandBtns()[0].props['aria-expanded'], false);
    assert.equal(expandBtns()[0].props['aria-controls'], undefined, 'collapsed chaptered row must omit aria-controls');
    assert.equal(expandBtns()[1].props['aria-expanded'], false);
    assert.equal(expandBtns()[1].props['aria-controls'], undefined, 'collapsed paged row must omit aria-controls');

    await mounted.act(() => click(expandBtns()[0]));
    const chaptersPanel = mounted.find(n => n.type === 'div' && n.props?.className === 'source-picker__chapters');
    assert.ok(chaptersPanel?.props?.id);
    assert.equal(expandBtns()[0].props['aria-expanded'], true);
    assert.equal(expandBtns()[0].props['aria-controls'], chaptersPanel.props.id);

    const byPageBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('改为按页选择'));
    assert.ok(byPageBtn);
    assert.equal(byPageBtn.props['aria-expanded'], false);
    assert.equal(byPageBtn.props['aria-controls'], undefined, 'collapsed page sub-list must omit aria-controls');

    await mounted.act(() => click(byPageBtn));
    const subPages = mounted.find(n => n.type === 'ul' && n.props?.className === 'source-picker__pages');
    assert.ok(subPages?.props?.id);
    const byPageOpenBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('收起页面列表'));
    assert.equal(byPageOpenBtn.props['aria-expanded'], true);
    assert.equal(byPageOpenBtn.props['aria-controls'], subPages.props.id);

    await mounted.act(() => click(expandBtns()[1]));
    const allPages = mounted.findAll(n => n.type === 'ul' && n.props?.className === 'source-picker__pages');
    assert.equal(allPages.length, 2);
    assert.equal(expandBtns()[1].props['aria-expanded'], true);
    assert.equal(expandBtns()[1].props['aria-controls'], allPages[1].props.id);
  });
});

test('6. SectionPractice: 追问 button sets aria-controls if and only if #qaId panel is mounted', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as SectionPractice } from './ui/document-preview/practice/SectionPractice.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { SectionPractice, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const el = ui.React.createElement;

    const cards = [{ deckId: 'd1', cardId: 'c1', prompt: 'Q1', level: 'new', links: [{ sourceId: 's1', start: 0, end: 5 }] }];
    const loop = {
      status: 'ready',
      cards,
      options: [{ kind: 'here', ids: new Set(['e1']), cards, summary: { total: 1 } }],
      entryOf: () => 'e1',
      start: () => ({ reading: { documentId: 'doc', sectionId: 'e1' } }),
      noteAssigned: new Map(),
    };
    const services = {
      busy: false,
      call: async (action) => {
        if (action === 'course.outline.qa') return { items: [{ kind: 'card', deckId: 'd1', cardId: 'c1', question: 'Why?' }] };
        return { items: [] };
      },
    };

    const mounted = ui.mount(() => el(StudyServicesContext.Provider, { value: services },
      el(SectionPractice, {
        loop,
        outline: [{ id: 'e1', title: 'Intro' }],
        title: 'Intro',
        version: 1,
        visible: true,
        inline: { start: noop, Run: () => null },
      })));
    await new Promise(r => setTimeout(r, 280));
    await mounted.flush();

    const qaBtnClosed = mounted.find(n => n.type === 'button' && textOf(n).includes('追问'));
    assert.ok(qaBtnClosed, '追问 button exists when followups > 0');
    assert.equal(qaBtnClosed.props['aria-expanded'], false);
    assert.equal(qaBtnClosed.props['aria-controls'], undefined, 'aria-controls omitted while qa panel is closed');
    assert.equal(mounted.find(n => n.type === 'div' && n.props?.className === 'section-practice__qa-panel'), null);

    await mounted.act(() => click(qaBtnClosed));
    const qaPanel = mounted.find(n => n.type === 'div' && n.props?.className === 'section-practice__qa-panel');
    assert.ok(qaPanel?.props?.id, 'qa panel mounted with id');
    const qaBtnOpen = mounted.find(n => n.type === 'button' && textOf(n).includes('追问'));
    assert.equal(qaBtnOpen.props['aria-expanded'], true);
    assert.equal(qaBtnOpen.props['aria-controls'], qaPanel.props.id);

    await mounted.act(() => click(qaBtnOpen));
    assert.equal(mounted.find(n => n.type === 'div' && n.props?.className === 'section-practice__qa-panel'), null);
    assert.equal(mounted.find(n => n.type === 'button' && textOf(n).includes('追问')).props['aria-controls'], undefined);
  });
});

test('7. TokenUsage TokenEstimateView: omits aria-controls while closed in both inline and detailsInDialog modes', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { TokenEstimateView } from './ui/TokenUsage.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { TokenEstimateView, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const el = ui.React.createElement;

    const estimate = {
      feature: 'generate',
      inputTokens: { low: 1000, high: 2000 },
      outputTokens: { low: 500, high: 800 },
      totalTokens: { low: 1500, high: 2800 },
      uncachedInputTokens: { low: 1000, high: 2000 },
      cacheReadTokens: { low: 0, high: 0 },
      calls: { low: 2, high: 4 },
      stages: [{ id: 'plan', calls: 1, inputTokens: { low: 500, high: 1000 }, outputTokens: { low: 200, high: 400 } }],
      notes: [],
    };
    const services = { busy: false, host: {} };

    for (const detailsInDialog of [false, true]) {
      const mounted = ui.mount(() => el(StudyServicesContext.Provider, { value: services },
        el(TokenEstimateView, { state: { status: 'ready', estimate }, detailsInDialog })));
      await mounted.flush();

      const infoBtn = () => mounted.find(n => n.type === 'button' && String(n.props?.className || '').includes('token-estimate__info'));
      assert.equal(infoBtn().props['aria-expanded'], false);
      assert.equal(infoBtn().props['aria-controls'], undefined, `closed detailsInDialog=${detailsInDialog} must omit aria-controls`);

      await mounted.act(() => click(infoBtn()));
      const target = detailsInDialog
        ? mounted.find(n => n.type === 'dialog')
        : mounted.find(n => n.type === 'div' && n.props?.className === 'token-estimate__panel');
      assert.ok(target?.props?.id, `open panel/dialog has id (detailsInDialog=${detailsInDialog})`);
      assert.equal(infoBtn().props['aria-expanded'], true);
      assert.equal(infoBtn().props['aria-controls'], target.props.id);

      await mounted.act(() => click(infoBtn()));
      assert.equal(infoBtn().props['aria-controls'], undefined);
      mounted.unmount();
    }
  });
});

test('8. CustomReadiness: InlineConfirm and start() return focus to exact re-enabled trigger button', async () => {
  await withBrowserGlobals(() => withRaf(async ({ flushRaf, pendingCount }) => {
    const ui = await loadInteractiveUi(`
      export { default as CustomReadiness } from './ui/CustomReadiness.jsx';
      export { AppContext } from './ui/app/app-context.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { CustomReadiness, AppContext, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const el = ui.React.createElement;

    const readinessReply = {
      status: 'ok',
      basis: 'outline',
      unknownChapters: [],
      counted: { explained: true, questions: true },
      chapters: [
        { id: 'c1', title: 'Ch 1', built: true, points: 4, explained: 4, asked: 3, drafted: 0, practised: 2, solid: 1, weak: 1, readiness: 0.25, quality: { sentBack: 0 }, todo: { explain: 0, questions: 1, weak: 0 } },
        { id: 'c2', title: 'Ch 2', built: true, points: 4, explained: 4, asked: 3, drafted: 0, practised: 2, solid: 1, weak: 1, readiness: 0.25, quality: { sentBack: 0 }, todo: { explain: 1, questions: 0, weak: 0 } },
      ],
    };
    const fillEstimate = { status: 'ok', questions: { points: 1 }, calls: { low: 1, high: 2 } };
    const services = {
      busy: false,
      notify: noop,
      navigate: noop,
      call: async (action) => {
        if (action === 'course.custom.readiness') return readinessReply;
        if (action === 'course.custom.fill') return fillEstimate;
        return {};
      },
      act: async (action, args, after) => {
        if (action === 'course.custom.fill') after?.({ started: { questions: { jobId: 'job-1' } } });
      },
    };

    const mounted = ui.mount(() => el(StudyServicesContext.Provider, { value: services },
      el(AppContext.Provider, { value: { data: { focus: { course: 'OS' } } } },
        el(CustomReadiness, { course: { id: 'course-os', name: 'OS' } }))));
    await mounted.flush(6);

    const allBtn = () => mounted.find(n => n.type === 'button' && textOf(n) === '全部补齐');
    const chapterBtns = () => mounted.findAll(n => n.type === 'button' && String(n.props?.className || '').includes('custom-readiness__fill'));
    assert.ok(allBtn());
    assert.equal(chapterBtns().length, 2);

    await mounted.act(() => click(allBtn()));
    await mounted.flush();
    assert.equal(allBtn().props.disabled, true, 'trigger disabled while pending');
    const confirm1 = mounted.find(n => n.type === 'div' && n.props?.role === 'group' && String(n.props?.className || '').includes('sh-confirm'));
    assert.ok(confirm1);
    await mounted.act(() => confirm1.props.onKeyDown(keyEvent('Escape')));
    flushRaf();
    assert.equal(allBtn().props.disabled, false, 'trigger re-enabled after Escape');
    assert.ok(allBtn().ref?.current);
    assert.equal(globalThis.document.activeElement, allBtn().ref.current, 'Escape returns focus to 全部补齐');

    await mounted.act(() => click(chapterBtns()[1]));
    await mounted.flush();
    const cancelBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('取消'));
    await mounted.act(() => click(cancelBtn));
    flushRaf();
    assert.equal(chapterBtns()[1].props.disabled, false);
    assert.ok(chapterBtns()[1].ref?.current);
    assert.equal(globalThis.document.activeElement, chapterBtns()[1].ref.current, 'Cancel returns focus to chapter 2 button');

    await mounted.act(() => click(chapterBtns()[0]));
    await mounted.flush();
    const startBtn = mounted.find(n => n.type === 'button' && textOf(n).includes('开始补齐'));
    await mounted.act(() => click(startBtn));
    await mounted.flush();
    flushRaf();
    assert.equal(mounted.find(n => n.props?.className && String(n.props.className).includes('sh-confirm')), null);
    assert.equal(chapterBtns()[0].props.disabled, false);
    assert.equal(globalThis.document.activeElement, chapterBtns()[0].ref.current, 'confirm start() returns focus to chapter 1 button');

    mounted.unmount();
    assert.equal(pendingCount(), 0);
  }));
});

test('9. FlipCard: loading spinner span carries role="status" with accessible label in zh and en', () => {
  const run = { card: { prompt: 'What is Raft?' }, solution: null, revealed: false };
  const zhHtml = renderStatic(h(uiStatic.FlipCard, { run, showBack: true, flipCard: noop, enOn: false }), 'zh');
  assert.match(zhHtml, /<span class="flip-loading" role="status" aria-label="正在载入答案"><\/span>/);
  const enHtml = renderStatic(h(uiStatic.FlipCard, { run, showBack: true, flipCard: noop, enOn: false }), 'en');
  assert.match(enHtml, /<span class="flip-loading" role="status" aria-label="Loading answer"><\/span>/);
});

test('10. ScheduleSection & ExamAlignmentView: .sm2-field-tip spans carry role="img" alongside tabIndex={0} and aria-label in zh and en', () => {
  const schedProps = { root: '/tmp/lib', settings: { request_retention: 0.9, maximum_interval: 36500 }, saved: { request_retention: 0.9, maximum_interval: 36500 }, setSettings: noop };
  const schedZh = renderStatic(h(uiStatic.ScheduleSection, schedProps), 'zh');
  const schedZhTips = schedZh.match(/<span[^>]*class="sm2-field-tip"[^>]*>/g) || [];
  assert.equal(schedZhTips.length, 2);
  for (const tag of schedZhTips) {
    assert.match(tag, /tabindex="0"/);
    assert.match(tag, /role="img"/);
    assert.match(tag, /aria-label="[^"]+"/);
  }
  const schedEn = renderStatic(h(uiStatic.ScheduleSection, schedProps), 'en');
  const schedEnTips = schedEn.match(/<span[^>]*class="sm2-field-tip"[^>]*>/g) || [];
  assert.equal(schedEnTips.length, 2);
  for (const tag of schedEnTips) {
    assert.match(tag, /role="img"/);
    assert.match(tag, /aria-label="What is /);
  }

  const preview = {
    enabled: false,
    pending: 0,
    restorable: 0,
    courses: [{ name: 'OS', date: '2026-11-20', pending: 0 }],
    days: [{ date: '2026-11-10', before: 4, after: 4 }],
    on: [{ date: '2026-11-10', before: 4, after: 6 }],
    off: [{ date: '2026-11-10', before: 4, after: 4 }],
  };
  const examZh = renderStatic(h(uiStatic.ExamAlignmentView, { preview }), 'zh');
  const examZhTip = examZh.match(/<span[^>]*class="sm2-field-tip"[^>]*>/)?.[0] || '';
  assert.match(examZhTip, /tabindex="0"/);
  assert.match(examZhTip, /role="img"/);
  assert.match(examZhTip, /aria-label="「考前对齐」是什么"/);

  const examEn = renderStatic(h(uiStatic.ExamAlignmentView, { preview }), 'en');
  const examEnTip = examEn.match(/<span[^>]*class="sm2-field-tip"[^>]*>/)?.[0] || '';
  assert.match(examEnTip, /tabindex="0"/);
  assert.match(examEnTip, /role="img"/);
  assert.match(examEnTip, /aria-label="What is &quot;Exam alignment&quot;"/);
});
