import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, Dialog, InlineConfirm, LoadingState, Menu, Tooltip } from '../components/index.js';
import BookFlip from './BookFlip.jsx';
import BookHistory from './BookHistory.jsx';
import BookLookup from './BookLookup.jsx';
import BookConfusables from './BookConfusables.jsx';
import BookExamKit from './BookExamKit.jsx';
import BookCheatSheet from './BookCheatSheet.jsx';
import CrunchDay from './CrunchDay.jsx';
import MockPaper from './MockPaper.jsx';
import { AiFoldContext } from './ai-fold.js';
import { fileOptionsOf } from './model.js';
import { plannedLookup } from './book-parts.js';
import { bookLookup } from '../../lib/contracts/book/navigation.js';
import { deferredView } from '../deferred-view.jsx';

// CodeMirror and its Markdown/HTML/JavaScript grammars arrive only when 编辑这个知识点 opens, not with the workspace (#561).
const BookEditor = deferredView(() => import('./BookEditor.jsx'), { loading: () => <LoadingState label={ui('正在打开编辑器…')} /> });

/* The review book's views that are not the reading surface (docs/review-book.md "More"), each reached from 「⋯ 更多」: the editor of one point and 翻看 take
   the page's place with 「完成 · 回到阅读」 (back at the same point); 速查页 and the mock paper open in a dialog over the book (整本书 › 发给主会话 opens nothing: ui/book/more-actions.js). Each wraps
   today's component unchanged (S4 replaces the editor, S5 翻看 and the mock paper). */

/** The row on top of a view that took the page's place: what it is, and the way back to reading. */
function ModeBar({ title, actions, onDone }) {
  return (
    <div className="book-mode__bar">
      <p className="book-mode__title">{title}</p>
      {actions}
      <Button size="sm" variant="secondary" icon="arrow-left" className="book-mode__done" onClick={onDone}>{ui('完成 · 回到阅读')}</Button>
    </div>
  );
}

