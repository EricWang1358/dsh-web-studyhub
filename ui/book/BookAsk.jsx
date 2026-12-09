import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ui } from '../i18n.js';
import { Button, CloseButton, TextArea, Tooltip, isImeComposing, useDismiss } from '../components/index.js';
import ModelSetupGate from '../ModelSetupGate.jsx';
import BookExplanation from './BookExplanation.jsx';
import useRangeAnchor from '../document-preview/translation/useRangeAnchor.js';
import { askStaysOpen } from './ask-visibility.js';
import { HandOffButton } from '../hand-off/HandOff.jsx';
import { hasChatHost } from '../hand-off/use-hand-off.js';
import { useStudy } from '../study-context.jsx';

/* 「问 AI」 anchors reading help and explicit writing to the current point or selection. 「弄懂」 opens a temporary answer;
   「写一段…」 opens the existing book-writing form. The handoff fills the main chat's input or copies the prompt. */

export const PRESETS = ['讲细点', '加个例子', '润色成大白话', '加过渡', '还漏了哪些小知识点、要不要补进来'];

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
const isFocusable = element => Boolean(element && element.isConnected !== false && typeof element.focus === 'function');
const escapeAttr = value => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(String(value)) : String(value).replace(/["\\]/g, '\\$&'));

/** Stable DOM id for a point's 问 AI dialog, shared by AskButton's aria-controls and BookAsk's id. */
export const bookAskPanelId = heading => `book-ask-panel-${String(heading || 'point').replace(/[^a-zA-Z0-9_-]/g, '_')}`;

/** Active point-level 问 AI panel ({ heading, panelId } or null), read by AskButton for aria-expanded / aria-controls. */
export const BookAskContext = createContext(null);

function resolveRestoreTarget({ anchor, opener, panelNode, host, heading }) {
  if (isFocusable(anchor) && !panelNode?.contains?.(anchor)) return anchor;
  if (isFocusable(opener) && opener !== document.body && opener !== document.documentElement && !panelNode?.contains?.(opener)) return opener;
  const start = anchor?.startContainer;
  const startEl = start ? (start.nodeType === 1 ? start : start.parentElement) : null;
  const rangeFallback = startEl?.closest?.('[tabindex]');
  if (isFocusable(rangeFallback) && !panelNode?.contains?.(rangeFallback)) return rangeFallback;
  if (heading) {
    const selector = `[data-book-heading="${escapeAttr(heading)}"]`;
    const headingEl = host?.querySelector?.(selector)
      || (typeof document !== 'undefined' ? (document.getElementById?.(`book-${heading}`) || document.querySelector?.(selector)) : null);
    if (isFocusable(headingEl) && !panelNode?.contains?.(headingEl)) return headingEl;
  }
  return null;
}

/** 「✦ 问 AI」: a quiet button at the right of a point's title (on a narrow page only its ✦, beside the path); onAsk(element) opens the panel under it. */
export function AskButton({ onAsk, heading, expanded, controls }) {
  const { host } = useStudy();
  const activeAsk = useContext(BookAskContext);
  const canChat = hasChatHost(host);
  const isOpen = expanded ?? Boolean(heading && activeAsk && !activeAsk.words && activeAsk.heading === heading);
  const panelId = controls ?? (isOpen ? (activeAsk?.panelId || (heading ? bookAskPanelId(heading) : undefined)) : undefined);
  return (
    <Tooltip layer content={canChat ? ui('询问本节、写一段，或发给主会话') : ui('询问本节、写一段，或复制提示词')} anchorClassName="book-ask-tip">
      <Button variant="quiet" size="sm" icon="sparkle" className="book-ask-open" data-book-ask-open=""
        aria-haspopup="dialog" aria-expanded={isOpen} aria-controls={isOpen ? panelId : undefined}
        aria-label={ui('问 AI')} onClick={event => onAsk(event.currentTarget)}>
        <span className="book-ask-open__word">{ui('问 AI')}</span></Button>
    </Tooltip>
  );
}

/** A point's title with 问 AI at its right (the title itself is the caller's heading element). */
export function AskRow({ children, onAsk, heading, askOpen, askControls }) {
  return <div className="book-ask-row">{children}{onAsk && <AskButton onAsk={onAsk} heading={heading} expanded={askOpen} controls={askControls} />}</div>;
}

/** scope: 'point' (the title's 问 AI) or 'selection' (words selected); model: modelReadiness; onWrite({ instruction })
    (absent: no 写进这个知识点); onSend({ instruction }) -> a promise. */
export function AskForm({ scope, model, onWrite, onSend, autoFocus = false, initialText = '' }) {
  const [text, setText] = useState(initialText), [sending, setSending] = useState(false);
  const off = !!onWrite && !model?.ready, asked = text.trim();
  const canWrite = !!onWrite && !off && !!asked;
  const write = () => { if (canWrite) onWrite({ instruction: asked }); };
  const send = async () => { if (sending) return; setSending(true); try { await onSend({ instruction: asked }); } finally { setSending(false); } };
  return (
    <form className="book-ask__form" data-book-ask-form={scope} onSubmit={event => { event.preventDefault(); if (onWrite) write(); else send(); }}>
      <div className="book-ask__presets" role="group" aria-label={ui('常用的问法')}>
        {PRESETS.map(preset => <Button key={preset} size="sm" variant="quiet" type="button" className="book-ask__preset" data-book-ask-preset={preset}
          onClick={() => setText(ui(preset))}>{ui(preset)}</Button>)}
      </div>
      <TextArea className="book-ask__input" rows={3} maxLength={600} autoFocus={autoFocus} value={text} onChange={event => setText(event.target.value)}
        aria-label={ui('你想让 AI 做什么')} placeholder={scope === 'selection' ? ui('想围绕这几句写点什么？') : ui('想在这个知识点里加点什么？')}
        onKeyDown={event => {
          if (isImeComposing(event)) return;
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); if (onWrite) write(); else send(); }
        }} />
      <div className="book-ask__send">
        {onWrite && <Tooltip layer content={ui('用你设置的模型写，约 1 分钟；写好后收成一行，放在它针对的那段后面。')} anchorClassName="book-ask__tip">
          <Button size="sm" variant="secondary" type="submit" icon="sparkle" disabled={!canWrite} data-book-ask="write">{ui('写进这个知识点')}</Button>
        </Tooltip>}
        <HandOffButton shape={onWrite ? 'quiet' : 'secondary'} anchorClassName="book-ask__tip" busy={sending} data-book-ask="chat" onClick={send} />
      </div>
      {off && <ModelSetupGate variant="compact" feature="bookAi" model={model} />}
    </form>
  );
}

