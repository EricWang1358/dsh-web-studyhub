import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

const codeMirrorStubPlugin = {
  name: 'codemirror-test-stub',
  setup(builder) {
    builder.onResolve({ filter: /(?:^|[\\/])MarkdownCodeEditor\.jsx$/ }, (args) => ({
      path: args.path,
      namespace: 'test-codemirror-stub',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'test-codemirror-stub' }, () => ({
      contents: `
        import React from 'react';
        export default function MarkdownCodeEditor({ className, value, readOnly, editable = true, onChange }) {
          return React.createElement('textarea', {
            'data-codemirror': 'true',
            className,
            value,
            readOnly: Boolean(readOnly || editable === false),
            onChange: (event) => onChange?.(event.target.value),
          });
        }
      `,
      loader: 'js',
    }));
  },
};

const dndStubPlugin = {
  name: 'board-dnd-test-stub',
  setup(builder) {
    builder.onResolve({ filter: /^@atlaskit\/pragmatic-drag-and-drop\// }, (args) => ({
      path: args.path,
      namespace: 'test-dnd-stub',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'test-dnd-stub' }, () => ({
      contents: `
        export const draggable = () => () => {};
        export const dropTargetForElements = () => () => {};
        export const monitorForElements = () => () => {};
        export const combine = (...fns) => () => { for (const fn of fns) fn?.(); };
      `,
      loader: 'js',
    }));
  },
};

const domPurifyStubPlugin = {
  name: 'dompurify-test-stub',
  setup(builder) {
    builder.onResolve({ filter: /^dompurify$/ }, () => ({
      path: 'dompurify',
      namespace: 'test-dompurify-stub',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'test-dompurify-stub' }, () => ({
      contents: `
        const api = { sanitize: (html) => String(html ?? '') };
        export default api;
      `,
      loader: 'js',
    }));
  },
};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(String(key), String(value)); },
    removeItem: (key) => { map.delete(String(key)); },
  };
}

async function withLocalStorage(storage, fn) {
  const hadOwn = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage');
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: storage });
  try {
    return await fn();
  } finally {
    if (hadOwn && prev) Object.defineProperty(globalThis, 'localStorage', prev);
    else delete globalThis.localStorage;
  }
}

function makeServices(overrides = {}) {
  return {
    call: async () => ({}),
    act: async () => true,
    busy: false,
    notify: () => {},
    askInChat: () => {},
    host: {},
    openSettings: () => {},
    navigate: () => {},
    openModal: () => {},
    ...overrides,
  };
}

function findButtonByText(mounted, label) {
  return mounted.find((node) => node.type === 'button' && mounted.text(node).includes(label));
}

function findByAttr(mounted, attr, value) {
  return mounted.find((node) => (value === undefined ? node.props?.[attr] !== undefined : node.props?.[attr] === value));
}

