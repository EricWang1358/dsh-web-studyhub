import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { ui } from '../i18n.js';
import { Button } from '../components/index.js';
import { PRACTICE_TIP } from '../guidance/practice-tips.js';
import { tipSpot } from './practice-tip-spot.js';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/* A first-use tip of the practice page (#948; the rule that picks one is ui/guidance/practice-tips.js, the hook that asks is ui/review/use-practice-tip.js).
   It is a small card in the top layer (a manual popover, like <Tooltip layer>) placed from the rectangle of the control it points at, so it pushes nothing: the toolbar,
   the 目标 panel and the question stay where they are. It never takes focus (the learner's next key still reaches the page: Enter or → for 下一题), 知道了 and Esc close it,
   and it steps aside while a menu or the tag tray is open. It lies over empty space only: where it goes is chosen from the boxes of everything the learner reads or presses
   (practice-tip-spot.js; no free slot, no tip yet). With a narrow question column the same card follows its control in the page instead. Only time actually in view
   counts toward reading it, including while the sticky toolbar is on screen. */

/** The control each tip points at (the usage name it already carries) and the tip's words (Chinese source text, English in ui/locales/en.practice.json). */
export const PRACTICE_TIP_TARGET = Object.freeze({
  [PRACTICE_TIP.help]: { control: '[data-usage="review.help"]', words: '没懂？点「帮我弄懂」，讲解会直接出现在这道题下面。' },
  [PRACTICE_TIP.fix]: { control: '[data-usage="review.improve"]', words: '觉得题目有问题？点「修题」，助教直接改这张卡，改完在信箱里能一步撤销。' },
  [PRACTICE_TIP.prereq]: { control: '[data-usage="review.derive-prereq"]', words: '基础不牢？点「出成前置题」，在同一题组里补一道更基础的题，练完再回到这道题。' },
});
export const PRACTICE_TIP_YIELD_TO = '.thumb-tray, .sh-menu, .shortcut-sheet';
/* The tip about the link under an explanation also gives way to the card's own question about 带学: one prompt at a time, and the one already on screen stays
   (#1799). It stays unseen and comes at its next moment. */
const yieldsTo = id => (id === PRACTICE_TIP.prereq ? `${PRACTICE_TIP_YIELD_TO}, [data-testid="socratic-wrong-nudge"]` : PRACTICE_TIP_YIELD_TO);
export const PRACTICE_TIP_DWELL_MS = 1500;
const BAR_HEIGHT = 56; // the top bar: a control under it is not on screen
const NARROW = 300; // the narrower card tried when the wide one cannot pass a button at the side
const RING = 'data-practice-tip-ring'; // the control the open tip is about gets a quiet outline (review.css); the tip may sit a little away from it
const CONTROLS = 'button, a[href], summary, input, textarea, select, [role="button"]';

const visible = element => element.getClientRects().length > 0;
/** Drawn at all: the text inside a closed <details> still has boxes, but is not on screen (checkVisibility knows; a browser without it counts everything as drawn). */
const drawn = element => element.checkVisibility?.() !== false;
const union = rects => rects.reduce((all, r) => ({ left: Math.min(all.left, r.left), top: Math.min(all.top, r.top), right: Math.max(all.right, r.right), bottom: Math.max(all.bottom, r.bottom) }));

/** The row (the buttons of `group`, with the control itself) and the block (`bar`, the whole toolbar plus any visible feedback note right below it, or the group) a tip is placed against. */
function originOf(group, at, bar) {
  const row = union([...group.querySelectorAll('button')].filter(visible).map(button => button.getBoundingClientRect()).concat(at));
  let block = (bar ?? group).getBoundingClientRect();
  if (bar) {
    const scope = bar.closest('.question-area');
    const feedbackMsg = scope ? [...scope.querySelectorAll('.action-feedback-slot > *')].find(visible) : null;
    if (feedbackMsg) {
      const msgRect = feedbackMsg.getBoundingClientRect();
      if (msgRect.top >= block.top && msgRect.top <= block.bottom + 32) {
        block = { left: Math.min(block.left, msgRect.left), top: block.top, right: Math.max(block.right, msgRect.right), bottom: Math.max(block.bottom, msgRect.bottom) };
      }
    }
  }
  return { row, block };
}

