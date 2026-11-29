import React, { useState } from 'react';
import { ConfirmDialog, InlineMessage, LoadingState } from './components/index.js';
import { errorMessage, ui, uiFormat } from './i18n.js';
import { cardIssueDetail } from './quality.js';
import { useStudy } from './study-context.jsx';
import { useLiveEffect } from './use-async.js';

export default function DraftCheckDialog({ draft, checked, modelReady, stale, onClose, onQueued }) {
  const { act, call } = useStudy();
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const { id, draftVersion, intoDeck } = checked;
  const args = React.useMemo(() => ({ id, draftVersion, ...(intoDeck ? { mergeTargetId: intoDeck } : {}) }), [id, draftVersion, intoDeck]);
  useLiveEffect(live => {
    call('draft.check', args).then(
      result => { if (live()) setReport(result); },
      failure => { if (live()) setError(errorMessage(failure)); },
    );
  }, [call, args]);

  const passed = report?.passedIds.length || 0;
  const unchecked = report?.uncheckedIds.length || 0;
  const blocked = report ? Object.keys(report.rejectedIssues).length : 0;
  const canPublish = !stale && passed > 0 && (modelReady || passed > unchecked);
  async function publish() {
    const started = await act('draft.publish.start', { ...args, requireReviewed: true }, result => onQueued(result.jobId), { rethrow: true });
    if (!started?.jobId) throw new Error(ui('上一个操作还没结束，这次没有开始。等它结束后再点一次。'));
  }

  return (
    <ConfirmDialog title={uiFormat('发布前检查 · {0}', [draft.title])} size="md" tone="primary"
      confirmLabel={ui('仅发布题组')} cancelLabel={ui('返回草稿')} blocked={!canPublish}
      onConfirm={publish} onClose={onClose}>
      {stale ? <InlineMessage tone="warning">{ui('学习库已更新，请返回草稿并重新检查。')}</InlineMessage>
        : error ? <InlineMessage tone="error">{error}</InlineMessage>
        : !report ? <LoadingState label={ui('正在本地检查草稿…')} />
        : <>
          <p>{report.destination
            ? uiFormat('发布到已有题组「{0}」', [report.destination.title])
            : uiFormat('发布为新题组「{0}」', [draft.title])}</p>
          <p>{uiFormat('本地检查通过 {0} 题，待修改 {1} 题。', [passed, blocked])}</p>
          {unchecked > 0 && <p>{modelReady
            ? uiFormat('其中 {0} 题还需独立审阅。发布时会调用当前模型，未通过审阅的题目留在草稿。', [unchecked])
            : uiFormat('其中 {0} 题还需独立审阅。当前没有可用模型，这些题会留在草稿。', [unchecked])}</p>}
          {blocked > 0 && <ul>{draft.cards.map((card, index) => report.rejectedIssues[card.id] &&
            <li key={card.id}><strong>{uiFormat('第 {0} 题', [index + 1])}</strong> {report.rejectedIssues[card.id].map(cardIssueDetail).join(ui('；'))}</li>)}</ul>}
        </>}
    </ConfirmDialog>
  );
}
