import React from 'react';
import { ui } from '../i18n.js';
import { Dialog, LoadingState } from '../components/index.js';
import { lazyBoundary } from '../lazy-boundary.jsx';
import { HAND_OFF_RECEIPTS } from './use-hand-off.js';

/** The hand-off sheet, fetched when the first one opens (ui/app/modals/LazyDialogs.jsx). While it loads, or when it cannot load, closing the shell still tells the
 *  caller the sheet ended without a copy: onClosed(false) is what puts the receipt with its 再看一眼 action back. */
export default lazyBoundary(() => import('../app/modals/LazyDialogs.jsx'), {
  pick: (mod) => mod.HandOffSheet,
  loading: ({ sheet, onClose }) => (
    <Dialog
      title={ui(HAND_OFF_RECEIPTS[sheet?.mode === 'shown' ? 'shown' : 'copied'].title)}
      size="sm"
      onClose={() => { onClose?.(); sheet?.onClosed?.(false); }}
    >
      <LoadingState label={ui('正在打开…')} />
    </Dialog>
  ),
  onErrorClose: ({ sheet, onClose }) => { onClose?.(); sheet?.onClosed?.(false); },
});
