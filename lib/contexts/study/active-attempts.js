/* Centralized active-attempt projection (#885): voided attempts stay in shards/exports with `voidedAt` for audit durability,
   while all mastery, stats, wrong-book, recap, coach, and round views read only active attempts. */

import { caseQuestionElapsedMs } from '../../exam-timing.js';

const activeOfFrozen = new WeakMap();
const caseTimingsOfFrozen = new WeakMap();

export const isActiveAttempt = (attempt) => Boolean(attempt && typeof attempt === "object" && !attempt.voidedAt);

export function activeAttempts(attempts) {
  if (!Array.isArray(attempts)) return [];
  if (!attempts.some((item) => item?.voidedAt)) return attempts;
  const frozen = Object.isFrozen(attempts);
  if (frozen && activeOfFrozen.has(attempts)) return activeOfFrozen.get(attempts);
  const filtered = attempts.filter(isActiveAttempt);
  if (frozen) {
    Object.freeze(filtered);
    activeOfFrozen.set(attempts, filtered);
  }
  return filtered;
}

/** Older case attempts included the grading wait. Read the submitted paper's time by run, deck and question; keep the original record in storage. */
function withCaseTimings(attempts, runs) {
  if (!runs?.length || !attempts.length) return attempts;
  const shared = Object.isFrozen(attempts) && Object.isFrozen(runs);
  const cached = shared ? caseTimingsOfFrozen.get(attempts) : undefined;
  if (cached?.runs === runs) return cached.attempts;

  const papers = new Map();
  for (const run of runs) {
    if (run?.mode === "exam" && run.examKinds === "case" && run.submittedAt && Array.isArray(run.entries)) papers.set(run.id, run);
  }
  let timed = attempts;
  if (papers.size) for (const [index, attempt] of attempts.entries()) {
    if (attempt?.assessment !== "rubric" || !attempt.runId || !attempt.deckId || !attempt.quiz_id) continue;
    const run = papers.get(attempt.runId);
    if (!run?.entries.some((entry) => entry?.card?.id === attempt.quiz_id && (entry.deckId ?? run.deckId) === attempt.deckId)) continue;
    const elapsedMs = caseQuestionElapsedMs(run, attempt.quiz_id);
    if (elapsedMs === attempt.elapsed_ms) continue;
    if (timed === attempts) timed = attempts.slice();
    const adjusted = { ...attempt };
    if (elapsedMs === undefined) delete adjusted.elapsed_ms;
    else adjusted.elapsed_ms = elapsedMs;
    timed[index] = shared ? Object.freeze(adjusted) : adjusted;
  }
  if (shared) caseTimingsOfFrozen.set(attempts, { runs, attempts: Object.freeze(timed) });
  return timed;
}

export function withActiveAttempts(state) {
  if (!state || typeof state !== "object" || !Array.isArray(state.attempts)) return state;
  const active = activeAttempts(state.attempts);
  return active === state.attempts ? state : { ...state, attempts: active };
}

export function withAttemptHistory(state) {
  const active = withActiveAttempts(state);
  if (!Array.isArray(active?.attempts)) return active;
  const attempts = withCaseTimings(active.attempts, active.runs);
  return attempts === active.attempts ? active : { ...active, attempts };
}
