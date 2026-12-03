import test from 'node:test';
import assert from 'node:assert/strict';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

/* 模拟考试 交卷: the 还有 N 题未作答 question is asked only when N is more than 0. A full paper is handed in at once (the case paper
   does the same), and the time-limit auto-submit never asks. */

const run = (...keys) => ({ id: 'r1', total: keys.length, picks: keys.map(key => { const [deckId, cardId] = key.split(':'); return { deckId, cardId, selected: null }; }) });

test('the unanswered count follows the picks the learner holds, not the paper size alone', async () => {
  const { unansweredCount } = await loadUi("export * from './ui/exam/exam-written.js';");
  const paper = run('d:a', 'd:b', 'd:c');
  assert.equal(unansweredCount(paper, {}), 3, 'nothing picked: all of them');
  assert.equal(unansweredCount(paper, { 'd:a': ['x'] }), 2);
  assert.equal(unansweredCount(paper, { 'd:a': ['x'], 'd:b': ['y'], 'd:c': ['z'] }), 0, 'every question answered: none left');
  assert.equal(unansweredCount(paper, { 'd:a': ['x'], 'd:b': [], 'd:c': ['z'] }), 1, 'a multi-choice question whose ticks were all taken back is open again');
  assert.equal(unansweredCount(paper, { 'd:a': ['x'], 'd:b': ['y'], 'd:c': ['z'], 'other:q': ['k'] }), 0, 'a pick that is not on this paper does not count, and never makes the count negative');
  assert.equal(unansweredCount(paper, { 'd:a': ['x'], 'other:q': ['k'], 'other:r': ['k'] }), 2, 'nor does it hide an open question');
  assert.equal(unansweredCount({ total: 4 }, { 'd:a': ['x'] }), 3, 'a run without the pick list falls back to total minus answered');
  assert.equal(unansweredCount(null, {}), 0);
});

test('the same cards in two decks count as two questions', async () => {
  const { unansweredCount } = await loadUi("export * from './ui/exam/exam-written.js';");
  const paper = run('d1:q', 'd2:q');
  assert.equal(unansweredCount(paper, { 'd1:q': ['a'] }), 1);
});

