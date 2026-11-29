import React from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button } from '../components/index.js';
import { generationRulesOf } from '../../lib/courses.js';

/* 考试教练 keeps no 出题守则 of its own: a run it starts is the ordinary `generate`, which carries the course's. It says how many, and links to the one block that edits
   them (创建题组 › 更多选项 › 定制, #1642). Nothing is said for a course with none, or when there is no way there. */
export function CoachCourseRules({ data, course, onOpen }) {
  const count = course && onOpen ? generationRulesOf(data, course).length : 0;
  if (!count) return null;
  return <p className="exam-coach-meta" data-coach-course-rules="">
    {uiFormat('出题时会带上本课的 {0} 条出题守则。', [count])}{' '}
    <Button variant="link" size="sm" iconEnd="arrow-right" onClick={() => onOpen(course)}>{ui('查看或修改')}</Button>
  </p>;
}
