import React, { useImperativeHandle, useRef, useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button } from '../components/index.js';
import { SCROLL_WINDOW_CHUNK } from '../components/ScrollWindow.jsx';

// Use the measured Manage page size; ordinary decks keep their existing progressive rows.
const PAGE_SIZE = SCROLL_WINDOW_CHUNK;
export const MANAGE_PAGINATION_MIN_ROWS = 10 * PAGE_SIZE;

export default function QuestionPages({ items, render, positionRef, initialIndex = 0 }) {
  const [index, setIndex] = useState(initialIndex);
  const pager = useRef(null);
  const count = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = Math.min(index, count - 1);
  useImperativeHandle(positionRef, () => ({ index: page }), [page]);
  // Commit the clamp so removing the final page cannot revive it when rows are added later.
  if (index !== page) setIndex(page);
  function show(target) {
    if (target < 0 || target >= count || target === page) return;
    setIndex(target);
    pager.current?.scrollIntoView({ block: 'nearest' });
  }
  return <>
    {count > 1 && <nav ref={pager} className="manage-pagination" aria-label={ui('题目分页')}>
      <Button variant="secondary" icon="arrow-left" data-qa-manage-page="previous" aria-disabled={page === 0} onClick={() => show(page - 1)}>{ui('上一页')}</Button>
      <span role="status" aria-atomic="true" data-qa-manage-page-number={page + 1}>{uiFormat('第 {0} 页', [page + 1])} / {count}</span>
      <Button variant="secondary" iconEnd="arrow-right" data-qa-manage-page="next" aria-disabled={page === count - 1} onClick={() => show(page + 1)}>{ui('下一页')}</Button>
    </nav>}
    {items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(render)}
  </>;
}
