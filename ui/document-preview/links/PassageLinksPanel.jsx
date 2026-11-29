import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Markdown from '../../Markdown.jsx';
import MathText from '../../MathText.jsx';
import { Badge, Button, InlineMessage, SegmentedControl } from '../../components/index.js';
import { joinMeta } from '../../format.js';
import { ui, uiFormat } from '../../i18n.js';
import { MasteryMark, useMasteryOwner } from '../practice/MasteryMark.jsx';
import { stateLabel } from '../practice/mastery-copy.js';
import { answerText, clip, displayPrompt, groupTitle, linkKind } from './link-model.js';
import { chapterGroups, inReadingOrder } from './link-scope.js';
import { stripTermMarkers } from '../../term-marker.js';

const REASON_TEXT = {
  stale: '资料已更新，这段引用需要在当前原文中重新选择。',
  missing: '无法在已保存的资料中核实这段文字，请重新选择。',
  ambiguous: '原文中有多处相同文字，请缩小选区或加入前后文后重新选择。',
  unavailable: '原文位置不可用',
};

const cardLevelWord = link => {
  if (!link.mastery) return '';
  if (link.cardLevel === 'weak') return ui('薄弱');
  return stateLabel(link.mastery.state);
};

/** A disclosure whose body is only built once it is open, so hundreds of passages cost hundreds of summaries, not bodies. */
function LazyDetails({ summary, summaryProps, className, open: forced = false, children, ...rest }) {
  const [opened, setOpened] = useState(false), node = useRef(null);
  const open = forced || opened;
  // A passage opened from the text comes into view in the list (scroll only: nothing is set from here).
  useLayoutEffect(() => { if (forced) node.current?.scrollIntoView?.({ block: 'start' }); }, [forced]);
  return <details ref={node} className={className} open={open || undefined} onToggle={event => setOpened(event.currentTarget.open)} {...rest}>
    <summary {...summaryProps}>{summary}</summary>
    {open && children}
  </details>;
}

/** One question or Q&A card of a passage: its prompt, a short answer, its deck, the jump, and the extra Q&A asked about it. */
function LinkItem({ link, onOpen, onAnnotation }) {
  const kind = linkKind(link), followups = link.followups || [], answer = kind === 'annotation' ? stripTermMarkers(answerText(link.answer)) : answerText(link.answer);
  const promptText = displayPrompt(link) || link.cardId;
  const itemMastery = link.cardLevel === 'weak' ? 'weak' : link.mastery?.state;
  const deckMeta = joinMeta([link.deckTitle, cardLevelWord(link), link.cardDue && link.cardLevel !== 'new' && ui('待复习')]);
  // A kept thread (批注): its first question, a short answer, and the way back into it in the panel above.
  if (kind === 'annotation') return <article className="reader-link-item" data-kind={kind}>
    <p className="reader-link-item__head"><Badge size="sm" className="origin-note">{ui('批注')}</Badge> <strong>{link.prompt}</strong></p>
    <p className="reader-link-item__deck">{uiFormat('{0} 条问答', [link.nodes || 1])}</p>
    {answer && <div className="reader-link-item__answer"><Markdown text={clip(answer, 280)} /></div>}
    {onAnnotation && <div className="reader-link-item__actions"><Button iconEnd="arrow-right" size="sm" variant="quiet" onClick={() => onAnnotation(link)}>{ui('打开问答')}</Button></div>}
  </article>;
  return <article className="reader-link-item" data-kind={kind} data-mastery={itemMastery || undefined}>
    <p className="reader-link-item__head">
      {link.mastery && <MasteryMark summary={link.mastery} title={promptText} size={13} focusable={false} />}
      {kind === 'qa' && <Badge size="sm" className="origin-note">{ui('问答')}</Badge>}
      <strong>{promptText}</strong>
    </p>
    {deckMeta && <p className="reader-link-item__deck">{deckMeta}</p>}
    {answer && <div className="reader-link-item__answer"><Markdown text={clip(answer, 280)} /></div>}
    {onOpen && <div className="reader-link-item__actions">
      <Button iconEnd="arrow-right" size="sm" variant="quiet" onClick={() => onOpen({ deckId: link.deckId, cardId: link.cardId })}>{ui('打开这道题')}</Button>
    </div>}
    {followups.length > 0 && <LazyDetails className="reader-link-item__qa" summary={uiFormat('追问 {0}', [followups.length])}>
      {followups.map(item => <div className="reader-link-item__followup" key={item.id}>
        <strong>{item.question}</strong>
        <Markdown text={item.answer} />
      </div>)}
    </LazyDetails>}
  </article>;
}

