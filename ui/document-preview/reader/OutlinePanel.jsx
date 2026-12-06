import React, { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { ui, uiFormat } from '../../i18n.js';
import { Button, Checkbox, Chip, DisclosureToggle, Icon, IconButton, Tooltip } from '../../components/index.js';
import { defaultExpanded, filterOutline, outlineRows } from './outline.js';
import { MasteryMark } from '../practice/MasteryMark.jsx';
import MathText from '../../MathText.jsx';
import { CoverageMark } from '../../coverage/Coverage.jsx';
import { useInjectCss } from '../../shared.js';
import { drawnScale } from '../../drawn-scale.js';
import coverageCss from '../../coverage/coverage.css';
import { coverageOutlineHead, rangeCoverageText, neverPlannedText, plannedFailedText } from '../../coverage/copy.js';
import { joinMeta } from '../../format.js';

/* A filter box appears once the outline is too long to scan by eye. */
const FILTER_FROM = 12;

/**
 * The outline (目录) as a tree: `items` come from structureOutline (parent, depth, minor). Folded rows have a twisty
 * (a button, so the keyboard reaches it); the current entry is marked, and when it is folded away its nearest open part is.
 * `footer` is the slot under the list (the "让 AI 帮你" flow). `initialOpen`: ids open at first (default: defaultExpanded).
 * `meters` (mastery: asked and answered) and `coverage` (practice/coverage-outline.js outlineCoverage: asked at all) are different facts and have different marks: a round mastery ring
 * and a square coverage mark. `coverageTotals` (lib/coverage.js) is what the header says (覆盖 7/80); `initialOnlyUncovered` starts with 只看没覆盖的 on. `coverageAction` is the one top-up of the
 * material, under the header (ui/coverage/DocumentTopUp.jsx).
 * `reads` (已读, #1014): { read (a Set of chapter ids), count, total, onUnread(id) }: a ✓ on each chapter read (a press takes it back) and 已读 7/24 章 at the top.
 */
const OutlinePanel = forwardRef(function OutlinePanel({ items, activeId, onJump, labelOf = () => '', id, className = '', footer = null, initialOpen, meters = null, upgradedIds = null, coverage = null, coverageTotals = null, coverageAction = null, initialOnlyUncovered = false, reads = null, modal = false, ...rest }, ref) {
  useInjectCss(coverageCss, 'study-coverage');
  const list = useRef(null), linkRefs = useRef(new Map()), [pendingFocusId, setPendingFocusId] = useState(null), [query, setQuery] = useState(''), [toggled, setToggled] = useState(() => new Map()), [onlyUncovered, setOnlyUncovered] = useState(initialOnlyUncovered), [onlyUnread, setOnlyUnread] = useState(false);
  const rowLinkRef = rowId => {
    let ref = linkRefs.current.get(rowId);
    if (!ref) {
      ref = { current: null };
      linkRefs.current.set(rowId, ref);
    }
    return ref;
  };
  useEffect(() => {
    if (!pendingFocusId) return;
    linkRefs.current.get(pendingFocusId)?.current?.focus?.({ preventScroll: true });
    setPendingFocusId(null);
  }, [pendingFocusId]);
  const signature = `${items.length}:${items[0]?.id ?? ''}:${items.at(-1)?.id ?? ''}`;
  useEffect(() => { setToggled(new Map()); setQuery(''); }, [signature]);
  const base = useMemo(() => initialOpen ? new Set(initialOpen) : defaultExpanded(items, activeId), [items, activeId, initialOpen]);
  const expanded = useMemo(() => new Set(items.filter(item => toggled.has(item.id) ? toggled.get(item.id) : base.has(item.id)).map(item => item.id)), [items, base, toggled]);
  const filtering = query.trim().length > 0;
  const unreadPartial = !!reads && reads.total > 0 && reads.count < reads.total;
  const unreadKeptIds = useMemo(() => {
    if (!unreadPartial) return null;
    const byId = new Map(items.map(item => [item.id, item])), kept = new Set();
    const ownMark = item => {
      for (let node = item; node; node = byId.get(node.parent)) {
        const markId = reads.marks ? reads.marks.get(node.id) : (node.kind === 'chapter' ? node.id : null);
        if (markId) return markId;
      }
      return null;
    };
    for (const item of items) {
      const markId = ownMark(item);
      if (markId && !reads.read.has(markId)) {
        for (let node = item; node; node = byId.get(node.parent)) kept.add(node.id);
      }
    }
    return kept;
  }, [items, reads, unreadPartial]);
  const unreadTargets = useMemo(() => {
    if (!reads) return [];
    return items.filter(item => {
      const markId = reads.marks ? reads.marks.get(item.id) : (item.kind === 'chapter' ? item.id : null);
      return markId && !reads.read.has(markId);
    });
  }, [items, reads]);
  const jumpNextUnread = () => {
    if (!unreadTargets.length) return;
    const indexById = new Map(items.map((item, idx) => [item.id, idx]));
    const activeAt = activeId ? (indexById.get(activeId) ?? -1) : -1;
    const next = unreadTargets.find(item => indexById.get(item.id) > activeAt) || unreadTargets[0];
    onJump(next);
  };
  // 只看没覆盖的 / 只看未读: matching sections and their ancestors, in the outline's own order and indentation.
  // Hide & disable 只看没覆盖的 when coverage sections could not align to any outline entry (e.g. untitled plain-text windows under an AI outline).
  const canFilterUncovered = Boolean(coverage && coverageTotals?.leaves > 0 && coverageTotals.covered < coverageTotals.leaves && (coverage.aligned?.size ?? 0) > 0);
  const activeOnlyUncovered = onlyUncovered && canFilterUncovered;
  const narrowed = activeOnlyUncovered || (onlyUnread && unreadPartial);
  const kept = useMemo(() => items.filter(item => (!activeOnlyUncovered || coverage.uncovered.has(item.id))
    && (!onlyUnread || !unreadKeptIds || unreadKeptIds.has(item.id))), [items, activeOnlyUncovered, coverage, onlyUnread, unreadKeptIds]);
  const rows = useMemo(() => filtering ? filterOutline(kept, query, labelOf) : narrowed ? kept : outlineRows(items, expanded), [filtering, kept, narrowed, items, query, expanded, labelOf]);
  // The current entry, or the nearest part above it that is on screen.
  const current = useMemo(() => {
    const byId = new Map(items.map(item => [item.id, item])), shown = new Set(rows.map(row => row.id));
    for (let node = byId.get(activeId); node; node = byId.get(node.parent)) if (shown.has(node.id)) return node.id;
    return null;
  }, [items, rows, activeId]);
  // Keep the current entry visible inside the panel without scrolling anything around it.
  useEffect(() => {
    const panel = list.current, mark = panel?.querySelector('[aria-current="location"]');
    if (!panel || !mark) return;
    const box = panel.getBoundingClientRect(), rect = mark.getBoundingClientRect(), scale = drawnScale(panel, box);
    if (rect.top < box.top + 8) panel.scrollTop -= (box.top + 8 - rect.top) / scale;
    else if (rect.bottom > box.bottom - 8) panel.scrollTop += (rect.bottom - box.bottom + 8) / scale;
  }, [current, items, expanded]);
  const toggle = item => setToggled(previous => new Map(previous).set(item.id, !expanded.has(item.id)));
  const onFilterKey = event => {
    if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); }
  };
  const name = item => [labelOf(item), item.title].filter(Boolean).join(' · ');
  return <nav ref={ref} id={id} className={`reader-outline ${className}`.trim()} aria-label={ui('目录')}
    role={modal ? 'dialog' : undefined} aria-modal={modal ? 'true' : undefined} tabIndex={modal ? -1 : undefined} {...rest}>
    <h3 className="reader-panel__title">{ui('目录')}</h3>
    {reads && reads.total > 0 && <div className="reader-outline__readhead">
      <span data-read-count>{uiFormat('已读 {0}/{1} 章', [reads.count, reads.total])}</span>
      {unreadPartial && <div className="reader-outline__readbar">
        <Chip size="sm" selected={onlyUnread} onClick={() => setOnlyUnread(value => !value)}>{ui('只看未读')}</Chip>
        {unreadTargets.length > 0 && <Button variant="quiet" size="sm" onClick={jumpNextUnread}>{ui('下一未读章')}</Button>}
      </div>}
    </div>}
    {coverage && coverageTotals?.leaves > 0 && <div className="reader-outline__covhead" data-coverage-head>
      <span className="cov-meter" data-coverage-count>{coverageOutlineHead(coverageTotals)}</span>
      {canFilterUncovered && <Checkbox className="reader-outline__covtoggle" label={ui('只看没覆盖的')} checked={onlyUncovered} onChange={setOnlyUncovered} data-coverage-filter />}
      {coverageAction && <div className="reader-outline__covaction">{coverageAction}</div>}
    </div>}
    {items.length > FILTER_FROM && <div className="reader-outline__filter" role="search" aria-label={ui('在目录中查找')}>
      <Icon name="search" size={16} className="reader-find__icon" />
      <input type="search" className="reader-outline__filter-input" value={query} autoComplete="off" spellCheck={false} placeholder={ui('在目录中查找')} aria-label={ui('在目录中查找')}
        onChange={event => setQuery(event.target.value)} onKeyDown={onFilterKey} />
    </div>}
    <div className="reader-outline__scroll" ref={list}>
      {items.length === 0 && <p className="reader-outline__empty">{ui('没有解析出标题')}</p>}
      {items.length > 0 && filtering && rows.length === 0 && <p className="reader-outline__empty" role="status">{ui('没有找到')}</p>}
      {items.length > 0 && !filtering && narrowed && rows.length === 0 && <p className="reader-outline__empty" role="status">{ui('当前筛选下没有目录项')}</p>}
      <ol>
        {rows.map(item => {
          const label = labelOf(item), open = expanded.has(item.id), foldable = !filtering && !narrowed && item.children > 0, here = coverage?.entries.get(item.id);
          return <li key={item.id} data-depth={filtering ? 0 : Math.min(item.depth || 0, 4)} data-minor={item.minor || undefined}>
            {foldable
              ? <DisclosureToggle className="reader-outline__twisty" open={open}
                label={open ? uiFormat('收起「{0}」', [name(item) || ui('此节')]) : uiFormat('展开「{0}」', [name(item) || ui('此节')])} onToggle={() => toggle(item)} />
              : <span className="reader-outline__twisty reader-outline__twisty--none" aria-hidden="true" />}
            <Button ref={rowLinkRef(item.id)} variant="surface" className="reader-outline__link" aria-current={item.id === current ? 'location' : undefined}
              title={[name(item), filtering && item.trail?.length ? item.trail.join(' › ') : ''].filter(Boolean).join('\n')} onClick={() => onJump(item)}>
              {label && <span className="reader-outline__label">{label}</span>}
              {item.title && <span className="reader-outline__title"><MathText text={item.title} /></span>}
              {filtering && item.trail?.length > 0 && <small className="reader-outline__trail">{item.trail.at(-1)}</small>}
            </Button>
            {(() => {
              const markId = reads?.marks ? reads.marks.get(item.id) : (item.kind === 'chapter' ? item.id : null);
              if (!markId || !reads?.read.has(markId)) return null;
              const weak = meters?.get(item.id)?.weak || 0;
              const readLabel = weak > 0
                ? uiFormat('已读：{0}（还有 {1} 道待巩固题）。点一下标为未读', [name(item) || ui('此节'), weak])
                : uiFormat('已读：{0}。点一下标为未读', [name(item) || ui('此节')]);
              return <Tooltip layer content={readLabel}>
                <IconButton icon="check" size="sm" className="reader-outline__read" data-chapter-read={markId}
                  data-read-weak={weak > 0 ? 'true' : undefined} label={readLabel} onClick={event => {
                    const target = rowLinkRef(item.id).current || event.currentTarget?.closest?.('li')?.querySelector?.('.reader-outline__link');
                    target?.focus?.({ preventScroll: true });
                    setPendingFocusId(item.id);
                    reads.onUnread(markId);
                  }} />
              </Tooltip>;
            })()}
            {/* 覆盖 of this entry: a square mark for a section, the count of the sections below for a part; a different shape from the mastery ring. */}
            {coverage && <span className="reader-outline__cov">{here?.own ? <CoverageMark state={here.own.state} reason={here.own.reason} recorded={coverageTotals?.recorded !== false} title={name(item)} size={12} />
              : here?.leaves ? <Tooltip layer placement="left-start" content={joinMeta([rangeCoverageText(here, coverageTotals?.units), here.plannedFailed > 0 && plannedFailedText(here.plannedFailed),
                here.neverPlanned > 0 && neverPlannedText(here.neverPlanned, coverageTotals?.recorded !== false)])}>
                <span className="reader-outline__cov-count" data-coverage-parent>{`${here.covered}/${here.leaves}`}</span></Tooltip> : null}</span>}
            {/* 资料掌握度 of this entry (and what is below it); present only when the document has questions at all. */}
            {meters && <span className="reader-outline__meter" data-upgraded={upgradedIds?.has?.(item.id) ? 'true' : undefined}><MasteryMark summary={meters.get(item.id) ?? null} title={name(item)} size={13} focusable={false} /></span>}
          </li>;
        })}
      </ol>
    </div>
    {footer && <div className="reader-outline__foot">{footer}</div>}
  </nav>;
});

export default OutlinePanel;