test('交卷 asks only when something is unanswered, and submits directly when complete or expired', async () => {
  const ui = await loadInteractiveUi(`
    export { default as Exam } from './ui/Exam.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { Exam, StudyServicesContext, setUiLanguage } = ui.exports;
  const h = ui.React.createElement;
  const noop = () => {};

  const makeCard = (id, prompt) => ({
    id,
    kind: 'quiz',
    topic: 'OS',
    prompt,
    options: [
      { id: `${id}-a`, text: 'A' },
      { id: `${id}-b`, text: 'B' },
    ],
  });
  const makeReport = (runId, total) => ({
    runId,
    total,
    answered: total,
    correct: total,
    scorePct: 100,
    skipped: 0,
    wrong: 0,
    byTopic: [],
    byDeck: [],
    byKind: [],
    weakTopics: [],
    wrongCards: [],
    skippedCards: [],
    entries: [],
  });
  const baseData = {
    root: '/tmp/lib-exam-submit',
    decks: [{ id: 'd1', title: 'OS', count: 2, available: 2, examCount: 2, examQuizCount: 2 }],
    runs: [],
    focus: { course: '*', courses: [] },
  };

  async function mountExam({ run: activeRun, failFirstSubmit = false }) {
    const calls = [];
    let submitCount = 0;
    const call = async (action, args) => {
      calls.push({ action, args });
      if (action === 'review.get') return activeRun;
      if (action === 'exam.submit') {
        submitCount += 1;
        if (failFirstSubmit && submitCount === 1) throw new Error('network down');
        return makeReport(args.runId, activeRun.total);
      }
      return {};
    };
    const services = {
      call,
      act: async () => undefined,
      busy: false,
      notify: noop,
      askInChat: noop,
      host: {},
      openSettings: noop,
      navigate: noop,
      openModal: noop,
    };
    const mounted = ui.mount(() => h(
      StudyServicesContext.Provider,
      { value: services },
      h(Exam, { data: baseData, initialRunId: activeRun.id, onExit: noop }),
    ));
    await mounted.flush(6);
    return { mounted, calls };
  }

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    try {
      // (a) Unanswered > 0: clicking 交卷 opens confirmation dialog with unanswered count without submitting yet; confirming submits.
      const incompleteRun = {
        id: 'run-incomplete',
        mode: 'exam',
        title: 'Midterm',
        deckId: 'd1',
        index: 0,
        total: 2,
        startedAt: new Date(Date.now() - 1000).toISOString(),
        limitMs: 30 * 60 * 1000,
        card: makeCard('c1', 'Question 1'),
        picks: [
          { deckId: 'd1', cardId: 'c1', selected: ['c1-a'] },
          { deckId: 'd1', cardId: 'c2', selected: null },
        ],
      };
      const a = await mountExam({ run: incompleteRun });
      try {
        const submitBtn = a.mounted.find((node) => node.type === 'button' && a.mounted.text(node) === '交卷');
        assert.ok(submitBtn, 'renders 交卷 button');
        await a.mounted.act(() => click(submitBtn));
        await a.mounted.flush(4);
        assert.equal(a.calls.filter((c) => c.action === 'exam.submit').length, 0, 'does not submit before confirmation');
        const dialog = a.mounted.find((node) => node.props?.role === 'dialog');
        assert.ok(dialog, 'opens confirmation dialog when unanswered > 0');
        assert.match(a.mounted.text(dialog), /还有 1 题未作答/, 'shows exact unanswered count in confirmation dialog');

        const confirmBtn = a.mounted.find((node) => node.type === 'button' && a.mounted.text(node) === '仍然交卷', dialog);
        assert.ok(confirmBtn, 'confirmation dialog has 仍然交卷 button');
        await a.mounted.act(() => click(confirmBtn));
        await a.mounted.flush(6);
        assert.deepEqual(
          a.calls.filter((c) => c.action === 'exam.submit').map((c) => c.args),
          [{ runId: 'run-incomplete' }],
          'confirming submits the exam',
        );
      } finally {
        a.mounted.unmount();
      }

      // (b) All questions answered (unanswered === 0): clicking 交卷 submits directly without opening confirmation dialog.
      const completeRun = {
        id: 'run-complete',
        mode: 'exam',
        title: 'Midterm',
        deckId: 'd1',
        index: 0,
        total: 2,
        startedAt: new Date(Date.now() - 1000).toISOString(),
        limitMs: 30 * 60 * 1000,
        card: makeCard('c1', 'Question 1'),
        picks: [
          { deckId: 'd1', cardId: 'c1', selected: ['c1-a'] },
          { deckId: 'd1', cardId: 'c2', selected: ['c2-b'] },
        ],
      };
      const b = await mountExam({ run: completeRun });
      try {
        const submitBtn = b.mounted.find((node) => node.type === 'button' && b.mounted.text(node) === '交卷');
        assert.ok(submitBtn, 'renders 交卷 button for complete paper');
        await b.mounted.act(() => click(submitBtn));
        await b.mounted.flush(6);
        assert.equal(b.mounted.find((node) => node.props?.role === 'dialog'), null, 'does not open confirmation dialog when all questions are answered');
        assert.deepEqual(
          b.calls.filter((c) => c.action === 'exam.submit').map((c) => c.args),
          [{ runId: 'run-complete' }],
          'complete paper submits directly',
        );
      } finally {
        b.mounted.unmount();
      }

      // (c) Expired run with unanswered > 0: clicking 重试交卷 submits directly without opening confirmation dialog.
      const expiredRun = {
        id: 'run-expired',
        mode: 'exam',
        title: 'Timed',
        deckId: 'd1',
        index: 0,
        total: 2,
        startedAt: new Date(Date.now() - 120 * 1000).toISOString(),
        limitMs: 30 * 1000,
        card: makeCard('c1', 'Question 1'),
        picks: [
          { deckId: 'd1', cardId: 'c1', selected: ['c1-a'] },
          { deckId: 'd1', cardId: 'c2', selected: null },
        ],
      };
      const c = await mountExam({ run: expiredRun, failFirstSubmit: true });
      try {
        assert.equal(c.calls.filter((x) => x.action === 'exam.submit').length, 1, 'auto-submit ran once on expiry and failed');
        assert.equal(c.mounted.find((node) => node.props?.role === 'dialog'), null, 'no blanks dialog on expired run');
        const retryBtn = c.mounted.find((node) => node.type === 'button' && c.mounted.text(node) === '重试交卷');
        assert.ok(retryBtn, 'renders 重试交卷 when expired');
        await c.mounted.act(() => click(retryBtn));
        await c.mounted.flush(6);
        assert.equal(c.mounted.find((node) => node.props?.role === 'dialog'), null, 'expired retry does not open confirmation dialog even with unanswered questions');
        assert.deepEqual(
          c.calls.filter((x) => x.action === 'exam.submit').map((x) => x.args),
          [{ runId: 'run-expired' }, { runId: 'run-expired' }],
          'clicking 重试交卷 submits directly',
        );
      } finally {
        c.mounted.unmount();
      }
    } finally {
      setUiLanguage('zh');
    }
  });
});

test('firstUnansweredIndex returns the 0-based index of the first blank question or -1 when complete', async () => {
  const { firstUnansweredIndex } = await loadUi("export * from './ui/exam/exam-written.js';");
  const paper = run('d1:q1', 'd1:q2', 'd2:q1');
  assert.equal(firstUnansweredIndex(paper, {}), 0);
  assert.equal(firstUnansweredIndex(paper, { 'd1:q1': ['a'], 'd2:q1': ['b'] }), 1);
  assert.equal(firstUnansweredIndex(paper, { 'd1:q1': ['a'], 'd1:q2': [], 'd2:q1': ['b'] }), 1);
  assert.equal(firstUnansweredIndex(paper, { 'd1:q1': ['a'], 'd1:q2': ['c'], 'd2:q1': ['b'] }), -1);
  assert.equal(firstUnansweredIndex({}, {}), -1);
});
