// Practising a card: the card has the whole screen (no page list, no box), key hints appear once,
// the six rating keys read as one row, and the mastery level is named in the reader's language.
// Rendered through the real AppShell + ReviewView, like tests/issue-1408-1415-practice-assistant-polish.test.mjs.
// node --test tests/practice-focus-layout.test.mjs
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [{ AppShell, shellLayout }, { ReviewView }, { useTuiStore, DEFAULT_PREFERENCES }, { FSRS_GRADES, cardLevelLabel, cardLevelTag }, { planRatingRow }] =
  await Promise.all([
    import('../src/shell/AppShell.tsx'),
    import('../src/views/review/ReviewView.tsx'),
    import('../src/state/store.ts'),
    import('../src/grade-scale.ts'),
    import('../src/views/review/ReviewCardChrome.tsx'),
  ]);

const FLASHCARD = { id: 'c1', kind: 'flashcard', topic: '进程', prompt: '进程和线程的区别是什么？', answer: '进程是资源分配单位。' };

function mount(card, { page = 'review', preferences = {}, columns = 120, runPatch = {}, noRun = false } = {}) {
  const state = { revealed: Boolean(card._revealed), feedback: card._feedback ?? null };
  const makeRun = () => ({
    id: 'run-focus',
    deckId: 'd-1',
    title: '测试题组',
    mode: 'flashcard',
    index: 0,
    total: 3,
    done: false,
    card,
    revealed: state.revealed,
    feedback: state.feedback,
    selected: null,
    position: { at: 1, total: 3 },
    ...runPatch,
  });
  const snapshot = {
    root: '/tmp/test-practice-focus',
    decks: [{ id: 'd-1', title: '测试题组', course: '计算机基础', cards: [card] }],
    courses: [{ id: 'course-1', name: '计算机基础' }],
    today: { due: 1, new: 0, weak: 0, done: 0 },
    progress: { 'd-1': { total: 1, due: 1, mastered: 0, learning: 0, new: 0, weak: 0 } },
    inbox: [],
  };
  const host = {
    mode: 'embedded',
    snapshot: async () => snapshot,
    call: async (name) => {
      if (name === 'review.reveal') state.revealed = true;
      if (noRun && name.startsWith('review.')) return { ok: false, error: { code: 'not-found', message: 'no round' } };
      if (name === 'review.start' || name === 'review.get' || name === 'review.reveal') return { ok: true, value: makeRun() };
      if (name === 'review.draft.save') return { ok: true, value: { ok: true } };
      return { ok: true, value: {} };
    },
    stream: async () => {
      throw new Error('stream unused');
    },
    close: async () => {},
  };
  useTuiStore.setState({
    preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false, ...preferences },
    snapshot,
    page,
    activeRunId: 'run-focus',
    navContext: { runId: 'run-focus' },
    coursePickerOpen: false,
    commandPaletteOpen: false,
    helpOpen: false,
    inboxOpen: false,
    quitConfirmOpen: false,
    assistantOpen: false,
    assistantFocused: false,
    showLaunchpad: false,
    inputCaptured: false,
    practiceStack: [],
    toasts: [],
  });

  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = 36;
  stdout.getColorDepth = () => 1;
  let latest = '';
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim()) latest = plain;
  });
  const renderPage = (id, viewProps) =>
    id === 'review' ? React.createElement(ReviewView, viewProps) : React.createElement('ink-text', null, `PAGE:${id}`);
  const inst = render(React.createElement(AppShell, { host, renderPage, onRefresh: async () => {}, onQuit: () => {} }), {
    stdout,
    stdin,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  });
  return {
    write: (s) => stdin.write(s),
    async waitFor(pred, label, timeoutMs = 4000) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (pred(latest)) return latest;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`waitFor(${label}) timed out. Last frame:\n${latest}`);
    },
    cleanup() {
      inst.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

/** The screen without the shell's top bar and footer rows. */
const bodyOf = (frame) => frame.split('\n').slice(1, -1).join('\n');

test('long multiple-choice feedback leaves one row between the response, reference answer, and explanation', async (t) => {
  const options = [
    { id: 'A', text: 'ArrayList 按数字下标读取很快，但在中间插入需要移动元素。', correct: true },
    { id: 'B', text: 'HashMap 按键查找条目，适合按姓名查询成绩。', correct: true },
  ];
  const explanation = '核心结论：根据读取方式选择容器。';
  for (const columns of [80, 120]) {
    await t.test(`${columns} columns`, async (t) => {
      const ui = mount({
        id: 'java-containers',
        kind: 'multiple',
        prompt: '以下关于容器的描述哪些正确？',
        options,
        _revealed: true,
        _feedback: { correct: true, selected: ['A', 'B'] },
      }, { columns, runPatch: { mode: 'path', solution: { options, explanation } } });
      t.after(() => ui.cleanup());

      const frame = await ui.waitFor((s) => s.includes(explanation), 'revealed choice feedback');
      const lines = bodyOf(frame).split('\n').map((line) => line.trim());
      const yours = lines.findIndex((line) => line.includes('你的作答:'));
      const reference = lines.findIndex((line) => line.includes('参考答案:'));
      const explanationStart = lines.indexOf(explanation);
      assert.ok(reference > yours + 2 && yours >= 0, frame);
      assert.ok(explanationStart > reference + 2, frame);
      for (const start of [reference, explanationStart]) {
        assert.equal(lines[start - 1], '', frame);
        assert.notEqual(lines[start - 2], '', frame);
      }
    });
  }
});

test('a card being practised has the whole screen: no page list beside it and no box around it', async (t) => {
  const ui = mount({ ...FLASHCARD });
  t.after(() => ui.cleanup());
  const frame = await ui.waitFor((s) => s.includes('进程和线程的区别是什么'), 'card face');
  const body = bodyOf(frame);
  assert.ok(!body.includes('错题本'), `the page list is still drawn beside the card:\n${frame}`);
  assert.ok(!/[╭╮╰╯│]/u.test(body), `the card is still inside a box:\n${frame}`);
  assert.match(body, /测试题组/u, 'the deck title stays on the header line');
  assert.match(body, /1\/3/u, 'the position in the round stays on the header line');
  assert.match(body, /闪卡 · 进程/u, 'the card kind and topic sit above the question');
});

test('the page list is drawn again on any page that is not a running practice', async (t) => {
  const ui = mount({ ...FLASHCARD }, { page: 'library' });
  t.after(() => ui.cleanup());
  const frame = await ui.waitFor((s) => s.includes('PAGE:library'), 'library page');
  assert.match(frame, /错题本/u);
});

test('key hints for a card appear once: in the footer, or in the card when the footer is switched off', async (t) => {
  const withFooter = mount({ ...FLASHCARD });
  // The footer takes the card's keys one render after the card itself is drawn, so wait for both.
  const frame = await withFooter.waitFor(
    (s) => s.includes('进程和线程的区别是什么') && /h\s+AI讲解/u.test(s),
    'card face with its keys listed in the footer',
  );
  withFooter.cleanup();
  assert.ok(!frame.includes('[h]讲解'), `the same keys are listed a second time inside the card:\n${frame}`);

  const noFooter = mount({ ...FLASHCARD }, { preferences: { showKeyHints: false } });
  t.after(() => noFooter.cleanup());
  const bare = await noFooter.waitFor((s) => s.includes('进程和线程的区别是什么'), 'card face without footer');
  assert.match(bare, /\[h\]讲解/u, 'with the footer off the card keeps its own key strip');
});

test('after the flip the answer and the six rating keys read as plain rows, and the footer uses the same word', async (t) => {
  const ui = mount({ ...FLASHCARD });
  t.after(() => ui.cleanup());
  await ui.waitFor((s) => s.includes('翻开答案'), 'flip prompt');
  ui.write(' ');
  const frame = await ui.waitFor(
    (s) => s.includes('参考答案') && /0-5\s+评分/u.test(s),
    'answer, with the footer naming the rating the same way',
  );
  assert.match(frame, /参考答案: 进程是资源分配单位。/u);
  assert.match(frame, /记得怎么样/u);
  // The words are the shared grade table's, never a second spelling of them.
  const row = FSRS_GRADES.map((g) => `${g.key} ${g.labelZh}`).join('\\s+');
  assert.match(frame, new RegExp(row, 'u'), `rating keys are not one plain row:\n${frame}`);
  assert.ok(!frame.includes('FSRS'), `the scheduling algorithm's name is shown to the learner:\n${frame}`);
});

test('the six rating keys stay on one line at 80 columns, in short words when the long ones do not fit', async (t) => {
  const ui = mount({ ...FLASHCARD }, { columns: 80 });
  t.after(() => ui.cleanup());
  await ui.waitFor((s) => s.includes('翻开答案'), 'flip prompt');
  ui.write(' ');
  const frame = await ui.waitFor((s) => s.includes('参考答案') && /记得怎么样/u.test(s), 'rating at 80 columns');
  const line = frame.split('\n').find((l) => l.includes(FSRS_GRADES[0].compactZh) || l.includes(FSRS_GRADES[0].labelZh));
  assert.ok(line, `the rating row is missing:\n${frame}`);
  for (const g of FSRS_GRADES) {
    assert.ok(line.includes(g.key) && (line.includes(g.labelZh) || line.includes(g.compactZh)), `grade ${g.key} is not on the row:\n${frame}`);
  }
});

test('planRatingRow picks the widest wording that fits and gives the next-review gaps only to a wide row', () => {
  const columnsOf = (text) => [...text].reduce((w, ch) => w + (/[⺀-鿿]/u.test(ch) ? 2 : 1), 0);
  const widthOf = (plan) =>
    plan.items.reduce((n, item) => n + item.key.length + (plan.spaced ? 1 : 0) + columnsOf(item.word), 0) + plan.columnGap * 5;
  const full = planRatingRow('zh', 100, false);
  assert.deepEqual(full.items.map((i) => i.word), FSRS_GRADES.map((g) => g.labelZh));
  const short = planRatingRow('zh', 50, false);
  assert.deepEqual(short.items.map((i) => i.word), FSRS_GRADES.map((g) => g.compactZh));
  for (const width of [50, 60, 70, 80, 100]) {
    assert.ok(widthOf(planRatingRow('zh', width, false)) <= width, `zh row overflows at ${width}`);
  }
  const withGaps = planRatingRow('zh', 140, false, (index) => `${index + 1}天`);
  assert.ok(withGaps.items.every((i) => i.gap), 'a wide row names when the card comes back');
  const noGaps = planRatingRow('zh', 90, false, (index) => `${index + 1}天`);
  assert.ok(noGaps.items.every((i) => !i.gap), 'a narrower row leaves the gaps out');
});

test('the mastery level after an answer is named in the reader language, not by its backend id', async (t) => {
  const ui = mount({ ...FLASHCARD, _revealed: true, _feedback: { correct: false, grade: 2, level: 'weak' } });
  t.after(() => ui.cleanup());
  const frame = await ui.waitFor((s) => s.includes('回答有误'), 'feedback line');
  assert.match(frame, new RegExp(`回答有误\\s+${cardLevelLabel('weak', 'zh')}`, 'u'));
  assert.ok(!/\bweak\b/u.test(frame), `the backend id is shown:\n${frame}`);
});

test('the formula-style label shows only for the non-default raw TeX view', async (t) => {
  const plain = mount({ ...FLASHCARD });
  const frame = await plain.waitFor((s) => s.includes('进程和线程的区别是什么'), 'card face');
  plain.cleanup();
  assert.ok(!bodyOf(frame).includes('Unicode'), `the default formula style is labelled on every card:\n${frame}`);

  const raw = mount({ ...FLASHCARD }, { preferences: { mathUnicode: false } });
  t.after(() => raw.cleanup());
  const rawFrame = await raw.waitFor((s) => s.includes('进程和线程的区别是什么'), 'card face, raw TeX');
  assert.match(bodyOf(rawFrame), /TeX Raw/u);
});

test('a practice page that is not showing a card keeps the page list, even with a remembered round id', async (t) => {
  // The store still names a round (activeRunId), but the round cannot be opened: the page shows its empty state.
  const ui = mount({ ...FLASHCARD }, { noRun: true });
  t.after(() => ui.cleanup());
  const frame = await ui.waitFor((s) => s.includes('错题本') && !s.includes('正在准备复习队列'), 'empty practice page with the page list');
  assert.ok(!frame.includes('进程和线程的区别是什么'), `a card is drawn although no round could be opened:\n${frame}`);
});

test('the way out of a round is named in the footer while the page list is hidden', async () => {
  for (const columns of [80, 120]) {
    const ui = mount({ ...FLASHCARD }, { columns });
    const frame = await ui.waitFor((s) => s.includes('翻开答案') && /h\s+AI讲解/u.test(s), `card face at ${columns}`);
    ui.cleanup();
    assert.match(frame.split('\n').at(-1), /Esc\s+返回/u, `no visible way back at ${columns} columns:\n${frame}`);
  }
});

test('a deck title cut by the state badges is written out in full under the header', async (t) => {
  const title = '操作系统原理期末复习';
  const ui = mount(
    { ...FLASHCARD, focus: true },
    { columns: 66, runPatch: { title, retry: true }, preferences: { mathUnicode: false } },
  );
  t.after(() => ui.cleanup());
  const frame = await ui.waitFor((s) => s.includes('翻开答案') && s.includes('TeX Raw'), 'card face with three badges');
  const [, header, underHeader] = frame.split('\n');
  assert.match(header, /再练.*重点.*TeX Raw.*1\/3/u, `badges or position are missing from the header:\n${frame}`);
  assert.ok(!header.includes(title), 'at this width the header cannot hold the whole title');
  assert.ok(underHeader.includes(title), `the cut title is not shown in full under the header:\n${frame}`);
});

test('on a wide terminal the AI explanation opens beside the card, as it did with the page list', async (t) => {
  const ui = mount({ ...FLASHCARD }, { columns: 140 });
  t.after(() => ui.cleanup());
  await ui.waitFor((s) => s.includes('翻开答案') && /h\s+AI讲解/u.test(s), 'card face');
  ui.write('h');
  const frame = await ui.waitFor((s) => s.includes('AI 帮我理解'), 'explanation drawer');
  assert.ok(frame.includes('进程和线程的区别是什么'), `the card is hidden although there is room for both:\n${frame}`);
});

test('shellLayout gives a running practice the page list width', () => {
  const normal = shellLayout(120, 36, { sidebarCollapsed: false, showKeyHints: true });
  const focus = shellLayout(120, 36, { sidebarCollapsed: false, showKeyHints: true, practiceFocus: true });
  assert.ok(normal.navW > 0);
  assert.equal(focus.navW, 0);
  assert.equal(focus.contentW, normal.contentW + normal.navW);
  assert.equal(focus.bodyH, normal.bodyH);
});

test('hiding the page list does not move the terminal sizes at which a panel opens beside the card', () => {
  for (const columns of [80, 100, 120, 130, 160]) {
    const opts = { sidebarCollapsed: false, showKeyHints: true };
    const normal = shellLayout(columns, 36, opts);
    const focus = shellLayout(columns, 36, { ...opts, practiceFocus: true });
    assert.equal(focus.splitBasisW, normal.splitBasisW, `split basis changed at ${columns} columns`);
    assert.equal(normal.splitBasisW, columns - normal.navW);
  }
});

test('at 120 columns the AI explanation still opens full width, not squeezed beside the card', async (t) => {
  const ui = mount({ ...FLASHCARD }, { columns: 120 });
  t.after(() => ui.cleanup());
  await ui.waitFor((s) => s.includes('翻开答案') && /h\s+AI讲解/u.test(s), 'card face');
  ui.write('h');
  const frame = await ui.waitFor((s) => s.includes('AI 帮我理解'), 'explanation drawer');
  assert.ok(
    !frame.includes('翻开答案'),
    `the card is still drawn next to the explanation, which leaves the explanation a narrow column:\n${frame}`,
  );
});

test('a mastery level has one name: the tags of the study map are built on the words the feedback line uses', () => {
  const levels = ['mastered', 'familiar', 'learning', 'weak', 'new'];
  for (const level of levels) {
    assert.equal(cardLevelTag(level, 'zh'), cardLevelLabel(level, 'zh'), `zh tag of ${level}`);
    assert.equal(cardLevelTag(level, 'en'), cardLevelLabel(level, 'en'), `en tag of ${level}`);
    assert.equal(cardLevelTag(level, 'zh', true).length, 1, `compact zh tag of ${level} is one character`);
    assert.equal(cardLevelTag(level, 'en', true).length, 1, `compact en tag of ${level} is one letter`);
  }
  // A level the backend does not name reads as a new card, as the study map has always shown it.
  assert.equal(cardLevelTag(undefined, 'zh'), cardLevelLabel('new', 'zh'));
  assert.equal(cardLevelTag('older-custom-level', 'en'), cardLevelTag('new', 'en'));
});
