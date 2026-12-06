import { isActiveJob, JOB_STATUS } from '../../lib/job-status.js';
import { failureText } from '../failure.js';
import { isTransientStudyError } from '../transport.js';

export const BOOK_AI_POLL_INTERVAL_MS = 1500;
export const MAX_CONCURRENT_POLLS = 4;
export const MAX_CONSECUTIVE_POLL_FAILURES = 5;

const DEFAULT_FALLBACK_ERROR = '没有写成。';

/** Drop failure counters for jobs that are no longer running. */
export function prunePollFailures(failuresByJob, running) {
  if (!(failuresByJob instanceof Map)) return;
  const active = new Set((running || []).map(line => line?.jobId).filter(Boolean));
  for (const jobId of failuresByJob.keys()) {
    if (!active.has(jobId)) failuresByJob.delete(jobId);
  }
}

/** Run `worker` across `items` with at most `concurrency` in-flight promises at once. */
export async function runWithConcurrency(items, concurrency, worker) {
  if (!Array.isArray(items) || !items.length) return;
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: limit }, runWorker));
}

function resolveErrorText(error, formatError, fallbackError) {
  const formatted = typeof formatError === 'function' ? formatError(error) : failureText(error);
  return (typeof formatted === 'string' && formatted.trim()) ? formatted : fallbackError;
}

function resolveJobOutcome(job, formatError, fallbackError) {
  const status = job?.status ?? job?.contract?.status;
  if (!status || isActiveJob({ status })) return { action: 'keep' };
  if (status === JOB_STATUS.CANCELLED) return { action: 'remove' };
  if (status === JOB_STATUS.FAILED || status === JOB_STATUS.INTERRUPTED) {
    const raw = job?.error?.message || job?.contract?.error?.message;
    return { action: 'fail', error: raw ? resolveErrorText(raw, formatError, fallbackError) : fallbackError };
  }
  return { action: 'done' };
}

function applyOutcome(line, outcome, { edit, reload, getBook }) {
  if (outcome.action === 'keep') return;
  if (outcome.action === 'remove') { edit(line.key, null); return; }
  if (outcome.action === 'fail') { edit(line.key, () => ({ kind: 'failed', error: outcome.error })); return; }
  edit(line.key, () => ({ kind: 'done', seenOn: getBook?.() }));
  reload?.();
}

async function pollSingleLine(line, ctx) {
  const { call, edit, failuresByJob, isMounted, isLineActive, maxConsecutiveFailures, formatError, fallbackError, isTransientError } = ctx;
  const stillActive = () => isMounted() && (!isLineActive || isLineActive(line));
  try {
    const job = await call('job.status', { jobId: line.jobId });
    if (!stillActive()) { failuresByJob?.delete(line.jobId); return { failed: false }; }
    failuresByJob?.delete(line.jobId);
    applyOutcome(line, resolveJobOutcome(job, formatError, fallbackError), ctx);
    return { failed: false };
  } catch (error) {
    if (!stillActive()) { failuresByJob?.delete(line.jobId); return { failed: false }; }
    const nextCount = (failuresByJob?.get(line.jobId) ?? 0) + 1;
    if (!isTransientError(error) || nextCount >= maxConsecutiveFailures) {
      failuresByJob?.delete(line.jobId);
      edit(line.key, () => ({ kind: 'failed', error: resolveErrorText(error, formatError, fallbackError) }));
    } else {
      failuresByJob?.set(line.jobId, nextCount);
    }
    return { failed: true };
  }
}

/**
 * Poll running Review Book AI lines with bounded concurrency, transient-error failure caps, and stale/unmount guards.
 * Returns `{ failed: true, polled }` when any active line's `job.status` call fails so `usePolling` engages backoff.
 */
export async function pollBookAiJobs({
  running = [],
  call,
  edit,
  reload,
  getBook,
  failuresByJob = new Map(),
  isMounted = () => true,
  isLineActive,
  maxConcurrency = MAX_CONCURRENT_POLLS,
  maxConsecutiveFailures = MAX_CONSECUTIVE_POLL_FAILURES,
  formatError = failureText,
  fallbackError = DEFAULT_FALLBACK_ERROR,
  isTransientError = isTransientStudyError,
} = {}) {
  if (!isMounted()) return { failed: false, polled: 0 };
  prunePollFailures(failuresByJob, running);
  if (!running.length) return { failed: false, polled: 0 };
  let anyFailed = false;
  const ctx = {
    call, edit, reload, getBook, failuresByJob, isMounted, isLineActive,
    maxConsecutiveFailures, formatError, fallbackError, isTransientError,
  };
  await runWithConcurrency(running, maxConcurrency, async (line) => {
    const result = await pollSingleLine(line, ctx);
    if (result.failed) anyFailed = true;
  });
  return { failed: anyFailed, polled: running.length };
}
