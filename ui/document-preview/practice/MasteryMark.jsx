import Tooltip from '../../components/Tooltip.jsx';
import React, { useId, useState } from 'react';
import { uiFormat } from '../../i18n.js';
import { useInjectCss } from '../../shared.js';
import { markLabel, masteryText } from './mastery-copy.js';
import css from './practice.css';

/* The mastery of some pages as a small mark. The state is carried by the SHAPE as well as the colour (dashed ring: no
   questions yet · ring: not started · quarter · half · filled with a tick), so it reads without colour; the words are in
   the accessible name and the tooltip. */
const RING = <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />;
const SHAPES = {
  none: <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 2.6" />,
  unlearned: RING,
  learning: <>{RING}<path d="M8 8V2.8A5.2 5.2 0 0 1 13.2 8z" fill="currentColor" /></>,
  familiar: <>{RING}<path d="M8 2.8A5.2 5.2 0 0 1 8 13.2z" fill="currentColor" /></>,
  mastered: <><circle cx="8" cy="8" r="6.6" fill="currentColor" /><path d="m5.1 8.2 2 2 3.8-4.1" fill="none" stroke="var(--mastery-ink)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></>,
};

/** A mark inside a row button or disclosure follows that control's keyboard focus. */
export function useMasteryOwner() {
  const id = useId();
  const [focused, setFocused] = useState(false);
  return {
    control: { 'aria-describedby': id, onFocus: event => setFocused(event.currentTarget.matches(':focus-visible')), onBlur: () => setFocused(false) },
    tooltip: { id, forceOpen: focused },
  };
}

/** `summary` from lib/material-summary.js (null: no questions); `title` names what it is the mastery of ("第 3 页"). A mark with no `owner` takes keyboard focus to show
   its tooltip, unless `focusable` is false: a mark repeated down a list (an outline row, a document row) is read from the row, not worth a Tab stop of its own. */
export function MasteryMark({ summary, title = '', size = 14, className = '', owner, focusable = true }) {
  useInjectCss(css, 'study-reading-loop');
  const state = summary?.total ? summary.state : 'none', label = markLabel(title, summary);
  return <Tooltip layer content={label} {...owner}><span className={`mastery-mark ${className}`.trim()} data-state={state} role="img" aria-label={label} tabIndex={owner || !focusable ? undefined : 0}>
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false">{SHAPES[state] || SHAPES.none}</svg>
  </span></Tooltip>;
}

/** The mark with its words: "掌握 62% · 12 题", "还没发布 · 草稿里有 3 题" or "还没出题". Drafts beside published questions are in the mark's name and tooltip (markLabel), so a row never grows. */
export function MasteryLine({ summary, title = '', className = '', owner, focusable = true }) {
  useInjectCss(css, 'study-reading-loop');
  const state = summary?.total ? summary.state : 'none';
  return <span className={`mastery-line ${className}`.trim()} data-state={state}>
    <MasteryMark summary={summary} title={title} owner={owner} focusable={focusable} />
    <span className="mastery-line__text">{masteryText(summary)}{summary?.inactive > 0 && ` · ${uiFormat('含 {0} 道未激活课程的题', [summary.inactive])}`}</span>
  </span>;
}
