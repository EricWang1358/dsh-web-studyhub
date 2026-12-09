/* What a question-generation job says to the learner (P15, P26–P29): plain
   words in the UI language, keyed by the backend's stable stage codes, with a
   fix for failures. Raw provider/engine prose is only shown behind 技术详情. */
import { ui, uiFormat, getUiLanguage, uiIsEnglish } from './i18n.js';
import { isActiveJob, supplementJobLabel } from './job-visibility.js';
import { JOB_STATUS, JOB_TYPES, stageCodeOf, stepStageCode, stageArgsOf } from '../lib/contracts/job-contract.js';
import { countDocuments } from '../lib/source-groups.js';
import { GENERATION_SETTINGS_DEFAULTS, normalizeGenerationSettings, resolveGenerationRequest } from '../lib/generation-settings.js';
import { depthOf } from '../lib/contexts/generation/presets.js';
import { DIMENSIONS, issueCode, reasonLabel } from './quality-reasons.js';
import { classifyFailure } from '../lib/generation-failure.js';
import { formatClauses } from './format.js';
import { USAGE_STAGES, stageUsage } from '../lib/stage-usage.js';
import { jobPart, partTitle } from './deck-parts.js';
import { redactDiagnosticSecrets } from './diagnostic-log.js';

/** The generate form after a job starts: one source of the defaults (P27). */
export const GENERATION_DEFAULTS = Object.freeze({ kind: GENERATION_SETTINGS_DEFAULTS.kind, kinds: GENERATION_SETTINGS_DEFAULTS.kinds, count: GENERATION_SETTINGS_DEFAULTS.count,
  difficulty: GENERATION_SETTINGS_DEFAULTS.difficulty, focus: GENERATION_SETTINGS_DEFAULTS.focus, notation: GENERATION_SETTINGS_DEFAULTS.notation, role: '',
  learnerLevel: GENERATION_SETTINGS_DEFAULTS.learnerLevel,
  // 覆盖强度 (lib/coverage-strength.js): the form plans by level; a number of questions is only sent when the learner types one (`customCount`).
  coverageLevel: GENERATION_SETTINGS_DEFAULTS.coverageLevel, customCount: '',
  // 写法 (lib/contexts/generation/presets.js): the form's depth starts as the saved one; a choice on the form is sent with that run only (generate-form.js generationRequest).
  depth: depthOf(GENERATION_SETTINGS_DEFAULTS),
  // 花费上限 is typed as 800K / 2.5M (lib/coverage-run.js parseTokenBudget) and optional. (自动补到完整 has no default of its own: it follows the level until the learner ticks it, `gen.autoComplete`.)
  tokenBudget: '' });

export function generationFormDefaults(saved, language = getUiLanguage()) {
  const { performance: _performance, ...content } = resolveGenerationRequest(saved, {}, { language });
  // 覆盖强度 is the form's own default (Settings > 出题偏好): a request resolved for an assistant carries none.
  const settings = normalizeGenerationSettings(saved);
  return { ...GENERATION_DEFAULTS, ...content, coverageLevel: settings.coverageLevel, depth: depthOf(settings) };
}

const sameValue = (left, right) => Object.is(left, right) || (Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, at) => item === right[at]));

/** Only inherited defaults follow a settings update; typed choices stay put. */
export function syncGenerationDefaults(current, before, after) {
  let next = current;
  for (const [key, value] of Object.entries(current)) {
    if (!Object.hasOwn(after, key) || !sameValue(value, before[key]) || sameValue(value, after[key])) continue;
    if (next === current) next = { ...current };
    next[key] = after[key];
  }
  return next;
}

/** Start another deck with saved content defaults and the learner's role. */
export const freshGeneration = (gen = {}, saved, language = getUiLanguage()) => {
  const { autoComplete: _chosen, referenceSourceIds: _refs, referenceLimits: _rl, referenceFormat: _rf, kindCounts: _kc, moduleOverrides: _mo, ...rest } = gen;
  return { ...rest,
    ...(saved === undefined ? { kind: GENERATION_DEFAULTS.kind, kinds: GENERATION_DEFAULTS.kinds, count: GENERATION_DEFAULTS.count, focus: '', notation: GENERATION_DEFAULTS.notation, learnerLevel: GENERATION_DEFAULTS.learnerLevel, coverageLevel: GENERATION_DEFAULTS.coverageLevel, customCount: '', tokenBudget: '', depth: GENERATION_DEFAULTS.depth }
      : generationFormDefaults(saved, language)), role: gen.role ?? '', title: '', course: undefined };
};

/** A model's label as the host words it, "<provider> · <model>", in the page's language: the desktop names a provider from its Chinese presets (智谱 GLM, 硅基流动,
    OpenAI 兼容接口), which an English page translates part by part; model ids and the plugin's own provider ids pass through as they are. One place, so the top bar's
    chip and the first-run line say the same words. */
const labelInUiLanguage = (label) => (label ? String(label).split(' · ').map((part) => ui(part)).join(' · ') : '');

/** Plan contract C3 first (`data.model`), then the legacy `modelReady` flag. */
export function modelReadiness(data) {
  const model = data?.model;
  if (model && typeof model === 'object' && typeof model.ready === 'boolean')
    return { ready: model.ready, reason: model.reason || (model.ready ? 'ok' : 'unknown'), label: labelInUiLanguage(model.label) };
  const ready = !!data?.modelReady;
  return { ready, reason: ready ? 'ok' : 'no-route', label: '' };
}

