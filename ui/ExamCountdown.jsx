import React from 'react';
import { ui, uiFormat } from './i18n.js';
import { useInjectCss } from './shared.js';
import { Tooltip } from './components/index.js';
import { daysUntilExam } from '../lib/courses.js';
import css from './exam-countdown.css';

export const EXAM_FORMAT_LABELS = Object.freeze({ 'open-book-case': '开卷案例', 'closed-book': '闭卷', mixed: '混合', other: '其他' });
export const examFormatLabel = (format) => ui(EXAM_FORMAT_LABELS[format] || EXAM_FORMAT_LABELS.other);

/** "距考试 N 天" for the library heading; null without a date or once the exam is past. */
export function examCountdown(exam, now = new Date()) {
  const days = daysUntilExam(exam, now);
  if (days === null || days < 0) return null;
  const label = days === 0 ? ui('今天考试') : days === 1 ? ui('距考试 1 天') : uiFormat('距考试 {0} 天', [days]);
  return { days, text: label, format: exam.format && exam.format !== 'other' ? examFormatLabel(exam.format) : '' };
}

export function ExamCountdown({ course, now }) {
  useInjectCss(css, 'study-exam-countdown');
  const countdown = course?.exam ? examCountdown(course.exam, now) : null;
  if (!countdown) return null;
  return (
    <Tooltip layer content={course.exam.date}>
      <small className="course-heading-exam" tabIndex={0}>
        {countdown.text}{countdown.format ? ` · ${countdown.format}` : ''}
      </small>
    </Tooltip>
  );
}
