import React, { useMemo, useRef, useState } from 'react';
import { errorMessage, getUiLanguage, ui, uiFormat } from '../../i18n.js';
import { useToast } from '../../components/index.js';
import { relatedTaskItems } from '../../DailyPlan.jsx';
import { ReaderHeading } from '../../document-preview/RenameTitle.jsx';
import { documentSourceIds } from '../../../lib/contracts/materials/document-groups.js';
import { draftToOpen } from '../../document-preview/practice/practice-range.js';
import { formatQuoteForNote, questionNoteCourse, questionNoteRef, questionNoteTitle } from '../../review/question-note.js';
import { hasContext, pageAvailable } from '../../capabilities.js';
import { useApp } from '../app-context.js';
import { useStudyBusy } from '../../study-context.jsx';
import ReaderRun from './ReaderRun.jsx';
import { openCompanionTarget, resolveSourceCompanionTarget } from '../../companions/companion-ref.js';

/* The reader of a material, wherever it is shown: the full-size dialog (SourceReaderDialog) or the 对照栏 beside a question on a wide practice page (#1012,
   ui/review/SourceColumn.jsx). One set of DocumentViewer props, so both are the same reader with the same actions; only what belongs to the place differs:
   - the dialog has 回到这道题 (it covers the question) and the reader's own round (本节题目 › 在这里做, #1013);
   - the column has neither (the question is beside it, and is where a round is answered: 做这几页的题 starts it there), opens at the question's place
     (fromQuestion) and takes the places of the next questions as seeks (its own `seek`, `onSeekMissed`).
   `onClose()` closes whichever it is; what leaves the reader for another page closes it first. */

/** { source, title, viewer }: the material of `modal` (a reader modal: source, quote, peekPage, pickPages, resume, back, reread), its heading, and the
    DocumentViewer props. `column`: shown beside the question instead of over it. */
