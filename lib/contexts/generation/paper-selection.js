import { courseScope } from '../../course-tree.js';
import { knownCourseNames } from '../../source-courses.js';
import { groupSourcesByDocument } from '../../source-groups.js';

/** The whole, current materials the course can nominate as sample papers. `sources` already carries effective course assignments. */
export function coursePaperDocuments(state, course, sources) {
  const within = courseScope(course, knownCourseNames(state));
  return groupSourcesByDocument(sources.filter(source => !source.archived), { documents: state.documents })
    .filter(item => item.courses.some(within));
}