/** Materials as the learner counts them: a PDF is one material, not one per page. */
export const documentCount = countDocuments;

/** @param {import('../lib/contracts/job-contract.js').JobStageInput | null | undefined} job */
export const jobCode = (job) => (typeof job?.stageCode === 'string' && job.stageCode) || stageCodeOf(job);
const draftOf = (job, drafts = []) => (job?.draftId && drafts.find((draft) => draft.id === job.draftId)) || null;
const ownProse = (job) => job?.type === JOB_TYPES.DRAFT_PUBLISH || job?.type === JOB_TYPES.DRAFT_REPAIR;
/* What became of a finished run's draft, once the library's decks are known (`decks` is the library's; a caller that does not pass them claims nothing). 'waiting': still in the drafts. 'published': a deck took its id, or the deck it was merged into as its next part exists (the request records mergeTargetId). 'gone': neither, e.g. it was discarded. */
const draftFate = (job, drafts = [], decks) => !Array.isArray(decks) || jobCode(job) !== 'done' || ownProse(job) || !job?.draftId ? null
  : drafts.some((draft) => draft.id === job.draftId) ? 'waiting'
  : decks.some((deck) => deck.id === job.draftId || (job.mergeTargetId && deck.id === job.mergeTargetId)) ? 'published' : 'gone';

/** Where a job is, as a short status. */
export function stageCodeLabel(code) {
  return ({
    queued: ui('排队中，前面的任务完成后开始'),
    planning: ui('正在提取知识点与原文'),
    blueprinting: ui('正在确定答案与情景'),
    authoring: ui('正在出题'),
    reviewing: ui('正在审阅题目'),
    repairing: ui('正在修复没通过的题'),
    publishing: ui('正在检查并发布'),
    cancelling: ui('正在停止…'),
    cancelled: ui('已停止'),
    done: ui('草稿已生成，检查后即可发布'),
    partial: ui('草稿已保存，但少了一些题'),
    failed: ui('没有完成'),
  })[code] || '';
}

const STAGE_ROW_LABEL = { plan: '提取知识点与原文', blueprint: '确定答案与情景', author: '出题与自查', review: '独立审阅', repair: '修复题目' };
/** The generation details' per-stage table: what each stage used (tokens, calls, seconds) next to what the estimate said, in stage order. */
export function stageUsageRows(job = {}) {
  // The per-stage range the headline was the sum of (calibrated, thinking included), not the raw one the next ratio is read against (#771 gate L1).
  const used = stageUsage(job), estimated = job.estimate?.shownStageTotals || job.estimate?.stageTotals || {};
  return USAGE_STAGES.filter((code) => used[code]).map((code) => ({ code, label: ui(STAGE_ROW_LABEL[code]), ...used[code],
    estimate: estimated[code] ? { low: estimated[code].low, high: estimated[code].high } : null }));
}

/** One finished or running model step, as a noun for the execution list. */
function stepCodeLabel(code) {
  return ({
    planning: ui('提取知识点与原文'),
    blueprinting: ui('确定答案与情景'),
    authoring: ui('出题与自查'),
    reviewing: ui('独立审阅'),
    repairing: ui('修复题目'),
    publishing: ui('发布检查'),
  })[code] || '';
}

/** Generation prose from an older backend without codes, in Chinese (kept for unknown steps). */
export function legacyStageText(stage = '') {
  if (uiIsEnglish()) return stage;
  return String(stage).replace(/^Part (\d+)\/(\d+) · /, '第 $1/$2 批 · ')
    .replace(/Generation reached its (\d+)-minute total budget; approved questions were retained/, '已达到 $1 分钟执行时限；已验收题目已保留')
    .replace(/Generation reached its (\d+)-minute budget for this round; approved questions were retained/, '这一轮已达到 $1 分钟时限；已验收题目已保留')
    .replace(/Generation reached its (\d+)-token budget; approved questions were retained/, '已达到 $1 token 的预算上限；已验收题目已保留')
    .replace(/Draft ready with (\d+)\/(\d+) questions; (\d+) part\(s\) failed/, '草稿已保留 $1/$2 题；$3 批未完成')
    .replace(/Group (\d+)\/(\d+)/g, '第 $1/$2 组')
    .replace(/Parallel generation · up to (\d+) batches/, '并行生成 · 最多 $1 批同时进行')
    .replace('Planning evidence and learning targets', '生成前：规划考点与证据边界')
    .replace('Preparing supported answers and scenarios', '确定答案与情景')
    .replace('Self-checking and improving every question', '生成后：逐题自查与改写')
    .replace('Writing and self-checking questions', '出题与自查')
    .replace('Writing source-grounded questions', '出题')
    .replace('Checking citations, coverage and distractors', '核验引用与题目结构')
    .replace('Reviewing ambiguity and source support', '独立审阅')
    .replace('Repairing flagged questions', '修复审阅发现的问题')
    .replace('Reviewing repaired questions', '复审修复后的题目')
    .replace('Reviewing retained questions', '单独验收保留的合格题目')
    .replace('Waiting for the previous generation', '等待前面的任务')
    .replace('Draft ready for review', '草稿已就绪')
    .replace(/Fill round (\d+) · (\d+) still missing/, '补做第 $1 轮 · 还差 $2 题')
    .replace('Fill rounds finished', '补做完成')
    .replace(/Completed (\d+)\/(\d+) parts/, '已完成 $1/$2 批')
    .replace(/Retrying (\d+) failed part\(s\) · fill round (\d+)/, '重试 $1 个未完成的批次 · 第 $2 轮')
    .replace(/Dropping (\d+) question\(s\) that did not pass review/, '丢弃 $1 道没通过审阅的题')
    .replace('Writing replacement questions from reserve targets', '用备用考点补写题目');
}

