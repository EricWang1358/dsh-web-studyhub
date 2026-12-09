import test from 'node:test';
import assert from 'node:assert/strict';
import { keysElsewhere } from '../ui/review/session-logic.js';
import { click, loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};

test('W2-11: usePinQuestion does not steal focus from [data-own-keys] regions on feedback arrival', async () => {
  // Verify keysElsewhere directly with synthetic DOM-like objects
  const readerPane = { contains: () => false };
  const activeInReader = { closest: (sel) => (sel.includes('[data-own-keys]') ? readerPane : null) };
  assert.equal(keysElsewhere(activeInReader, {}), true, 'focus in split reader counts as elsewhere');

  const reviewOwner = { contains: () => true };
  const activeInInlineQuestion = { closest: (sel) => (sel.includes('[data-own-keys]') ? reviewOwner : null) };
  assert.equal(keysElsewhere(activeInInlineQuestion, {}), false, 'focus inside inline question is not elsewhere');

  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { useQuestionRunA11y } from './ui/review/usePinQuestion.js';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    ui.exports.setUiLanguage('zh');

    let nextFocused = 0;
    const nextBtn = { focus: () => { nextFocused += 1; } };
    const reviewBodyEl = { querySelector: (sel) => (sel.includes('review.next') ? nextBtn : null) };
    const reviewBodyRef = { current: reviewBodyEl };
    const choiceFeedbackRef = { current: null };
    const verdictFocusRef = { current: null };

    // 1. Focus in [data-own-keys] outside reviewBody must NOT be stolen when feedback arrives
    globalThis.document.activeElement = activeInReader;
    const hookElsewhere = ui.mountHook(
      (props) => ui.exports.useQuestionRunA11y(props),
      {
        entryKey: 'card-1',
        run: { feedback: null },
        hasFeedback: false,
        choice: false,
        isCloze: false,
        gradeTask: null,
        autoAdvanceActive: false,
        reviewBodyRef,
        choiceFeedbackRef,
        verdictFocusRef,
      },
    );
    hookElsewhere.rerender({
      entryKey: 'card-1',
      run: { feedback: { grade: 4 } },
      hasFeedback: true,
      choice: false,
      isCloze: false,
      gradeTask: null,
      autoAdvanceActive: false,
      reviewBodyRef,
      choiceFeedbackRef,
      verdictFocusRef,
    });
    assert.equal(nextFocused, 0, 'feedback arrival does not steal focus from [data-own-keys]');
    hookElsewhere.unmount();

    // 2. Focus inside reviewBody moves to next button on feedback arrival
    globalThis.document.activeElement = activeInInlineQuestion;
    const hookInside = ui.mountHook(
      (props) => ui.exports.useQuestionRunA11y(props),
      {
        entryKey: 'card-2',
        run: { feedback: null },
        hasFeedback: false,
        choice: false,
        isCloze: false,
        gradeTask: null,
        autoAdvanceActive: false,
        reviewBodyRef,
        choiceFeedbackRef,
        verdictFocusRef,
      },
    );
    hookInside.rerender({
      entryKey: 'card-2',
      run: { feedback: { grade: 4 } },
      hasFeedback: true,
      choice: false,
      isCloze: false,
      gradeTask: null,
      autoAdvanceActive: false,
      reviewBodyRef,
      choiceFeedbackRef,
      verdictFocusRef,
    });
    assert.equal(nextFocused, 1, 'feedback arrival focuses next button when focus is not elsewhere');
    hookInside.unmount();
  });
});

