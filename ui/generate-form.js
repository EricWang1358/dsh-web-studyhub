// @ts-check
/* Pure helpers behind the 创建题组 form (WP23, phase 3 of coverage-generation): the 覆盖强度 choice (精简 / 标准 / 完整) and what it means in words, the optional custom number of
   questions, the line that says before the run what the choice means for the chosen materials, the one-line summary above the submit button, and the small rules for what opens by
   default. No React, no I/O: Generate.jsx and its tests share them. */
import { ui, uiFormat } from './i18n.js';
import { sourceFormat } from '../lib/source-groups.js';
import { documentCount } from './generation-status.js';
import { normalizeNotation } from '../lib/notation.js';
import { LEVELS, DEFAULT_LEVEL, STRENGTH, levelOf, autoCompleteOf, densityOf } from '../lib/coverage-strength.js';
import { parseTokenBudget } from '../lib/coverage-run.js';
import { GOAL_QUESTIONS_MAX } from '../lib/limits.js';
import { nonEvidenceRanges } from '../lib/sections.js';
import { countOf, levelLabel } from './coverage/copy.js';
import { META_DOT, joinMeta } from './format.js';
import { kinds as kindNames } from './shared.js';
import { BASIC_KINDS, GENERATION_LEARNER_LEVELS, kindsOfLegacyKind, legacyKindOf, requestKinds, splitCount } from '../lib/contracts/generation-contract.js';
import { isGenerationRun } from '../lib/contracts/job-contract.js';
import { DEPTHS, performanceOfDepth } from '../lib/contexts/generation/presets.js';

export const COUNT_MIN = 1;
/** The most questions a request may ask for (lib/limits.js GOAL_QUESTIONS_MAX): what does not fit in one round of 30 becomes rounds. */
export const COUNT_MAX = GOAL_QUESTIONS_MAX;
export const COUNT_DEFAULT = 10;
/** The quick choices of the custom number of questions. */
export const COUNT_PRESETS = Object.freeze([10, 30, 60, 100]);

/** 覆盖强度: the three levels of lib/coverage-strength.js with the words the form uses. */
export const COVERAGE_LEVELS = Object.freeze(LEVELS.map(value => Object.freeze({ value, get label() { return levelLabel(value); } })));
export { DEFAULT_LEVEL, levelLabel };

/** One line on what a level means (the numbers are the table of lib/coverage-strength.js). `onePass`: the run is written in one pass (lib/one-pass/route.js writesInOnePass), which has its own density. */
export function levelNote(value, { onePass = false } = {}) {
  const level = levelOf(value), config = { ...STRENGTH[level], perTenK: densityOf(level, { onePass }) };
  return ({
    lean: uiFormat('精简：只给最重要的小节出题（合计约占内容的六成，每段录音至少一处），每万字约 {0} 题，适合考前过一遍；默认只出第 1 轮，覆盖的小节不多是设计如此，要继续就勾选「自动补到完整」。', [config.perTenK]),
    standard: uiFormat('标准：每个不少于 {0} 字的小节都出题，更长、更重要的小节题更多，每万字约 {1} 题。', [config.minChars, config.perTenK]),
    full: uiFormat('完整：每个小节都出题，再短的也不漏，每万字约 {0} 题，适合要考得很细的资料。', [config.perTenK]),
  })[level];
}

/** A question count the backend accepts: a whole number from 1 to COUNT_MAX. */
export function clampCount(value, fallback = COUNT_DEFAULT) {
  const number = typeof value === 'string' && !value.trim() ? NaN : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(COUNT_MAX, Math.max(COUNT_MIN, Math.round(number)));
}

/** The − and + buttons: one step, never past either end. */
export const stepCount = (value, delta) => clampCount(clampCount(value) + delta);

/* ---------- what is selected ---------- */

/** { materials, pages, chars }: documents, PDF pages, and the size of everything that is not a PDF page. */
export function selectionStats(sources = [], selectedIds = []) {
  const chosen = new Set(selectedIds);
  const selected = sources.filter((source) => chosen.has(source.id));
  const pdf = selected.filter((source) => sourceFormat(source) === 'pdf');
  // The size that counts is the evidence: a bilingual transcript is counted in its original language only (lib/sections.js nonEvidenceRanges), like the plan the backend makes.
  const chars = selected.filter((source) => sourceFormat(source) !== 'pdf')
    .reduce((sum, source) => sum + (typeof source.text === 'string' ? source.text.length - nonEvidenceRanges(source.text).reduce((lost, [from, to]) => lost + to - from, 0) : Number(source.chars) || 0), 0);
  return { materials: documentCount(selected), pages: pdf.length, chars };
}