/**
 * A `stage` line of the log in the UI language, from the arguments recorded by `stageArgsOf` (「并行生成 · 最多 3 批同时进行」,
 * 「生成前：规划考点与证据边界 · 第 2/4 组」). A record from before the args were kept is read by its prose; a stage nothing knows is the prose, translated as far as legacyStageText can.
 */
export function stageEventText(args, text = '') {
  const found = args && typeof args.stage === 'string' ? args : stageArgsOf(text);
  if (!found) return legacyStageText(text);
  const planning = ui('生成前：规划考点与证据边界');
  switch (found.stage) {
    case 'planning':
      if (found.fill) return uiFormat('{0} · 补做第 {1} 轮', [planning, found.fill]);
      return found.groups > 1 ? uiFormat('{0} · 第 {1}/{2} 组', [planning, found.group, found.groups]) : planning;
    case 'weighing': return uiFormat('{0} · 评估各小节的重要性', [planning]);
    case 'parallel': return uiFormat('并行生成 · 最多 {0} 批同时进行', [found.batches]);
    default: return legacyStageText(text);
  }
}

/** A step of the execution list: its batch and what it did. */
export function stepLabel(step, job = {}) {
  if (ownProse(job)) return step?.stage || '';
  const code = stepStageCode(step), base = stepCodeLabel(code);
  if (!base) return legacyStageText(step?.stage);
  const group = /Group (\d+)\/(\d+)/.exec(step.stage || '');
  if (group && Number(group[2]) > 1) return uiFormat('第 {0}/{1} 组 · {2}', [group[1], group[2], base]);
  return step.part && job.parts > 1 ? uiFormat('第 {0}/{1} 批 · {2}', [step.part, job.parts, base]) : base;
}

export function jobDeckName(job = {}, drafts = []) {
  // A new draft that will be the next part of a deck (lib/deck-parts.js): 「期中复习 · 第二部分」, the same title the 任务 console gives it.
  const part = jobPart(job);
  if (part?.deckTitle) return partTitle(part.deckTitle, part.n);
  return job.deckTitle || (job.type === JOB_TYPES.SUPPLEMENT && job.targetTitle) || draftOf(job, drafts)?.title || job.targetTitle || ui('新题组');
}

const incomplete = (job) => jobCode(job) === 'partial' && !ownProse(job);
/* A finished partial card describes the draft it left behind, and the draft has moved on since: a top-up may have added
   questions. The count and what is missing are read from the draft as it is now, falling back to what the job saw. */
function standing(job, draft) {
  const requested = job.requestedTotal || draft?.editorial?.requested || 0, saved = draft ? draft.cards?.length ?? 0 : job.savedCount ?? 0;
  return { requested, saved, missing: Math.max(0, requested - saved) };
}

/** Saved questions, with the denominator belonging to the same scope. A continued
 * job's count is only this top-up; requestedTotal is the whole draft's target. */
export function jobSavedProgress(job = {}, drafts = []) {
  if (ownProse(job) || !(job.requestedTotal > 0)) return null;
  const supplement = job.type === JOB_TYPES.SUPPLEMENT, draft = draftOf(job, drafts);
  const saved = supplement ? job.savedCount ?? 0 : Math.max(job.savedCount ?? 0, draft?.cards?.length ?? 0);
  // A job that started from a draft counts the questions IT writes over the ones it was asked for (the draft's own count would read 86/86 before it began; lib/job-contract.js detail.own).
  if (!supplement && Number.isFinite(job.savedAtStart) && job.askedQuestions > 0)
    return { saved: Math.max(0, saved - job.savedAtStart), total: job.askedQuestions, label: ui('本次已保存'), note: uiFormat('草稿共 {0} 题', [saved]) };
  return { saved, total: job.requestedTotal,
    label: supplement ? job.publication || job.origin === 'selection' ? ui('本次已补入') : ui('本次已保存') : ui('草稿已保存'),
    note: supplement && job.publication?.total >= 0 ? uiFormat('题组现有 {0} 题', [job.publication.total])
      : job.continued && job.count > 0 ? uiFormat('本次计划补 {0} 题', [job.count]) : '' };
}

/** Collapse only identical batch causes; callers keep the untouched log available. */
export function repeatedJobFailure(text = '') {
  const raw = String(text), parts = raw.split(/(?:;\s*|\n)(?=Part \d+:)/).map(line => /^Part \d+:\s*([\s\S]+)$/.exec(line.trim()));
  if (parts.length < 2 || parts.some(part => !part || part[1] !== parts[0][1])) return null;
  return { count: parts.length, cause: parts[0][1], raw };
}

