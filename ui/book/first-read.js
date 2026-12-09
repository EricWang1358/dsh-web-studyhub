import { isLibraryListSource } from '../../lib/exam-point-list.js';
import { knownCourseNames, sourceMatchesCourse } from '../../lib/source-courses.js';
import { courseScope } from '../../lib/course-tree.js';
import { BOOK_BUILD_KIND, OUTLINE_BUILD_KIND } from '../outline/model.js';
import { contractOf, isRunningTask } from '../tasks/task-model.js';

/** Use current, readable course materials. The example library does not open the learner's first-run path. */
export function hasBookMaterials(data, course, { own = false } = {}) {
  if (typeof course !== 'string' || course === '*') return false;
  const within = course === '' ? course : courseScope(course, knownCourseNames(data));
  return (data?.sources || []).some(source => !source.archived && !source.historical && !isLibraryListSource(source)
    && (!own || (!source.sample && source.id !== data?.sample?.sourceId))
    && (source.chars > 0 || !!source.text?.trim()) && sourceMatchesCourse(source, within));
}

/** The current course's last settled build, even if it finished between two snapshot polls. */
export function bookBuildOutcome(jobs, course) {
  const settled = (jobs || []).findLast(job => {
    const task = contractOf(job);
    return [BOOK_BUILD_KIND, OUTLINE_BUILD_KIND].includes(task.kind) && task.detail?.course === course && !isRunningTask(job);
  });
  return settled ? contractOf(settled) : null;
}
