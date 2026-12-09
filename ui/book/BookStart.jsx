import React, { useState } from 'react';
import { errorMessage, ui, uiFormat } from '../i18n.js';
import { Button, Dialog, EmptyState, ErrorState, LoadingState } from '../components/index.js';
import { useStudy } from '../study-context.jsx';
import { useLiveEffect } from '../use-async.js';
import { callsText } from '../token-usage.js';
import { modelReadiness } from '../generation-status.js';
import ModelSetupGate from '../ModelSetupGate.jsx';
import { gateScaleOf } from '../outline/CustomGate.jsx';
import { bookScalePointsText, bookScaleTokensText, runningText, writingText } from '../outline/words.js';
import { SAMPLE_SIZE } from '../../lib/contexts/generation/book/constants.js';
import { BOOK_BUILD_KIND } from '../outline/model.js';
import { hasBookMaterials } from './first-read.js';
import { startBookBuild } from './use-book-actions.js';

function FirstReadConfirm({ course, onClose, onStarted }) {
  const { call, act, busy, notify } = useStudy();
  const [answer, setAnswer] = useState(null), [error, setError] = useState(null), [ticket, setTicket] = useState(0);
  const retry = () => { setAnswer(null); setError(null); setTicket(value => value + 1); };
  useLiveEffect(isLive => {
    call('generation.courseBook.build', { course, sample: 'preview', estimate: true }).then(next => {
      if (!isLive()) return;
      if (next?.previewKey) setAnswer(next);
      else setError(ui('暂时无法估算本次用量。'));
    }, failure => { if (isLive()) setError(errorMessage(failure)); });
  }, [call, course, ticket]);
  const submit = async () => {
    const started = await startBookBuild({ act, course, notify, extra: { sample: 'preview', previewKey: answer.previewKey } });
    if (started) { onStarted(); onClose(); }
    else retry();
  };
  const scale = gateScaleOf('book', { book: answer?.scale, outline: answer?.outline });
  const tokens = bookScaleTokensText(scale);
  const noPoints = answer?.scale?.points === 0;
  return (
    <Dialog size="sm" title={ui('生成阅读样例？')} onClose={onClose} busy={busy} data-book-first-read=""
      description={uiFormat('先生成最多 {0} 个知识点的讲解。其余讲解等你确认后再生成。', [SAMPLE_SIZE])}
      footer={<>
        <Button variant="primary" icon="book" disabled={!answer || noPoints} lock={busy} onClick={submit}>{ui('生成阅读样例')}</Button>
        <Button variant="quiet" lock={busy} onClick={onClose}>{ui('取消')}</Button>
      </>}>
      {!answer && !error && <LoadingState inline label={ui('正在估算…')} />}
      {error && <ErrorState title={ui('没能估算本次用量')} error={error} onRetry={retry} />}
      {noPoints && <p>{ui('当前总纲没有可生成讲解的知识点。')}</p>}
      {answer?.outline && <p>{ui('本次会先读取课程资料并整理总纲。以下用量仅估算这一步，之后还会生成样例讲解。')}</p>}
      {scale && !noPoints && <>
        <p>{scale.firstStep ? uiFormat('第一步（整理总纲）大约要 {0}', [callsText(scale.calls)]) : bookScalePointsText(scale.points, scale.calls)}</p>
        {tokens && <p>{tokens}</p>}
      </>}
      {answer && !noPoints && <p>{ui('数字只是估计，实际用量在任务页看。')}</p>}
    </Dialog>
  );
}

export default function BookStart({ data, course, writing, organising, outcome, onHome, onAddMaterial, onOutline, onOpenTask, onStarted }) {
  const { busy } = useStudy();
  const [confirm, setConfirm] = useState(false);
  if (course === null || course === '*') return <EmptyState icon="book" title={ui('先选择课程')}
    description={ui('在学习库选择课程，就能打开它的复习全书。')}
    primary={onHome && { label: ui('回到学习库'), icon: 'arrow-left', onClick: onHome }} />;
  const run = writing || organising;
  if (run) return <p className="book-writing" role="status"><LoadingState inline label={writing ? writingText(writing) : runningText(organising)} />
    {onOpenTask && <Button iconEnd="arrow-right" variant="link" size="sm" onClick={() => onOpenTask(run.jobId)}>{ui('看进度')}</Button>}</p>;
  if (!hasBookMaterials(data, course)) return <EmptyState icon="book" title={ui('这门课还没有可读资料')}
    description={ui('给这门课添加讲义、课件或笔记，就能从一小段讲解开始。')}
    primary={onAddMaterial && { label: ui('添加资料'), icon: 'plus', onClick: onAddMaterial }} />;
  const model = modelReadiness(data);
  const failed = outcome?.kind === BOOK_BUILD_KIND && outcome.status === 'failed';
  return <>
    <EmptyState icon="book" title={failed ? ui('上次没能生成讲解') : ui('还没有复习全书')}
      description={ui('从现有资料生成一小段讲解，写好后就在这里读。')}
      primary={{ label: ui('先生成阅读样例'), icon: 'book', onClick: () => setConfirm(true), disabled: busy || !model.ready }}
      secondary={failed && onOpenTask ? { label: ui('查看失败详情'), iconEnd: 'arrow-right', onClick: () => onOpenTask(outcome.jobId) }
        : onOutline && { label: ui('回到总纲'), icon: 'arrow-left', onClick: onOutline }} />
    <ModelSetupGate variant="compact" feature="reviewBook" model={model} />
    {confirm && <FirstReadConfirm course={course} onClose={() => setConfirm(false)} onStarted={onStarted} />}
  </>;
}