/** The card's first line: what happened to which deck. */
export function jobHeadline(job = {}, drafts = [], { decks } = {}) {
  const name = jobDeckName(job, drafts), named = (label) => uiFormat('{0} ·「{1}」', [label, name]);
  if (job.type === JOB_TYPES.SUPPLEMENT) {
    const label = supplementJobLabel(job);
    return named(uiFormat(label.text, label.args || []));
  }
  if (job.type === JOB_TYPES.DRAFT_PUBLISH)
    return named(job.status === 'queued' ? ui('发布检查排队中') : job.status === 'running' ? ui('正在检查并发布题组')
      : job.status === 'failed' ? ui('发布未完成') : job.rejected ? job.accepted ? ui('已发布部分题目') : ui('题目未通过发布检查') : ui('题组已发布'));
  if (job.type === JOB_TYPES.DRAFT_REPAIR)
    return named(job.status === 'running' ? ui('后台修题中') : job.status === 'queued' ? ui('修题排队中')
      : job.status === 'failed' ? job.savedCount ? uiFormat('修题中断 · {0}/{1} 题已修好', [job.savedCount, job.count]) : ui('未修好题目')
        : job.status === 'partial' ? uiFormat('部分修好 · {0}/{1} 题', [job.savedCount, job.count])
          : job.status === JOB_STATUS.CANCELLING ? ui('正在停止修题')
            : job.status === 'cancelled' ? ui('修题已取消') : uiFormat('全部修好 · {0}/{1} 题', [job.savedCount, job.count]));
  // Case papers (WP12) read as cases; queueing and stopping read as any generation.
  if (job.kind === 'case' && !['queued', JOB_STATUS.CANCELLING, 'cancelled'].includes(jobCode(job))) {
    const code = jobCode(job);
    if (code === 'done') return job.publication ? uiFormat('案例「{0}」已导入，{1} 题已批改', [name, job.graded || 0]) : uiFormat('案例「{0}」草稿已生成', [name]);
    if (code === 'failed') return uiFormat('案例「{0}」没有生成完成', [name]);
    return uiFormat('正在出案例「{0}」', [name]);
  }
  // A run the host stopped under: nothing is wrong with the work, it waits to be continued (it is not "being filled"). A run the learner paused between rounds waits too.
  if (job.status === 'interrupted' && !ownProse(job)) return uiFormat('「{0}」已中断', [name]);
  if (isActiveJob(job) && !ownProse(job) && (job.paused === true || job.coverageRun?.state === 'paused')) return uiFormat('「{0}」已暂停', [name]);
  switch (jobCode(job)) {
    case 'queued': return uiFormat('「{0}」排队中', [name]);
    case JOB_STATUS.CANCELLING: return uiFormat('正在停止「{0}」', [name]);
    case 'cancelled': return uiFormat('已停止生成「{0}」', [name]);
    case 'failed': return uiFormat('「{0}」没有生成完成', [name]);
    case 'partial': {
      // What the draft holds is said once, in the line under the title (ui/coverage/copy.js shortfallLine): the title only says it is not complete.
      const { missing } = standing(job, draftOf(job, drafts));
      return missing > 0 || !job.requestedTotal ? uiFormat('「{0}」草稿待补齐', [name]) : uiFormat('「{0}」草稿已生成', [name]);
    }
    case 'done': return draftFate(job, drafts, decks) === 'published' ? uiFormat('「{0}」已发布', [name]) : uiFormat('「{0}」草稿已生成', [name]);
    default: return job.continued ? uiFormat('正在补齐「{0}」', [name]) : uiFormat('正在生成「{0}」', [name]);
  }
}

/** The card's second line: the stage in plain words, its batch and what is saved. */
export function jobStageLabel(job = {}, drafts = [], jobs = [], { includeSaved = true, decks } = {}) {
  const code = jobCode(job), draft = draftOf(job, drafts);
  if (job.kind === 'case' && job.publication && code === 'done') return ui('这套案例已存入学习库，批改结果在各题下方，信箱里也有完成提醒。');
  // A passage supplement saves into the deck itself: there is no draft to check.
  if (job.origin === 'selection' && !isActiveJob(job)) {
    if (code === 'cancelled') return ui('已停止，题组没有变化。');
    if (code === 'done') return ui('已通过独立审阅，并保存到题组。');
    if (code === 'partial') return ui('只有部分题通过了独立审阅；通过的已保存到题组。');
  }
  if (ownProse(job) && code !== 'failed') return job.stage || stageCodeLabel(code);
  if (code === 'cancelled') {
    const kept = draft ? job.savedCount || draft.cards?.length || 0 : 0;
    return kept ? uiFormat('已停止。已生成的 {0} 题保存在草稿里。', [kept]) : ui('已停止，还没有生成题目。');
  }
  if (job.status === 'interrupted' && !ownProse(job)) return ui('已中断；已出的题都保留，点「接着做」继续。');
  if (code === 'failed') return ownProse(job) ? job.stage || stageCodeLabel(code) : describeFailure(job.stage, { hasDraft: !!draft }).title;
  if (code === 'partial' && incomplete(job)) {
    const { requested, saved, missing } = standing(job, draft);
    // A top-up of this very draft is already running: the advice to start one would be wrong, and the numbers are about to change.
    if (missing > 0 && jobs.some((other) => other !== job && other.draftId === job.draftId && isActiveJob(other) && !ownProse(other)))
      return uiFormat('还差 {0} 题，正在补题；进度见新的任务卡。', [missing]);
    return missing > 0 ? uiFormat('已出 {0}/{1} 题', [saved, requested]) : ui('草稿已补齐，检查后即可发布');
  }
  const fate = draftFate(job, drafts, decks);
  if (fate === 'published') return ui('题组已发布，可以在学习库里练习');
  if (fate === 'gone') return ui('草稿已不在待发布里');
  if (!isActiveJob(job) || code === 'queued' || code === JOB_STATUS.CANCELLING) return stageCodeLabel(code);
  // While running, the newest step in flight says more than the job-level stage.
  const step = [...(job.steps || [])].reverse().find((item) => ['starting', 'running', 'finishing'].includes(item.status));
  const stepCode = step && stepStageCode(step);
  let label = stageCodeLabel(code === 'authoring' && stepCode ? stepCode : code);
  if (stepCode && step.part && job.parts > 1) label = uiFormat('第 {0}/{1} 批 · {2}', [step.part, job.parts, label]);
  // Parts that are filling a gap (the automatic extra rounds) say which round and how many questions are still missing.
  const filling = Object.values(job.fills || {});
  if (filling.length) label = uiFormat('{0} · 第 {1} 轮补题 · 还差 {2} 题', [label, Math.max(...filling.map((item) => item.round)), filling.reduce((sum, item) => sum + item.missing, 0)]);
  if (includeSaved && job.savedCount > 0 && job.requestedTotal > 0) label = uiFormat('{0} · 已保存 {1}/{2} 题', [label, job.savedCount, job.requestedTotal]);
  return label;
}

