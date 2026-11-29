import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAskTutorPrompt, applyAskTutorMessage } from '../ui/agent-prompts/guided-study.js';
import { loadInteractiveUi, click, textOf } from './helpers/react-harness.mjs';

test('buildAskTutorPrompt formats user message and context fence for main chat', () => {
  const promptZh = buildAskTutorPrompt({
    sessionId: 'sess-1',
    runId: 'run-1',
    deckId: 'deck-1',
    cardId: 'card-1',
    userMessage: '这道递归题终止条件怎么找？',
    language: 'zh',
  });

  assert.match(promptZh, /^这道递归题终止条件怎么找？/);
  assert.match(promptZh, /sessionId=sess-1 runId=run-1 deckId=deck-1 cardId=card-1/);
  assert.match(promptZh, /先用 study\.scene\.get \{"sessionId":"sess-1"\} 读我的作答/, 'says where to read the answer (#548)');
  assert.doesNotMatch(promptZh, /StudyHub Context/, 'no English machine tag in a Chinese message');

  // English fallback
  const promptEn = buildAskTutorPrompt({
    sessionId: 'sess-2',
    runId: 'run-2',
    deckId: 'deck-2',
    cardId: 'card-2',
    language: 'en',
  });

  assert.match(promptEn, /I'm stuck on this question/);
  assert.match(promptEn, /study\.scene\.get \{"sessionId":"sess-2"\}/);
  const withStem = buildAskTutorPrompt({ sessionId: 's', stem: '  二分查找  的循环\n不变式是什么？ ', answered: true, correct: false, language: 'zh' });
  assert.match(withStem, /题目：二分查找 的循环 不变式是什么？/, 'the stem, on one line');
  assert.match(withStem, /状态：已作答，答错了/);
  assert.match(buildAskTutorPrompt({ sessionId: 's', language: 'zh' }), /状态：还没作答/);
});

test('applyAskTutorMessage fills the main chat where it can, and otherwise copies nothing and claims nothing', async () => {
  let filledPrompt = null;
  const mockHost = {
    askInChat: async (text) => {
      filledPrompt = text;
      return 'filled';
    },
  };

  const res = await applyAskTutorMessage(mockHost, '请教思路');
  assert.equal(res.status, 'filled');
  assert.equal(filledPrompt, '请教思路');
  assert.match(res.message, /已填入主会话输入框/);

  // Anything else is left to the caller's one delivery: no input box, one that kept the learner's words, one that threw, a host with no main chat
  for (const host of [{}, { askInChat: () => false }, { askInChat: () => 'kept' }, { askInChat: () => { throw new Error('no box'); } },
    { capabilities: { chat: false }, askInChat: () => { throw new Error('a host with no main chat is not asked'); } }]) {
    assert.deepEqual(await applyAskTutorMessage(host, '请教思路'), { status: 'not_filled' });
  }
});

/* ── the button on the 带学 page: whatever the main chat does not take goes through the one delivery (ui/hand-off/use-hand-off.js deliverToChat) ─────── */

const ui = await loadInteractiveUi(`
  export { default as GuidedStudyWorkbench } from './ui/guided-study/GuidedStudyWorkbench.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { deliverToChat } from './ui/hand-off/use-hand-off.js';
  export { setUiLanguage, ui } from './ui/i18n.js';
`);

const DESKTOP = { capabilities: { edition: 'desktop', chat: false }, studyCliPath: 'C:/StudyHub/resources/study-cli.mjs', studyNodePath: 'C:/StudyHub/resources/node.exe' };
const session = { id: 'sess-9', courseId: 'CS101', status: 'active', goal: { title: 'Trees', checkItems: [] }, focus: { kind: 'card', id: 'c1' } };
const run = { id: 'run-9', deckId: 'deck-9', card: { id: 'c1', prompt: 'What is tree height?', kind: 'quiz' } };
const PROMPT = buildAskTutorPrompt({ sessionId: 'sess-9', runId: 'run-9', deckId: 'deck-9', cardId: 'c1', stem: 'What is tree height?', language: 'zh' });
const CLAIMS_COPIED = /已复制|Copied/;
/* The same question as the shared delivery lays it out ('guided.ask'): the learner's sentence first, the stem as data, how to read the answer, the ids. */
function assertAsksAbout(text, where) {
  assert.ok(text.startsWith('我在这道题卡住了，想请教一下思路。\n'), `${where}: the learner's sentence first`);
  assert.match(text, /data 题目\nWhat is tree height\?\n/, `${where}: the stem`);
  assert.match(text, /状态：还没作答。/, `${where}: the state`);
  assert.ok(text.includes('study.scene.get {"sessionId":"sess-9"}'), `${where}: how to read the answer`);
  assert.ok(text.includes('sessionId=sess-9 runId=run-9 deckId=deck-9 cardId=c1'), `${where}: the ids`);
}

/**
 * The workbench with the app's own wiring: services whose askInChat is deliverToChat on `host`, and a page that shows what onAskTutor hands it
 * (ui/app/page-views.jsx). Presses 请教 and -> { notices (as the one notice slot got them), sheets (full-text cards opened), written (clipboard texts) }.
 */
async function ask(host, { clipboardWorks = true, language = 'zh' } = {}) {
  const notices = [], sheets = [], written = [];
  const clipboard = { writeText: async (text) => { if (!clipboardWorks) throw new Error('refused'); written.push(text); } };
  const before = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: clipboard });
  ui.exports.setUiLanguage(language);
  const notify = (notice) => notices.push(notice);
  const services = { host, busy: false, call: async () => ({}), act: async () => undefined, notify,
    askInChat: (prompt) => ui.exports.deliverToChat({ host, prompt, notify, openSheet: (sheet) => sheets.push(sheet), clipboard,
      libraryRoot: 'D:/my-library', studyCliPath: host.studyCliPath || '', studyNodePath: host.studyNodePath || '' }) };
  const R = ui.React;
  const mounted = ui.mount(() => R.createElement(ui.exports.StudyServicesContext.Provider, { value: services },
    R.createElement(ui.exports.GuidedStudyWorkbench, { session, run, host, modelReady: true, onAskTutor: (result) => notify(result?.message || '') })));
  try {
    const labels = [ui.exports.ui('请教主会话'), ui.exports.ui('复制请教提示词')];
    const button = mounted.find((node) => node.type === 'button' && labels.some((label) => textOf(node).includes(label)));
    assert.ok(button, 'the 请教 button is on the page');
    await mounted.act(() => click(button));
    for (let i = 0; i < 10; i += 1) await new Promise((done) => setImmediate(done));
    return { notices, sheets, written };
  } finally {
    mounted.unmount();
    ui.exports.setUiLanguage('zh');
    if (before) Object.defineProperty(globalThis.navigator, 'clipboard', before); else delete globalThis.navigator.clipboard;
  }
}
const said = (notice) => (typeof notice === 'string' ? notice : `${notice?.title || ''} ${notice?.text || ''}`);

