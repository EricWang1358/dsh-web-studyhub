/* The three tools under a practice question (#950, #949): every sentence of the flow says where the result shows first, and only then that the 信箱 says when it
   is done. One wording per fact, the same in the form's note, the sentence after the submit, the tours and 找功能. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';
import { TOUR_STEPS, CORE_TOUR_LENGTH } from '../ui/tour/steps.js';
import { FINDER_ENTRIES } from '../ui/finder/entries.js';

const han = /[㐀-鿿]/;
const noop = () => {};
const step = (id) => TOUR_STEPS.find((entry) => entry.id === id);
const entry = (id) => FINDER_ENTRIES.find((item) => item.id === id);

/* The one wording of each fact (Chinese source text). */
const ASK_WHERE = '讲解会出现在这道题下面的问答里';
const DERIVE_WHERE = '新题会放进同一题组';
const FIX_WHERE = '直接改这张卡';
const INBOX_DONE = '完成时信箱会提醒你';
const FIX_UNDO = '在信箱里可以一步撤销';

const inOrder = (text, first, second, label) => {
  assert.ok(text.includes(first), `${label}: says ${first}`);
  assert.ok(text.includes(second), `${label}: says ${second}`);
  assert.ok(text.indexOf(first) < text.indexOf(second), `${label}: where the result shows comes before the 信箱`);
};

const makeStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

const interactive = await loadInteractiveUi(`
  export { default as QuestionRun } from './ui/review/QuestionRun.jsx';
  export { useReviewSession } from './ui/review/useReviewSession.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { ui, uiCatalogue, setUiLanguage } from './ui/i18n.js';
`);
const hi = interactive.React.createElement;
const { ui, uiCatalogue, setUiLanguage } = interactive.exports;

/** Mount a live QuestionRun wired to useReviewSession so we can open assist forms and submit them in `zh` or `en`. */
async function withLiveQuestionRun({ lang = 'zh', canChat = true } = {}, fn) {
  interactive.exports.setUiLanguage(lang);
  const prevLocalStorage = globalThis.localStorage;
  globalThis.localStorage = makeStorage();

  const notices = [];
  const assistCalls = [];
  const sampleRun = {
    id: 'run-1',
    deckId: 'deck-1',
    index: 0,
    total: 1,
    mode: 'path',
    revealed: false,
    card: {
      id: 'card-1',
      kind: 'quiz',
      topic: 'Concurrency',
      prompt: 'What prevents race conditions?',
      options: [{ id: 'a', text: 'Mutex' }, { id: 'b', text: 'Busy wait' }],
    },
  };
  const data = {
    root: '/lib-wording',
    sources: [],
    decks: [{ id: 'deck-1', title: 'OS Deck', course: 'OS' }],
    courses: [],
    focus: { course: 'OS', courses: [{ name: 'OS' }] },
    settings: {},
    modelReady: true,
    assist: [],
  };
  const dataRef = { current: data };
  const host = canChat ? { askInChat: noop } : { capabilities: { chat: false } };
  const call = async (action, args) => {
    if (action === 'assist.start') {
      assistCalls.push(args);
      return { ok: true, id: `assist-${assistCalls.length}` };
    }
    if (action === 'card.place') return { leaf: null };
    if (action === 'course.rules') return { rules: [] };
    if (action === 'coach.terms') return { terms: [] };
    return {};
  };
  const core = {
    call,
    act: async () => ({}),
    busy: false,
    notify: (msg) => notices.push(typeof msg === 'string' ? msg : msg?.text || ''),
    setError: noop,
    refresh: async () => dataRef.current,
    refs: { dataRef, bindingRoot: { current: null } },
  };
  const studyServices = {
    call,
    act: core.act,
    busy: false,
    notify: core.notify,
    askInChat: canChat ? noop : undefined,
    host,
    openSettings: noop,
    navigate: noop,
    openModal: noop,
  };

  function Harness() {
    const session = interactive.exports.useReviewSession({
      core,
      nav: { page: 'review', setPage: noop, show: { exam: noop } },
      modalOpen: false,
      host,
      rootRef: { current: null },
      late: { current: {} },
    });
    const enteredRef = interactive.React.useRef(false);
    interactive.React.useEffect(() => {
      if (enteredRef.current) return;
      enteredRef.current = true;
      session.enterRun(sampleRun);
    }, [session]);
    if (!session.run) return null;
    return hi(
      interactive.exports.StudyServicesContext.Provider,
      { value: studyServices },
      hi(
        interactive.exports.AppContext.Provider,
        { value: { data, host, canChat, core } },
        hi(interactive.exports.QuestionRun, {
          session,
          data,
          links: {},
          context: {},
          place: null,
        }),
      ),
    );
  }

  try {
    await withBrowserGlobals(async () => {
      const mounted = interactive.mount(() => hi(Harness));
      try {
        await mounted.flush(4);
        const clickBtn = async (selectorPred) => {
          const btn = mounted.find((n) => n.type === 'button' && selectorPred(n));
          assert.ok(btn, 'expected toolbar button to be mounted');
          await mounted.act(() => btn.props.onClick({ preventDefault: noop, stopPropagation: noop }));
        };
        const submitForm = async (text) => {
          const textarea = mounted.find((n) => n.type === 'textarea' && String(n.props?.className || '').includes('assist-form__input'));
          assert.ok(textarea, 'assist form textarea is mounted');
          await mounted.act(() => textarea.props.onChange({ target: { value: text } }));
          const form = mounted.find((n) => n.type === 'form' && String(n.props?.className || '').includes('assist-form'));
          assert.ok(form, 'assist form is mounted');
          await mounted.act(() => form.props.onSubmit({ preventDefault: noop }));
        };
        const openDerive = async () => {
          const menu = mounted.find((n) => typeof n.props?.onSelect === 'function' && Array.isArray(n.props?.items) && n.props.items.some((i) => i.id === 'derive'));
          assert.ok(menu, 'ReviewToolbar More menu has derive item');
          await mounted.act(() => menu.props.onSelect('derive'));
        };
        const assistFormNode = () => {
          const form = mounted.find((n) => n.type === 'form' && String(n.props?.className || '').includes('assist-form'));
          assert.ok(form, 'assist form is mounted');
          return form;
        };
        const formText = () => textOf(assistFormNode());
        await fn({ mounted, notices, assistCalls, clickBtn, submitForm, openDerive, assistFormNode, formText });
      } finally {
        mounted.unmount();
      }
    });
  } finally {
    globalThis.localStorage = prevLocalStorage;
    interactive.exports.setUiLanguage('zh');
  }
}

