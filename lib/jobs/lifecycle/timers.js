/** @typedef {ReturnType<typeof setTimeout>} TimerHandle */
/** @typedef {{timers: Set<TimerHandle>}} TimerEntry */
/** @typedef {'queue-timeout' | 'execution-timeout' | 'request-timeout'} TimerStopReason */

/**
 * Per-Attempt timers. Expiry runs the real stop protocol, never a Promise.race.
 * @template {TimerEntry} Entry
 * @param {{stop: (entry: Entry, code: TimerStopReason) => unknown}} k
 */
export function timerOps(k) {
  /** @param {Entry} entry */
  const clearTimers = entry => { for (const timer of entry.timers) clearTimeout(timer); entry.timers.clear(); };
  /** @param {Entry} entry @param {number | null | undefined} ms @param {TimerStopReason} code */
  const timer = (entry, ms, code) => {
    if (ms == null) return;
    if (!Number.isFinite(ms) || ms < 0) throw new Error(`Invalid ${code} duration`);
    const token = setTimeout(() => { entry.timers.delete(token); k.stop(entry, code); }, ms);
    entry.timers.add(token); return token;
  };
  /** @param {Entry} entry @param {TimerHandle | undefined} token */
  const removeTimer = (entry, token) => {
    if (token === undefined) return;
    clearTimeout(token);
    entry.timers.delete(token);
  };
  return { clearTimers, timer, removeTimer };
}
