import { contractOf, isRunningTask } from '../tasks/task-model.js';

/** The task kind of a 总纲 build (lib/contexts/generation/outline), as the console lists it. */
export const OUTLINE_BUILD_KIND = 'course-outline-build';
/** The task kind of a 复习全书 build (lib/contexts/generation/book): it may organise the outline first. */
export const BOOK_BUILD_KIND = 'course-book-build';

/** The running 总纲 build of a course (or, with `kind`, its 复习全书 build), from the snapshot's jobs: { jobId, done, total } or null. */
export function runningBuild(jobs, course, kind = OUTLINE_BUILD_KIND) {
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const contract = contractOf(job);
    if (contract.kind !== kind || contract.detail?.course !== course || !isRunningTask(job)) continue;
    return { jobId: contract.jobId, status: contract.status, done: contract.progress?.done ?? 0, total: contract.progress?.total ?? 0 };
  }
  return null;
}
