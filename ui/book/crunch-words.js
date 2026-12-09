/* 期末一周 (M7) and 备考计划: the words of the plans' days, points and mock paper. Every sentence is a literal ui() / uiFormat() call (the English is in
   ui/locales/en.outline.json); the plans themselves (lib/crunch-plan.js, lib/plan-schedule.js) only give codes and numbers. */
import { ui, uiFormat } from '../i18n.js';
import { formatList, joinMeta } from '../format.js';
import { kindOf } from '../../lib/contracts/question-presentation.js';
import { weekLine } from '../../lib/contracts/book/plan.js';

/** The one line of why a day holds what it holds (lib/crunch-plan.js and lib/plan-schedule.js `reason`; 'learn', 'learn-size', 'learn-over', 'learn-free', 'exam-today'
    and 'done' are the same code in both). */
export function reasonText(reason) {
  const r = reason || {};
  switch (r.code) {
    case 'learn': return uiFormat('先学考得多又薄弱的 {0} 节（{1} 节样卷考过）：每节读完练 5 道，约 {2} 分钟。', [r.count, r.tested, r.minutes]);
    case 'learn-size': return uiFormat('样卷没有考情，各节一样重：先学最薄弱的 {0} 节，每节读完练 5 道，约 {1} 分钟。', [r.count, r.minutes]);
    case 'learn-over': return uiFormat('节数多于时间：这一天合并了 {0} 节，约 {1} 分钟，超过每天的 {2} 分钟。', [r.count, r.minutes, r.capacity]);
    case 'learn-free': return ui('这一天没有新的节：复习到期和薄弱的题。');
    case 'flip': return uiFormat('不再做新题：翻看 {0} 节，易错点多的先看（共 {1} 条易错点）。', [r.count, r.pitfalls]);
    case 'flip-mock': return uiFormat('考前最后一天：翻看剩下的 {0} 节，再做一套模拟卷。', [r.count]);
    case 'exam-today': return uiFormat('今天考试：只翻看 {0} 节的易错点。', [r.count]);
    case 'off': return ui('这一天休息。');
    case 'done': return uiFormat('这一天做完了 {0} 节。', [r.count]);
    case 'review': return uiFormat('复习日：回看学过的 {0} 节，最薄弱、易错点最多的先看。', [r.count]);
    case 'review-learn': return ui('还没学完：这一天先把最重要的一节学了。');
    case 'mock': return ui('模拟考：整卷演练一遍，检验阶段目标（「出一套模拟卷」）。');
    case 'rest': return ui('计划里的休息日。');
    case 'weekday': return ui('不在学习日里：这一天休息。');
    case 'looked': return uiFormat('这一天翻看了 {0} 节。', [r.count]);
    case 'exam-day': return uiFormat('考试日：只翻看全部 {0} 节的易错点。', [r.count]);
    case 'week': return r.carried ? uiFormat('按每周几章排：今天读 {0} 节，约 {1} 分钟，其中 {2} 节是前几周没学完的。', [r.count, r.minutes, r.carried])
      : uiFormat('按每周几章排：今天读 {0} 节，约 {1} 分钟。', [r.count, r.minutes]);
    default: return '';
  }
}

/** What a day is, in a few words: 学习日 / 翻看日 / 翻看日 · 模拟卷 / 休息, and the plan's 复习日 / 模拟考. */
export const dayKind = day => (day?.mode === 'flip' ? (day.mock ? joinMeta([ui('翻看日'), ui('模拟卷')]) : ui('翻看日')) : day?.mode === 'off' ? ui('休息')
  : day?.mode === 'review' ? ui('复习日') : day?.mode === 'mock' ? ui('模拟考') : ui('学习日'));

/** 「本周：第 3–4 章」: the chapters of the week today is in (a weekly plan, lib/plan-weekly.js `weekly`); before the first week the day it starts, after the last that the weeks are over. */
export function weekText(weekly) {
  if (weekly.current) {
    const { from, to } = weekLine(weekly.current);
    return from === to ? uiFormat('本周：第 {0} 章', [from]) : uiFormat('本周：第 {0}–{1} 章', [from, to]);
  }
  const shown = date => `${date.slice(5, 7)}/${date.slice(8, 10)}`;
  return weekly.position === 'before' ? uiFormat('每周 {0} 章，{1} 开始', [weekly.chaptersPerWeek, shown(weekly.startsOn)]) : uiFormat('计划排到 {0}，已经过了', [shown(weekly.endsOn)]);
}

/** "距考试 N 天" / "今天考试". */
export const countdownText = daysLeft => (daysLeft === 0 ? ui('今天考试') : daysLeft === 1 ? ui('距考试 1 天') : uiFormat('距考试 {0} 天', [daysLeft]));

/** A point's line under its title: its questions (or 只读), the sample papers that tested it, its weak questions, its 易错点. */
export const pointMeta = point => joinMeta([
  point.questions ? uiFormat('{0} 道题', [point.questions]) : ui('只读，没有题'),
  point.tested ? uiFormat('样卷考过 {0} 份', [point.tested]) : '',
  point.weak ? uiFormat('{0} 题薄弱', [point.weak]) : '',
  point.pitfalls ? uiFormat('{0} 条易错点', [point.pitfalls]) : '',
]);

/** A crunch point's exam-day band (#894, lib/exam-day-band.js) in one word; '' for a point without one (no exam date ahead, nothing answered yet). */
export const examBandText = band => (band === 'solid' ? ui('到考试日仍稳') : band === 'slip' ? ui('到考试日会掉') : band === 'weak' ? ui('已经不稳') : '');
/** What the three bands mean and what they rest on (a projection with no further review; never a percentage). */
export const examBandHelp = () => ui('按不再复习推算到考试日（照复习排期的记忆曲线）：「到考试日仍稳」今天稳，不再复习到考试日也还稳；「到考试日会掉」今天稳，到考试日会忘到不稳；「已经不稳」今天就还没稳。');
/** The tone of a band's word: 会掉 is the news and stands out; 已经不稳 (not solid today by the readiness rule) stays quiet, the row's numbers say why. */
export const EXAM_BAND_TONE = Object.freeze({ solid: 'success', slip: 'warning', weak: 'neutral' });

/** One 易错点 of a point (lib/book-flip.js): what was asked, an answer card's pitfall, what was explained. */
export const mistakeText = item => uiFormat(item.kind === 'asked' ? '问过：{0}' : item.kind === 'explained' ? '弄懂：{0}' : '易错：{0}', [item.text]);

const kindLabel = kind => (kind === 'case' ? ui('案例题') : kindOf(kind) ? ui(kindOf(kind).short) : kind);
/** What a mock paper leaves out, by kind: "开放 1 道、闪卡 17 道". */
export const leftOutText = leftOut => formatList(Object.entries(leftOut || {}).filter(([, n]) => n > 0).map(([kind, n]) => uiFormat('{0} {1} 道', [kindLabel(kind), n])));
