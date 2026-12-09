import { checkContinuation, refuse } from './args.js';
import { CONTINUE, PART } from './messages.js';

/**
 * @typedef {{draftId?: string, part?: {documentKey?: string} | null}} ClaimJob
 * @typedef {(job: ClaimJob) => boolean} ClaimPredicate
 * @typedef {(holds: ClaimPredicate) => boolean} Busy
 * @typedef {import('./args.js').ContinuationDraft & {id: string}} ClaimDraft
 * @typedef {{root: string, previous?: ClaimDraft | null, part?: {documentKey: string} | null, busy: Busy, say: import('./args.js').Say}} ClaimRequest
 * @typedef {{key: string, isLive: () => boolean, fail: () => never}} ClaimCheck
 */

/** @type {WeakMap<object, Set<string>>} */
const startingByJobs = new WeakMap();

/** @param {object} jobs */
export function startingClaims(jobs) {
  let claims = startingByJobs.get(jobs);
  if (!claims) startingByJobs.set(jobs, claims = new Set());
  return claims;
}

/**
 * @param {string | undefined} root
 * @param {string} draftId
 */
export const draftClaimKey = (root, draftId) => JSON.stringify(['draft', root, draftId]);
/**
 * @param {string} root
 * @param {string} documentKey
 */
export const partClaimKey = (root, documentKey) => JSON.stringify(['part', root, documentKey]);

/**
 * @param {import('./args.js').RawGenerationOptions} a
 * @param {ClaimDraft} previous
 * @param {Busy} busy
 * @param {{root?: string, claims?: ReadonlySet<string> | null}} [options]
 */
export function checkDraftFree(a, previous, busy, { root, claims } = {}) {
  checkContinuation(a, previous);
  if (claims?.has(draftClaimKey(root, previous.id)) || busy(job => job.draftId === previous.id)) throw new Error(CONTINUE.busy);
}

/** @param {ClaimRequest} prep */
export function conflictChecks({ previous, part, root, busy, say }) {
  /** @type {ClaimCheck[]} */
  const checks = [];
  if (previous) checks.push({
    key: draftClaimKey(root, previous.id),
    isLive: () => busy(other => other.draftId === previous.id),
    fail: () => { throw new Error(CONTINUE.busy); },
  });
  if (part) checks.push({
    key: partClaimKey(root, part.documentKey),
    isLive: () => busy(other => other.part?.documentKey === part.documentKey),
    fail: () => refuse(say, PART.busy),
  });
  return checks;
}

/**
 * @param {readonly ClaimCheck[]} checks
 * @param {ReadonlySet<string> | null} [claims]
 */
export function assertUnclaimed(checks, claims) {
  for (const check of checks) {
    if (claims?.has(check.key) || check.isLive()) check.fail();
  }
}

/**
 * @template Result
 * @param {object} jobs
 * @param {ClaimRequest} prep
 * @param {() => Result | Promise<Result>} fn
 */
export async function withStartingClaim(jobs, prep, fn) {
  const claims = startingClaims(jobs);
  const checks = conflictChecks(prep);
  assertUnclaimed(checks, claims);
  for (const check of checks) claims.add(check.key);
  try {
    return await fn();
  } finally {
    for (const check of checks) claims.delete(check.key);
  }
}
