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

/** A written exam submitted before per-question time (#1449) stored "now minus when the question was opened" for every answered question, and the first ones hold the whole exam.
    Exam code now puts `spentMs` on each question the learner leaves, and with none left it can store a time for the question on screen only: so a submitted written exam where no question
    has `spentMs` and two or more answers carry a time was stored by the old code. Its times are unknown. A case paper is read by its own rule below. */
function oldWrittenExams(attempts, runs) {
  const exams = new Map();
  for (const run of runs) {
    if (run?.mode === "exam" && run.examKinds !== "case" && run.submittedAt && Array.isArray(run.entries) && !run.entries.some((entry) => Number.isFinite(entry?.spentMs))) exams.set(run.id, 0);
  }
  if (!exams.size) return exams;
  for (const attempt of attempts) {
    if (exams.has(attempt?.runId) && attempt.assessment === "graded" && attempt.elapsed_ms > 0) exams.set(attempt.runId, exams.get(attempt.runId) + 1);
  }
  for (const [runId, timed] of exams) if (timed < 2) exams.delete(runId);
  return exams;
}

/** Older case attempts included the grading wait, and older written exams the time since the exam began. Read the submitted paper's time by run, deck and question; keep the original record in storage. */
function withCaseTimings(attempts, runs) {
  if (!runs?.length || !attempts.length) return attempts;
  const shared = Object.isFrozen(attempts) && Object.isFrozen(runs);
  const cached = shared ? caseTimingsOfFrozen.get(attempts) : undefined;
  if (cached?.runs === runs) return cached.attempts;

  const papers = new Map();
  for (const run of runs) {
    if (run?.mode === "exam" && run.examKinds === "case" && run.submittedAt && Array.isArray(run.entries)) papers.set(run.id, run);
  }
  const oldExams = oldWrittenExams(attempts, runs);
  let timed = attempts;
  for (const [index, attempt] of attempts.entries()) {
    if (!oldExams.has(attempt?.runId) || !(attempt.elapsed_ms > 0) || attempt.assessment !== "graded") continue;
    if (timed === attempts) timed = attempts.slice();
    const adjusted = { ...attempt };
    delete adjusted.elapsed_ms;
    timed[index] = shared ? Object.freeze(adjusted) : adjusted;
  }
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