const FAILURES = [
  ['quota', /insufficient[ _-]?(balance|quota|credit)|exceeded your current quota|\b402\b|余额不足|额度不足|ACCOUNT_QUOTA/i],
  ['rate-limit', /rate.?limit|too many requests|\b429\b|限流/i],
  ['model-retired', /model[_ ]not[_ ]found|model[^.;:\n]{0,60}(does not exist|not supported|unsupported|deprecated|decommission|retired|no longer (available|supported))|unsupported model|模型[^；;。]{0,20}(已下线|已停用|不再支持|不存在)/i],
  ['rejected', /\b40[13]\b|unauthori[sz]ed|authenticat|permission[_ ]?error|forbidden|invalid api[ _-]?key|incorrect api[ _-]?key|服务拒绝/i],
  ['credential', /api[ _-]?key|credential|NO_ADAPTER|未注册模型提供方|没有可用模型|密钥|Configure a model provider/i],
  // The learner's own token ceiling (#761) is not the clock: its own row, so the time-limit strip and the 调整时限 button stay for the clock.
  ['token-budget', /token budget/i],
  ['budget', /total budget|time budget|minute budget|执行时限/i],
  ['timeout', /timed? ?out|timeout|超时|did not respond|没有回应/i],
  ['network', /fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket hang up|connection (error|reset|refused|closed|terminated)|network|连不上|网络/i],
  // StudyHub's own background service ("后台执行器暂时不可用"), before the model service's "暂时不可用": whose problem it is is not the model's.
  // A removed source or deck is not the model service either.
  ['sources', /(source|deck) is unavailable/i],
  ['executor', /后台执行器|background executor|executor[ -]?(is )?unavailable|background task service/i],
  ['unavailable', /overloaded|\b5\d\d\b|unavailable|暂时不可用/i],
  ['sources', /资料[^；;。]*(删除|缺失)|Select at least one source/i],
  ['grounding', /is not in source|quote must match|unknown source|not one of the provided sources|引用的原文/i],
  ['plan', /Assessment plan is not usable/i],
  ['blueprint', /Answer blueprint/i],
  ['evidence', /insufficient evidence|fewer supported knowledge points|no supported knowledge points/i],
  ['quality', /Quality gate failed|Editorial review still found issues|No questions were generated|Author returned no questions|没有题目通过/i],
];

/** The kind a failure text is, by the table above ('unknown' when nothing matches). The one lookup describeFailure, describeModelError and hitTimeLimit all read. */
const kindOfText = (text) => FAILURES.find(([, pattern]) => pattern.test(String(text ?? '')))?.[0] || 'unknown';
/** Did the run's OWN time limit end it? The row's 「生成用时到了上限，已自动停止」 and the 任务 page's time-limit strip both ask this and nothing else (the 'budget' row of the table). */
export const hitTimeLimit = (text) => kindOfText(text) === 'budget';
/** Is a failed call's own error the model not answering in time (the 'timeout' row of the table)? With how long it ran, that is a call that hit the limit of ONE call. */
export const hitCallTimeout = (text) => kindOfText(text) === 'timeout';

/**
 * One table for every model failure, whether a generation job or the learning flow reports it: kind -> title, hint and what the learner
 * can do about it ('settings' opens the model settings, 'retry' asks again). The strings are the translation keys. Generation adds its
 * own kinds (a spent time budget, bad citations, a failed quality gate...) in describeFailure.
 */
export const FAILURE_COPY = Object.freeze({
  credential: { action: 'settings', title: '还没有可用的模型密钥', hint: '在模型设置里填好 API Key 后再试。' },
  rejected: { action: 'settings', title: '模型服务拒绝了请求', cause: '模型服务拒绝了请求（密钥无效或没有权限）', hint: '密钥可能已失效，或这个模型已停用、不再支持。到模型设置里检查密钥，或换一个模型。' },
  'model-retired': { action: 'settings', title: '这个模型已经不能用了', hint: '模型服务不再提供所选的模型。请在模型设置里换一个模型再试。' },
  quota: { action: 'settings', title: '模型账户的余额或额度不足', hint: '充值，或在设置里换一个模型后再试。' },
  'rate-limit': { action: 'retry', title: '模型服务太忙了', hint: '请求太频繁，被模型服务限流了。等一两分钟再试，或在设置里换一个模型。' },
  timeout: { action: 'retry', title: '模型长时间没有回应', hint: '可能是网络不稳，或模型服务正忙。等一两分钟再试一次。' },
  network: { action: 'retry', title: '连不上模型服务', hint: '检查网络后重试。' },
  executor: { action: 'retry', title: '后台服务这次没有回应', hint: '等一两分钟再试一次。' },
  unavailable: { action: 'retry', title: '模型服务这次不可用', hint: '服务这次不可用。等一两分钟再试一次，或在设置里换一个模型。' },
});
const copyOf = (kind) => { const entry = FAILURE_COPY[kind]; return { kind, action: entry.action, title: ui(entry.title), ...(entry.cause ? { cause: ui(entry.cause) } : {}), hint: ui(entry.hint) }; };

