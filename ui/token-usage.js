/* Token usage as DSH shows it (WP27): pure helpers behind ui/TokenUsage.jsx.

   The fields, their order, their wording and the `tok` unit are those of the
   session usage panel in DSH (Token 用量 / 缓存命中 / 未缓存输入 / 缓存读取 /
   缓存写入 / 输出), with DSH's own English labels. Counts after a run are exact
   and grouped by "," like DSH; before a run they are ranges in DSH's compact
   form (12.2K, 1.2M). A cache-write row appears only when there was one and the
   hit rate only when something was sent, as in DSH.

   The same panel shows DSH's two speed figures beside them: 首 token 平均（TTFT）
   and 输出速度（TPS） (dsh-session-stats' sessionStats; the numbers come from
   lib/job-timing.js). Their labels, their "{seconds}秒" / "{tps} tok/s" wording and
   DSH's own rounding (whole tokens from ten up, one decimal below; the seconds
   rounded to a tenth) are copied from its client, so a job reads exactly like the
   harness's own 会话统计. Nothing is shown when the calls cannot say it. */
import { ui, uiFormat } from './i18n.js';
import { hostWords } from './host-copy.js';
import { cacheHitPercent, formatCompactTokens, formatExactTokens, promptTokens, totalTokens } from '../lib/contracts/job-contract.js';

const tok = (formatted) => `${formatted} tok`;
/** An exact count in DSH's unit: "6,700 tok". */
export const exactTok = (value) => tok(formatExactTokens(value));
const DASH = '–';

/** Rows of an actual usage, in DSH's order: [{ id, label, value }]. */
export function usageRows(usage) {
  const rows = [{ id: 'total', label: ui('Token 用量'), value: tok(formatExactTokens(totalTokens(usage))) }];
  const hit = cacheHitPercent(usage);
  if (hit !== null) rows.push({ id: 'hit', label: ui('缓存命中'), value: `${hit}%` });
  rows.push({ id: 'uncached', label: ui('未缓存输入'), value: tok(formatExactTokens(usage?.uncachedInputTokens || 0)) });
  rows.push({ id: 'cacheRead', label: ui('缓存读取'), value: tok(formatExactTokens(usage?.cacheReadTokens || 0)) });
  if ((usage?.cacheWriteTokens || 0) !== 0) rows.push({ id: 'cacheWrite', label: ui('缓存写入'), value: tok(formatExactTokens(usage.cacheWriteTokens)) });
  rows.push({ id: 'output', label: ui('输出'), value: tok(formatExactTokens(usage?.outputTokens || 0)) });
  return rows;
}

/** The plain-text line the copy button puts on the clipboard. */
export const joinRows = (rows) => rows.map((row) => `${row.label} ${row.value}`).join(' · ');
export const usageText = (usage) => joinRows(usageRows(usage));
/** Total tokens only, for compact material and reader surfaces: "Token 用量 6,700 tok". */
export const totalUsageText = (usage) => `${ui('Token 用量')} ${exactTok(totalTokens(usage))}`;

/** "12.2K–20.1K tok", or one number when the range is a point. */
export function rangeTok(range) {
  const low = Math.max(0, Math.round(range?.low || 0)), high = Math.max(low, Math.round(range?.high || 0));
  return tok(low === high ? formatCompactTokens(low) : `${formatCompactTokens(low)}${DASH}${formatCompactTokens(high)}`);
}

/** Rows of an estimate: the same fields as ranges; a first run may hit no cache at all. */
export function estimateRows(estimate) {
  const rows = [{ id: 'total', label: ui('预计 Token 用量'), value: rangeTok(estimate.totalTokens) }];
  const mostCached = estimate.inputTokens?.high ? Math.min(100, Math.ceil((estimate.cacheReadTokens?.high || 0) / estimate.inputTokens.high * 100)) : 0;
  rows.push({ id: 'hit', label: ui('缓存命中'), value: `0${DASH}${mostCached}%` });
  rows.push({ id: 'uncached', label: ui('未缓存输入'), value: rangeTok(estimate.uncachedInputTokens) });
  rows.push({ id: 'cacheRead', label: ui('缓存读取'), value: rangeTok(estimate.cacheReadTokens) });
  rows.push({ id: 'output', label: ui('输出'), value: rangeTok(estimate.outputTokens) });
  return rows;
}
export const estimateText = (estimate) => joinRows(estimateRows(estimate));

/** "8–10 次模型调用" (one number when the range is a point). */
export function callsText(calls) {
  const low = Math.max(0, Math.round(calls?.low || 0)), high = Math.max(low, Math.round(calls?.high || 0));
  if (low === high) return high === 1 ? ui('1 次模型调用') : uiFormat('{0} 次模型调用', [high]);
  return uiFormat('{0}–{1} 次模型调用', [low, high]);
}
/** The call count of a finished job, as small print. */
export const usedCallsText = (calls) => (calls === 1 ? ui('1 次调用') : uiFormat('{0} 次调用', [calls]));

