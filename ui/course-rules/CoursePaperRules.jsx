import React, { useMemo, useState } from 'react';
import { Button, Checkbox, Disclosure, Field, Hint, InlineMessage, Select } from '../components/index.js';
import { useStudy } from '../study-context.jsx';
import { estimateSummary } from '../token-usage.js';
import { ui, uiFormat } from '../i18n.js';
import { useAsyncAction } from '../use-async.js';
import { coursePaperDocuments } from '../../lib/contexts/generation/paper-selection.js';
import { GENERATION_RULE_LIMITS, addGenerationRule, canAddGenerationRule } from '../../lib/contracts/generation-contract.js';
import { displayTitle } from '../../lib/contracts/materials/document-groups.js';
import { useInjectCss } from '../shared.js';
import css from './course-rules.css';

const ACTION = 'generation.courseRules.extract';
const NONE = { value: '', label: '—' };

/** `saveHint`: which button of the form around it saves what is added (课程设置's by default). */
export default function CoursePaperRules({ data, course, value, onChange, disabled, saveHint }) {
  useInjectCss(css, 'study-course-rules');
  return <Disclosure summary={ui('从样卷提炼守则')} lazy>
    <PaperRuleForm key={`${data.root}\0${course}`} data={data} course={course} value={value} onChange={onChange} disabled={disabled} saveHint={saveHint} />
  </Disclosure>;
}

function PaperRuleForm({ data, course, value, onChange, disabled, saveHint }) {
  const { call } = useStudy();
  const [first, setFirst] = useState(''), [second, setSecond] = useState('');
  const [preview, setPreview] = useState(null), [candidates, setCandidates] = useState(null);
  const [chosen, setChosen] = useState([]);
  const { run, working, error, clearError } = useAsyncAction({ exclusive: true });
  const options = useMemo(() => coursePaperDocuments(data, course, data.sources || [])
    .filter(item => item.chars > 0).map(item => ({ value: item.key, label: displayTitle(item.title) || item.key, wrap: true })), [course, data]);
  const papers = [first, second].filter(Boolean);
  const room = Math.max(0, GENERATION_RULE_LIMITS.count - value.length);
  const selectedPapersExist = papers.length > 0 && papers.every(key => options.some(option => option.value === key));
  const locked = disabled || Boolean(working);
  const reset = () => { setPreview(null); setCandidates(null); setChosen([]); clearError(); };
  const inspect = () => run('estimate', async () => {
    reset();
    setPreview(await call(ACTION, { course, papers, estimate: true }));
  });
  const extract = () => run('extract', async () => {
    setCandidates(null); setChosen([]);
    const result = await call(ACTION, { course, papers, selection: preview.selection });
    setCandidates(result.candidates);
  });
  const existing = value.map(rule => rule.trim());
  const selected = chosen.filter(text => canAddGenerationRule(existing, text).ok);
  const add = () => {
    if (!selectedPapersExist) return;
    onChange(selected.reduce((rules, text) => addGenerationRule(rules, text), value));
    setChosen([]);
  };

  if (!options.length) return <Hint>{ui('先导入样卷并归到这门课，再来提炼守则。')}</Hint>;
  return <div className="course-rules" aria-busy={Boolean(working)}>
    <Hint>{ui('选择 1–2 份样卷。提炼会把选中样卷的可读文字交给模型，供你挑选守则。')}</Hint>
    <Field label={ui('样卷')} width="full">
      <Select options={[NONE, ...options.filter(option => option.value !== second)]} value={first} disabled={locked}
        onChange={key => { setFirst(key); if (!key) setSecond(''); reset(); }} />
    </Field>
    {options.length > 1 && first && <Field label={ui('第二份样卷（可选）')} width="full">
      <Select options={[NONE, ...options.filter(option => option.value !== first)]} value={second} disabled={locked}
        onChange={key => { setSecond(key); reset(); }} />
    </Field>}
    <div className="course-rules__presets">
      <Button size="sm" variant="secondary" disabled={locked || !room || !selectedPapersExist} onClick={inspect}>{ui('估算用量')}</Button>
      {preview && <Button size="sm" variant="secondary" busy={working === 'extract'} busyLabel={ui('正在提炼守则…')} lock={Boolean(working)} disabled={disabled || !room || !selectedPapersExist || Boolean(candidates)} onClick={extract}>
        {ui('提炼守则')}
      </Button>}
    </div>
    {working === 'estimate' && <Hint>{ui('正在估算用量…')}</Hint>}
    {preview && <Hint>{estimateSummary(preview.estimate)}</Hint>}
    {error && <InlineMessage tone="error">{error}</InlineMessage>}
    {!room && <Hint>{uiFormat('最多 {0} 条，先删掉一条', [GENERATION_RULE_LIMITS.count])}</Hint>}
    {candidates?.length === 0 && <Hint>{ui('模型没有提炼出附有样卷原文的守则。可以换一份样卷再试。')}</Hint>}
    {candidates?.length > 0 && <>
      <ol className="course-rules__list">
        {candidates.map(({ text, evidence }) => {
          const alreadyAdded = existing.includes(text);
          return <li key={text}>
            <Checkbox label={text} checked={selected.includes(text)} disabled={locked || alreadyAdded || (!selected.includes(text) && selected.length >= room)}
              hint={alreadyAdded ? ui('已经有这条守则') : undefined}
              onChange={checked => setChosen(current => checked ? [...current, text] : current.filter(rule => rule !== text))} />
            {evidence.map(({ sourceId, title, page, quote }, index) => <Hint key={`${sourceId}\0${index}`}>
              {uiFormat('{0} · “{1}”', [page !== null ? `${title} · ${uiFormat('第 {0} 页', [page])}` : title, quote])}
            </Hint>)}
          </li>;
        })}
      </ol>
      <Button size="sm" variant="secondary" disabled={locked || !selectedPapersExist || !selected.length} onClick={add}>{ui('添加勾选的守则')}</Button>
      <Hint>{saveHint ?? ui('加入后可以编辑。点击「保存课程信息」后才会用于出题。')}</Hint>
    </>}
  </div>;
}
