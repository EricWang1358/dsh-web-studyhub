import { cardRef, isCountedWrongBookAttempt, isImportedAttempt } from './mastery.js';
import { localDayDiff } from './sm2.js';
import { assistanceEvidence } from './study-progress.js';

const instant = (timestamp) => typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);

/** The normal wrong-book record, plus the last ordinary, unassisted pass of each card. */
export function wrongBookEvidence(attempts, now) {
  const last = new Map();
  const missed = new Map();
  const attemptsOf = new Map();
  const independent = new Map();
  for (const a of attempts || []) {
    if (!isCountedWrongBookAttempt(a)) continue;
    const key = cardRef(a.deckId, a.quiz_id);
    const prev = last.get(key);
    const own = attemptsOf.get(key);
    if (own) own.push(a);
    else attemptsOf.set(key, [a]);
    if (!prev || a.timestamp >= prev.timestamp) last.set(key, a);
    if (a.grade >= 3) {
      const at = instant(a.timestamp);
      if (Number.isFinite(at) && at <= now && !isImportedAttempt(a)) {
        const assistance = assistanceEvidence(a.assistance);
        if (!assistance.used && assistance.unseenStatus !== 'unknown' && at > (independent.get(key) ?? -Infinity)) {
          independent.set(key, at);
        }
      }
      continue;
    }
    const miss = missed.get(key);
    if (!miss) missed.set(key, { count: 1, firstAt: a.timestamp, lastAt: a.timestamp, attempt: a });
    else {
      miss.count += 1;
      if (a.timestamp < miss.firstAt) miss.firstAt = a.timestamp;
      if (a.timestamp >= miss.lastAt) { miss.lastAt = a.timestamp; miss.attempt = a; }
    }
  }
  return { last, missed, attemptsOf, independent };
}

export function wrongBookRecheck(evidence, key, now) {
  const latest = evidence.last.get(key);
  const lastMiss = evidence.missed.get(key)?.lastAt;
  if (!latest || latest.grade < 3 || !lastMiss || instant(latest.timestamp) > now) return null;
  const missedAt = instant(lastMiss);
  if (!Number.isFinite(missedAt)) return null;
  const passedAt = evidence.independent.get(key);
  if (passedAt > missedAt && localDayDiff(missedAt, passedAt) > 0) return null;
  return localDayDiff(missedAt, +now) > 0 ? 'ready' : 'waiting';
}
