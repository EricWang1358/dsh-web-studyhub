import React, { useCallback, useContext, useRef, useState, useSyncExternalStore } from 'react';
import { errorMessage, ui, uiFormat, uiMessage } from '../i18n.js';
import { Button, InlineMessage, ProgressBar, Tooltip, useNow } from '../components/index.js';
import { useInjectCss } from '../shared.js';
import { AppContext } from '../app/app-context.js';
import { dismissJobs, useQuickActions } from '../quick-actions.js';
import { joinMeta } from '../format.js';
import css from './compact-card.css';
import { contractOf, isRunningTask, taskKindOf } from './task-model.js';
import { sampleResultLabel, taskSummary, stageLabel } from './task-summary.js';
import { badgeText } from './task-parallel.js';
import { progressHint, runFacts } from './task-facts.js';
import { runningCalls, callLabel } from './call-labels.js';
import { resultOpener } from './task-actions.js';
import { keepsOf } from './task-control.js';
import { FAILED_HAND_OFF_WHAT, failedHandOffInput } from './failed-hand-off.js';
import { HandOff } from '../hand-off/HandOff.jsx';
import { hasChatHost } from '../hand-off/use-hand-off.js';
import { useToast } from '../components/Feedback.jsx';
import { offerRestore } from '../undoable.js';
import { batchRun } from './task-batch.js';

/* The compact job card that replaces the big per-feature cards on the pages (音频转写, the home's question runs, PDF conversions): a status dot, the
   title and its percent, a thin bar, ONE status line, a stop (or 知道了) slot of fixed width and a primary button of fixed width, so the cards line up.
   Everything it says is read from the job's contract; the detail of a job (every step, the live output, the log, the controls) is in the 任务 console,
   which 「查看详情」 opens with this job selected. */

const UNIT = { files: '个文件', pages: '页', paragraphs: '段', questions: '题', steps: '步' };

/** Which piece of a long conversion is being worked on: the adaptive plan decides its windows one at a time ("第 3 段"), a fixed one knows how many there are. */
function pieceOf(contract) {
  const chunk = contract.kind === 'pdf-convert' ? contract.detail.chunk : null;
  if (!chunk?.index) return '';
  return contract.detail.adaptive ? uiFormat('第 {0} 段', [chunk.index]) : chunk.count > 1 ? uiFormat('第 {0}/{1} 段', [chunk.index, chunk.count]) : '';
}

