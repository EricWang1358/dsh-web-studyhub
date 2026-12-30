import { REVIEW_REASKS, reviewProtocolError } from '../../generation-failure.js';
import { withField } from '../../prompt-order.js';
import { REVIEW_SHAPE } from './review-protocol.js';

/** The payload again with a `reask` field at its end (so the provider's cached prefix is unchanged and the prompt stays one JSON value): what was wrong, which cards still need a check, and on the last re-ask the exact format. */
const reaskPayload = (payload, missing, partial, exact) => withField(payload, 'reask', {
  problem: partial ? 'Your previous review reply was cut off or incomplete.' : 'Your previous review reply was not valid JSON with a complete check for every card.',
  instruction: partial ? 'The checks for the other cards were received. Return the review again with a check ONLY for the cardIds in onlyCardIds, and the corresponding findings.'
    : 'Return the complete review again: one check per card with the exact cardId, and the corresponding findings.',
  rules: 'Return JSON only, with no prose and no code fence. Keep every explanation to one short sentence so the reply is not cut off.',
  ...(partial ? { onlyCardIds: missing } : {}), ...(exact ? { format: REVIEW_SHAPE } : {}) });

/** Collect complete legacy rows or one validated v2 reply. The generation
 * pipeline owns the model calls, cancellation and retry metadata. */
export function reviewRound(cards, payload) {
  const have = new Map(), issues = [], suggestions = [], seen = new Set();
  const remaining = () => cards.filter(card => !have.has(card.id));
  let limit = REVIEW_REASKS, needsSchema = false, summary = '';

  return {
    remaining,
    retry(attempt) {
      return reaskPayload(payload, remaining().map(card => card.id), have.size > 0, needsSchema || attempt >= 2);
    },
    accept(read, attempt) {
      // Structured responses are atomic. Allow at most one correction within the existing budget.
      if (read.invalidEnvelope) {
        needsSchema = true;
        limit = Math.min(limit, attempt + 1);
      }
      if (!read.why) {
        for (const check of read.checks) if (!have.has(check.cardId)) have.set(check.cardId, check);
        for (const issue of read.issues) if (!seen.has(issue)) { seen.add(issue); issues.push(issue); }
        for (const suggestion of read.suggestions) {
          const key = JSON.stringify(suggestion);
          if (!seen.has(key)) { seen.add(key); suggestions.push(suggestion); }
        }
        summary ||= read.summary;
      }
      const missing = remaining().length;
      if (!missing && !read.why) return {
        issues, suggestions, summary, checks: cards.map(card => have.get(card.id)), reasks: attempt,
        ...(read.structuredFindings ? { structuredFindings: read.structuredFindings } : {}),
      };
      if (attempt >= limit) throw reviewProtocolError({
        why: read.why === 'json' && !have.size ? 'json' : 'checks', attempts: attempt + 1, detail: read.detail, missing,
      });
      return null;
    },
  };
}