test('W2-05: CoachSection guards IME, clears drafts only on confirmed save, and keeps duplicate preference text', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { CoachSection } from './ui/settings/CoachSection.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { ToastContext } from './ui/components/Feedback.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { React: R, exports: ex, mount } = ui;
    ex.setUiLanguage('zh');
    const h = R.createElement;
    const toastApi = { show: noop, success: noop, info: noop, warning: noop, error: noop, dismiss: noop };

    let shouldSucceed = true;
    const actCalls = [];
    let currentProfile = {
      consent: false,
      goal: '',
      preferences: ['已有偏好'],
      bullets: [{ id: 'b1', text: '旧要点', source: 'user', refs: [] }],
      memoryRevision: 1,
    };

    const services = {
      busy: false,
      notify: noop,
      askInChat: noop,
      host: {},
      openSettings: noop,
      navigate: noop,
      openModal: noop,
      call: async (op) => {
        if (op === 'coach.profile') return currentProfile;
        return {};
      },
      act: async (op, args, onDone) => {
        actCalls.push([op, args]);
        if (!shouldSucceed) return;
        if (op === 'coach.preferences') {
          currentProfile = { ...currentProfile, preferences: args.preferences };
        } else if (op === 'coach.profile' && args.addBullet) {
          currentProfile = {
            ...currentProfile,
            bullets: [...currentProfile.bullets, { id: 'b2', ...args.addBullet }],
          };
        } else if (op === 'coach.profile' && args.updateBullet) {
          currentProfile = {
            ...currentProfile,
            bullets: currentProfile.bullets.map((b) => (b.id === args.updateBullet.id ? { ...b, text: args.updateBullet.text } : b)),
          };
        }
        await onDone?.(currentProfile);
      },
    };

    function Wrapper() {
      const [profile, setProfile] = R.useState(currentProfile);
      return h(ex.ToastContext.Provider, { value: toastApi },
        h(ex.StudyServicesContext.Provider, { value: services },
          h(ex.CoachSection, { profile, setProfile })));
    }

    const app = mount(() => h(Wrapper));
    const prefInput = () => app.find((n) => n.type === 'input' && String(n.props?.className || '').includes('learner-pref-input'));
    const newBulletInput = () => app.find((n) => n.type === 'input' && n.props?.['aria-label'] === '新增画像要点');
    const editBulletInput = () => app.find((n) => n.type === 'input' && n.props?.['aria-label'] === '编辑');

    // 1. Preference input: IME guard, duplicate preservation + hint, save failure vs confirmed save
    await app.act(() => { prefInput().props.onChange({ target: { value: '新偏好' } }); });
    await app.act(() => {
      prefInput().props.onKeyDown(syntheticEvent({ key: 'Enter', isComposing: true }));
      prefInput().props.onKeyDown(syntheticEvent({ key: 'Enter', nativeEvent: { isComposing: true }, keyCode: 229 }));
    });
    assert.equal(actCalls.length, 0, 'IME Enter on preference input does not submit');
    assert.equal(prefInput().props.value, '新偏好');

    await app.act(() => { prefInput().props.onChange({ target: { value: '已有偏好' } }); });
    await app.act(() => { prefInput().props.onKeyDown(syntheticEvent({ key: 'Enter' })); });
    assert.equal(actCalls.length, 0, 'duplicate preference does not submit');
    assert.equal(prefInput().props.value, '已有偏好', 'duplicate preference preserves input draft');
    assert.match(app.text(), /这条偏好已经记过了。/, 'duplicate preference shows hint');

    shouldSucceed = false;
    await app.act(() => { prefInput().props.onChange({ target: { value: '新偏好' } }); });
    await app.act(() => { prefInput().props.onKeyDown(syntheticEvent({ key: 'Enter' })); });
    assert.equal(actCalls.length, 1);
    assert.equal(prefInput().props.value, '新偏好', 'draftPref stays when save does not succeed');

    shouldSucceed = true;
    await app.act(() => { prefInput().props.onKeyDown(syntheticEvent({ key: 'Enter' })); });
    assert.equal(prefInput().props.value, '', 'draftPref clears only on confirmed save');
    assert.match(app.text(), /新偏好/);

    // 2. New bullet input: IME guard, save failure vs confirmed save
    actCalls.length = 0;
    await app.act(() => { newBulletInput().props.onChange({ target: { value: '易错点A' } }); });
    await app.act(() => {
      newBulletInput().props.onKeyDown(syntheticEvent({ key: 'Enter', isComposing: true }));
      newBulletInput().props.onKeyDown(syntheticEvent({ key: 'Enter', keyCode: 229 }));
    });
    assert.equal(actCalls.length, 0, 'IME Enter on new bullet input does not submit');

    shouldSucceed = false;
    await app.act(() => { newBulletInput().props.onKeyDown(syntheticEvent({ key: 'Enter' })); });
    assert.equal(actCalls.length, 1);
    assert.equal(newBulletInput().props.value, '易错点A', 'draftBullet stays when save does not succeed');

    shouldSucceed = true;
    await app.act(() => { newBulletInput().props.onKeyDown(syntheticEvent({ key: 'Enter' })); });
    assert.equal(newBulletInput().props.value, '', 'draftBullet clears only on confirmed save');
    assert.match(app.text(), /易错点A/);

    // 3. Edit bullet input: IME guard, save failure vs confirmed save
    actCalls.length = 0;
    const editBtn = app.find((n) => n.type === 'button' && app.text(n) === '编辑');
    await app.act(() => click(editBtn));
    assert.ok(editBulletInput(), 'edit bullet input opened');
    await app.act(() => { editBulletInput().props.onChange({ target: { value: '改后要点' } }); });
    await app.act(() => {
      editBulletInput().props.onKeyDown(syntheticEvent({ key: 'Enter', nativeEvent: { isComposing: true } }));
      editBulletInput().props.onKeyDown(syntheticEvent({ key: 'Enter', keyCode: 229 }));
    });
    assert.equal(actCalls.length, 0, 'IME Enter on edit bullet input does not submit');
    assert.ok(editBulletInput(), 'edit mode remains open on IME Enter');

    shouldSucceed = false;
    await app.act(() => { editBulletInput().props.onKeyDown(syntheticEvent({ key: 'Enter' })); });
    assert.equal(actCalls.length, 1);
    assert.ok(editBulletInput(), 'edit mode stays open when save fails');

    shouldSucceed = true;
    await app.act(() => { editBulletInput().props.onKeyDown(syntheticEvent({ key: 'Enter' })); });
    assert.equal(editBulletInput(), null, 'edit mode closes only on confirmed save');
    assert.match(app.text(), /改后要点/);

    app.unmount();
  });
});

