import { courseForSources, sourcesWithCourses } from './contexts/materials/source-course-view.js';

export {
  activeMaterialSources, courseForSources, courseScopes, hasCourseKnowledge, knownCourseNames, libraryCourses,
  materialsView, sourceMatchesCourse, sourceRelations, sourcesWithCourses,
} from './contexts/materials/source-course-view.js';

// Course ownership is independent of evidence: regrouping never edits source text or citations.
export function checkedCourses(value) {
  if (!Array.isArray(value) || value.length > 30 || value.some(name => typeof name !== 'string' || !name.trim() || name.trim().length > 200))
    throw new Error('课程需为不超过 30 个名称的列表，每个名称为 1–200 字');
  return [...new Set(value.map(name => name.trim()))];
}

export function importCourses(args, fallback) {
  if (args.courses !== undefined) return checkedCourses(args.courses);
  if (args.course !== undefined) return args.course === '' || args.course === null ? [] : checkedCourses([args.course]);
  // '*' is the all-courses focus, a reader value: never a course name to store.
  return fallback && fallback !== '*' ? [fallback] : [];
}

/** Resolve one destination at launch. An empty explicit course is a real choice. */
export function resolveCourse(state, args = {}, { course, sourceIds = args.sourceIds || [], preferred = '' } = {}) {
  if (args.course !== undefined || args.courses !== undefined) {
    const selected = importCourses(args);
    if (selected.length > 1) throw new Error('题组或课堂请选择一门课程');
    return selected[0] || '';
  }
  if (course !== undefined) return importCourses({ course })[0] || '';
  return courseForSources(state, sourceIds, preferred);
}

/** Reusing evidence adds an association, never changes its content or other associations. */
export function addSourceCourses(state, sourceIds, courses) {
  const additions = checkedCourses(courses), wanted = new Set(sourceIds);
  const current = new Map(sourcesWithCourses(state).filter(source => wanted.has(source.id)).map(source => [source.id, source.courses]));
  for (const source of state.sources) if (wanted.has(source.id))
    source.courses = [...new Set([...(current.get(source.id) || []), ...additions])];
}

/** One book is one assignment per page: a converted 600-page book must change course in one call, so the ceiling is a sanity limit, not a size of book. */
const MAX_ASSIGNMENTS = 5000;

export function assignSourceCourses(state, assignments) {
  // A call that names the list under another key (sourceIds, ids, documents) arrives here as undefined: say the shape, not 'choose sources'.
  if (assignments === undefined) throw new Error('需要 assignments 数组：{ assignments: [{ id: 页面级资料 id, courses: [课程名] }] }');
  if (!Array.isArray(assignments) || !assignments.length || assignments.length > MAX_ASSIGNMENTS) throw new Error('请选择 1–5000 份资料');
  const current = new Map(sourcesWithCourses(state).map(source => [source.id, source]));
  const seen = new Set();
  const changes = assignments.map(item => {
    const source = current.get(item?.id);
    if (!source && /^document-/.test(String(item?.id))) throw new Error('这是文档级 id；请传页面级资料 id（如 pdf-…-p1）');
    if (!source || seen.has(item.id)) throw new Error('资料不存在或重复，请刷新后重试');
    seen.add(item.id);
    if (item.expectedCourses !== undefined && JSON.stringify([...checkedCourses(item.expectedCourses)].sort()) !== JSON.stringify([...source.courses].sort()))
      throw new Error('资料归属已变化，请重新查看整理建议');
    return { id: source.id, courses: checkedCourses(item.courses), previousCourses: source.courses };
  });
  for (const change of changes) state.sources.find(source => source.id === change.id).courses = change.courses;
  return { updated: changes.length, assignments: changes };
}

export function checkedCourseSuggestions(raw, sources) {
  if (!Array.isArray(raw?.proposals)) throw new Error('AI 没有返回可用的资料整理建议');
  const byId = new Map(sources.map(source => [source.id, source]));
  const seen = new Set();
  return raw.proposals.map(item => {
    const source = byId.get(item?.id);
    if (!source || seen.has(item.id)) throw new Error('AI 建议包含未知或重复资料，请重试');
    seen.add(item.id);
    return { id: source.id, title: source.title, courses: checkedCourses(item.courses), expectedCourses: source.courses,
      reason: typeof item.reason === 'string' ? item.reason.slice(0, 500) : '' };
  });
}
