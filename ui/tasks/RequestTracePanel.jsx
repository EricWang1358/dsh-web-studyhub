import React, { useEffect, useRef, useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, ErrorState, InlineMessage, LoadingState } from '../components/index.js';
import { useApp } from '../app/app-context.js';
import { useInjectCss } from '../shared.js';
import { joinMeta } from '../format.js';
import { formatExactTokens, totalTokens } from '../../lib/contracts/job-contract.js';
import { compactCacheSummary } from '../token-usage.js';
import { friendlyErrorMessage, useLiveEffect } from '../use-async.js';
import { copyTextToClipboard } from '../clipboard.js';
import traceCss from './request-trace.css';

function wrapperNote(wrapperBoundary) {
  if (wrapperBoundary?.mode === 'subagent') {
    return ui('子代理模式：StudyHub 将经过阶段前缀排序的 system 与 prompt 合并发给独立子代理；宿主外层工具与会话协议不在插件内存轨迹内。');
  }
  return ui('直连模型调用：StudyHub 直接发送本条经过阶段前缀排序的 system 与 prompt；宿主底层传输头不在插件内存轨迹内。');
}

export default function RequestTracePanel({ jobId, selectedCallId = null, callCount = 0, archived = false }) {
  useInjectCss(traceCss, 'study-request-trace');
  const { core } = useApp();
  const [state, setState] = useState({ jobId, phase: 'loading', trace: null, error: '' });
  const [pickedId, setPickedId] = useState(selectedCallId);
  const [revealedByCall, setRevealedByCall] = useState({});
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyAction, setBusyAction] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const sessionRef = useRef({ mounted: true, jobId, token: 0 });
  const prevJobRef = useRef({ jobId, archived });
  const busyRef = useRef(null);
  const pendingRevokesRef = useRef(new Map());

  const isActiveSession = (targetJobId, token) => (
    sessionRef.current.mounted
    && sessionRef.current.jobId === targetJobId
    && sessionRef.current.token === token
  );

  useEffect(() => {
    const session = sessionRef.current;
    const pendingRevokes = pendingRevokesRef.current;
    session.mounted = true;
    return () => {
      session.mounted = false;
      session.token += 1;
      busyRef.current = null;
      for (const [url, timer] of pendingRevokes.entries()) {
        clearTimeout(timer);
        URL.revokeObjectURL?.(url);
      }
      pendingRevokes.clear();
    };
  }, []);

  useEffect(() => {
    if (prevJobRef.current.jobId === jobId && prevJobRef.current.archived === archived) return;
    prevJobRef.current = { jobId, archived };
    sessionRef.current.jobId = jobId;
    sessionRef.current.token += 1;
    busyRef.current = null;
    setRevealedByCall({});
    setNotice('');
    setActionError('');
    setBusyAction(null);
    setPickedId(selectedCallId);
  }, [jobId, archived, selectedCallId]);

  useEffect(() => {
    if (selectedCallId) setPickedId(selectedCallId);
  }, [selectedCallId]);

  useLiveEffect((isLive) => {
    if (archived || !jobId) return;
    setState((prev) => (prev.jobId === jobId && prev.trace ? prev : { jobId, phase: 'loading', trace: null, error: '' }));
    Promise.resolve().then(() => core.call('job.trace', { jobId, revealSolutions: false })).then(
      (reply) => {
        if (isLive()) setState({ jobId, phase: 'ready', trace: reply, error: '' });
      },
      (error) => {
        if (isLive()) setState({ jobId, phase: 'error', trace: null, error: friendlyErrorMessage(error) });
      },
    );
  }, [core, jobId, callCount, archived, retryCount]);

  if (archived) {
    return (
      <div className="tc-trace" data-request-trace>
        <p className="tc-empty">{ui('已归档的任务不再保留实际请求轨迹。')}</p>
      </div>
    );
  }

  const activeState = state.jobId === jobId ? state : { jobId, phase: 'loading', trace: null, error: '' };

  if (activeState.phase === 'loading') {
    return (
      <div className="tc-trace" data-request-trace>
        <LoadingState className="tc-empty" label={ui('正在读取实际请求轨迹…')} />
      </div>
    );
  }

  if (activeState.phase === 'error') {
    return (
      <div className="tc-trace" data-request-trace>
        <div className="tc-empty">
          <ErrorState error={activeState.error} onRetry={() => setRetryCount((n) => n + 1)} />
        </div>
      </div>
    );
  }

  const calls = activeState.trace?.calls || [];
  const activeId = calls.some((c) => c.callId === pickedId) ? pickedId : calls[0]?.callId || null;
  const baseEntry = calls.find((c) => c.callId === activeId) || null;
  const revealedEntry = activeId ? revealedByCall[activeId] : null;
  const entry = revealedEntry || baseEntry;

  const runAction = async (actionName, task) => {
    if (busyRef.current) return undefined;
    const activeJobId = jobId;
    const token = sessionRef.current.token;
    busyRef.current = actionName;
    setBusyAction(actionName);
    setActionError('');
    setNotice('');
    try {
      return await task(activeJobId, token);
    } catch (error) {
      if (isActiveSession(activeJobId, token)) {
        setNotice('');
        setActionError(friendlyErrorMessage(error));
      }
      return undefined;
    } finally {
      if (isActiveSession(activeJobId, token) && busyRef.current === actionName) {
        busyRef.current = null;
        setBusyAction(null);
      }
    }
  };

  const revealCall = async (activeJobId, token, callId, action = 'reveal') => {
    const res = await core.call('job.trace', { jobId: activeJobId, callId, revealSolutions: true, action });
    if (!isActiveSession(activeJobId, token)) return null;
    const full = (res?.calls || []).find((c) => c.callId === callId) || null;
    if (full) setRevealedByCall((prev) => ({ ...prev, [callId]: full }));
    if (res?.exposureReceipt) {
      setNotice(ui('已记录解法暴露：本批关联题目后续作答不再计入「未见独立通过」。'));
      core.refresh?.();
    }
    return full;
  };

  const handleReveal = (callId, action = 'reveal') => runAction('reveal', (activeJobId, token) => (
    revealCall(activeJobId, token, callId, action)
  ));

  const handleCopy = () => runAction('copy', async (activeJobId, token) => {
    if (!entry) return;
    let current = entry;
    if (entry.containsSolution && entry.redacted) {
      current = await revealCall(activeJobId, token, entry.callId, 'copy');
      if (!isActiveSession(activeJobId, token)) return;
    }
    if (!current || current.redacted || !current.retained) return;
    const text = `[SYSTEM]\n${current.system || ''}\n\n[PROMPT]\n${current.prompt || ''}`;
    const copied = await copyTextToClipboard(text);
    if (!isActiveSession(activeJobId, token)) return;
    if (copied) {
      setNotice(ui('已复制当前阶段的实际请求文本。'));
    } else {
      setActionError(ui('浏览器未允许剪贴板写入，请在下方直接选中文本复制。'));
    }
  });

  const handleExport = (includeSolutions) => runAction(includeSolutions ? 'export-full' : 'export-safe', async (activeJobId, token) => {
    const exported = await core.call('job.trace.export', { jobId: activeJobId, includeSolutions });
    if (!isActiveSession(activeJobId, token)) return;
    if (exported?.exposureReceipt) core.refresh?.();
    if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof document !== 'undefined') {
      const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = `studyhub-trace-${activeJobId}${includeSolutions ? '-full' : '-redacted'}.json`;
        if (typeof link?.click === 'function') link.click();
      } finally {
        const pendingRevokes = pendingRevokesRef.current;
        const timer = setTimeout(() => {
          pendingRevokes.delete(url);
          URL.revokeObjectURL?.(url);
        }, 1000);
        timer?.unref?.();
        pendingRevokes.set(url, timer);
      }
    }
    setNotice(exported?.exposureReceipt
      ? ui('已导出完整轨迹并记录解法暴露。')
      : ui('已导出脱敏请求轨迹（未暴露答案蓝图）。'));
  });

  const handleDelete = () => runAction('delete', async (activeJobId, token) => {
    await core.call('job.trace.delete', { jobId: activeJobId });
    if (!isActiveSession(activeJobId, token)) return;
    setRevealedByCall({});
    const refreshed = await core.call('job.trace', { jobId: activeJobId, revealSolutions: false });
    if (!isActiveSession(activeJobId, token)) return;
    setState({ jobId: activeJobId, phase: 'ready', trace: refreshed, error: '' });
    setNotice(ui('已清理内存中的请求全文（已产生的解法暴露记录保留不变）。'));
  });

  const isBusy = Boolean(busyAction);

  return (
    <div className="tc-trace" data-request-trace>
      <div className="tc-trace__bar">
        <span>{joinMeta([
          activeState.trace?.requirementsVersion ? uiFormat('规格 {0}', [activeState.trace.requirementsVersion]) : '',
          ui('仅保留在当前进程内存，可随时清理'),
        ])}</span>
        <div className="tc-trace__actions">
          <Button variant="link" size="sm" data-export-trace-safe disabled={isBusy} busy={busyAction === 'export-safe'} onClick={() => handleExport(false)}>{ui('导出脱敏 JSON')}</Button>
          <Button variant="link" size="sm" data-export-trace-full disabled={isBusy} busy={busyAction === 'export-full'} onClick={() => handleExport(true)}>{ui('导出完整 JSON（记录暴露）')}</Button>
          <Button variant="link" size="sm" data-delete-trace disabled={isBusy} busy={busyAction === 'delete'} onClick={handleDelete}>{ui('清理请求轨迹')}</Button>
        </div>
      </div>

      {actionError && <InlineMessage tone="error" className="tc-trace__message" data-trace-error>{actionError}</InlineMessage>}
      {notice && <InlineMessage tone="info" className="tc-trace__message" data-trace-notice>{notice}</InlineMessage>}

      {!calls.length ? (
        <p className="tc-empty">
          {activeState.trace?.unavailableReason === 'deleted-by-user'
            ? ui('该任务的实际请求文本已手动清理。')
            : ui('这里没有请求记录。任务可能还没调用模型，较早的记录也可能已过期。')}
        </p>
      ) : (
        <>
          <div className="tc-trace__calls" role="group" aria-label={ui('模型调用步骤')}>
            {calls.map((c, idx) => (
              <Button
                key={c.callId}
                variant="secondary"
                size="sm"
                className="tc-trace__call"
                data-trace-call={c.callId}
                aria-pressed={c.callId === activeId}
                onClick={() => setPickedId(c.callId)}
              >
                {`${idx + 1}. ${c.stage || c.purpose || c.callId}${c.cacheHitPercent != null ? ` · ${uiFormat('缓存 {0}%', [c.cacheHitPercent])}` : ''}${c.containsSolution ? ` · ${ui('含解法')}` : ''}`}
              </Button>
            ))}
          </div>

          {entry && (
            <div className="tc-scroll">
              <p className="tc-trace__meta">
                {joinMeta([
                  entry.model ? uiFormat('模型 {0}', [entry.model]) : '',
                  entry.tokenUsage ? uiFormat('用量 {0} tok', [formatExactTokens(totalTokens(entry.tokenUsage))]) : '',
                  compactCacheSummary(entry.tokenUsage),
                  wrapperNote(entry.wrapperBoundary),
                  entry.reordered ? ui('已按证据前缀重排（缓存友好）') : '',
                  entry.truncated ? ui('超长请求已头尾截断保留') : '',
                  entry.supplementaryNotes?.length ? uiFormat('附带运行中补充要求 {0} 条', [entry.supplementaryNotes.length]) : '',
                ])}
              </p>

              {!entry.retained ? (
                <p className="tc-empty">
                  {entry.unavailableReason === 'deleted-by-user'
                    ? ui('该步骤的实际请求文本已手动清理（已产生的解法暴露记录仍保留）。')
                    : ui('该步骤未保留在当前进程内存中（无法恢复历史原文）。')}
                </p>
              ) : entry.redacted ? (
                <div className="tc-trace__guard" data-solution-guard>
                  <strong>{ui('已默认折叠含答案蓝图 / 选项真值 / 评分要点的阶段请求')}</strong>
                  <p className="generate-note">
                    {ui('展开、复制或导出此阶段内容后，StudyHub 会记录一次不可撤销的解法暴露，本批关联题目后续作答将标为辅助/暴露，不再计入「未见独立通过」。')}
                  </p>
                  <div>
                    <Button variant="secondary" size="sm" data-reveal-solution-trace disabled={isBusy} busy={busyAction === 'reveal'} onClick={() => handleReveal(entry.callId, 'reveal')}>
                      {ui('我已知晓，记录暴露并展开全文')}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="tc-trace__block">
                    <div className="tc-trace__bar">
                      <span className="tc-trace__label">{uiFormat('System 指令（{0} 字符）', [entry.systemChars || 0])}</span>
                      <Button variant="link" size="sm" data-copy-trace disabled={isBusy} busy={busyAction === 'copy'} onClick={handleCopy}>{ui('复制当前请求')}</Button>
                    </div>
                    <pre className="tc-trace__code" data-trace-system>{entry.system}</pre>
                  </div>
                  <div className="tc-trace__block">
                    <p className="tc-trace__label">{uiFormat('Prompt 正文（{0} 字符）', [entry.promptChars || 0])}</p>
                    <pre className="tc-trace__code" data-trace-prompt>{entry.prompt}</pre>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