test('W2-06: DocumentLearning askInside returns false on refusal so FollowUp preserves user input', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as DocumentLearning } from './ui/document-preview/DocumentLearning.jsx';
      export { default as AskThread } from './ui/document-preview/AskThread.jsx';
      export { MAX_DEPTH } from './ui/document-preview/ask-thread.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { ToastContext } from './ui/components/Feedback.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { React: R, exports: ex, mount } = ui;
    ex.setUiLanguage('zh');
    const h = R.createElement;
    const toastApi = { show: noop, success: noop, info: noop, warning: noop, error: noop, dismiss: noop };

    const doc = { id: 'doc1', revision: 1, sourceId: 's1', sources: [{ id: 's1', text: 'Selected passage text.' }] };
    const capture = { sourceId: 's1', quote: 'Selected passage text.' };
    const call = async (op) => {
      if (op === 'runtime.capabilities') return [{ id: 'materials', operations: [{ name: 'selection.ask', available: true }] }];
      if (op === 'snapshot') return { decks: [] };
      if (op === 'materials.selection.resolve') {
        return { status: 'resolved', selection: { sourceId: 's1', quote: 'Selected passage text.', start: 0, end: 22 } };
      }
      if (op === 'materials.selection.ask') {
        return { status: 'answered', answer: 'Explanation answer.' };
      }
      return {};
    };
    const services = { call, act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop };

    const app = mount(() => h(ex.ToastContext.Provider, { value: toastApi },
      h(ex.StudyServicesContext.Provider, { value: services },
        h(ex.DocumentLearning, { call, document: doc, capture }))));
    await app.flush(6);

    const askForm = () => app.find((n) => n.type === 'form' && String(n.props?.className || '').includes('study-learning-ask'));
    const askBox = () => app.find((n) => n.type === 'textarea' && String(n.props?.className || '').includes('study-learning-control'));
    await app.act(() => { askBox().props.onChange({ target: { value: 'Root question' } }); });
    await app.act(() => askForm().props.onSubmit(syntheticEvent()));
    await app.flush(4);

    // Drill down to MAX_DEPTH; each allowed follow-up clears its input
    const followInputs = () => app.findAll((n) => n.type === 'input' && String(n.props?.className || '').includes('ask-node__follow-input'));
    const followForms = () => app.findAll((n) => n.type === 'form' && app.find((c) => c.type === 'input' && String(c.props?.className || '').includes('ask-node__follow-input'), n));
    for (let d = 1; d < ex.MAX_DEPTH; d += 1) {
      await app.act(() => { followInputs().at(-1).props.onChange({ target: { value: `Follow ${d}` } }); });
      await app.act(() => { followForms().at(-1).props.onSubmit(syntheticEvent()); });
      await app.flush(4);
      assert.equal(followInputs()[d - 1].props.value, '', `accepted follow-up at depth ${d} clears input`);
    }

    // At MAX_DEPTH, askInside refuses and returns false so FollowUp preserves the typed text
    await app.act(() => { followInputs().at(-1).props.onChange({ target: { value: 'Too deep question' } }); });
    await app.act(() => { followForms().at(-1).props.onSubmit(syntheticEvent()); });

    assert.equal(followInputs().at(-1).props.value, 'Too deep question', 'FollowUp preserves input when DocumentLearning askInside refuses');
    const notice = app.find((n) => n.type === 'p' && String(n.props?.className || '').includes('ask-thread__notice'));
    assert.ok(notice, 'refusal notice is displayed in AskThread');
    assert.match(app.text(notice), /问中问最多/);

    const mountedThread = app.find((n) => n.type === ex.AskThread);
    assert.ok(mountedThread, 'AskThread is mounted inside DocumentLearning');
    assert.equal(
      mountedThread.props.onAsk({ parentId: mountedThread.props.thread.nodes[0].id, question: '   ' }),
      false,
      'DocumentLearning askInside returns false on blank question',
    );
    app.unmount();

    // Direct AskThread check: blank input is ignored and onAsk returning false preserves input
    let onAskCalls = 0;
    const thread = { nodes: [{ id: 'n1', parentId: null, question: 'Q', answer: 'A', status: 'answered', collapsed: false }] };
    const direct = mount(() => h(ex.AskThread, {
      thread,
      onAsk: () => { onAskCalls += 1; return false; },
      onRetry: noop,
      onToggle: noop,
    }));
    const followInput = () => direct.find((n) => n.type === 'input' && String(n.props?.className || '').includes('ask-node__follow-input'));
    const followForm = () => direct.find((n) => n.type === 'form' && app.find((c) => c.type === 'input' && String(c.props?.className || '').includes('ask-node__follow-input'), n));
    await direct.act(() => { followInput().props.onChange({ target: { value: '   ' } }); });
    await direct.act(() => { followForm().props.onSubmit(syntheticEvent()); });
    assert.equal(onAskCalls, 0, 'blank FollowUp does not call onAsk');

    await direct.act(() => { followInput().props.onChange({ target: { value: 'Keep on refusal' } }); });
    await direct.act(() => { followForm().props.onSubmit(syntheticEvent()); });
    assert.equal(onAskCalls, 1);
    assert.equal(followInput().props.value, 'Keep on refusal', 'FollowUp preserves text when onAsk returns false');
    direct.unmount();
  });
});

