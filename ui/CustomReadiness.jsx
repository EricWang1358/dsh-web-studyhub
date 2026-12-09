import React, { useContext, useEffect, useRef, useState } from 'react';
import { ui, uiFormat, errorMessage } from './i18n.js';
import { useInjectCss } from './shared.js';
import { Badge, Button, InlineConfirm, InlineMessage, ProgressBar, Tooltip } from './components/index.js';
import { useStudy } from './study-context.jsx';
import { AppContext } from './app/app-context.js';
import { useLiveEffect } from './use-async.js';
import { keepBook } from './book/reading-place.js';
import { barName, chapterShare, countsLine, fillBookError, fillCalls, fillParts, hasTodo, isUnbuilt, qualityLine, shareText, solidMeaning, startedNotice } from './custom-readiness-model.js';
import { gapHintLabel } from './evidence-hint.js';
import css from './custom-readiness.css';

/* 「章节准备度」 in the 「你的定制」 card (深度定制 S5): each chapter of the plan with a thin bar of how ready it is (course.custom.readiness), its four counts and what the review
   sent back on hover, 未生成 where the book has not written it, and 补齐: one button a chapter and one for all, which says what it would start and the rough calls
   (course.custom.fill {estimate: true}), then starts only on 开始 (the app's single-flight write; the work is an ordinary job of 任务). Nothing is shown before the course has
   an outline: the chapters have no points yet. */