/** The one line under the bar: how many are done, what is happening now, the notices; or the reason, or what the result is. */
export function cardLine(job, clock = Date.now()) {
  const contract = contractOf(job), { progress, status, result, error } = contract;
  const notices = contract.detail?.notices?.length || contract.detail?.warnings?.length || 0, noticed = notices ? uiFormat('{0} 条提醒', [notices]) : '';
  if (status === 'failed' || status === 'interrupted') return uiMessage(error?.message || stageLabel(contract.stage));
  const own = contract.detail?.own, ownCount = own?.asked > 0 ? uiFormat('本任务 {0}/{1} 题', [own.made, own.asked]) : '';
  if (status === 'cancelled') return joinMeta([ui('已停止'), ownCount ? uiFormat('停在 {0}', [ownCount]) : progress.total > 0 ? uiFormat('停在 {0}/{1}', [progress.done, progress.total]) : '',
    keepsOf(job, 'cancel') === 'nothing' ? ui('没有保存任何结果') : ui('已完成的部分已保留')]);
  if (status === 'complete' && taskKindOf(job) === 'audio') {
    const { review, reusedWhole, corrected, uncertain } = contract.detail, sources = result.refs.filter((ref) => ref.kind === 'source').length;
    if (review) return uiFormat('复核完成：改进正稿 {0} 处 · 判定原文无误 {1} 处 · 仍拿不准 {2} 处', [review.applied, review.rejected, review.unsure]);
    return joinMeta([reusedWhole ? ui('已导入过，直接复用') : uiFormat('已存为 {0} 份资料 · 校对修正 {1} 处', [sources, corrected]),
      uncertain > 0 ? uiFormat('另有 {0} 处把握不大的疑似错词没有改，可在资料里查看', [uncertain]) : '', noticed]);
  }
  const sampleLabel = sampleResultLabel(contract);
  if (sampleLabel) return stageLabel(contract.stage) || sampleLabel;
  if (status === 'complete') {
    const isCompanion = result.refs.some((ref) => ref.kind === 'companion') || contract.kind === 'companion-lesson-build';
    if (isCompanion) {
      const slideCount = Number(contract.detail?.slideCount) || 0;
      return joinMeta([
        slideCount > 0 ? uiFormat('已生成 {0} 页交互伴学课', [slideCount]) : ui('交互伴学课已就绪'),
        result.completeness === 'partial' ? ui('只完成了一部分') : '',
        noticed,
      ]);
    }
    const sources = result.refs.filter((ref) => ref.kind === 'source').length;
    // A 考点清单 is not course material: its own words, not a count of sources.
    return joinMeta([sources ? uiFormat('已存为 {0} 份资料', [sources]) : result.refs.some((ref) => ref.kind === 'exam-point-list') ? ui('已保存考点清单')
      : result.refs.some((ref) => ref.kind === 'draft') ? ui('草稿已生成') : ui('已完成'),
      result.completeness === 'partial' ? ui('只完成了一部分') : '', ownCount || (progress.unit && progress.total > 0 && UNIT[progress.unit] ? uiFormat('{0}/{1} {2}', [progress.done, progress.total, ui(UNIT[progress.unit])]) : ''), noticed]);
  }
  if (contract.kind === 'pdf-convert' && status === 'queued') {
    const pages = progress.done > 0 && progress.total > 0
      ? uiFormat('{0}/{1} {2}完成', [progress.done, progress.total, ui(UNIT.pages)])
      : progress.total > 0 ? uiFormat('共 {0} 页', [progress.total]) : '';
    const q = contract.detail?.queue, head = q?.head?.title || '';
    const waiting = q?.count > 1 && head
      ? uiFormat('排队等待本机引擎（前面有 {0} 份 PDF，正在解析「{1}」，完成后自动开始）', [q.count, head])
      : head
        ? uiFormat('排队等待本机引擎（正在解析「{0}」，完成后自动开始）', [head])
        : ui('排队等待本机引擎空闲后自动开始');
    return joinMeta([pages, waiting, runFacts(job, clock), noticed]);
  }
  const isIndex = contract.kind === 'retrieval-index';
  const now = isIndex ? null : runningCalls(contract.calls).find((call) => call.kind !== 'wait');
  const count = !isIndex && progress.total > 0 && ['files', 'pages', 'paragraphs'].includes(progress.unit) ? uiFormat('{0}/{1} {2}完成', [progress.done, progress.total, ui(UNIT[progress.unit])]) : '';
  const doing = now ? uiFormat('正在{0}', [callLabel(now, { file: true })]) : stageLabel(contract.stage);
  const pdfNote = contract.kind === 'pdf-convert' && status === 'running' && contract.detail?.note ? uiMessage(contract.detail.note) : '';
  // 要求并行: a job beside the queue is marked; one a model error sent back says so.
  const queue = contract.detail?.requeued && status === 'queued' ? ui('已退回排队，等前面的任务完成后自动继续') : contract.detail?.parallel ? badgeText() : '';
  return joinMeta([contract.status === 'paused' ? ui('已暂停') : contract.status === 'pausing' ? ui('正在暂停') : '', queue, count, doing, pieceOf(contract), pdfNote, runFacts(job, clock), noticed]);
}

