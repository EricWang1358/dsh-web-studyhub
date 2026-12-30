// @ts-check
/** A run still has a current question until closed or exhausted.
 * @param {{ closedAt?: unknown, index: number, entries: readonly unknown[] }} run */
export const runOpen = run => !run.closedAt && run.index < run.entries.length;
