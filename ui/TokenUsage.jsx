import React, { useEffect, useId, useRef, useState } from 'react';
import { ui, uiFormat } from './i18n.js';
import { useInjectCss } from './shared.js';
import { useStudy } from './study-context.jsx';
import { hasChatHost } from './host-copy.js';
import { Button, Dialog, IconButton, LoadingState, Panel, ProgressBar, SegmentedControl } from './components/index.js';
import css from './token-usage.css';
import { totalTokens } from '../lib/token-usage.js';
import { useLiveEffect } from './use-async.js';
import { formatDuration } from './format.js';
import { copyTextToClipboard } from './clipboard.js';
import {
  USAGE_FEATURE_ORDER, callsText, estimateRows, estimateSummary, estimateText, expectedText, featureLabel, joinRows, methodNote, noteText,
  rangeTok, stageLabel, totalEstimateSummary, totalUsageText, usageNotes, usageRows, usageText, usedCallsText,
} from './token-usage.js';

/* Token usage the way DSH's session panel shows it (WP27): one layout for a job,
   an estimate and the stats. The plain-text line behind the copy button reads the
   same rows. Counts only: what a token costs is the provider's price list. */

/** Copy `text`; the label says what happened. A browser that refuses leaves the rows selectable. */
function CopyButton({ text, label }) {
  const [state, setState] = useState('idle');
  const timer = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; clearTimeout(timer.current); };
  }, []);
  async function copy() {
    const ok = await copyTextToClipboard(text);
    if (!live.current) return;
    setState(ok ? 'done' : 'failed');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (live.current) setState('idle'); }, 2200);
  }
  return <Button variant="quiet" size="sm" className="token-usage__copy" onClick={copy} aria-live="polite" title={label || ui('复制这些数字')}>
    {state === 'done' ? ui('已复制') : state === 'failed' ? ui('没能复制，请手动选中文字') : ui('复制')}
  </Button>;
}

/**
 * The rows of one usage (exact counts) or one estimate (ranges), in DSH's order and wording.
 * `inline` sets the rows side by side; `copy` is the copy button (on by default).
 */
export function TokenUsage({ usage, estimate, inline = false, copy = true, totalOnly = false, className = '' }) {
  useInjectCss(css, 'study-token-usage');
  if (!usage && !estimate) return null;
  if (totalOnly) {
    const totalLine = estimate ? totalEstimateSummary(estimate) : totalUsageText(usage);
    return <p className={['token-usage token-usage--total', className].filter(Boolean).join(' ')} data-token-usage>{totalLine}</p>;
  }
  const rows = estimate ? estimateRows(estimate) : usageRows(usage);
  const line = estimate ? estimateText(estimate) : usageText(usage);
  return <div className={['token-usage', inline ? 'token-usage--inline' : '', className].filter(Boolean).join(' ')} data-token-usage>
    <dl className="token-usage__rows">
      {rows.map((row) => <div key={row.id} className={`token-usage__row token-usage__row--${row.id}`}>
        <dt>{row.label}</dt><dd>{row.value}</dd>
      </div>)}
    </dl>
    {(copy || usage?.calls > 0) && <div className="token-usage__foot">
      {usage?.calls > 0 && <small className="token-usage__calls">{usedCallsText(usage.calls)}</small>}
      {copy && <CopyButton text={line} />}
    </div>}
  </div>;
}

/* ---------- before a run ---------- */

/* The widest line an estimate usually is: the loading line lays this out invisibly, so it takes the lines the ready one will take. A question estimate says
   「（含思考）」 (lib/token-estimate.js withThinking), so the ghost does too. */
const GHOST_ESTIMATE = { totalTokens: { low: 88800, high: 99900 }, calls: { low: 88, high: 99 }, notes: ['thinking-default'] };
/** The summary drawn as its parts (「预计 … tok」 and its 「（含思考）」, 「4–11 次模型调用」): a narrow line breaks between them, never inside one (「次模型 / 调用」);
 *  a line of one line's room (`pieces`) leaves the last ones out whole, each with the 「·」 before it, so the line it shows never ends in one. */
