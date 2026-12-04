import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ui, uiFormat } from './i18n.js';
import { Button, Chip, TextInput } from './components/index.js';
import { addTopics, removeTopic, splitTopics } from './course-topics.js';
import { useInjectCss } from './shared.js';
import css from './topic-chips.css';

/**
 * A course's focus topics as chips: each can be removed, a box adds more (Enter, the button or leaving the box; several at once with ; or a new line), and the learner's
 * weakest topics are offered under them as suggestions that are only added when clicked. `value` is the topics as one text ("a; b"), as the course panel keeps it; `onChange`
 * gets the new text. `suggestions` is [{ topic, weak }] (generate.weakTopics).
 */
export default function TopicChips({ value, onChange, suggestions = [], disabled = false, id, 'aria-describedby': describedBy }) {
  useInjectCss(css, 'study-topic-chips');
  const [draft, setDraft] = useState('');
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const pendingFocusRef = useRef(null);
  const rafRef = useRef(0);
  const topics = splitTopics(value), have = new Set(topics);
  const offered = suggestions.filter(item => item?.topic && !have.has(item.topic));
  const cancelPendingRaf = useCallback(() => {
    if (rafRef.current && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = 0;
  }, []);
  useEffect(() => cancelPendingRaf, [cancelPendingRaf]);
  const scheduleFocus = useCallback((fn) => {
    cancelPendingRaf();
    if (typeof requestAnimationFrame === 'function') {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        fn();
      });
    } else {
      fn();
    }
  }, [cancelPendingRaf]);
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    scheduleFocus(() => {
      const buttons = topics.length > 0 ? listRef.current?.querySelectorAll?.('.sh-chip__remove') : null;
      const target = pending.index >= 0 && buttons?.length
        ? buttons[Math.min(pending.index, buttons.length - 1)]
        : inputRef.current;
      (target || inputRef.current)?.focus?.();
    });
  }, [value, topics.length, scheduleFocus]);
  const commit = () => { if (draft.trim()) onChange(addTopics(value, draft)); setDraft(''); };
  const handleRemove = (topic, index) => {
    pendingFocusRef.current = { index: topics.length <= 1 ? -1 : Math.min(index, topics.length - 2) };
    onChange(removeTopic(value, topic));
  };
  return (
    <div className="topic-field">
      {topics.length > 0 && <ul ref={listRef} className="topic-field__list" aria-label={ui('重点知识点')}>
        {topics.map((topic, index) => <li key={topic}><Chip removeLabel={uiFormat('删除「{0}」', [topic])} onRemove={disabled ? undefined : () => handleRemove(topic, index)}>{topic}</Chip></li>)}
      </ul>}
      <div className="topic-field__add">
        <TextInput ref={inputRef} id={id} aria-describedby={describedBy} className="topic-field__input" aria-label={id ? undefined : ui('添加重点知识点')} value={draft} disabled={disabled} maxLength={200} placeholder={ui('输入一个知识点，按回车添加；例如 迁移策略')}
          onChange={event => setDraft(event.target.value)} onBlur={commit}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing) { event.preventDefault(); commit(); } }} />
        <Button size="sm" variant="secondary" disabled={disabled || !draft.trim()} onClick={commit}>{ui('添加')}</Button>
      </div>
      {offered.length > 0 && <div className="topic-field__suggest">
        <small className="muted">{ui('建议：这些是你答错最多的知识点，点一下才会加入')}</small>
        <ul className="topic-field__list" aria-label={ui('建议的知识点')}>
          {offered.map(item => <li key={item.topic}><Chip size="sm" icon="plus" disabled={disabled} onClick={() => onChange(addTopics(value, item.topic))}>{item.topic}</Chip></li>)}
        </ul>
      </div>}
    </div>
  );
}
