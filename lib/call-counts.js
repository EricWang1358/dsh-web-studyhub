import { parseJson, salvageAuthoredCards, salvageReview } from './generation.js';
import { patchesById } from './generation-yield.js';

/* What a model call of a question run can say about the questions, read from its OWN reply when the call ends and kept on the call as `counts`
   (lib/job-calls.js unifyCall, docs/job-contract.md): the 任务 console's 日志 shows them next to the batch. A count is only given when the reply
   says it; nothing is estimated, and a reply that cannot be read gives nothing.
     author  { written }                       the questions the writing returned
     review  { reviewed, passed, flagged }     the per-card checks of this reply; flagged = a card with a dimension marked "fail" (a "suggest" never rejects),
                                               or, for a one-pass review, a card whose verdict is "fail"
     repair  { rewritten }                     the cards the reply re-words (a re-review of them is a review call, with its own counts)
   A review asked again for the cards still missing counts only those cards. These are the call's own verdicts, not the final result of the part (that is
   detail.partList, once the run has reported). */

function read(text, onTier) {
  try { return parseJson(String(text ?? ''), { onTier }); }
  catch { return undefined; }
}

const countOfCards = (list) => (Array.isArray(list) ? list.filter((card) => card && typeof card === 'object' && !Array.isArray(card)).length : 0);

function authored(text, value) {
  value ??= salvageAuthoredCards(String(text ?? ''));
  const written = countOfCards(value?.deck && Array.isArray(value.deck.cards) ? value.deck.cards : value?.cards);
  return written ? { written } : undefined;
}

/** A one-pass review reply (lib/one-pass/prompts.js): one verdict per card, "pass" or "fail". */
function verdicts(value) {
  const list = (Array.isArray(value?.reviews) ? value.reviews : []).filter((entry) => entry && ['pass', 'fail'].includes(entry.verdict));
  if (!list.length) return undefined;
  const flagged = list.filter((entry) => entry.verdict === 'fail').length;
  return { reviewed: list.length, passed: list.length - flagged, flagged };
}

function reviewed(text, value) {
  if (Array.isArray(value?.reviews)) return verdicts(value);
  if (!Array.isArray(value?.checks)) value = salvageReview(String(text ?? ''));
  const checks = (Array.isArray(value?.checks) ? value.checks : []).filter((check) => check && typeof check === 'object' && typeof check.cardId === 'string');
  if (!checks.length) return undefined;
  const flagged = checks.filter((check) => Object.entries(check).some(([key, verdict]) => key !== 'cardId' && verdict === 'fail')).length;
  return { reviewed: checks.length, passed: checks.length - flagged, flagged };
}

function repaired(value) {
  const rewritten = patchesById(value).size;
  return rewritten ? { rewritten } : undefined;
}

/** The counts of one reply for a call of this kind (author | review | repair), or undefined when the kind has none or the reply gives none. */
export function replyCounts(kind, text, onTier) {
  try {
    if (kind === 'author') return authored(text, read(text, onTier));
    if (kind === 'review') return reviewed(text, read(text, onTier));
    if (kind === 'repair') return repaired(read(text, onTier));
    if (onTier && (kind === 'plan' || kind === 'blueprint')) read(text, onTier);
  } catch { /* a reply nobody can read counts nothing */ }
  return undefined;
}
