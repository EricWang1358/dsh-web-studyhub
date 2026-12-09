import React from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Checkbox, Chip, Disclosure, SegmentedControl } from '../components/index.js';
import { useInjectCss } from '../shared.js';
import { TokenEstimateView } from '../TokenUsage.jsx';
import css from './coverage.css';
import { COUNT_MAX, COUNT_MIN, COUNT_PRESETS, COVERAGE_CHOICES, CUSTOM_CHOICE, budgetNote, clampCount, coverageChoicePatch, coverageLead, customCountOf, effectiveCoverage, levelNote, levelsLine, suggestCount } from '../generate-form.js';
import { parseTokenBudget } from '../../lib/contracts/coverage-resume.js';
import { autoCompleteOf } from '../../lib/contracts/generation-contract.js';
import { autoLabel, autoLine, cappedLine, levelLabel, materialsForecastLine, raisedLine, tokensText } from './copy.js';

/* 覆盖强度 on the 创建题组 form (phase 3 of docs/plans/coverage-generation): the choice of how completely the chosen materials are covered (精简 / 标准 / 完整), what it means in words, and, BEFORE the run,
   what it means for exactly these materials in one plain line: 「标准：约 343 道题，覆盖 81/81 个部分，分 12 轮，预计 2.10M–2.96M tok · 285–896 次模型调用」. The line is the answer of `usage.estimate`
   for the request the form sends (lib/token-estimate.js: the plan of lib/coverage-plan.js priced from the real prompts), so the number the learner reads is the number the run is planned with.
   A number of questions is for people who want one: it hides under 「自定义题数」, and what does not fit in one round of 30 becomes rounds.
   A plan of several rounds is a choice too: 「自动补到完整」 (the rounds go on one after another by themselves, or the learner presses 补题 for each; default per level: lib/coverage-strength.js) and, hidden
   under 「花费上限」, how many tokens the run may use before it stops at a round boundary. */

/**
 * `level` / `customCount` are the form's (`gen.coverageLevel`, `gen.customCount`); `state` is the estimate of the request (ui/TokenUsage.jsx useUsageEstimate); `stats` the selection's
 * size (ui/generate-form.js selectionStats), for the number the custom field starts from; `enabled` is whether anything is selected.
 * `compact`: the consequences (the plan, the count, the estimate, whether the rounds go on by themselves) are said once by the form around it, under the button: draw only the choices.
 * The control has four choices (精简 / 标准 / 完整 / 自定义) and exactly one is on (generate-form.js effectiveCoverage): 自定义 is a typed number of questions, its field is under the choices and
 * goes away with them. `onChoice(patch)` receives the form fields one pick sets (coverageChoicePatch), so a pick is one change of the form; without it `onLevel` / `onCustom` are called in turn.
 * `part`: 'choice' draws the choices, the number and 自动补到完整 (which belongs to the choice: 精简 does not go on by itself, the others do), 'spend' only 花费上限, for a form that puts the limit elsewhere; without it all are drawn.
 * `onePass`: the run will be written in one pass (lib/one-pass/route.js writesInOnePass), whose density the level's words and the suggested number say (lib/coverage-strength.js densityOf).
 */
/** 「选了 40 份资料，30 份会出题，10 份不会：…」: what the plan does for each chosen material, before the run (lib/coverage-materials.js materialForecast, in the estimate). Nothing for one material. */
export function MaterialsForecast({ coverage }) {
  useInjectCss(css, 'study-coverage');
  const line = materialsForecastLine(coverage?.materials);
  return line ? <p className="cov-materials__note" data-coverage-materials data-missing={(coverage.materials.selected || 0) - (coverage.materials.planned || 0)}>{line}</p> : null;
}

/** The caps that made the plan smaller (the estimate's `coverage.capped`), said under the plan: nothing when none. */
export function PlanCaps({ coverage }) {
  const line = cappedLine(coverage?.capped);
  return line ? <p className="generate-note" data-coverage-capped role="status">{line}</p> : null;
}

