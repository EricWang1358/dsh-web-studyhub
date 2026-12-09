import { ui, uiFormat } from '../i18n.js';
import React, { useLayoutEffect, useRef, useState } from 'react';
import Markdown from '../Markdown.jsx';
import { Button, Icon, Menu, Tooltip } from '../components/index.js';
import { checklistProgress, dueState, labelHue } from '../../lib/contracts/board.js';
import { boardColumnLabel, dueText, dueTitle, studyRefLabel } from './meta.js';

/* A note is clamped to three lines; the expand button only exists when there
   is something more to show. Before the first measurement a lines/length
   guess decides, so server rendering and the first paint agree. */
const guessLong = (note) => note.length > 140 || note.split('\n').filter(Boolean).length > 3;

function Note({ note }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(() => guessLong(note));
  const box = useRef(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || open) return;
    setLong(element.scrollHeight > element.clientHeight + 1);
  }, [note, open]);
  return (
    <div className="board-card__notewrap">
      <div ref={box} className="board-card__note" data-collapsed={open ? 'false' : 'true'}><Markdown text={note} /></div>
      {(long || open) && <Button variant="link" size="sm" className="board-card__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? ui('收起') : ui('展开')}</Button>}
    </div>
  );
}

/** The ⋯ menu entries for a card; ids are `to:<columnId>` or an action name. */
export function cardMenuItems({ column, columns, index, count, extraItems = [] }) {
  const others = columns.filter((entry) => entry.id !== column.id);
  return [
    ...(others.length ? [{ heading: true, label: ui('移到') }, ...others.map((entry) => ({ id: `to:${entry.id}`, label: boardColumnLabel(entry), icon: 'move' }))] : []),
    { heading: true, label: ui('排序') },
    { id: 'up', label: ui('上移'), icon: 'arrow-up', disabled: index <= 0 },
    { id: 'down', label: ui('下移'), icon: 'arrow-down', disabled: index >= count - 1 },
    { heading: true, label: ui('卡片') },
    ...extraItems,
    { id: 'edit', label: ui('编辑'), icon: 'edit' },
    { id: 'archive', label: ui('归档'), icon: 'archive' },
    { id: 'delete', label: ui('删除'), icon: 'trash', danger: true },
  ];
}

/**
 * One calm card. The done circle, title, ⋯ menu and (optionally) the origin and
 * study link are the only controls; moving is in the menu, by drag, or from the
 * keyboard (Alt+arrows). `articleProps` carries the drag handlers.
 */
