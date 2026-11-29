import { cardRef, isCountedWrongBookAttempt, isImportedAttempt, latestDirectAttempts } from '../../mastery.js';
import { localDayDiff } from '../../sm2.js';
import { assistanceEvidence } from '../../study-progress.js';

const instant = (timestamp) => typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);

/** Ordinary wrong-book evidence grouped by exact question. `lastOf(deckId, cardId)` is the shared latest direct answer (`latestDirectAttempts`), so the
    wrong book, its recheck and every 待巩固 count read one rule. */
export function wrongBookEvidence(attempts) {
  const missed = new Map();
  const attemptsOf = new Map();
  for (const a of attempts || []) {
    if (!isCountedWrongBookAttempt(a)) continue;
    const key = cardRef(a.deckId, a.quiz_id);
    const own = attemptsOf.get(key);
    if (own) own.push(a);
    else attemptsOf.set(key, [a]);
    if (a.grade >= 3) continue;
    const miss = missed.get(key);
    if (!miss) missed.set(key, { count: 1, firstAt: a.timestamp, lastAt: a.timestamp, attempt: a });
    else {
      miss.count += 1;
      if (a.timestamp < miss.firstAt) miss.firstAt = a.timestamp;
      if (a.timestamp >= miss.lastAt) { miss.lastAt = a.timestamp; miss.attempt = a; }
    }
  }
  return { lastOf: latestDirectAttempts(attempts), missed, attemptsOf };
}

export function wrongBookRecheck(evidence, deckId, cardId, now) {
  const key = cardRef(deckId, cardId);
  const latest = evidence.lastOf(deckId, cardId);
  const missedAt = instant(evidence.missed.get(key)?.lastAt);
  if (!latest || latest.grade < 3 || !Number.isFinite(missedAt) || instant(latest.timestamp) > now) return null;
  if (localDayDiff(missedAt, +now) <= 0) return 'waiting';

  const passes = (evidence.attemptsOf.get(key) || []).flatMap((attempt) => {
    if (!(attempt.grade >= 3) || isImportedAttempt(attempt)) return [];
    const at = instant(attempt.timestamp);
    return at > missedAt && at <= now ? [{ at, attempt }] : [];
  }).sort((a, b) => a.at - b.at);
  let waitFrom = missedAt;
  for (const { at, attempt } of passes) {
    const aid = assistanceEvidence(attempt.assistance);
    if (aid.used || aid.unseenStatus === 'unknown') waitFrom = at;
    else if (localDayDiff(waitFrom, at) > 0) return null;
  }
  return localDayDiff(waitFrom, +now) > 0 ? 'ready' : 'waiting';
}
