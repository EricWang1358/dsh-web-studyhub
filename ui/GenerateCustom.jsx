import React from 'react';
import { ui, uiFormat } from './i18n.js';
import { Disclosure } from './components/index.js';
import { FormGroup } from './generate-rows.jsx';
import GenerationTransparency, { KindQuotas, RequirementConflicts } from './GenerationTransparency.jsx';
import ReferenceQuestions from './ReferenceQuestions.jsx';
import { deferredView } from './deferred-view.jsx';
import { onceValuesOf } from './generate-form.js';
import { generationRulesOf } from '../lib/courses.js';
import { joinMeta } from './format.js';

// The course's rules are edited inside a fold that is shut when the page opens: their editor and 从样卷提炼 arrive in a chunk of their own, not with the first load.
const CourseRules = deferredView(() => import('./course-rules/GenerateCourseRules.jsx'), { loading: () => null });

/* 创建题组 › 更多选项 › 定制 (#1642): the one place a run is told how to write. The default (题量, 想练什么, 难度 above it) needs nothing from here. Three parts:
   这门课一直用, the course's 出题守则 (saved with the course, the editor 课程设置 uses); 只这一次, the sentences of this run; 考察方式, how many of each type and
   which sample questions to follow. The path of steps (pathMode) takes no sentences or counts of its own, as before. */
export default function GenerateCustom({ data, course, gen, setGen, selectedSources, plannedGoal, focusCount, pathMode, open, onToggle, onImportReference, onRulesDirty }) {
  const rules = generationRulesOf(data, course);
  // 额外要求 inside it: shut unless a sentence is already written.
  const [extraChoice, setExtraChoice] = React.useState(null);
  const samples = (gen.referenceSourceIds || []).length;
  const holds = [rules.length > 0 && uiFormat('本课守则 {0} 条', [rules.length]), onceValuesOf(gen) && ui('额外要求'), Boolean(gen.kindCounts) && ui('各题型题数'),
    samples > 0 && uiFormat('参考样题 {0} 份', [samples])].filter(Boolean);
  return (
    <Disclosure className="generate-custom" bodyClassName="generate-custom__body" data-tour="generate-custom" summary={ui('定制')}
      meta={holds.length ? joinMeta(holds) : ui('出题守则、额外要求、考察方式')} open={open} onToggle={onToggle}>
      <FormGroup title={ui('这门课一直用')} data-tour="generate-course-rules">
        <CourseRules data={data} course={course} onDirtyChange={onRulesDirty} />
      </FormGroup>
      {!pathMode && <FormGroup title={ui('只这一次')}>
        <Disclosure className="generate-extra" bodyClassName="generate-fold__body" data-tour="generate-extra" summary={ui('额外要求（可选）')} meta={ui('推理、错误选项、评分')}
          open={extraChoice ?? onceValuesOf(gen)} onToggle={setExtraChoice}>
          <GenerationTransparency gen={gen} setGen={setGen} sourceIds={selectedSources} sources={data.sources} plannedGoal={plannedGoal} focusCount={focusCount} rules={rules} />
        </Disclosure>
      </FormGroup>}
      <FormGroup title={ui('考察方式')} data-tour="generate-assessment">
        {!pathMode && <KindQuotas gen={gen} setGen={setGen} plannedGoal={plannedGoal} />}
        <ReferenceQuestions sources={data.sources} selected={gen.referenceSourceIds || []} evidenceIds={selectedSources}
          limits={gen.referenceLimits} onLimitsChange={referenceLimits => setGen({ ...gen, referenceLimits })}
          format={gen.referenceFormat} onFormatChange={referenceFormat => setGen({ ...gen, referenceFormat })}
          onChange={ids => setGen({ ...gen, referenceSourceIds: ids })} onImport={onImportReference}
          courses={data.focus?.courses} />
        {!pathMode && <RequirementConflicts gen={gen} sources={data.sources} plannedGoal={plannedGoal} />}
      </FormGroup>
    </Disclosure>
  );
}
