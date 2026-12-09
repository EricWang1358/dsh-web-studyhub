import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadJobTiming } from '../../lib/contracts/job-contract.js';
import { ui, uiFormat } from '../i18n.js';
import { hasChatHost } from '../host-copy.js';
import { Banner, Button, Checkbox, EmptyState, Menu, PageHeader, SegmentedControl, Tooltip, useNow } from '../components/index.js';
import { useInjectCss } from '../shared.js';
import { useApp } from '../app/app-context.js';
import { useQuickActions, dismissJobs } from '../quick-actions.js';
import { formatDateTime, joinMeta } from '../format.js';
import denseCss from '../dense-surface.css';
import css from './task-console.css';
import { contractOf, tasksOf, taskId, taskFilters, filterTasks, pickTask, isRunningTask, isArchivedTask, archivedTasksOf } from './task-model.js';
import { isSelectableTask, reconcileSelection, selectionSummary, toggleAll, toggleSelection } from './task-selection.js';
import { batchMessage, batchRun } from './task-batch.js';
import SelectBar from './SelectBar.jsx';
import { useUndoable } from '../use-undoable.js';
import { useScrollEdges } from '../components/use-scroll-edges.js';
import { deleteNoticeText } from './delete-notice.js';
import { taskSummary } from './task-summary.js';
import { usageLine } from './task-facts.js';
import Metrics from './Metrics.jsx';
import { headerActions, autoToggle, retryTitle, fixOf, installResume } from './task-control.js';
import RunLine from './RunLine.jsx';
import TimeLimit from './TimeLimit.jsx';
import { limitFacts, marksOf, slowSteps } from './time-limit.js';
import TaskUsage from './TaskUsage.jsx';
import { actionLabel, autoLabel } from '../coverage/copy.js';
import ControlRow from './ControlRow.jsx';
import ContinuedNote from './ContinuedNote.jsx';
import QueueNote, { ParallelBadge, ParallelButton } from './ParallelParts.jsx';
import TaskBody from './TaskBody.jsx';
import TaskMore from './TaskMore.jsx';
import { readJSON, writeJSON } from '../storage.js';
import { CoverageTopUpPopover } from '../coverage/CoverageTopUp.jsx';
import { useCoverage } from '../coverage/use-coverage.js';
import { draftShortfall } from '../coverage/use-shortfall.js';
import { continueArgs, continueNotice, topUpArgs, topUpNotice } from '../coverage/top-up.js';
import { modelReadiness } from '../generation-status.js';
import { visionBannerCopy } from '../vision-copy.js';

/* The 任务 console. One surface for every background job: the page header (title, what is here, the filters), then a list on the left and the whole story of the
   selected job on the right. It reads the jobs of the snapshot through their contract (lib/job-contract.js) and sends every action to job.control; what it offers
   is what the contract says is available. With no task at all the page is its header and one empty state; a filter with nothing in it says so once, in place of
   the list and the detail. */

const FILTER_LABEL = { all: '全部', running: '进行中', failed: '失败/中断', archived: '已归档' };
/** What an empty filter says (the tasks are elsewhere: another filter has them). */
const EMPTY_FILTER = {
  all: () => ({ title: ui('现在没有任务'), description: ui('归档的任务在「已归档」里。') }),
  running: () => ({ title: ui('没有进行中的任务') }),
  failed: () => ({ title: ui('没有失败或中断的任务') }),
  archived: () => ({ title: ui('还没有归档的任务'), description: ui('已结束的任务点「归档」，会放在这里。') }),
};
/** The row of a task in the list: where the keyboard focus goes back to after 撤销. */
const rowOf = (id) => () => document.querySelector(`.tc-row[data-task-id="${CSS.escape(id)}"]`);

function percentWord(summary) {
  if (summary.state === 'fail') return ui('失败');
  if (summary.state === 'interrupted') return ui('已中断');
  if (summary.state === 'queued') return ui('排队');
  return summary.percent === null ? '—' : `${summary.percent}%`;
}