/** Total token range only (without call count), for compact material and reader surfaces: "预计 58.3K–96.1K tok". */
export function totalEstimateSummary(estimate) {
  // The range reaches up to what a thinking model writes (lib/token-estimate.js withThinking, #771): it says so beside the number, not only in the panel.
  const thinking = (estimate.notes || []).some((code) => code === 'includes-thinking' || code === 'thinking-default');
  return `${ui('预计')} ${rangeTok(estimate.totalTokens)}${thinking ? ui('（含思考）') : ''}`;
}

/** "预计 58.3K–96.1K tok · 8–10 次模型调用": the one line above the submit button. */
export function estimateSummary(estimate) {
  return `${totalEstimateSummary(estimate)} · ${callsText(estimate.calls)}`;
}

/* ---------- DSH's speed figures (会话统计) ---------- */

/**
 * A length the way DSH's session panel writes it: "1.6秒" under a minute, "2分42秒" from there on.
 * @param ms milliseconds, or null when nothing measured it
 */
export function formatCompactDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = ms / 1000;
  if (seconds < 60) return uiFormat('{0}秒', [Math.round(seconds * 10) / 10]);
  const whole = Math.round(seconds);
  return uiFormat('{0}分{1}秒', [Math.floor(whole / 60), whole % 60]);
}

/** DSH's decode throughput: whole tokens from ten up, one decimal below. */
export function formatTokensPerSecond(tps) {
  const clamped = Math.max(0, Number(tps) || 0);
  return clamped >= 10 ? String(Math.round(clamped)) : String(Math.round(clamped * 10) / 10);
}

/**
 * DSH's 会话统计 rows for the calls of a job: 首 token 平均（TTFT） and 输出速度（TPS）.
 * Each appears only when its calls could measure it, as in DSH's own dialog; nothing is shown otherwise.
 * @param stats the fold of lib/job-timing.js ({ ttftMs, ttftSteps, decodeMs, decodeTokens })
 * @returns [{ id, label, value }]
 */
export function timingRows(stats) {
  const rows = [];
  if (stats?.ttftSteps > 0) rows.push({ id: 'ttft', label: ui('首 token 平均（TTFT）'), value: formatCompactDuration(stats.ttftMs / stats.ttftSteps) });
  if (stats?.decodeMs > 0) rows.push({ id: 'tps', label: ui('输出速度（TPS）'), value: uiFormat('{0} tok/s', [formatTokensPerSecond(stats.decodeTokens / (stats.decodeMs / 1000))]) });
  return rows;
}
export const timingText = (stats) => joinRows(timingRows(stats));

/** Compact cache-hit summary for one step, stage or call (no currency/price). Empty when no prompt input was metered. */
export function compactCacheSummary(usage) {
  if (!usage) return '';
  const hit = cacheHitPercent(usage);
  if (hit === null) return '';
  const read = Number(usage.cacheReadTokens) || 0;
  const write = Number(usage.cacheWriteTokens) || 0;
  if (read > 0 && write > 0) return uiFormat('缓存命中 {0}%（读 {1} / 写 {2}）', [hit, formatCompactTokens(read), formatCompactTokens(write)]);
  if (read > 0) return uiFormat('缓存命中 {0}%（读 {1}）', [hit, formatCompactTokens(read)]);
  if (write > 0) return uiFormat('缓存命中 {0}%（写 {1}）', [hit, formatCompactTokens(write)]);
  return uiFormat('缓存命中 {0}%', [hit]);
}

function ranAsSubagent(job) {
  const mode = job?.execution?.mode || job?.contract?.execution?.mode;
  if (mode === 'subagent') return true;
  if (mode === 'direct') return false;
  const items = [
    ...(Array.isArray(job?.steps) ? job.steps : []),
    ...(Array.isArray(job?.calls) ? job.calls : []),
    ...(Array.isArray(job?.contract?.calls) ? job.contract.calls : []),
    ...(Array.isArray(job?.tasks) ? job.tasks : []),
  ];
  const runners = items.map((item) => item?.runtime || item?.runner).filter((runner) => runner === 'subagent' || runner === 'direct');
  return runners.length > 0 && runners.some((runner) => runner === 'subagent');
}

/**
 * What a finished job should say about its own numbers: when it used more than its estimate's upper bound, and when no
 * call read from the cache. Subagent runs explain session isolation; direct runs explain real provider-cache causes.
 * Empty when there is nothing unusual to say.
 */
