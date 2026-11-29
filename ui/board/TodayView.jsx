import { useTimerCompletion } from './use-timer-completion.js';
import React, { useMemo, useRef, useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { joinMeta } from '../format.js';
import { Button, Icon, SegmentedControl } from '../components/index.js';
import {
  TODAY_LANES, cardActualMinutes, cardTodaySource, isMeaningfulTitle, locateCard, selectTodayBoard, selectTodayMemos, selectTodayTimeLog, splitMemoDraft, todayBudgetMinutes,
} from '../../lib/board-model.js';
import { useAppearance } from '../use-appearance.js';
import BoardCard from './Card.jsx';
import TodayFocusStrip from './TodayFocusStrip.jsx';
import TodayMemos from './TodayMemos.jsx';
import TodayTimer, { TodayTimerBar } from './TodayTimer.jsx';
import TodayUpcomingPlan from './TodayUpcomingPlan.jsx';
import { selectTodayUpcomingPlan } from './today-upcoming-plan.js';
import { formatTodayHeading, todayPlanLine } from './today-header.js';
import { useTodayCoursePlan } from './use-today-course-plan.js';

export default function TodayView({
  board, today, library, readOnly = false, hasDone = true, dailyPlan = null, dailyTaskIds,
  dailyBudgetMinutes, planAnswer, focusedMinutes = null, nowMs, minimal: minimalProp,
  onToggleDone, onEdit, onAction, onTodayAction, onMoveToday, onQuickAdd, onScheduleToday, onOrigin, onStudyRef,
  onStartTimer, onStartFreeFocus, onStartBreak, onPauseTimer, onResumeTimer, onCancelTimer, onCompleteTimer, onSaveTimerPrefs, getSelfCheck,
  onAddTimeLog, onEditTimeLog, onRemoveTimeLog,
  onAddMemo, onEditMemo, onArchiveMemo, onDeleteMemo, onOpenPlan, onPracticeScope,
}) {
  const [appearance] = useAppearance();
  const minimal = minimalProp ?? (appearance.minimal === 'on');
  const effectivePlan = useTodayCoursePlan(library, today, planAnswer);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickKind, setQuickKind] = useState('task');
  const [adding, setAdding] = useState(false);
  const [laneTitles, setLaneTitles] = useState({ am: '', pm: '' });
  const [addingLane, setAddingLane] = useState('');
  const [drag, setDrag] = useState(null);
  const [drop, setDrop] = useState(null);
  const [timerFullscreen, setTimerFullscreen] = useState(false);
  const timerCompletion = useTimerCompletion({ board, onComplete: onCompleteTimer, getSelfCheck });
  const dragRef = useRef(null);
  const dropRef = useRef(null);
  const quickInputRef = useRef(null);
  const amInputRef = useRef(null);
  const pmInputRef = useRef(null);
  const backlogRef = useRef(null);

  const { open, done, unscheduled, lanes } = useMemo(
    () => selectTodayBoard(board, { today, dailyTaskIds, budgetMinutes: dailyBudgetMinutes }),
    [board, today, dailyTaskIds, dailyBudgetMinutes],
  );
  const resolvedBudgetMinutes = useMemo(
    () => todayBudgetMinutes(board, today, dailyBudgetMinutes),
    [board, today, dailyBudgetMinutes],
  );
  const columns = useMemo(
    () => board.columns.map((entry) => ({ id: entry.id, title: entry.title, done: entry.done })),
    [board.columns],
  );
  const todayLog = useMemo(
    () => selectTodayTimeLog(board, today),
    [board, today],
  );
  const effectiveFocusedMinutes = focusedMinutes !== null && focusedMinutes !== undefined
    ? focusedMinutes
    : (todayLog.totalMinutes > 0 ? todayLog.totalMinutes : null);
  const todayCardsForLog = useMemo(() => [...open, ...done], [open, done]);
  const todayMemos = useMemo(
    () => (minimal ? selectTodayMemos(board, { today }) : []),
    [minimal, board, today],
  );
  const upcomingPlan = useMemo(
    () => (minimal ? selectTodayUpcomingPlan({ library, planAnswer: effectivePlan }) : null),
    [minimal, library, effectivePlan],
  );
  const showUpcomingMinimal = Boolean(upcomingPlan?.visible && upcomingPlan.kind === 'plan');
  const heading = formatTodayHeading(today);
  const planLine = todayPlanLine(library, today);
  const todayEmpty = open.length === 0 && done.length === 0;
  const allDoneToday = open.length === 0 && done.length > 0;
  const canAdd = !readOnly && board.columns.length > 0;

  const handleCardTimer = (card) => {
    if (board.timer?.mode === 'work' && board.timer?.cardId === card.id) {
      setTimerFullscreen(true);
      return;
    }
    onStartTimer?.(card);
  };

  const quickMemoDraft = quickKind === 'memo' ? splitMemoDraft(quickTitle) : null;
  const quickValid = quickMemoDraft ? isMeaningfulTitle(quickMemoDraft.title) : isMeaningfulTitle(quickTitle);

  const submitQuick = async (event) => {
    event.preventDefault();
    const trimmed = quickTitle.trim();
    if (!canAdd || adding || !quickValid) return;
    setAdding(true);
    const ok = quickKind === 'memo' && onAddMemo
      ? await onAddMemo({ ...splitMemoDraft(trimmed), plannedDate: '' })
      : await onQuickAdd(trimmed, 'am');
    setAdding(false);
    if (ok) setQuickTitle('');
  };

  const submitLaneAdd = async (event, laneId) => {
    event.preventDefault();
    const trimmed = (laneTitles[laneId] || '').trim();
    if (!canAdd || addingLane || !isMeaningfulTitle(trimmed)) return;
    setAddingLane(laneId);
    const ok = await onQuickAdd(trimmed, laneId);
    setAddingLane('');
    if (ok) setLaneTitles((prev) => ({ ...prev, [laneId]: '' }));
  };

  const focusPlanEntry = () => {
    const firstPick = backlogRef.current?.querySelector('button:not(:disabled)');
    if (firstPick) {
      firstPick.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      firstPick.focus();
      return;
    }
    (amInputRef.current || quickInputRef.current)?.focus();
  };

  const clearDragState = () => {
    dragRef.current = null;
    dropRef.current = null;
    setDrag(null);
    setDrop(null);
  };

  const aimLane = (event, laneId, slot) => {
    if (readOnly) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (!dropRef.current || dropRef.current.lane !== laneId || dropRef.current.slot !== slot) {
      const nextDrop = { lane: laneId, slot };
      dropRef.current = nextDrop;
      setDrop(nextDrop);
    }
  };

  const finishDrop = (event, laneId, laneCardsLength) => {
    event.preventDefault();
    event.stopPropagation();
    const id = event.dataTransfer.getData('application/x-study-board-card') || dragRef.current?.id || drag?.id;
    let targetSlot = dropRef.current?.lane === laneId ? dropRef.current.slot : undefined;
    if (targetSlot === undefined) {
      const cards = [...event.currentTarget.querySelectorAll('.board-today__lane-cards > .board-card')];
      targetSlot = cards.length || laneCardsLength;
      for (let at = 0; at < cards.length; at += 1) {
        const box = cards[at].getBoundingClientRect();
        if (event.clientY < box.top + box.height / 2) {
          targetSlot = at;
          break;
        }
      }
    }
    clearDragState();
    if (!id || !board.cards[id] || readOnly) return;
    if (onMoveToday) onMoveToday(id, laneId, targetSlot);
    else onScheduleToday?.(board.cards[id]);
  };

  const laneOfCard = (cardId) => (lanes.pm.cards.some((entry) => entry.id === cardId) ? 'pm' : 'am');

  const finishDailyDrop = (event, openCount) => {
    event.preventDefault();
    event.stopPropagation();
    const id = event.dataTransfer.getData('application/x-study-board-card') || dragRef.current?.id || drag?.id;
    let targetSlot = dropRef.current?.lane === 'daily' ? dropRef.current.slot : undefined;
    if (targetSlot === undefined) {
      const cards = [...event.currentTarget.querySelectorAll('.board-today__daily-cards > .board-card')];
      targetSlot = cards.length || openCount;
      for (let at = 0; at < cards.length; at += 1) {
        const box = cards[at].getBoundingClientRect();
        if (event.clientY < box.top + box.height / 2) {
          targetSlot = at;
          break;
        }
      }
    }
    clearDragState();
    if (!id || !board.cards[id] || readOnly) return;
    const isOpen = open.some((entry) => entry.id === id);
    if (!isOpen) {
      onScheduleToday?.(board.cards[id]);
      return;
    }
    if (!onMoveToday) return;
    // Keep underlying slot intact so turning minimal mode off restores AM/PM lanes without loss.
    const cardLane = laneOfCard(id);
    const laneSlot = cardLane === 'pm'
      ? Math.max(0, targetSlot - lanes.am.cards.length)
      : Math.min(targetSlot, lanes.am.cards.length);
    onMoveToday(id, cardLane, laneSlot);
  };

  const renderLaneCard = (card, laneId, slotIndex, laneCount) => {
    const place = locateCard(board, card.id);
    const column = board.columns.find((entry) => entry.id === place?.column) || board.columns[0];
    const extraItems = [
      ...(!minimal ? [{ id: laneId === 'am' ? 'slot:pm' : 'slot:am', label: laneId === 'am' ? ui('移到下午') : ui('移到上午'), icon: 'move' }] : []),
      ...(card.plannedDate === today ? [{ id: 'unplan-today', label: ui('移出今天'), icon: 'close' }] : []),
    ];
    const timerActive = board.timer?.mode === 'work' && board.timer?.cardId === card.id;
    return (
      <BoardCard
        key={card.id}
        card={card}
        column={column}
        columns={columns}
        index={slotIndex}
        count={laneCount}
        today={today}
        library={library}
        readOnly={readOnly}
        hasDone={hasDone}
        dragging={drag?.id === card.id}
        todayMeta={{
          source: cardTodaySource(card),
          minutes: card.learningTask?.minutes,
          actualMinutes: cardActualMinutes(card),
        }}
        timerActive={timerActive}
        onStartTimer={minimal ? null : (onStartTimer ? handleCardTimer : null)}
        extraItems={extraItems}
        onToggleDone={onToggleDone}
        onEdit={onEdit}
        onAction={(action, target) => {
          if (minimal && (action === 'left' || action === 'right')) return;
          if (onTodayAction) onTodayAction(action, target, laneId);
          else onAction(action, target);
        }}
        onOrigin={onOrigin}
        onStudyRef={onStudyRef}
        articleProps={{
          onDragStart: (event) => {
            event.dataTransfer.setData('application/x-study-board-card', card.id);
            event.dataTransfer.effectAllowed = 'move';
            const nextDrag = { id: card.id, lane: laneId };
            dragRef.current = nextDrag;
            setDrag(nextDrag);
          },
          onDragEnd: clearDragState,
        }}
      />
    );
  };

  const renderDoneCard = (card) => {
    const place = locateCard(board, card.id);
    const column = board.columns.find((entry) => entry.id === place?.column) || board.columns[0];
    return (
      <BoardCard
        key={card.id}
        card={card}
        column={column}
        columns={columns}
        index={place?.index ?? 0}
        count={column?.cardIds.length ?? 1}
        today={today}
        library={library}
        readOnly={readOnly}
        hasDone={hasDone}
        todayMeta={{
          source: cardTodaySource(card),
          minutes: card.learningTask?.minutes,
          actualMinutes: cardActualMinutes(card),
        }}
        onToggleDone={onToggleDone}
        onEdit={onEdit}
        onAction={onAction}
        onOrigin={onOrigin}
        onStudyRef={onStudyRef}
      />
    );
  };

  return (
    <div className="board-today" data-today-date={today} data-minimal={minimal ? 'on' : undefined}>
      <header className="board-today__head" data-tour="board-today-head">
        <div className="board-today__titles">
          <h2 className="board-today__date">{heading}</h2>
          {planLine && <p className="board-today__plan">{planLine}</p>}
        </div>
        <form className="board-today__quick" onSubmit={submitQuick}>
          {onAddMemo && (
            <SegmentedControl
              size="xs"
              className="board-today__quick-kind"
              label={ui('记一条类型')}
              value={quickKind}
              disabled={!canAdd || adding}
              options={[
                { value: 'task', label: ui('待办') },
                { value: 'memo', label: ui('备忘') },
              ]}
              onChange={(next) => {
                setQuickKind(next);
                requestAnimationFrame(() => quickInputRef.current?.focus());
              }}
            />
          )}
          <input
            ref={quickInputRef}
            className="board-input board-today__quick-input"
            value={quickTitle}
            maxLength={quickKind === 'memo' ? 2000 : 500}
            disabled={!canAdd || adding}
            placeholder={quickKind === 'memo' ? ui('写下你的想法…') : ui('记一条今天要做的事…')}
            aria-label={ui('记一条')}
            onChange={(event) => setQuickTitle(event.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            icon="plus"
            busy={adding}
            disabled={!canAdd || adding || !quickValid}
          >
            {ui('记一条')}
          </Button>
        </form>
      </header>

      <TodayFocusStrip
        library={library}
        today={today}
        budgetMinutes={resolvedBudgetMinutes}
        planAnswer={effectivePlan}
        focusedMinutes={effectiveFocusedMinutes}
        onPracticeScope={onPracticeScope}
      />

      <div className="board-today__workspace">
        <div className="board-today__main">
          {dailyPlan && <div className="board-today__daily">{dailyPlan}</div>}

          <section
            className={`board-today__list${minimal && drop?.lane === 'daily' && open.length === 0 ? ' is-over' : ''}`}
            aria-label={ui('今日')}
            onDragOver={minimal ? (event) => aimLane(event, 'daily', open.length) : undefined}
            onDragLeave={minimal ? (event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                dropRef.current = null;
                setDrop(null);
              }
            } : undefined}
            onDrop={minimal ? (event) => finishDailyDrop(event, open.length) : undefined}
          >
            {todayEmpty && (
              <div className="board-today__empty">
                <p className="board-today__empty-text">{ui('今天还没有排事。')}</p>
                <Button variant="secondary" size="sm" icon="plus" disabled={!canAdd} onClick={focusPlanEntry}>
                  {ui('排今天')}
                </Button>
              </div>
            )}

            {allDoneToday && (
              <div className="board-today__complete" role="status" data-testid="board-today-complete">
                <span className="board-today__complete-mark" aria-hidden="true">
                  <Icon className="sh-icon--inline" name="check" />
                </span>
                <p className="board-today__complete-copy">
                  <strong>{ui('今日排程已全部完成')}</strong>
                  <span>{uiFormat('已完成 {0} 项任务，可安心休息或在下方补充新安排。', [done.length])}</span>
                </p>
              </div>
            )}

            {minimal ? (
              open.length > 0 && (
                <div
                  className={`board-today__cards board-today__daily-cards${drop?.lane === 'daily' ? ' is-over' : ''}`}
                  data-testid="board-today-daily"
                  onDragOver={(event) => {
                    const cards = [...event.currentTarget.querySelectorAll(':scope > .board-card')];
                    let slot = cards.length;
                    for (let at = 0; at < cards.length; at += 1) {
                      const box = cards[at].getBoundingClientRect();
                      if (event.clientY < box.top + box.height / 2) {
                        slot = at;
                        break;
                      }
                    }
                    aimLane(event, 'daily', slot);
                    event.stopPropagation();
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) {
                      dropRef.current = null;
                      setDrop(null);
                    }
                  }}
                  onDrop={(event) => finishDailyDrop(event, open.length)}
                >
                  {open.map((card, openIndex) => {
                    const cardLane = laneOfCard(card.id);
                    const laneCards = lanes[cardLane].cards;
                    const slotIndex = laneCards.findIndex((entry) => entry.id === card.id);
                    const currentIds = open.map((entry) => entry.id);
                    const showDailyLine = (slot) => drop?.lane === 'daily' && drop.slot === slot && !(
                      drag && currentIds.includes(drag.id) &&
                      [currentIds.indexOf(drag.id), currentIds.indexOf(drag.id) + 1].includes(slot)
                    );
                    return (
                      <React.Fragment key={card.id}>
                        {showDailyLine(openIndex) && <div className="board-drop-line" aria-hidden="true" />}
                        {renderLaneCard(card, cardLane, slotIndex, laneCards.length)}
                      </React.Fragment>
                    );
                  })}
                  {drop?.lane === 'daily' && drop.slot === open.length && !(
                    drag && open.some((entry) => entry.id === drag.id) &&
                    [open.length - 1, open.length].includes(open.findIndex((entry) => entry.id === drag.id))
                  ) && <div className="board-drop-line" aria-hidden="true" />}
                </div>
              )
            ) : (
              <div className="board-today__lanes">
              {TODAY_LANES.map((laneId) => {
                const lane = lanes[laneId];
                const laneTitle = laneId === 'pm' ? ui('下午') : ui('上午');
                const countLabel = lane.count === 1 ? ui('1 项') : uiFormat('{0} 项', [lane.count]);
                const laneMeta = joinMeta([countLabel, uiFormat('约 {0} 分钟', [lane.minutes])]);
                const dropHere = drop?.lane === laneId;
                const currentIds = lane.cards.map((entry) => entry.id);
                const showLine = (slot) => dropHere && drop.slot === slot && !(
                  drag && currentIds.includes(drag.id) &&
                  [currentIds.indexOf(drag.id), currentIds.indexOf(drag.id) + 1].includes(slot)
                );
                return (
                  <section
                    key={laneId}
                    className={`board-today__lane${dropHere ? ' is-over' : ''}`}
                    data-lane={laneId}
                    aria-label={laneTitle}
                    onDragOver={(event) => aimLane(event, laneId, lane.cards.length)}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget)) {
                        dropRef.current = null;
                        setDrop(null);
                      }
                    }}
                    onDrop={(event) => finishDrop(event, laneId, lane.cards.length)}
                  >
                    <header className="board-today__lane-head">
                      <h3 className="board-today__lane-title">{laneTitle}</h3>
                      <span className="board-today__lane-meta">{laneMeta}</span>
                    </header>
                    <div
                      className="board-today__lane-cards"
                      onDragOver={(event) => {
                        const cards = [...event.currentTarget.querySelectorAll(':scope > .board-card')];
                        let slot = cards.length;
                        for (let at = 0; at < cards.length; at += 1) {
                          const box = cards[at].getBoundingClientRect();
                          if (event.clientY < box.top + box.height / 2) {
                            slot = at;
                            break;
                          }
                        }
                        aimLane(event, laneId, slot);
                        event.stopPropagation();
                      }}
                    >
                      {lane.cards.map((card, slotIndex) => (
                        <React.Fragment key={card.id}>
                          {showLine(slotIndex) && <div className="board-drop-line" aria-hidden="true" />}
                          {renderLaneCard(card, laneId, slotIndex, lane.cards.length)}
                        </React.Fragment>
                      ))}
                      {showLine(lane.cards.length) && <div className="board-drop-line" aria-hidden="true" />}
                      {open.length > 0 && lane.cards.length === 0 && (
                        <p className="board-today__lane-empty">{ui('这一段还没有安排，拖卡片到这里或在下面添加。')}</p>
                      )}
                    </div>
                    {!readOnly && (
                      <form className="board-today__lane-add" onSubmit={(event) => submitLaneAdd(event, laneId)}>
                        <input
                          ref={laneId === 'am' ? amInputRef : pmInputRef}
                          className="board-input board-today__lane-input"
                          value={laneTitles[laneId]}
                          maxLength={500}
                          disabled={!canAdd || addingLane === laneId}
                          placeholder={laneId === 'pm' ? ui('加到下午…') : ui('加到上午…')}
                          aria-label={laneId === 'pm' ? ui('加到下午') : ui('加到上午')}
                          onChange={(event) => setLaneTitles((prev) => ({ ...prev, [laneId]: event.target.value }))}
                        />
                        <Button
                          type="submit"
                          variant="quiet"
                          size="sm"
                          busy={addingLane === laneId}
                          disabled={!canAdd || !isMeaningfulTitle(laneTitles[laneId])}
                        >
                          {ui('添加')}
                        </Button>
                      </form>
                    )}
                  </section>
                );
              })}
            </div>
            )}

            {done.length > 0 && (
              <div className="board-today__done" aria-label={ui('今天已完成')}>
                <p className="board-today__subhead">{uiFormat('今天已完成 · {0}', [done.length])}</p>
                <div className="board-today__cards">
                  {done.map(renderDoneCard)}
                </div>
              </div>
            )}
          </section>

          {unscheduled.length > 0 && (
            <section ref={backlogRef} className="board-today__backlog" aria-label={ui('还没排的待办')}>
              <header className="board-today__backlog-head">
                <h3 className="board-today__section-title">{ui('还没排的待办')}</h3>
                <span className="board-count">{unscheduled.length}</span>
              </header>
              <div className="board-today__picks">
                {unscheduled.map((card) => (
                  <Button
                    key={card.id}
                    variant="secondary"
                    size="sm"
                    icon="plus"
                    className={`board-today__pick${drag?.id === card.id ? ' is-dragging' : ''}`}
                    disabled={readOnly}
                    draggable={!readOnly}
                    title={card.title}
                    aria-label={uiFormat('排到今天：{0}', [card.title])}
                    onDragStart={(event) => {
                      event.dataTransfer.setData('application/x-study-board-card', card.id);
                      event.dataTransfer.effectAllowed = 'move';
                      const nextDrag = { id: card.id, lane: null };
                      dragRef.current = nextDrag;
                      setDrag(nextDrag);
                    }}
                    onDragEnd={clearDragState}
                    onClick={() => onScheduleToday(card)}
                  >
                    <span className="board-today__pick-title">{card.title}</span>
                  </Button>
                ))}
              </div>
            </section>
          )}
        </div>

        {minimal ? (
          (todayMemos.length > 0 || showUpcomingMinimal) && (
            <div className="board-today__extras">
              {todayMemos.length > 0 && (
                <TodayMemos
                  board={board}
                  today={today}
                  readOnly={readOnly}
                  onAddMemo={onAddMemo}
                  onEditMemo={onEditMemo}
                  onArchiveMemo={onArchiveMemo}
                  onDeleteMemo={onDeleteMemo}
                />
              )}
              {showUpcomingMinimal && (
                <TodayUpcomingPlan
                  library={library}
                  today={today}
                  planAnswer={effectivePlan}
                  onOpenPlan={onOpenPlan}
                />
              )}
            </div>
          )
        ) : (
          <aside className="board-today__rail" aria-label={ui('专注与记录')}>
            <TodayTimer
              board={board}
              today={today}
              todayCards={todayCardsForLog}
              readOnly={readOnly}
              nowMs={nowMs}
              fullscreen={timerFullscreen}
              onFullscreenChange={setTimerFullscreen}
              onStartFreeFocus={onStartFreeFocus}
              onStartBreak={onStartBreak}
              onPause={onPauseTimer}
              onResume={onResumeTimer}
              onCancel={onCancelTimer}
              {...timerCompletion}
              onSavePrefs={onSaveTimerPrefs}
              onAddLog={onAddTimeLog}
              onEditLog={onEditTimeLog}
              onRemoveLog={onRemoveTimeLog}
            />
            <TodayMemos
              board={board}
              today={today}
              readOnly={readOnly}
              onAddMemo={onAddMemo}
              onEditMemo={onEditMemo}
              onArchiveMemo={onArchiveMemo}
              onDeleteMemo={onDeleteMemo}
            />
            <TodayUpcomingPlan
              library={library}
              today={today}
              planAnswer={effectivePlan}
              onOpenPlan={onOpenPlan}
            />
          </aside>
        )}
      </div>

      {(!minimal || board?.timer || timerCompletion.selfCheck) && (
        <TodayTimerBar
          board={board}
          readOnly={readOnly}
          nowMs={nowMs}
          onPause={onPauseTimer}
          onResume={onResumeTimer}
          onCancel={minimal ? onCancelTimer : undefined}
          onStartBreak={onStartBreak}
          {...timerCompletion}
          onOpenFullscreen={minimal ? undefined : () => setTimerFullscreen(true)}
        />
      )}
    </div>
  );
}