test('the 帮我弄懂 form note, the sentence after submitting, the full tour and 找功能 all say the explanation is under the question, then that the 信箱 says when', async () => {
  await withLiveQuestionRun({ lang: 'zh', canChat: true }, async ({ mounted, notices, clickBtn, submitForm, assistFormNode }) => {
    await clickBtn((n) => n.props?.['data-tour'] === 'review-help');
    const noteNode = mounted.find((n) => n.type === 'p' && String(n.props?.className || '').includes('muted small'), assistFormNode());
    assert.ok(noteNode, 'form note paragraph rendered');
    const note = textOf(noteNode);
    assert.equal(note, '提交后才启动后台助教。讲解会出现在这道题下面的问答里，完成时信箱会提醒你；做题和主会话可以继续。');
    inOrder(note, ASK_WHERE, INBOX_DONE, 'form note');

    await submitForm('为什么需要互斥锁？');
    const notified = notices.at(-1);
    assert.equal(notified, '后台助教正在解答。讲解会出现在这道题下面的问答里，完成时信箱会提醒你。');
    inOrder(notified, ASK_WHERE, INBOX_DONE, 'after submit');
  });

  // Chatless host also omits 主会话 in the form note
  await withLiveQuestionRun({ lang: 'zh', canChat: false }, async ({ mounted, clickBtn, assistFormNode }) => {
    await clickBtn((n) => n.props?.['data-tour'] === 'review-help');
    const noteNode = mounted.find((n) => n.type === 'p' && String(n.props?.className || '').includes('muted small'), assistFormNode());
    assert.equal(textOf(noteNode), '提交后才启动后台助教。讲解会出现在这道题下面的问答里，完成时信箱会提醒你；做题可以继续。');
  });

  inOrder(step('help').body, ASK_WHERE, INBOX_DONE, 'full tour help step');
  inOrder(entry('help-me-understand').what, ASK_WHERE, INBOX_DONE, '找功能: 帮我弄懂');
});