export default function CustomReadiness({ course, data: snapshotData = null, onClose, onScope }) {
  useInjectCss(css, 'study-custom-readiness');
  const { call, act, busy, notify, navigate } = useStudy();
  const app = useContext(AppContext);
  const [data, setData] = useState(null), [stamp, setStamp] = useState(0), [pending, setPending] = useState(null), [working, setWorking] = useState(false);
  const allFillRef = useRef(null), chapterFillRefs = useRef(new Map()), restoreAfterConfirmRef = useRef(null);
  const chapterFillRef = id => {
    let ref = chapterFillRefs.current.get(id);
    if (!ref) {
      ref = { current: null };
      chapterFillRefs.current.set(id, ref);
    }
    return ref;
  };
  const openGapTarget = async chapter => {
    if (busy || working) return;
    const appData = snapshotData ?? app?.data;
    const targetCourse = course?.name;
    const switched = typeof targetCourse === 'string' && targetCourse !== (appData?.focus?.course ?? null);
    if (switched) {
      setWorking(true);
      try {
        const ok = await act('focus.set', { course: targetCourse });
        if (!ok) return;
      } finally {
        setWorking(false);
      }
    }
    if (chapter.built) {
      const target = chapter.gapHint?.targetHid || chapter.gapHint?.hid || null;
      if (target && appData?.root !== undefined) {
        keepBook(appData.root, targetCourse ?? appData.focus?.course ?? '', { target, ...(switched ? { switched: true } : {}) });
      }
      onClose?.('custom-readiness');
      navigate('book');
    } else {
      onClose?.('custom-readiness');
      navigate('outline');
    }
  };
  useLiveEffect(live => {
    Promise.resolve().then(() => call('course.custom.readiness', { course: course.name })).then(value => {
      if (!live()) return;
      setData(value);
      onScope?.({ course: course.name, updatedAt: course.custom?.updatedAt, unknownChapters: value?.unknownChapters });
    }).catch(() => {});
  }, [call, course?.name, course?.custom?.updatedAt, snapshotData?.sources, onScope, stamp]);
  useEffect(() => {
    if (!pending && !working && restoreAfterConfirmRef.current) {
      const targetRef = restoreAfterConfirmRef.current;
      restoreAfterConfirmRef.current = null;
      const focusTrigger = () => {
        const target = targetRef?.current;
        if (target?.isConnected && !target.disabled) target.focus?.({ preventScroll: true });
      };
      if (typeof requestAnimationFrame !== 'function') {
        focusTrigger();
        return undefined;
      }
      const raf = requestAnimationFrame(focusTrigger);
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [pending, working]);
  if (data?.status !== 'ok' || data.basis !== 'outline' || !data.chapters.length) return null;
  const { counted, chapters } = data, locked = busy || working, todo = chapters.filter(hasTodo);
  // `ids` null is every chapter of the plan. The estimate starts nothing; the question comes back as the box below the list.
  const ask = async (ids, name, returnFocusRef) => {
    setPending({ ids, name, answer: null, returnFocusRef });
    try {
      const answer = await call('course.custom.fill', { course: course.name, ...(ids ? { chapters: ids } : {}), estimate: true });
      const blocked = answer?.book?.error && !answer.questions && !answer.variants;
      if (blocked) notify({ text: fillBookError(answer.book), tone: 'warning' });
      setPending(answer?.status === 'ok' && !blocked ? { ids, name, answer, returnFocusRef } : null);
    } catch (caught) { setPending(null); notify({ text: errorMessage(caught), tone: 'error' }); }
  };
  const start = async () => {
    const { ids, returnFocusRef } = pending;
    setWorking(true);
    try {
      await act('course.custom.fill', { course: course.name, ...(ids ? { chapters: ids } : {}) }, result => notify(startedNotice(result)), { rethrow: true });
      restoreAfterConfirmRef.current = returnFocusRef;
      setPending(null); setStamp(value => value + 1);
    } catch (caught) { notify({ text: errorMessage(caught), tone: 'error' }); } finally { setWorking(false); }
  };
  return <div className="custom-readiness" data-tour="custom-readiness">
    <div className="custom-readiness__head">
      <h4>{ui('章节准备度')}</h4>
      {todo.length > 1 && <Button ref={allFillRef} variant="quiet" size="sm" lock={locked} disabled={!!pending} onClick={() => ask(null, uiFormat('全部 {0} 章', [todo.length]), allFillRef)}>{ui('全部补齐')}</Button>}
    </div>
    <ul className="custom-readiness__list">
      {chapters.map(chapter => {
        const tip = [countsLine(chapter, counted), qualityLine(chapter), solidMeaning()].filter(Boolean);
        const gapLabel = gapHintLabel(chapter.gapHint);
        return <li key={chapter.id} className="custom-readiness__row">
          <span className="custom-readiness__title">{chapter.title}</span>
          {chapter.points > 0 && <Tooltip content={<>{tip.map((line, at) => <span key={at} className="custom-readiness__tip">{line}</span>)}</>} placement="bottom-start" anchorClassName="custom-readiness__anchor">
            <span className="custom-readiness__meter" tabIndex={0}>
              <ProgressBar size="sm" value={Math.round(chapterShare(chapter, counted) * 100)} label={barName(chapter, counted)} />
              <span className="custom-readiness__value">{shareText(chapter, counted)}</span>
            </span>
          </Tooltip>}
          {isUnbuilt(chapter, counted) && <Badge size="sm" tone="neutral" className="custom-readiness__flag">{ui('未生成')}</Badge>}
          {hasTodo(chapter) && <Button ref={chapterFillRef(chapter.id)} variant="quiet" size="sm" className="custom-readiness__fill" lock={locked} disabled={!!pending} onClick={() => ask([chapter.id], uiFormat('「{0}」', [chapter.title]), chapterFillRef(chapter.id))}>{ui('补齐')}</Button>}
          {gapLabel && <Button variant="link" size="sm" wrap iconEnd="arrow-right" className="custom-readiness__gap" data-gap-hint={chapter.gapHint.kind} lock={locked} onClick={() => openGapTarget(chapter)}>{gapLabel}</Button>}
        </li>;
      })}
    </ul>
    {pending?.answer && <InlineConfirm tone="primary" title={uiFormat('补齐 {0}', [pending.name])} confirmLabel={ui('开始补齐')} busy={working} returnFocusRef={typeof requestAnimationFrame === 'function' ? pending.returnFocusRef : undefined} onConfirm={start} onCancel={() => setPending(null)}>
      <p className="custom-readiness__plan">{fillParts(pending.answer)}</p>
      {pending.answer.book?.error && <InlineMessage tone="warning">{fillBookError(pending.answer.book)}</InlineMessage>}
      <p className="custom-readiness__plan">{fillCalls(pending.answer)}</p>
    </InlineConfirm>}
  </div>;
}
