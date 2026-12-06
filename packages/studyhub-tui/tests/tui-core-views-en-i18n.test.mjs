// #2300: Behavioral bilingual i18n regression tests for core TUI views, exam Markdown export, and shell actions.
// Exercises real Ink renders and real exported functions/factories in both `en` and `zh` (plus `asciiMode` true/false).
// Run: node --test tests/tui-core-views-en-i18n.test.mjs
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [
  { ReviewFeedbackHeader },
  { RetellModal },
  { buildWrongItemMarkdown },
  { ExamPrepView },
  { SkeletonView },
  { createDefaultShellActions },
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { getHub, dispatchToHub },
  { useMouseClickInputFallback },
] = await Promise.all([
  import('../src/views/review/ReviewFeedbackSections.tsx'),
  import('../src/views/review/RetellModal.tsx'),
  import('../src/views/exam/utils.ts'),
  import('../src/views/examprep/ExamPrepView.tsx'),
  import('../src/views/skeleton/SkeletonView.tsx'),
  import('../src/shell/actions.ts'),
  import('../src/state/store.ts'),
  import('../src/input/hooks.ts'),
  import('../src/input/dispatcher.ts'),
  import('../src/components/mouse.tsx'),
]);

const CJK_RE = /[\u4e00-\u9fff]/;

function KeyBridgeRoot({ width, height, children }) {
  useKeyDispatcherBridge();
  useMouseClickInputFallback(true);
  return React.createElement(Box, { width, height }, children);
}

