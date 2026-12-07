import { checkContinuation, refuse } from './args.js';
import { CONTINUE, PART } from './messages.js';

const startingByJobs = new WeakMap();

export function startingClaims(jobs) {
  let claims = startingByJobs.get(jobs);
  if (!claims) startingByJobs.set(jobs, claims = new Set());
  return claims;
}

export const draftClaimKey = (root, draftId) => JSON.stringify(['draft', root, draftId]);
export const partClaimKey = (root, documentKey) => JSON.stringify(['part', root, documentKey]);

export function checkDraftFree(a, previous, busy, { root, claims } = {}) {
  checkContinuation(a, previous);
  if (claims?.has(draftClaimKey(root, previous.id)) || busy(job => job.draftId === previous.id)) throw new Error(CONTINUE.busy);
}

export function conflictChecks({ previous, part, root, busy, say }) {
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

export function assertUnclaimed(checks, claims) {
  for (const check of checks) {
    if (claims?.has(check.key) || check.isLive()) check.fail();
  }
}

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