test('W2-07: useReaderMarks isolates batch cleanup errors from generate success and QueueChip restores focus in compact mode', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { useReaderMarks } from './ui/document-preview/marks/useReaderMarks.jsx';
      export { default as QueueChip } from './ui/document-preview/marks/QueueChip.jsx';
      export { default as Popover } from './ui/components/Popover.jsx';
      export { ReaderModelContext } from './ui/document-preview/ReaderModelGate.jsx';
      export { ToastContext } from './ui/components/Feedback.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { React: R, exports: ex, mount } = ui;
    ex.setUiLanguage('zh');
    const h = R.createElement;

    // 1. useReaderMarks: startBatch notifies onBatchStarted & warns if marks delete fails; dismissStaleMark & remove catch errors
    {
      const toastLog = [];
      const toastApi = {
        show: (arg) => toastLog.push(arg),
        success: (message) => toastLog.push({ tone: 'success', message }),
        info: (message) => toastLog.push({ tone: 'info', message }),
        warning: (message) => toastLog.push({ tone: 'warning', message }),
        error: (err) => toastLog.push({ tone: 'error', message: err?.message || String(err) }),
        dismiss: noop,
      };
      const batchJobs = [];
      const order = [];
      const doc = { id: 'doc1', revision: 2, sourceId: 's1', title: 'Notes', sources: [{ id: 's1', text: 'queued passage' }] };
      const bodyEl = {
        closest: () => null,
        querySelectorAll: () => [],
        ownerDocument: globalThis.document,
      };
      let marksApi;
      const call = async (op) => {
        if (op === 'materials.marks.list') {
          return {
            items: [{ id: 'm1', style: 'queue', status: 'resolved', selection: { sourceId: 's1', quote: 'queued passage' } }],
            stale: [{ id: 'st1', style: 'highlight', quote: 'stale passage' }],
          };
        }
        if (op === 'generate') {
          order.push('generate');
          return { id: 'job-42' };
        }
        if (op === 'materials.marks.delete') {
          order.push('marks.delete');
          throw new Error('disk busy');
        }
        return {};
      };

      function MarksProbe() {
        const bodyRef = R.useRef(bodyEl);
        marksApi = ex.useReaderMarks({
          call,
          document: doc,
          data: { settings: {} },
          body: bodyRef,
          rendered: 1,
          enabled: true,
          compact: false,
          onBatchStarted: async (job) => {
            order.push('onBatchStarted');
            batchJobs.push(job);
          },
        });
        return h('div', null, marksApi.chip);
      }

      const app = mount(() => h(ex.ToastContext.Provider, { value: toastApi },
        h(ex.ReaderModelContext.Provider, { value: { model: { ready: true } } }, h(MarksProbe))));
      await app.flush(4);

      const chipBtn = app.find((n) => n.type === 'button' && String(n.props?.className || '').includes('reader-queue__chip'));
      assert.ok(chipBtn, 'QueueChip rendered');
      await app.act(() => click(chipBtn));

      const startBtn = app.find((n) => n.type === 'button' && String(n.props?.className || '').includes('reader-queue__start'));
      assert.match(app.text(startBtn), /一次性出题/);
      await app.act(() => click(startBtn));
      await app.flush(4);
      assert.deepEqual(batchJobs, [{ id: 'job-42' }], 'onBatchStarted runs after generate even when marks delete rejects');
      assert.deepEqual(order, ['generate', 'onBatchStarted', 'marks.delete'], 'startBatch calls generate -> onBatchStarted -> marks.delete in order');
      assert.ok(
        toastLog.some((t) => t.tone === 'warning' && /但待出题清单没能清空/.test(t.message)),
        'warns when queue cleanup fails after generate succeeds',
      );

      toastLog.length = 0;
      await app.act(() => click(chipBtn));
      const removeBtn = app.find((n) => n.type === 'button' && String(n.props?.className || '').includes('reader-queue__remove'));
      await app.act(() => click(removeBtn));
      await app.flush(4);
      assert.ok(
        toastLog.some((t) => t.tone === 'error' && /disk busy/.test(t.message)),
        'remove catches delete error and shows error toast',
      );

      toastLog.length = 0;
      await app.act(() => marksApi.dismissStaleMark('st1'));
      assert.ok(
        toastLog.some((t) => t.tone === 'error' && /disk busy/.test(t.message)),
        'dismissStaleMark catches delete error and shows error toast',
      );
      app.unmount();
    }

    // 2. Popover returnFocusRef & QueueChip compact mode focus fallback
    {
      const popFocusCalls = [];
      const fallbackEl = { focus: (opts) => popFocusCalls.push(opts) };
      const returnFocusRef = { current: fallbackEl };
      let popOpen = true;
      const popApp = mount(() => h(ex.Popover, {
        label: 'Test Popover',
        open: popOpen,
        onOpenChange: (v) => { popOpen = v; },
        returnFocusRef,
        trigger: ({ props, ref }) => h('span', { ...props, ref }),
      }, h('span', null, 'content')));
      globalThis.document.activeElement = globalThis.document.body;
      popOpen = false;
      popApp.rerender();
      assert.deepEqual(popFocusCalls, [{ preventScroll: true }], 'Popover falls back to returnFocusRef on close');
      popApp.unmount();

      const compactFocusCalls = [];
      const moreButton = { focus: (opts) => compactFocusCalls.push(opts) };
      const viewerEl = { querySelector: (sel) => (sel.includes('reader-toolbar__more') ? moreButton : null) };
      const compactBodyRef = { current: { closest: (sel) => (sel === '.study-document-viewer' ? viewerEl : null) } };
      let chipOpen = true;
      const chipApp = mount(() => h(ex.QueueChip, {
        queue: [{ id: 'q1', selection: { quote: 'passage one' } }],
        body: compactBodyRef,
        compact: true,
        open: chipOpen,
        onOpenChange: (v) => { chipOpen = v; },
        onRemove: noop,
        onStart: async () => {},
      }));
      globalThis.document.activeElement = globalThis.document.body;
      chipOpen = false;
      chipApp.rerender();
      assert.deepEqual(
        compactFocusCalls,
        [{ preventScroll: true }],
        'QueueChip restores focus to compact More button via returnFocusRef when closed',
      );
      chipApp.unmount();
    }
  });
});

