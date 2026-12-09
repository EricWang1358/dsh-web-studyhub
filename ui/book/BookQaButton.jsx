import React, { useCallback, useState } from 'react';
import { ui, errorMessage } from '../i18n.js';
import { Button, InlineMessage, Switch, Tooltip } from '../components/index.js';
import { useStudy } from '../study-context.jsx';
import { useLiveEffect } from '../use-async.js';
import { bookQaKey } from '../../lib/contracts/book/link.js';
export { hasCourseBook } from './qa-auto.js';

/* 「加入复习全书」 (M3, docs/plans/review-book.md) on a follow-up of a question: one button, the same on the practice page and in a point's 本节问答. It
   calls book.qa.add / book.qa.remove (lib/course-book-qa.js); the card keeps its follow-up either way. Added, it reads 已加入 · 撤回. */

/** What the books hold, with add and remove actions for exact card references. */
export function useBookQa() {
  const { call } = useStudy();
  const [state, setState] = useState({ followups: new Set(), cards: new Set(), courses: new Set(), ready: false });
  const hasFollowup = useCallback(ref => state.followups.has(bookQaKey(ref)), [state.followups]);
  const hasAnswerCard = useCallback(ref => state.cards.has(bookQaKey(ref)), [state.cards]);
  useLiveEffect(isLive => {
    call('book.qa.list', {}).then(answer => {
      if (isLive()) setState({ followups: new Set((answer.followups || []).map(bookQaKey)), cards: new Set((answer.answerCards || []).map(bookQaKey)),
        courses: new Set(answer.courses || []), ready: true });
    }, () => {});
  }, [call]);
  const mark = useCallback((key, id, on) => setState(current => { const next = new Set(current[key]); if (on) next.add(id); else next.delete(id); return { ...current, [key]: next }; }), []);
  const add = useCallback(async ref => { await call('book.qa.add', ref); mark('followups', bookQaKey(ref), true); }, [call, mark]);
  const remove = useCallback(async ref => { await call('book.qa.remove', ref); mark('followups', bookQaKey(ref), false); }, [call, mark]);
  const addCard = useCallback(async ref => { await call('book.qa.add', { ...ref, answerCard: true }); mark('cards', bookQaKey(ref), true); }, [call, mark]);
  const removeCard = useCallback(async ref => { await call('book.qa.remove', { ...ref, answerCard: true }); mark('cards', bookQaKey(ref), false); }, [call, mark]);
  return { ready: state.ready, courses: state.courses, hasFollowup, hasAnswerCard, add, remove, addCard, removeCard };
}

/** What a failed add says: while a rebuilt outline waits for an answer, plain words (the refusal's own text is written for the main chat, lib/course-book-rebuild.js). */
export const qaAddFailureText = failure => (failure?.code === 'course-book-rebuild-pending' ? ui('总纲刚重新整理好，先打开复习全书决定笔记怎么放，再加入。问答还留在题目上。') : errorMessage(failure));

/** refOf: { deckId, cardId, followupId }; book: useBookQa(); onChanged() after an add or a remove (the book page reads the book again). */
export default function BookQaButton({ refOf, book, onChanged }) {
  const [working, setWorking] = useState(false), [error, setError] = useState('');
  const added = book.hasFollowup(refOf);
  const toggleFollowup = async () => {
    setWorking(true); setError('');
    try { if (added) await book.remove(refOf); else await book.add(refOf); onChanged?.(); } catch (failure) { setError(qaAddFailureText(failure)); } finally { setWorking(false); }
  };
  return (
    <span className="book-qa-button">
      <Button variant="link" size="sm" icon={added ? 'check' : 'book'} className="book-qa-button__go" data-book-qa={added ? 'added' : 'add'} aria-pressed={added} busy={working} onClick={toggleFollowup}>
        {added ? ui('已加入 · 撤回') : ui('加入复习全书')}</Button>
      {error && <InlineMessage tone="error">{error}</InlineMessage>}
    </span>
  );
}

/** The small 自动加入复习全书 switch beside the buttons (the setting of 设置 › 练习与复习节奏, settings.book.qaToBook): mode 'manual' | 'auto'; onChange(mode). */
export function BookQaAuto({ mode, onChange, disabled = false }) {
  return (
    <Tooltip layer content={ui('打开后，之后在这里得到的追问和「帮我弄懂」的回答会自动放进这门课的复习全书；关着时点每条问答旁的「加入复习全书」。已经加进去的不受影响，随时可以撤回。')}>
      <span className="book-qa-auto" tabIndex={-1}>
        <Switch name="qaToBook" label={ui('自动加入复习全书')} checked={mode === 'auto'} disabled={disabled} onChange={on => onChange(on ? 'auto' : 'manual')} />
      </span>
    </Tooltip>
  );
}