/** target: { heading, words?, anchor (the 问 AI button, or the selection's range: anything with getClientRects) }; host: the page element the panel is placed in;
    scrollerRef: what scrolls the page; model; onWrite({ mode, words?, instruction? }); onSend({ words?, instruction }) -> a promise; onClose(). */
export default function BookAsk({ target, host, scrollerRef, model, onWrite, onSend, onClose, id, explanation }) {
  const [writeDraft, setWriteDraft] = useState(null);
  const reading = !!explanation && target.intent !== 'write' && writeDraft === null;
  const panel = useRef(null), anchor = useRef(target.anchor), openerRef = useRef(null), hostRef = useRef(host), headingRef = useRef(target.heading), closedByOutsideRef = useRef(false);
  const titleId = useId(), fallbackPanelId = useId();
  anchor.current = target.anchor;
  hostRef.current = host;
  headingRef.current = target.heading;
  const selected = !!target.words;
  const panelId = id || (target?.heading ? bookAskPanelId(target.heading) : fallbackPanelId);
  const rangeRef = useRef({ getClientRects: () => (anchor.current?.getClientRects ? anchor.current.getClientRects() : []) });
  // Never wider than the page's column (a narrow page has the app's rail beside it); set before it is placed.
  useIsoLayoutEffect(() => { if (panel.current && host) panel.current.style.maxWidth = `${Math.max(240, host.clientWidth - 16)}px`; }, [host]);
  const place = useRangeAnchor({ elementRef: panel, host, rangeRef, scrollerRef, active: true, trigger: `${target.heading}|${target.words ?? ''}`, placement: 'bottom-end', gap: 6, margin: 8 });
  const dismissRefs = useMemo(() => (typeof target.anchor?.contains === 'function' ? [panel, target.anchor] : [panel]), [target.anchor]);
  const returnFocusRef = useMemo(() => ({
    get current() {
      return resolveRestoreTarget({ anchor: anchor.current, opener: openerRef.current, panelNode: panel.current, host: hostRef.current, heading: headingRef.current });
    },
  }), []);
  // Route Escape and outside clicks through the shared LIFO dismiss stack; outside clicks respect askStaysOpen.
  useDismiss({
    open: true,
    refs: dismissRefs,
    returnFocusRef,
    onClose: reason => {
      if (reason === 'outside') {
        const hasText = !!panel.current?.querySelector('textarea')?.value.trim();
        if ((reading && explanation.state) || askStaysOpen({ hasText, outside: true })) return;
        closedByOutsideRef.current = true;
      } else {
        closedByOutsideRef.current = false;
      }
      onClose();
    },
  });
  // Capture the opener synchronously at mount and restore focus on close (button-anchor or Range-anchor) unless closed by outside click or focus moved elsewhere.
  useIsoLayoutEffect(() => {
    const panelNode = panel.current;
    openerRef.current = typeof document !== 'undefined' ? document.activeElement : null;
    closedByOutsideRef.current = false;
    return () => {
      if (closedByOutsideRef.current || typeof document === 'undefined') return;
      const active = document.activeElement;
      const focusStillHere = !active || active === document.body || active === document.documentElement || Boolean(panelNode?.contains?.(active));
      if (!focusStillHere) return;
      const targetEl = resolveRestoreTarget({ anchor: anchor.current, opener: openerRef.current, panelNode, host: hostRef.current, heading: headingRef.current });
      if (targetEl) targetEl.focus({ preventScroll: true });
    };
  }, []);
  // The focus goes into the box once the panel is placed (hidden until then, it could not take it).
  useEffect(() => {
    const initial = panel.current?.querySelector('textarea') || panel.current;
    if (typeof initial?.focus === 'function') initial.focus({ preventScroll: true });
  }, []);
  const phase = reading ? explanation.state?.phase : null;
  useIsoLayoutEffect(() => { place(); }, [place, phase, reading]);
  useEffect(() => {
    const node = panel.current;
    if (!node || (!phase && reading)) return;
    const active = document.activeElement;
    if (active && active !== document.body && !node.contains(active)) return;
    const focus = phase === 'ready' && (active === node || active === document.body)
      ? node.querySelector('.book-explanation__answer') : active === document.body ? node : null;
    focus?.focus({ preventScroll: true });
  }, [phase, reading]);
  const words = target.words ?? '', title = reading && selected ? ui('弄懂') : ui('问 AI');
  return (
    <div id={panelId} className="book-ask" ref={panel} role="dialog" aria-label={title} data-book-ask-panel={selected ? 'selection' : 'point'} aria-modal="false" aria-labelledby={titleId} tabIndex={-1}>
      <div className="book-ask__head">
        <p id={titleId} className="book-ask__title">{title}</p>
        <CloseButton size="sm" label={ui('关闭')} onClick={onClose} />
      </div>
      {selected && <p className="book-ask__words">{`「${words.length > 80 ? `${words.slice(0, 79)}…` : words}」`}</p>}
      {reading ? <BookExplanation target={target} model={model} explanation={explanation} onSend={onSend} onClose={onClose}
        onWrite={selected ? undefined : setWriteDraft} />
        : <AskForm scope={selected ? 'selection' : 'point'} model={model} initialText={writeDraft ?? ''} autoFocus={writeDraft !== null}
          onWrite={({ instruction }) => onWrite(selected ? { mode: 'write', words, instruction } : { mode: 'here', instruction })}
          onSend={({ instruction }) => onSend({ words, instruction })} />}
    </div>
  );
}