test('出前置题: the new question goes into the same deck, then the 信箱 says when (after submitting, the tour, 找功能)', async () => {
  await withLiveQuestionRun({ lang: 'zh', canChat: true }, async ({ notices, openDerive, submitForm, formText }) => {
    await openDerive();
    assert.ok(formText().includes('放进同一题组'), 'derive form says new question goes in same deck');
    await submitForm('什么是临界区');
    const notified = notices.at(-1);
    assert.equal(notified, '后台助教正在出题。新题会放进同一题组，完成时信箱会提醒你。');
    inOrder(notified, DERIVE_WHERE, INBOX_DONE, 'after submit');
  });

  const derive = entry('derive-prerequisite');
  assert.ok(derive, 'the finder has an entry for 出前置题 (there was none)');
  assert.deepEqual(derive.path, ['练习', '题目下方', '更多', '出前置题…']);
  assert.deepEqual(derive.anchors, ['review-more']);
  inOrder(derive.what, '同一题组', INBOX_DONE, '找功能: 出前置题');
  assert.ok(derive.what.includes('出成前置题'), 'and where the other way in is: under a saved answer');
});

test('修题: this card is changed in place and the 信箱 holds the undo (the form, after submitting, the tour, 找功能)', async () => {
  await withLiveQuestionRun({ lang: 'zh', canChat: true }, async ({ mounted, notices, clickBtn, submitForm }) => {
    await clickBtn((n) => n.props?.['data-tour'] === 'review-improve');
    const fieldLabel = mounted.find((n) => n.type === 'label' && String(n.props?.className || '').includes('assist-form__field'));
    assert.ok(fieldLabel, 'improve form label rendered');
    assert.ok(textOf(fieldLabel).includes('这道题哪里不好？后台助教会直接改这张卡，改完可在信箱里一步撤销'), 'the label above the box');

    await submitForm('选项 A 与 B 重复');
    const notified = notices.at(-1);
    assert.equal(notified, '后台助教正在改这道题，会直接改这张卡。完成时信箱会提醒你，在信箱里可以一步撤销。');
    inOrder(notified, FIX_WHERE, INBOX_DONE, 'after submit');
    assert.ok(notified.includes(FIX_UNDO));
  });

  inOrder(entry('fix-question').what, FIX_WHERE, INBOX_DONE, '找功能: 修题');
  assert.ok(entry('fix-question').what.includes(FIX_UNDO));
  assert.ok(step('help').body.includes('「修题」'), 'the full tour names 修题');
});

test('no sentence of this flow still says the result "goes to" the 信箱 first', async () => {
  const collected = [];
  await withLiveQuestionRun({ lang: 'zh', canChat: true }, async ({ notices, clickBtn, submitForm, openDerive, formText }) => {
    await clickBtn((n) => n.props?.['data-tour'] === 'review-help');
    collected.push(['QuestionRun ask form', formText()]);
    await submitForm('q1');
    await openDerive();
    collected.push(['QuestionRun derive form', formText()]);
    await submitForm('q2');
    await clickBtn((n) => n.props?.['data-tour'] === 'review-improve');
    collected.push(['QuestionRun improve form', formText()]);
    await submitForm('q3');
    for (const notice of notices) collected.push(['useReviewSession notice', notice]);
  });
  for (const s of TOUR_STEPS) {
    collected.push([`TOUR_STEPS:${s.id}`, [s.title, s.body, s.fullBody].filter(Boolean).join('\n')]);
  }
  for (const [sourceLabel, text] of collected) {
    assert.doesNotMatch(text, /(送进|进|投递到)信箱/, `${sourceLabel}: ${text.match(/.{0,12}(送进|进|投递到)信箱.{0,6}/)?.[0]}`);
  }
  for (const id of ['help-me-understand', 'fix-question', 'derive-prerequisite']) {
    assert.doesNotMatch(entry(id).what, /(送进|进|投递到)信箱/, id);
  }
  // 信箱's own finder entry no longer says everything is "delivered" there: the explanations, new questions and edits are where they belong.
  assert.doesNotMatch(entry('mailbox').what, /都投递到信箱/);
  assert.match(entry('mailbox').what, /完成时/);
});

