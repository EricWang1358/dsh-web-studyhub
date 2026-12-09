import { courseMatcher } from '../PageScope.jsx';
import { isVerifiableMaterialSource } from '../method-alternatives.js';
import { BOOK_BUILD_KIND, OUTLINE_BUILD_KIND } from '../outline/running-build.js';
import { contractOf, isRunningTask } from '../tasks/task-model.js';

/** Use current, readable course materials. The example library does not open the learner's first-run path. */
export function hasBookMaterials(data, course, { own = false } = {}) {
  if (typeof course !== 'string' || course === '*') return false;
  const within = courseMatcher(data, course);
  return (data?.sources || []).some(source => {
    if (!isVerifiableMaterialSource(source, { includeSample: !own }) || (own && source.id === data?.sample?.sourceId)) return false;
    const names = source.courses ?? [source.course ?? ''];
    return names.length ? names.some(within) : within('');
  });
}

/** The current course's last settled build, even if it finished between two snapshot polls. */
export function bookBuildOutcome(jobs, course) {
  const settled = (jobs || []).findLast(job => {
    const task = contractOf(job);
    return [BOOK_BUILD_KIND, OUTLINE_BUILD_KIND].includes(task.kind) && task.detail?.course === course && !isRunningTask(job);
  });
  return settled ? contractOf(settled) : null;
}
