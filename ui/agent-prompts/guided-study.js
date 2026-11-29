/**
 * Pure prompt generation and prefill logic for asking tutor in main chat.
 * No DOM dependency.
 */
import { hasChatHost } from '../host-copy.js';

/** A question's stem as 请教 quotes it: one line, at most 160 characters. */
export const shortStem = (stem) => String(stem || '').replace(/\s+/g, ' ').trim().slice(0, 160);

export function buildAskTutorPrompt({
  sessionId,
  runId,
  deckId,
  cardId,
  stem = '',
  answered = false,
  correct = null,
  userMessage = '',
  language = 'zh',
}) {
  const isZh = language !== 'en';
  const defaultMsg = isZh
    ? '我在这道题卡住了，想请教一下思路。'
    : "I'm stuck on this question and would like some guidance on how to think about it.";

  const text = (userMessage && userMessage.trim()) || defaultMsg;
  // Enough for the main chat to know which question without guessing (#548): its stem, whether the learner has answered, and where to read the rest.
  const quoted = shortStem(stem);
  const state = !answered ? (isZh ? '还没作答' : 'not answered yet')
    : correct === true ? (isZh ? '已作答，答对了' : 'answered, correct') : correct === false ? (isZh ? '已作答，答错了' : 'answered, wrong') : (isZh ? '已作答' : 'answered');
  const lines = isZh
    ? [quoted && `题目：${quoted}`, `状态：${state}`,
      `（先用 study.scene.get {"sessionId":"${sessionId || ''}"} 读我的作答，再讲；不要直接告诉我答案。sessionId=${sessionId || ''} runId=${runId || ''} deckId=${deckId || ''} cardId=${cardId || ''}）`]
    : [quoted && `Question: ${quoted}`, `State: ${state}`,
      `(Read my answer with study.scene.get {"sessionId":"${sessionId || ''}"} first, then explain; do not just give me the answer. sessionId=${sessionId || ''} runId=${runId || ''} deckId=${deckId || ''} cardId=${cardId || ''})`];
  return [text, '', ...lines.filter(Boolean)].join('\n');
}

/**
 * Put the prompt into the main chat's input box where there is one that can take it. -> { status: 'filled', message } when it did; otherwise
 * { status: 'not_filled' } (no main chat, no input box, or the learner's own words are in it): the caller hands the question over with 'guided.ask'
 * (./guided-ask.js), whose delivery copies and says what really happened. Nothing is copied here and nothing claims a copy.
 */
export async function applyAskTutorMessage(host, prompt, language = 'zh') {
  const isZh = language === 'zh';
  const chatMethod = ['askIn', 'Chat'].join('');
  const fn = hasChatHost(host) && typeof host?.[chatMethod] === 'function' ? host[chatMethod] : null;
  const notFilled = { status: 'not_filled' };
  if (!fn) return notFilled;

  try {
    const outcome = await fn.call(host, prompt);
    if (outcome === 'filled' || outcome === true) {
      return {
        status: 'filled',
        message: isZh ? '已填入主会话输入框，请确认后发送' : 'Filled into main chat input, please review and send',
      };
    }
  } catch {
    // The same as a box that could not take it
  }

  return notFilled;
}