export default function CompactJobCard({ job, onStop, onDismiss, primary, links, title, line, onOpenConsole, className, ...rest }) {
  useInjectCss(css, 'study-compact-card');
  const app = useContext(AppContext) || {}, quick = useQuickActions(), toast = useToast(), host = app.host;
  const contract = contractOf(job), summary = { ...taskSummary(job) }, percentHint = progressHint(job).percent, live = isRunningTask(job), unknown = summary.percent === null && live;
  // The clock ticks for running audio cards (elapsed run time) and active PDF cards (dynamic expected completion countdown); other cards do not subscribe.
  const now = useNow(1000, { enabled: live && ['audio', 'pdf'].includes(taskKindOf(job)) });
  const openConsole = onOpenConsole || (() => app.nav?.show?.task?.(contract.jobId));
  const liveRef = useRef(true);
  useSyncExternalStore(useCallback(() => {
    liveRef.current = true;
    return () => { liveRef.current = false; };
  }, []), () => true, () => true);
  const flightRef = useRef(new Set());
  const [busyKeys, setBusyKeys] = useState([]);
  const isBusy = (key) => busyKeys.includes(key);
  const runGuarded = async (key, work, onSuccess) => {
    if (flightRef.current.has(key)) return;
    flightRef.current.add(key);
    setBusyKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    try {
      const done = await work();
      onSuccess?.(done);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      flightRef.current.delete(key);
      if (liveRef.current) setBusyKeys((prev) => prev.filter((item) => item !== key));
    }
  };
  const cancel = () => runGuarded('__stop__', () =>
    (onStop ? onStop() : app.core?.act?.('job.control', { jobId: contract.jobId, action: 'cancel' })));
  // 归档 puts the task in 已归档 (nothing is deleted); the notice says so and offers 撤销 (job.unarchive), from whichever page the card is on. A card that folds older
  // runs of the same draft archives them too (the caller's onDismiss answers { ok, ids }), and 撤销 brings every one of them back.
  // The notice names the task plainly (its own title, as the 任务 console does), never the card's headline (「「X」草稿已生成」 in brackets again).
  const taskName = taskSummary(job).title;
  const dismiss = () => runGuarded('__dismiss__',
    () => (onDismiss ? onDismiss() : quick ? dismissJobs(quick, job.id) : app.core?.act?.('job.archive', { jobId: job.id })),
    (done) => {
      if (done === undefined && !onDismiss && !quick) return;
      if (done === false || done?.ok === false) return;
      offerRestore(toast, { message: uiFormat('已归档「{0}」：在「任务」的「已归档」里。', [taskName]), restored: uiFormat('已取消归档「{0}」', [taskName]),
        restore: async () => {
          const ids = Array.isArray(done?.ids) && done.ids.length ? [...new Set(done.ids)] : [contract.jobId];
          const back = await batchRun('unarchive', ids, { quick, core: app.core });
          if (back.ok === false) { toast.error(errorMessage(back.message)); return false; }
          Promise.resolve().then(() => app.core?.refresh?.()).catch(() => {});
          return true;
        },
        focus: () => document.querySelector(`.cjc[data-job-id="${CSS.escape(job.id)}"] .cjc__go`) });
    });
  const result = !live && contract.status === 'complete' ? resultOpener(job, app) : null;
  const go = primary || result || (!live && summary.state !== 'held' && ['failed', 'interrupted', 'cancelled'].includes(contract.status) && contract.actions?.retry?.available ? { label: ui('看原因并继续'), run: openConsole }
    : { label: ui('查看详情'), run: openConsole });
  if (title) summary.title = title;
  const stoppable = contract.actions?.cancel?.available && live, tone = summary.state, dismissFailure = quick?.failures[job.id];
  // A run that failed, was interrupted or was stopped: 「发给主会话」 is the last quiet way on (the hand-off plan N8; the console's line is N9).
  const handOff = failedHandOffInput(job, { line: line || cardLine(job, now) });
  // The arrow says the button takes the learner somewhere (the console, a draft, practice); an action that works on this card (`here`: 接着做, 继续, 再试一次) has none.
  const goButton = <Button className="cjc__go" size="sm" busy={isBusy('__go__')} disabled={go.disabled} aria-label={`${go.label}：${summary.title}`} iconEnd={go.here ? undefined : 'arrow-right'} onClick={go.run ? (event) => runGuarded('__go__', () => go.run(event)) : undefined}>{go.label}</Button>;
  return (
    <article className={['cjc', job.leaving && 'is-leaving', className].filter(Boolean).join(' ')} data-job-id={job.id} data-state={tone} aria-label={summary.title} {...rest}
      aria-hidden={job.leaving ? 'true' : undefined} inert={job.leaving || undefined}>
      <span className="cjc__dot" data-state={tone} aria-hidden="true" />
      <div className="cjc__main">
        <div className="cjc__top">
          <strong className="cjc__title">{summary.title}</strong>
          {percentHint && summary.percent !== null && !['fail', 'interrupted', 'stopped', 'done', 'held'].includes(tone)
            ? <Tooltip layer content={percentHint} anchorClassName="cjc__pct-anchor"><span className="cjc__pct" data-state={tone} data-metric-hint tabIndex={0}>{`${summary.percent}%`}</span></Tooltip>
            : <span className="cjc__pct" data-state={tone}>{tone === 'fail' ? ui('失败') : tone === 'interrupted' ? ui('已中断') : tone === 'stopped' ? ui('已停止') : tone === 'done' ? ui('完成') : tone === 'held' ? ui('等你导入') : summary.percent === null ? '' : `${summary.percent}%`}</span>}
        </div>
        <ProgressBar className="cjc__bar" size="sm" value={summary.percent ?? 0} max={100} indeterminate={unknown} tone={tone === 'fail' ? 'error' : tone === 'done' ? 'success' : 'accent'} label={uiFormat('{0} 的进度', [summary.title])} />
        <span className="cjc__line" role={tone === 'fail' ? 'alert' : undefined}>{line || cardLine(job, now)}</span>
      </div>
      <div className="cjc__slot">
        {stoppable ? <Button variant="quiet" size="sm" busy={isBusy('__stop__')} aria-label={uiFormat('停止：{0}', [summary.title])} onClick={cancel}>{ui('停止')}</Button>
          : !live ? <Button variant="quiet" size="sm" busy={isBusy('__dismiss__')} aria-label={uiFormat('归档：{0}', [summary.title])} onClick={dismiss}>{ui('归档')}</Button> : null}
      </div>
      {/* The other ways on, as the card's one kind of quiet button ([{ label, run (or onClick), here, icon, disabled, tip, aria }]; tip: on hover and focus): the card keeps ONE primary button. Like it, a link that takes the learner somewhere ends in →, one that works where it stands (`here`) has none (#1073 round 9); one that hands over to the DSH main chat leads with `icon: 'external'` and has no arrow (round 10). */}
      {(links?.length > 0 || handOff) && <div className="cjc__links">{(links || []).map((link) => {
        const handler = link.run ?? link.onClick, key = `link:${link.label}`;
        const button = <Button key={link.label} variant="quiet" size="sm" icon={link.icon} iconEnd={link.here || link.icon ? undefined : 'arrow-right'} busy={isBusy(key)} disabled={link.disabled} aria-label={link.aria} onClick={handler ? (event) => runGuarded(key, () => handler(event)) : undefined}>{link.label}</Button>;
        return link.tip ? <Tooltip key={link.label} layer content={link.tip} anchorClassName="cjc__link-anchor">{button}</Tooltip> : button;
      })}{handOff && <HandOff id="job.failed" shape="quiet" input={handOff} what={FAILED_HAND_OFF_WHAT} copyWhat="复制这条失败任务的诊断提示词，可粘贴到外部 AI 协助排查" aria-label={hasChatHost(host) ? uiFormat('发给主会话：{0}', [summary.title]) : uiFormat('复制提示词：{0}', [summary.title])} />}</div>}
      {/* A dismissal that did not go through says so next to the card that came back. */}
      {dismissFailure && <InlineMessage className="cjc__problem" tone="error">{uiFormat('没能移除这条记录：{0}', [dismissFailure])}</InlineMessage>}
      {/* `primary.tip`: what the button does first, on hover and focus (never a title attribute). */}
      {go.tip ? <Tooltip layer content={go.tip} anchorClassName="cjc__go-anchor">{goButton}</Tooltip> : goButton}
    </article>
  );
}
