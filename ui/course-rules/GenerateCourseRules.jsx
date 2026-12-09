import React, { useEffect, useRef, useState } from 'react';
import { ui } from '../i18n.js';
import { Button, Hint, useToast } from '../components/index.js';
import { useStudy } from '../study-context.jsx';
import { generationRulesOf, ownGenerationRulesOf } from '../../lib/courses.js';
import { normalizeGenerationRules } from '../../lib/contracts/generation-contract.js';
import CourseRulesEditor from './CourseRulesEditor.jsx';
import CoursePaperRules from './CoursePaperRules.jsx';
import { rebaseRules, rulesDirty } from './rule-draft.js';

/* 这门课一直用 (#1642): the course's 出题守则 edited on 创建题组 itself, with the course settings' editor and its 从样卷提炼. The same course.save writes them.
   Only the course's own rules are lines here; a parent course's are said and left where they are, so saving never copies them into the child.
   Nothing is written before 保存本课守则; `onDirtyChange` tells the form, so a run is never started as if an unsaved rule counted. */
export default function GenerateCourseRules({ data, course, disabled, onDirtyChange }) {
  if (!course) return <Hint>{ui('选好新题组放进的课程后，才能给这门课立守则。')}</Hint>;
  return <CourseRulesForm key={`${data.root}\0${course}`} data={data} course={course} disabled={disabled} onDirtyChange={onDirtyChange} />;
}

function CourseRulesForm({ data, course, disabled, onDirtyChange }) {
  const { act, busy } = useStudy();
  const toast = useToast();
  const saved = ownGenerationRulesOf(data, course);
  const inherited = generationRulesOf(data, course).filter(rule => !saved.includes(rule));
  const [draft, setDraft] = useState({ base: saved, value: saved });
  if (JSON.stringify(draft.base) !== JSON.stringify(saved)) setDraft({ base: saved, value: rebaseRules(draft.value, draft.base, saved) });
  const [typed, setTyped] = useState(false);
  const pending = useRef(null);
  const dirty = typed || rulesDirty(draft.value, saved);
  // `onDirtyChange` is the page's state setter: stable, so leaving the form (another course, another tab) is what takes the warning away.
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const change = value => setDraft(current => ({ ...current, value }));
  const save = async () => {
    // A line typed but not yet added is saved with the rest, as 保存课程信息 does.
    const line = pending.current?.resolve(draft.value);
    if (line?.status === 'invalid') { toast.error(line.reason); return; }
    const next = normalizeGenerationRules(line?.status === 'merged' ? line.next : draft.value);
    try {
      if (await act('course.save', { name: course, generationRules: next }, undefined, { rethrow: true }) === undefined) return;
      pending.current?.clear();
      change(next);
      toast.success(ui('本课守则已保存'));
    } catch (error) { toast.error(error); }
  };
  // These fields stand inside the generate form: Enter in one of them must not start a run.
  const keepFromSubmitting = event => { if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault(); };
  return (
    <div className="course-rules" onKeyDown={keepFromSubmitting}>
      {inherited.length > 0 && <div data-course-rules-inherited="">
        <Hint>{ui('上级课程的守则也会带上，要改请到那门课：')}</Hint>
        <ul className="course-rules__list">{inherited.map(rule => <li key={rule} className="generate-note">{rule}</li>)}</ul>
      </div>}
      <CourseRulesEditor value={draft.value} onChange={change} disabled={disabled} draftRef={pending} onPendingChange={setTyped} />
      <CoursePaperRules data={data} course={course} value={draft.value} onChange={change} disabled={disabled}
        saveHint={ui('加入后可以编辑。点击「保存本课守则」后才会用于出题。')} />
      {dirty && <div className="course-rules__save">
        <Button size="sm" variant="secondary" icon="check" lock={busy} disabled={disabled} data-course-rules-save="" onClick={save}>{ui('保存本课守则')}</Button>
        <Hint>{ui('还没保存：现在出题带的仍是已保存的守则。')}</Hint>
      </div>}
    </div>
  );
}