export function useSourceReader({ modal, onClose, column = false }) {
  const { data, host, core, nav, learn, intents, drafts, dailyPlan, selectionNotices, settingsEntry, set, session } = useApp();
  const studyBusy = useStudyBusy();
  const { call, act, refresh } = core;
  const busy = studyBusy || Boolean(core.busy);
  const toast = useToast();
  const source = modal.source;
  const canGenerate = pageAvailable(data, 'generate');
  const canPractice = hasContext(data, 'bank') && hasContext(data, 'study');
  const canDraft = pageAvailable(data, 'draft');
  const canBank = hasContext(data, 'bank');
  // 本节题目 (#1013): the round of 做这几页的题, answered beside the text (ReaderRun) instead of on the practice page; an open round of the same
  // questions is taken up, so the panel never closes the round the practice page shows.
  const inlinePractice = useMemo(() => ({ start: (refs, reading, then) => intents.practiceFromReading({ refs, reading }, { then, takeUp: true }), Run: ReaderRun }), [intents]);
  // The reader is over (or beside) the page: a Settings page opened from it is not seen unless the reader goes (the host's own model settings open beside it and the reader stays).
  const openSettings = (section) => { onClose(); settingsEntry.openSettings(section); };
  const openModelSettings = () => { if (!host.openModelSettings) onClose(); settingsEntry.openModelSettings(); };
  // What the reader's 更多 adds (the rename, today's tasks, the question sets): they were buttons above the reader, and are items of its menu now.
  const [renameRequest, setRenameRequest] = useState(0);
  // Made again only when what they show changes (their actions read the page's latest services), so a page render does not draw the reader again.
  const live = useRef(null);
  live.current = { onClose, nav, learn, dailyPlan };
  const planState = dailyPlan?.state, planBusy = dailyPlan?.busy;
  const moreItems = useMemo(() => !source ? [] : [
    ...(data.sources?.some(item => item.id === source.id) ? [{ id: 'rename', icon: 'edit', label: ui('重命名…'), run: () => setRenameRequest(count => count + 1) }] : []),
    ...(dailyPlan ? relatedTaskItems({ plan: { state: planState, busy: planBusy, complete: (id) => live.current.dailyPlan.complete(id) }, reference: { root: data.root, kind: 'source', id: source.id },
      onBoard: () => { live.current.onClose(); live.current.nav.navigate('board'); } }) : []),
    ...(canBank ? (source.usedBy || []) : []).map(deck => ({ id: `deck:${deck.kind}:${deck.id}`, icon: 'book', label: deck.archived ? uiFormat('{0} · 已归档', [deck.title]) : deck.title, hint: ui('题组'),
      disabled: busy || deck.kind === 'draft' || !canPractice, run: () => live.current.learn.openLearningTarget({ kind: 'deck', id: deck.id }) })),
  ], [source, data.sources, data.root, !!dailyPlan, planState, planBusy, canBank, canPractice, busy]); // eslint-disable-line react-hooks/exhaustive-deps -- the plan is read through its state and busy
  // 今日 「重读 N 段」 (#1018): 已重读 keeps the time on the mark (materials.marks.seen), then the reader moves on to the next valid passage; after the last one it stays where it is.
  const rereadItems = modal.reread?.items || [], rereadAt = modal.reread?.index ?? 0, rereadItem = rereadItems[rereadAt];
  const findValidReread = (from, step) => {
    for (let i = from; i >= 0 && i < rereadItems.length; i += step) {
      const candidate = rereadItems[i];
      const found = data.sources?.find(item => item.id === candidate?.selection?.sourceId)
        || (step < 0 && candidate?.selection?.sourceId === source?.id ? source : null);
      if (found) return { index: i, item: candidate, source: found };
    }
    return null;
  };
  const prevMatch = findValidReread(rereadAt - 1, -1);
  const reread = source && rereadItem ? { position: rereadAt + 1, total: rereadItems.length,
    ...(prevMatch ? { onPrev: () => {
      set.setModal({ ...modal, source: { ...prevMatch.source, selection: prevMatch.item.selection }, quote: prevMatch.item.selection.quote, reread: { items: rereadItems, index: prevMatch.index } });
    } } : {}),
    onDone: async () => {
      try {
        await call('materials.marks.seen', { sourceId: rereadItem.selection.sourceId, revision: rereadItem.revision, id: rereadItem.id });
      } catch (cause) { toast.error(errorMessage(cause)); return; }
      void refresh();
      const nextMatch = findValidReread(rereadAt + 1, 1);
      if (nextMatch) { set.setModal({ ...modal, source: { ...nextMatch.source, selection: nextMatch.item.selection }, quote: nextMatch.item.selection.quote, reread: { items: rereadItems, index: nextMatch.index } }); return; }
      toast.success(ui('今天要重读的段落都读完了'));
      set.setModal({ ...modal, reread: null });
    } } : null;
  const run = session?.run;
  const activeRun = run?.card?.id && !run.complete && run.mode !== 'exam' ? run : null;
  const onAppendQuestionNote = activeRun ? async (passage) => {
    const block = formatQuoteForNote({
      quote: passage?.quote,
      title: passage?.title || source.document?.title || source.title || '',
      page: passage?.page ?? source.document?.page,
      slides: !!passage?.slides,
    });
    if (!block) return;
    try {
      const created = await call('note.create', {
        title: questionNoteTitle(questionNoteCourse(activeRun, data?.decks)),
        cards: [questionNoteRef(activeRun)],
        reuse: true,
        prefill: true,
        language: getUiLanguage(),
      });
      const noteId = created?.id;
      if (!noteId) return;
      const note = await call('note.get', { id: noteId });
      const existing = String(note?.markdown ?? '');
      if (!existing.includes(block)) {
        const markdown = existing.trimEnd() ? `${existing.trimEnd()}\n\n${block}` : block;
        await call('note.save', { id: noteId, markdown, expectedRevision: note?.revision ?? 0 });
        void refresh();
      }
      toast.success(ui('已记入本题笔记'));
    } catch (cause) {
      toast.error(errorMessage(cause));
    }
  } : undefined;
  const title = source
    ? <ReaderHeading data={data} source={source} act={act} call={call} renameRequest={renameRequest}
      onRenamed={(done) => toast.success(done.status === 'renamed' ? uiFormat('已重命名为「{0}」', [done.title]) : ui('名称没有变化'))} />
    : ui('资料不可用');
  const companionTarget = useMemo(
    () => (source ? resolveSourceCompanionTarget({ source, quote: modal.quote, courses: data?.courses, sources: data?.sources }) : null),
    [source, modal.quote, data?.courses, data?.sources],
  );
  const viewer = !source ? null : {
    source, quote: modal.quote, moreItems, call, data, host, generateDisabled: busy,
    onOpenCompanion: companionTarget ? () => openCompanionTarget(set.setModal, companionTarget) : undefined,
    onOpenModelSettings: openModelSettings, onOpenSettings: openSettings,
    onGenerate: canGenerate ? () => intents.goGenerate({ sourceIds: documentSourceIds(data.sources, source.id), remember: true, closeModal: true }) : undefined,
    onPublished: () => refresh(), onOpenCard: canBank ? (reference) => { onClose(); learn.openLearningTarget({ kind: 'card', ...reference }); } : undefined,
    onOpenDeck: canPractice ? (deckId) => learn.openLearningTarget({ kind: 'deck', id: deckId }) : undefined,
    onPractice: canPractice ? ({ deckId, cardIds }) => learn.openLearningTarget({ kind: 'cards', deckId, cardIds }) : undefined,
    onPracticePages: canPractice ? intents.practiceFromReading : undefined, inlinePractice: canPractice && !column ? inlinePractice : undefined,
    onGeneratePages: canGenerate ? (ids) => intents.goGenerate({ sourceIds: ids, remember: true, closeModal: true }) : undefined, resume: modal.resume,
    onOpenDraftPages: canDraft ? (draftIds) => {
      // The questions of these pages are still in a draft: the same 草稿 page the home card and 检查草稿 open.
      const draft = draftToOpen(draftIds, data.drafts);
      if (!draft) { toast.error(ui('这份草稿已经不在了，可能已发布或删除。')); return; }
      onClose(); drafts.openDraft(draft, { navigation: true });
    } : undefined,
    /* 用 MinerU 重新转换 (#1001): the one PDF 解析 entry of 添加资料, with this PDF and its course; the reader gives way to it. */
    reread, onReconvert: (file) => set.setModal({ type: 'add', ...(source.courses?.[0] ? { course: source.courses[0] } : {}), resumeConversion: file }),
    backLabel: modal.back && !column ? ui('回到这道题') : undefined, onBack: modal.back && !column ? onClose : undefined, fromQuestion: column && !!modal.back,
    // 按页做题's guide is the dialog's: beside the question the material is there to be read against it (P still opens 做这几页的题).
    peekPage: modal.peekPage, pickPages: !!modal.pickPages && !column,
    onStarted: (started) => { selectionNotices.track(started.jobId); return refresh(); },
    onGenerateStarted: () => refresh(),
    onCaseFromPassage: canGenerate ? (passage) => intents.goGenerate({ source: 'case', remember: true, closeModal: true,
      caseInitial: { sourceIds: documentSourceIds(data.sources, source.id), focus: passage.quote, nonce: Date.now() } }) : undefined,
    onAppendQuestionNote,
  };
  return { source, title, viewer: useSteadyFunctions(viewer) };
}

/* The props with steady functions: each function prop is one wrapper for the reader's life that calls the latest function, so a render of the page that
   only made new closures (a key typed in the question beside the 对照栏) gives a memoised reader the same props. A prop that is a function or not
   (an action offered or not) still changes the props. */
function useSteadyFunctions(props) {
  const latest = useRef(props), wrappers = useRef({});
  latest.current = props;
  if (!props) return props;
  const steady = {};
  for (const [key, value] of Object.entries(props)) {
    steady[key] = typeof value !== 'function' ? value : (wrappers.current[key] ||= (...args) => latest.current?.[key]?.(...args));
  }
  return steady;
}