const CHARS_PER_PAGE = 1800;
/** What a coverage level means in questions for a selection of this size, before the sections are known: the density of the level (questions per 10 000 characters, lib/coverage-strength.js)
    over its characters, a PDF page counting as about 1 800. Never cut to a small number; null when nothing is selected. The exact plan is the backend's (the line under the choice). */
export function suggestCount({ pages = 0, chars = 0 } = {}, level = DEFAULT_LEVEL, { onePass = false } = {}) {
  const total = pages * CHARS_PER_PAGE + chars;
  if (!(total > 0)) return null;
  return Math.min(COUNT_MAX, Math.max(1, Math.round(densityOf(levelOf(level), { onePass }) * total / 10000)));
}

/* ---------- time ---------- */

const GENERATION_JOBS_USED = 5;
/** { low, high } minutes for `count` questions from the learner's own finished generation jobs, or null. */
export function estimateMinutes(jobs = [], count = COUNT_DEFAULT) {
  const finished = (Array.isArray(jobs) ? jobs : [])
    .filter((job) => job?.status === 'complete' && isGenerationRun(job) && job.kind !== 'case' && Number(job.count) > 0)
    .map((job) => ({ seconds: (Date.parse(job.finishedAt) - Date.parse(job.startedAt)) / 1000, count: Number(job.count), at: Date.parse(job.startedAt) }))
    .filter((job) => Number.isFinite(job.seconds) && job.seconds > 0)
    .sort((a, b) => b.at - a.at).slice(0, GENERATION_JOBS_USED);
  if (!finished.length) return null;
  const perQuestion = finished.reduce((sum, job) => sum + job.seconds, 0) / finished.reduce((sum, job) => sum + job.count, 0);
  const minutes = perQuestion * clampCount(count) / 60;
  return { low: Math.max(1, Math.round(minutes * 0.7)), high: Math.max(1, Math.ceil(minutes * 1.3)) };
}

/* ---------- choices ---------- */

export const KINDS = Object.freeze(['mixed', ...BASIC_KINDS]);
export const DIFFICULTIES = Object.freeze([
  { value: 'mixed', get label() { return ui('混合'); } },
  { value: 'foundation', get label() { return ui('基础理解'); } },
  { value: 'application', get label() { return ui('应用迁移'); } },
  { value: 'advanced', get label() { return ui('深入辨析'); } },
]);
/** 学习者基础 (#1292): optional foundation level; empty string is default/unspecified. */
export const LEARNER_LEVELS = Object.freeze([
  { value: '', get label() { return ui('不指定'); } },
  { value: 'zero', get label() { return ui('零基础'); } },
  { value: 'rusty', get label() { return ui('遗忘复健'); } },
  { value: 'sprint', get label() { return ui('冲刺刷题'); } },
]);
export const learnerLevelLabel = (value) => LEARNER_LEVELS.find((item) => item.value === value)?.label || '';
export function learnerLevelNote(value) {
  return ({
    '': ui('默认：按资料本身内容和所选难度出题，不额外补前置卡。'),
    zero: ui('零基础：自动扫描资料默认假设但未展开的前置概念，额外补最多 6 张前置基础卡并建立前置依赖；已掌握术语自动跳过。'),
    rusty: ui('遗忘复健：优先考核心心智模型、主干机制和容易忘的基础前提，再进边缘细节。'),
    sprint: ui('冲刺刷题：跳过入门定义背诵，侧重高频应用、边界取舍与易错辨析。'),
  })[value || ''] || '';
}
export const LANGUAGES = Object.freeze([
  { value: '中文', get label() { return ui('中文'); } },
  { value: 'English', get label() { return 'English'; } },
  { value: '中英双语', get label() { return ui('中英双语'); } },
]);

/** 公式写法: how generated questions write formulas. Plain text is the most stable; LaTeX suits maths and chemistry. */
export const NOTATION_CHOICES = Object.freeze([
  { value: 'auto', get label() { return ui('自动'); } },
  { value: 'text', get label() { return ui('纯文本'); } },
  { value: 'latex', get label() { return ui('公式（LaTeX）'); } },
]);
export const notationNote = () => ui('纯文本更稳定；公式适合数学、化学');