const PART_SPLIT = /(?:^|;\s*)Part (\d+):\s*/;
const QUESTION_SPLIT = /;\s+(?=(?:q\d+|Card \d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{23})\s*[:：])/;
const QUESTION_TOKEN = /^(?:(q\d+)|Card (\d+)|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{23}))\s*[:：]/;

/** The reason codes one failure line stands for (a review line can name several dimensions; prose names none and reads as the review's own words). */
function lineCodes(line) {
  const codes = new Set(), first = issueCode(line);
  if (first && first !== 'structure') codes.add(first);
  for (const [name, code] of Object.entries(DIMENSIONS)) if (new RegExp(`\\b${name}\\b`).test(line)) codes.add(code);
  if (first === 'structure' && !codes.size) codes.add('structure');
  return [...codes];
}

/**
 * What a failed run's message says, one row per question: `{ part, question, codes, severity, raw }`. The message joins English lines of the
 * independent review and the structural checks ("q2: answerLeak failed…", "Card 4: hint reveals the answer", prose with a card id), grouped by
 * part and question. Every line in a failure is a blocker (suggestions never reject a card). A failure that is not about questions has no rows.
 */
export function failureBreakdown(text = '') {
  const raw = String(text || ''), pieces = raw.split(PART_SPLIT), rows = new Map();
  const bodies = pieces.length === 1 ? [[undefined, raw]] : Array.from({ length: (pieces.length - 1) / 2 }, (_, index) => [Number(pieces[index * 2 + 1]), pieces[index * 2 + 2]]);
  for (const [part, body] of bodies) {
    let lines = String(body).replace(/^(?:Quality gate failed|Editorial review still found issues):\s*/, '');
    if (lines.startsWith('[')) { try { lines = JSON.parse(lines).join('; '); } catch { /* read it as text */ } }
    for (const line of lines.split(QUESTION_SPLIT)) {
      const found = QUESTION_TOKEN.exec(line.trim());
      if (!found) continue;
      const question = found[1] || (found[2] ? `q${found[2]}` : found[3]), key = `${part ?? ''}:${question}`;
      const row = rows.get(key) || { part, question, codes: [], severity: 'blocker', raw: [] };
      row.raw.push(line.trim());
      for (const code of lineCodes(line)) if (!row.codes.includes(code)) row.codes.push(code);
      rows.set(key, row);
    }
  }
  return [...rows.values()].map((row) => ({ ...row, codes: row.codes.length ? row.codes : ['review'] }));
}

/** One row of the technical detail as a line: "q2 · reasons (must fix)". */
export function failureRowLabel(row) {
  return uiFormat('{0} · {1}（必须修）', [row.question, formatClauses(row.codes.map(reasonLabel))]);
}

/* Causes only the generation pipeline has, named by lib/generation-failure.js: the learner's wording of each (title, the cause in one clause, what to do). */
const OWN_FAILURES = Object.freeze({
  'parent-gone': { action: 'retry', title: '发起这次任务的对话已关闭或重新加载', cause: '发起这次任务的对话已关闭或重新加载',
    hint: '还没有调用模型，这不是资料或模型的问题：任务进行中，发起它的对话被关闭或重新加载了，DSH 不能再在它下面启动出题用的子代理。请重新开始这项任务。' },
  engine: { action: 'retry', title: 'DSH 没能启动出题用的子代理', cause: 'DSH 没能启动出题用的子代理',
    hint: '还没有调用模型，这不是资料或模型的问题：多半是 StudyHub 与当前的 DSH 版本不匹配。请把 StudyHub 更新到最新版再试；仍然出现的话，把这条记录发给开发者。' },
  'plan-short': { action: 'retry', title: '模型给出的考点比计划的少', cause: '模型给出的考点比计划的少',
    hint: '模型这次给出的考点比计划的少，补问一次后仍然不够。这不代表这一节没有可考的内容。可以再试一次。' },
  'review-protocol': { action: 'retry', title: '审阅回复的格式不对，没能完成审阅', cause: '审阅回复的格式不对',
    hint: '可以再试一次；经常出现的话，可以在设置里换一个输出更稳定的模型。' },
  'no-reply': { action: 'retry', title: '模型没有返回内容', cause: '模型没有返回内容', hint: '可能是模型服务一时没有回应。可以再试一次。' },
  cancelled: { action: 'retry', title: '已被停止', cause: '已被停止', hint: '已通过检查的题保存在草稿里。' },
});
/** The code a legacy kind of this table has in the pipeline's vocabulary (the part report, the planned targets of a draft). */
const CODE_OF_KIND = { grounding: 'quote', rejected: 'credential' };
const PART_BODY = /(?:^|;\s*)Part \d+:\s*/;
/** The one cause a whole failure text names; a text that mixes causes of several parts names none (the generic table reads it). */
function ownCause(raw) {
  const codes = new Set(raw.split(PART_BODY).filter((piece) => piece.trim()).map((piece) => classifyFailure(piece).code));
  return codes.size === 1 && Object.hasOwn(OWN_FAILURES, [...codes][0]) ? [...codes][0] : null;
}
const retriedNote = (code, retries) => (!(retries > 0) ? '' : code === 'review-protocol' ? uiFormat('已自动重新审阅 {0} 次仍然格式不对', [retries]) : uiFormat('已自动重试 {0} 次', [retries]));
const clipRaw = (value, size = 160) => (value.length > size ? `${value.slice(0, size - 1)}…` : value);

