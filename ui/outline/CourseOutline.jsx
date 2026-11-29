import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ui, uiFormat, errorMessage } from '../i18n.js';
import { Button, Checkbox, Combobox, Disclosure, EmptyState, ErrorState, Field, LoadingState, PageHeader, SegmentedControl, Select, TextInput, Tooltip } from '../components/index.js';
import { useStudy } from '../study-context.jsx';
import { useInjectCss } from '../shared.js';
import { drawnScale } from '../drawn-scale.js';
import { useLiveEffect } from '../use-async.js';
import { MasteryLine } from '../document-preview/practice/MasteryMark.jsx';
import ModelSetupGate from '../ModelSetupGate.jsx';
import { modelReadiness } from '../generation-status.js';
import { displayTitle } from '../../lib/document-title.js';
import { canonicalSourceItemKey, groupSourcesByDocument } from '../../lib/source-groups.js';
import { COVERAGE_DEFAULT, bookCoverage } from '../../lib/book-settings.js';
import { outlineGapLens } from '../../lib/practice-settings.js';
import OutlineTree from './OutlineTree.jsx';
import BookSample from '../book/BookSample.jsx';
import BookPick, { hasUnbuiltParts, unbuiltText } from './BookPick.jsx';
import CustomGate, { gateScaleOf } from './CustomGate.jsx';
import { customGateOf } from '../custom-entry.js';
import { courseNamesOf } from '../PageScope.jsx';
import { scopeFilter } from '../SourcePicker.jsx';
import { useHandOff } from '../hand-off/use-hand-off.js';
import { BOOK_BUILD_KIND, bookDefaultOpen, clearOutlineTarget, emptyPick, filterOutline, isPicked, keepView, keptOutlineTarget, keptView, mainAction, outlineRows, outlineTargetExpandKeys, paperChoices, pickArgs, pickCard, pickRow, resolveOutlineDeckFilter, runningBuild } from './model.js';
import { collectOutlineGapStats, filterOutlineWithLens } from './gap-lens.js';
import CourseCompanionsBar from '../companions/CourseCompanionsBar.jsx';
import { basisText, bookCostTipText, bookCoverageText, bookIntroText, bookScalePointsText, bookScaleTokensText, bookStartedText, bookWhatText, cappedText, courseLine, levelOptions,
  levelsText, offerText, pickedText, readMoreStartedText, rebuildTipText, rowTitle, runningText, startPickedText, startedText, usedPapersText, whatText, writingText } from './words.js';
import css from './outline.css';

/* 总纲 (course outline): the current course's materials as a tree (资料 → 章节) with the questions placed where they point (course.outline,
   lib/course-outline.js); once the model has organised them (step 2, the task 整理总纲), the AI outline instead: 章 › 节 › 知识点 in learning order, each
   point holding the materials' rows its questions come from. Pick rows or questions and practise them; a row practises its own questions. A practice
   round orders its questions due → weak → new (the run's own order), at most 200 at a time. Reached from the home's course area; 返回学习库 goes back. */

