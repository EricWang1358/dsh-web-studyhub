import React, { useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, InlineMessage, LoadingState } from '../components/index.js';
import { useStudy } from '../study-context.jsx';
import { useInjectCss } from '../shared.js';
import { useLiveEffect } from '../use-async.js';
import { META_DOT } from '../format.js';
import { crunchWindow } from '../../lib/book-settings.js';
import { daysUntilExam } from '../../lib/courses.js';
import { localDate } from '../../lib/board-model.js';
import CrunchDay from './CrunchDay.jsx';
import { weekText } from './crunch-words.js';
import { weeklyPoints } from './WeeklyDays.jsx';
import css from './book.css';

const courseName = course => course || ui('未分类课程');

function ExamPlan({ entry, onOpenBook, onPractice, onExamRun }) {
  const { course, today } = entry;
  const title = uiFormat('期末一周 · {0}', [courseName(course)]);
  return <section className="crunch-card" aria-label={title} data-course={course}>
    <p className="crunch-card__eyebrow">{title}</p>
    <CrunchDay course={course} daysLeft={entry.daysLeft} day={today} points={entry.points} max={5}
      onRead={point => onOpenBook(course, { target: point.key, view: today.mode === 'flip' ? 'flip' : null })}
      onPractice={point => onPractice(course, point)} onFlip={() => onOpenBook(course, { view: 'flip' })}
      onMore={() => onOpenBook(course, { view: 'today' })} onMockStarted={onExamRun} />
    <Button iconEnd="arrow-right" variant="link" size="sm" className="crunch-card__open" data-usage="home.crunch" onClick={() => onOpenBook(course, { view: 'today' })}>{ui('打开复习全书')}</Button>
  </section>;
}

function WeeklyPlan({ entry, onOpenBook, onPractice, onExamRun }) {
  const { course, schedule } = entry, day = schedule.today, points = weeklyPoints(entry, day);
  const title = uiFormat('本周 · {0}', [courseName(course)]);
  return <section className="crunch-card" aria-label={title} data-course={course}>
    <p className="crunch-card__eyebrow">{title}</p>
    <p className="crunch-card__week"><strong>{weekText(schedule.weekly)}</strong></p>
    {day && points.length > 0 && <CrunchDay course={course} day={day} points={points} max={5}
      onRead={point => onOpenBook(course, { target: point.key })} onPractice={point => onPractice(course, point)}
      onMore={() => onOpenBook(course, { view: 'plan' })} onMockStarted={onExamRun} />}
    <Button iconEnd="arrow-right" variant="link" size="sm" className="crunch-card__open" data-usage="home.weekly" onClick={() => onOpenBook(course, {})}>{ui('打开复习全书')}</Button>
  </section>;
}

function Plans({ exams, weekly, revision, actions }) {
  useInjectCss(css, 'study-book');
  const { call } = useStudy();
  const date = localDate(), key = JSON.stringify([exams, weekly, date]);
  const [answer, setAnswer] = useState(null);
  useLiveEffect(isLive => {
    const requests = [...(exams.length ? [call('book.crunch', { all: true, date })] : []),
      ...weekly.map(course => call('course.plan', { course, date }))];
    void Promise.allSettled(requests).then(results => {
      if (!isLive()) return;
      const [crunch, ...weeks] = exams.length ? results : [null, ...results];
      setAnswer({ key,
        exams: (crunch?.value?.courses || []).filter(entry => entry.today && exams.includes(entry.course)),
        weeks: weeks.map(result => result.value).filter(entry => entry?.status === 'ok' && entry.schedule?.weekly),
        error: results.find(result => result.status === 'rejected')?.reason,
      });
    });
  }, [call, key, revision]);
  if (answer?.key !== key) return <LoadingState label={ui('正在读取学习安排…')} />;
  return <>
    {answer.error && <InlineMessage tone="error">{answer.error.message || String(answer.error)}</InlineMessage>}
    {answer.exams.map(entry => <ExamPlan key={entry.course} entry={entry} {...actions} />)}
    {answer.weeks.map(entry => <WeeklyPlan key={entry.course} entry={entry} {...actions} />)}
    {!answer.error && !answer.exams.length && !answer.weeks.length && <p className="muted">{ui('没有到期复习或待学内容')}</p>}
  </>;
}

/** A single disclosure below the desk. The snapshot decides whether it exists, so responses never insert a row. */
export default function HomeBookPlans({ data, showWeekly, ...actions }) {
  const [open, setOpen] = useState(false);
  const books = new Set(data.bookCourses || []), windowDays = crunchWindow(data.settings?.book);
  const courses = (data.courses || []).filter(course => books.has(course.name));
  const exams = courses.filter(course => { const left = daysUntilExam(course.exam); return left !== null && left >= 0 && left <= windowDays; }).map(course => course.name);
  const weekly = showWeekly ? courses.filter(course => course.plan?.by === 'weekly' && (course.plan.status ?? 'active') === 'active' && course.active !== false).map(course => course.name) : [];
  if (!exams.length && !weekly.length) return null;
  return <details className="home-book-plans" data-tour="home-study-plans" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{[exams.length && ui('期末一周'), weekly.length && ui('本周')].filter(Boolean).join(META_DOT)}</summary>
    {open && <Plans exams={exams} weekly={weekly} revision={data.revision} actions={actions} />}
  </details>;
}