function TaskRow({ summary, selected, onPick }) {
  return (
    <Button variant="quiet" block className="tc-row" aria-pressed={selected} data-task-id={summary.id} title={summary.title} onClick={() => onPick(summary.id)}>
      <span className="tc-dot" data-state={summary.state} aria-hidden="true" />
      <span className="tc-row__title">{summary.title}</span>
      <span className="tc-num" data-state={summary.state}>{percentWord(summary)}</span>
      <span className="tc-row__sub">{joinMeta([summary.kindLabel, summary.line])}</span>
    </Button>
  );
}

/** A row and, beside it, the box that selects it (only a finished task has one; the others keep the column so the rows line up). */
function TaskItem({ task, summary, picked, checked, onPick, onCheck }) {
  const selectable = isSelectableTask(task);
  return (
    <div className="tc-item" data-checked={checked ? 'true' : undefined}>
      {selectable
        ? <Checkbox className="tc-item__check" label="" checked={checked} aria-label={uiFormat('选择任务：{0}', [summary.title])} onChange={() => onCheck(summary.id)} />
        : <span className="tc-item__check" aria-hidden="true" />}
      <TaskRow summary={summary} selected={picked} onPick={onPick} />
    </div>
  );
}

/** The row of 即时控制 of an archived task: the same height, and the words for what archived means. */
function ArchivedNote({ task }) {
  const at = task.archived?.at ? formatDateTime(task.archived.at, 'stamp') : '';
  return (
    <div className="tc-controls" role="note" aria-label={ui('已归档')} data-archived="true">
      <span className="tc-controls__title">{ui('已归档')}</span>
      <span className="tc-controls__idle">{at ? uiFormat('{0} 归档。这是只读记录：不能继续、重试或调整；取消归档后恢复。', [at]) : ui('这是只读记录：不能继续、重试或调整；取消归档后恢复。')}</span>
    </div>
  );
}

