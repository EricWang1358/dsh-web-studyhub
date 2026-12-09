import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { SCROLL_WINDOW_CHUNK } from '../components/ScrollWindow.jsx';
import { drawnScale } from '../drawn-scale.js';

// A row's initial layout includes the card's intrinsic height, padding and the list gap.
// Retain the measured height of each visited chunk when it leaves the viewport.
const ESTIMATED_ROW_HEIGHT = 112;
const OVERSCAN_PX = 320;
export const MANAGE_WINDOW_MIN_ROWS = 10 * SCROLL_WINDOW_CHUNK;

function heightOf(index, total, heights) {
  return heights.get(index) ?? Math.min(SCROLL_WINDOW_CHUNK, total - index * SCROLL_WINDOW_CHUNK) * ESTIMATED_ROW_HEIGHT;
}

function visibleChunks(list, origin, scale, total, count, heights) {
  const viewport = list.closest('.study-app')?.getBoundingClientRect();
  const top = (Math.max(0, viewport?.top ?? 0) - origin - OVERSCAN_PX) / scale;
  const bottom = (Math.min(window.innerHeight, viewport?.bottom ?? window.innerHeight) - origin + OVERSCAN_PX) / scale;
  let offset = 0, first = count - 1, last = count - 1;
  for (let index = 0; index < count; index++) {
    offset += heightOf(index, total, heights);
    if (offset >= top) { first = index; break; }
  }
  for (let index = first; index < count; index++) {
    if (offset >= bottom) { last = index; break; }
    if (index + 1 < count) offset += heightOf(index + 1, total, heights);
  }
  return { first, last };
}

function focusedChunk(list, element) {
  const chunk = element?.closest('[data-manage-window-chunk]');
  return list.contains(chunk) ? Number(chunk.dataset.manageWindowChunk) : -1;
}

function nextTabChunk(list, target, backwards, count) {
  const index = focusedChunk(list, target);
  if (index >= 0) return index + (backwards ? -1 : 1);
  if (list.contains(target)) return -1;
  const position = list.compareDocumentPosition(target);
  if (!backwards && (position & Node.DOCUMENT_POSITION_PRECEDING)) return 0;
  if (backwards && (position & Node.DOCUMENT_POSITION_FOLLOWING)) return count - 1;
  return -1;
}

/** Bound large Manage decks while retaining the normal document scroll and the focused row. */
export default function QuestionWindow({ items, render }) {
  const total = items.length, count = Math.ceil(total / SCROLL_WINDOW_CHUNK);
  const windowRef = useRef(null);
  const heights = useRef(new Map());
  const [range, setRange] = useState({ first: 0, last: 0, focused: -1 });
  const [keyboardNeighbor, setKeyboardNeighbor] = useState(-1);

  useEffect(() => {
    const list = windowRef.current;
    const navigation = list.closest('main') ?? list.closest('.manage-page');
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = list.getBoundingClientRect();
      // A hidden but still mounted workspace reports zero rectangles.
      if (!box.width || !box.height) return;
      const scale = drawnScale(list, box);
      for (const chunk of list.querySelectorAll('[data-manage-window-chunk]')) {
        heights.current.set(Number(chunk.dataset.manageWindowChunk), chunk.getBoundingClientRect().height / scale);
      }
      const { first, last } = visibleChunks(list, box.top, scale, total, count, heights.current);
      const focused = focusedChunk(list, document.activeElement);
      setRange(previous => previous.first === first && previous.last === last && previous.focused === focused
        ? previous : { first, last, focused });
      setKeyboardNeighbor(-1);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const prepareTab = event => {
      if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const next = nextTabChunk(list, event.target, event.shiftKey, count);
      // Pointer scrolling can leave focus outside the visible window, including in Search.
      // Draw the logical destination before native Tab runs, without moving focus ourselves.
      if (next >= 0 && next < count && !list.querySelector(`[data-manage-window-chunk="${next}"]`)) {
        flushSync(() => setKeyboardNeighbor(next));
      }
    };
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    sizes?.observe(list);
    schedule();
    navigation?.addEventListener('keydown', prepareTab);
    document.addEventListener('scroll', schedule, { capture: true, passive: true });
    document.addEventListener('focusin', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      sizes?.disconnect();
      cancelAnimationFrame(frame);
      navigation?.removeEventListener('keydown', prepareTab);
      document.removeEventListener('scroll', schedule, true);
      document.removeEventListener('focusin', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [count, total]);

  const { first, last, focused } = range;
  const chunks = [];
  let space = 0;
  const addSpacer = index => {
    if (!space) return;
    chunks.push(<div key={'space-' + index} className="manage-window-spacer" aria-hidden="true" style={{ height: space }} />);
    space = 0;
  };
  for (let index = 0; index < count; index++) {
    if ((index < first || index > last) && index !== focused && index !== keyboardNeighbor) {
      space += heightOf(index, total, heights.current);
      continue;
    }
    addSpacer(index);
    const start = index * SCROLL_WINDOW_CHUNK;
    chunks.push(<div key={index} className="manage-window-chunk" data-manage-window-chunk={index}>
      {items.slice(start, start + SCROLL_WINDOW_CHUNK).map(render)}
    </div>);
  }
  addSpacer(count);

  return <div ref={windowRef}>{chunks}</div>;
}