function summaryParts(text, pieces = false) {
  const note = ui('（含思考）'), said = note.trim(), lead = note.slice(0, note.length - note.trimStart().length);
  return text.split(' · ').map((part, at) => {
    const mark = pieces && at ? '· ' : '';
    return <React.Fragment key={at}>{at ? (pieces ? ' ' : ' · ') : ''}{part.endsWith(note) && part.length > note.length
      ? <><span className="token-estimate__part">{mark}{part.slice(0, -note.length)}</span>{lead}<span className="token-estimate__part">{said}</span></>
      : <span className="token-estimate__part">{mark}{part}</span>}</React.Fragment>;
  });
}

/**
 * The estimate line above a submit button: "预计 58.3K–96.1K tok · 8–10 次模型调用", with an ⓘ button that opens the
 * stages, the same rows as ranges and what the estimate cannot know. `state`: { status, estimate }. Loading and ready draw the same box
 * (a hidden copy of the line holds the room), so nothing moves when the answer arrives; `align="end"` right-aligns it in an action column.
 * A selection over the limit says so in plain sight, not only in the panel. `tight` keeps the info button at the end of a long line instead of under it. `lead` is what goes before the figures (the 覆盖强度 line: 「标准：约 343 道题，覆盖 81/81 个部分，分 12 轮，」).
 * `method`: how the figures were made, the panel's last line (default: DSH's fixed estimate; a scale measured from a sample run says so instead).
 * `summary(estimate)` supplies the visible figures. `warn={false}` leaves the over-limit warning to the caller.
 * `detailsInDialog` opens a sheet for a sticky bar so the stage breakdown does not expand inside the bar.
 * `pieces`: the line is one line's room and clips (创建题组's bar): a piece that does not fit goes to the hidden next line whole, so the
 * line is as tall while estimating (its ghost) as with the answer, whatever the width, and an answer that lands moves nothing under it (round 7).
 */
export function TokenEstimateView({ state = { status: 'idle' }, defaultOpen = false, align = 'start', lead = '', tight = false, method = null, totalOnly = false, summary = null, warn = true, pieces = false, detailsInDialog = false }) {
  useInjectCss(css, 'study-token-usage');
  const canChat = hasChatHost(useStudy().host);
  const [open, setOpen] = useState(defaultOpen);
  const panel = useId();
  const estimate = state.status === 'ready' ? state.estimate : null;
  const notes = (estimate?.notes || []).filter((code) => code !== 'over-limit').map((code) => noteText(code, estimate)).filter(Boolean);
  const summarize = summary || (totalOnly ? totalEstimateSummary : estimateSummary);
  return <div className={`${align === 'end' ? 'token-estimate token-estimate--end' : 'token-estimate'}${tight ? ' token-estimate--tight' : ''}${pieces ? ' token-estimate--pieces' : ''}`} data-token-estimate data-status={state.status} aria-live="polite">
    {state.status === 'loading' && <p className="token-estimate__line token-estimate__line--loading">
      <span className="token-estimate__text">
        <span className="token-estimate__ghost" aria-hidden="true">{summaryParts(summarize(GHOST_ESTIMATE), pieces)}</span>
        <small className="token-estimate__quiet">{ui('正在估算…')}</small>
      </span>
      {!totalOnly && <IconButton icon="info" size="sm" className="token-estimate__info token-estimate__info--slot" label={ui('查看估算明细')} aria-hidden="true" tabIndex={-1} disabled />}
    </p>}
    {estimate && <>
      <p className="token-estimate__line">
        <span>{lead}{summaryParts(summarize(estimate), pieces)}</span>
        {!totalOnly && <IconButton icon="info" size="sm" className="token-estimate__info" aria-expanded={open} aria-controls={open ? panel : undefined}
          label={ui('查看估算明细')} aria-haspopup={detailsInDialog ? 'dialog' : undefined} onClick={() => setOpen(!open)} />}
      </p>
      {warn && estimate.blocked && <p className="token-estimate__warn" role="status">{noteText('over-limit', estimate)}</p>}
      {!totalOnly && open && (detailsInDialog
        ? <Dialog id={panel} title={ui('查看估算明细')} size="sm" onClose={() => setOpen(false)}><EstimateDetails estimate={estimate} notes={notes} method={method} canChat={canChat} /></Dialog>
        : <EstimateDetails id={panel} estimate={estimate} notes={notes} method={method} canChat={canChat} />)}
    </>}
  </div>;
}

