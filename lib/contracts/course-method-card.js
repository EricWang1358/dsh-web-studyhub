// @ts-check
/* Host requests and full-state fallback used by the course-method card. */
export { stageGate } from '../course-method-gate.js';
export { methodProgress } from '../course-method-progress.js';
export { methodStageSchedule } from '../course-method-schedule.js';

/** @typedef {{id?: string, course: string}} CourseMethodSelector */
/** @typedef {CourseMethodSelector & {stageIndex: number}} CourseMethodStageRequest */

/** @param {string | null | undefined} id @param {string} course @returns {CourseMethodSelector} */
export function courseMethodSelector(id, course) {
  return { ...(id ? { id } : {}), course };
}

/** @param {string | null | undefined} id @param {string} course @param {number} stageIndex @returns {CourseMethodStageRequest} */
export function courseMethodStageRequest(id, course, stageIndex) {
  return { ...courseMethodSelector(id, course), stageIndex };
}
