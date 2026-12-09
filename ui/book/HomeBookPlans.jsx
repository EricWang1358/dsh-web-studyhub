import React, { useState } from 'react';
import { ui } from '../i18n.js';
import { LoadingState } from '../components/index.js';
import { META_DOT } from '../format.js';
import { crunchWindow } from '../../lib/contracts/store-contract.js';
import { daysUntilExam } from '../../lib/courses.js';
import { lazyBoundary } from '../lazy-boundary.jsx';

const HomeBookPlansBody = lazyBoundary(() => import('../app/modals/LazyDialogs.jsx'), {
  pick: (mod) => mod.HomeBookPlansBody,
  loading: () => <LoadingState label={ui('正在读取学习安排…')} />,
});

/** A single disclosure below the desk. The snapshot decides whether it exists, so responses never insert a row. */
export default function HomeBookPlans({ data, showWeekly, ...actions }) {
  const [open, setOpen] = useState(false);
  const books = new Set(data.bookCourses || []), windowDays = crunchWindow(data.settings?.book);
  const courses = (data.courses || []).filter((course) => books.has(course.name));
  const exams = courses.filter((course) => { const left = daysUntilExam(course.exam); return left !== null && left >= 0 && left <= windowDays; }).map((course) => course.name);
  const weekly = showWeekly ? courses.filter((course) => course.plan?.by === 'weekly' && (course.plan.status ?? 'active') === 'active' && course.active !== false).map((course) => course.name) : [];
  if (!exams.length && !weekly.length) return null;
  return (
    <details className="home-book-plans" data-tour="home-study-plans" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{[exams.length && ui('期末一周'), weekly.length && ui('本周')].filter(Boolean).join(META_DOT)}</summary>
      {open && <HomeBookPlansBody exams={exams} weekly={weekly} revision={data.revision} actions={actions} />}
    </details>
  );
}
