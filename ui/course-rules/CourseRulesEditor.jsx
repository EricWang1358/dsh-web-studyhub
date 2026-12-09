import React, { useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, Hint, IconButton, TextInput, Tooltip } from '../components/index.js';
import { GENERATION_RULE_LIMITS, RECOMMENDED_CODE_READING_RULE, canAddGenerationRule } from '../../lib/contracts/generation-contract.js';
import { useInjectCss } from '../shared.js';
import css from './course-rules.css';

/* The one editor of a course's 出题守则 (#889), in 课程设置 › 更多设置 and in 创建题组 › 更多选项 › 定制 (#1642): the course's rules, each editable in place and with its own
   delete, and a line to add one more. `value` is the list being edited; the form around it saves it (course.save, which trims, drops empty lines and duplicates,
   and refuses more than 12 or a line over 200 characters). `onPendingChange` says whether a line is typed and not yet added. */
const WHY = {
  saved: () => ui('已经有这条守则'),
  long: () => uiFormat('每条最多 {0} 字', [GENERATION_RULE_LIMITS.length]),
  full: () => uiFormat('最多 {0} 条，先删掉一条', [GENERATION_RULE_LIMITS.count]),
};

export function mergePendingRuleDraft(rules, text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { status: 'empty', next: rules };
  const check = canAddGenerationRule(rules, trimmed);
  if (!check.ok) return { status: 'invalid', reason: WHY[check.reason]?.() || ui('这条出题守则无效，请修改后再保存。'), next: rules };
  return { status: 'merged', next: [...rules, trimmed] };
}

export default function CourseRulesEditor({ value, onChange, disabled, draftRef, onPendingChange }) {
  useInjectCss(css, 'study-course-rules');
  const [text, setRawText] = useState('');
  const setText = next => { setRawText(next); onPendingChange?.(Boolean(next.trim())); };
  const check = canAddGenerationRule(value, text);
  if (draftRef) {
    draftRef.current = {
      hasDraft: Boolean(text.trim()),
      resolve: (current = value) => mergePendingRuleDraft(current, text),
      clear: () => setText(''),
    };
  }
  const add = () => { if (!check.ok) return; onChange([...value, text.trim()]); setText(''); };
  const codePresetCheck = canAddGenerationRule(value, RECOMMENDED_CODE_READING_RULE);
  const addCodePreset = () => { if (!codePresetCheck.ok) return; onChange([...value, RECOMMENDED_CODE_READING_RULE]); };
  return (
    <div className="course-rules" data-course-rules="">
      <Hint>{uiFormat('给这门课出题时，规划、出题和审阅都会照这些守则来，每次出题前的「预览本次出题要求」里也能看到。每条一句话，最多 {0} 条；改了守则，之前审阅过的草稿原来的审阅就不再算数。', [GENERATION_RULE_LIMITS.count])}</Hint>
      {value.length > 0 ? <ol className="course-rules__list">
        {value.map((rule, index) => <li key={index} className="course-rules__row">
          <TextInput className="course-rules__input" value={rule} maxLength={GENERATION_RULE_LIMITS.length} disabled={disabled} aria-label={uiFormat('第 {0} 条守则', [index + 1])}
            onChange={(event) => onChange(value.map((item, at) => at === index ? event.target.value : item))} />
          <IconButton icon="close" size="sm" label={uiFormat('删除第 {0} 条守则', [index + 1])} disabled={disabled} onClick={() => onChange(value.filter((_, at) => at !== index))} />
        </li>)}
      </ol> : <Hint>{ui('还没有守则。练习时在「修题」框或「这题有问题」的标签旁点「设为本课守则」，也会加到这里。')}</Hint>}
      <div className="course-rules__add">
        <TextInput className="course-rules__input" value={text} maxLength={GENERATION_RULE_LIMITS.length} disabled={disabled} aria-label={ui('新守则')}
          placeholder={ui('例如：题干要自带情境和条件，不出只有一句空问的题')} onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing) { event.preventDefault(); add(); } }} />
        <Button size="sm" variant="secondary" icon="plus" disabled={disabled || !check.ok} onClick={add}>{ui('添加守则')}</Button>
      </div>
      <div className="course-rules__presets">
        <Tooltip content={ui('适用于编程与工程类课程：优先把大段口述代码执行改成 3–16 行最小可读代码块，并禁止在代码注释里泄题。')} placement="top-start">
          <Button size="sm" variant="quiet" icon="plus" disabled={disabled || !codePresetCheck.ok} onClick={addCodePreset}>
            {codePresetCheck.reason === 'saved' ? ui('已加入代码阅读题推荐守则') : ui('加入代码阅读题推荐守则')}
          </Button>
        </Tooltip>
      </div>
      {!check.ok && check.reason !== 'empty' && <p className="muted small" role="status">{WHY[check.reason]()}</p>}
    </div>
  );
}
