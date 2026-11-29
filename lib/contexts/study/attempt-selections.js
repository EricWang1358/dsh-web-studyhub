import { cardRef } from '../../mastery.js';

const runsById = new WeakMap();
const answeredEntries = new WeakMap();

function runById(runs, id) {
  if (!Object.isFrozen(runs)) return runs.find((run) => run?.id === id);
  let index = runsById.get(runs);
  if (!index) {
    index = new Map(runs.filter(Boolean).map((run) => [run.id, run]));
    runsById.set(runs, index);
  }
  return index.get(id);
}

function indexEntries(run) {
  const cacheable = Object.isFrozen(run) && Object.isFrozen(run.entries);
  if (cacheable && answeredEntries.has(run)) return answeredEntries.get(run);
  const byId = new Map();
  const byRef = [new Map(), new Map()];
  for (const entry of run.entries) {
    if (!Array.isArray(entry?.feedback?.selected)) continue;
    if (entry.lastAttemptId) byId.set(entry.lastAttemptId, entry);
    const ref = cardRef(entry.deckId ?? run.deckId, entry.card?.id);
    const group = byRef[Number(!!entry.retry)];
    group.set(ref, group.has(ref) ? null : entry);
  }
  const index = { byId, byRef };
  if (cacheable) answeredEntries.set(run, index);
  return index;
}

/** Prefer persisted selections. In older libraries recover them from the exact answered run entry. */
export function attemptSelections(attempt, runs) {
  if (Array.isArray(attempt.selected)) return attempt.selected;
  if (Array.isArray(attempt.feedback?.selected)) return attempt.feedback.selected;
  if (!attempt.runId || !Array.isArray(runs)) return null;
  const run = runById(runs, attempt.runId);
  if (!Array.isArray(run?.entries)) return null;
  const deckId = attempt.deckId || run.deckId;
  const cardId = attempt.quiz_id || attempt.cardId;
  if (!deckId || !cardId) return null;
  const isRetry = !!attempt.retry;
  const matches = (entry) => Array.isArray(entry?.feedback?.selected)
    && (entry.deckId ?? run.deckId) === deckId && entry.card?.id === cardId && !!entry.retry === isRetry
    && (!entry.lastAttemptId || !attempt.id || entry.lastAttemptId === attempt.id);
  const indexed = run.entries[attempt.entryIndex];
  if (matches(indexed)) return indexed.feedback.selected;
  const { byId, byRef } = indexEntries(run);
  const exact = byId.get(attempt.id) ?? byRef[Number(isRetry)].get(cardRef(deckId, cardId));
  return matches(exact) ? exact.feedback.selected : null;
}