test('请教 on the desktop copies the prompt with the study-cli note, so the outside AI knows how to run study.scene.get', async () => {
  const { notices, sheets, written } = await ask(DESKTOP);
  assert.equal(written.length, 1, 'copied once');
  assertAsksAbout(written[0], 'desktop');
  assert.ok(written[0].includes('"C:/StudyHub/resources/node.exe" "C:/StudyHub/resources/study-cli.mjs" call <action>'), 'the command, with the bundled node');
  assert.ok(written[0].includes('--root "D:/my-library"'), 'on this library');
  assert.equal(sheets.length, 0);
  assert.equal(notices.at(-1)?.receipt, 'copied');
  assert.match(said(notices.at(-1)), /已复制提示词，可粘贴到任意 AI 对话/);
});

test('请教 with a refused clipboard says nothing was copied and shows the whole text, on both hosts', async () => {
  for (const [name, host] of [['desktop', DESKTOP], ['DSH without a composer', { askInChat: () => false }], ['DSH with the learner’s words in the box', { askInChat: () => 'kept' }]]) {
    for (const language of ['zh', 'en']) {
      const { notices, sheets } = await ask(host, { clipboardWorks: false, language });
      assert.equal(sheets.length, 1, `${name}/${language}: the full-text card opens`);
      assert.equal(sheets[0].mode, 'shown', `${name}/${language}`);
      assert.ok(sheets[0].text.includes('study.scene.get {"sessionId":"sess-9"}'), `${name}/${language}: the card holds the prompt`);
      if (language === 'zh') assertAsksAbout(sheets[0].text, name);
      assert.equal(sheets[0].text.includes('study-cli.mjs'), host === DESKTOP, `${name}/${language}`);
      for (const notice of notices) assert.doesNotMatch(said(notice), CLAIMS_COPIED, `${name}/${language}: nothing claims a copy`);
    }
  }
});

test('请教 where the main chat takes the prompt is as before: the same text in the box, the same line, nothing on the clipboard', async () => {
  const filled = [];
  const { notices, sheets, written } = await ask({ askInChat: (text) => { filled.push(text); return 'filled'; } });
  assert.deepEqual(filled, [PROMPT]);
  assert.deepEqual(notices, ['已填入主会话输入框，请确认后发送']);
  assert.equal(sheets.length + written.length, 0);
});

test('请教 in DSH when the box is not free: the shared receipt is what stays, and the box is never written over', async () => {
  const kept = await ask({ askInChat: () => 'kept' });
  assert.equal(kept.notices.at(-1)?.receipt, 'kept');
  assert.equal(kept.written.length, 1);
  assertAsksAbout(kept.written[0], 'DSH, kept');
  assert.doesNotMatch(kept.written[0], /study-cli/);
  const none = await ask({ askInChat: () => false });
  assert.equal(none.notices.at(-1)?.receipt, 'copied');
  assertAsksAbout(none.written[0], 'DSH, no input box');
});