async function withRaf(fn) {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => { cb(); return 0; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    return await fn();
  } finally {
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    if (prevCaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prevCaf;
  }
}

test('W2-14: Board inline inputs guard IME on Esc, support Ctrl+Enter in memo edit, lock NewColumn, and use try/finally in Composer', async () => {
  const ui = await loadInteractiveUi(`
    export { default as Composer } from './ui/board/Composer.jsx';
    export { default as TodayMemos } from './ui/board/TodayMemos.jsx';
    export { default as Board } from './ui/Board.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `, { plugins: [dndStubPlugin] });
  const { Composer, TodayMemos, Board, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  await withRaf(() => withBrowserGlobals(async () => {
    setUiLanguage('zh');

    // 1. Composer: IME guard on Escape + try/finally resets sending on rejection.
    let closed = 0;
    let pendingSubmit = null;
    const composerMount = ui.mount(() => h(Composer, {
      columnTitle: '待办',
      onSubmit: () => pendingSubmit.promise,
      onClose: () => { closed += 1; },
      autoFocus: false,
    }));
    try {
      const form = composerMount.find((node) => node.type === 'form');
      composerMount.act(() => {
        form.props.onKeyDown(syntheticEvent({ key: 'Escape', isComposing: true }));
        form.props.onKeyDown(syntheticEvent({ key: 'Escape', nativeEvent: { isComposing: true } }));
        form.props.onKeyDown(syntheticEvent({ key: 'Escape', keyCode: 229 }));
      });
      assert.equal(closed, 0, 'Composer Escape during IME composition must not close');

      await composerMount.act(() => {
        form.props.onKeyDown(syntheticEvent({ key: 'Escape', isComposing: false }));
      });
      assert.equal(closed, 1, 'Composer Escape outside IME closes');

      const textarea = composerMount.find((node) => node.type === 'textarea');
      await composerMount.act(() => {
        textarea.props.onChange({ target: { value: '复习第 3 章' } });
      });

      pendingSubmit = deferred();
      await composerMount.act(() => {
        composerMount.find((node) => node.type === 'form').props.onSubmit(syntheticEvent());
      });
      const busySubmitBtn = composerMount.find((node) => node.type === 'button' && node.props?.type === 'submit');
      assert.equal(busySubmitBtn.props['aria-busy'], true, 'Composer submit button is busy while pending');
      assert.equal(busySubmitBtn.props.disabled, true, 'Composer submit button is disabled while pending');

      // Resolving false preserves draft and resets sending so learner can retry.
      pendingSubmit.resolve(false);
      await pendingSubmit.promise;
      await composerMount.flush();

      const recoveredBtn = composerMount.find((node) => node.type === 'button' && node.props?.type === 'submit');
      assert.equal(recoveredBtn.props['aria-busy'], undefined, 'Composer resets sending when submit resolves false');
      assert.equal(recoveredBtn.props.disabled, false, 'Composer submit button is re-enabled after false reply');
      assert.equal(composerMount.find((node) => node.type === 'textarea').props.value, '复习第 3 章');

      // Rejecting onSubmit must still reset sending via try/finally and keep draft text intact.
      pendingSubmit = deferred();
      await composerMount.act(() => {
        composerMount.find((node) => node.type === 'form').props.onSubmit(syntheticEvent());
      });
      const busyOnRejectBtn = composerMount.find((node) => node.type === 'button' && node.props?.type === 'submit');
      assert.equal(busyOnRejectBtn.props['aria-busy'], true, 'Composer submit button is busy before rejection');
      assert.equal(busyOnRejectBtn.props.disabled, true, 'Composer submit button is disabled before rejection');

      const savedRejectListeners = process.rawListeners('unhandledRejection');
      process.removeAllListeners('unhandledRejection');
      const caughtRejections = [];
      process.on('unhandledRejection', (err) => { caughtRejections.push(err); });
      try {
        pendingSubmit.reject(new Error('submit failed'));
        await new Promise((resolve) => { setImmediate(resolve); });
        await composerMount.flush();
      } finally {
        process.removeAllListeners('unhandledRejection');
        for (const listener of savedRejectListeners) process.on('unhandledRejection', listener);
      }
      assert.equal(caughtRejections.length, 1);
      assert.equal(caughtRejections[0].message, 'submit failed');

      const recoveredAfterRejectBtn = composerMount.find((node) => node.type === 'button' && node.props?.type === 'submit');
      assert.equal(recoveredAfterRejectBtn.props['aria-busy'], undefined, 'Composer try/finally resets sending after rejection');
      assert.equal(recoveredAfterRejectBtn.props.disabled, false, 'Composer submit button re-enables after rejection');
      assert.equal(composerMount.find((node) => node.type === 'textarea').props.value, '复习第 3 章');

      // Resolving true clears draft and resets sending.
      pendingSubmit = deferred();
      await composerMount.act(() => {
        composerMount.find((node) => node.type === 'form').props.onSubmit(syntheticEvent());
      });
      pendingSubmit.resolve(true);
      await pendingSubmit.promise;
      await composerMount.flush();
      assert.equal(composerMount.find((node) => node.type === 'textarea').props.value, '');
    } finally {
      composerMount.unmount();
    }

    // 2. TodayMemos: IME Escape guard in both new and edit textareas + Ctrl+Enter submit in edit textarea.
    const edited = [];
    const memo = { id: 'm1', kind: 'memo', title: '复习信号量', note: '', createdAt: '2026-10-01T00:00:00Z', plannedDate: '' };
    const memosMount = ui.mount(() => h(TodayMemos, {
      board: { columns: [{ id: 'todo', title: '待办', cardIds: ['m1'] }], cards: { m1: memo }, archived: [] },
      today: '2026-10-02',
      onAddMemo: async () => true,
      onEditMemo: async (target, patch) => { edited.push({ target, patch }); return true; },
    }));
    try {
      await memosMount.act(() => {
        findButtonByText(memosMount, '新备忘').props.onClick(syntheticEvent());
      });
      const newArea = memosMount.find((node) => node.type === 'textarea' && node.props?.['aria-label'] === '备忘内容');
      assert.ok(newArea, 'new memo textarea opens');

      await memosMount.act(() => {
        newArea.props.onKeyDown(syntheticEvent({ key: 'Escape', isComposing: true }));
        newArea.props.onKeyDown(syntheticEvent({ key: 'Escape', keyCode: 229 }));
      });
      assert.ok(memosMount.find((node) => node.type === 'textarea' && node.props?.['aria-label'] === '备忘内容'), 'new memo stays open on IME Escape');

      await memosMount.act(() => {
        newArea.props.onKeyDown(syntheticEvent({ key: 'Escape' }));
      });
      assert.equal(memosMount.find((node) => node.type === 'textarea' && node.props?.['aria-label'] === '备忘内容'), null, 'new memo closes on non-IME Escape');

      const editTrigger = memosMount.find((node) => node.type === 'button' && node.props?.['aria-label'] === '编辑备忘：复习信号量');
      await memosMount.act(() => editTrigger.props.onClick(syntheticEvent()));

      const editArea = memosMount.find((node) => node.type === 'textarea' && node.props?.['aria-label'] === '编辑备忘：复习信号量');
      assert.ok(editArea, 'edit memo textarea opens');

      await memosMount.act(() => {
        editArea.props.onKeyDown(syntheticEvent({ key: 'Escape', keyCode: 229 }));
      });
      assert.ok(memosMount.find((node) => node.type === 'textarea' && node.props?.['aria-label'] === '编辑备忘：复习信号量'), 'edit memo stays open on IME Escape');

      await memosMount.act(() => {
        memosMount.find((node) => node.type === 'textarea' && node.props?.['aria-label'] === '编辑备忘：复习信号量')
          .props.onChange({ target: { value: '复习信号量与管程\n补充对比' } });
      });
      await memosMount.act(() => {
        memosMount.find((node) => node.type === 'textarea' && node.props?.['aria-label'] === '编辑备忘：复习信号量')
          .props.onKeyDown(syntheticEvent({ key: 'Enter', ctrlKey: true }));
      });
      await memosMount.flush();
      assert.equal(edited.length, 1);
      assert.deepEqual(edited[0].patch, { title: '复习信号量与管程', note: '补充对比', plannedDate: '' });
    } finally {
      memosMount.unmount();
    }

    // 3. Board: column rename Esc guards IME + NewColumn locks submit and cancel while pending.
    let pendingAdd = null;
    const mutateCalls = [];
    const boardState = {
      board: {
        columns: [{ id: 'todo', title: '待办', cardIds: ['c1'] }],
        cards: { c1: { id: 'c1', title: '做一道题', labels: [], createdAt: '2026-10-01T00:00:00Z' } },
        archived: [],
        memos: [],
      },
      error: '',
      conflict: false,
      busy: false,
      mutate: (action, args) => {
        mutateCalls.push({ action, args });
        if (action === 'board.column.add') return pendingAdd.promise;
        return Promise.resolve(true);
      },
      refresh: () => {},
      clearError: () => {},
    };
    const boardMount = ui.mount(() => h(Board, {
      state: boardState,
      library: { root: '/lib' },
      today: '2026-10-02',
    }));
    try {
      // Switch to 全部待办 tab so columns & NewColumn render.
      await boardMount.act(() => {
        findButtonByText(boardMount, '全部待办').props.onClick(syntheticEvent());
      });

      const colMenu = boardMount.find((node) => typeof node.type === 'function' && node.props?.className === 'board-column__menu');
      assert.ok(colMenu, 'column menu exists');
      await boardMount.act(() => colMenu.props.onSelect('rename'));

      const renameInput = boardMount.find((node) => node.type === 'input' && node.props?.['aria-label'] === '列名称');
      assert.ok(renameInput, 'column rename input opens');
      await boardMount.act(() => {
        renameInput.props.onKeyDown(syntheticEvent({ key: 'Escape', isComposing: true }));
        renameInput.props.onKeyDown(syntheticEvent({ key: 'Escape', keyCode: 229 }));
      });
      assert.ok(boardMount.find((node) => node.type === 'input' && node.props?.['aria-label'] === '列名称'), 'column rename ignores IME Escape');

      await boardMount.act(() => {
        boardMount.find((node) => node.type === 'input' && node.props?.['aria-label'] === '列名称')
          .props.onKeyDown(syntheticEvent({ key: 'Escape' }));
      });
      assert.equal(boardMount.find((node) => node.type === 'input' && node.props?.['aria-label'] === '列名称'), null, 'column rename closes on non-IME Escape');

      await boardMount.act(() => {
        findButtonByText(boardMount, '新建列').props.onClick(syntheticEvent());
      });
      const newColInput = boardMount.find((node) => node.type === 'input' && node.props?.['aria-label'] === '新列名称');
      const newColForm = boardMount.find((node) => node.type === 'form' && node.props?.className?.includes('board-column--new'));
      const emptySubmit = boardMount.find((node) => node.type === 'button' && node.props?.type === 'submit', newColForm);
      assert.equal(emptySubmit.props.disabled, true, 'NewColumn submit disabled when name is empty');

      await boardMount.act(() => newColInput.props.onChange({ target: { value: '错题复盘' } }));
      pendingAdd = deferred();
      let addPromise;
      await boardMount.act(() => {
        addPromise = boardMount.find((node) => node.type === 'form' && node.props?.className?.includes('board-column--new'))
          .props.onSubmit(syntheticEvent());
      });
      const activeNewForm = boardMount.find((node) => node.type === 'form' && node.props?.className?.includes('board-column--new'));
      const submitBtn = boardMount.find((node) => node.type === 'button' && node.props?.type === 'submit', activeNewForm);
      const cancelBtn = boardMount.find((node) => node.type === 'button' && boardMount.text(node).includes('取消'), activeNewForm);
      assert.equal(submitBtn.props['aria-busy'], true, 'NewColumn submit button is busy while adding');
      assert.equal(submitBtn.props.disabled, true, 'NewColumn submit button is disabled while adding');
      assert.equal(cancelBtn.props.disabled, true, 'NewColumn cancel button locks while adding');

      pendingAdd.reject(new Error('column add failed'));
      await assert.rejects(addPromise, /column add failed/);
      await boardMount.flush();
      const unlockedForm = boardMount.find((node) => node.type === 'form' && node.props?.className?.includes('board-column--new'));
      assert.equal(boardMount.find((node) => node.type === 'button' && node.props?.type === 'submit', unlockedForm).props.disabled, false, 'NewColumn unlocks submit after failure');
      assert.equal(boardMount.find((node) => node.type === 'button' && boardMount.text(node).includes('取消'), unlockedForm).props.disabled, false, 'NewColumn unlocks cancel after failure');

      pendingAdd = deferred();
      await boardMount.act(() => {
        addPromise = boardMount.find((node) => node.type === 'form' && node.props?.className?.includes('board-column--new'))
          .props.onSubmit(syntheticEvent());
      });
      pendingAdd.resolve(true);
      await addPromise;
      await boardMount.flush();
      assert.deepEqual(mutateCalls.at(-1), { action: 'board.column.add', args: { title: '错题复盘' } });
      assert.equal(boardMount.find((node) => node.type === 'input' && node.props?.['aria-label'] === '新列名称'), null, 'NewColumn closes after add');
    } finally {
      boardMount.unmount();
    }
  }));
});

test('W2-15: BookEditor preserves concurrent typing during save, locks editor during revert, and restores version on discard', async () => {
  const ui = await loadInteractiveUi(`
    export { default as BookEditor } from './ui/book/BookEditor.jsx';
    export { keepUnsaved } from './ui/book/unsaved-draft.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `, { plugins: [codeMirrorStubPlugin] });
  const { BookEditor, keepUnsaved, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  const storage = makeMemoryStorage();
  await withLocalStorage(storage, () => withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const calls = [];
    let pendingSave = null;
    let pendingRevert = null;

    const initialBook = {
      status: 'ok',
      course: 'OS',
      title: '复习全书 · OS',
      unplaced: { title: '未归位', text: '', file: 'unplaced.md' },
      history: { 'p1.mine.md': 2 },
      files: {
        'p1.mine.md': { version: 2, forked: false, suggestions: [] },
        'unplaced.md': { version: 1, forked: false, suggestions: [] },
      },
      nodes: [{
        hid: 'h1',
        key: 'bk:p1',
        title: 'Mutex',
        number: '1',
        depth: 1,
        leaf: true,
        gen: '',
        mine: 'server text v2',
        files: { mine: 'p1.mine.md' },
        questions: [],
        children: [],
      }],
    };
    // Seed an older browser recovery draft (version 1) to prove 放弃改动 restores server version (2).
    keepUnsaved('lib-1', 'OS', 'p1.mine.md', 'stale rescue v1', 1);

    const services = makeServices({
      call: (action, args) => {
        calls.push({ action, args });
        if (action === 'course.book.save') return pendingSave.promise;
        if (action === 'course.book.revert') return pendingRevert.promise;
        return Promise.resolve({});
      },
    });

    function Wrapper() {
      const [book, setBook] = ui.React.useState(initialBook);
      return h(StudyServicesContext.Provider, { value: services },
        h(BookEditor, {
          book,
          file: 'p1.mine.md',
          root: 'lib-1',
          onPick: () => {},
          onChanged: (next) => setBook(next),
        }));
    }

    const mounted = ui.mount(() => h(Wrapper));
    try {
      // 1. Restore rescue (version: 1), then click 放弃改动 and prove server version (2) & text are restored.
      await mounted.act(() => findButtonByText(mounted, '恢复这些改动').props.onClick(syntheticEvent()));
      assert.equal(findByAttr(mounted, 'data-codemirror').props.value, 'stale rescue v1');

      await mounted.act(() => findButtonByText(mounted, '放弃改动').props.onClick(syntheticEvent()));
      assert.equal(findByAttr(mounted, 'data-codemirror').props.value, 'server text v2', 'discard restores server text');

      // 2. Type draft v1, start async save, type concurrent draft v2 before save settles.
      await mounted.act(() => findByAttr(mounted, 'data-codemirror').props.onChange({ target: { value: 'draft v1' } }));
      pendingSave = deferred();
      let savePromise;
      await mounted.act(() => {
        savePromise = findButtonByText(mounted, '保存').props.onClick(syntheticEvent());
      });
      assert.equal(calls.at(-1).action, 'course.book.save');
      assert.equal(calls.at(-1).args.version, 2, 'discard restored base.current.version to server version 2');
      assert.equal(calls.at(-1).args.text, 'draft v1');

      await mounted.act(() => findByAttr(mounted, 'data-codemirror').props.onChange({ target: { value: 'draft v2 concurrent' } }));
      pendingSave.resolve({
        ...initialBook,
        files: { 'p1.mine.md': { version: 3, forked: false, suggestions: [] } },
        nodes: [{ ...initialBook.nodes[0], mine: 'draft v1' }],
      });
      await savePromise;
      await mounted.flush();

      assert.equal(
        findByAttr(mounted, 'data-codemirror').props.value,
        'draft v2 concurrent',
        'settle must preserve newer typing made while async save was in flight',
      );
      assert.equal(findButtonByText(mounted, '保存').props.disabled, false, 'concurrent typing remains dirty');

      // 3. Discard concurrent edit, then start revert and assert readOnly while reverting.
      await mounted.act(() => findButtonByText(mounted, '放弃改动').props.onClick(syntheticEvent()));
      assert.equal(findByAttr(mounted, 'data-codemirror').props.value, 'draft v1');

      pendingRevert = deferred();
      let revertPromise;
      await mounted.act(() => {
        revertPromise = findButtonByText(mounted, '回退到上一版').props.onClick(syntheticEvent());
      });
      assert.equal(findByAttr(mounted, 'data-codemirror').props.readOnly, true, 'CodeMirror is readOnly while reverting');

      pendingRevert.resolve({
        ...initialBook,
        files: { 'p1.mine.md': { version: 4, forked: false, suggestions: [] } },
        nodes: [{ ...initialBook.nodes[0], mine: 'reverted text v1' }],
      });
      await revertPromise;
      await mounted.flush();
      assert.equal(findByAttr(mounted, 'data-codemirror').props.readOnly, false, 'CodeMirror unlocks after revert settles');
      assert.equal(findByAttr(mounted, 'data-codemirror').props.value, 'reverted text v1');
    } finally {
      mounted.unmount();
    }
  }, { window: { localStorage: storage } }));
});

test('W2-03: ExamCoachPage uses string drafts for numbers and persists Step 3 edits on add/delete family and stage switch', async () => {
  const ui = await loadInteractiveUi(`
    export { default as ExamCoachPage } from './ui/ExamCoachPage.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { ExamCoachPage, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const savedCalls = [];
    let currentSpec = {
      stage: 'evidence',
      specVersion: 1,
      templateName: 'OS 模考方案',
      crunchMode: { enabled: true, remainingMinutes: 120 },
      taskFamilies: [
        {
          id: 'fam-1',
          title: '进程同步推导',
          origin: 'source-fact',
          primaryFormat: 'open',
          allowedFormats: ['open'],
          allowFormSubstitute: false,
          quota: 3,
          quotaUnit: 'question',
          priority: 'high',
          timeBudgetSec: 90,
          reasoningSteps: ['列约束'],
          rubricPoints: [{ criterion: '完整', marks: 5, condition: '给出推导' }],
          confirmations: { appearanceApproved: true, intentApproved: true, answerVerified: true },
        },
        {
          id: 'fam-2',
          title: '页面置换计算',
          origin: 'source-fact',
          primaryFormat: 'open',
          allowedFormats: ['open'],
          allowFormSubstitute: false,
          quota: 2,
          quotaUnit: 'question',
          priority: 'medium',
          timeBudgetSec: 120,
          reasoningSteps: ['画表'],
          rubricPoints: [{ criterion: '准确', marks: 4, condition: '算对缺页次数' }],
          confirmations: { appearanceApproved: true, intentApproved: true, answerVerified: true },
        },
      ],
    };

    const services = makeServices({
      call: async (action, args) => {
        if (action === 'coach.calibration.get') return { spec: currentSpec, evidence: null };
        if (action === 'coach.calibration.save') {
          savedCalls.push(args);
          currentSpec = {
            ...currentSpec,
            ...(args.templateName !== undefined ? { templateName: args.templateName } : {}),
            ...(args.crunchMode !== undefined ? { crunchMode: args.crunchMode } : {}),
            ...(args.taskFamilies !== undefined ? { taskFamilies: args.taskFamilies } : {}),
            ...(args.stage !== undefined ? { stage: args.stage } : {}),
          };
          return { spec: currentSpec, evidence: null };
        }
        return {};
      },
    });

    const data = {
      root: '/lib',
      courses: [{ id: 'OS', name: 'OS' }],
      sources: [{ id: 's1', course: 'OS', title: 'Lecture 1', archived: false }],
      decks: [],
      attempts: [],
      focus: { course: 'OS' },
      model: { ready: true, session: 'gpt-5', route: 'direct' },
    };

    const mounted = ui.mount(() => h(StudyServicesContext.Provider, { value: services },
      h(ExamCoachPage, { data })));
    try {
      await mounted.flush(5);

      const numberInputs = () => mounted.findAll((node) => node.type === 'input' && node.props?.type === 'number');
      // 1. Clearing remainingMinutes keeps empty string draft before blur.
      await mounted.act(() => numberInputs()[0].props.onChange({ target: { value: '' } }));
      assert.equal(numberInputs()[0].props.value, '', 'empty remainingMinutes draft is not immediately snapped');

      // 2. Edit remainingMinutes, fam-1 quota, fam-1 timeBudgetSec WITHOUT blurring, then click 新增一项考法.
      await mounted.act(() => {
        numberInputs()[0].props.onChange({ target: { value: '75' } });
        numberInputs()[1].props.onChange({ target: { value: '8' } });
        numberInputs()[2].props.onChange({ target: { value: '150' } });
      });
      assert.equal(numberInputs()[0].props.value, '75');
      assert.equal(numberInputs()[1].props.value, '8');
      assert.equal(numberInputs()[2].props.value, '150');

      await mounted.act(() => findButtonByText(mounted, '新增一项考法').props.onClick(syntheticEvent()));
      await mounted.flush(3);

      const addPayload = savedCalls.at(-1);
      assert.ok(addPayload, 'addCustomFamily calls coach.calibration.save');
      assert.equal(addPayload.operations, undefined, 'must save merged taskFamilies instead of operations');
      assert.equal(addPayload.crunchMode.remainingMinutes, 75, 'add family flushes remainingDraft');
      assert.equal(addPayload.taskFamilies[0].quota, 8, 'add family flushes quotaDrafts');
      assert.equal(addPayload.taskFamilies[0].timeBudgetSec, 150, 'add family flushes timeDrafts');
      assert.equal(addPayload.taskFamilies.length, 3);

      // 3. Edit fam-1 quota without blurring, then delete fam-2 -> fam-1 edit survives.
      await mounted.act(() => {
        numberInputs()[1].props.onChange({ target: { value: '9' } });
      });
      const deleteButtons = mounted.findAll((node) => node.type === 'button' && mounted.text(node).includes('删除这项考法'));
      await mounted.act(() => deleteButtons[1].props.onClick(syntheticEvent()));
      await mounted.flush(3);

      const deletePayload = savedCalls.at(-1);
      assert.equal(deletePayload.operations, undefined);
      assert.equal(deletePayload.taskFamilies.length, 2);
      assert.equal(deletePayload.taskFamilies[0].quota, 9, 'delete family flushes unblurred quota draft');

      // 4. Edit fam-1 quota without blurring, then switch stage tab -> flushes pending Step 3 edits.
      await mounted.act(() => {
        numberInputs()[1].props.onChange({ target: { value: '11' } });
      });
      const stageBtn = findButtonByText(mounted, '1. 分析考法与样卷');
      await mounted.act(() => stageBtn.props.onClick(syntheticEvent()));
      await mounted.flush(3);

      const stagePayload = savedCalls.at(-1);
      assert.equal(stagePayload.stage, 'analyze');
      assert.equal(stagePayload.taskFamilies[0].quota, 11, 'stage switch flushes unblurred Step 3 edits');
    } finally {
      mounted.unmount();
    }
  });
});

test('W2-16: CaseWorkspace uses local drafts for CriteriaEditor keyPoints/marks and CasePaper numeric settings', async () => {
  const ui = await loadInteractiveUi(`
    export { CasePaper, CriteriaEditor } from './ui/CaseWorkspace.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { CasePaper, CriteriaEditor, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');

    // 1. CasePaper numeric drafts: allow empty/partial typing and flush unblurred drafts on start().
    const startCalls = [];
    const services = makeServices({
      call: async (action, args) => {
        if (action === 'review.start') {
          startCalls.push(args);
          return { id: 'run-1', paper: args.paper, paperCards: [], startedAt: new Date().toISOString() };
        }
        return {};
      },
    });
    const caseData = {
      root: '/lib',
      courses: [{ id: 'LAW', name: 'LAW' }],
      sources: [],
      decks: [{ id: 'd-case', title: 'Contract Case', format: 'case-study', course: 'LAW', count: 2, caseMarks: 20 }],
      runs: [],
      focus: { course: 'LAW' },
      model: { ready: true, session: 'gpt-5', route: 'direct' },
    };

    const paperMount = ui.mount(() => h(StudyServicesContext.Provider, { value: services },
      h(CasePaper, { data: caseData, course: 'LAW', onExit: () => {} })));
    try {
      const inputs = () => paperMount.findAll((node) => node.type === 'input' && node.props?.className === 'es-times__input');
      assert.equal(inputs().length, 2);

      // Clearing reading time stays '' instead of snapping immediately.
      await paperMount.act(() => inputs()[0].props.onChange({ target: { value: '' } }));
      assert.equal(inputs()[0].props.value, '');

      // Type unblurred values and click 开始考试 directly without blurring.
      await paperMount.act(() => {
        inputs()[0].props.onChange({ target: { value: '18' } });
        inputs()[1].props.onChange({ target: { value: '2.5' } });
      });
      await paperMount.act(() => findButtonByText(paperMount, '开始考试').props.onClick(syntheticEvent()));
      await paperMount.flush(3);

      assert.equal(startCalls.length, 1);
      assert.deepEqual(startCalls[0].paper, {
        minutesPerMark: 2.5,
        readingMinutes: 18,
        handwriting: false,
      });
    } finally {
      paperMount.unmount();
    }

    // 2. CriteriaEditor: keeps raw keyPoints (with trailing newline/spaces) and empty marks draft until blur.
    function CriteriaWrapper() {
      const [criteria, setCriteria] = ui.React.useState([
        { id: 'c1', label: 'Point A', marks: 3, descriptor: 'Desc', keyPoints: ['first'] },
      ]);
      return h(CriteriaEditor, { criteria, onChange: setCriteria });
    }
    const criteriaMount = ui.mount(() => h(CriteriaWrapper));
    try {
      const markInput = () => criteriaMount.find((node) => node.type === 'input' && node.props?.type === 'number');
      const keyPointArea = () => criteriaMount.findAll((node) => node.type === 'textarea')[1];

      await criteriaMount.act(() => markInput().props.onChange({ target: { value: '' } }));
      assert.equal(markInput().props.value, '', 'empty marks draft preserved before blur');

      await criteriaMount.act(() => markInput().props.onBlur(syntheticEvent()));
      assert.equal(markInput().props.value, '0.5', 'empty marks draft clamps to 0.5 on blur');

      await criteriaMount.act(() => keyPointArea().props.onChange({ target: { value: 'first\n  \nsecond  ' } }));
      assert.equal(keyPointArea().props.value, 'first\n  \nsecond  ', 'keyPoints preserves raw newlines and spaces while editing');

      await criteriaMount.act(() => keyPointArea().props.onBlur(syntheticEvent()));
      assert.equal(keyPointArea().props.value, 'first\nsecond', 'keyPoints normalizes on blur');
    } finally {
      criteriaMount.unmount();
    }
  });
});