/** The words of "题目 2 · 问答卡 1 · 笔记 1" (no plurals to get wrong), shared by the list and the hover text of an underline. */
export const linkTitleWords = () => ({
  questions: count => uiFormat('题目 {0}', [count]),
  qa: count => uiFormat('问答卡 {0}', [count]),
  annotations: count => uiFormat('批注 {0}', [count]),
  notes: count => uiFormat('笔记 {0}', [count]),
  mastery: summary => summary.state === 'unlearned' ? ui('未学') : uiFormat('掌握 {0}%', [summary.percent]),
});

function Group({ group, focused, onOpen, onAnnotation }) {
  const mastery = useMasteryOwner();
  return <LazyDetails className="reader-link-group" data-kind={group.kind} data-mastery={group.masteryState || undefined} data-focused={focused || undefined} open={focused}
    summaryProps={group.mastery ? mastery.control : undefined} summary={<>
      <span className="reader-link-group__no">[{group.number}]</span>
      <span className="reader-link-group__quote"><MathText text={group.selection.quote} /></span>
      <small className="reader-link-group__count">
        {group.mastery && <MasteryMark summary={group.mastery} size={12} owner={mastery.tooltip} />}
        <span>{groupTitle(group, linkTitleWords())}</span>
      </small>
    </>}>
    {group.links.map(link => <LinkItem key={`${link.deckId}:${link.cardId}`} link={link} onOpen={onOpen} onAnnotation={onAnnotation} />)}
    {group.notes.map(note => <p className="reader-link-note" key={note.noteId}>
      <span className="reader-link-note__label">{ui('笔记')}</span>
      <span className="reader-link-note__title">{note.title}</span>
      {onOpen && <Button iconEnd="arrow-right" size="sm" variant="quiet" onClick={() => onOpen({ kind: 'note', id: note.noteId })}>{ui('打开笔记')}</Button>}
    </p>)}
  </LazyDetails>;
}

/**
 * The learning panel's list of linked passages: the questions, Q&A cards and notes of each, their follow-up Q&A,
 * and the passages whose link no longer resolves (to be selected again). `model` is buildLinkModel's result;
 * `focusedKey` narrows the list to one passage (set by clicking its underline); `onOpen` receives
 * { deckId, cardId } or { kind: 'note', id }.
 * The passages come in the order of the text (`order`: a Map of a source id to its place in reading order). `chapterSources` (#1014): the sources of the
 * chapter on screen (a Set) when the reader shows one chapter at a time: the list starts with 本章 (that chapter's passages) and 全书 lists them all.
 */
export default function PassageLinksPanel({ model, focusedKey, onFocus, onOpen, onAnnotation, order = null, chapterSources = null }) {
  const [scope, setScope] = useState('chapter');
  const focused = model.groups.some(group => group.key === focusedKey) ? focusedKey : null;
  const all = useMemo(() => inReadingOrder(model.groups, order), [model.groups, order]);
  const inChapter = useMemo(() => (chapterSources ? chapterGroups(model.groups, { sourceIds: chapterSources, order }) : all), [model.groups, chapterSources, order, all]);
  const chapter = !!chapterSources, listed = chapter && scope === 'chapter' ? inChapter : all;
  const shown = focused ? model.groups.filter(group => group.key === focused) : listed;
  if (!model.groups.length && !model.stale.length) return null;
  return <section className="reader-links" aria-label={ui('原文关联题目与解析')}>
    <h3 className="study-document-links-heading">{ui('原文关联题目与解析')}</h3>
    {chapter && !focused && model.groups.length > 0 && <SegmentedControl size="xs" className="reader-links__scope" label={ui('关联题目的范围')} value={scope} onChange={setScope}
      options={[{ value: 'chapter', label: uiFormat('本章 {0}', [inChapter.length]) }, { value: 'all', label: uiFormat('全书 {0}', [model.groups.length]) }]} />}
    {!focused && listed.length === 0 && model.groups.length > 0 && <p className="reader-links__empty" role="status">{ui('这一章还没有关联的题目。')}</p>}
    <div className="reader-links__list">
      {shown.map(group => <Group key={group.key} group={group} focused={group.key === focused} onOpen={onOpen} onAnnotation={onAnnotation} />)}
    </div>
    {focused && <Button size="sm" variant="quiet" onClick={() => onFocus(null)}>{ui('显示全部引用')}</Button>}
    {!focused && model.stale.length > 0 && <LazyDetails className="reader-links__stale" summary={uiFormat('需要重新选择 · {0}', [model.stale.length])}>
      {model.stale.map(group => <article className="reader-link-item" key={group.key}>
        <p className="reader-link-item__head"><span className="reader-link-group__no">[{group.number}]</span> <span className="reader-link-group__quote"><MathText text={group.selection.quote} /></span></p>
        <InlineMessage tone="warning">{ui(REASON_TEXT[group.reason] || REASON_TEXT.unavailable)}</InlineMessage>
        {group.links.map(link => <p className="reader-link-item__deck" key={`${link.deckId}:${link.cardId}`}>{displayPrompt(link) || link.cardId}</p>)}
      </article>)}
    </LazyDetails>}
  </section>;
}
