import React from 'react';
import { ui, uiFormat } from '../../i18n.js';
import { Button, Dialog, LoadingState } from '../../components/index.js';
import { deferredView } from '../../deferred-view.jsx';
import { displayTitle } from '../../../lib/contracts/materials/document-groups.js';

/* "AI 重新分段…" on a row of the 资料 page (OutlineDialog.jsx): a press away, never on the daily path, so the dialog, the 让 AI 帮你 flow under it
   (OutlineAssist.jsx, its segment dialog and model gate) and the reader's stylesheet that flow brings arrive with their own chunk the first time it is
   opened, not with the workspace's first load. Until the chunk is there the learner sees the same dialog (title, close, Esc) with the loading state in it. */
export default deferredView(() => import('./OutlineDialog.jsx'), {
  loading: ({ item, onClose }) => (
    <Dialog title={uiFormat('AI 重新分段：{0}', [displayTitle(item.title)])} size="lg" onClose={onClose}
      footer={<Button variant="quiet" onClick={onClose}>{ui('关闭')}</Button>}>
      <LoadingState label={ui('正在打开…')} />
    </Dialog>
  ),
});