function createHarness(element, { cols = 100, rows = 30 } = {}) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;

  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.getColorDepth = () => 1;

  let latest = '';
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim()) latest = plain;
  });

  const instance = render(
    React.createElement(KeyBridgeRoot, { width: cols, height: rows }, element),
    { stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true },
  );

  return {
    write: (data) => stdin.write(data),
    dispatchKey: (input, key = {}) => dispatchToHub(getHub(stdin), input, key),
    frame: () => latest,
    async waitFor(pred, timeoutMs = 4000, label = 'frame condition') {
      const start = performance.now();
      while (performance.now() - start < timeoutMs) {
        if (pred(latest)) return latest;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`Timed out waiting for ${label}. Last frame:\n${latest}`);
    },
    cleanup() {
      instance.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

function setPrefs({ language, asciiMode = false, snapshot = null, toasts = [] }) {
  useTuiStore.setState({
    preferences: { ...DEFAULT_PREFERENCES, language, asciiMode },
    snapshot,
    toasts,
  });
}

function makeHost(handlers = {}) {
  return {
    call: async (action, args = {}) => {
      const fn = handlers[action];
      if (fn) return fn(args);
      return { ok: true, value: {} };
    },
    subscribeEvents: () => () => {},
    getLibraryRoot: () => 'fake-root',
    getConfig: () => null,
  };
}

describe('#2300: ReviewFeedbackHeader AI grading error badge i18n', () => {
  for (const asciiMode of [false, true]) {
    const prefix = asciiMode ? '!' : '▲';

    test(`renders English grading error badge without CJK (asciiMode=${asciiMode})`, async (t) => {
      setPrefs({ language: 'en', asciiMode });
      const h = createHarness(
        React.createElement(ReviewFeedbackHeader, {
          innerW: 88,
          lang: 'en',
          asciiMode,
          isActive: true,
          gradingBusy: false,
          gradeError: 'No AI model configured',
          feedback: null,
          userAnswerText: '',
          canUndo: false,
          clozeBlankDiffs: [],
          activeRubric: null,
          gradeResult: null,
          canAckCorrection: false,
          revealed: false,
          referenceAnswer: '',
          activeTranslation: null,
        }),
        { cols: 96, rows: 12 },
      );
      t.after(() => h.cleanup());

      const frame = await h.waitFor((s) => s.includes('AI Grading Unavailable'), 3000, 'EN grading badge');
      assert.ok(frame.includes(`${prefix} AI Grading Unavailable`), `expected "${prefix} AI Grading Unavailable":\n${frame}`);
      assert.equal(CJK_RE.test(frame), false, `EN frame must not contain Chinese characters:\n${frame}`);
    });

    test(`preserves Chinese grading error badge (asciiMode=${asciiMode})`, async (t) => {
      setPrefs({ language: 'zh', asciiMode });
      const h = createHarness(
        React.createElement(ReviewFeedbackHeader, {
          innerW: 88,
          lang: 'zh',
          asciiMode,
          isActive: true,
          gradingBusy: false,
          gradeError: '未检测到可用 AI 模型',
          feedback: null,
          userAnswerText: '',
          canUndo: false,
          clozeBlankDiffs: [],
          activeRubric: null,
          gradeResult: null,
          canAckCorrection: false,
          revealed: false,
          referenceAnswer: '',
          activeTranslation: null,
        }),
        { cols: 96, rows: 12 },
      );
      t.after(() => h.cleanup());

      const frame = await h.waitFor((s) => s.includes('AI评分不可用'), 3000, 'ZH grading badge');
      assert.ok(frame.includes(`${prefix} AI评分不可用`), `expected "${prefix} AI评分不可用":\n${frame}`);
    });
  }
});

describe('#2300: RetellModal error badge i18n and model vs evaluation distinction', () => {
  const baseRun = {
    id: 'run-1',
    deckId: 'deck-1',
    card: {
      id: 'card-1',
      deckId: 'deck-1',
      kind: 'basic',
      type: 'basic',
      topic: 'Virtual Memory',
      prompt: 'Explain how page tables map virtual addresses to physical frames.',
    },
  };

  for (const [label, errorMsg, expectedEn, expectedZh] of [
    ['model unavailable', 'No AI model configured', 'Model Unavailable', '模型暂不可用'],
    ['non-model evaluation failure', 'Card not found in deck', 'Evaluation Unavailable', '评估暂不可用'],
  ]) {
    for (const asciiMode of [false, true]) {
      const prefix = asciiMode ? '!' : '▲';

      test(`EN ${label} renders "${prefix} ${expectedEn}" without CJK (asciiMode=${asciiMode})`, async (t) => {
        setPrefs({ language: 'en', asciiMode });
        const host = makeHost({
          'teach.retell': async () => ({ ok: false, error: { message: errorMsg } }),
        });
        const h = createHarness(
          React.createElement(RetellModal, {
            host,
            run: baseRun,
            lang: 'en',
            asciiMode,
            mathUnicode: !asciiMode,
            width: 96,
            height: 28,
            isActive: true,
            onClose: () => {},
          }),
          { cols: 98, rows: 30 },
        );
        t.after(() => h.cleanup());

        await h.waitFor((s) => s.includes('Explain the core idea'), 3000, 'RetellModal input ready');
        h.write('Page tables translate virtual pages to physical frames');
        await h.waitFor((s) => s.includes('54/4000'), 3000, 'RetellModal draft typed');
        h.write('\r');

        const frame = await h.waitFor((s) => s.includes(expectedEn), 3000, `EN ${label} badge`);
        assert.ok(frame.includes(`${prefix} ${expectedEn}`), `expected "${prefix} ${expectedEn}":\n${frame}`);
        assert.equal(CJK_RE.test(frame), false, `EN RetellModal error frame must not contain CJK:\n${frame}`);
      });

      test(`ZH ${label} renders "${prefix} ${expectedZh}" accurately (asciiMode=${asciiMode})`, async (t) => {
        setPrefs({ language: 'zh', asciiMode });
        const host = makeHost({
          'teach.retell': async () => ({ ok: false, error: { message: errorMsg } }),
        });
        const h = createHarness(
          React.createElement(RetellModal, {
            host,
            run: baseRun,
            lang: 'zh',
            asciiMode,
            mathUnicode: !asciiMode,
            width: 96,
            height: 28,
            isActive: true,
            onClose: () => {},
          }),
          { cols: 98, rows: 30 },
        );
        t.after(() => h.cleanup());

        await h.waitFor((s) => s.includes('用自己的话复述核心原理'), 3000, 'ZH RetellModal input ready');
        h.write('Page tables map virtual addresses');
        await h.waitFor((s) => s.includes('33/4000'), 3000, 'ZH RetellModal draft typed');
        h.write('\r');

        const frame = await h.waitFor((s) => s.includes(expectedZh), 3000, `ZH ${label} badge`);
        assert.ok(frame.includes(`${prefix} ${expectedZh}`), `expected "${prefix} ${expectedZh}":\n${frame}`);
      });
    }
  }
});

describe('#2300: buildWrongItemMarkdown option marks i18n', () => {
  const sampleItem = {
    cardId: 'c1',
    deckId: 'd1',
    topic: 'TCP',
    prompt: 'Which statements about TCP congestion control are true?',
    skipped: false,
    selected: ['a', 'c'],
    options: [
      { id: 'a', text: 'Slow start doubles cwnd each RTT', correct: true },
      { id: 'b', text: 'Fast retransmit triggers on 3 duplicate ACKs', correct: true },
      { id: 'c', text: 'TCP uses UDP checksums', correct: false },
      { id: 'd', text: 'Window size is fixed at 1 MSS', correct: false },
    ],
    explanation: 'Slow start and fast retransmit are core TCP mechanisms.',
  };

  test('renders all four option states in English with zero CJK leakage', () => {
    const md = buildWrongItemMarkdown(sampleItem, 'en');
    assert.ok(md.includes('✓ (Selected / Correct)'), `missing selected-correct EN mark:\n${md}`);
    assert.ok(md.includes('✓ (Correct Answer)'), `missing correct-answer EN mark:\n${md}`);
    assert.ok(md.includes('✗ (Your Choice)'), `missing wrong-choice EN mark:\n${md}`);
    assert.ok(md.includes('- **D.** Window size is fixed at 1 MSS — `·`'), `missing neutral unselected mark:\n${md}`);
    assert.equal(CJK_RE.test(md), false, `EN wrong-item Markdown must not contain CJK:\n${md}`);
  });

  test('preserves all four option states in Chinese', () => {
    const md = buildWrongItemMarkdown(sampleItem, 'zh');
    assert.ok(md.includes('✓ (已选/正确)'), `missing selected-correct ZH mark:\n${md}`);
    assert.ok(md.includes('✓ (正确答案)'), `missing correct-answer ZH mark:\n${md}`);
    assert.ok(md.includes('✗ (你的选择)'), `missing wrong-choice ZH mark:\n${md}`);
    assert.ok(md.includes('- **D.** Window size is fixed at 1 MSS — `·`'), `missing neutral unselected mark:\n${md}`);
  });
});

describe('#2300: ExamPrepView focus 0Q and crunch list Q/W tags i18n', () => {
  function makeExamPrepHost() {
    return makeHost({
      'course.focusProgress': async () => ({
        ok: true,
        value: {
          course: 'OS',
          total: 2,
          done: 1,
          weak: 0,
          none: 1,
          weakScope: [],
          topics: [
            { topic: 'Deadlocks', cards: 0, counts: {}, mastery: 0, status: 'none', weakCards: [] },
            { topic: 'Paging', cards: 4, counts: { mastered: 3 }, mastery: 0.75, status: 'done', weakCards: [] },
          ],
        },
      }),
      'book.crunch': async () => ({
        ok: true,
        value: {
          status: 'ok',
          course: 'OS',
          daysLeft: 5,
          points: [
            { id: 'pt-1', title: 'Page Replacement', questions: 5, weak: 2, due: 1, fresh: 0 },
            { id: 'pt-2', title: 'Disk Scheduling', questions: 3, weak: 0, due: 0, fresh: 1 },
          ],
        },
      }),
      'course.get': async () => ({ ok: true, value: { name: 'OS', focusTopics: ['Deadlocks', 'Paging'] } }),
      'course.plan': async () => ({ ok: false, error: { message: 'none' } }),
    });
  }

  const snap = { focus: { course: 'OS' }, courses: [{ name: 'OS' }], decks: [] };

  test('renders 0Q and 5Q/2W + 3Q in English with zero CJK leakage', async (t) => {
    setPrefs({ language: 'en', asciiMode: false, snapshot: snap });
    const h = createHarness(
      React.createElement(ExamPrepView, { host: makeExamPrepHost(), width: 100, height: 28, isActive: true }),
      { cols: 100, rows: 28 },
    );
    t.after(() => h.cleanup());

    const focusFrame = await h.waitFor((s) => s.includes('Deadlocks') && s.includes('0Q'), 4000, 'EN Focus 0Q');
    assert.ok(focusFrame.includes('[No Qs] 0Q'), `expected "[No Qs] 0Q" in Focus tab:\n${focusFrame}`);
    assert.equal(CJK_RE.test(focusFrame), false, `EN ExamPrep Focus tab must not contain CJK:\n${focusFrame}`);

    h.dispatchKey('2');
    const crunchFrame = await h.waitFor((s) => s.includes('Page Replacement') && s.includes('5Q/2W'), 4000, 'EN Crunch tags');
    assert.ok(crunchFrame.includes('5Q/2W'), `expected "5Q/2W" in Crunch tab:\n${crunchFrame}`);
    assert.ok(crunchFrame.includes('3Q'), `expected "3Q" for zero-weak point:\n${crunchFrame}`);
    assert.equal(CJK_RE.test(crunchFrame), false, `EN ExamPrep Crunch tab must not contain CJK:\n${crunchFrame}`);
  });

  test('preserves 0题 and 5题/2错 + 3题 in Chinese', async (t) => {
    setPrefs({ language: 'zh', asciiMode: false, snapshot: snap });
    const h = createHarness(
      React.createElement(ExamPrepView, { host: makeExamPrepHost(), width: 100, height: 28, isActive: true }),
      { cols: 100, rows: 28 },
    );
    t.after(() => h.cleanup());

    const focusFrame = await h.waitFor((s) => s.includes('Deadlocks') && s.includes('0题'), 4000, 'ZH Focus 0题');
    assert.ok(focusFrame.includes('[暂无题] 0题'), `expected "[暂无题] 0题" in Focus tab:\n${focusFrame}`);

    h.dispatchKey('2');
    const crunchFrame = await h.waitFor((s) => s.includes('Page Replacement') && s.includes('5题/2错'), 4000, 'ZH Crunch tags');
    assert.ok(crunchFrame.includes('5题/2错'), `expected "5题/2错" in Crunch tab:\n${crunchFrame}`);
    assert.ok(crunchFrame.includes('3题'), `expected "3题" for zero-weak point:\n${crunchFrame}`);
  });
});

describe('#2300: SkeletonView hierarchy tree node cardCount unit i18n', () => {
  function makeSkeletonHost() {
    return makeHost({
      'skeleton.list': async () => ({
        ok: true,
        value: { skeletons: [{ id: 'sk-1', title: 'OS Memory', nodes: 1, relations: 0 }] },
      }),
      'skeleton.topics': async () => ({ ok: true, value: { topics: [] } }),
      'course.focusProgress': async () => ({ ok: true, value: { topics: [] } }),
      'skeleton.get': async () => ({
        ok: true,
        value: {
          id: 'sk-1',
          title: 'OS Memory',
          scope: [],
          nodes: [
            {
              id: 'n-1',
              term: 'Paging',
              meaning: 'Fixed-size memory blocks',
              cards: [
                { deckId: 'd1', cardId: 'c1' },
                { deckId: 'd1', cardId: 'c2' },
              ],
            },
          ],
          relations: [],
        },
      }),
    });
  }

  const snap = {
    focus: { course: 'OS' },
    decks: [
      {
        id: 'd1',
        title: 'OS Deck',
        course: 'OS',
        cards: [
          { id: 'c1', topic: 'Paging', prompt: 'Q1', review: { repetitions: 3, interval_days: 30 } },
          { id: 'c2', topic: 'Paging', prompt: 'Q2', review: { repetitions: 3, interval_days: 30 } },
        ],
      },
    ],
    attempts: [],
    progress: {},
  };

  for (const asciiMode of [false, true]) {
    test(`renders tree node meta "2Q 100%" in English without CJK (asciiMode=${asciiMode})`, async (t) => {
      setPrefs({ language: 'en', asciiMode, snapshot: snap });
      const h = createHarness(
        React.createElement(SkeletonView, { host: makeSkeletonHost(), width: 100, height: 28, isActive: true }),
        { cols: 100, rows: 28 },
      );
      t.after(() => h.cleanup());

      const frame = await h.waitFor((s) => s.includes('Paging') && s.includes('2Q 100%'), 4000, 'EN Skeleton tree meta');
      const expectedIcon = asciiMode ? '*' : '★';
      assert.ok(frame.includes(`${expectedIcon} 2Q 100%`), `expected "${expectedIcon} 2Q 100%":\n${frame}`);
      assert.equal(CJK_RE.test(frame), false, `EN SkeletonView must not contain CJK:\n${frame}`);
    });
  }

  test('preserves tree node meta "2题 100%" in Chinese', async (t) => {
    setPrefs({ language: 'zh', asciiMode: false, snapshot: snap });
    const h = createHarness(
      React.createElement(SkeletonView, { host: makeSkeletonHost(), width: 100, height: 28, isActive: true }),
      { cols: 100, rows: 28 },
    );
    t.after(() => h.cleanup());

    const frame = await h.waitFor((s) => s.includes('Paging') && s.includes('2题 100%'), 4000, 'ZH Skeleton tree meta');
    assert.ok(frame.includes('★ 2题 100%'), `expected "★ 2题 100%":\n${frame}`);
  });
});

describe('#2300: createDefaultShellActions fallback error toasts i18n', () => {
  function lastErrorToast() {
    const toasts = useTuiStore.getState().toasts ?? [];
    const errors = toasts.filter((item) => item.tone === 'error');
    return errors.at(-1)?.text ?? '';
  }

  test('emits localized English fallbacks for all 4 failed actions when error.message is empty', async () => {
    setPrefs({ language: 'en' });
    const failingHost = makeHost({
      snapshot: async () => ({ ok: false, error: { message: '' } }),
      'sample.load': async () => ({ ok: false, error: { message: '   ' } }),
      'focus.set': async () => ({ ok: false }),
      'course.save': async () => ({ ok: false }),
    });
    const actions = createDefaultShellActions(failingHost, () => {});

    await actions.refresh();
    assert.equal(lastErrorToast(), 'Refresh failed');

    await actions.loadSample();
    assert.equal(lastErrorToast(), 'Failed to load sample course');

    await actions.setCourse('Algorithms');
    assert.equal(lastErrorToast(), 'Failed to switch course');

    await actions.createCourse('Networks');
    assert.equal(lastErrorToast(), 'Failed to create course');

    for (const toast of useTuiStore.getState().toasts ?? []) {
      assert.equal(CJK_RE.test(toast.text), false, `EN shell toast leaked CJK: ${toast.text}`);
    }
  });

  test('preserves Chinese fallbacks when language is zh and still surfaces explicit host error messages', async () => {
    setPrefs({ language: 'zh' });
    const failingHost = makeHost({
      snapshot: async () => ({ ok: false }),
      'sample.load': async () => ({ ok: false }),
      'focus.set': async () => ({ ok: false }),
      'course.save': async () => ({ ok: false }),
    });
    const actions = createDefaultShellActions(failingHost, () => {});

    await actions.refresh();
    assert.equal(lastErrorToast(), '刷新失败');

    await actions.loadSample();
    assert.equal(lastErrorToast(), '示例课程载入失败');

    await actions.setCourse('算法');
    assert.equal(lastErrorToast(), '切换课程失败');

    await actions.createCourse('计网');
    assert.equal(lastErrorToast(), '创建课程失败');

    // Explicit backend error message still takes precedence over fallback in both languages
    setPrefs({ language: 'en' });
    const explicitHost = makeHost({
      snapshot: async () => ({ ok: false, error: { message: 'Host timed out' } }),
    });
    await createDefaultShellActions(explicitHost, () => {}).refresh();
    assert.equal(lastErrorToast(), 'Host timed out');
  });
});