function Detail({ task, data, openers, full, onFull, onDelete, undoable, jobTiming }) {
  const { core, settingsEntry, learn, host } = useApp();
  const quick = useQuickActions();
  const contract = contractOf(task), summary = taskSummary(task), actions = headerActions(task), archived = isArchivedTask(task);
  const live = isRunningTask(task), now = useNow(1000, { enabled: live });
  const key = contract.jobId, day = contract.kind === 'coach-daily';
  /* 归档 puts the task in 已归档 (nothing is deleted) and offers 撤销 (ui/undoable.js restoreWith); 取消归档 puts it back. Both go the light way. */
  const settle = async (run, then) => {
    const done = await run();
    if (done?.ok === false) { core.setError?.(done.message || ui('这次没有成功，也没有拿到具体原因。可以再试一次。')); return false; }
    then(); Promise.resolve(core.refresh?.()).catch(() => {});
    return true;
  };
  const unarchiveNow = () => settle(() => batchRun('unarchive', [key], { quick, core }), () => {});
  const archive = () => settle(() => (quick ? dismissJobs(quick, task.id) : core.act('job.archive', { jobId: task.id })), () => undoable.restoreWith({
    message: uiFormat('已归档「{0}」：在「已归档」里。', [summary.title]), restored: uiFormat('已取消归档「{0}」', [summary.title]), restore: unarchiveNow, focus: rowOf(key) }));
  const unarchive = () => settle(() => batchRun('unarchive', [key], { quick, core }), () => core.notify?.(ui('已取消归档')));
  // A past day of 为你定制: 删除这一天 hides it at once; the record goes when the 撤销 time is over (job.dismiss has no way back).
  const removeDay = () => undoable.commitLater({ keys: [key], message: uiFormat('已删除「{0}」的记录', [summary.title]),
    commit: async () => { await core.call('job.dismiss', { jobId: task.id }); Promise.resolve(core.refresh?.()).catch(() => {}); return true; },
    failed: (reason) => uiFormat('没能删除「{0}」，已放回原处：{1}', [summary.title, reason]), focus: rowOf(key) });
  // 打开资料: only when the task concerns ONE material of the library; it is the same way in as the result button of a conversion or transcript (which it then stands in for).
  const material = openers.materialOf?.(task, data) || null, found = openers.resultOf(task, data), result = material && found?.kind === 'source' ? null : found, usage = usageLine(task, { canChat: hasChatHost(host) });
  // The time limit and the steps that took the time (ui/tasks/time-limit.js): drawn by the strip under the facts and marked on the timeline, from the same steps. Only a task whose record knows a limit has them
  // (a transcription that runs long is just a long file). An ended task counts its calls up to its own end, never up to now.
  const limited = limitFacts(contract, { now }), clock = live ? now : Date.parse(contract.finishedAt) || now;
  const hasLimit = !!limited, hit = !!limited?.hit;
  const steps = useMemo(() => (hasLimit ? slowSteps(contract.calls, { now: clock, hitLimit: hit }) : []), [contract.calls, clock, hasLimit, hit]);
  const marks = useMemo(() => marksOf(steps), [steps]);
  const [focusCall, setFocusCall] = useState(null);
  // A coverage run (lib/coverage-run.js): its header says 停在这里 (everything that passed is kept), 接着做 says which round it continues, and 自动补到完整 can be flipped while it runs.
  const run = contract.detail?.run || null, toggle = autoToggle(task);
  const started = contract.startedAt ? formatDateTime(contract.startedAt, 'stamp') : '';
  const act = (action) => core.act('job.control', { jobId: contract.jobId, action });
  // 为没覆盖的部分补题 acts on the draft a run wrote, not on the run: so a finished run, an archived record too, offers it for as long as the draft is there.
  const draft = contract.kind === 'generation' && contract.detail.draftId ? (data?.drafts || []).find((item) => item.id === contract.detail.draftId) || null : null;
  const covered = useCoverage(draft ? { draftId: draft.id } : null, { version: `${data?.revision}:${draft?.draftVersion ?? ''}`, enabled: !live });
  // Where the draft stands (lib/shortfall.js): the same facts and words as the home row, which the strip under the header and the buttons of a refused run read.
  // Only the run that wrote the draft's marker says where the draft stands: an older record of the same draft (a refused run that was continued since) keeps its own numbers and no actions.
  const marker = draft?.editorial?.coverageRun, current = !marker?.jobId || marker.jobId === contract.jobId || marker.jobId === task.id || live;
  // A record that was continued keeps its own numbers and says no more about the draft: the task that continued it does.
  const continued = !!contract.continuedBy, shortfall = draft && current && !continued ? draftShortfall(draft, { view: covered.view, jobs: data?.jobs || [] }) : null;
  // A record that cannot be continued itself (an archived one, an older one that never knew) still points at a draft that owes questions: 接着做 is the draft's, and says so.
  const draftContinue = !live && !actions.retry && shortfall?.action === 'continue' && shortfall.continueKind === 'count' ? draft : null;
  // A conversion that failed for a reason only its installation can fix (Marker 2.x without Docker, a missing program): 前往设置 first; 接着做 stays, second, for after the fix.
  const fix = !live && !archived && fixOf(task) === 'settings' && settingsEntry?.openSettings ? (contract.detail?.converter === 'marker' ? 'settings-marker' : 'settings-mineru') : null;
  // A one-click install that stopped (paused, failed or interrupted) goes on where it stopped: 继续安装 is its one action here, in the folder it used (in place of the crimson 删除: 知道了 still archives it).
  const install = contract.detail?.install || null, resume = install && !live && !archived ? installResume(task) : null;
  const canModelSettings = shortfall?.action === 'model-settings' && !live && Boolean(settingsEntry?.openModelSettings);
  const overflowModelSettings = canModelSettings && Boolean(fix || resume);
  const visibleModelSettings = canModelSettings && !overflowModelSettings;
  const overflowFullscreen = !live && !archived && !full && [fix, actions.retry || draftContinue, visibleModelSettings, result, material, resume].filter(Boolean).length >= 3;
  const canDelete = (!live && !archived && !contract.detail.today && day) || (!live && !day && !resume);
  const overflowItems = [
    overflowFullscreen && { id: 'fullscreen', label: ui('全屏'), run: onFull },
    overflowModelSettings && { id: 'model-settings', label: actionLabel('model-settings'), attrs: { 'data-shortfall-act': 'model-settings' }, run: settingsEntry.openModelSettings },
    canDelete && { id: 'delete', label: day ? ui('删除这一天') : ui('删除任务记录'), hint: day ? ui('只保留最近 14 天') : undefined, danger: true, attrs: { 'data-task-delete': '' }, run: () => (day ? removeDay() : onDelete([key])) },
  ].filter(Boolean);
  return (
    <section className="tc-detail" data-tour="tasks-detail" data-surface="dense" aria-label={ui('任务详情')} data-task-id={contract.jobId} data-status={contract.status} data-archived={archived ? 'true' : undefined}>
      <header className="tc-bar tc-head">
        <div className="tc-head__title">
          <h2>{summary.title}</h2>
          <span className="tc-head__sub">{joinMeta([summary.kindLabel, started && uiFormat('{0} 开始', [started])])}</span>
        </div>
        <div className="tc-head__actions">
          {!overflowFullscreen && <Button size="sm" variant="quiet" className="tc-head__full" aria-pressed={full} onClick={onFull}>{full ? ui('退出全屏') : ui('全屏')}</Button>}
          <ParallelBadge task={task} />
          <ParallelButton task={task} />
          {actions.pause && <Button size="sm" aria-pressed="false" lock={core.busy} onClick={() => act('pause')}>{ui('暂停')}</Button>}
          {actions.resume && <Button size="sm" aria-pressed="true" lock={core.busy} onClick={() => act('resume')}>{ui('继续')}</Button>}
          {fix && <Button size="sm" variant="primary" iconEnd="arrow-right" data-fix="settings" onClick={() => settingsEntry.openSettings(fix)}>{ui('前往设置')}</Button>}
          {actions.retry && <Button size="sm" variant={shortfall?.action === 'model-settings' || fix ? undefined : 'primary'} lock={core.busy} title={run ? uiFormat('继续第 {0} 轮：已通过的题都保留，这一轮从头重做', [run.round]) : shortfall?.continueKind === 'count' ? ui('已出的题都保留，只补还差的题，设置不变') : retryTitle(task)} onClick={() => act('retry')}>{ui('接着做')}</Button>}
          {draftContinue && <Tooltip content={ui('已出的题都保留，只补还差的题，设置不变')} layer placement="bottom-end">
            <Button size="sm" variant="primary" lock={core.busy} data-draft-continue
              onClick={() => core.act('generate', continueArgs(draftContinue), (started) => core.notify?.(continueNotice(draftContinue, started)))}>{ui('接着做')}</Button>
          </Tooltip>}
          {toggle && live && <Checkbox className="tc-head__auto" label={autoLabel()} checked={toggle.value} disabled={core.busy} data-run-auto
            onChange={(value) => core.act('job.control', { jobId: contract.jobId, action: 'set', patch: { autoComplete: value } })} />}
          {result && <Button size="sm" iconEnd="arrow-right" onClick={result.run}>{result.label}</Button>}
          {material && <Button size="sm" iconEnd="arrow-right" data-task-material aria-label={uiFormat('打开「{0}」', [material.title])} onClick={material.run}>{ui('打开资料')}</Button>}
          {visibleModelSettings && <Button size="sm" variant="primary" iconEnd="arrow-right" data-shortfall-act="model-settings" onClick={settingsEntry.openModelSettings}>{actionLabel('model-settings')}</Button>}
          {draft && !live && !continued && <CoverageTopUpPopover draft={draft} view={covered.view} jobs={data?.jobs || []} modelReady={modelReadiness(data || {}).ready}
            onTopUp={(target, sectionIds) => core.act('generate', topUpArgs(target, sectionIds), (job) => core.notify?.(topUpNotice(target, job)))} />}
          {actions.cancel && <Button size="sm" variant="danger" lock={core.busy} title={run ? ui('已通过的题都保留') : undefined} onClick={() => act('cancel')}>{run ? ui('停在这里') : ui('停止')}</Button>}
          {archived && <Button size="sm" lock={core.busy} onClick={unarchive}>{ui('取消归档')}</Button>}
          {!live && !archived && !contract.detail.today && !day && <Tooltip content={ui('放进「已归档」，不会删除任何东西；之后可以取消归档或删除。')} layer placement="bottom-end">
            <Button size="sm" variant="quiet" lock={core.busy} onClick={archive}>{ui('归档')}</Button>
          </Tooltip>}
          {resume && <Button size="sm" variant="primary" data-install-resume lock={core.busy} onClick={() => core.act(resume.action, resume.args, () => core.notify?.(ui('已开始安装：进度在这里和「任务」里。')))}>{ui('继续安装')}</Button>}
          {/* Low-frequency actions overflow and 删除 sit behind the ⋯ menu (ui/tasks/TaskMore.jsx): not beside the primary action. A past day of 为你定制 is a record its own file ages out (fourteen days): the item says it deletes the day (知道了 archives everywhere else). */}
          {overflowItems.length === 1 && canDelete
            ? <TaskMore day={day} onDelete={() => (day ? removeDay() : onDelete([key]))} />
            : overflowItems.length > 0 && <Menu className="tc-head__more" label={ui('更多操作')} items={overflowItems} data-tour="tasks-more" data-task-more />}
        </div>
      </header>
      <Metrics job={task} summary={summary} now={now} />
      <TaskUsage contract={contract} timing={jobTiming?.(contract.calls)} />
      <QueueNote task={task} />
      <RunLine task={task} shortfall={shortfall} coverage={shortfall && covered.view?.status === 'ok' ? covered.view.coverage : null} now={now} onOpenSource={learn?.openSourceAt} onOpenSettings={settingsEntry?.openSettings} />
      <TimeLimit task={task} now={now} steps={steps} onPick={(id) => setFocusCall({ id, at: Date.now() })} />
      {(() => {
        const visionNotice = visionBannerCopy(contract.detail?.vision);
        return visionNotice ? <Banner tone="warning" role="status" data-task-vision>{visionNotice}</Banner> : null;
      })()}
      {/* Why it failed stays in sight: the rest of its story is behind 运行记录 (#1691). */}
      {summary.state === 'fail' && summary.line && <p className="tc-result" data-state="fail" role="note">{summary.line}</p>}
      {archived ? <ArchivedNote task={task} /> : continued ? <ContinuedNote contract={contract} /> : <ControlRow job={task} />}
      {usage && <p className="tc-usage" aria-label={ui('用量')}>{usage}</p>}
      <TaskBody task={task} archived={archived} marks={marks} focusCall={focusCall} />
    </section>
  );
}