function EstimateDetails({ id, estimate, notes, method, canChat }) {
  return <div className="token-estimate__panel" id={id}>
    <ul className="token-estimate__stages">
      {estimate.stages.map((stage) => <li key={stage.id}>
        <span>{stageLabel(stage.id, estimate.feature)} <small>{`×${stage.calls}`}</small></span>
        <small>{rangeTok({ low: stage.inputTokens.low + stage.outputTokens.low, high: stage.inputTokens.high + stage.outputTokens.high })}</small>
      </li>)}
    </ul>
    <TokenUsage estimate={estimate} />
    <ul className="token-estimate__notes">
      {notes.map((note) => <li key={note}>{note}</li>)}
      <li>{method || methodNote(canChat)}</li>
    </ul>
  </div>;
}

const ESTIMATE_IDLE = Object.freeze({ status: 'idle' }), ESTIMATE_LOADING = Object.freeze({ status: 'loading' });

/**
 * Ask `usage.estimate` for `request` once it settles. A new request keeps the last answer on screen until the next one
 * arrives; nothing to estimate (or an estimate that cannot be made) stays quiet. What it says is right from the render that
 * changes the request: 'loading' from the first paint of a request it will ask (the effect runs after that paint), 'idle' at
 * once for one it will not ask, so a caller never shows a stale 'idle' as "not coming" nor holds "正在估算…" for nothing.
 */
export function useUsageEstimate(call, request, { enabled = true, delay = 450 } = {}) {
  const key = JSON.stringify(request);
  const [state, setState] = useState(ESTIMATE_IDLE);
  const callRef = useRef(call);
  callRef.current = call;
  const asks = enabled && typeof call === 'function';
  useEffect(() => {
    if (!enabled || typeof callRef.current !== 'function') { setState(ESTIMATE_IDLE); return undefined; }
    let live = true;
    setState((current) => (current.status === 'ready' ? current : { status: 'loading', key }));
    const timer = setTimeout(() => {
      Promise.resolve().then(() => callRef.current(request.action || 'usage.estimate', request.args || request)).then(
        (estimate) => { if (live) setState(estimate?.calls?.high > 0 ? { status: 'ready', estimate, key } : { status: 'idle', key }); },
        () => { if (live) setState({ status: 'error', key }); },
      );
    }, delay);
    return () => { live = false; clearTimeout(timer); };
  }, [key, enabled, delay]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!asks) return ESTIMATE_IDLE;
  return state.key === key || state.status === 'ready' ? state : ESTIMATE_LOADING;
}

/** The estimate line, connected: `request` is what `usage.estimate` takes (with `feature`); `action` overrides the action name. */
export function TokenEstimate({ request, action, enabled = true, align, totalOnly = false, pieces = false }) {
  const { call } = useStudy();
  const state = useUsageEstimate(call, action ? { action, args: request } : request, { enabled });
  if (!enabled) return null;
  return <TokenEstimateView state={state} align={align} totalOnly={totalOnly} pieces={pieces} />;
}

/* ---------- after a run ---------- */

/** What a job used, set beside what was expected. Jobs from before usage was recorded show nothing. */
export function JobUsage({ job, totalOnly = false }) {
  useInjectCss(css, 'study-token-usage');
  if (!job?.tokenUsage && !job?.estimate) return null;
  if (totalOnly) {
    const totalLine = job.tokenUsage ? totalUsageText(job.tokenUsage) : expectedText(job.estimate);
    return <p className="job-usage job-usage--total" data-job-usage>{totalLine}</p>;
  }
  return <div className="job-usage" data-job-usage>
    {job.tokenUsage && <>
      <strong className="job-usage__title">{ui('实际用量')}</strong>
      <TokenUsage usage={job.tokenUsage} />
    </>}
    {job.estimate && <small className="job-usage__expected">{`${expectedText(job.estimate)} · ${callsText(job.estimate.calls)}`}</small>}
    {usageNotes(job).map((note) => <small key={note} className="job-usage__note">{note}</small>)}
  </div>;
}

/* ---------- the stats section ---------- */

const DAY_CHOICES = [7, 30];