/**
 * A generation failure in plain words, THE one description every place uses (the banner's per-part lines, 查看记录, the job card, a call in the 任务 console):
 * `{ kind, code, title, cause, retried, hint, action }`. `code` is the pipeline's cause (lib/generation-failure.js); `title` is the headline, `cause` the same
 * in one clause (for an unknown cause: the plain headline with the first 160 characters of the raw text, never the raw English alone), `retried` what was
 * already tried again automatically ('' when nothing was), `hint` what to do. action is 'settings' (open the model settings), 'retry' (set the same
 * materials up again) or 'open-draft' (questions were kept).
 */
export function describeFailure(text = '', options = {}) {
  const raw = String(text || ''), found = classifyFailure(raw), own = ownCause(raw);
  if (own) {
    const copy = OWN_FAILURES[own];
    return { kind: own, code: own, action: copy.action, title: ui(copy.title), cause: ui(copy.cause), retried: retriedNote(own, found.retries), hint: ui(copy.hint) };
  }
  const legacy = failureKind(raw, options);
  return { ...legacy, code: CODE_OF_KIND[legacy.kind] || legacy.kind, cause: legacy.kind === 'unknown' && raw.trim() ? uiFormat('{0}（{1}）', [legacy.title, clipRaw(redactDiagnosticSecrets(raw.trim()))]) : legacy.cause || legacy.title,
    retried: retriedNote(legacy.kind, found.retries) };
}

/** One failure as the sentence the lists print after "第 N 批没有完成：" (the cause, then what was already tried again). */
export const failureSentence = (found) => formatClauses([found.cause, found.retried].filter(Boolean));

const GENERIC_PROVIDER_CODE = /^(RATE_LIMIT|unauthorized|ACCOUNT_QUOTA|unavailable|MISSING_CREDENTIAL)$/i;

/** A failed model call of a job (its `error` text) in plain words in the UI language; a text nothing recognises is shown as it is. */
export function callErrorText(text = '') {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  // The console already writes a model failure in plain Chinese (lib/model-retry.js modelFailureMessage); in a Chinese UI that is the sentence.
  if (!uiIsEnglish() && /[㐀-鿿]/.test(raw)) return redactDiagnosticSecrets(raw);
  const callCap = /^Call reached its (\d+)-(minute|second) single-call time limit$/i.exec(raw);
  if (callCap) {
    return callCap[2].toLowerCase() === 'minute'
      ? uiFormat('到了单次模型调用时限（{0} 分钟），可在「设置 › 出题与笔记偏好」调高或设为无上限', [Number(callCap[1])])
      : uiFormat('到了单次模型调用时限（{0} 秒），可在「设置 › 出题与笔记偏好」调高或设为无上限', [Number(callCap[1])]);
  }
  const silent = /^No output for (\d+) minutes?$/i.exec(raw);
  if (silent) return uiFormat('连续 {0} 分钟没有任何输出，已自动截断', [Number(silent[1])]);
  const timedOut = /^Model timed out after (\d+)s$/i.exec(raw);
  if (timedOut) {
    const secs = Number(timedOut[1]);
    return secs >= 60 && secs % 60 === 0 ? uiFormat('单次模型调用超时（{0} 分钟）', [secs / 60]) : uiFormat('单次模型调用超时（{0} 秒）', [secs]);
  }
  if (/^MAX_TOKENS\b/i.test(raw)) return ui('还没写出答案就用完了输出上限，可以把推理程度调低再试');
  const found = describeFailure(raw);
  if (found.code === 'unknown') return redactDiagnosticSecrets(raw);
  const base = failureSentence(found);
  const statusCode = /^(\d{3})\s+([A-Za-z][A-Za-z0-9_.-]{1,40})$/.exec(raw);
  if (statusCode && !GENERIC_PROVIDER_CODE.test(statusCode[2])) return uiFormat('{0}（{1}）', [base, redactDiagnosticSecrets(`${statusCode[1]} ${statusCode[2]}`)]);
  return base;
}