test('W2-17: GenerationTransparency preserves raw typing spaces/newlines and allows clearing quota inputs before blur', async () => {
  const ui = await loadInteractiveUi(`
    export { default as GenerationTransparency, KindQuotas } from './ui/GenerationTransparency.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { GenerationTransparency, KindQuotas, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const services = makeServices();

    // 1. KindQuotas: clearing quota input stays '' before blur and does not snap gen.kindCounts to 0 until blur.
    function QuotaWrapper() {
      const [gen, setGen] = ui.React.useState({
        kinds: ['quiz', 'open'],
        kindCounts: { quiz: 4, open: 2 },
        customCount: '6',
      });
      return h(StudyServicesContext.Provider, { value: services },
        h('div', { 'data-quiz-count': gen.kindCounts.quiz },
          h(KindQuotas, { gen, setGen })));
    }
    const quotaMount = ui.mount(() => h(QuotaWrapper));
    try {
      const quizInput = () => findByAttr(quotaMount, 'data-quota-kind', 'quiz');
      const stateNode = () => findByAttr(quotaMount, 'data-quiz-count');

      await quotaMount.act(() => quizInput().props.onChange({ target: { value: '' } }));
      assert.equal(quizInput().props.value, '', 'cleared quota input stays empty before blur');
      assert.equal(stateNode().props['data-quiz-count'], 4, 'clearing quota input does not immediately snap model count to 0');

      await quotaMount.act(() => quizInput().props.onBlur(syntheticEvent()));
      assert.equal(quizInput().props.value, '0');
      assert.equal(stateNode().props['data-quiz-count'], 0, 'blur commits 0 for cleared quota input');
    } finally {
      quotaMount.unmount();
    }

    // 2. GenerationTransparency: raw module instruction spaces/newlines & templateName draft preserved before blur.
    function TransparencyWrapper() {
      const [gen, setGen] = ui.React.useState({ kinds: ['quiz'] });
      return h(StudyServicesContext.Provider, { value: services },
        h(GenerationTransparency, {
          gen,
          setGen,
          sourceIds: ['s1'],
          sources: [{ id: 's1', title: 'Notes' }],
        }));
    }
    const transMount = ui.mount(() => h(TransparencyWrapper));
    try {
      const moduleInput = () => transMount.find((node) => node.type === 'textarea' && node.props?.['data-module-input']);
      const moduleKey = moduleInput().props['data-module-input'];
      await transMount.act(() => moduleInput().props.onChange({ target: { value: '第一行  \n第二行 ' } }));
      assert.equal(
        findByAttr(transMount, 'data-module-input', moduleKey).props.value,
        '第一行  \n第二行 ',
        'module instruction preserves raw spaces and newlines while typing',
      );

      const templateInput = () => transMount.find((node) => node.type === 'input' && node.props?.id === 'generate-module-template');
      await transMount.act(() => templateInput().props.onChange({ target: { value: '  期末冲刺  ' } }));
      assert.equal(templateInput().props.value, '  期末冲刺  ', 'templateName preserves raw leading/trailing spaces while typing');

      await transMount.act(() => templateInput().props.onBlur(syntheticEvent()));
      assert.equal(templateInput().props.value, '期末冲刺', 'templateName trims on blur');
    } finally {
      transMount.unmount();
    }
  });
});

test('W2-18: BlogNotes decouples CSDN copy from focus theft, demotes NoteDraft primary while editing, guards card leave, and locks actions', async () => {
  const ui = await loadInteractiveUi(`
    export { default as BlogNotes } from './ui/BlogNotes.jsx';
    export { default as NoteDraft } from './ui/NoteDraft.jsx';
    export { ToastContext } from './ui/components/index.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `, { plugins: [codeMirrorStubPlugin, domPurifyStubPlugin] });
  const { BlogNotes, NoteDraft, ToastContext, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;

  // 1. NoteDraft demotePrimary variant switching.
  const readyModel = { ready: true, reason: 'ok', label: '' };
  const noteStub = { id: 'n1', title: 'Notes', status: 'draft', cards: [{ cardId: 'c1' }] };
  const primaryMount = ui.mount(() => h(StudyServicesContext.Provider, { value: makeServices() },
    h(NoteDraft, { note: noteStub, model: readyModel, demotePrimary: false, onStart: () => {} })));
  try {
    assert.match(findButtonByText(primaryMount, 'AI 起草解析').props.className, /sh-btn--primary/);
  } finally {
    primaryMount.unmount();
  }
  const demotedMount = ui.mount(() => h(StudyServicesContext.Provider, { value: makeServices() },
    h(NoteDraft, { note: noteStub, model: readyModel, demotePrimary: true, onStart: () => {} })));
  try {
    assert.match(findButtonByText(demotedMount, 'AI 起草解析').props.className, /sh-btn--secondary/);
  } finally {
    demotedMount.unmount();
  }

  // 2. BlogNotes behavioral checks: perform errorMessage, demotePrimary while editing, guardLeave, CSDN fallback, busy locks.
  const openedTabs = [];
  const prevNavigator = globalThis.navigator;
  const failingStorage = {
    getItem: () => null,
    setItem: () => { throw new DOMException('QuotaExceededError'); },
    removeItem: () => {},
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async () => { throw new Error('clipboard denied'); },
      },
    },
  });
  try {
    await withLocalStorage(failingStorage, () => withBrowserGlobals(async () => {
      setUiLanguage('zh');
      const toasts = [];
      const toastApi = {
        show: (item) => toasts.push(item),
        success: (text) => toasts.push({ tone: 'success', text }),
        info: (text) => toasts.push({ tone: 'info', text }),
        error: (text) => toasts.push({ tone: 'error', text }),
      };

      let saveShouldFail = false;
      const actCalls = [];
      const baseNote = {
        id: 'n1',
        title: '信号量总结',
        status: 'draft',
        revision: 1,
        markdown: '# Mutex\n\nBody',
        cards: [{ deckId: 'd1', cardId: 'c1', prompt: '什么是互斥锁？' }],
        generation: { status: 'idle' },
      };
      const services = {
        call: async (action, args) => {
          if (action === 'note.get') return baseNote;
          if (action === 'note.save') {
            if (saveShouldFail) throw new Error('HTTP 500: disk full');
            return { ...baseNote, title: args.title, markdown: args.markdown, revision: 2 };
          }
          if (action === 'note.preparePublish') return { reason: '' };
          if (action === 'card.search') return { results: [{ deckId: 'd1', cardId: 'c2', prompt: '什么是信号量？' }] };
          return {};
        },
        act: async (action, args, after) => {
          actCalls.push({ action, args });
          after?.({ id: 'n2' });
          return true;
        },
        busy: false,
        notify: () => {},
        askInChat: () => {},
        host: {},
        openSettings: () => {},
        navigate: () => {},
        openModal: () => {},
      };
      const baseData = {
        root: '/lib',
        model: readyModel,
        csdnHome: 'https://blog.csdn.net/tester',
        focus: { course: '*', courses: [] },
        notes: [{ ...baseNote, cardCount: 1 }],
        decks: [],
        sources: [],
        settings: {},
      };

      const openedCards = [];
      const renderBlog = (extraServices = {}) => h(
        ToastContext.Provider,
        { value: toastApi },
        h(StudyServicesContext.Provider, { value: { ...services, ...extraServices } },
          h(BlogNotes, {
            data: baseData,
            initialId: 'n1',
            onOpenCard: (ref) => openedCards.push(ref),
          })),
      );

      const mounted = ui.mount(() => renderBlog());
      try {
        await mounted.flush(5);

        // Before editing: NoteDraft button is primary.
        assert.match(findButtonByText(mounted, 'AI 起草解析').props.className, /sh-btn--primary/);

        // Enter edit mode -> NoteDraft button is demoted to secondary, and lazy MarkdownCodeEditor resolves.
        await mounted.act(() => findButtonByText(mounted, '编辑内容').props.onClick(syntheticEvent()));
        await mounted.flush(3);
        assert.match(findButtonByText(mounted, 'AI 起草解析').props.className, /sh-btn--secondary/, 'NoteDraft primary is demoted while editing');

        // Type into CodeMirror -> storage fails so storageWarning becomes true and note is dirty.
        await mounted.act(() => findByAttr(mounted, 'data-codemirror').props.onChange({ target: { value: '# Updated' } }));

        // Clicking related card triggers guardLeave ConfirmDialog instead of immediately navigating.
        await mounted.act(() => findButtonByText(mounted, '什么是互斥锁？').props.onClick(syntheticEvent()));
        assert.equal(openedCards.length, 0, 'guardLeave blocks card navigation when dirty and browser draft storage failed');
        assert.ok(mounted.find((node) => node.props?.confirmLabel === '丢弃暂存'), 'guardLeave opens ConfirmDialog');
        // Dismiss ConfirmDialog to stay on note.
        await mounted.act(() => findButtonByText(mounted, '取消').props.onClick(syntheticEvent()));

        // Save fails -> perform() catches error and calls toast.error(errorMessage(error)).
        saveShouldFail = true;
        await mounted.act(() => findButtonByText(mounted, '保存草稿').props.onClick(syntheticEvent()));
        await mounted.flush(3);
        const errToast = toasts.find((item) => item.tone === 'error');
        assert.ok(errToast, 'perform emits error toast');
        assert.match(errToast.text, /disk full/);

        // Save succeeds during CSDN flow while clipboard rejects -> tab still opens and info toast informs user.
        saveShouldFail = false;
        await mounted.act(() => findButtonByText(mounted, '公开成文与 CSDN 发布').props.onClick(syntheticEvent()));
        await mounted.act(() => findButtonByText(mounted, '复制内容并打开 CSDN').props.onClick(syntheticEvent()));
        await mounted.flush(5);

        assert.equal(openedTabs.length, 1);
        assert.equal(openedTabs[0].location.href, 'https://mp.csdn.net/mp_blog/creation/editor', 'CSDN tab opens even when clipboard write fails');
        assert.ok(
          toasts.some((item) => item.tone === 'info' && item.text.includes('草稿已保存并打开 CSDN，但未能自动复制内容，请手动复制 Markdown。')),
          'informs user when clipboard copy fails',
        );

        // Save CSDN home validates non-empty and locks when busy.
        const homeInput = mounted.find((node) => node.type === 'input' && node.props?.['aria-label'] === 'https://blog.csdn.net/用户名');
        await mounted.act(() => homeInput.props.onChange({ target: { value: '   ' } }));
        assert.equal(findButtonByText(mounted, '保存主页').props.disabled, true, 'whitespace CSDN home disables save button');
        await mounted.act(() => homeInput.props.onChange({ target: { value: 'https://blog.csdn.net/alice' } }));
        assert.equal(findButtonByText(mounted, '保存主页').props.disabled, false);

        mounted.rerender(() => renderBlog({ busy: true }));
        assert.equal(findButtonByText(mounted, '保存主页').props.disabled, true, '保存主页 locks while busy');
      } finally {
        mounted.unmount();
      }

      // 3. Create note draft validates title + picked cards and locks while busy.
      const listMount = ui.mount(() => h(
        ToastContext.Provider,
        { value: toastApi },
        h(StudyServicesContext.Provider, { value: { ...services, busy: false } },
          h(BlogNotes, { data: { ...baseData, notes: [] } })),
      ));
      try {
        await listMount.act(() => findButtonByText(listMount, '挑题成文').props.onClick(syntheticEvent()));
        assert.equal(findButtonByText(listMount, '创建笔记草稿').props.disabled, true, 'create draft disabled without title and picked cards');

        const titleInput = listMount.find((node) => node.type === 'input' && node.props?.placeholder === '写一个可公开的知识点标题');
        await listMount.act(() => titleInput.props.onChange({ target: { value: '死锁四条件' } }));
        assert.equal(findButtonByText(listMount, '创建笔记草稿').props.disabled, true, 'create draft still disabled with 0 picked cards');

        const searchInput = listMount.find((node) => node.type === 'input' && node.props?.['aria-label'] === '搜索题目或知识点');
        await listMount.act(() => searchInput.props.onChange({ target: { value: '信号量' } }));
        await listMount.act(() => findButtonByText(listMount, '搜索题目').props.onClick(syntheticEvent()));
        await listMount.flush(3);

        const cardCheckbox = listMount.find((node) => node.type === 'input' && node.props?.type === 'checkbox');
        await listMount.act(() => cardCheckbox.props.onChange({ target: { checked: true } }));
        assert.equal(findButtonByText(listMount, '创建笔记草稿').props.disabled, false, 'create draft enabled with title and picked card');

        listMount.rerender(() => h(
          ToastContext.Provider,
          { value: toastApi },
          h(StudyServicesContext.Provider, { value: { ...services, busy: true } },
            h(BlogNotes, { data: { ...baseData, notes: [] } })),
        ));
        assert.equal(findButtonByText(listMount, '创建笔记草稿').props.disabled, true, 'create draft locks while busy');
      } finally {
        listMount.unmount();
      }
    }, {
      window: {
        localStorage: failingStorage,
        open: (url) => {
          const tab = { opener: 'self', location: { href: url }, close: () => {} };
          openedTabs.push(tab);
          return tab;
        },
      },
    }));
  } finally {
    if (prevNavigator === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator });
  }
});
