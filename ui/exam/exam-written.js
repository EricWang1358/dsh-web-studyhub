import { ui, uiFormat } from '../i18n.js';
import { EXAM_QUESTION_COUNT } from '../../lib/contracts/exam-run.js';
import { kindOf } from '../../lib/contracts/question-presentation.js';

/* What the written (multiple-choice) exam needs besides the lifecycle: the question count, the choices the server
   already saved, and the words for a question's kind and the score change. */

export const DEFAULT_COUNT = 10;

export const clampCount = (value) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(EXAM_QUESTION_COUNT.max, Math.max(EXAM_QUESTION_COUNT.min, n)) : DEFAULT_COUNT;
};

/** The server's saved picks of an exam run ({ "deckId:cardId": [optionId…] }), for restoring and for navigating back. */
export const picksFromRun = (run) => {
  const map = {};
  for (const pick of run?.picks || [])
    if (pick?.deckId && pick?.cardId && Array.isArray(pick.selected) && pick.selected.length)
      map[`${pick.deckId}:${pick.cardId}`] = pick.selected;
  return map;
};

/**
 * How many questions of the paper have no choice yet: the picks the page holds ({ "deckId:cardId": [optionId…] }) against the
 * questions the run lists. A pick of another paper does not count, and a multi-choice question whose ticks were all taken back is
 * open again. A run that does not list its questions falls back to its total.
 */
export const unansweredCount = (run, picks = {}) => {
  const has = (key) => Array.isArray(picks[key]) && picks[key].length > 0;
  if (Array.isArray(run?.picks) && run.picks.length)
    return run.picks.filter((pick) => !has(`${pick.deckId}:${pick.cardId}`)).length;
  return Math.max(0, (run?.total || 0) - Object.keys(picks).filter(has).length);
};

export const firstUnansweredIndex = (run, picks = {}) => {
  if (!Array.isArray(run?.picks) || !run.picks.length) return -1;
  const has = (key) => Array.isArray(picks[key]) && picks[key].length > 0;
  return run.picks.findIndex((pick) => !has(`${pick.deckId}:${pick.cardId}`));
};

/** The short name of an exam question's kind (lib/card-kinds.js); an unknown kind reads as 单选, as every exam question once was. */
export const kindName = (kind) => ui((kindOf(kind) ?? kindOf('quiz')).short);
export const cardKindName = (card) => kindName(card?.kind ?? (card?.multiple ? 'multi' : 'quiz'));

/** Which kinds of question the exam may draw, as the setup's switch labels them (keys are the server's `examKinds`). */
export const EXAM_KIND_LABELS = { all: '不限题型', quiz: '只单选', multi: '只多选', balanced: '单双均衡' };

/** How many questions of the chosen kind the picked decks hold, from their { quiz, multi, all } counts (all: every kind an exam takes, 判断题 too). */
export const typeAvailableOf = (kinds, typeMode) => (typeMode === 'quiz' ? kinds.quiz : typeMode === 'multi' ? kinds.multi : kinds.all ?? kinds.quiz + kinds.multi);

export const scoreChange = (comparison) => comparison.deltaPct > 0
  ? uiFormat('比上次高 {0} 个百分点', [comparison.deltaPct])
  : comparison.deltaPct < 0
    ? uiFormat('比上次低 {0} 个百分点', [-comparison.deltaPct])
    : ui('与上次相同');
