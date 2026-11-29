import { daysUntilExam } from '../lib/courses.js';
import { uiFormat } from './i18n.js';

export const EXAM_SOON_DAYS = 7;

/** Closest exam from today through the next seven days among the courses in use. */
export function nearestUpcomingExam(courses = [], now = new Date(), allowedCourses) {
  let nearest = null;
  for (const course of courses) {
    if (!course?.name || course.active === false || (allowedCourses && !allowedCourses.has(course.name))) continue;
    const days = daysUntilExam(course.exam, now);
    if (days !== null && days >= 0 && days <= EXAM_SOON_DAYS && (!nearest || days < nearest.days)) {
      nearest = { course: course.name, days };
    }
  }
  return nearest;
}

/** The exam hub follows the library's course. A legacy snapshot with no focus shows all courses. */
export function upcomingExamInFocus(data, now = new Date()) {
  const scope = data.focus?.course ?? '*';
  return nearestUpcomingExam(data.courses || [], now, scope === '*' ? undefined : new Set([scope]));
}

export function examSoonText({ course, days }) {
  if (days === 0) return uiFormat('「{0}」今天考试', [course]);
  if (days === 1) return uiFormat('「{0}」明天考试', [course]);
  return uiFormat('「{0}」{1} 天后考试', [course, days]);
}