/**
 * 模型用量 in 学习统计: the last 7 or 30 days by feature, each with the DSH rows, and a total. Audio transcription is
 * counted in minutes on its own page; a link points there instead of repeating it. `state`: { status, summary }.
 */
export function ModelUsageView({ state = { status: 'idle' }, days = 30, onDays, onAudio }) {
  useInjectCss(css, 'study-token-usage');
  if (state.status === 'error' || state.status === 'idle') return null;
  const summary = state.status === 'ready' ? state.summary : null;
  const features = summary ? USAGE_FEATURE_ORDER.filter((id) => summary.byFeature?.[id] && totalTokens(summary.byFeature[id]) > 0) : [];
  const biggest = Math.max(1, ...features.map((id) => totalTokens(summary.byFeature[id])));
  const lines = summary && features.length ? [...features.map((id) => `${featureLabel(id)}: ${usageText(summary.byFeature[id])}`),
    `${ui('合计')}: ${usageText(summary.total)}`].join('\n') : '';
  const toggle = <SegmentedControl size="sm" label={ui('统计范围')} value={days} onChange={(choice) => onDays?.(choice)}
    options={DAY_CHOICES.map((choice) => ({ value: choice, label: choice === 7 ? ui('近 7 天') : ui('近 30 天') }))} />;
  return <Panel className="dash-chart model-usage" data-model-usage title={ui('模型用量')}
    description={uiFormat('近 {0} 天，各功能的 token 用量', [days])} actions={toggle}>
    {state.status === 'loading' && <LoadingState label={ui('正在统计模型用量…')} />}
    {summary && !features.length && <p className="muted">{ui('还没有模型用量记录。出题、陪学或生成讲解之后，这里会显示 token 用量。')}</p>}
    {summary && features.length > 0 && <>
      <ul className="model-usage__list">
        {features.map((id) => <li key={id} className="model-usage__item">
          <div className="model-usage__name"><strong>{featureLabel(id)}</strong></div>
          <ProgressBar tone="info" className="model-usage__meter" label={featureLabel(id)} value={Math.max(2, Math.round(totalTokens(summary.byFeature[id]) / biggest * 100))} />
          <TokenUsage usage={summary.byFeature[id]} inline copy={false} />
        </li>)}
        <li className="model-usage__item model-usage__item--total">
          <div className="model-usage__name"><strong>{ui('合计')}</strong></div>
          <TokenUsage usage={summary.total} inline copy={false} />
        </li>
      </ul>
      <div className="model-usage__foot">
        <CopyButton text={lines} label={ui('复制各功能的用量')} />
      </div>
    </>}
    <p className="model-usage__audio muted">
      {ui('音频转写按分钟计，不在这里；见「音频转写」页的「用量与额度」。')}
      {onAudio && <> <Button iconEnd="arrow-right" variant="link" size="sm" onClick={onAudio}>{ui('打开音频转写')}</Button></>}
    </p>
    {instantWait(summary) && <p className="model-usage__audio muted" data-instant-wait>{instantWait(summary)}</p>}
  </Panel>;
}

/** The quiet line about quick requests (grading, follow-ups, translation) that waited for the shared quota since this start; nothing when none did (a missing block is zero). */
export function instantWait(summary) {
  const waited = summary?.instant;
  if (!(waited?.waitedMs > 0)) return '';
  return uiFormat('自本次启动以来，快速请求（批改、追问、翻译等）有 {0} 次因共享额度排队，共等待 {1}；重启后清零。', [waited.waitedCalls, formatDuration(waited.waitedMs)]);
}

/** 模型用量, connected: asks `usage.summary` for the chosen window. */
export function ModelUsage({ onAudio }) {
  const { call } = useStudy();
  const [days, setDays] = useState(30);
  const [state, setState] = useState({ status: 'loading' });
  const callRef = useRef(call);
  callRef.current = call;
  useLiveEffect((live) => {
    setState((current) => (current.status === 'ready' ? current : { status: 'loading' }));
    Promise.resolve().then(() => callRef.current('usage.summary', { days })).then(
      (summary) => { if (live()) setState({ status: 'ready', summary }); },
      () => { if (live()) setState({ status: 'error' }); },
    );
  }, [days]);
  return <ModelUsageView state={state} days={days} onDays={setDays} onAudio={onAudio} />;
}

export { joinRows };
