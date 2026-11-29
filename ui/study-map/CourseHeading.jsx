import React, { forwardRef } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Combobox, PageHeader } from '../components/index.js';
import { ExamCountdown } from '../CourseSettings.jsx';
import { courseEntries } from '../course-picker-entries.js';
import { useStudy } from '../study-context.jsx';
import { useHandOff } from '../hand-off/use-hand-off.js';

/** The current course as a heading-size course switcher (the home's heading and the review book's title share it): a searchable Combobox ranked like every course
    picker, its trigger the text passed as children. onFocus({ course }) makes another course current (the whole app follows). */
export const CourseSwitch = forwardRef(function CourseSwitch({ data, onFocus, actions = [], children, ...rest }, ref) {
  const focus = data.focus || {};
  return <Combobox ref={ref} variant="heading" label={ui('切换当前课程')} value={focus.course || ''} onChange={(course) => onFocus?.({ course })}
    options={courseEntries({ courses: focus.courses || [], current: focus.course })} searchPlaceholder={ui('搜索课程或章节')}
    emptyText={(query) => uiFormat('没有叫「{0}」的课程或章节', [query])} actions={actions} {...rest}>{children}</Combobox>;
});

/**
 * The home's heading: the current course as a course switcher (a searchable Combobox whose trigger is
 * the heading itself, with the course's settings as a footer action instead of a fake option), else the day's headline.
 * Always the page's title (h1), drawn by PageHeader; `aside` (the way to the 总纲) sits at its right.
 */
export default function CourseHeading({ data, headline, onFocus, onCourseSettings, aside }) {
  const { openModal } = useStudy();
  const handOff = useHandOff();
  const focus = data.focus || {};
  const courses = focus.courses || [];
  const selectedCourse = focus.course === '*' ? '' : focus.course;
  const frame = (title, titleProps) => <PageHeader className="course-header" textClassName="course-header__text" title={title} titleProps={titleProps} actions={aside} />;
  if (!courses.length) return frame(headline, { className: 'course-heading' });
  // Ranked like every course picker (current, recently used, busiest) with "Course / Chapter" names as a tree; parked courses stay reachable, last.
  const actions = [
    ...(selectedCourse ? [{ id: 'focus-intake', label: ui('录入重点…'), icon: 'sparkle', onSelect: () => openModal({ type: 'focusIntake', course: focus.course }) }] : []),
    ...(typeof openModal === 'function' && selectedCourse ? [{ id: 'voice-pack', label: ui('语音带学包…'), icon: 'download', onSelect: () => openModal({ type: 'voicePack', course: focus.course }) }] : []),
    ...(selectedCourse ? [{ id: 'coach-debrief', label: ui('回传语音记录给主教练结算'), icon: 'external', onSelect: () => handOff.send('coach.debrief', { course: focus.course }) }] : []),
    ...(typeof openModal === 'function' ? [{ id: 'companion-build', label: ui('新建交互伴学课…'), icon: 'plus', onSelect: () => openModal({ type: 'companionBuild', course: selectedCourse || '' }) }] : []),
    ...(onCourseSettings && focus.courseId ? [{ id: 'course-settings', label: ui('课程设置…'), icon: 'settings', onSelect: () => onCourseSettings(focus.courseId) }] : []),
  ];
  return frame(<>
      <CourseSwitch data={data} onFocus={onFocus} actions={actions}>{focus.course === '*' ? ui('所有课程') : (focus.course === '' ? ui('未分类课程') : focus.course || headline)}</CourseSwitch>
      <ExamCountdown course={(data.courses || []).find((course) => course.id === focus.courseId)} />
    </>, { className: 'course-heading', 'data-tour': 'home-course' });
}