export function usageNotes(job) {
  const usage = job?.tokenUsage, estimate = job?.estimate, notes = [];
  if (!usage) return notes;
  const total = totalTokens(usage), high = estimate?.totalTokens?.high;
  if (high > 0 && total > high)
    notes.push(uiFormat('实际用量超出了预计上限（多 {0}%）。预计只按提示词本身估算；模型实际的分词、推理和出错重试会让它偏高。', [Math.round((total / high - 1) * 100)]));
  if (usage.calls > 1 && promptTokens(usage) > 0 && !(usage.cacheReadTokens > 0)) {
    notes.push(ranAsSubagent(job)
      ? ui('这次没有命中缓存：每个出题、审阅步骤都是各自独立的会话，彼此不共享缓存；预计用量本来就不指望缓存。')
      : ui('这次没有命中缓存：可能是当前模型服务商未启用或未上报提示词缓存、共享前缀未达到最低缓存阈值，或缓存已过期；预计用量本来就不指望缓存。'));
  }
  return notes;
}

/** The estimate a job kept, as "预计 …" without the call count. */
export const expectedText = (estimate) => `${ui('预计')} ${rangeTok(estimate.totalTokens)}`;

const FEATURE_LABELS = () => ({
  generate: ui('出题'), repair: ui('改题与复核'), book: ui('复习全书 / 总纲'), coach: ui('陪学'), flow: ui('学习流'), case: ui('案例'), audio: ui('音频文本'), other: ui('其他'),
});
/** Features in the product's order, with their names. */
export const USAGE_FEATURE_ORDER = Object.freeze(['generate', 'repair', 'book', 'coach', 'flow', 'case', 'audio', 'other']);
export const featureLabel = (id) => FEATURE_LABELS()[id] || id;

/** One stage of an estimate, in plain words. */
export function stageLabel(id, feature) {
  if (feature === 'case' && id === 'author') return ui('写案例和评分标准');
  return ({
    plan: ui('规划考点'), author: ui('出题与自查'), review: ui('独立审阅'), grade: ui('按评分标准批改'), suggest: ui('帮我想想'),
    article: ui('写讲解'), proofread: ui('校对'), translate: ui('翻译'), title: ui('起标题'),
    // The scale of a review book's rest, from its sample (#710).
    bookPoints: ui('其余知识点（写、审阅、修复）'), exam: ui('考情（对照样卷）'), inventory: ui('清点资料'),
    kit: ui('写答题模板'), confusables: ui('写易混概念对照'),
    classify: ui('内容分类'), taxonomy: ui('归纳主题目录'), classifyBatch: ui('分批内容分类'),
  })[id] || id;
}

/** What an estimate cannot know, as a sentence per note code. */
export function noteText(code, estimate = {}) {
  const blocked = estimate.blocked;
  switch (code) {
    case 'cache-depends': return ui('缓存命中多少取决于服务商的缓存；第一次运行可能是 0。');
    case 'retries': return ui('出错重试（例如模型返回的格式不对）会多调用几次，实际用量可能更多。');
    case 'large-selection': return ui('资料较多：规划阶段会把每份资料读一遍，之后每一批只带上规划选中的页。缩小页码范围能明显减少用量。');
    case 'over-limit': return blocked
      ? uiFormat('你选的 {1} 份资料共 {3} 字符，超过了一次最多 {0} 字符的上限，请缩小页码范围或分批出题。上面的数字是一次最多能选入的资料（约前 {2} 份）的用量。',
        [formatExactTokens(blocked.limit), blocked.totalSources, blocked.fitSources, formatExactTokens(blocked.chars)])
      : '';
    case 'effort-high': return ui('推理程度越高，推理 token 越多（计入输出）。');
    case 'cjk-higher': return ui('中文内容的实际 token 通常更接近上限。');
    case 'includes-thinking': return ui('输出按这台机器量到的每次调用写出量算，里面包含模型的思考 token。');
    case 'thinking-default': return ui('这台机器还没量过的阶段，输出的上限按会思考的模型的典型用量（含思考）估；不思考的模型会落在范围的下半。');
    case 'transcript-estimated': return ui('转写稿的长度按正常语速估算；中文讲课的转写稿更短，但每个字的 token 更多。');
    case 'language-unknown': return ui('录音讲的是中文还是英文，要转写之后才知道，所以这里把两种情况都算进范围。');
    case 'transcribe-separate': return ui('转写本身按音频时长计，不在这里；见「音频转写」页的用量与额度。');
    default: return '';
  }
}
/** How the two ends of every range are counted. */
export const methodNote = (canChat = true) => ui(hostWords(canChat, '下限按 DSH 的固定估算；上限按 DeepSeek 公布的换算（中文每字约 0.6 token，英文每字符约 0.3）。',
  '下限按固定估算；上限按 DeepSeek 公布的换算（中文每字约 0.6 token，英文每字符约 0.3）。'));