function failureKind(text = '', { hasDraft = false } = {}) {
  const raw = String(text || '');
  const kind = kindOfText(raw);
  if (Object.hasOwn(FAILURE_COPY, kind)) return copyOf(kind);
  switch (kind) {
    // The limit itself is on the 任务 page (ui/tasks/TimeLimit.jsx, with the way to change it): the hint only points there, in the same sentence as what to do next.
    case 'budget': return { kind: 'timeout', action: hasDraft ? 'open-draft' : 'retry', title: ui('生成用时到了上限，已自动停止'),
      hint: hasDraft ? ui('已通过检查的题保存在草稿里，可以打开草稿继续；时限和调整入口在「任务」页的详情里。') : ui('可以减少题数或资料后重新生成；时限和调整入口在「任务」页的详情里。') };
    case 'token-budget': return { kind, action: hasDraft ? 'open-draft' : 'retry', title: ui('已达到你设的 token 上限，已自动停止'),
      hint: hasDraft ? ui('已通过检查的题保存在草稿里，可以打开草稿继续；上限在「花费」里改。') : ui('可以调高「花费」里的 token 上限，或减少题数后重新生成。') };
    case 'sources': return { kind, action: 'retry', title: ui('出题用的资料已被删除'), hint: ui('重新选择资料后再生成。') };
    case 'grounding': return { kind, action: hasDraft ? 'open-draft' : 'retry', title: ui('引用的原文在资料里找不到'),
      hint: hasDraft ? ui('AI 引用的句子和资料原文对不上；通过检查的题已保存在草稿里。打开草稿用「为没覆盖的部分补题」补上缺的题，不必重新选页。')
        : ui('AI 引用的句子和资料原文对不上。请确认所选页包含要引用的原文；如果原文在相邻页，重新选页后再生成。') };
    case 'plan': return { kind, action: 'retry', title: ui('考点规划没有通过检查'),
      hint: ui('资料里能稳妥出题的内容可能不够。换几份内容更完整的资料，或减少题数再试。') };
    case 'blueprint': return { kind, action: hasDraft ? 'open-draft' : 'retry', title: ui('答案与情景设计没有通过检查'),
      hint: hasDraft ? ui('已通过的题保存在草稿里。其余考点还没有形成可靠的答案与情景，可以打开草稿后调整范围继续。')
        : ui('考点已找到，但答案、情景或选项依据还不完整。可选择更聚焦的资料，或减少题数后重试。') };
    // Too little in the sources is a signal of its own (the planning stage found no supported target); only then are other sources the advice.
    case 'evidence': return { kind, action: 'retry', title: ui('资料里能稳妥出题的内容不够'),
      hint: ui('资料可能太短，或缺少可以考的内容。换几份内容更完整的资料，或减少题数再试。') };
    case 'quality': {
      // The review rejected the questions: say what it found and what to do, never blame the sources.
      const counts = new Map();
      for (const row of failureBreakdown(raw)) for (const code of row.codes) if (code !== 'review') counts.set(code, (counts.get(code) || 0) + 1);
      const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([code]) => reasonLabel(code));
      const next = hasDraft ? ui('打开草稿点「为没覆盖的部分补题」再补一轮；也可以在「设置 › 出题与笔记偏好」里调整题型、难度和侧重点。')
        : ui('可以再试一次，或到「设置 › 出题与笔记偏好」里调整（题型、难度、侧重点）。');
      return { kind, action: hasDraft ? 'open-draft' : 'retry', title: top.length ? ui('出的题都没通过质量审阅') : ui('没有题目通过检查'),
        hint: top.length ? uiFormat('主要原因：{0}。{1}', [formatClauses(top), next]) : uiFormat('具体原因见技术详情。{0}', [next]) };
    }
    default: return { kind, action: 'retry', title: ui('生成没有完成'), hint: ui('没认出具体原因。可以再试一次。') };
  }
}

/**
 * A model failure anywhere in the learning flow, in plain words: { kind, title,
 * hint, action, detail }. Same table as describeFailure. `detail` is the raw
 * provider text for a technical-details toggle; an error that is not recognised
 * passes through as the title with no detail.
 */
export function describeModelError(text = '') {
  const raw = String(text || '').trim();
  const found = kindOfText(raw);
  const kind = found === 'budget' ? 'timeout' : found;
  const safeRaw = redactDiagnosticSecrets(raw);
  if (!Object.hasOwn(FAILURE_COPY, kind)) return { kind: 'unknown', title: safeRaw, hint: '', detail: '' };
  return { ...copyOf(kind), detail: safeRaw };
}

/** A background-assistant task's failure text without the prefix the backend puts on it (the page adds its own sentence). */
export const plainAssistFailure = (text = '') => redactDiagnosticSecrets(String(text || '').replace(/^\s*后台助教未完成[：:]\s*/, ''));

/** The sentence about the rounds of a plan (with a leading space), or ''. Claims only what the job said: with no answer about continuing, it promises neither. */
function roundsNotice(job) {
  const plan = job.plan;
  if (!(plan?.rounds > 1)) return '';
  const left = plan.rounds - 1;
  if (job.autoComplete === true) return ` ${uiFormat('分 {0} 轮；这次先出第 1 轮（约 {1} 题），其余 {2} 轮会自动接着做，可以在「任务」里暂停或停下。', [plan.rounds, plan.questions, left])}`;
  if (job.autoComplete === false) return ` ${uiFormat('分 {0} 轮；这次只出第 1 轮（约 {1} 题），其余 {2} 轮要到草稿页点「为没覆盖的部分补题」，一次补一轮。', [plan.rounds, plan.questions, left])}`;
  return ` ${uiFormat('分 {0} 轮；这次先出第 1 轮（约 {1} 题）。', [plan.rounds, plan.questions])}`;
}

/**
 * The toast after a generation starts, or null. The learner lands where the run's progress card is, and the card already names the deck and says it is
 * running or waiting in the queue: a toast that says it again is noise (#677). What the card does not say is how a plan of several rounds goes on: this run
 * makes the first (the heaviest sections); whether the rest goes on by itself is the job's own answer (job.autoComplete: 标准 and 完整 do, 精简 waits), so the
 * learner is never sent to the draft page for rounds that are coming without them. The total number of questions is the form's to say (once), not this notice's.
 */
export function generationStartedNotice(job = {}) {
  const text = roundsNotice(job).trim();
  return text ? { text, tone: 'success' } : null;
}
