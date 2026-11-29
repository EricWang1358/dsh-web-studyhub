/**
 * Pure prompt generation and prefill logic for asking tutor in main chat.
 * No DOM dependency.
 */
import { hasChatHost, hostWords } from '../host-copy.js';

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
  const shortStem = String(stem || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const state = !answered ? (isZh ? '还没作答' : 'not answered yet')
    : correct === true ? (isZh ? '已作答，答对了' : 'answered, correct') : correct === false ? (isZh ? '已作答，答错了' : 'answered, wrong') : (isZh ? '已作答' : 'answered');
  const lines = isZh
    ? [shortStem && `题目：${shortStem}`, `状态：${state}`,
      `（先用 study.scene.get {"sessionId":"${sessionId || ''}"} 读我的作答，再讲；不要直接告诉我答案。sessionId=${sessionId || ''} runId=${runId || ''} deckId=${deckId || ''} cardId=${cardId || ''}）`]
    : [shortStem && `Question: ${shortStem}`, `State: ${state}`,
      `(Read my answer with study.scene.get {"sessionId":"${sessionId || ''}"} first, then explain; do not just give me the answer. sessionId=${sessionId || ''} runId=${runId || ''} deckId=${deckId || ''} cardId=${cardId || ''})`];
  return [text, '', ...lines.filter(Boolean)].join('\n');
}

export async function applyAskTutorMessage(host, prompt, language = 'zh') {
  const isZh = language === 'zh';
  const chatMethod = ['askIn', 'Chat'].join('');
  const fn = host && typeof host[chatMethod] === 'function' ? host[chatMethod] : null;
  // Where the copied text goes: the main chat, or, on a host with none, an outside AI (ui/host-copy.js).
  const copied = {
    status: 'copied_to_clipboard',
    message: hostWords(hasChatHost(host),
      isZh ? '已复制请教内容到剪贴板，请在主会话中粘贴发送' : 'Copied prompt to clipboard, please paste and send in main chat',
      isZh ? '已复制请教内容到剪贴板，请粘贴到外部 AI 对话里发送' : 'Copied the prompt to the clipboard. Paste it into an outside AI chat and send it'),
  };
  if (!fn) return copied;

  try {
    const outcome = await fn.call(host, prompt);
    if (outcome === 'filled' || outcome === true) {
      return {
        status: 'filled',
        message: isZh ? '已填入主会话输入框，请确认后发送' : 'Filled into main chat input, please review and send',
      };
    }
  } catch {
    // Fallback
  }

  return copied;
}
