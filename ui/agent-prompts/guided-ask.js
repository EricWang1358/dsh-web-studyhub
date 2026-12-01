import { getUiLanguage } from '../i18n.js';
import { say } from './say.js';
import { shortStem } from './guided-study.js';

/* 'guided.ask': 请教 on the 带学 page (ui/guided-study/GuidedStudyWorkbench.jsx) where the main chat's input box did not take the prompt: a host with no main
   chat (desktop: the copy goes to an outside AI, and deliverToChat adds how to run study.scene.get there), or a box that cannot be written. A box that can be
   gets buildAskTutorPrompt (./guided-study.js) as it is.
   input: { sessionId, runId, deckId, cardId, stem, answered, correct }. */

const ASK = '我在这道题卡住了，想请教一下思路。';
const NOT_ANSWERED = '状态：还没作答。';
const ANSWERED_RIGHT = '状态：已作答，答对了。';
const ANSWERED_WRONG = '状态：已作答，答错了。';
const ANSWERED = '状态：已作答。';
const READ = '做法：先用 study.scene.get {0} 读我的作答，再讲；不要直接告诉我答案。';
const IDS = '定位：sessionId={0} runId={1} deckId={2} cardId={3}。';

export function guidedAskPrompt({ sessionId = '', runId = '', deckId = '', cardId = '', stem = '', answered = false, correct = null } = {}, language = getUiLanguage()) {
  const state = !answered ? NOT_ANSWERED : correct === true ? ANSWERED_RIGHT : correct === false ? ANSWERED_WRONG : ANSWERED;
  return {
    ask: say(language, ASK),
    notes: [
      say(language, state),
      say(language, READ, [JSON.stringify({ sessionId: sessionId || '' })]),
      say(language, IDS, [sessionId, runId, deckId, cardId]),
    ],
    data: [['题目', shortStem(stem)]],
  };
}
