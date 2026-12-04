import { formatTeachCompletionMarkdown, formatTeachStepMarkdown, type TeachingMessage, type TeachingSessionView } from '../host/ai-dialogue.js';
import type { GuidedStageId } from '../render/clipboard.js';
import { t } from '../state/store.js';
import type { UiLanguage } from '../types/contracts.js';

export interface TeachingExchange {
  sessionId: string;
  message: string;
  reply: string;
  attemptedStep?: number;
}

export function teachingConversation(turns: readonly { teachingExchange?: TeachingExchange }[], sessionId: string): TeachingMessage[] {
  return turns.flatMap<TeachingMessage>(({ teachingExchange }) =>
    teachingExchange?.sessionId === sessionId ? [
      { role: 'user', content: teachingExchange.message, attemptedStep: teachingExchange.attemptedStep },
      { role: 'assistant', content: teachingExchange.reply },
    ] : [],
  ).slice(-16);
}

export function teachingResponseTurn(previous: TeachingSessionView, next: TeachingSessionView, message: string, lang: UiLanguage) {
  const advanced = next.index > previous.index;
  const body = next.complete ? formatTeachCompletionMarkdown(next, lang) : advanced ? formatTeachStepMarkdown(next, lang) : '';
  const wrongNudge = !next.complete && next.wrongTries === 2 && (previous.wrongTries ?? 0) < 2
    ? t(lang, '这一步已经试过两次了。可以直接问我，或按 Ctrl+N 跳过这一步。', 'Two tries on this step. Ask me about it, or press Ctrl+N to skip it.')
    : '';
  const step = `${Math.min((next.index ?? 0) + 1, next.total || 1)}/${Math.max(1, next.total || 1)}`;
  const stage: GuidedStageId | undefined = next.conversational ? undefined : next.complete ? 'summary' : 'judge';
  const actionSummary = next.conversational ? undefined : next.complete
    ? t(lang, '带学已完成', 'Teaching complete')
    : next.skipped
      ? t(lang, `已跳过 · 第 ${step} 步`, `Skipped · Step ${step}`)
      : advanced
        ? t(lang, `已过关 · 第 ${step} 步`, `Passed · Step ${step}`)
        : t(lang, `继续第 ${step} 步`, `Step ${step}`);
  const teachingExchange = !next.skipped && next.feedback
    ? { sessionId: previous.id, message, reply: next.feedback, attemptedStep: next.conversational ? undefined : previous.index }
    : undefined;
  const text = [next.feedback, body, wrongNudge].filter(Boolean).join('\n\n') || t(lang, '已更新带学进度。', 'Updated guided teaching progress.');
  return { stage, actionSummary, teachingExchange, text };
}