export default function TaskConsole({ data, openers, initialFilter = 'all', jobTiming: suppliedJobTiming }) {
  const [loadedJobTiming, setJobTiming] = useState(null);
  useEffect(() => {
    if (suppliedJobTiming) return;
    let mounted = true;
    // The speed figures are optional. Keep task controls usable while their chunk loads or if it fails.
    loadJobTiming().then(jobTiming => {
      if (mounted) setJobTiming(() => jobTiming);
    }).catch(() => {});
    return () => { mounted = false; };
  }, [suppliedJobTiming]);
  const jobTiming = suppliedJobTiming ?? loadedJobTiming;
  useInjectCss(denseCss, 'study-dense-surface');
  useInjectCss(css, 'study-task-console');
  const { lib, core } = useApp();
  const quick = useQuickActions();
  const focus = lib.taskFocus;
  // A task that is being archived is already out of the list (it is listed under 已归档 at once; the host's snapshot confirms it a moment later). A task being deleted
  // (删除, with its 撤销 time: ui/undoable.js) is out of both lists at once.
  const undoable = useUndoable();
  const tasks = useMemo(() => tasksOf(data).filter((task) => !task.leaving && !undoable.hidden(taskId(task))), [data, undoable, undoable.version()]); // eslint-disable-line react-hooks/exhaustive-deps
  const archived = useMemo(() => archivedTasksOf(data).filter((task) => !undoable.hidden(taskId(task))), [data, undoable, undoable.version()]); // eslint-disable-line react-hooks/exhaustive-deps
  const [filter, setFilter] = useState(initialFilter), [current, setCurrent] = useState(null), seen = useRef(null), listRef = useRef(null);
  const [selection, setSelection] = useState(() => new Set()), [working, setWorking] = useState(false);
  // The filter strip scrolls sideways on a narrow panel: the side with more filters beyond it fades (ui/components/scroll-fade.css, #747).
  const [scopeStrip, scopeEdges, measureScope] = useScrollEdges();
  // 全屏 folds the list away so the detail has the whole width; it is remembered for this viewer (and never needed for anything to work).
  const [full, setFull] = useState(() => readJSON('study-task-console-full', false) === true);
  const toggleFull = useCallback(() => setFull((value) => { writeJSON('study-task-console-full', !value); return !value; }), []);
  const shown = useMemo(() => (filter === 'archived' ? archived : filterTasks(tasks, filter)), [tasks, archived, filter]);
  const picked = pickTask({ tasks: shown, focus, current, focusSeen: seen.current });
  // A deep link is followed once; after that the learner's own selection stands.
  useEffect(() => {
    const live = focus && focus.nonce !== seen.current && tasks.find((task) => taskId(task) === focus.jobId || task.id === focus.jobId);
    const kept = focus && focus.nonce !== seen.current && !live && archived.find((task) => taskId(task) === focus.jobId || task.id === focus.jobId);
    const target = live || kept;
    if (target) {
      seen.current = focus.nonce;
      setFilter(live ? 'all' : 'archived');
      setCurrent(taskId(target));
    }
  }, [focus, tasks, archived]);
  // What is selected is only ever what the list in front of the learner shows: another filter or a refresh drops the rest.
  useEffect(() => { setSelection((before) => reconcileSelection(before, shown)); }, [shown]);
  const pick = useCallback((id) => setCurrent(id), []);
  const check = useCallback((id) => setSelection((before) => toggleSelection(before, id)), []);
  const task = shown.find((item) => taskId(item) === picked) || null;
  const filters = taskFilters(tasks, archived);
  const summary = selectionSummary(shown, selection);
  const everything = useMemo(() => new Map([...tasks, ...archived].map((item) => [taskId(item), item])), [tasks, archived]);
  const report = (action, result) => {
    if (result.ok === false) { core.setError?.(result.message || ui('这次没有成功，也没有拿到具体原因。可以再试一次。')); return false; }
    core.notify?.(batchMessage(action, result));
    Promise.resolve(core.refresh?.()).catch(() => {});
    return true;
  };
  const run = async (action) => {
    const ids = [...selection];
    setWorking(true);
    try { if (report(action, await batchRun(action, ids, { quick, core }))) setSelection(new Set()); } finally { setWorking(false); }
  };
  // 删除 (a task record is not a source or a question): the records leave the list at once and the notice offers 撤销 for a few seconds; the host deletes them
  // when that time is over (job.delete has no way back). The notice keeps what the old dialog said: which records lose their working files (and cannot be
  // continued), and that sources, drafts and decks stay. A task that is running is never deleted: it stays, and the notice says how many were skipped; one the
  // host skipped because it started meanwhile comes back with its own line.
  const askDelete = (ids) => {
    const running = ids.filter((id) => { const item = everything.get(id); return item && isRunningTask(item); });
    const gone = ids.filter((id) => !running.includes(id));
    setSelection((before) => new Set([...before].filter((id) => !ids.includes(id))));
    if (!gone.length) { core.notify?.(uiFormat('跳过 {0} 个进行中的任务', [running.length])); return; }
    // The words follow what job.delete really removes (ui/tasks/delete-notice.js): working files only for audio and a live PDF conversion; a question run's draft stays.
    const message = deleteNoticeText(gone.map((id) => everything.get(id)).filter(Boolean), running.length);
    undoable.commitLater({ keys: gone, message, focus: rowOf(gone[0]),
      commit: async () => {
        const result = await batchRun('delete', gone, { quick, core });
        if (result.ok === false) return result;
        Promise.resolve(core.refresh?.()).catch(() => {});
        return { ok: true, kept: result.skippedIds || [] };
      },
      kept: (count) => uiFormat('{0} 个任务正在运行，没有删除', [count]),
      failed: (reason) => uiFormat('没能删除，已放回原处：{0}', [reason]) });
  };
  // Esc ends the selection while the focus is in the list (a box, a row, the bar) or nowhere. It listens on the window, before the tooltip of the box (open while it has the focus) takes the
  // key at the document: one press ends the selection and closes the tooltip, instead of the first press only closing the tooltip. An open dialog has the focus, so its Esc is its own.
  const selecting = selection.size > 0;
  useEffect(() => {
    if (!selecting) return undefined;
    const end = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const at = event.target;
      if (at === document.body || at === document.documentElement || listRef.current?.contains(at)) setSelection(new Set());
    };
    window.addEventListener('keydown', end, true);
    return () => window.removeEventListener('keydown', end, true);
  }, [selecting]);
  const none = tasks.length === 0 && archived.length === 0;
  const empty = !none && shown.length === 0 ? EMPTY_FILTER[filter]?.() || EMPTY_FILTER.all() : null;
  // The filters filter the list: with the list folded away (全屏) they would only switch the detail out of sight, so they fold with it. An empty filter has no detail (and so
  // no 退出全屏): there they stay, the one way out. They sit on the title's line (the header's action slot, under it when narrow), so the header takes as little of the
  // height the detail's panels need as a page title can.
  const filterBar = none || (full && !empty) ? null : (
    <div className="tc-scope-wrap sh-fade-x sh-fade-x--pad" ref={scopeStrip} data-fade-start={scopeEdges.start || undefined} data-fade-end={scopeEdges.end || undefined} onScroll={measureScope}>
      <SegmentedControl className="tc-scope" size="sm" label={ui('筛选')} value={filter} onChange={setFilter}
        options={filters.map((item) => ({ value: item.id, label: `${ui(FILTER_LABEL[item.id])} ${item.count}` }))} />
    </div>
  );
  return (
    <div className="tc" data-usage-area="tasks" data-full={full ? 'true' : 'false'} data-empty={none ? 'all' : empty ? 'filter' : undefined}>
      <PageHeader className="tc-header" data-tour="tasks-head" title={ui('任务')} description={ui('出题、转写、转换这些后台工作的进度和记录。')} actions={filterBar} />
      {none
        ? <EmptyState className="tc-none" icon="nav-tasks" title={ui('还没有任务')}
          description={ui('开始出题、导入录音或转换 PDF 后，任务会出现在这里：可以看进度、调整或停止，结束后留下记录。')} />
        : empty
          ? <div className="tc-main tc-main--empty"><EmptyState size="sm" className="tc-none" title={empty.title} description={empty.description} /></div>
          : <div className="tc-main">
            <section className="tc-list" aria-label={ui('任务列表')} data-selectable={summary.selectable > 0 ? 'true' : 'false'} ref={listRef}>
              <SelectBar filter={filter} summary={summary} busy={working || core.busy} onToggleAll={() => setSelection((before) => toggleAll(shown, before))}
                onArchive={() => run('archive')} onUnarchive={() => run('unarchive')} onDelete={() => askDelete([...selection])} onClear={() => setSelection(new Set())} />
              <div className="tc-scroll">
                {shown.map((item) => <TaskItem key={taskId(item)} task={item} summary={taskSummary(item)} picked={taskId(item) === picked} checked={selection.has(taskId(item))} onPick={pick} onCheck={check} />)}
              </div>
            </section>
            {task && <Detail key={taskId(task)} task={task} data={data} openers={openers} full={full} onFull={toggleFull} onDelete={askDelete} undoable={undoable} jobTiming={jobTiming} />}
          </div>}
    </div>
  );
}
