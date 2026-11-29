import { boundedGuidance } from '../../../case-study.js';
import { calibrateEstimate, compactEstimate, createTextMeasure, estimateFromState, estimateRun } from '../../../token-estimate.js';
import { calibrationFor } from '../../../estimate-calibration.js';
import { get } from '../../../util.js';
import { NOT_FOUND_LABEL } from './messages.js';

/* What a run is expected to use, kept to set beside what it did use (WP27); never a reason to refuse or fail. */

const objectivesOf = decks => decks.flatMap(deck => (deck?.cards || []).map(card => card.objective));

/** The objectives a generation is told not to repeat. Adding to a deck (or continuing a draft) names that deck and draft alone; a new draft is told about the whole
    library, which lib/batch.js narrows to what its materials could repeat. */
export function existingFor(state, target, draft) {
  const own = objectivesOf([...(target ? [get(state.decks, target.id, NOT_FOUND_LABEL.target)] : []), ...(draft ? [get(state.drafts, draft.id, NOT_FOUND_LABEL.draft)] : [])]);
  return target ? { existing: own, pinnedExisting: own } : { existing: objectivesOf([...state.decks, ...state.drafts]), pinnedExisting: own };
}

function rawEstimate({ s, request, sources, planCount, assignments, plannedSpec, reuse, covering, target, previous }, measure) {
  if (request.case) return estimateRun('case', { language: request.language, ...request.case, sources, questionReferences: request.questionReferences,
    referenceFormat: request.referenceFormat,
    guidance: boundedGuidance(s.sources.filter(source => request.case.guidanceSourceIds.includes(source.id))) }, { measure });
  return estimateRun('generate', { sources, count: planCount, assignments, planned: !!plannedSpec?.rounds?.length, reuse, coverageSections: covering?.request.titles,
    kind: request.kind, kinds: request.kinds, kindCounts: request.kindCounts,
    difficulty: request.difficulty, language: request.language, questionReferences: request.questionReferences, referenceFormat: request.referenceFormat,
    focus: request.focus, ...(request.focusTopics?.length ? { focusTopics: request.focusTopics } : {}),
    // The gap scan is a call a zero-foundation run really makes, so the job's own estimate counts it, as the form's does; a continuation of a draft that already
    // holds gap cards is not scanned again (#1400 review).
    ...(request.learnerLevel ? { learnerLevel: request.learnerLevel } : {}),
    ...(request.learnerLevel === 'zero' && previous?.cards?.some(card => card?.prereqGap === true) ? { skipPrereqGapScan: true } : {}),
    ...(request.focusStatus ? { focusStatus: request.focusStatus } : {}), role: request.role, constraints: request.constraints,
    course: request.course, title: request.title, performance: request.performance, ...existingFor(s, target, previous) }, { measure });
}

/** The estimator's number for what the run still has to do (the console says it, labelled as expected, until the rounds done give a better one): a new run is priced
    like the form priced it, whole. */
function planEstimate({ a, s, request, sources, count, plan, wantsCoverage, roundLimit }, job, factors, { tokenMeter, language }, thinking = null) {
  if (wantsCoverage) {
    const whole = estimateFromState('generate', { sourceIds: sources.map(source => source.id), coverageLevel: a.coverageLevel,
      ...(Number.isInteger(a.count) ? { count: a.count } : {}), kind: a.kind, kinds: a.kinds, language: a.language,
      learnerLevel: request.learnerLevel ?? '', performance: a.performance,
      ...(a.course !== undefined ? { course: a.course } : request?.course ? { course: request.course } : {}),
      ...(request?.focusTopics?.length ? { focusTopics: request.focusTopics } : {}), ...(a.prioritizeFocus === false ? { prioritizeFocus: false } : {}) },
      s, { tokenMeter, language, roundLimit });
    return whole.totalTokens?.high > 0 ? { tokens: calibrateEstimate(whole, factors, thinking).totalTokens } : null;
  }
  if (!(job.estimate.totalTokens?.high > 0 && count > 0)) return null;
  const scale = (count + plan.ahead) / count;
  return { tokens: { low: Math.round(job.estimate.totalTokens.low * scale), high: Math.round(job.estimate.totalTokens.high * scale) } };
}

export async function estimateInto(job, prep, host) {
  try {
    const raw = rawEstimate(prep, createTextMeasure({ tokenMeter: host.tokenMeter }));
    // What this machine's earlier runs taught corrects the range (lib/estimate-calibration.js, #218/#772); the job keeps the uncalibrated stage totals the
    // next ratio is read against. When the run's model is known, only its own runs (and unkeyed history) count; otherwise every run counts.
    const model = prep.model;
    const factors = await calibrationFor().factors({ model, library: prep.root }).catch(() => null);
    // What a call really writes, thinking included, when this machine has measured it (#771): the sample cards the estimate sizes output from are smaller
    // than what a thinking model returns. With no measurement the estimate assumes it (lib/token-estimate.js).
    const thinking = await calibrationFor().outputPerCall({ model, library: prep.root }).catch(() => null);
    job.estimate = compactEstimate(calibrateEstimate(raw, factors, thinking), raw);
    if (!prep.plan) return;
    const priced = planEstimate(prep, job, factors, host, thinking);
    if (priced) prep.plan.estimate = priced;
    if (prep.plan.estimate) job.coverageRun.estimate = prep.plan.estimate;
  } catch { /* an estimate is a convenience */ }
}