/** What the learner reads or presses on the question's column right now: every line of text, every button and field, the card's bottom edge, and the divider above the explanation. The tip lies over none of it. */
function keepClear(area, card) {
  const boxes = [], range = document.createRange(), walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue.trim() || card.contains(node) || !drawn(node.parentElement)) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < window.innerHeight) boxes.push(r);
  }
  for (const element of area.querySelectorAll(`${CONTROLS}, .question-card .next-due, .action-feedback-slot > *`)) if (!card.contains(element) && visible(element) && drawn(element)) boxes.push(element.getBoundingClientRect());
  const questionCard = area.querySelector('.question-card');
  if (questionCard && visible(questionCard)) { const r = questionCard.getBoundingClientRect(); boxes.push({ left: r.left, right: r.right, top: r.bottom - 16, bottom: r.bottom + 2 }); }
  const explanation = area.querySelector('.explanation');
  if (explanation && visible(explanation)) { const r = explanation.getBoundingClientRect(); boxes.push({ left: r.left, right: r.right, top: r.top - 1, bottom: r.top + 2 }); }
  return boxes;
}

export default function PracticeTip({ id, inline = false, onClose, onShown }) {
  const element = useRef(null);
  const visibleNow = useRef(false);
  const latest = useRef({});
  latest.current = { onClose, onShown };
  const { control, words } = PRACTICE_TIP_TARGET[id];
  useIsoLayoutEffect(() => {
    const card = element.current;
    if (!card) return undefined;
    card.hidden = false;
    if (inline) {
      card.style.visibility = '';
      card.style.maxWidth = '';
    }
    let frame = 0, reported = false, ringed = null, dwellTimer = 0;
    // Its own question only: another question may be on the page too (the reader's 本节题目 round over the practice page, #1013).
    const scope = card.closest('.review-body') || document;
    const open = () => card.matches?.(':popover-open');
    const clearDwell = () => { if (dwellTimer) { clearTimeout(dwellTimer); dwellTimer = 0; } };
    const ring = target => { if (ringed !== target) { ringed?.removeAttribute(RING); target?.setAttribute(RING, ''); ringed = target; } };
    const pause = () => { visibleNow.current = false; clearDwell(); ring(null); };
    const hide = () => { pause(); if (inline) card.hidden = true; else if (open()) card.hidePopover(); };
    const shown = target => {
      ring(target);
      visibleNow.current = true;
      if (!reported && !dwellTimer) {
        dwellTimer = setTimeout(() => {
          dwellTimer = 0;
          if (visibleNow.current && !reported) { reported = true; latest.current.onShown?.(); }
        }, PRACTICE_TIP_DWELL_MS);
      }
    };
    const measure = () => { const box = card.getBoundingClientRect(); return { width: box.width, height: box.height }; };
    const place = () => {
      frame = 0;
      const host = inline ? (card.closest('.followup-item') || scope) : scope;
      const target = [...host.querySelectorAll(control)].find(visible), at = target?.getBoundingClientRect();
      if (!at || document.querySelector(yieldsTo(id))) { hide(); return; }
      if (inline) {
        card.hidden = false;
        const rect = card.getBoundingClientRect(), mid = (rect.left + rect.right) / 2;
        // A card below the fold or behind the sticky toolbar is still available to scroll to, and remains unread.
        const readable = rect.height > 0 && rect.top >= BAR_HEIGHT && rect.bottom <= window.innerHeight
          && [rect.top + 2, rect.bottom - 2].every(y => card.contains(document.elementFromPoint(mid, y)));
        if (readable) shown(target); else pause();
        return;
      }
      if (at.top < BAR_HEIGHT || at.bottom > window.innerHeight) { hide(); return; }
      card.style.visibility = 'hidden';
      card.style.maxWidth = '';
      if (card.showPopover && !open()) card.showPopover();
      // Top-layer coordinates are the window's, through the interface zoom (the way <Tooltip layer> measures).
      const wide = measure(), scale = card.offsetWidth ? wide.width / card.offsetWidth : 1;
      card.style.maxWidth = `${NARROW}px`;
      const narrow = measure();
      card.style.maxWidth = '';
      const area = target.closest('.question-area') || document.body, clear = keepClear(area, card);
      const where = { sizes: [wide, narrow], keepClear: clear, bounds: { left: 0, top: BAR_HEIGHT, right: window.innerWidth, bottom: window.innerHeight }, gap: 8 * scale, margin: 8 * scale, pad: 2 * scale };
      // The tip goes next to its control; a link far from the toolbar (出成前置题, down in the answer) may also use the toolbar's free band while both are on screen,
      // the ring on the link says which control it is about.
      const origin = originOf(target.closest('.question-tools, .followup-derive'), at, target.closest('.question-toolbar'));
      let spot = tipSpot({ anchor: at, ...origin, ...where });
      if (!spot) {
        const readingLink = [...area.querySelectorAll('.reading-source')].find(visible);
        if (readingLink) {
          const lr = readingLink.getBoundingClientRect();
          spot = tipSpot({ anchor: { left: Math.max(at.left, lr.right + 12 * scale), top: at.top, right: at.right, bottom: at.bottom }, ...origin, ...where });
        }
      }
      const bar = scope.querySelector('.question-toolbar'), tools = bar?.querySelector('.question-tools');
      if (!spot && bar && tools && !bar.contains(target)) spot = tipSpot({ anchor: tools.getBoundingClientRect(), ...originOf(tools, tools.getBoundingClientRect(), bar), ...where });
      // Nothing free: nothing is drawn now, and the control is not marked; a scroll or a message that goes away asks again.
      if (!spot) { hide(); return; }
      if (spot.size === narrow) card.style.maxWidth = `${NARROW}px`;
      card.style.left = `${spot.left / scale}px`;
      card.style.top = `${spot.top / scale}px`;
      card.style.visibility = '';
      shown(target);
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    // The question moves while it is answered (the options open one after another), when the page scrolls or the window changes, and a menu or the tray comes and goes.
    window.addEventListener('scroll', soon, true);
    window.addEventListener('resize', soon);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(soon);
    observer?.observe(scope.querySelector('.question-area') || document.body);
    const changes = typeof MutationObserver === 'undefined' ? null : new MutationObserver(soon);
    changes?.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      clearDwell();
      window.removeEventListener('scroll', soon, true);
      window.removeEventListener('resize', soon);
      observer?.disconnect();
      changes?.disconnect();
      hide();
    };
  }, [id, control, inline]);
  // Esc closes it from anywhere while it is actually visible (it never has the focus); a menu, sheet or tray that Esc closes first prevents default before it gets here.
  useEffect(() => {
    const key = event => {
      if (event.key === 'Escape' && visibleNow.current && !event.defaultPrevented && !document.querySelector(PRACTICE_TIP_YIELD_TO)) {
        event.preventDefault();
        latest.current.onClose?.();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  return (
    <div ref={element} popover={inline ? undefined : 'manual'} role="status" className={inline ? 'practice-tip practice-tip--inline' : 'practice-tip'} data-practice-tip={id}>
      <p className="practice-tip__words"><span className="practice-tip__text">{ui(words)}</span>
        <Button size="sm" className="practice-tip__ok" onClick={event => {
          // A click leaves the keyboard on the page, not on a button that is about to go: Enter still means 下一题.
          if (event.detail > 0) event.currentTarget.closest('.study-app')?.focus({ preventScroll: true });
          onClose?.();
        }}>{ui('知道了')}</Button>
      </p>
    </div>
  );
}