test('W2-12: BookAsk and BookSelectBar guard IME and adapt desktop tooltip copy via hasChatHost', async () => {
  const docListeners = new Map();
  const winListeners = new Map();
  const addTo = (map) => (type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const removeFrom = (map) => (type, fn) => {
    map.get(type)?.delete(fn);
  };

  let currentRange = null;
  const pointEl = {
    dataset: { bookPoint: 'p1' },
    closest: (sel) => (sel.includes('[data-book-point]') ? pointEl : null),
    getBoundingClientRect: () => ({ left: 10, right: 400, top: 10, bottom: 500, width: 390, height: 490 }),
    isConnected: true,
  };
  const textNode = {
    nodeType: 3,
    parentElement: { closest: (sel) => (sel.includes('[data-book-point]') ? pointEl : null) },
    ownerDocument: null,
  };

  await withBrowserGlobals(async () => {
    textNode.ownerDocument = globalThis.document;
    const ui = await loadInteractiveUi(`
      export { default as BookAsk, AskButton, AskForm } from './ui/book/BookAsk.jsx';
      export { default as BookSelectBar } from './ui/book/BookSelectBar.jsx';
      export { Tooltip } from './ui/components/index.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { React: R, exports: ex, mount } = ui;
    ex.setUiLanguage('zh');
    const h = R.createElement;
    const baseServices = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, askInChat: noop, openSettings: noop, navigate: noop, openModal: noop };

    // 1. AskButton tooltip adapts to hasChatHost(host)
    {
      const desktopBtn = mount(() => h(ex.StudyServicesContext.Provider, { value: { ...baseServices, host: { capabilities: { chat: false } } } },
        h(ex.AskButton, { onAsk: noop })));
      const tipDesktop = desktopBtn.find((n) => n.type === ex.Tooltip || n.props?.content);
      assert.equal(tipDesktop.props.content, '询问本节、写一段，或复制提示词');
      desktopBtn.unmount();

      const chatBtn = mount(() => h(ex.StudyServicesContext.Provider, { value: { ...baseServices, host: { capabilities: { chat: true } } } },
        h(ex.AskButton, { onAsk: noop })));
      const tipChat = chatBtn.find((n) => n.type === ex.Tooltip || n.props?.content);
      assert.equal(tipChat.props.content, '询问本节、写一段，或发给主会话');
      chatBtn.unmount();
    }

    // 2. AskForm Ctrl+Enter guards IME composition
    {
      const writes = [];
      const formApp = mount(() => h(ex.StudyServicesContext.Provider, { value: { ...baseServices, host: {} } },
        h(ex.AskForm, { scope: 'point', model: { ready: true }, onWrite: (x) => writes.push(x), onSend: async () => {} })));
      const box = () => formApp.find((n) => n.type === 'textarea' && String(n.props?.className || '').includes('book-ask__input'));
      await formApp.act(() => { box().props.onChange({ target: { value: '加个例子' } }); });
      await formApp.act(() => {
        box().props.onKeyDown(syntheticEvent({ key: 'Enter', ctrlKey: true, isComposing: true }));
        box().props.onKeyDown(syntheticEvent({ key: 'Enter', ctrlKey: true, nativeEvent: { isComposing: true } }));
        box().props.onKeyDown(syntheticEvent({ key: 'Enter', ctrlKey: true, keyCode: 229 }));
      });
      assert.equal(writes.length, 0, 'AskForm Ctrl+Enter ignores IME composition');

      await formApp.act(() => { box().props.onKeyDown(syntheticEvent({ key: 'Enter', ctrlKey: true })); });
      assert.deepEqual(writes, [{ instruction: '加个例子' }], 'AskForm Ctrl+Enter submits when not composing');
      formApp.unmount();
    }

    // 3. BookAsk Esc guards IME composition
    {
      let closed = 0;
      const hostEl = { clientWidth: 600, getBoundingClientRect: () => ({ left: 0, right: 600, top: 0, bottom: 800, width: 600, height: 800 }) };
      const askApp = mount(() => h(ex.StudyServicesContext.Provider, { value: { ...baseServices, host: {} } },
        h(ex.BookAsk, {
          target: { heading: 'h1', anchor: { getClientRects: () => [] } },
          host: hostEl,
          scrollerRef: { current: null },
          model: { ready: true },
          onWrite: noop,
          onSend: async () => {},
          onClose: () => { closed += 1; },
        })));
      const docKeyHandlers = [...(docListeners.get('keydown') || [])];
      assert.ok(docKeyHandlers.length > 0, 'BookAsk registers document keydown listener via useDismiss');
      for (const fn of docKeyHandlers) {
        fn(syntheticEvent({ key: 'Escape', target: globalThis.document.body, isComposing: true }));
        fn(syntheticEvent({ key: 'Escape', target: globalThis.document.body, keyCode: 229 }));
        fn(syntheticEvent({ key: 'Escape', target: globalThis.document.body, defaultPrevented: true }));
      }
      assert.equal(closed, 0, 'BookAsk ignores IME and defaultPrevented Escape');
      let prevented = false;
      for (const fn of docKeyHandlers) {
        fn(syntheticEvent({ key: 'Escape', target: globalThis.document.body, preventDefault() { prevented = true; } }));
      }
      assert.equal(closed, 1, 'BookAsk closes on clean Escape');
      assert.equal(prevented, true, 'BookAsk prevents Escape from leaking to underlying listeners');
      askApp.unmount();
    }

    // 4. BookSelectBar adapts tooltip copy via hasChatHost and guards Esc during IME
    {
      currentRange = {
        startContainer: textNode,
        endContainer: textNode,
        cloneRange: () => currentRange,
        cloneContents: () => '',
        getClientRects: () => [{ left: 20, right: 120, top: 40, bottom: 60, width: 100, height: 20 }],
      };
      let studyHost = { capabilities: { chat: false } };
      const hostEl = { clientWidth: 600, getBoundingClientRect: () => ({ left: 0, right: 600, top: 0, bottom: 800, width: 600, height: 800 }) };
      const barApp = mount(() => h(ex.StudyServicesContext.Provider, { value: { ...baseServices, host: studyHost } },
        h(ex.BookSelectBar, {
          host: hostEl,
          scrollerRef: {
            current: {
              addEventListener: noop,
              removeEventListener: noop,
              getBoundingClientRect: () => ({ left: 0, right: 600, top: 0, bottom: 800, width: 600, height: 800 }),
            },
          },
          model: { ready: false },
          onExplain: noop,
          onWrite: noop,
          onSend: noop,
        })));

      const prevSetTimeout = globalThis.setTimeout;
      const prevClearTimeout = globalThis.clearTimeout;
      const pendingTimers = new Map();
      let nextTimerId = 1;
      globalThis.setTimeout = (cb) => {
        const id = nextTimerId;
        nextTimerId += 1;
        pendingTimers.set(id, cb);
        return id;
      };
      globalThis.clearTimeout = (id) => {
        pendingTimers.delete(id);
      };
      try {
        for (const fn of docListeners.get('pointerdown') || []) fn(syntheticEvent({ target: pointEl }));
        for (const fn of docListeners.get('pointerup') || []) fn(syntheticEvent({ target: pointEl }));
        await barApp.act(() => {
          for (const cb of [...pendingTimers.values()]) cb();
          pendingTimers.clear();
        });
      } finally {
        globalThis.setTimeout = prevSetTimeout;
        globalThis.clearTimeout = prevClearTimeout;
      }
      await barApp.flush(4);

      const toolbar = () => barApp.find((n) => n.props?.role === 'toolbar');
      assert.ok(toolbar(), 'BookSelectBar renders toolbar for selected text');
      const tipWithoutChat = barApp.find((n) => n.props?.anchorClassName === 'book-select__tip' && n.props?.content);
      assert.equal(tipWithoutChat.props.content, '先配置模型才能弄懂；复制提示词不需要模型。');

      studyHost = { askInChat: noop };
      barApp.rerender();
      const tipWithChat = barApp.find((n) => n.props?.anchorClassName === 'book-select__tip' && n.props?.content);
      assert.equal(tipWithChat.props.content, '先配置模型才能弄懂；发给主会话不需要模型。');

      const docKeyHandlers = [...(docListeners.get('keydown') || [])];
      await barApp.act(() => {
        for (const fn of docKeyHandlers) {
          fn(syntheticEvent({ key: 'Escape', isComposing: true }));
          fn(syntheticEvent({ key: 'Escape', keyCode: 229 }));
        }
      });
      assert.ok(toolbar(), 'BookSelectBar stays open on IME Escape');

      await barApp.act(() => {
        for (const fn of docKeyHandlers) fn(syntheticEvent({ key: 'Escape' }));
      });
      assert.equal(toolbar(), null, 'BookSelectBar closes on clean Escape');
      barApp.unmount();
    }
  }, {
    document: {
      addEventListener: addTo(docListeners),
      removeEventListener: removeFrom(docListeners),
      createElement: () => ({
        style: {},
        remove: noop,
        setAttribute: noop,
        append: noop,
        querySelectorAll: () => [],
        textContent: 'Selected passage words',
      }),
    },
    window: {
      addEventListener: addTo(winListeners),
      removeEventListener: removeFrom(winListeners),
      getSelection: () => ({
        rangeCount: currentRange ? 1 : 0,
        isCollapsed: !currentRange,
        getRangeAt: () => currentRange,
        toString: () => (currentRange ? 'Selected passage words' : ''),
      }),
    },
  });
});