/** The outline of `course` and the questions of the rows in `open`; reads again when the library changes. */
function useOutline({ call, course, deckId, open, revision }) {
  const [state, setState] = useState({ outline: null, details: {}, error: null });
  const ticket = useRef(0);
  const load = useCallback(async (expand, merge) => {
    const mine = ++ticket.current;
    try {
      const outline = await call('course.outline', { course, ...(deckId ? { deckId } : {}), expand });
      if (mine !== ticket.current) return;
      // A key asked for and not answered (a row that is gone) is kept as null, so it is not asked for again.
      const answered = { ...Object.fromEntries(expand.map(key => [key, null])), ...outline.open };
      setState(current => ({ outline, details: merge ? { ...current.details, ...answered } : answered, error: null }));
    } catch (error) { if (mine === ticket.current) setState(current => ({ ...current, error })); }
  }, [call, course, deckId]);
  // A new course, deck filter or library revision reads everything open again; opening a row reads only what is missing.
  useEffect(() => { load([...open], false); }, [load, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const sameCourse = !state.outline || !('course' in state.outline) || state.outline.course === course;
  const current = sameCourse ? state : { outline: null, details: {}, error: null };
  const missing = current.outline ? [...open].filter(key => !(key in current.details)) : [];
  useEffect(() => { if (missing.length) load(missing, true); }, [missing.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...current, retry: () => load([...open], false) };
}

/** How many questions the pick is (once each), read from the backend, which knows every row's questions. */
function usePicked({ call, course, deckId, pick }) {
  const [picked, setPicked] = useState(null);
  useLiveEffect(isLive => {
    if (!isPicked(pick)) { setPicked(null); return; }
    call('course.outline', { course, ...(deckId ? { deckId } : {}), pick: pickArgs(pick) }).then(result => { if (isLive()) setPicked(result.practice); }, () => {});
  }, [call, course, deckId, pick]);
  return picked;
}

/** The pre-run scale of the course's unbuilt review book work (`estimate: true`, no model call, no task). */
export function useBookScale({ call, course, coverage, book, revision }) {
  const active = typeof course === 'string' && !!book && !book.stale && book.from !== 'descriptors' && !book.notes?.sample
    && (!book.notes || hasUnbuiltParts(book.parts));
  const key = active ? `${course}\n${book.id ?? ''}\n${book.notes?.id ?? ''}\n${coverage ?? ''}\n${revision ?? ''}` : '';
  const [entry, setEntry] = useState({ key: '', scale: null });
  useLiveEffect(isLive => {
    if (!key) { setEntry(current => (current.key || current.scale ? { key: '', scale: null } : current)); return; }
    call('generation.courseBook.build', { course, coverage, estimate: true })
      .then(result => { if (isLive()) setEntry({ key, scale: result?.scale ?? null }); }, () => { if (isLive()) setEntry({ key, scale: null }); });
  }, [call, course, coverage, key]);
  return key && entry.key === key ? entry.scale : null;
}

/** data: the library snapshot; onBack(); onCreate() (创建题组); onOpenSources() (the 资料 page, where a material is filed under a course); onPractice(scope, { resume }) starts the round and keeps the way back here;
    onOpenTask(jobId) shows a task in the 任务 console; onOpenSource(sourceId, quote) opens the original at a quote (a 角标 of the 复习全书); onOpenBook(key?) opens the
    复习全书 page (at a knowledge point). */
/** What the page's buttons send. The click is the go-ahead to make the new outline (`confirm`, #461): which text goes where is only known once it exists, so the book page shows
    that first, before anything moves (ui/book/BookRebuildPreview.jsx). `papers`: null leaves the choice to the build; a list is the learner's (empty: none). */
export const organiseArgs = (course, papers) => ({ course, confirm: true, ...(Array.isArray(papers) ? { papers } : {}) });
export const REBUILD_OUTLINE = Object.freeze({ rebuildOutline: true, confirm: true });
/** 生成其余 of a waiting sample (#710): the build keeps the sample's points and writes the rest in their style. */
export const SAMPLE_CONFIRM = Object.freeze({ sample: 'confirm' });

export default function CourseOutline({ data, backLabel = '', onBack, onCreate, onGoGenerateTopic, onOpenMasteryMap, onOpenSources, onPractice, onOpenTask, onOpenSource, onOpenBook, onOpenSkeleton, onOpenGraph }) {
  const { call, act, notify } = useStudy();
  const course = data?.focus?.course ?? null, root = data?.root || '';
  const kept = keptView(root, course);
  const initialTarget = keptOutlineTarget(root, course);
  const [pendingTarget, setPendingTarget] = useState(() => initialTarget);
  const [open, setOpen] = useState(() => new Set([...(kept?.open || []), ...outlineTargetExpandKeys(initialTarget)]));
  const [deckId, setDeckId] = useState(() => resolveOutlineDeckFilter(kept, initialTarget));
  const [filterQuery, setFilterQuery] = useState('');
  const [pick, setPick] = useState(emptyPick);
  const scopeRef = useRef({ root, course, key: `${root}\n${course ?? ''}` });
  const liveScopeRef = useRef({ root, course });
  liveScopeRef.current = { root, course };
  const pageRef = useRef(null);
  const { outline, details, error, retry } = useOutline({ call, course, deckId, open, revision: data?.revision });
  const picked = usePicked({ call, course, deckId, pick });
  // An outline seen for the first time opens its chapters (章 open, 节 closed); the view the learner left is kept otherwise.
  const bookId = outline?.book?.id ?? null, seen = useRef(kept?.bookId ?? null);
  useEffect(() => {
    const nextScope = `${root}\n${course ?? ''}`;
    if (scopeRef.current.key === nextScope) return;
    clearOutlineTarget(scopeRef.current.root, scopeRef.current.course);
    scopeRef.current = { root, course, key: nextScope };
    const restored = keptView(root, course);
    const nextTarget = keptOutlineTarget(root, course);
    seen.current = restored?.bookId ?? null;
    setPendingTarget(nextTarget);
    setOpen(new Set([...(restored?.open || []), ...outlineTargetExpandKeys(nextTarget)]));
    setDeckId(resolveOutlineDeckFilter(restored, nextTarget));
    setFilterQuery('');
    setPick(emptyPick());
  }, [root, course]);
  useEffect(() => () => clearOutlineTarget(liveScopeRef.current.root, liveScopeRef.current.course), []);
  useEffect(() => {
    if (!error || !pendingTarget) return;
    clearOutlineTarget(root, course);
    setPendingTarget(null);
  }, [course, error, pendingTarget, root]);
  useEffect(() => {
    if (!bookId || seen.current === bookId) return;
    seen.current = bookId;
    setOpen(current => new Set([...current, ...bookDefaultOpen(outline.book)]));
  }, [bookId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pendingTarget || !outline?.book) return;
    const needed = outlineTargetExpandKeys(pendingTarget, outline.book);
    if (!needed.length) return;
    setOpen(current => {
      const next = new Set(current);
      let added = false;
      for (const key of needed) if (!next.has(key)) { next.add(key); added = true; }
      return added ? next : current;
    });
  }, [outline?.book, pendingTarget]);
  useEffect(() => {
    if (!pendingTarget || !outline) return undefined;
    if ('course' in outline && outline.course !== course) return undefined;
    if (outline.status === 'empty') {
      notify?.(ui('没有在总纲里找到这道题的出处'));
      clearOutlineTarget(root, course);
      setPendingTarget(null);
      return undefined;
    }
    const needed = outlineTargetExpandKeys(pendingTarget, outline.book);
    const parentKeys = needed.filter(key => key !== pendingTarget.target);
    if (parentKeys.some(key => !(key in details))) return undefined;
    if (!(pendingTarget.target in details) && open.has(pendingTarget.target)) return undefined;
    const escapeCss = key => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(key) : key.replace(/"/g, '\\"'));
    const frame = requestAnimationFrame(() => {
      const container = pageRef.current || (typeof document !== 'undefined' ? document : null);
      const rowEl = container?.querySelector?.(`[data-key="${escapeCss(pendingTarget.target)}"]`)
        || (pendingTarget.leafKey ? container?.querySelector?.(`[data-key="${escapeCss(pendingTarget.leafKey)}"]`) : null);
      if (rowEl) rowEl.scrollIntoView?.({ block: 'center' });
      else notify?.(ui('没有在总纲里找到这道题的出处'));
      clearOutlineTarget(root, course);
      setPendingTarget(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [course, details, notify, open, outline, pendingTarget, root]);
  const hasOutline = !!outline;
  useEffect(() => {
    if (pendingTarget || !hasOutline) return;
    keepView(root, course, { open, deckId, bookId: seen.current });
  }, [root, course, open, deckId, bookId, pendingTarget, hasOutline]);
  const organise = useCallback(async papers => {
    try {
      // The interface language goes with every request (uiLanguage), so the task speaks it without being told here.
      // `papers`: null leaves the choice to the build (the outline's, else the papers recognised by name); a list is the learner's (empty: none).
      await act('generation.courseOutline.build', organiseArgs(course, papers),
        result => notify({ text: startedText(result?.alreadyRunning), tone: 'success' }), { rethrow: true });
    } catch (failure) { notify({ text: errorMessage(failure), tone: 'error' }); }
  }, [act, course, notify]);
  // 讲解详尽程度 (settings.book.coverage, lib/book-settings.js): the same setting as 设置 › 练习's, saved at once; what the library says wins once it arrives.
  const savedCoverage = bookCoverage(data?.settings?.book);
  const [coverage, setCoverageShown] = useState(savedCoverage);
  useEffect(() => { setCoverageShown(savedCoverage); }, [savedCoverage]);
  const setCoverage = useCallback(async level => {
    setCoverageShown(level);
    try { await act('settings.book.set', { patch: { coverage: level === COVERAGE_DEFAULT ? null : level } }, undefined, { rethrow: true }); }
    catch (failure) { setCoverageShown(savedCoverage); notify({ text: errorMessage(failure), tone: 'error' }); }
  }, [act, notify, savedCoverage]);
  const currentBook = outline && ('course' in outline ? outline.course === course : true) ? outline.book : null;
  const bookScale = useBookScale({ call, course, coverage, book: currentBook, revision: data?.revision });
  // 生成复习全书 / 更新全书: one task; it organises the outline first when there is none or it is out of date, and with papers other than the outline's only marks it again.
  const writeBook = useCallback(async (papers, extra = {}) => {
    try {
      await act('generation.courseBook.build', { course, coverage, ...(Array.isArray(papers) ? { papers } : {}), ...extra },
        result => notify({ text: bookStartedText(result?.alreadyRunning), tone: 'success' }), { rethrow: true });
    } catch (failure) { notify({ text: errorMessage(failure), tone: 'error' }); }
  }, [act, course, coverage, notify]);
  // 读更多 of one point: only that point, at the next level that reads more; a task like the others (no estimate, no confirmation).
  const readMore = useCallback(async (point, level) => {
    try {
      // `level` null: 补漏 of a point that is short (only its missing concepts, at the book's own level).
      await act('generation.courseBook.build', { course, coverage: level ?? coverage, point },
        result => notify({ text: readMoreStartedText(result?.alreadyRunning), tone: 'success' }), { rethrow: true });
    } catch (failure) { notify({ text: errorMessage(failure), tone: 'error' }); }
  }, [act, course, coverage, notify]);
  // The scale of a pick of chapters (#708) before it starts: the build's own plan, no call, no task.
  const pickScale = useCallback(chapters => call('generation.courseBook.build', { course, coverage, chapters, estimate: true }), [call, course, coverage]);
  // 生成总纲 / 生成复习全书 of a course with a book of 150 pages or more and no custom plan ask first (ui/outline/CustomGate.jsx): the whole-book way, or 深度定制 in the main chat.
  const items = useMemo(() => groupSourcesByDocument(data?.sources ?? []), [data?.sources]);
  const gate = useMemo(() => customGateOf({ items, course, records: data?.courses, within: scopeFilter(course, courseNamesOf(data)) }), [items, course, data]);
  const { send } = useHandOff();
  const startCustom = useCallback(() => send('custom.start', { course, ...(gate?.document ? { document: gate.document, pages: gate.docPages } : {}) }), [send, course, gate]);
  // The size of the whole-book way before it starts: the builds' own estimates (no model call); a book build with no outline yet only has the organising step to show.
  const gateScale = useCallback(async kind => {
    if (kind === 'book') {
      const book = await call('generation.courseBook.build', { course, coverage, estimate: true }).catch(() => null);
      if (book?.scale) return { book: book.scale };
    }
    return { outline: await call('generation.courseOutline.build', { course, estimate: true }) };
  }, [call, course, coverage]);
  const toggle = useCallback((key, value) => setOpen(current => { const next = new Set(current); if (value) next.add(key); else next.delete(key); return next; }), []);
  const onPick = useCallback((key, on) => setPick(current => pickRow(current, key, on)), []);
  const onPickCard = useCallback((ref, on) => setPick(current => pickCard(current, ref, on)), []);

  // The scope is read at the click (the levels may have moved since the page was drawn), then the ordinary practice round starts on it.
  const practise = useCallback(async (args, { resume = false } = {}) => {
    try {
      const { practice } = await call('course.outline', { course, ...(deckId ? { deckId } : {}), pick: args });
      if (!practice?.scope.length) { notify(ui('这里还没有题。可以先在「创建题组」里出题。')); return; }
      if (practice.capped) notify({ text: cappedText(practice.total, practice.limit), tone: 'info' });
      onPractice(practice.scope, { resume });
    } catch (failure) { notify({ text: errorMessage(failure), tone: 'error' }); }
  }, [call, course, deckId, notify, onPractice]);
  const onPracticeRow = useCallback(row => practise({ keys: [row.key] }, { resume: !!row.node.resume }), [practise]);
  const bookReady = Boolean(outline?.book?.notes);
  const onGapHint = useCallback((row, hint) => {
    if (!hint) return;
    if (hint.kind === 'prereq' && hint.targetHid) {
      if (bookReady && onOpenBook) { onOpenBook(hint.targetHid); return; }
      const targetKey = hint.targetHid.startsWith('bk:') ? hint.targetHid : `bk:${hint.targetHid}`;
      practise({ keys: [targetKey] }, { resume: false });
      return;
    }
    if ((hint.kind === 'retell' || hint.kind === 'retell_gap')) {
      if (bookReady && onOpenBook) { onOpenBook(row.key); return; }
      if (row.node?.total > 0) { onPracticeRow(row); return; }
      notify(ui('先生成复习全书后，才能在这里用自己的话讲一遍。'));
      return;
    }
    if (row.node?.total > 0) { onPracticeRow(row); return; }
    if (bookReady && onOpenBook) { onOpenBook(row.key); return; }
    notify(ui('这个知识点还没有题，也没有生成复习全书。'));
  }, [bookReady, notify, onOpenBook, onPracticeRow, practise]);

  const gapLensEnabled = outlineGapLens(data?.settings?.practice);
  return <CourseOutlineView course={course} outline={outline} details={details} error={error} open={open} deckId={deckId} filterQuery={filterQuery} pick={pick} picked={picked}
    running={runningBuild(data?.jobs, course)} writing={runningBuild(data?.jobs, course, BOOK_BUILD_KIND)} model={modelReadiness(data)} coverage={coverage} gate={gate} bookScale={bookScale}
    gapLensEnabled={gapLensEnabled} pageRef={pageRef}
    companionsSlot={<CourseCompanionsBar course={course || data?.focus?.course || ''} data={data} />}
    actions={{ backLabel, onBack, onCreate, onOpenSources, onOpenTask, onOpenSource, onOpenBook, onOpenSkeleton, onOpenGraph, onOpenMasteryMap, organise, writeBook, readMore, setCoverage, pickScale, startCustom, gateScale, retry, toggle, onPick, onPickCard, onPracticeRow, onGapHint,
      onPracticeWeakDue: keys => practise({ keys }),
      onGoGenerateRow: row => (onGoGenerateTopic ? onGoGenerateTopic(rowTitle(row)) : onCreate?.()),
      clearPick: () => setPick(emptyPick()), practisePicked: () => practise(pickArgs(pick)),
      onFilterChange: setFilterQuery,
      chooseDeck: value => { setDeckId(value); setPick(emptyPick()); } }} />;
}

/**
 * 生成总纲 / 生成复习全书 (生成全部其余章节 / 更新全书) / 重新整理: one click starts the task (the task page shows what it used); for unbuilt review book work
 * (`!book?.notes` or `rest`), `bookScale` (`estimate: true`, no model call) shows pre-run points, calls and read+write tokens with the quota-saving tip below
 * the controls. Without an outline 生成总纲 is the main button (the book may start at once too: it organises the outline first); with one, the book is
 * (更新全书 when its notes are out of date, quiet when they are current) and 重新整理 is quiet. With `gate` (a book of 150 pages or more and no custom plan,
 * ui/custom-entry.js customGateOf) 生成总纲 and the first 生成复习全书 ask first (ui/outline/CustomGate.jsx): 深度定制这本书（推荐）, 整本生成 (the original action)
 * or 取消; every other button starts at once, as before. Under them, folded, the course's materials can be picked as sample papers (the likely ones first, none
 * picked): the outline is marked by them, and the book's 考情 follows. While a build of the course runs, the line says so and leads to the task.
 * `quiet`: something else on the page is the main action (the bar of picked questions). Beside the book's button, 讲解详尽程度 (`coverage`, settings.book.coverage):
 * a compact choice whose hover says what a level covers.
 */
function Organise({ book, documents, running, writing, model, quiet, coverage, gate, bookScale = null, actions }) {
  const { busy } = useStudy();
  // The question before a whole-book spend: which build it is for ('outline' | 'book'), and its size once the builds' own estimate answered ('loading' until then).
  const [asking, setAsking] = useState(null), [scale, setScale] = useState('loading'), [sending, setSending] = useState(false);
  useLiveEffect(isLive => {
    if (!asking || !actions.gateScale) return;
    setScale('loading');
    Promise.resolve(actions.gateScale(asking)).then(answers => { if (isLive()) setScale(gateScaleOf(asking, answers)); }, () => { if (isLive()) setScale(null); });
  }, [asking]);
  const choices = useMemo(() => paperChoices(documents), [documents]);
  // The papers used by default: the outline's, else the ones recognised by name (the build finds the same); the learner changes them here, and only then are they sent.
  const used = useMemo(() => (book ? book.paperList || [] : choices.filter(choice => choice.silent)), [book, choices]);
  const [papers, setPapers] = useState(() => new Set(used.map(paper => canonicalSourceItemKey(paper.key))));
  const [changed, setChanged] = useState(false);
  useEffect(() => { if (!changed) setPapers(new Set(used.map(paper => canonicalSourceItemKey(paper.key)))); }, [used, changed]);
  const chosen = () => (changed ? [...papers] : null);

  const sample = book?.notes?.sample ?? null, rest = !!book?.notes && hasUnbuiltParts(book.parts) && !book.stale;
  const run = writing || running;
  if (run) return (
    <p className="outline-organise__running" role="status">
      <LoadingState inline label={writing ? writingText(writing) : runningText(running)} />
      {actions.onOpenTask && <Button iconEnd="arrow-right" variant="link" size="sm" onClick={() => actions.onOpenTask(run.jobId)}>{ui('看进度')}</Button>}
    </p>
  );
  const flip = (key, on) => {
    const canonical = canonicalSourceItemKey(key);
    setChanged(true);
    setPapers(current => { const next = new Set(current); if (on) next.add(canonical); else next.delete(canonical); return next; });
  };
  const main = quiet ? null : mainAction(book), off = busy || !model.ready;
  const bookMain = main === 'book' || main === 'update';
  // The book's sample waits (#710): its card holds the way on (生成其余, 重做样例 with the papers chosen here), so 更新全书 is not offered beside it.
  // Chapters may be picked (#708) on an outline the build keeps as it is: not one to organise again first, with more than one chapter, no sample waiting.
  const pickable = !!book && !sample && !book.stale && book.from !== 'descriptors' && (book.parts?.length ?? 0) > 1 && !!actions.pickScale;
  // A book of some chapters: the whole-book button writes the rest of them, and says so.
  // Out of date, the same button is 更新全书: it makes again only the built chapters that changed (lib/contexts/generation/book/part-plan.js), no other one.
  const showTip = !sample && (!book?.notes || rest);
  const shownBookScale = !!book && showTip && !book.stale && book.from !== 'descriptors' && bookScale?.points > 0 ? bookScale : null;
  const scaleTokens = shownBookScale ? bookScaleTokensText(shownBookScale) : '';
  const hasNotes = !!shownBookScale || !book || showTip || (used.length > 0 && !changed) || !model?.ready;
  const ask = !!gate && !!actions.startCustom;
  const startOutline = () => actions.organise(chosen()), startBook = () => actions.writeBook(chosen());
  const closeAsk = () => setAsking(null);
  const wholeBook = () => { const kind = asking; closeAsk(); (kind === 'book' ? startBook : startOutline)(); };
  const customBook = async () => {
    setSending(true);
    try { if (await actions.startCustom() !== 'failed') closeAsk(); } finally { setSending(false); }
  };
  return (<>
    {asking && <CustomGate kind={asking} gate={gate} scale={scale} onCustom={customBook} onWhole={wholeBook} onClose={closeAsk} busy={sending} />}
    {sample && <BookSample sample={sample} coverage={coverage} off={off} quiet={quiet} onRest={() => actions.writeBook(chosen(), SAMPLE_CONFIRM)}
      onRedo={() => actions.writeBook(chosen())} onOpen={actions.onOpenBook ? point => actions.onOpenBook(`bk:${point.id}`) : undefined} />}
    <div className="outline-organise__actions" data-tour="outline-book">
      {!book && <Button variant={main === 'outline' ? 'primary' : 'quiet'} size={main === 'outline' ? undefined : 'sm'} icon="sparkle" disabled={off}
        onClick={ask ? () => setAsking('outline') : startOutline}>{ui('生成总纲')}</Button>}
      {!sample && <Button variant={bookMain ? 'primary' : book ? 'quiet' : 'secondary'} size={bookMain || !book ? undefined : 'sm'} icon="book" disabled={off}
        onClick={ask && !book?.notes ? () => setAsking('book') : startBook}>{rest ? ui('生成全部其余章节') : book?.notes ? ui('更新全书') : ui('生成复习全书')}</Button>}
      {actions.setCoverage && <Field inline className="outline-organise__level-field" label={ui('讲解详尽程度')}>
        <Select className="outline-organise__level" value={coverage} options={levelOptions()} disabled={off} onChange={value => actions.setCoverage(value)} />
      </Field>}
      {book && <Tooltip layer content={rebuildTipText()}><Button variant="quiet" size="sm" icon="refresh" disabled={off} onClick={() => actions.organise(chosen())}>{ui('重新整理')}</Button></Tooltip>}
      {pickable && <BookPick key={book.id} parts={book.parts} built={!!book.notes} off={off} showTip={!showTip} onScale={actions.pickScale} onBuild={chapters => actions.writeBook(chosen(), { chapters })} />}
      {choices.length > 0 && <Disclosure className="outline-papers" summary={used.length ? ui('更改样卷') : ui('提供了试卷？')} meta={papers.size ? uiFormat('已选 {0} 份', [papers.size]) : null}>
        <p className="outline-papers__note">{ui('勾选的资料当作样卷：总纲会标出样卷考过的知识点。像样卷的资料默认就用上；全部不勾选就不标。')}</p>
        {book && !sample && !rest && <p className="outline-papers__note">{ui('已有复习全书时点「更新全书」：只重新对照样卷、改写考情，讲解不变。')}</p>}
        <ul className="outline-papers__list">
          {choices.map(choice => <li key={choice.key}><Checkbox label={displayTitle(choice.title)} hint={choice.likely ? ui('像样卷') : undefined}
            checked={papers.has(choice.key) || papers.has(canonicalSourceItemKey(choice.key))}
            onChange={on => flip(choice.key, on)} /></li>)}
        </ul>
      </Disclosure>}
    </div>
    {hasNotes && <div className="outline-organise__notes">
      {shownBookScale && <p className="outline-organise__note" data-book-scale="">{scaleTokens ? `${bookScalePointsText(shownBookScale.points, shownBookScale.calls)} · ${scaleTokens}` : bookScalePointsText(shownBookScale.points, shownBookScale.calls)}</p>}
      {!book && <p className="outline-organise__note" data-book-pick-later="">{ui('想先只生成几章：先点「生成总纲」（只清点资料、排章节，不写讲解），再回来选章节。')}</p>}
      {showTip && <p className="outline-organise__note" data-book-cost-tip="">{bookCostTipText()}</p>}
      {used.length > 0 && !changed && <p className="outline-organise__note" data-papers-used="">{usedPapersText(used.map(paper => displayTitle(paper.title)), !book || book.papersBy !== 'learner')}</p>}
      <ModelSetupGate variant="compact" feature={book ? 'courseBook' : 'courseOutline'} model={model} />
    </div>}
  </>);
}

/**
 * The page as drawn from what was read: `outline` / `details` (course.outline's answer and its opened rows), `open` (Set of keys), `deckId`,
 * `pick` (./model.js) and `picked` (its practice answer, null while counting), `running` (the course's 总纲 build in progress, ./model.js runningBuild) and `model`
 * (modelReadiness), `writing` (the course's 复习全书 build in progress, the same shape), `gate` (customGateOf's answer: the whole-book buttons ask first), and
 * `bookScale` (`useBookScale`'s pre-run scale for unbuilt book work, or null). actions: onBack, onCreate, onOpenSources, onOpenTask(jobId),
 * onOpenSource(sourceId, quote), organise(papers), writeBook(papers), retry, toggle(key, open), onPick, onPickCard, onPracticeRow(row), clearPick, practisePicked,
 * chooseDeck(id).
 */
export function CourseOutlineView({ course, outline, details = {}, error = null, open, deckId = '', filterQuery, gapLensEnabled = false, gapFilter, pick, picked = null, running = null, writing = null, model = { ready: true },
  coverage = COVERAGE_DEFAULT, gate = null, bookScale = null, companionsSlot = null, pageRef = null, actions }) {
  useInjectCss(css, 'study-outline');
  const { busy } = useStudy();
  const [localQuery, setLocalQuery] = useState('');
  const [localGapFilter, setLocalGapFilter] = useState('all');
  const activeQuery = filterQuery !== undefined ? filterQuery : localQuery;
  const setQuery = actions?.onFilterChange || setLocalQuery;
  const activeGapFilter = gapLensEnabled ? (gapFilter !== undefined ? gapFilter : localGapFilter) : 'all';
  const setGapFilter = actions?.onGapFilterChange || setLocalGapFilter;
  useEffect(() => { setLocalGapFilter('all'); }, [course]);
  const filterBarRef = useRef(null);
  useEffect(() => {
    const bar = filterBarRef.current;
    const page = bar?.closest?.('.outline-page');
    if (!bar || !page || typeof window === 'undefined') return undefined;
    const syncTop = () => {
      const app = bar.closest('.study-app, .study-seat'), topbar = app?.querySelector('.topbar');
      const appBox = topbar ? app.getBoundingClientRect() : null;
      const top = topbar ? Math.max(0, Math.round((topbar.getBoundingClientRect().bottom - appBox.top) / drawnScale(app, appBox) - app.clientTop)) : 0;
      const next = `${top}px`;
      if (page.style.getPropertyValue('--outline-bar-top') !== next) page.style.setProperty('--outline-bar-top', next);
    };
    syncTop();
    document.addEventListener('scroll', syncTop, { capture: true, passive: true });
    window.addEventListener('resize', syncTop, { passive: true });
    return () => {
      document.removeEventListener('scroll', syncTop, { capture: true });
      window.removeEventListener('resize', syncTop);
    };
  }, [outline?.status]);
  const allRows = useMemo(() => outlineRows(outline, details, open), [outline, details, open]);
  const gapStats = useMemo(() => (gapLensEnabled ? collectOutlineGapStats(outline, details) : null), [gapLensEnabled, outline, details]);
  const filtered = useMemo(
    () => (gapLensEnabled
      ? filterOutlineWithLens(outline, details, open, activeQuery, activeGapFilter, gapStats)
      : filterOutline(outline, details, open, activeQuery)),
    [gapLensEnabled, outline, details, open, activeQuery, activeGapFilter, gapStats],
  );
  const rows = filtered.rows;
  // The chapters of a book of some chapters not built yet (#708): their rows say 未生成.
  const unbuilt = useMemo(() => new Set(outline?.book?.notes ? (outline.book.parts || []).filter(part => !part.written).map(part => part.id) : []), [outline]);
  const courseName = course === '' ? ui('未分类课程') : course;
  const deckSelect = outline?.decks?.length > 1 ? <Combobox className="outline-deck" label={ui('按题组筛选')} aria-label={ui('按题组筛选')} value={deckId} onChange={actions.chooseDeck}
    options={[{ value: '', label: ui('全部题组') }, ...outline.decks.map(deck => ({ value: deck.id, label: deck.title, hint: uiFormat('{0} 题', [deck.total]) }))]}
    searchPlaceholder={ui('搜索题组')} emptyText={query => uiFormat('没有叫「{0}」的题组', [query])} /> : null;
  const canOpenMasteryMap = Boolean(actions?.onOpenMasteryMap && outline?.status === 'ok' && (outline.book?.nodes?.length || outline.documents?.length));
  const header = (
    <PageHeader className="outline-header" back={{ label: actions?.backLabel || ui('返回学习库'), onClick: actions.onBack }} title={course === null ? ui('总纲') : uiFormat('总纲 · {0}', [courseName])}
      titleProps={{ tabIndex: -1, 'data-context-heading': true }}
      actions={canOpenMasteryMap ? <Button size="sm" variant="secondary" iconEnd="arrow-right" onClick={actions.onOpenMasteryMap}>{ui('掌握图谱')}</Button> : undefined}>
      {outline && <p className="outline-summary">
        <MasteryLine summary={outline.summary} title={courseName || ui('总纲')} />
        <span className="outline-summary__line">{courseLine(outline)}</span>
        <Tooltip layer content={outline.book ? bookWhatText(outline.limit) : whatText(outline.limit)}><span className="outline-what" tabIndex={0}>{ui('总纲是什么？')}</span></Tooltip>
      </p>}
      {(actions.onOpenBook || actions.onOpenSkeleton || actions.onOpenGraph) && <nav className="outline-view-links" aria-label={ui('课程视图')}>
        {actions.onOpenBook && <Button size="sm" variant="link" data-usage="outline.open-book" onClick={() => actions.onOpenBook()}>{ui('复习全书')}</Button>}
        {actions.onOpenSkeleton && <Button size="sm" variant="link" data-usage="outline.open-skeleton" onClick={actions.onOpenSkeleton}>{ui('知识骨架')}</Button>}
        {actions.onOpenGraph && <Button size="sm" variant="link" data-usage="outline.open-graph" onClick={actions.onOpenGraph}>{ui('知识图谱')}</Button>}
      </nav>}
    </PageHeader>
  );
  if (error && !outline) return <section className="page outline-page">{header}<ErrorState error={error} title={ui('没能打开总纲')} onRetry={actions.retry} /></section>;
  if (!outline) return <section className="page outline-page">{header}<LoadingState label={ui('正在读取总纲…')} /></section>;
  const nothing = outline.status === 'empty' || outline.total === 0, book = outline.book;
  // The one main button: none while questions are picked (the bar's is), and without an outline none while the course has no question (创建题组 is).
  const organise = <Organise book={book} documents={outline.documents} running={running} writing={writing} model={model} quiet={isPicked(pick) || (nothing && !book)}
    coverage={coverage} gate={gate} bookScale={bookScale} actions={actions} />;
  // With a current 复习全书 (nothing else is the main action) 打开书页 is the one primary button, and it comes first.
  const openMain = !isPicked(pick) && !mainAction(book);
  // 资料有更新: with a 复习全书, its own line (更新全书 organises the outline again too); else the outline's.
  // While the sample waits, the next build (重做样例 or 生成其余) reads the materials as they are now: no 更新全书 to suggest.
  const stale = book?.notes ? (book.notes.stale && !book.notes.sample ? ui('资料有更新，建议更新全书') : null) : book?.stale ? ui('资料有更新，建议重新整理') : null;
  // With an outline the book is the main action, so 创建题组 of a course without questions is the quiet one.
  const create = { label: ui('创建题组'), iconEnd: 'arrow-right', onClick: actions.onCreate };
  // While no 复习全书 is written, one line says what it is: inside the offer's box when there is no outline yet, else above the outline's line.
  const offer = !book && outline.status === 'ok' && outline.documents.length > 0;
  const bookIntro = !book?.notes && outline.status === 'ok' && outline.documents.length > 0 && <p className="outline-book-intro">{bookIntroText()}</p>;
  return (
    <section ref={pageRef} className="page outline-page">
      {header}
      {companionsSlot}
      {!offer && bookIntro}
      {book && <div className="outline-book-line">
        <p className="outline-book-line__basis">{basisText(book.orderBasis)}</p>
        {book.notes && actions.onOpenBook && <Button size={openMain ? undefined : 'sm'} variant={openMain ? 'primary' : 'secondary'} iconEnd="arrow-right" className="outline-book-line__open" onClick={() => actions.onOpenBook()}>{ui('打开书页')}</Button>}
        {stale && <p className="outline-book-line__stale" role="status">{stale}</p>}
        {book.from === null && actions.writeBook && <p className="outline-book-line__stale" data-old-outline="">
          <span>{ui('这份总纲是旧版本按资料名整理的，复习全书照旧按它写。')}</span>
          <Button size="sm" variant="secondary" icon="refresh" disabled={!model.ready} lock={busy} onClick={() => actions.writeBook(null, REBUILD_OUTLINE)}>{ui('用清点结果重新整理总纲')}</Button>
          <span>{ui('你的笔记会按位置对应过去；没有新知识点占到足够多页的，放进「未归位」。')}</span>
        </p>}
        {book.notes?.levels ? <p className="outline-book-line__coverage" data-book-levels="">{levelsText(book.notes.levels)}</p>
          : book.notes?.coverage?.total > 0 && <p className="outline-book-line__coverage">{bookCoverageText(book.notes.coverage)}</p>}
        {book.notes && unbuiltText(book.parts) && <p className="outline-book-line__coverage" data-book-unbuilt="">{unbuiltText(book.parts)}</p>}
        {organise}
      </div>}
      {offer && <section className="outline-organise" aria-label={ui('生成总纲')} data-tour="outline-organise">
        {bookIntro}
        <p className="outline-organise__text">{offerText(outline.documents.length)}</p>
        {organise}
      </section>}
      {nothing && <EmptyState icon="book" title={outline.status === 'empty' ? ui('还没有课程') : ui('这门课还没有题')}
        description={ui('在「创建题组」里从资料出题，题目会按资料的章节排进总纲。')} primary={book ? undefined : create} secondary={book ? create : undefined} />}
      {(allRows.length > 0 || deckSelect || filtered.filtering || activeGapFilter !== 'all') && <div ref={filterBarRef} className="outline-filter-bar" role="search" aria-label={ui('筛选总纲')}>
        <TextInput type="search" className="outline-filter-bar__search" value={activeQuery} onChange={event => setQuery(event.target.value)}
          placeholder={ui('搜索章节、知识点或题目…')} aria-label={ui('搜索章节、知识点或题目')} autoComplete="off" spellCheck={false} />
        {deckSelect}
        {filtered.filtering && <>
          <span className="outline-filter-bar__meta" aria-live="polite">{uiFormat('共 {0} 项匹配', [filtered.matchCount])}</span>
          <Button size="sm" variant="quiet" onClick={() => setQuery('')}>{ui('清除筛选')}</Button>
        </>}
        {gapLensEnabled && gapStats && (allRows.length > 0 || activeGapFilter !== 'all') && <div className="outline-gap-bar">
          <SegmentedControl size="sm" label={ui('缺口筛选')} value={activeGapFilter} onChange={setGapFilter} options={[
            { value: 'all', label: ui('全部') },
            { value: 'weak-due', label: uiFormat('薄弱与到期 ({0})', [gapStats.weakOrDueCount]) },
            { value: 'untested', label: uiFormat('尚无题目 ({0})', [gapStats.untestedCount]) },
          ]} />
          {gapStats.weakOrDueCount > 0 && actions.onPracticeWeakDue && (
            <Button size="sm" variant="secondary" iconEnd="arrow-right" className="outline-gap-bar__practice" lock={busy}
              onClick={() => actions.onPracticeWeakDue(gapStats.weakOrDueKeys)}>
              {uiFormat('专练薄弱与到期 ({0} 处)', [gapStats.weakOrDueCount])}
            </Button>
          )}
        </div>}
      </div>}
      {rows.length === 0 && activeGapFilter !== 'all' && (
        <div className="outline-filter-empty" role="status">
          <span>{activeGapFilter === 'weak-due' ? ui('当前筛选下没有薄弱或到期的小节。') : ui('当前筛选下没有尚未出题的章节或知识点。')}</span>
          <Button size="sm" variant="quiet" onClick={() => setGapFilter('all')}>{ui('显示全部')}</Button>
        </div>
      )}
      {rows.length === 0 && activeGapFilter === 'all' && filtered.filtering && <p className="outline-filter-empty" role="status">{ui('没有匹配的章节或题目。')}</p>}
      {rows.length > 0 && <OutlineTree rows={rows} details={details} pick={pick} papers={book?.papers || 0} unbuilt={unbuilt} modelReady={model.ready} onToggle={actions.toggle} onPick={actions.onPick} onPickCard={actions.onPickCard}
        onPractice={actions.onPracticeRow} onGapHint={actions.onGapHint} onGoGenerateRow={gapLensEnabled ? actions.onGoGenerateRow : undefined}
        onOpenSources={actions.onOpenSources} onOpenSource={actions.onOpenSource} onOpenBook={book?.notes ? actions.onOpenBook : undefined}
        onReadMore={actions.readMore} label={ui('总纲')} />}
      {isPicked(pick) && <div className="outline-bar" role="region" aria-label={ui('已选的题')}>
        {picked ? <span className="outline-bar__count" aria-live="polite">{pickedText(picked.total)}</span> : <LoadingState inline className="outline-bar__count" label={ui('正在计算…')} />}
        {picked?.capped && <small className="outline-bar__note">{cappedText(picked.total, picked.limit)}</small>}
        <Button size="sm" variant="quiet" onClick={actions.clearPick}>{ui('清除')}</Button>
        <Button size="sm" variant="primary" iconEnd="arrow-right" disabled={!picked?.total} lock={busy} onClick={actions.practisePicked}>
          {startPickedText(picked ? Math.min(picked.total, picked.limit) : 0)}</Button>
      </div>}
    </section>
  );
}