export default function CoverageStrength({ level, customCount = '', onLevel, onCustom, onChoice, auto = autoCompleteOf(level), onAuto, budget = '', onBudget, state = { status: 'idle' }, stats, enabled = true, disabled = false, compact = false, part, onePass = false }) {
  useInjectCss(css, 'study-coverage');
  const [picking, setPicking] = React.useState(false);
  const coverage = state.status === 'ready' ? state.estimate?.coverage : null, custom = customCountOf({ customCount });
  const { choice } = effectiveCoverage({ coverageLevel: level, customCount }, { picking }), isCustom = choice === CUSTOM_CHOICE;
  const hint = suggestCount(stats, level, { onePass }), rounds = coverage?.rounds ?? 0, spend = parseTokenBudget(budget);
  const pick = (value) => {
    const patch = coverageChoicePatch(value, { suggested: coverage?.goal ?? hint });
    setPicking(value === CUSTOM_CHOICE);
    if (onChoice) onChoice(patch);
    else { if (patch.coverageLevel) onLevel?.(patch.coverageLevel); onCustom?.(patch.customCount); }
  };
  const choices = part !== 'spend', spending = part !== 'choice';
  return <div className="cov-strength" data-coverage-strength data-level={level} data-choice={choice}>
    {choices && <SegmentedControl label={ui('覆盖强度')} className="cov-strength__levels" value={choice} disabled={disabled}
      options={COVERAGE_CHOICES.map(({ value, label }) => ({ value, label }))} onChange={pick} />}
    {choices && (isCustom ? <div className="cov-strength__custom" data-tour="generate-custom-count">
      <div className="generate-count cov-strength__count">
        <label className="cov-strength__unit" htmlFor="generate-count">{ui('题数')}</label>
        <input id="generate-count" className="cov-strength__input" type="number" min={COUNT_MIN} max={COUNT_MAX} inputMode="numeric" value={customCount} disabled={disabled}
          placeholder={hint ? uiFormat('例如 {0}', [hint]) : ''} aria-describedby="generate-count-note"
          onChange={(event) => onCustom?.(event.target.value)} onBlur={(event) => { if (event.target.value.trim() !== '') onCustom?.(String(clampCount(event.target.value))); else setPicking(false); }} />
        <div className="generate-presets" role="group" aria-label={ui('常用题数')}>
          {COUNT_PRESETS.map((preset) => <Chip key={preset} className="generate-preset" selected={custom === preset} onClick={() => onCustom?.(String(preset))}>{preset}</Chip>)}
        </div>
      </div>
      {coverage?.raised && <p className="generate-note" data-coverage-raised role="status">{raisedLine(coverage.raised)}</p>}
      <p className="generate-note" id="generate-count-note" data-coverage-level-note>{custom
        ? uiFormat('按你填的题数出，题仍按「{0}」的规则分到各个小节；超过 30 道的会分成几轮（每轮最多 30 题），最多 {1} 题。', [levelLabel(level), COUNT_MAX])
        : uiFormat('还没填题数，现在按「{0}」出。', [levelLabel(level)])}</p>
    </div> : <p className="generate-note" data-coverage-level-note>{levelNote(level, { onePass })}</p>)}
    {choices && enabled && !compact && <div className="cov-strength__line" data-coverage-consequence>
      <TokenEstimateView state={state} lead={coverageLead(coverage)} tight />
      {coverage && !custom && <p className="cov-strength__levels-line" data-coverage-levels>{levelsLine(coverage)}</p>}
      <MaterialsForecast coverage={coverage} />
      <PlanCaps coverage={coverage} />
    </div>}
    {choices && onAuto && (!isCustom || rounds > 1) && <div className="cov-strength__auto" data-tour="generate-auto" data-coverage-auto data-auto={auto ? 'on' : 'off'}>
      <Checkbox label={autoLabel()} checked={auto} disabled={disabled} onChange={onAuto} />
      {rounds > 1 && !compact && <p className="generate-note" data-coverage-auto-note>{autoLine(auto, rounds, coverage?.leaves > 0 && Number.isFinite(coverage.firstRoundSections) ? { level: coverage.level, percent: Math.round(coverage.firstRoundSections / coverage.leaves * 100) } : undefined)}</p>}
    </div>}
    {spending && onBudget && <Disclosure className="cov-strength__budget" data-tour="generate-budget" summary={ui('花费上限')} meta={spend ? tokensText(spend) : ui('可选')} defaultOpen={String(budget).trim() !== ''}>
      <div className="generate-count cov-strength__count">
        <label className="cov-strength__unit" htmlFor="generate-budget">{ui('最多用')}</label>
        <input id="generate-budget" className="cov-strength__input cov-strength__input--budget" type="text" inputMode="text" autoComplete="off" value={budget} disabled={disabled} placeholder={ui('例如 2M')}
          aria-describedby="generate-budget-note" aria-invalid={String(budget).trim() !== '' && !spend ? 'true' : undefined} onChange={(event) => onBudget(event.target.value)} />
        <span className="cov-strength__unit">tok</span>
      </div>
      <p className="generate-note" id="generate-budget-note">{budgetNote(budget)}</p>
    </Disclosure>}
  </div>;
}
