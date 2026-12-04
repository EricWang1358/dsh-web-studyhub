import { ui, uiFormat } from '../i18n.js';
import { joinMeta } from '../format.js';

/* Lightweight call-label and active-call helpers shared between the daily path's compact job cards (CompactJobCard, task-facts)
   and the on-demand TaskConsole (call-model). Keeping these separate from call-model.js keeps the console's timeline and log
   formatters (convert-log, index-log, vision-log) out of the workspace first load. */

export const KIND_LABEL = { transcribe: '转写', proofread: '校对', translate: '翻译', title: '生成标题', plan: '提取知识点与原文', blueprint: '确定答案与情景', author: '出题与自查',
  review: '独立审阅', repair: '修复题目', publish: '发布检查', prep: '备题', wait: '限流等待', other: '模型调用', 'live.correct': '课堂校正',
  inventory: '清点资料', outline: '归纳知识点', write: '写讲解', cards: '补术语卡', confusables: '写易混概念对照', exam: '写考情', kit: '写答题模板',
  taxonomy: '归纳主题目录', 'classify-batch': '按内容整理分类', 'organize-batch': '整理课程归属',
  // A search-index build's one local call (no model): lib/contexts/generation/retrieval/jobs/retrieval-index.js.
  index: '写入检索索引' };
/** The review book's review and repair are of explanations, not questions: their calls say so (their stage label is exactly the word). */
const STAGE_LABEL = { review: '审阅讲解', repair: '修复讲解', place: '概念归位',
  taxonomy: '归纳主题目录', 'classify-batch': '按内容整理分类', 'organize-batch': '整理课程归属',
  terms: '补齐生词', 'terms-repair': '修复补词格式' };

/** The calls each kind of audio job can make, in the order the work goes: what its timeline legend may name. A task of the original path is one kind for all of them. */
const AUDIO_CALLS = { 'audio-subtitles': ['proofread', 'translate'], 'audio-review': ['proofread'], 'audio-live-save': ['proofread', 'translate'], 'audio-live-correction': ['live.correct'] };
export const audioCallKinds = (contractKind) => AUDIO_CALLS[contractKind] || ['transcribe', 'proofread', 'translate'];

/** A call as a short phrase: "校对 6/9", "限流等待"; `file` adds the recording it belongs to. */
export function callLabel(call, { file = false } = {}) {
  if (!call) return '';
  const stageOrKind = call.stage || call.kind;
  let counted;
  if (stageOrKind === 'taxonomy') {
    counted = ui('归纳主题目录');
  } else if (stageOrKind === 'classify-batch') {
    counted = call.part != null && call.parts ? uiFormat('内容分类第 {0}/{1} 批', [call.part, call.parts]) : ui('按内容整理分类');
  } else if (stageOrKind === 'organize-batch') {
    counted = call.part != null && call.parts ? uiFormat('课程归属第 {0}/{1} 批', [call.part, call.parts]) : ui('整理课程归属');
  } else {
    const base = ui(STAGE_LABEL[call.stage] || KIND_LABEL[call.kind] || KIND_LABEL.other);
    counted = call.kind !== 'wait' && call.part != null && call.parts ? uiFormat('{0} {1}/{2}', [base, call.part, call.parts]) : base;
  }
  // A review asked again because its reply could not be used (lib/generation.js) is a retry of the same review, and is called that.
  const numbered = call.kind === 'review' && call.retry > 0 ? uiFormat('{0} · 第 {1} 次重新审阅', [counted, call.retry]) : counted;
  // A transcript taken from the saved one is a call too (drawn as a blue bar), and is called what it is.
  const label = call.reused ? uiFormat('{0} · 复用', [numbered]) : numbered;
  return file && call.file ? joinMeta([label, call.file]) : label;
}

/** The calls in flight (and the waits), the newest first. */
export function runningCalls(calls) {
  return (calls || []).filter((call) => call.status === 'running' || call.status === 'waiting').sort((a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0));
}