export default function BoardCard({ card, column, columns, index, count, today, library, readOnly = false, hasDone = true, dragging = false,
  menuOpen = false, extraItems = [], todayMeta = null, timerActive = false, onStartTimer = null, onToggleDone, onEdit, onAction, onOrigin, onStudyRef, articleProps = {},
  articleRef = null, dragHandleRef = null, showDragHandle = false }) {
  const done = !!column.done;
  const state = dueState(card.due, today, done);
  const progress = checklistProgress(card);
  const link = card.studyRef ? studyRefLabel(card.studyRef, library) : null;
  const origin = card.origin?.workspaceTitle || card.origin?.workspace || '';
  const visibleLabels = todayMeta && card.learningTask
    ? (card.labels || []).filter((label) => label !== '学习计划')
    : (card.labels || []);
  const sourceLabel = todayMeta
    ? (todayMeta.source === 'mistake' ? ui('错题') : todayMeta.source === 'plan' ? ui('备考计划') : ui('自己加的'))
    : '';
  const showMinutes = Boolean(todayMeta && Number.isInteger(todayMeta.minutes) && todayMeta.minutes > 0);
  const actualMinutes = todayMeta?.actualMinutes;
  const showActual = Number.isInteger(actualMinutes) && actualMinutes > 0;
  const showStartTimer = Boolean(todayMeta && !done && onStartTimer);
  const key = (event) => {
    if (readOnly) return;
    if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onEdit(card); return; }
    if (!event.altKey) return;
    const action = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[event.key];
    if (action) { event.preventDefault(); onAction(action, card); }
  };
  return (
    <article ref={articleRef} className={`board-card${done ? ' is-done' : ''}${dragging ? ' is-dragging' : ''}${timerActive ? ' is-timing' : ''}`} tabIndex={0} data-card-id={card.id}
      draggable={!readOnly} onKeyDown={key} aria-label={card.title} {...articleProps}>
      <div className="board-card__head">
        {!readOnly && showDragHandle && (
          <span ref={dragHandleRef} className="board-card__handle" data-drag-handle="true" aria-label={uiFormat('拖动卡片：{0}', [card.title])}>
            <Icon name="move" size={14} />
          </span>
        )}
        {hasDone && <Button variant="surface" role="checkbox" aria-checked={done} className="board-check" disabled={readOnly}
          aria-label={uiFormat(done ? '标记为未完成：{0}' : '标记完成：{0}', [card.title])} onClick={() => onToggleDone(card)}>
          <Icon name="check" size={14} strokeWidth={2.4} />
        </Button>}
        <Button variant="surface" tabIndex={-1} className="board-card__title" disabled={readOnly} onClick={() => onEdit(card)} title={card.title}>{card.title}</Button>
        {!readOnly && <Menu label={uiFormat('更多操作：{0}', [card.title])} items={cardMenuItems({ column, columns, index, count, extraItems })} defaultOpen={menuOpen}
          className="board-card__menu" onSelect={(id) => onAction(id, card)} />}
      </div>
      {card.note && <Note note={card.note} />}
      {(!!todayMeta || !!visibleLabels.length || state || progress.total > 0 || showActual || showStartTimer) && <div className="board-card__chips">
        {todayMeta && <span className="board-chip board-source" data-source={todayMeta.source}>{sourceLabel}</span>}
        {showMinutes && <span className="board-duration">{uiFormat('约 {0} 分钟', [todayMeta.minutes])}</span>}
        {showActual && <span className="board-duration board-duration--actual">{uiFormat('实际 {0} 分钟', [actualMinutes])}</span>}
        {visibleLabels.map((label) => <span key={label} className={`board-chip board-hue-${labelHue(label)}`}>{label}</span>)}
        {state && <Tooltip content={dueTitle(card.due, state.kind === 'done' ? null : state)}>
          <span className={`board-due is-${state.kind}`} tabIndex={0}><Icon className="sh-icon--inline" name="calendar" />{state.kind === 'done' ? card.due : dueText(state)}</span>
        </Tooltip>}
        {progress.total > 0 && <Tooltip layer content={uiFormat('清单 {0}/{1}', [progress.done, progress.total])}>
          <span className={`board-progress${progress.done === progress.total ? ' is-complete' : ''}`} tabIndex={0}><Icon className="sh-icon--inline" name="checklist" />{progress.done}/{progress.total}</span>
        </Tooltip>}
        {showStartTimer && (
          <Button
            variant="quiet"
            size="sm"
            icon={timerActive ? 'clock' : 'play'}
            className="board-card__focus-btn"
            disabled={readOnly}
            aria-label={uiFormat(timerActive ? '查看专注计时：{0}' : '开始专注：{0}', [card.title])}
            onClick={() => onStartTimer(card)}
          >
            {timerActive ? ui('专注中') : ui('开始专注')}
          </Button>
        )}
      </div>}
      {(origin || link) && <div className="board-meta">
        {origin && (onOrigin && card.origin?.workspace
          ? <Button variant="surface" className="board-meta__item board-meta__btn" title={card.origin.workspace} onClick={() => onOrigin(card.origin.workspace)}><Icon className="sh-icon--inline" name="folder" /><span>{origin}</span></Button>
          : card.origin?.workspace
            ? <Tooltip layer content={card.origin.workspace}><span className="board-meta__item" tabIndex={0}><Icon className="sh-icon--inline" name="folder" /><span>{origin}</span></span></Tooltip>
            : <span className="board-meta__item"><Icon className="sh-icon--inline" name="folder" /><span>{origin}</span></span>)}
        {link && (onStudyRef
          ? <Button variant="surface" className="board-meta__item board-meta__btn" title={card.studyRef.root} onClick={() => onStudyRef(card.studyRef)}><Icon className="sh-icon--inline" name="link" /><span>{link.text}</span></Button>
          : card.studyRef?.root
            ? <Tooltip layer content={card.studyRef.root}><span className="board-meta__item" tabIndex={0}><Icon className="sh-icon--inline" name="link" /><span>{link.text}</span></span></Tooltip>
            : <span className="board-meta__item"><Icon className="sh-icon--inline" name="link" /><span>{link.text}</span></span>)}
      </div>}
    </article>
  );
}