/** The custom number of questions the learner typed (`gen.customCount`): a whole number from 1 to COUNT_MAX, else null (the level decides). */
export function customCountOf(gen) {
  const text = String(gen?.customCount ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const number = Number(text);
  return number >= COUNT_MIN && number <= COUNT_MAX ? number : null;
}

/** The four choices of 覆盖强度: the three levels and 自定义 (a typed number of questions). */
export const CUSTOM_CHOICE = 'custom';
export const COVERAGE_CHOICES = Object.freeze([...COVERAGE_LEVELS, Object.freeze({ value: CUSTOM_CHOICE, get label() { return ui('自定义'); } })]);

/**
 * The one place that says which coverage plan applies: `{ choice, level, count }`. A valid typed number of questions is the plan (`count`, `choice` 自定义) whatever the level says; without one the
 * level plans (`count` null). `picking`: the learner has just picked 自定义 and not typed a number yet, so the choice stays 自定义 while the field is empty (the level plans until a number is there).
 * The control (ui/coverage/CoverageStrength.jsx) shows `choice`; the request and the estimate send `count` (customCountOf), so what is drawn is what runs.
 */
export function effectiveCoverage(gen, { picking = false } = {}) {
  const level = levelOf(gen?.coverageLevel ?? DEFAULT_LEVEL), count = customCountOf(gen);
  return { choice: count || picking ? CUSTOM_CHOICE : level, level, count };
}
export const coverageChoiceOf = (gen, options) => effectiveCoverage(gen, options).choice;

/**
 * The form fields a pick of one of the four choices sets: a level takes any typed number away (so it cannot go on applying under a highlighted level); 自定义 starts from `suggested`
 * questions, so the field is never empty and the plan is the number shown.
 * @param {string} choice
 * @param {{ suggested?: number }} [options]
 */
export function coverageChoicePatch(choice, { suggested } = {}) {
  if (choice === CUSTOM_CHOICE) return { customCount: String(clampCount(suggested)) };
  return { coverageLevel: levelOf(choice), customCount: '' };
}

/** The performance keys of the form's 写法 (`gen.depth`, lib/contexts/generation/presets.js): sent with this run only, over the saved settings; nothing for a form without one. */
const depthPerformance = (gen) => (DEPTHS.includes(gen?.depth) ? { performance: performanceOfDepth(gen.depth) } : {});

// An explicit empty selection disables adjustment for this run, even when the library has saved a learner level.
const learnerLevelChoice = (value) => GENERATION_LEARNER_LEVELS.includes(value) ? { learnerLevel: value } : {};

/**
 * @typedef {import('../lib/contracts/generation-contract.js').GenerationRequest} GenerationRequest
 * @typedef {Pick<GenerationRequest, 'kind' | 'kinds' | 'count' | 'kindCounts' | 'autoComplete' | 'coverageLevel' | 'learnerLevel'> & {
 *   customCount?: string,
 *   tokenBudget?: string,
 *   depth?: string,
 *   notation?: string,
 *   wholeVisualSelection?: {sourceIds: readonly string[], documentIds: readonly string[]},
 * }} GenerationFormRequestFields
 */

/**
 * The generation request the form sends. A request without a count is planned by its coverage level.
 * @param {GenerationFormRequestFields} gen
 * @param {{course?: string | undefined, sourceIds: readonly string[], wholeVisualDocumentIds?: readonly string[]}} selection
 */
export function generationRequest(gen, { course, sourceIds, wholeVisualDocumentIds }) {
  const { count: _saved, customCount: _typed, autoComplete: _chosen, tokenBudget: _budget, kindCounts: _kc, depth: _depth, wholeVisualSelection: _visualSelection, learnerLevel, ...rest } = gen;
  const custom = customCountOf(gen), budget = parseTokenBudget(gen.tokenBudget);
  const patchedKinds = kindsPatch(kindsOfForm(gen), gen.kindCounts);
  const cleanedKinds = patchedKinds.kindCounts ? patchedKinds : { kind: patchedKinds.kind, kinds: patchedKinds.kinds };
  return /** @satisfies {GenerationRequest} */ ({ ...rest, ...cleanedKinds, course, sourceIds, ...(wholeVisualDocumentIds?.length ? { wholeVisualDocumentIds } : {}),
    notation: normalizeNotation(gen.notation), coverageLevel: levelOf(gen.coverageLevel), autoComplete: autoOf(gen), ...depthPerformance(gen), ...learnerLevelChoice(learnerLevel),
    ...(budget ? { tokenBudget: budget } : {}), ...(custom ? { count: custom } : {}) });
}

/** What `usage.estimate` is asked for the same form and materials: the plan of the chosen 覆盖强度 (or the typed number), priced from the real prompts. The
    form's estimate line and the first-run line's third step ask with this one request, so both say the same before anything is spent. */
export function estimateRequestOf(gen, { course, sourceIds, reasoningEffort = '' }) {
  const custom = customCountOf(gen);
  return { feature: 'generate', sourceIds, referenceSourceIds: gen.referenceSourceIds || [], referenceLimits: gen.referenceLimits, referenceFormat: gen.referenceFormat,
    coverageLevel: levelOf(gen.coverageLevel ?? DEFAULT_LEVEL), ...(custom ? { count: custom } : {}), kind: gen.kind, kinds: kindsOfForm(gen),
    ...(gen.kindCounts ? { kindCounts: gen.kindCounts } : {}), ...(gen.moduleOverrides ? { moduleOverrides: gen.moduleOverrides } : {}), ...depthPerformance(gen),
    difficulty: gen.difficulty, ...learnerLevelChoice(gen.learnerLevel), language: gen.language, course, ...(reasoningEffort ? { reasoningEffort } : {}) };
}

/** Whether the run goes on by itself (「自动补到完整」): what the learner chose, else what the level's row of the table says (lib/coverage-strength.js: 精简 waits for the learner, 标准 and 完整 go on). */
export const autoOf = (gen) => (typeof gen?.autoComplete === 'boolean' ? gen.autoComplete : autoCompleteOf(gen?.coverageLevel));

/** What is said under the spending limit: what it does, or that the number was not understood. */
export const budgetNote = (text) => (String(text ?? '').trim() && !parseTokenBudget(text)
  ? ui('没看懂这个数：请写成 800K、2.5M 或 1200000（至少 1000）。')
  : ui('累计用量到了这个数就停下（分轮出题的任务在一轮结束后才检查），已出的题都保留。不填就不设上限。'));

/** What a coverage estimate (`usage.estimate`'s `coverage`) says, as the first words of the line under the choice: 「标准：约 343 道题，覆盖 81/81 个小节，分 12 轮，」 (the estimate's tokens and calls follow). */
export function coverageLead(coverage) {
  if (!coverage?.goal) return '';
  const rounds = coverage.rounds > 1 ? uiFormat('分 {0} 轮', [coverage.rounds]) : ui('一轮出完');
  const parts = countOf(coverage.units, coverage.leaves);
  // A run written in one pass says a range (lib/one-pass/route.js questionRange): its plan is the upper end, some questions may be dropped.
  if (rangeOf(coverage)) return coverage.custom ? uiFormat('自定义：{0}–{1} 道题，覆盖 {2}/{3}，{4}，', [coverage.goalLow, coverage.goal, coverage.sections, parts, rounds])
    : uiFormat('{0}：约 {1}–{2} 道题，覆盖 {3}/{4}，{5}，', [levelLabel(coverage.level), coverage.goalLow, coverage.goal, coverage.sections, parts, rounds]);
  return coverage.custom ? uiFormat('自定义：{0} 道题，覆盖 {1}/{2}，{3}，', [coverage.goal, coverage.sections, parts, rounds])
    : uiFormat('{0}：约 {1} 道题，覆盖 {2}/{3}，{4}，', [levelLabel(coverage.level), coverage.goal, coverage.sections, parts, rounds]);
}

/** Whether a forecast of questions is a range: a one-pass run's lower end (`goalLow`) below its plan (`goal`). */
const rangeOf = (forecast) => Number.isInteger(forecast?.goalLow) && forecast.goalLow >= 1 && forecast.goalLow < forecast.goal;

/** The same estimate without the level and the count (the form's summary line says those, once): 「覆盖 81/81 个小节，分 12 轮，」 (the estimate's tokens and calls follow). */
export function coverageStructure(coverage) {
  if (!coverage?.goal) return '';
  const rounds = coverage.rounds > 1 ? uiFormat('分 {0} 轮', [coverage.rounds]) : ui('一轮出完');
  const parts = countOf(coverage.units, coverage.leaves);
  return coverage.custom ? uiFormat('自定义题数，覆盖 {0}/{1}，{2}，', [coverage.sections, parts, rounds]) : uiFormat('覆盖 {0}/{1}，{2}，', [coverage.sections, parts, rounds]);
}

/** The three levels side by side for the same sources: 「精简约 172 题 · 标准约 343 题 · 完整约 500 题」. */
export function levelsLine(coverage) {
  if (!coverage?.levels) return '';
  return LEVELS.filter(level => coverage.levels[level]).map(level => { const forecast = coverage.levels[level];
    return rangeOf(forecast) ? uiFormat('{0}约 {1}–{2} 题', [levelLabel(level), forecast.goalLow, forecast.goal]) : uiFormat('{0}约 {1} 题', [levelLabel(level), forecast.goal]); }).join(META_DOT);
}

/** One line on what the chosen difficulty means. */
export function difficultyNote(value) {
  return ({
    mixed: ui('混合：基础、应用和辨析题搭配着出。'),
    foundation: ui('基础理解：概念和定义，适合第一遍过资料。'),
    application: ui('应用迁移：把知识用到具体场景里。'),
    advanced: ui('深入辨析：区分相似概念，考取舍和边界情况。'),
  })[value] || '';
}

/**
 * The kinds a form asks for in checkbox order. Older forms only specify `kind`.
 * @param {import('../lib/contracts/generation-contract.js').GenerationRequestKinds} gen
 */
export const kindsOfForm = (gen) => requestKinds({ kind: gen?.kind, kinds: gen?.kinds });
/**
 * The list and its legacy kind together, preserving custom quotas across ticked kinds.
 * @param {readonly string[]} list
 * @param {Record<string, number>} [currentKindCounts]
 */
export const kindsPatch = (list, currentKindCounts) => {
  const patch = { kind: legacyKindOf(list), kinds: list };
  if (currentKindCounts && typeof currentKindCounts === 'object' && !Array.isArray(currentKindCounts)) {
    if (list.length < 2) patch.kindCounts = undefined;
    else {
      const nextCounts = {};
      for (const k of list) nextCounts[k] = Number.isInteger(currentKindCounts[k]) && currentKindCounts[k] >= 0 ? currentKindCounts[k] : 1;
      patch.kindCounts = nextCounts;
    }
  }
  return patch;
};
/** Tick or untick one kind. The list stays in the order of the checkboxes; the last ticked kind cannot be unticked. */
export function toggleKind(list, kind, on) {
  const next = BASIC_KINDS.filter((item) => (item === kind ? on : list.includes(item)));
  return next.length ? next : [...list];
}
/** The kinds in words: 「单选测验 + 闪卡」 (what was one preset, 测验 + 闪卡, is just this combination). */
export const kindsLabel = (list) => list.map((kind) => kindNames[kind]).join(' + ');
/** How `count` questions are shared over several kinds, in words: uniform split by default, or explicit non-uniform quotas when configured (#852). */
export function kindSplitLine(list, count, kindCounts) {
  if (list.length < 2) return '';
  if (kindCounts && typeof kindCounts === 'object' && !Array.isArray(kindCounts)) {
    const items = list.map((k) => `${kindNames[k]} ${Number.isInteger(kindCounts[k]) && kindCounts[k] >= 0 ? kindCounts[k] : 0}`);
    return uiFormat('按自定义配额分配：{0}', [items.join(' · ')]);
  }
  if (!(Number(count) >= 1)) return ui('总题数按题型平均分配，多出的几题依次给排在前面的题型。');
  const total = Math.round(Number(count));
  if (total < list.length) return uiFormat('共 {0} 种题型，但只有 {1} 题：前 {1} 种题型各出 1 道，其余这次不出。', [list.length, total]);
  return uiFormat('共 {0} 种题型，按 {1} 题平均分配：{2}', [list.length, total, splitCount(list, total).map(([, n]) => n).join(' + ')]);
}

/** One line on what the chosen question type (or combination of types) is; `count` is the total the combination is shared out of, when known. */
export function kindNote(list, count, kindCounts, { canChat = true } = {}) {
  if (list.length > 1) return `${kindsLabel(list)} · ${kindSplitLine(list, count, kindCounts)} ${ui('合并为一个待审题组，每种题型各按自己的规则出题和审阅。')}`;
  return ({
    quiz: ui('单选题：一个正确答案，干扰项逐项解释。'),
    multi: ui('多选题：选出所有正确的选项。'),
    truefalse: ui('判断题：读一句话，判断它对还是错；错的说法会给出正确说法。'),
    flashcard: ui('闪卡：先想一想，再翻面看答案。'),
    open: ui('开放问答：用自己的话作答，对照评分要点。'),
    cloze: ui('填空卡：句子里挖掉关键词，补全它。'),
    task: canChat
      ? ui('动手任务：给出明确任务、验收标准和参考实现，完成后在主会话做静态验收（不跑测试）。')
      : ui('动手任务：给出明确任务、验收标准和参考实现，完成后可对照验收标准自检，或复制提示词到外部 AI 做静态验收（不跑测试）。'),
  })[list[0]] || '';
}

export const languageLabel = (value) => LANGUAGES.find((item) => item.value === value)?.label || String(value || '');

/** The choices of 更多选项 a run will use that are not the plain defaults (`plain`: generationFormDefaults() with no saved preferences), as their labels in the
 *  form's order: difficulty, language, formula style. What 更多选项 says while it is shut, so a run is never started in English or at a hard level unseen (#1082). */
export function chosenOptions(gen = {}, plain = {}) {
  const label = (list, value) => list.find((item) => item.value === value)?.label || '';
  return [
    gen.difficulty && gen.difficulty !== (plain.difficulty ?? 'mixed') && label(DIFFICULTIES, gen.difficulty),
    (gen.learnerLevel ?? '') !== (plain.learnerLevel ?? '') && learnerLevelLabel(gen.learnerLevel ?? ''),
    gen.language && gen.language !== plain.language && languageLabel(gen.language),
    (gen.notation ?? 'auto') !== (plain.notation ?? 'auto') && label(NOTATION_CHOICES, gen.notation),
  ].filter(Boolean);
}

/** The sentence above the submit button: what will be made, from what, and about how long it takes. `count` is the number of questions the plan makes (the estimate's goal); without it the sentence leaves the number out.
 *  `low`: the lower end of a one-pass run's range (the estimate's goalLow): the sentence then says 「出 8–10 题」.
 *  `choices: false` leaves out the difficulty and the language: 创建题组's bar says the count, and those two are the form's own settings (#1082). The pieces are joined by 「 · 」.
 * @param {{materials?: number, pages?: number, count?: number, low?: number, difficulty?: string, learnerLevel?: string, language?: string, minutes?: {low: number, high: number}}} [summary]
 */
export function summaryLine({ materials = 0, pages = 0, count = null, low = null, difficulty = 'mixed', learnerLevel, language = '中文', minutes = null } = {}, { choices = true } = {}) {
  if (!(materials > 0)) return '';
  const sources = materials === 1 ? ui('1 份资料') : uiFormat('{0} 份资料', [materials]);
  const total = Number.isFinite(Number(count)) && Number(count) >= 1 ? clampCount(count) : null;
  const questions = total === null ? '' : rangeOf({ goal: total, goalLow: low }) ? uiFormat('{0}–{1} 题', [low, total]) : total === 1 ? ui('1 题') : uiFormat('{0} 题', [total]);
  const size = pages > 0 ? (pages === 1 ? ui('约 1 页') : uiFormat('约 {0} 页', [pages])) : '';
  const what = total === null ? (size ? uiFormat('将从 {0}（{1}）出题', [sources, size]) : uiFormat('将从 {0}出题', [sources]))
    : size ? uiFormat('将从 {0}（{1}）出 {2}', [sources, size, questions]) : uiFormat('将从 {0}出 {1}', [sources, questions]);
  const level = difficulty === 'mixed' ? ui('混合难度') : DIFFICULTIES.find((item) => item.value === difficulty)?.label || '';
  const time = minutes ? (minutes.low >= minutes.high ? uiFormat('约 {0} 分钟', [minutes.high]) : uiFormat('约 {0}–{1} 分钟', [minutes.low, minutes.high])) : '';
  return joinMeta([what, choices && level, choices && languageLabel(language), learnerLevel && learnerLevelLabel(learnerLevel), time]);
}

/* ---------- focus text and suggestions ---------- */

export { focusIncludes, appendFocus } from './focus-append.js';

/** The coverage level, difficulty and kind of a suggestion applied to the form; nothing else changes. */
export function applySuggestion(gen, suggestion = {}) {
  const next = { ...gen };
  if (LEVELS.includes(suggestion.coverage)) next.coverageLevel = suggestion.coverage;
  if (DIFFICULTIES.some((item) => item.value === suggestion.difficulty)) next.difficulty = suggestion.difficulty;
  if (KINDS.includes(suggestion.kind)) Object.assign(next, kindsPatch(kindsOfLegacyKind(suggestion.kind)));
  return next;
}
export const hasSettings = (suggestion = {}) => LEVELS.includes(suggestion.coverage)
  || DIFFICULTIES.some((item) => item.value === suggestion.difficulty) || KINDS.includes(suggestion.kind);

/* ---------- defaults ---------- */

/**
 * The target role is for interview preparation; a role already typed stays visible.
 * @param {{goal?: string, focus?: {role?: string}, course?: {interview?: {role?: string, jd?: string, migratedFromFocus?: boolean}}, role?: string}} [options]
 */
export const roleOpenByDefault = ({ goal, focus, course, role } = {}) => goal === 'interview' || !!String(focus?.role || '').trim() || !!String(course?.interview?.role || '').trim() || !!String(course?.interview?.jd || '').trim() || !!course?.interview?.migratedFromFocus || !!String(role || '').trim();

/**
 * Does the form carry a choice of its own in the fold (something typed, or a choice that is not the saved default)? Then 更多选项 opens at once, so nothing the learner set is hidden. `defaults` are the
 * form's defaults from Settings (generationFormDefaults). The question types, the preset of 出题方式 and the course stand on the main path; the 覆盖强度 and the 写法 of the preset are
 * in the fold, but the main path says them (the preset, or 自定义 with both), so only a typed number of questions and 自动补到完整 chosen by hand open it.
 */
export function moreValuesOf(gen = {}, defaults = {}) {
  const typed = key => String(gen[key] ?? '').trim() !== '';
  if (['focus', 'title', 'role', 'tokenBudget', 'customCount'].some(typed) || (gen.referenceSourceIds || []).length > 0) return true;
  // 自动补到完整 ticked or unticked by hand is in the fold (出题方式与题量); the level and the depth are said on the main path by the preset (or 自定义), so they do not open it.
  if (typeof gen.autoComplete === 'boolean' && gen.autoComplete !== defaults.autoComplete) return true;
  if (extraValuesOf(gen)) return true;
  if (['difficulty', 'language'].some(key => defaults[key] !== undefined && gen[key] !== undefined && gen[key] !== defaults[key])) return true;
  if ((gen.learnerLevel ?? '') !== (defaults.learnerLevel ?? '')) return true;
  return (gen.notation ?? 'auto') !== (defaults.notation ?? 'auto');
}

const filled = value => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;

/** Does the form carry a sentence of this run only (只这一次 › 额外要求)? Then that fold opens, so nothing the learner set is hidden. */
export const onceValuesOf = (gen = {}) => filled(gen.moduleOverrides);
/** Does the form carry a quota per question type or a module of its own? */
export const extraValuesOf = (gen = {}) => filled(gen.kindCounts) || onceValuesOf(gen);
/** Does 定制 (#1642) hold a value of this run: a quota, a sentence or a sample question? Then it opens with 更多选项. The course's saved 出题守则 do not open it. */
export const customValuesOf = (gen = {}) => extraValuesOf(gen) || (gen.referenceSourceIds || []).length > 0;

/** The materials a case paper is written from: no reference sample (a style, not evidence) and no case written by an earlier run (案例：…, kept as a source so it can be graded against). */
export const caseEvidence = (sources = [], referenceSourceIds = []) => sources.filter((source) => !referenceSourceIds.includes(source.id) && !/^(案例：|Case: )/.test(source.title || ''));

/** The import dialog (the app's modal `{ type: 'add' }`) opened for a course; `onImported(sourceIds)` is the page that wants the new materials itself (the app's hand-off: ui/app/import-handoff.js), so they
    go into ITS selection and not into another tab's. A click passes an event as the options: no hand-off is made up for it. */
export const importDialog = (course, options) => ({ type: 'add', course, ...(typeof options?.onImported === 'function' ? { onImported: options.onImported } : {}) });

/** What is imported joins a selection once, after what was there. */
export const takeImported = (current = [], ids = []) => [...new Set([...current, ...ids])];

/** A stated exam with case or open questions (the course's own record). */
export const courseHasCaseExam = (course) => ['open-book-case', 'mixed'].includes(course?.exam?.format);
