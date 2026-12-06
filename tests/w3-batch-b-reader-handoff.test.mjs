import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicCard } from '../lib/domain.js';
import { StudyService } from '../lib/service.js';
import { hostWords } from '../ui/host-copy.js';
import { loadInteractiveUi, click, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

const harness = await loadInteractiveUi(`
  export { useSourceReader } from './ui/app/modals/source-reader.jsx';
  export { default as InlineRun } from './ui/review/InlineRun.jsx';
  export { default as FlagDialog } from './ui/app/modals/FlagDialog.jsx';
  export { default as QuestionRun } from './ui/review/QuestionRun.jsx';
  export { HandOff } from './ui/hand-off/HandOff.jsx';
  export { default as Review } from './ui/Review.jsx';
  export { default as GuidedStudyWorkbench } from './ui/guided-study/GuidedStudyWorkbench.jsx';
  export { default as ChapterHint } from './ui/review/ChapterHint.jsx';
  export { default as MindMapPanel } from './ui/document-preview/reader/MindMapPanel.jsx';
  export { default as PlanSection } from './ui/book/PlanSection.jsx';
  export { default as GenerationPath } from './ui/GenerationPath.jsx';
  export { default as CompactJobCard } from './ui/tasks/CompactJobCard.jsx';
  export { default as BookMore } from './ui/book/BookMore.jsx';
  export { default as FirstRunLine } from './ui/first-run/FirstRunLine.jsx';
  export { firstRunLine } from './ui/first-run/line.js';
  export { PAGE_VIEWS } from './ui/app/page-views.jsx';
  export { preloadHomePanels } from './ui/StudyMap.jsx';
  export { useTour } from './ui/app/use-tour.js';
  export { default as CustomGate } from './ui/outline/CustomGate.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext, StudyBusyContext } from './ui/study-context.jsx';
`);
await harness.exports.preloadHomePanels();

const {
  useSourceReader, InlineRun, FlagDialog, QuestionRun, HandOff, Review, GuidedStudyWorkbench,
  ChapterHint, MindMapPanel, PlanSection, GenerationPath, CompactJobCard, BookMore, FirstRunLine,
  firstRunLine, PAGE_VIEWS, useTour, CustomGate, AppContext, StudyServicesContext, StudyBusyContext,
} = harness.exports;

const h = harness.React.createElement;
const noop = () => {};

function makeStudy(overrides = {}) {
  return {
    call: async () => ({}),
    act: async (_action, _args, after) => {
      after?.({});
      return {};
    },
    busy: false,
    notify: noop,
    askInChat: noop,
    host: {},
    openSettings: noop,
    navigate: noop,
    openModal: noop,
    ...overrides,
  };
}

function makeAppValue(overrides = {}) {
  return {
    language: 'zh',
    host: {},
    data: { root: '/lib', sources: [], decks: [], drafts: [], jobs: [], courses: [], contexts: ['materials', 'bank', 'study', 'generation'] },
    canChat: false,
    core: { call: async () => ({}), act: async () => ({}), busy: false, notify: noop, setError: noop, refresh: async () => ({}) },
    nav: { page: 'library', navigate: noop, show: { page: noop, task: noop } },
    learn: { openLearningTarget: noop },
    intents: { goGenerate: noop, practiceFromReading: noop },
    drafts: { openDraft: noop },
    dailyPlan: null,
    selectionNotices: { track: noop },
    settingsEntry: { openSettings: noop, openModelSettings: noop },
    set: { setModal: noop },
    session: { run: null },
    ...overrides,
  };
}

function wrapProviders(element, { study = {}, app = null, busy = undefined } = {}) {
  const studyVal = makeStudy(study);
  let node = element;
  if (app) node = h(AppContext.Provider, { value: makeAppValue(app) }, node);
  if (busy !== undefined) node = h(StudyBusyContext.Provider, { value: busy }, node);
  return h(StudyServicesContext.Provider, { value: studyVal }, node);
}

function makeMinimalSession(run, extra = {}) {
  return {
    run,
    entry: { selected: [], hint: false, explain: false, response: '', clozeValues: [] },
    showBack: false,
    showEn: false,
    autoTerms: false,
    enBusyKey: '',
    autoTermsBusyKey: '',
    keyGrade: null,
    pendingAnswer: null,
    choice: true,
    isCloze: false,
    autopilot: false,
    actions: {
      reviewAct: noop,
      choose: noop,
      flipCard: noop,
      assistCard: async () => true,
      slayCard: noop,
      studyPrerequisites: noop,
      toggleEn: noop,
      toggleAutoTerms: noop,
      toggleHelp: noop,
      undoAnswer: noop,
    },
    coach: {},
    ...extra,
  };
}

test('W3-08: useSourceReader subscribes to useStudyBusy and skips deleted sources in today reread queue', async () => {
  const s1 = { id: 's1', title: 'Lecture 1', text: 'First passage', usedBy: [{ id: 'd1', kind: 'deck', title: 'OS Deck' }] };
  const s3 = { id: 's3', title: 'Lecture 3', text: 'Third passage', usedBy: [] };
  const calls = [];
  const modalUpdates = [];
  let refreshed = 0;

  const rereadItems = [
    { id: 'm1', revision: 1, selection: { sourceId: 's1', quote: 'First quote' } },
    { id: 'm2', revision: 2, selection: { sourceId: 's-deleted', quote: 'Deleted quote' } },
    { id: 'm3', revision: 3, selection: { sourceId: 's3', quote: 'Third quote' } },
  ];

  const baseApp = {
    data: {
      root: '/lib',
      sources: [s1, s3],
      decks: [],
      drafts: [],
      jobs: [],
      courses: [],
      contexts: ['materials', 'bank', 'study', 'generation'],
    },
    core: {
      call: async (action, payload) => {
        calls.push({ action, payload });
        return { ok: true };
      },
      act: async () => ({}),
      busy: false,
      notify: noop,
      setError: noop,
      refresh: async () => { refreshed += 1; },
    },
    set: { setModal: (next) => modalUpdates.push(next) },
  };

  let busyFlag = true;
  let coreBusyFlag = false;
  const modal = { type: 'reread', source: s1, quote: 'First quote', reread: { items: rereadItems, index: 0 } };
  const hook = harness.mountHook(
    (props) => useSourceReader(props),
    { modal, onClose: noop },
    (el) => wrapProviders(el, { app: { ...baseApp, core: { ...baseApp.core, busy: coreBusyFlag } }, study: { busy: false }, busy: busyFlag }),
  );
  try {
    assert.equal(hook.current.viewer.generateDisabled, true, 'busy reflects StudyBusyContext even when core.busy is false');
    const deckItemWhileBusy = hook.current.viewer.moreItems.find((item) => item.id === 'deck:deck:d1');
    assert.equal(deckItemWhileBusy?.disabled, true, 'deck menu action disables when StudyBusyContext is true');

    busyFlag = false;
    coreBusyFlag = true;
    hook.rerender({ modal, onClose: noop });
    assert.equal(hook.current.viewer.generateDisabled, true, 'busy also reflects core.busy when StudyBusyContext is false');
    const deckItemCoreBusy = hook.current.viewer.moreItems.find((item) => item.id === 'deck:deck:d1');
    assert.equal(deckItemCoreBusy?.disabled, true, 'deck menu action disables when core.busy is true');

    coreBusyFlag = false;
    hook.rerender({ modal, onClose: noop });
    assert.equal(hook.current.viewer.generateDisabled, false, 'busy clears when both StudyBusyContext and core.busy are false');
    const deckItemIdle = hook.current.viewer.moreItems.find((item) => item.id === 'deck:deck:d1');
    assert.equal(deckItemIdle?.disabled, false, 'deck menu action re-enables when both busy flags are false');

    await hook.act(() => hook.current.viewer.reread.onDone());
    assert.deepEqual(calls, [{ action: 'materials.marks.seen', payload: { sourceId: 's1', revision: 1, id: 'm1' } }]);
    assert.equal(refreshed, 1);
    assert.equal(modalUpdates.length, 1);
    assert.equal(modalUpdates[0].source.id, 's3', 'advancing skips the deleted source and lands on s3');
    assert.equal(modalUpdates[0].quote, 'Third quote');
    assert.equal(modalUpdates[0].reread.index, 2);

    // Stepping backward from index 2 also skips the deleted entry at index 1 and returns to s1.
    const atThird = modalUpdates[0];
    hook.rerender({ modal: atThird, onClose: noop });
    assert.equal(typeof hook.current.viewer.reread.onPrev, 'function');
    await hook.act(() => hook.current.viewer.reread.onPrev());
    assert.equal(modalUpdates.at(-1).source.id, 's1');
    assert.equal(modalUpdates.at(-1).reread.index, 0);
  } finally {
    hook.unmount();
  }
});

test('W3-09: InlineRunDone offers primary 回到原题 on returnTo rounds and reads run.mastery || run.liveMastery', async () => {
  const continued = [];
  const closed = [];
  const runWithReturn = {
    id: 'run-side-1',
    complete: true,
    questions: 3,
    returnTo: { runId: 'orig-run' },
    navigation: [
      { answered: true, passed: true },
      { answered: true, passed: true },
      { answered: true, passed: false },
    ],
    liveMastery: {
      before: { total: 4, mastered: 1, percent: 25 },
      after: { total: 4, mastered: 3, percent: 75 },
    },
  };
  const sessionWithReturn = makeMinimalSession(runWithReturn, {
    continueTo: (arg) => continued.push(arg),
    coach: {},
  });

  const withReturn = harness.mount(() => wrapProviders(
    h(InlineRun, {
      session: sessionWithReturn,
      label: '本节 · 3 题',
      backLabel: '回到题目列表',
      onClose: () => closed.push('close'),
    }),
  ));
  try {
    assert.match(withReturn.text(), /支线练习 · 3 题/, 'header shows side-quest label for returnTo rounds');
    assert.match(withReturn.text(), /本组 25% → 75%/, 'falls back to run.liveMastery when run.mastery is absent');
    const doneEl = withReturn.find((n) => n.props?.['data-testid'] === 'inline-run-done');
    assert.ok(doneEl, 'InlineRunDone renders');
    const buttons = withReturn.findAll((n) => n.type === 'button', doneEl);
    const backOrig = buttons.find((b) => harness.textOf(b).includes('回到原题'));
    const backList = buttons.find((b) => harness.textOf(b).includes('回到题目列表'));
    assert.ok(backOrig, '回到原题 button renders');
    assert.match(String(backOrig.props.className || ''), /\bsh-btn--primary\b/, '回到原题 is primary');
    assert.match(String(backList?.props.className || ''), /\bsh-btn--secondary\b/, 'secondary button demotes when returnTo is active');

    await withReturn.act(() => click(backOrig));
    assert.deepEqual(continued, [null], 'clicking 回到原题 invokes session.continueTo');
  } finally {
    withReturn.unmount();
  }

  const runNormal = {
    id: 'run-norm-1',
    complete: true,
    questions: 2,
    navigation: [{ answered: true, passed: true }, { answered: true, passed: true }],
    mastery: { before: { total: 2, mastered: 1, percent: 50 }, after: { total: 2, mastered: 2, percent: 100 } },
  };
  const withoutReturn = harness.mount(() => wrapProviders(
    h(InlineRun, {
      session: makeMinimalSession(runNormal),
      label: '本节 · 2 题',
      backLabel: '回到题目列表',
      onClose: () => closed.push('normal-close'),
    }),
  ));
  try {
    assert.match(withoutReturn.text(), /本节 · 2 题/);
    assert.doesNotMatch(withoutReturn.text(), /支线练习/);
    assert.match(withoutReturn.text(), /本组 50% → 100%/);
    const doneEl = withoutReturn.find((n) => n.props?.['data-testid'] === 'inline-run-done');
    const buttons = withoutReturn.findAll((n) => n.type === 'button', doneEl);
    assert.equal(buttons.some((b) => harness.textOf(b).includes('回到原题')), false, 'no 回到原题 button without returnTo');
    const backList = buttons.find((b) => harness.textOf(b).includes('回到题目列表'));
    assert.match(String(backList?.props.className || ''), /\bsh-btn--primary\b/, 'normal close action remains primary without returnTo');
  } finally {
    withoutReturn.unmount();
  }
});

test('W3-10: card flag is exposed in publicCard, preserved in StudyService runs, editable/clearable in FlagDialog, and highlighted in QuestionRun', async (t) => {
  const exposed = publicCard({ id: 'c1', kind: 'quiz', topic: 't', prompt: 'p', flag: 'Check distractor B', options: [] });
  assert.equal(exposed.flag, 'Check distractor B', 'publicCard exposes non-empty flag');
  const unflagged = publicCard({ id: 'c2', kind: 'quiz', topic: 't', prompt: 'p', options: [] });
  assert.equal('flag' in unflagged, false, 'publicCard omits flag when empty');

  // Real StudyService persistence across review.start & review.get (lib/study-state.js)
  const dir = await mkdtemp(join(tmpdir(), 'studyhub-w310-flag-'));
  let study;
  t.after(async () => {
    await study?.dispose?.();
    await rm(dir, { recursive: true, force: true });
  });
  study = new StudyService(dir);
  await study.call('deck.import', {
    text: JSON.stringify({
      title: 'Flags',
      cards: [{
        id: 'card-flag-1',
        kind: 'quiz',
        topic: 'Paging',
        prompt: 'What causes a page fault?',
        options: [
          { id: 'a', text: 'Valid bit is 0', correct: true, explanation: 'Unmapped page triggers fault.' },
          { id: 'b', text: 'TLB hit', correct: false, explanation: 'TLB hit is fast.' },
        ],
        answer: 'Valid bit is 0',
        explanation: 'Unmapped page triggers fault.',
      }],
    }),
  });
  const deck = (await study.store.read()).decks[0];
  const cardId = deck.cards[0].id;
  // Start the run BEFORE flagging so entry.card.flag is unset in the snapshot; review.get must project live entryMeta?.flag.
  const started = await study.call('review.start', { deckId: deck.id, mode: 'quiz' });
  assert.equal(started.card.flag, undefined, 'unflagged card starts without flag in review.start');
  await study.call('card.flag', { deckId: deck.id, cardId, reason: 'Check distractor B' });
  const fetched = await study.call('review.get', { runId: started.id });
  assert.equal(fetched.card.flag, 'Check distractor B', 'review.get projects live card flag onto an open run via entryMeta?.flag');
  await study.call('card.flag', { deckId: deck.id, cardId, reason: '' });
  const cleared = await study.call('review.get', { runId: started.id });
  assert.equal('flag' in cleared.card, false, 'clearing flag omits card.flag on the open run');

  // Interactive FlagDialog: prefilled, explicit 清除标记 clears flag, empty disables save, onUpdated fires
  const actCalls = [];
  const updated = [];
  let closed = 0;
  const notified = [];
  const dlgStudy = {
    act: (action, payload, after) => {
      actCalls.push({ action, payload });
      after?.({});
    },
    notify: (msg) => notified.push(msg),
    busy: false,
  };

  const flaggedDlg = await withBrowserGlobals(async () => {
    const dlg = harness.mount(() => wrapProviders(
      h(FlagDialog, {
        run: { deckId: deck.id, card: { id: cardId, flag: 'Check distractor B' } },
        onClose: () => { closed += 1; },
        onUpdated: (val) => updated.push(val),
      }),
      { study: dlgStudy },
    ));
    try {
      const textarea = dlg.find((n) => n.type === 'textarea');
      assert.equal(textarea?.props.value, 'Check distractor B', 'FlagDialog prefills existing flag');
      const clearBtn = dlg.findAll((n) => n.type === 'button').find((b) => harness.textOf(b).includes('清除标记'));
      assert.ok(clearBtn, 'explicit 清除标记 button renders for flagged card');

      // Clearing the textarea disables 保存标记
      await dlg.act(() => textarea.props.onChange({ target: { value: '   ' } }));
      const saveDisabled = dlg.findAll((n) => n.type === 'button').find((b) => harness.textOf(b).includes('保存标记'));
      assert.equal(saveDisabled?.props.disabled, true, 'save is disabled when reason is whitespace-only');

      // Clicking 清除标记 submits empty reason and notifies onUpdated('')
      const clearBtnNow = dlg.findAll((n) => n.type === 'button').find((b) => harness.textOf(b).includes('清除标记'));
      await dlg.act(() => click(clearBtnNow));
      assert.deepEqual(actCalls.at(-1), {
        action: 'card.flag',
        payload: { deckId: deck.id, cardId, reason: '' },
      });
      assert.deepEqual(updated, ['']);
      assert.equal(closed, 1);
      assert.match(String(notified.at(-1)), /已清除/);
    } finally {
      dlg.unmount();
    }

    // Unflagged FlagDialog: no 清除标记 button, save starts disabled until text entered
    const unflaggedDlg = harness.mount(() => wrapProviders(
      h(FlagDialog, {
        run: { deckId: deck.id, card: { id: cardId } },
        onClose: () => { closed += 1; },
        onUpdated: (val) => updated.push(val),
      }),
      { study: dlgStudy },
    ));
    try {
      const hasClear = unflaggedDlg.findAll((n) => n.type === 'button').some((b) => harness.textOf(b).includes('清除标记'));
      assert.equal(hasClear, false, 'unflagged card shows no 清除标记 button');
      const saveBtn = unflaggedDlg.findAll((n) => n.type === 'button').find((b) => harness.textOf(b).includes('保存标记'));
      assert.equal(saveBtn?.props.disabled, true, 'save button starts disabled when unflagged');
      const ta = unflaggedDlg.find((n) => n.type === 'textarea');
      await unflaggedDlg.act(() => ta.props.onChange({ target: { value: 'Needs source check' } }));
      const form = unflaggedDlg.find((n) => n.type === 'form');
      await unflaggedDlg.act(() => form.props.onSubmit(syntheticEvent()));
      assert.deepEqual(actCalls.at(-1), {
        action: 'card.flag',
        payload: { deckId: deck.id, cardId, reason: 'Needs source check' },
      });
      assert.equal(updated.at(-1), 'Needs source check');
    } finally {
      unflaggedDlg.unmount();
    }

    // QuestionRun flag button state: aria-pressed & 已标记：... tooltip
    const baseRun = {
      id: started.id,
      deckId: deck.id,
      mode: 'quiz',
      index: 0,
      total: 1,
      navigation: [{ answered: false }],
      card: {
        id: cardId,
        kind: 'quiz',
        topic: 'Paging',
        prompt: 'What causes a page fault?',
        options: [{ id: 'a', text: 'Valid bit is 0' }, { id: 'b', text: 'TLB hit' }],
        flag: 'Check distractor B',
      },
    };
    const qrFlagged = harness.mount(() => wrapProviders(
      h(QuestionRun, { session: makeMinimalSession(baseRun), data: { root: '/lib', sources: [], decks: [], notes: [] }, place: null }),
    ));
    try {
      const flagBtn = qrFlagged.find((n) => n.type === 'button' && n.props?.['aria-pressed'] === true && String(n.props?.['aria-label'] || '').includes('已标记'));
      assert.ok(flagBtn, 'flagged QuestionRun sets aria-pressed=true on flag button');
      assert.match(qrFlagged.text(), /已标记：Check distractor B/, 'tooltip shows existing flag text');
    } finally {
      qrFlagged.unmount();
    }

    const qrPlain = harness.mount(() => wrapProviders(
      h(QuestionRun, {
        session: makeMinimalSession({ ...baseRun, card: { ...baseRun.card, flag: undefined } }),
        data: { root: '/lib', sources: [], decks: [], notes: [] },
        place: null,
      }),
    ));
    try {
      const flagBtn = qrPlain.find((n) => n.type === 'button' && n.props?.['aria-pressed'] === false && String(n.props?.['aria-label'] || '') === '标记题目');
      assert.ok(flagBtn, 'unflagged QuestionRun sets aria-pressed=false on flag button');
      assert.doesNotMatch(qrPlain.text(), /已标记：/, 'unflagged QuestionRun omits 已标记 tooltip');
    } finally {
      qrPlain.unmount();
    }
    return true;
  });
  assert.equal(flaggedDlg, true);
});

test('W3-11: HandOff and desktop callers adapt copyLabel/copyLead/copyWhat and aria-label when hasChatHost is false', async () => {
  assert.equal(hostWords(false, '发给主会话'), '', 'a label naming chat falls back to empty when !hasChatHost');
  assert.equal(hostWords(false, '发给主会话讲', '复制讲解提示词'), '复制讲解提示词');
  assert.equal(hostWords(false, '讲解薄弱点：'), '讲解薄弱点：');
  assert.equal(hostWords(true, '发给主会话'), '发给主会话');

  const noChat = { host: { capabilities: { chat: false } } };
  const withChat = { host: { capabilities: { chat: true }, askInChat: noop } };

  await withBrowserGlobals(async () => {
    // 1. HandOff directly
    const hoDesktop = harness.mount(() => wrapProviders(
      h(HandOff, {
        id: 'method.missed',
        label: '带着错题回主会话',
        copyLabel: '复制错题讲解提示词',
        lead: '想先和主会话聊聊怎么学：',
        copyLead: '想先和 AI 聊聊怎么学：',
        what: '把错题发给主会话讲透',
        copyWhat: '复制错题提示词到外部 AI',
        input: {},
      }),
      { study: noChat },
    ));
    try {
      const txt = hoDesktop.text();
      assert.match(txt, /复制错题讲解提示词/);
      assert.match(txt, /想先和 AI 聊聊怎么学：/);
      assert.match(txt, /复制错题提示词到外部 AI/);
      assert.doesNotMatch(txt, /主会话/, 'HandOff leaks no 主会话 wording when !hasChatHost');
    } finally {
      hoDesktop.unmount();
    }

    const hoChat = harness.mount(() => wrapProviders(
      h(HandOff, {
        id: 'method.missed',
        label: '带着错题回主会话',
        copyLabel: '复制错题讲解提示词',
        lead: '想先和主会话聊聊怎么学：',
        copyLead: '想先和 AI 聊聊怎么学：',
        what: '把错题发给主会话讲透',
        copyWhat: '复制错题提示词到外部 AI',
        input: {},
      }),
      { study: withChat },
    ));
    try {
      const txt = hoChat.text();
      assert.match(txt, /带着错题回主会话/);
      assert.match(txt, /想先和主会话聊聊怎么学：/);
      assert.match(txt, /把错题发给主会话讲透/);
    } finally {
      hoChat.unmount();
    }

    // 2. Review completed summary caller (copyLabel="复制错题讲解提示词")
    const completedRun = {
      id: 'run-rev-1',
      deckId: 'd1',
      mode: 'quiz',
      complete: true,
      answered: 2,
      correct: 1,
      total: 2,
      navigation: [{ answered: true, passed: true }, { answered: true, passed: false }],
      missedCards: [{ deckId: 'd1', cardId: 'c2', topic: 'Cache', prompt: 'What is cache?' }],
    };
    const revDesktop = harness.mount(() => wrapProviders(
      h(Review, {
        session: makeMinimalSession(completedRun),
        data: { root: '/lib', sources: [], decks: [{ id: 'd1', title: 'OS', courses: ['OS'] }], courses: [], notes: [], contexts: ['bank', 'study'] },
        enterRun: noop,
      }),
      { study: noChat, app: { host: noChat.host } },
    ));
    try {
      const handoffBtn = revDesktop.find((n) => n.type === 'button' && n.props?.['data-hand-off'] === 'method.missed');
      assert.ok(handoffBtn, 'Review renders method.missed HandOff');
      assert.equal(harness.textOf(handoffBtn), '复制错题讲解提示词');
      assert.doesNotMatch(revDesktop.text(), /带着错题回主会话/);
    } finally {
      revDesktop.unmount();
    }

    // 2b. GuidedStudyWorkbench caller (copyLabel="复制错题讲解提示词")
    const guidedRun = {
      id: 'run-gs-1',
      deckId: 'd1',
      mode: 'quiz',
      index: 0,
      total: 1,
      card: {
        id: 'c2',
        kind: 'quiz',
        topic: 'Cache',
        prompt: 'What is cache?',
        options: [{ id: 'a', text: 'Fast memory' }, { id: 'b', text: 'Disk' }],
      },
      feedback: { correct: false, grade: 1, selected: ['b'] },
      solution: { answer: 'Fast memory', explanation: 'Cache is fast memory.' },
    };
    const guidedSession = { id: 'gs-1', course: 'OS', status: 'active', focus: { kind: 'card', id: 'c2' }, artifactRefs: [] };
    const gsDesktop = harness.mount(() => wrapProviders(
      h(GuidedStudyWorkbench, { session: guidedSession, run: guidedRun, host: noChat.host }),
      { study: noChat },
    ));
    try {
      const handoffBtn = gsDesktop.find((n) => n.type === 'button' && n.props?.['data-hand-off'] === 'method.missed');
      assert.ok(handoffBtn, 'GuidedStudyWorkbench renders method.missed HandOff for missed card');
      assert.equal(harness.textOf(handoffBtn), '复制错题讲解提示词');
      assert.doesNotMatch(gsDesktop.text(), /主会话/, 'GuidedStudyWorkbench leaks no 主会话 wording when !hasChatHost');
    } finally {
      gsDesktop.unmount();
    }

    const gsChat = harness.mount(() => wrapProviders(
      h(GuidedStudyWorkbench, { session: guidedSession, run: guidedRun, host: withChat.host }),
      { study: withChat },
    ));
    try {
      const handoffBtn = gsChat.find((n) => n.type === 'button' && n.props?.['data-hand-off'] === 'method.missed');
      assert.equal(harness.textOf(handoffBtn), '带着错题回主会话');
    } finally {
      gsChat.unmount();
    }

    // 3. ChapterHint caller (copyLabel="复制讲解提示词")
    const chDesktop = harness.mount(() => wrapProviders(
      h(ChapterHint, {
        run: { deckId: 'd1', card: { id: 'c1', prompt: 'P' } },
        sources: [],
        decks: [],
        cardPlace: { chapter: { title: '第一章 进程' } },
        onDismiss: noop,
        onDismissForever: noop,
      }),
      { study: noChat },
    ));
    try {
      assert.match(chDesktop.text(), /复制讲解提示词/);
      assert.doesNotMatch(chDesktop.text(), /主会话/);
    } finally {
      chDesktop.unmount();
    }

    // 4. MindMapPanel caller (copyLabel="复制导图细化提示词")
    const mapTree = { title: '第一章 进程', count: 1, truncated: false, children: [{ id: 'n1', title: '进程状态', depth: 1, children: [] }] };
    const mmDesktop = harness.mount(() => wrapProviders(
      h(MindMapPanel, { map: mapTree, document: 'OS.pdf', pages: { from: 1, to: 10 }, onJump: noop }),
      { study: noChat },
    ));
    try {
      const trigger = mmDesktop.find((n) => n.type === 'button' && harness.textOf(n).includes('思维导图'));
      assert.ok(trigger, 'MindMapPanel trigger renders');
      await mmDesktop.act(() => click(trigger));
      assert.match(mmDesktop.text(), /复制导图细化提示词/);
      assert.doesNotMatch(mmDesktop.text(), /主会话/);
    } finally {
      mmDesktop.unmount();
    }

    // 5. PlanSection caller (copyLead="再复制提示词去规划：")
    const psDesktop = harness.mount(() => wrapProviders(
      h(PlanSection, { plan: { status: 'no-exam', examDate: null, plan: null }, course: 'OS', windowDays: 7, open: false, onToggle: noop, onExamDate: noop }),
      { study: noChat },
    ));
    try {
      assert.match(psDesktop.text(), /再复制提示词去规划：/);
      assert.doesNotMatch(psDesktop.text(), /主会话/);
    } finally {
      psDesktop.unmount();
    }

    // 6. GenerationPath caller (copyLead="想先和 AI 聊聊怎么学：")
    const gpDesktop = harness.mount(() => wrapProviders(
      h(GenerationPath, {
        path: {
          available: true,
          indexed: true,
          steps: [{ id: 's1', order: 1, title: 'Ch1', pages: 10, chars: 3000, count: 5, included: true, optional: false, focus: '' }],
          ai: false,
          aiState: { phase: 'idle' },
          patch: noop,
          refine: noop,
          brief: () => ({}),
        },
        onUseStep: noop,
        onSettings: noop,
      }),
      { study: noChat },
    ));
    try {
      assert.match(gpDesktop.text(), /想先和 AI 聊聊怎么学：/);
      assert.doesNotMatch(gpDesktop.text(), /主会话/);
    } finally {
      gpDesktop.unmount();
    }

    // 7. CompactJobCard caller (aria-label="复制提示词：{title}")
    const failedJob = {
      id: 'job-fail-1',
      type: 'generation',
      status: 'failed',
      title: 'OS 题组',
      error: 'model timeout',
      course: 'OS',
      createdAt: '2026-10-01T08:00:00.000Z',
    };
    const cjcDesktop = harness.mount(() => wrapProviders(
      h(CompactJobCard, { job: failedJob }),
      { study: noChat, app: { host: noChat.host } },
    ));
    try {
      const handoffBtn = cjcDesktop.find((n) => n.type === 'button' && n.props?.['data-hand-off'] === 'job.failed');
      assert.ok(handoffBtn, 'CompactJobCard renders failed job HandOff');
      assert.match(String(handoffBtn.props['aria-label'] || ''), /^复制提示词：/);
      assert.doesNotMatch(String(handoffBtn.props['aria-label'] || ''), /主会话/);
    } finally {
      cjcDesktop.unmount();
    }

    const cjcChat = harness.mount(() => wrapProviders(
      h(CompactJobCard, { job: failedJob }),
      { study: withChat, app: { host: withChat.host } },
    ));
    try {
      const handoffBtn = cjcChat.find((n) => n.type === 'button' && n.props?.['data-hand-off'] === 'job.failed');
      assert.match(String(handoffBtn?.props['aria-label'] || ''), /^发给主会话：/);
    } finally {
      cjcChat.unmount();
    }

    // 8. BookMore caller (COPY_PROMPT_LABEL when !hasChatHost vs HAND_OFF_LABEL when hasChatHost)
    const bmDesktop = harness.mount(() => wrapProviders(
      h(BookMore, { onSelect: noop }),
      { study: noChat },
    ));
    try {
      const trigger = bmDesktop.find((n) => n.type === 'button' && n.props?.['aria-label'] === '更多');
      await bmDesktop.act(() => click(trigger));
      assert.match(bmDesktop.text(), /复制提示词/);
      assert.doesNotMatch(bmDesktop.text(), /发给主会话/);
    } finally {
      bmDesktop.unmount();
    }

    const bmChat = harness.mount(() => wrapProviders(
      h(BookMore, { onSelect: noop }),
      { study: withChat },
    ));
    try {
      const trigger = bmChat.find((n) => n.type === 'button' && n.props?.['aria-label'] === '更多');
      await bmChat.act(() => click(trigger));
      assert.match(bmChat.text(), /发给主会话/);
    } finally {
      bmChat.unmount();
    }
  });
});

test('W3-12: FirstRunLine sample tour button binds sampleBusy separately from global busy and use-tour guards re-entry', async () => {
  const line = firstRunLine({ root: '/lib', model: { ready: true, reason: 'ok', label: 'M' }, decks: [], sources: [], drafts: [], jobs: [] });
  const sample = { loaded: false };

  await withBrowserGlobals(async () => {
    // sampleBusy: true with global busy: false -> sample button shows spinner & aria-busy="true"
    const sampleSpinning = harness.mount(() => wrapProviders(
      h(FirstRunLine, { line, form: 'page', sample, sampleBusy: true, on: { startSample: noop, importFirst: noop } }),
      { study: { busy: false } },
    ));
    try {
      const sampleBtn = sampleSpinning.find((n) => n.type === 'button' && n.props?.['data-first-run'] === 'sample');
      assert.ok(sampleBtn, 'sample tour button renders');
      assert.equal(sampleBtn.props['aria-busy'], true, 'sampleBusy sets aria-busy on sample button');
      assert.equal(sampleBtn.props.disabled, true);
      assert.ok(sampleSpinning.find((n) => String(n.props?.className || '').includes('sh-spinner'), sampleBtn), 'sample button draws spinner while sampleBusy');
    } finally {
      sampleSpinning.unmount();
    }

    // sampleBusy: false with global busy: true -> sample button is locked (disabled) WITHOUT spinner or aria-busy
    const globalBusy = harness.mount(() => wrapProviders(
      h(FirstRunLine, { line, form: 'page', sample, sampleBusy: false, on: { startSample: noop, importFirst: noop } }),
      { study: { busy: true } },
    ));
    try {
      const sampleBtn = globalBusy.find((n) => n.type === 'button' && n.props?.['data-first-run'] === 'sample');
      assert.ok(sampleBtn, 'sample tour button renders under global busy');
      assert.equal(sampleBtn.props.disabled, true, 'global busy still locks sample button');
      assert.equal(sampleBtn.props['aria-busy'], undefined, 'global busy does not mark sample button aria-busy');
      assert.equal(globalBusy.find((n) => String(n.props?.className || '').includes('sh-spinner'), sampleBtn), null, 'global busy does not spin the sample button');
    } finally {
      globalBusy.unmount();
    }

    // PAGE_VIEWS.library wires sampleBusy: tour.sampleBusy || tour.sampleForTour independently of global busy
    const firstRunData = {
      root: '/lib-pv',
      model: { ready: true, reason: 'ok', label: 'M' },
      sample: { loaded: false },
      decks: [],
      sources: [],
      drafts: [],
      jobs: [],
      runs: [],
      courses: [],
      focus: { course: '', courses: [] },
      contexts: ['materials', 'bank', 'study', 'generation'],
      settings: {},
    };
    const makeLibraryApp = ({ sampleBusy = false, sampleForTour = false, coreBusy = false } = {}) => ({
      data: firstRunData,
      host: {},
      mode: 'full',
      core: { call: async () => ({}), act: async () => ({}), busy: coreBusy, notify: noop, setError: noop, refresh: async () => ({}) },
      lib: { gen: { kind: 'mixed', count: 10, difficulty: 'mixed', language: '中文', focus: '', role: '' } },
      connection: { binding: { root: '/lib-pv', effort: { current: '' } } },
      nav: { page: 'library', navigate: noop, show: { page: noop, task: noop } },
      learn: { clearPracticeStack: noop, rememberContext: noop, captureContext: noop, openLearningTarget: noop },
      intents: { startReview: noop, confirmStart: noop, openRun: noop, openDeck: noop, goGenerate: noop, revealHome: 0, setRevealHome: noop },
      drafts: { openDraft: noop, topUpDraft: noop },
      session: { run: null, enterRun: noop },
      dailyPlan: null,
      notebooks: { notebooks: [] },
      tour: {
        tourStep: null,
        lineLater: false,
        sampleBusy,
        sampleForTour,
        openFirstImport: noop,
        loadSampleAndTour: noop,
        hideWelcome: noop,
        startTour: noop,
        setRemovingSample: noop,
      },
      settingsEntry: { openSettings: noop, openModelSettings: noop },
      set: { setGen: noop, setBoardView: noop, setRemovingDeck: noop },
    });

    const pvSampleForTour = harness.mount(() => wrapProviders(
      h(PAGE_VIEWS.library),
      { study: { busy: false }, busy: false, app: makeLibraryApp({ sampleBusy: false, sampleForTour: true, coreBusy: false }) },
    ));
    try {
      const sampleBtn = pvSampleForTour.find((n) => n.type === 'button' && n.props?.['data-first-run'] === 'sample');
      assert.ok(sampleBtn, 'PAGE_VIEWS.library renders FirstRunLine sample button');
      assert.equal(sampleBtn.props['aria-busy'], true, 'tour.sampleForTour sets aria-busy via PAGE_VIEWS.library sampleBusy wiring');
      assert.ok(pvSampleForTour.find((n) => String(n.props?.className || '').includes('sh-spinner'), sampleBtn), 'tour.sampleForTour spins sample button');
    } finally {
      pvSampleForTour.unmount();
    }

    const pvSampleBusyOnly = harness.mount(() => wrapProviders(
      h(PAGE_VIEWS.library),
      { study: { busy: false }, busy: false, app: makeLibraryApp({ sampleBusy: true, sampleForTour: false, coreBusy: false }) },
    ));
    try {
      const sampleBtn = pvSampleBusyOnly.find((n) => n.type === 'button' && n.props?.['data-first-run'] === 'sample');
      assert.ok(sampleBtn, 'PAGE_VIEWS.library renders FirstRunLine sample button when sampleBusy is true');
      assert.equal(sampleBtn.props['aria-busy'], true, 'tour.sampleBusy sets aria-busy via PAGE_VIEWS.library sampleBusy wiring');
      assert.ok(pvSampleBusyOnly.find((n) => String(n.props?.className || '').includes('sh-spinner'), sampleBtn), 'tour.sampleBusy spins sample button');
    } finally {
      pvSampleBusyOnly.unmount();
    }

    const pvGlobalBusy = harness.mount(() => wrapProviders(
      h(PAGE_VIEWS.library),
      { study: { busy: true }, busy: true, app: makeLibraryApp({ sampleBusy: false, sampleForTour: false, coreBusy: true }) },
    ));
    try {
      const sampleBtn = pvGlobalBusy.find((n) => n.type === 'button' && n.props?.['data-first-run'] === 'sample');
      assert.ok(sampleBtn, 'PAGE_VIEWS.library renders sample button under global busy');
      assert.equal(sampleBtn.props.disabled, true, 'global busy locks sample button');
      assert.equal(sampleBtn.props['aria-busy'], undefined, 'global busy alone does not mark sample button aria-busy');
      assert.equal(pvGlobalBusy.find((n) => String(n.props?.className || '').includes('sh-spinner'), sampleBtn), null, 'global busy alone does not spin sample button');
    } finally {
      pvGlobalBusy.unmount();
    }

    // useTour re-entry guard: verify both sampleInFlightRef and sampleTourInFlightRef halves of loadSampleAndTour
    let resolveLoad;
    let refreshMode = 'immediate';
    let resolveTourRefresh;
    let tourRefreshStarted;
    let tourRefreshStartedPromise = null;
    const sampleLoadCalls = [];
    const sampleForTourHistory = [];
    const snapshot = {
      root: '/lib',
      model: { ready: true },
      sample: { loaded: false },
      decks: [],
      sources: [],
      drafts: [],
      jobs: [],
      runs: [],
      contexts: ['materials', 'bank', 'study'],
    };
    const dataRef = { current: snapshot };
    const tourHook = harness.mountHook(() => {
      const state = useTour({
        core: {
          call: (action, payload) => {
            if (action === 'sample.load') {
              sampleLoadCalls.push(payload);
              return new Promise((resolve) => { resolveLoad = resolve; });
            }
            return Promise.resolve({});
          },
          act: async () => ({}),
          setError: noop,
          notify: noop,
          refresh: async () => {
            if (refreshMode === 'defer-after-load') {
              // First refresh inside loadSample leaves sample.loaded false so tourAfterSample runs a follow-up refresh
              refreshMode = 'pause-in-tour-after-sample';
              return;
            }
            if (refreshMode === 'pause-in-tour-after-sample') {
              refreshMode = 'done';
              tourRefreshStarted?.();
              await new Promise((resolve) => { resolveTourRefresh = resolve; });
              dataRef.current = { ...dataRef.current, sample: { loaded: true } };
              return;
            }
            dataRef.current = { ...dataRef.current, sample: { loaded: true } };
          },
          refs: { dataRef },
        },
        lib: {
          set: { setModal: noop, setDraft: noop, setSelectedSources: noop, setSkeletonFocus: noop, setBoardView: noop },
        },
        nav: { page: 'library', navigate: noop, show: { page: noop } },
        session: { run: null, enterRun: noop, clearRun: noop },
        drafts: { openDraft: noop },
        intents: { goGenerate: noop, setGenSource: noop },
        data: snapshot,
        rootRef: { current: null },
        canChat: false,
      });
      sampleForTourHistory.push(state.sampleForTour);
      return state;
    });
    try {
      // Phase 1: Concurrent loadSampleOnly + loadSampleAndTour while sampleInFlightRef is active
      sampleForTourHistory.length = 0;
      const p1 = tourHook.current.loadSampleOnly();
      const p2 = tourHook.current.loadSampleOnly();
      const p3 = tourHook.current.loadSampleAndTour();
      // Synchronous rerender BEFORE microtasks catches transient setSampleForTour(true) if sampleInFlightRef guard is removed
      tourHook.rerender();
      assert.equal(sampleLoadCalls.length, 1, 're-entry guard invokes sample.load only once across concurrent calls');
      assert.equal(tourHook.current.sampleBusy, true, 'loadSampleOnly holds sampleBusy while sample.load is in flight');
      assert.equal(tourHook.current.sampleForTour, false, 'loadSampleAndTour checks sampleInFlightRef and does not flip sampleForTour while loadSampleOnly is in flight');
      assert.equal(sampleForTourHistory.includes(true), false, 'sampleForTour never transiently flips true while loadSampleOnly holds sampleInFlightRef');
      await tourHook.act(async () => { await p3; });
      resolveLoad({ ok: true });
      await tourHook.act(async () => { await Promise.all([p1, p2]); });
      assert.equal(tourHook.current.sampleBusy, false);

      // Phase 2: Concurrent loadSampleAndTour during both sample.load AND post-load tourAfterSample refresh
      sampleLoadCalls.length = 0;
      dataRef.current = { ...dataRef.current, sample: { loaded: false } };
      refreshMode = 'defer-after-load';
      tourRefreshStartedPromise = new Promise((resolve) => { tourRefreshStarted = resolve; });

      let t1;
      let t2;
      await tourHook.act(async () => {
        t1 = tourHook.current.loadSampleAndTour();
        t2 = tourHook.current.loadSampleAndTour();
        await t2;
      });
      assert.equal(sampleLoadCalls.length, 1, 'sampleTourInFlightRef guards concurrent loadSampleAndTour during sample.load');
      assert.equal(tourHook.current.sampleForTour, true, 'guarded re-entrant loadSampleAndTour does not prematurely clear sampleForTour');

      // Let loadSample finish (clearing sampleInFlightRef) while pausing inside tourAfterSample refresh
      await tourHook.act(async () => {
        resolveLoad({ ok: true });
        await tourRefreshStartedPromise;
      });
      assert.equal(tourHook.current.sampleBusy, false, 'loadSample has finished and cleared sampleInFlightRef');
      assert.equal(tourHook.current.sampleForTour, true, 'sampleTourInFlightRef stays active while tourAfterSample awaits snapshot refresh');

      // Re-enter loadSampleAndTour while ONLY sampleTourInFlightRef (not sampleInFlightRef) is active
      let t3;
      await tourHook.act(() => {
        t3 = tourHook.current.loadSampleAndTour();
      });
      assert.equal(sampleLoadCalls.length, 1, 'sampleTourInFlightRef blocks a second sample.load during tourAfterSample refresh');
      assert.equal(tourHook.current.sampleForTour, true, 'sampleTourInFlightRef re-entry does not clear sampleForTour before tour starts');

      await tourHook.act(async () => {
        await t3;
        resolveTourRefresh();
        await t1;
      });
      assert.equal(tourHook.current.sampleForTour, false);
      assert.equal(tourHook.current.sampleBusy, false);
    } finally {
      tourHook.unmount();
    }
  });
});

test('W3-13: CustomGate promotes whole-book action to primary and removes main-chat recommendation when canChat is false', async () => {
  const wholeClicks = [];
  const customClicks = [];

  await withBrowserGlobals(async () => {
    // Desktop / no-chat host (capabilities.chat === false)
    const desktopGate = harness.mount(() => wrapProviders(
      h(CustomGate, {
        kind: 'book',
        gate: { pages: 420 },
        scale: null,
        onCustom: () => customClicks.push('custom'),
        onWhole: () => wholeClicks.push('desktop-whole'),
        onClose: noop,
      }),
      { study: { host: { capabilities: { chat: false } } } },
    ));
    try {
      assert.match(desktopGate.text(), /确认整本生成复习全书？/, 'desktop title asks to confirm whole-book generation');
      assert.doesNotMatch(desktopGate.text(), /先深度定制这本书？|主会话/, 'no main-chat recommendation when canChat is false');
      assert.equal(desktopGate.find((n) => n.props?.['data-custom-gate-action'] === 'custom'), null, 'main-chat hand-off button disappears');
      const wholeBtn = desktopGate.find((n) => n.type === 'button' && n.props?.['data-custom-gate-action'] === 'whole');
      assert.ok(wholeBtn, 'whole-book button renders');
      assert.match(String(wholeBtn.props.className || ''), /\bsh-btn--primary\b/, 'whole-book button promotes to primary');
      await desktopGate.act(() => click(wholeBtn));
      assert.deepEqual(wholeClicks, ['desktop-whole']);
    } finally {
      desktopGate.unmount();
    }

    // Chat host (capabilities.chat !== false)
    const chatGate = harness.mount(() => wrapProviders(
      h(CustomGate, {
        kind: 'book',
        gate: { pages: 420 },
        scale: null,
        onCustom: () => customClicks.push('chat-custom'),
        onWhole: () => wholeClicks.push('chat-whole'),
        onClose: noop,
      }),
      { study: { host: { capabilities: { chat: true }, askInChat: noop } } },
    ));
    try {
      assert.match(chatGate.text(), /先深度定制这本书？/, 'chat host recommends custom book');
      const customBtn = chatGate.find((n) => n.type === 'button' && n.props?.['data-custom-gate-action'] === 'custom');
      const wholeBtn = chatGate.find((n) => n.type === 'button' && n.props?.['data-custom-gate-action'] === 'whole');
      assert.ok(customBtn, 'custom hand-off button renders when canChat is true');
      assert.match(String(customBtn.props.className || ''), /\bsh-btn--primary\b/, 'custom button is primary');
      assert.match(String(wholeBtn?.props.className || ''), /\bsh-btn--secondary\b/, 'whole-book button stays secondary when canChat is true');
      await chatGate.act(() => click(customBtn));
      assert.deepEqual(customClicks, ['chat-custom']);
    } finally {
      chatGate.unmount();
    }
  });
});
