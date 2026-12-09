import { useCallback, useEffect, useRef, useState } from 'react';
import { ui } from '../i18n.js';
import { friendlyErrorMessage } from '../use-async.js';
import { usePolling } from '../use-polling.js';
import { isActiveJob } from '../../lib/job-status.js';
import { BOOK_AI_POLL_INTERVAL_MS, isTransientBookAiPollError, MAX_CONSECUTIVE_POLL_FAILURES } from './book-ai-poll.js';

const ACTION = 'generation.courseBook.explanation';

export default function useBookExplanation({ call, course, target, onSaved }) {
  const [state, setState] = useState(null);
  const active = useRef(null);
  const update = (request, patch) => {
    if (active.current !== request) return;
    Object.assign(request, patch);
    setState({ ...request });
  };
  const stop = useCallback(jobId => call('job.cancel', { jobId }).catch(() => {}), [call]);
  const abandon = useCallback(() => {
    const request = active.current;
    active.current = null;
    if (request?.jobId && (request.phase === 'running' || request.readFailed)) void stop(request.jobId);
  }, [stop]);
  useEffect(() => abandon, [abandon, course]);
  useEffect(() => {
    if (active.current && active.current.target !== target) {
      abandon();
      setState(null);
    }
  }, [target, abandon]);

  const start = async (forTarget, instruction = '', example = false) => {
    if (!forTarget || ['running', 'saving'].includes(active.current?.phase)) return;
    const { heading, words } = forTarget;
    const request = { target: forTarget, instruction, example, phase: 'running', failures: 0 };
    active.current = request;
    setState({ ...request });
    try {
      const mode = words ? (instruction ? 'write' : 'explain') : 'here';
      const started = await call('generation.courseBook.explain', { course, heading, words, mode, preview: true,
        ...(instruction ? { instruction } : {}) });
      if (active.current !== request) { if (started?.jobId) void stop(started.jobId); return; }
      if (!started?.jobId) throw new Error(ui('没能开始讲解。'));
      update(request, { jobId: started.jobId });
    } catch (failure) { update(request, { phase: 'failed', error: friendlyErrorMessage(failure) }); }
  };
  const retry = () => {
    const request = active.current;
    if (!request || request.phase !== 'failed') return;
    if (request.readFailed) update(request, { phase: 'running', failures: 0, readFailed: false });
    else void start(request.target, request.instruction, request.example);
  };

  const polling = state?.target === target && state?.phase === 'running' && !!state.jobId;
  usePolling(async () => {
    const request = active.current;
    if (!request?.jobId || request.phase !== 'running') return;
    try {
      const answer = await call(ACTION, { jobId: request.jobId });
      if (active.current !== request) return;
      if (isActiveJob(answer) || ['paused', 'pausing'].includes(answer?.status)) {
        request.failures = 0;
        return;
      }
      if (answer?.status === 'complete' && answer.body) update(request, { phase: 'ready', body: answer.body });
      else update(request, { phase: 'failed', error: answer?.error || (answer?.status === 'cancelled' ? ui('讲解已停止。') : ui('没能得到讲解。')) });
    } catch (failure) {
      if (active.current !== request) return;
      const transient = isTransientBookAiPollError(failure);
      if (transient && ++request.failures < MAX_CONSECUTIVE_POLL_FAILURES) return { failed: true };
      update(request, { phase: 'failed', readFailed: transient, error: friendlyErrorMessage(failure) });
    }
  }, { intervalMs: BOOK_AI_POLL_INTERVAL_MS, enabled: polling, immediate: true });

  const save = async () => {
    const request = active.current;
    if (!request?.jobId || request.phase !== 'ready') return;
    update(request, { phase: 'saving', saveError: null });
    try {
      const result = await call(ACTION, { jobId: request.jobId, save: true });
      if (result?.status !== 'saved') throw new Error(ui('没能存进本节。'));
      onSaved(active.current === request);
    } catch (failure) {
      update(request, { phase: 'ready', saveError: friendlyErrorMessage(failure) });
    }
  };

  return { state: state?.target === target ? state : null, start, retry, save };
}
