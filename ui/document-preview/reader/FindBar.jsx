import React, { useEffect, useRef } from 'react';
import { ui, uiFormat } from '../../i18n.js';
import { Button, IconButton, Icon, Tooltip } from '../../components/index.js';
import { elsewhereLabel } from './chapter-copy.js';

/* At most this many other chapters are named under the bar; the rest are reached from those or the 目录. */
const ELSEWHERE_SHOWN = 8;
// Local copy (instead of importing from components/use-dismiss.js or components/index.js) because
// tests/reader.test.mjs shims components/index.js without isImeComposing and React without useLayoutEffect.
const isImeComposing = (event) => Boolean(event?.nativeEvent?.isComposing || event?.isComposing || event?.keyCode === 229 || event?.nativeEvent?.keyCode === 229);
const useIsoLayoutEffect = typeof window !== 'undefined' && typeof React.useLayoutEffect === 'function' ? React.useLayoutEffect : useEffect;

/**
 * Search inside the document: the count, next / previous (Enter, Shift+Enter) and Esc to close. The count is of the chapter on screen; `elsewhere`
 * ([{ key, title, detail, onGo }]) names the other chapters that hold the text (reader/chapters.js chapterHits), each a button that opens it.
 */
export default function FindBar({ query, onQuery, total, index, onStep, onClose, inputRef, focusKey = 0, elsewhere = [], caseSensitive = false, onCaseSensitive }) {
  const ownInputRef = useRef(null);
  const resolvedInputRef = inputRef || ownInputRef;
  useIsoLayoutEffect(() => {
    resolvedInputRef.current?.focus?.({ preventScroll: true });
    resolvedInputRef.current?.select?.();
  }, [focusKey, resolvedInputRef]);
  const onBarKeyDown = event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !isImeComposing(event)) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (onCaseSensitive && event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      event.stopPropagation();
      onCaseSensitive(!caseSensitive);
    }
  };
  const onKeyDown = event => {
    if (event.key === 'Enter') { event.preventDefault(); onStep(event.shiftKey ? -1 : 1); }
  };
  const searching = !!query.trim();
  return <div className="reader-find" role="search" aria-label={ui('在文中查找')} onKeyDown={onBarKeyDown}>
    <Icon name="search" size={16} className="reader-find__icon" />
    <input ref={resolvedInputRef} className="reader-find__input" type="search" value={query} autoComplete="off" spellCheck={false}
      placeholder={ui('在文中查找')} aria-label={ui('在文中查找')} onChange={event => onQuery(event.target.value)} onKeyDown={onKeyDown} />
    <Tooltip layer content={ui('区分大小写（Alt+C）')}>
      <Button variant="quiet" size="sm" shape="pill" className="reader-find__case" aria-pressed={caseSensitive}
        aria-label={ui('区分大小写')} aria-keyshortcuts="Alt+C" onClick={() => onCaseSensitive?.(!caseSensitive)}>Aa</Button>
    </Tooltip>
    <small className="reader-find__count" aria-live="polite">{total ? uiFormat('{0} / {1}', [index + 1, total]) : searching ? (elsewhere.length ? ui('本章没有') : ui('没有找到')) : ''}</small>
    <IconButton size="sm" icon={<Icon name="chevron" size={16} className="reader-turn reader-turn--up" />} label={ui('上一处')} disabled={!total && !elsewhere.length} onClick={() => onStep(-1)} />
    <IconButton size="sm" icon={<Icon name="chevron" size={16} className="reader-turn reader-turn--down" />} label={ui('下一处')} disabled={!total && !elsewhere.length} onClick={() => onStep(1)} />
    <IconButton size="sm" icon="close" label={ui('关闭查找')} onClick={onClose} />
    {searching && elsewhere.length > 0 && <div className="reader-find__elsewhere" data-find-elsewhere>
      <small className="reader-find__elsewhere-label">{elsewhereLabel()}</small>
      {elsewhere.slice(0, ELSEWHERE_SHOWN).map(hit => <Button key={hit.key} variant="quiet" size="sm" className="reader-find__chapter" onClick={hit.onGo}>
        {hit.title && <span className="reader-find__chapter-title">{hit.title}</span>}<small>{hit.detail}</small>
      </Button>)}
      {elsewhere.length > ELSEWHERE_SHOWN && <small className="reader-find__elsewhere-label">…</small>}
    </div>}
  </div>;
}