/** While `on` (unsaved edits in the editor), closing or reloading the tab asks first (the browser's own question). */
export function useUnsavedWarning(on) {
  useEffect(() => {
    if (!on || typeof window === 'undefined') return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [on]);
}

/** The point's files in the editor, the explanation first (the file picker still lists every file of the book). */
export const editFile = (book, step) => (step?.hid === 'unplaced' ? book.unplaced.file : step?.node.files?.gen ?? null);

export function pointStructureItems({ step, dirty = false }) {
  if (!step?.node || step.hid === 'unplaced') return [];
  return [
    { id: 'rename', label: ui('改名…'), disabled: dirty },
    { id: 'move', label: ui('移动到…'), disabled: dirty },
    { id: 'delete', label: ui('删除这个知识点…'), disabled: dirty, danger: true },
  ];
}

/** 编辑这个知识点: the editor on the point's files. Leaving with unsaved text asks first (`leaving`: what to do once the learner agrees; onStay keeps editing). */
export function EditView({ book, step, theme, root, onChanged, onDirty, onSaving, dirty, leaving, onLeave, onStay, onStructure, onDone }) {
  const discarded = useRef(false), box = useRef(null);
  // 继续编辑 puts the focus back in the text (on <body> the next key would fire an app shortcut).
  const text = useMemo(() => ({ get current() { return box.current?.querySelector('.cm-content') ?? null; } }), []);
  const [file, setFile] = useState(() => editFile(book, step) ?? Object.keys(book.files)[0]);
  const title = step ? uiFormat('编辑 · {0}', [[step.node.number, step.node.title].filter(Boolean).join(' ')]) : ui('编辑');
  const items = onStructure ? pointStructureItems({ step, dirty }) : [];
  const actions = items.length ? <Menu label={ui('知识点结构')} items={items} onSelect={kind => onStructure({ kind, node: step.node })}
    trigger={({ props, ref }) => <Tooltip layer content={dirty ? ui('还有没保存的改动') : null}>
      <Button ref={ref} variant="quiet" size="sm" icon="more" data-book-structure-menu="" {...props}>{ui('知识点结构')}</Button>
    </Tooltip>} /> : null;
  return (
    <section ref={box} className="book-mode" aria-label={ui('编辑这个知识点')}>
      <ModeBar title={title} actions={actions} onDone={onDone} />
      {leaving && <InlineConfirm title={ui('还有没保存的改动')} confirmLabel={ui('丢掉改动，离开')} cancelLabel={ui('继续编辑')} returnFocusRef={text} onConfirm={() => { discarded.current = true; onLeave(); }} onCancel={onStay}>
        {ui('离开编辑会丢掉这些改动；先按「保存」就不会丢。')}</InlineConfirm>}
      <BookEditor key={book.course} book={book} file={file && book.files[file] ? file : Object.keys(book.files)[0]} onPick={setFile} onChanged={onChanged} onDirty={onDirty} onSaving={onSaving} theme={theme} root={root} discarded={discarded} />
    </section>
  );
}

/** 翻看: the points in the plan's order, their 易错点 first; a point's 「在书里看这个知识点」 goes back to reading at it. */
export function FlipView({ book, crunch, course, handlers, aiFold, drill = false, onMark, onMarkStuck, onGo, onMockStarted, onDone }) {
  return (
    <section className="book-mode" aria-label={ui('翻看')}>
      <ModeBar title={ui('翻看 · 易错点多的在前')} onDone={onDone} />
      {/* Drawn once the plan is read, so its order does not change under the learner (nor under the way back after practice). */}
      {crunch ? <AiFoldContext.Provider value={aiFold}><BookFlip book={book} crunch={crunch} course={course} handlers={handlers} drill={drill} onMark={onMark}
        onMarkStuck={onMarkStuck} onGo={onGo} onMockStarted={onMockStarted} /></AiFoldContext.Provider> : <LoadingState label={ui('正在排期末一周…')} />}
    </section>
  );
}

/** 速查表 (#710 S5): the dense printable sheet takes the page's place; a point's code in it goes back to reading at that point. */
export function CheatView({ book, onGo, onDone }) {
  return (
    <section className="book-mode" aria-label={ui('速查表')}>
      <ModeBar title={ui('速查表')} onDone={onDone} />
      <BookCheatSheet book={book} onGo={onGo} />
    </section>
  );
}

/** 今天读哪几节: today's day of the plan, under the bar (the same day the home's 期末一周 card shows). */
export function TodayPanel({ course, crunch, day, points, onRead, onPractice, onMarkRead, onFlip, onMockStarted }) {
  return (
    <section className="book-today" aria-label={ui('今天读哪几节')}>
      <CrunchDay course={course} daysLeft={crunch.daysLeft} day={day} points={points} onRead={onRead} onPractice={onPractice} onMarkRead={onMarkRead}
        onFlip={onFlip} onMockStarted={onMockStarted} />
    </section>
  );
}

/** 速查页 in a dialog (without its 目录, which the page has): a code opens the reading surface at that point (a 术语卡's number: at that card) and closes the dialog.
    `parts`: the parts the course's 定制方案 asks for (./book-parts.js; null: every part). */
export function LookupDialog({ book, parts = null, pair = null, confusableDrill = false, onGo, onCard, onCompileLab, onMarkStuck, onPracticePair, stuckHids = null, onClose }) {
  const lookup = useMemo(() => pair ? null : plannedLookup(bookLookup(book, book), parts), [book, parts, pair]);
  const selected = useMemo(() => pair ? [pair] : [], [pair]);
  const go = hid => { onClose(); onGo(hid); };
  const card = onCard && ((hid, code) => { onClose(); onCard(hid, code); });
  return (
    <Dialog title={ui(pair ? '对照自测' : '速查页')} size="lg" className="book-lookup-dialog" onClose={onClose}>
      {pair ? <BookConfusables confusables={selected} drill={confusableDrill} initialMode="match" onGo={go} onCard={card}
        onCompileLab={onCompileLab} onMarkStuck={onMarkStuck} onPracticePair={onPracticePair} stuckHids={stuckHids} />
        : lookup && <BookLookup lookup={lookup} toc={false} confusableDrill={confusableDrill} onCompileLab={onCompileLab} onMarkStuck={onMarkStuck}
          onPracticePair={onPracticePair} stuckHids={stuckHids} onGo={go} onCard={card} />}
    </Dialog>
  );
}

/** 答题模板 in a dialog, next to 速查页 (#710 S4): a point code opens the reading surface at that point and closes the dialog. */
export function KitDialog({ book, drill = false, onGo, onMarkStuck, stuckHids = null, onClose }) {
  return (
    <Dialog title={ui('答题模板')} size="lg" className="book-kit-dialog" onClose={onClose}>
      <BookExamKit book={book} drill={drill} onMarkStuck={onMarkStuck} stuckHids={stuckHids} onGo={hid => { onClose(); onGo(hid); }} />
    </Dialog>
  );
}

/** 版本历史 in a dialog from 「⋯ 更多」 (#489): inspects any file's versions + diff and the book's structure history without opening CodeMirror. */
export function HistoryDialog({ book, step, onChanged, onClose }) {
  const options = useMemo(() => fileOptionsOf(book), [book]);
  const initial = () => {
    const stepMine = step?.hid === 'unplaced' ? book.unplaced.file : step?.node?.files?.mine;
    if (stepMine && book.history?.[stepMine]) return stepMine;
    const withHistory = options.find(opt => book.history?.[opt.value]);
    return withHistory?.value ?? stepMine ?? options[0]?.value ?? '';
  };
  const [file, setFile] = useState(initial);
  const currentFile = file && book.files[file] ? file : (options[0]?.value ?? '');
  return (
    <Dialog title={ui('版本历史')} size="lg" className="book-history-dialog" onClose={onClose}>
      <BookHistory course={book.course} book={book} file={currentFile} fileOptions={options} onPickFile={setFile} onRestored={onChanged} />
    </Dialog>
  );
}

/** 出一套模拟卷: today's points when the plan has a day, else the whole book; it asks what the paper would take at once. */
export function MockDialog({ course, pointIds, onStarted, onClose }) {
  return (
    <Dialog title={ui('出一套模拟卷')} size="sm" className="book-mock-dialog" onClose={onClose}>
      <MockPaper course={course} pointIds={pointIds} autoAsk onCancel={onClose} onStarted={run => { onClose(); onStarted?.(run); }} />
    </Dialog>
  );
}