test('the short tour names the three tools under the question in its practice step and keeps its seven steps; the full tour says where each is', () => {
  const practice = step('practice').body;
  for (const word of ['「帮我弄懂」', '「修题」', '「出前置题…」', '「更多」']) assert.ok(practice.includes(word), `practice step: ${word}`);
  assert.ok(practice.includes('这道题下面'), 'the explanation is under the question');
  assert.ok(practice.indexOf('试着答一题吧') > practice.indexOf('「修题」'), 'still ends on the invitation to answer one');
  assert.equal(CORE_TOUR_LENGTH, 7, 'one more sentence, not one more step');
  const help = step('help').body;
  for (const word of ['「修题」', '「更多」', '「出前置题…」', '「出成前置题」']) assert.ok(help.includes(word), `help step: ${word}`);
});

test('every new or changed sentence has its English, and the English has no Chinese', async () => {
  const zhTexts = new Set([
    step('practice').body,
    step('help').body,
    entry('help-me-understand').what,
    entry('fix-question').what,
    entry('derive-prerequisite').what,
    entry('mailbox').what,
    entry('derive-prerequisite').title,
    entry('derive-prerequisite').path.at(-1),
    '没懂？点「帮我弄懂」，讲解会直接出现在这道题下面。',
    '觉得题目有问题？点「修题」，助教直接改这张卡，改完在信箱里能一步撤销。',
    '基础不牢？点「出成前置题」，在同一题组里补一道更基础的题，练完再回到这道题。',
  ]);

  // Capture rendered Chinese copy & notices from QuestionRun + useReviewSession
  await withLiveQuestionRun({ lang: 'zh', canChat: true }, async ({ mounted, notices, clickBtn, submitForm, openDerive, assistFormNode }) => {
    await clickBtn((n) => n.props?.['data-tour'] === 'review-help');
    zhTexts.add(textOf(mounted.find((n) => n.type === 'p' && String(n.props?.className || '').includes('muted small'), assistFormNode())));
    await submitForm('why?');

    await openDerive();
    zhTexts.add(textOf(mounted.find((n) => n.type === 'label' && String(n.props?.className || '').includes('assist-form__field'), assistFormNode())));
    await submitForm('prereq');

    await clickBtn((n) => n.props?.['data-tour'] === 'review-improve');
    const improveLabel = mounted.find((n) => n.type === 'label' && String(n.props?.className || '').includes('assist-form__field'), assistFormNode());
    zhTexts.add(textOf(improveLabel));
    await submitForm('fix');

    for (const notice of notices) zhTexts.add(notice);
  });

  await withLiveQuestionRun({ lang: 'zh', canChat: false }, async ({ mounted, clickBtn, assistFormNode }) => {
    await clickBtn((n) => n.props?.['data-tour'] === 'review-help');
    zhTexts.add(textOf(mounted.find((n) => n.type === 'p' && String(n.props?.className || '').includes('muted small'), assistFormNode())));
  });

  const catalogue = uiCatalogue();
  assert.ok(zhTexts.size >= 14);
  for (const text of zhTexts) {
    assert.ok(catalogue[text], `no English for: ${text}`);
    assert.doesNotMatch(catalogue[text], han, `Chinese left in the English of: ${text}`);
  }

  // Also verify live QuestionRun + useReviewSession in English renders zero stray Han characters
  await withLiveQuestionRun({ lang: 'en', canChat: true }, async ({ notices, clickBtn, submitForm, openDerive, formText }) => {
    await clickBtn((n) => n.props?.['data-tour'] === 'review-help');
    assert.doesNotMatch(formText(), han, 'English ask form has no Han characters');
    await submitForm('Why is a mutex needed?');

    await openDerive();
    assert.doesNotMatch(formText(), han, 'English derive form has no Han characters');
    await submitForm('Critical section');

    await clickBtn((n) => n.props?.['data-tour'] === 'review-improve');
    assert.doesNotMatch(formText(), han, 'English improve form has no Han characters');
    await submitForm('Option A duplicates B');

    assert.equal(notices.length, 3);
    for (const notice of notices) {
      assert.ok(notice.length > 0);
      assert.doesNotMatch(notice, han, `English notice has no Han characters: ${notice}`);
    }
  });

  setUiLanguage('en');
  try {
    for (const id of ['help-me-understand', 'fix-question', 'derive-prerequisite', 'mailbox']) {
      assert.doesNotMatch(ui(entry(id).what), han, `English finder entry ${id} has no Han characters`);
    }
  } finally {
    setUiLanguage('zh');
  }
});
