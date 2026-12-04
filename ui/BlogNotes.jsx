import { errorMessage, ui, uiFormat } from "./i18n.js";
import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { handleSaveKeyDown } from "./editor/save-shortcut.js";
import { deferredView } from "./deferred-view.jsx";
import noteCss from "./blog-notes.css";
import { useInjectCss } from "./shared.js";
import { renderNoteMarkdown } from "./note-markdown.js";
import PageScope, { courseMatcher, usePageScope } from './PageScope.jsx';
import { draftKey, readDraft, writeDraft, clearDraft } from './writing-drafts.js';
import { ReadingBlock, ReadingSettingsButton } from "./reading-settings/ReadingSettings.jsx";
import LocalImagePicker from './LocalImagePicker.jsx';
import { useSciencePreferences } from './SciencePreferences.jsx';
import DailyRecap from './DailyRecap.jsx';
import { recapTimeZone } from './useDailyRecap.js';
import { existingNoteMaterial } from './DailyRecap-material.js';
import { Button, CheckboxInput, ConfirmDialog, Dialog, Icon, InlineMessage, LoadingState, Menu, PageHeader, SegmentedControl, TextInput, useToast } from './components/index.js';
import { useStudy } from './study-context.jsx';
import NoteDraft from './NoteDraft.jsx';
import { modelReadiness } from './generation-status.js';
import { useUndoable } from './use-undoable.js';
import { noteAutoTitle, parseCiteHref } from '../lib/contexts/notes/note-links.js';
import { buildNotePracticeScope, countNotesWithCards, filterNotesWithCards } from './notes-practice-bridge.js';

const MarkdownCodeEditor = deferredView(() => import('./editor/MarkdownCodeEditor.jsx'), {
  loading: () => <LoadingState label={ui('正在打开编辑器…')} />,
});
const DocumentViewer = deferredView(() => import('./document-preview/DocumentViewer.jsx'), {
  loading: () => <LoadingState label={ui('正在打开资料…')} />,
});

const csdnEditor = "https://mp.csdn.net/mp_blog/creation/editor";
const isDailyNote = note => note?.kind?.startsWith('daily-recap') === true;
const NOTE_KINDS = [
  { value: 'all', label: '全部' },
  { value: 'daily', label: '每日总结' },
  { value: 'topic', label: '专题笔记' },
];
const writingStamp = note => JSON.stringify([note?.title, note?.markdown, isDailyNote(note) ? null : note?.cards]);
export const SPLIT_NOTE_MIN_WIDTH = 1100;
export const isSplitNoteViewport = width => Number(width) >= SPLIT_NOTE_MIN_WIDTH;
export const resolveNoteEditLayout = (preferred, wide) => {
  if (preferred === 'split') return wide ? 'split' : 'edit';
  return preferred === 'preview' ? 'preview' : 'edit';
};

/** What a row of the list says (#1711). A title given by itself shows as its date, with its course only while the list holds every course; the learner's
    own title stays as written (the stored titles never change). A recap whose title no longer says its day gets it among the facts on the right. */
function rowWords(item, course) {
  const auto = noteAutoTitle(item);
  const title = auto ? [auto.day, course === '*' && auto.course].filter(Boolean).join(' · ') : item.title;
  if (!isDailyNote(item)) return { title, facts: [uiFormat('{0} 题', [item.cardCount]), item.status === 'published' ? ui('已发布笔记') : ui('笔记草稿')] };
  const day = item.daily?.day;
  return { title, facts: [item.kind === 'daily-recap-history' && ui('课程合并前的学习总结'), day && !title.includes(day) && day,
    uiFormat('已练习 {0} 题', [item.daily?.answeredCount ?? item.cardCount])].filter(Boolean) };
}

export default function BlogNotes({ data, initialId, initialNote = null, initialEditing = false, initialEditLayout = 'edit', wideViewport, onSelect, onBack, backLabel, onOpenCard, onOpenSource, onPracticeCards, onRecapSettings, onModelSettings, theme = "dark" }) {
  const { call, act, busy } = useStudy();
  const science = useSciencePreferences();
  const toast = useToast();
  useInjectCss(noteCss, "study-blog-notes");
  const [rememberedId, rememberId] = usePageScope(data.root, 'notes-open', '');
  const [id, changeId] = useState(initialId || rememberedId), [note, setNote] = useState(initialNote);
  const [course, setCourse] = usePageScope(data.root, 'notes', data.focus?.course ?? '*');
  const [saving, setSaving] = useState(false), [publishing, setPublishing] = useState(false), [serverVersion, setServerVersion] = useState(null);
  const current = useRef(initialNote), identity = useRef(null), pending = useRef(false);
  const setId = next => { changeId(next); rememberId(next); onSelect?.(next); };
  const [home, setHome] = useState(data.csdnHome || "");
  const [dialog, setDialog] = useState('');
  // Browser storage refused the recovery copy: say it once beside the editor, never as a toast per keystroke.
  const [storageWarning, setStorageWarning] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(null);
  const [lookup, setLookup] = useState(null), [link, setLink] = useState("");
  const [query, setQuery] = useState(""), [results, setResults] = useState([]);
  const [picked, setPicked] = useState([]), [newTitle, setNewTitle] = useState("");
  const [editing, setEditing] = useState(initialEditing), [materialSaved, setMaterialSaved] = useState(false);
  const [withCardsOnly, setWithCardsOnly] = useState(false);
  const [composing, setComposing] = useState(false), composeId = useId();
  const [noteKind, setNoteKind] = useState('all');
  const [preferredLayout, setPreferredLayout] = usePageScope(data.root, 'notes-edit-layout', initialEditLayout);
  const [measuredWide, setMeasuredWide] = useState(() => (typeof window !== 'undefined' ? isSplitNoteViewport(window.innerWidth) : false));
  useEffect(() => {
    if (wideViewport !== undefined || typeof window === 'undefined') return undefined;
    const sync = () => setMeasuredWide(isSplitNoteViewport(window.innerWidth));
    sync();
    window.addEventListener('resize', sync, { passive: true });
    return () => window.removeEventListener('resize', sync);
  }, [wideViewport]);
  const canSplit = wideViewport !== undefined ? Boolean(wideViewport) : measuredWide;
  const activeEditLayout = resolveNoteEditLayout(preferredLayout, canSplit);
  const showEditPane = activeEditLayout === 'edit' || activeEditLayout === 'split';
  const showPreviewPane = activeEditLayout === 'preview' || activeEditLayout === 'split';
  const deferredMarkdown = useDeferredValue(note?.markdown || '');
  const livePreviewHtml = useMemo(
    () => (editing && showPreviewPane ? renderNoteMarkdown(deferredMarkdown) : ''),
    [editing, showPreviewPane, deferredMarkdown],
  );
  const editLayoutOptions = useMemo(() => [
    { value: 'edit', label: ui('编辑') },
    { value: 'preview', label: ui('预览') },
    ...(canSplit ? [{ value: 'split', label: ui('双栏对照') }] : []),
  ], [canSplit]);
  const [savedWriting, setSavedWriting] = useState(() => initialNote ? writingStamp(initialNote) : '');
  // 删除这篇笔记 asks nothing (a note is not a source or a question): the note closes and leaves the list at once, the notice offers 撤销, and the host deletes it
  // (note.delete, which also stops a draft being written for it) when that notice leaves (ui/undoable.js).
  const undoable = useUndoable(), openId = useRef(id);
  openId.current = id;
  useEffect(() => { if (initialId) changeId(initialId); }, [initialId]);
  useEffect(() => { rememberId(id); onSelect?.(id); }, [id, data.root, onSelect]); // eslint-disable-line react-hooks/exhaustive-deps
  function applyNote(next) {
    if (next.title !== current.current?.title || next.markdown !== current.current?.markdown) setMaterialSaved(false);
    current.current = next; setNote(next);
  }
  function restore(next) {
    setSavedWriting(writingStamp(next));
    const key = draftKey(data.root, 'note', next.id);
    if (next.status === 'published' && !isDailyNote(next)) {
      clearDraft(key);
      setServerVersion(null);
      applyNote(next);
      return;
    }
    const recovery = readDraft(key);
    setServerVersion(recovery && recovery.value.baseRevision !== next.revision ? next : null);
    applyNote(recovery ? { ...next, ...recovery.value, revision: next.revision } : next);
    if (recovery) toast.info(ui('已恢复尚未保存的输入'));
  }
  useEffect(() => {
    const token = { root: data.root, id };
    identity.current = token;
    current.current = null;
    setNote(null); setLookup(null); setLink(''); setDialog(''); setSaving(false); setPublishing(false); setServerVersion(null); setEditing(false); setMaterialSaved(false); setSavedWriting(''); setConfirmLeave(null); pending.current = false;
    if (id) call('note.get', { id }).then(next => { if (identity.current === token) restore(next); })
      .catch(error => { if (identity.current === token) toast.error(error); });
    return () => { if (identity.current === token) identity.current = null; };
  }, [call, data.root, id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Published longform is kept at the public article, including recovery copies.
  useEffect(() => {
    for (const item of data.notes || []) if (item.status === 'published' && !isDailyNote(item)) clearDraft(draftKey(data.root, 'note', item.id));
  }, [data.root, data.notes]);
  const summary = (data.notes || []).find((item) => item.id === id);
  useEffect(() => {
    if (!id || !summary || !(note?.generation?.status === 'running' && summary.generation?.status !== 'running' || summary.status === 'published' && note?.status !== 'published' || note?.kind === 'daily-recap' && summary.updatedAt !== note.updatedAt)) return;
    const token = identity.current;
    call('note.get', { id }).then(next => { if (identity.current === token) restore(next); })
      .catch(error => { if (identity.current === token) toast.error(error); });
  }, [call, id, note?.generation?.status, note?.status, summary?.generation?.status, summary?.status, summary?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const daily = isDailyNote(note), writable = note?.status === 'draft' || daily;
  const dirty = writable && writingStamp(note) !== savedWriting;
  const guardLeave = (nextAction) => {
    if (dirty && storageWarning) setConfirmLeave(() => nextAction);
    else nextAction();
  };
  function discardDraft() {
    if (!note) return;
    clearDraft(draftKey(data.root, 'note', note.id));
    const token = identity.current;
    call('note.get', { id: note.id }).then(next => { if (identity.current === token) restore(next); })
      .catch(error => { if (identity.current === token) toast.error(error); });
  }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: recapTimeZone(data.settings?.dailyRecap), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const within = courseMatcher(data, course);
  const notes = (data.notes || []).filter(item => !undoable.hidden(item.id)).filter(item => course === '*' || (course === '' ? !item.courses?.length : (item.courses || []).some(within)))
    .sort((left, right) => Number(right.kind === 'daily-recap' && right.daily?.day === today) - Number(left.kind === 'daily-recap' && left.daily?.day === today)
      || String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')));
  const matchingKind = noteKind === 'all' ? notes : notes.filter(item => isDailyNote(item) === (noteKind === 'daily'));
  const linkedNotesCount = countNotesWithCards(matchingKind);
  const canFilterLinked = linkedNotesCount > 0 && linkedNotesCount < matchingKind.length;
  const shownNotes = filterNotesWithCards(matchingKind, canFilterLinked && withCardsOnly);
  const practicePlan = note ? buildNotePracticeScope(note, data?.decks) : null;
  const publishLabel = ui('公开成文与 CSDN 发布');
  const canCompose = noteKind !== 'daily';
  function edit(patch) {
    const next = { ...current.current, ...patch };
    applyNote(next);
    try { writeDraft(draftKey(data.root, 'note', next.id), { title: next.title, markdown: next.markdown,
      cards: next.cards, baseRevision: next.revision }); }
    catch { setStorageWarning(true); }
  }
  async function persistCurrent() {
    const token = identity.current, submitted = current.current;
    const key = draftKey(data.root, 'note', submitted.id), recovery = readDraft(key);
    const saved = await call('note.save', { id: submitted.id, title: submitted.title,
      markdown: submitted.markdown, ...(!isDailyNote(submitted) ? { cards: submitted.cards } : {}), expectedRevision: submitted.revision });
    if (recovery) clearDraft(key, recovery.revision);
    if (identity.current !== token) return saved;
    if (current.current?.status === 'published' && !isDailyNote(current.current)) return saved;
    setSavedWriting(writingStamp(saved));
    setServerVersion(null);
    if (current.current === submitted) applyNote(saved);
    else {
      // The save confirms only the submitted text. Keep later typing and move
      // its base revision forward so its next explicit save can succeed.
      applyNote({ ...current.current, revision: saved.revision });
      edit({});
    }
    return saved;
  }
  async function perform(work, { lockEditing = false } = {}) {
    if (pending.current) return;
    const token = identity.current;
    pending.current = true; setSaving(true); setPublishing(lockEditing);
    const live = () => identity.current === token;
    try { await work(live); }
    catch (error) { if (live()) toast.error(errorMessage(error)); }
    finally { if (live()) { pending.current = false; setSaving(false); setPublishing(false); } }
  }
  async function save() {
    return perform(async live => { await persistCurrent(); if (live()) toast.success(ui(daily ? '合集已保存' : '草稿已保存')); });
  }
  const saveShortcutRef = useRef(null);
  saveShortcutRef.current = () => {
    if (!editing || !writable || publishing || note?.generation?.status === "running") return;
    if (dirty) void save();
    else toast.info(ui("已是最新"));
  };
  async function returnToReading() {
    if (!dirty) { setEditing(false); return; }
    return perform(async live => {
      await persistCurrent();
      if (live()) { setEditing(false); toast.success(ui(daily ? '合集已保存' : '草稿已保存')); }
    }, { lockEditing: true });
  }
  async function findPublished() {
    return perform(async live => {
      const saved = await persistCurrent();
      if (!live()) return;
      const result = await call('note.lookup', { id: saved.id, expectedRevision: saved.revision });
      if (!live()) return;
      if (result.linked) {
        restore(result.linked); setLookup(null);
        toast.success(ui("已找到新发布的公开文章，并关联到所选题目"));
      } else setLookup(result);
    }, { lockEditing: true });
  }
  async function addCard() {
    if (!query.trim()) return;
    const token = identity.current;
    try { const result = await call('card.search', { query, limit: 20, course });
      if (identity.current === token) setResults(result.results); }
    catch (error) { if (identity.current === token) toast.error(error); }
  }
  const linkArticle = async (url) => {
    return perform(async live => {
      const submitted = await persistCurrent();
      if (!live()) return;
      await act('note.link', { id: submitted.id, url, expectedRevision: submitted.revision }, (saved) => {
        clearDraft(draftKey(data.root, 'note', saved.id));
        if (!live()) return;
        applyNote(saved); setLookup(null); toast.success(ui("公开文章已关联到所选题目"));
      });
    }, { lockEditing: true });
  };
  /** The AI draft: the note is saved as it is, then the draft is written in the background (it replaces the text when it arrives, and the inbox says so). */
  const startDraft = () => perform(async live => {
    const saved = await persistCurrent();
    if (!live()) return;
    await act('note.generate', { id: saved.id, expectedRevision: saved.revision }, () => {
      if (!live()) return;
      applyNote({ ...current.current, generation: { status: 'running' } });
      toast.info(ui("正在后台起草，你可以继续学习；写好后正文会直接写进这篇笔记，完成时信箱会提醒你。"));
    });
  });
  const cancelDraft = () => perform(async live => {
    const target = current.current;
    if (!target) return;
    await act('note.cancel', { id: target.id }, (next) => {
      if (!live()) return;
      applyNote(next);
      toast.info(ui('已停止 AI 起草，当前已保存的内容不受影响。'));
    });
  });
  function removeNote() {
    const gone = current.current;
    if (!gone) return;
    const title = gone.title || ui('学习笔记'), drafting = gone.generation?.status === 'running';
    setId(''); setLookup(null);
    undoable.commitLater({ keys: [gone.id], message: drafting ? uiFormat('已删除笔记「{0}」；正在起草的任务会停止。', [title]) : uiFormat('已删除笔记「{0}」', [title]),
      commit: async () => { await call('note.delete', { id: gone.id }); clearDraft(draftKey(data.root, 'note', gone.id)); return true; },
      failed: (reason) => uiFormat('没能删除笔记「{0}」，已放回原处：{1}', [title, reason]),
      onRestore: () => { if (!openId.current) setId(gone.id); },
      focus: () => document.querySelector('.note-heading [data-context-heading]') });
  }
  /** 来源：第 N 页 of a note written from a question (#1017): the reader opens at that citation's quote, as the practice page's 引用与来源核对 does. */
  async function openCitation(event) {
    const cite = onOpenSource && parseCiteHref(event.target.closest?.('a[href]')?.getAttribute('href'));
    if (!cite) return;
    event.preventDefault();
    try {
      const found = await call('card.get', { deckId: cite.deckId, cardId: cite.cardId });
      const citation = found.card?.citations?.[cite.index];
      if (citation?.sourceId) onOpenSource(citation.sourceId, citation.quote || '');
      else toast.error(ui('这条来源已不在原题上'));
    } catch (error) { toast.error(error); }
  }
  async function saveMaterial() {
    return perform(async live => {
      const submitted = writable ? await persistCurrent() : current.current;
      if (!live()) return;
      const material = await call('note.material.prepare', { id: submitted.id, expectedRevision: submitted.revision });
      if (!live()) return;
      const existing = await existingNoteMaterial(call, material);
      if (!live()) return;
      if (!existing) {
        try { if (!await act('source.add', material, undefined, { rethrow: true })) return; }
        catch (error) {
          // A second tab may have saved this exact content during our request.
          if (!await existingNoteMaterial(call, material)) throw error;
        }
      }
      if (live()) { setMaterialSaved(true); toast.success(ui(existing ? '这份内容已经保存为资料。' : '已单独保存为资料，可在资料页阅读和复习。')); }
    });
  }
  const isImeComposing = (event) => Boolean(event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229);
  const onSearchKeyDown = (event) => {
    if (isImeComposing(event)) return;
    if (event.key === "Enter") { event.preventDefault(); void addCard(); }
  };
  return <section className="page blog-notes-page" data-note-open={note ? '' : undefined} onKeyDown={editing && writable ? (event) => handleSaveKeyDown(event, () => saveShortcutRef.current?.()) : undefined}>
    <PageHeader data-tour="notes-head" className={`note-heading${note && !editing && note.markdown ? ' note-heading-reading' : ''}`}
      back={note ? { label: ui('全部笔记'), onClick: () => guardLeave(() => { setId(''); setLookup(null); }) } : undefined}
      title={note?.title || ui('学习笔记')} titleProps={{ tabIndex: -1, 'data-context-heading': true }}
      scope={!note ? <PageScope courses={data.focus?.courses} value={course} onChange={setCourse} /> : undefined}
      description={daily ? <span className="note-daily-meta">{note.daily?.day} · {note.daily?.course} · {uiFormat('已练习 {0} 题 · 需要回顾 {1} 题', [note.daily?.answeredCount, note.daily?.wrongCount])}</span> : undefined}
      actions={<>
        {!note && <ReadingSettingsButton />}
        {note && writable && <Button aria-pressed={editing} disabled={publishing || note.generation?.status === 'running'} lock={saving}
          onClick={() => editing ? returnToReading() : setEditing(true)}>{ui(editing ? dirty ? '保存并返回阅读' : '返回阅读' : '编辑内容')}</Button>}
        {(editing || dirty) && writable && <Button variant="primary" disabled={!dirty || note.generation?.status === 'running'} lock={saving} onClick={save}>{ui(daily ? '保存合集' : '保存草稿')}</Button>}
        {/* A page of the sidebar: a way back only when the learner came from somewhere (#1709). An open note has 全部笔记 above its title. */}
        {onBack && <Button icon="arrow-left" onClick={() => guardLeave(() => onBack())}>{backLabel || ui('返回学习库')}</Button>}
        {note && data.csdnHome && <Button variant="quiet" size="sm" aria-haspopup="dialog" lock={saving} onClick={() => setDialog('publish')}>{publishLabel}</Button>}
        {note && <Menu className="note-more" label={ui('更多操作')} items={[
          { id: 'publish', label: publishLabel, disabled: saving, attrs: { 'aria-haspopup': 'dialog' } },
          { id: 'delete', label: ui('删除这篇笔记'), danger: true, disabled: saving || publishing, attrs: { 'data-note-delete': '' } },
        ]} onSelect={(item) => { if (item === 'publish') setDialog('publish'); if (item === 'delete') removeNote(); }} />}
      </>}>
      {dirty && <span className="note-unsaved">{ui('有未保存的修改')}</span>}
      {!editing && dirty && !storageWarning && <InlineMessage tone="info" action={{ label: ui('丢弃暂存'), onClick: discardDraft }}>{ui('修改暂存于此设备')}</InlineMessage>}
      {editing && storageWarning && <InlineMessage tone="warning">{ui('浏览器暂存不可用，请及时保存草稿。')}</InlineMessage>}
    </PageHeader>
    {confirmLeave && <ConfirmDialog title={ui('有未保存的修改')} description={ui('浏览器暂存不可用，请及时保存草稿。')} confirmLabel={ui('丢弃暂存')}
      onClose={() => setConfirmLeave(null)} onConfirm={() => { const go = confirmLeave; setConfirmLeave(null); go?.(); }} />}
    {!note && <div className="note-list">
      <div className="note-list-tools">
        <SegmentedControl size="sm" label={ui('学习笔记')} value={noteKind}
          options={NOTE_KINDS.map(kind => ({ ...kind, label: ui(kind.label) }))}
          onChange={(kind) => { setNoteKind(kind); setWithCardsOnly(false); }} />
        {noteKind === 'daily' && <Button size="sm" variant="quiet" aria-haspopup="dialog" onClick={() => setDialog('recap')}>{ui('今日学习总结')}</Button>}
        {canCompose && <Button icon="plus" aria-expanded={composing} aria-controls={composing ? composeId : undefined} onClick={() => setComposing(open => !open)}>{ui("挑题成文")}</Button>}
        {canFilterLinked && <Button size="sm" variant="quiet" aria-pressed={withCardsOnly} onClick={() => setWithCardsOnly((prev) => !prev)}>
          {uiFormat('只看含关联题 ({0})', [linkedNotesCount])}
        </Button>}
      </div>
      {canCompose && composing && <div className="note-linking note-compose" id={composeId}>
        <label>{ui("笔记标题")}<TextInput className="note-input" value={newTitle} placeholder={ui("写一个可公开的知识点标题")}
          onChange={(event) => setNewTitle(event.target.value)} /></label>
        <div className="note-card-search"><TextInput className="note-input" aria-label={ui("搜索题目或知识点")} value={query} placeholder={ui("搜索题目或知识点")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onSearchKeyDown} />
          <Button onClick={addCard}>{ui("搜索题目")}</Button></div>
        {results.map((item) => <label key={item.cardId} className="note-search-result">
          <CheckboxInput checked={picked.some((ref) => ref.cardId === item.cardId)}
            onChange={(event) => setPicked(event.target.checked
              ? [...picked, { deckId: item.deckId, cardId: item.cardId }]
              : picked.filter((ref) => ref.cardId !== item.cardId))} />
          {item.prompt}</label>)}
        <Button variant="primary" disabled={!newTitle.trim() || !picked.length} lock={busy}
          onClick={() => act("note.create", { title: newTitle, cards: picked }, (created) => {
            setId(created.id); setPicked([]); setNewTitle(""); setResults([]); setComposing(false);
          })}>{uiFormat("创建笔记草稿 · {0} 题", [picked.length])}</Button>
      </div>}
      {shownNotes.map((item) => {
        const hasLocalDraft = !(item.status === 'published' && !isDailyNote(item)) && !!readDraft(draftKey(data.root, 'note', item.id));
        const { title, facts } = rowWords(item, course);
        return <Button variant="surface" key={item.id} className="note-list-item" onClick={() => setId(item.id)}>
          <strong>{title}</strong>
          <small>{(hasLocalDraft ? [...facts, ui('修改暂存于此设备')] : facts).join(' · ')}</small>
        </Button>;
      })}
      {!shownNotes.length && <p className="muted">{ui(noteKind === 'all' ? '做题时选择“写笔记”，或在这里搜索并挑选题目。' : '没有符合筛选的笔记。')}</p>}
    </div>}
    {!note && dialog === 'recap' && <Dialog className="note-recap-dialog" title={ui('每日总结')} onClose={() => setDialog('')}>
      <DailyRecap root={data.root} course={course} saved={data.settings?.dailyRecap} poll primary={false}
        onOpenNote={(next) => { setDialog(''); setId(next); }} onSettings={onRecapSettings} onModelSettings={onModelSettings} />
    </Dialog>}
    {note && <>
      {daily && note.daily?.unassessedCount > 0 && <p className="muted">{uiFormat('其中 {0} 题尚待批改，合集先回顾作答内容，批改后可更新。', [note.daily.unassessedCount])}</p>}
      {daily && note.generation?.status === 'running' && <InlineMessage tone="info">{ui('正在整理今天的讲解与总结，你可以继续学习。')}</InlineMessage>}
      {daily && ['cancelled', 'interrupted'].includes(note.generation?.status) && <InlineMessage tone="info">{ui('生成已停止，已完成的合集仍然保留。')}</InlineMessage>}
      {!daily && note.generation?.status === 'interrupted' && <InlineMessage tone="info">{ui('上次 AI 起草已中断，已保存的内容仍然保留。你可以直接编辑，或点「AI 起草解析」重新起草。')}</InlineMessage>}
      {!daily && note.generation?.status === 'cancelled' && <InlineMessage tone="info">{ui('已停止 AI 起草，已保存的内容仍然保留。你可以直接编辑，或点「AI 起草解析」重新起草。')}</InlineMessage>}
      {note.generation?.status === "failed" && <InlineMessage tone="error">{ui("起草失败：")}{note.generation.message}</InlineMessage>}
      {serverVersion && <details className="note-linking"><summary>{ui('已保存版本有更新，展开核对；你的输入已保留')}</summary>
        <strong>{serverVersion.title}</strong><ReadingBlock as="article" prose className="note-preview" dangerouslySetInnerHTML={{ __html: renderNoteMarkdown(serverVersion.markdown || '') }} />
      </details>}
      {note.status === 'draft' && !daily && <NoteDraft note={note} model={modelReadiness(data)} running={note.generation?.status === 'running'} disabled={saving || publishing} demotePrimary={editing || dirty}
        onStart={startDraft} onCancel={cancelDraft} onModelSettings={onModelSettings} />}
      {!editing && onPracticeCards && practicePlan.scope.length > 0 && (
        <div className="note-practice-bar">
          <div className="note-practice-bar__copy">
            <span>{uiFormat('这篇笔记关联了 {0} 道可练原题', [practicePlan.scope.length])}</span>
            {practicePlan.skippedCount > 0 && (
              <small className="muted">{uiFormat('另有 {0} 道已失效或归档，已自动跳过', [practicePlan.skippedCount])}</small>
            )}
          </div>
          <Button size="sm" variant="secondary" iconEnd="arrow-right" lock={busy || saving}
            onClick={() => guardLeave(() => onPracticeCards(practicePlan.scope))}>
            {practicePlan.scope.length === 1 ? ui('练这道关联题') : uiFormat('练这 {0} 道关联题', [practicePlan.scope.length])}
          </Button>
        </div>
      )}
      {!editing && note.markdown && <div className="note-reader" onClickCapture={openCitation}><DocumentViewer key={note.id} source={{ id: note.id, title: note.title, text: note.markdown, format: 'md' }}
        localContent={{ id: note.id, title: note.title, markdown: note.markdown }} data={data} call={call} /></div>}
      {editing && writable && <>
        <div className={activeEditLayout === 'split' ? 'note-editor-head note-editor-head--split' : 'note-editor-head'}>
          <label className="note-title">{ui("文章标题")}<TextInput className="note-input" value={note.title} disabled={publishing || note.generation?.status === "running"}
            onChange={(event) => edit({ title: event.target.value })} /></label>
          <SegmentedControl size="sm" className="note-layout-toggle" label={ui('编辑视图')} value={activeEditLayout}
            options={editLayoutOptions} onChange={setPreferredLayout} />
        </div>
        <div className={activeEditLayout === 'split' ? 'note-editor note-editor-split' : 'note-editor note-editor-single'}>
          {showEditPane && <div className="note-edit-pane"><strong>{ui("编辑 Markdown")}</strong>
            {science.localImages && <LocalImagePicker key={JSON.stringify([data.root, note.id])} disabled={publishing || note.generation?.status === 'running'}
              onInsert={markdown => { if (current.current?.id === note.id && writable) edit({ markdown: current.current.markdown + '\n\n' + markdown }); }} />}
            <MarkdownCodeEditor value={note.markdown || ''} height="560px" theme={theme === "light" ? "light" : "dark"}
              editable={!publishing && note.generation?.status !== "running"} onChange={(value) => edit({ markdown: value })}
              onSave={() => saveShortcutRef.current?.()} /></div>}
          {showPreviewPane && <div className="note-preview-pane" data-note-live-preview="">
            <strong>{ui("实时预览")}</strong>
            {note.markdown?.trim()
              ? <ReadingBlock as="article" prose className="note-preview note-preview--live" onClickCapture={openCitation}
                dangerouslySetInnerHTML={{ __html: livePreviewHtml }} />
              : <p className="note-preview-empty muted">{ui("这篇笔记还没有正文")}</p>}
          </div>}
        </div>
      </>}
      {note.markdown && <details className="note-linking note-material-action"><summary>{ui('转成资料')}</summary>
        <p className="muted">{ui('把当前内容单独存入资料库，之后可复用资料页的阅读和学习功能。合集继续保留；以后更新合集不会改动这份资料。')}</p>
        <Button disabled={materialSaved || note.generation?.status === 'running'} lock={busy || saving} onClick={saveMaterial}>{ui(materialSaved ? '已保存为资料' : '保存当前内容为资料')}</Button>
      </details>}
      {dialog === 'publish' && <Dialog title={publishLabel} busy={saving} onClose={() => setDialog('')}>
        {daily && <p className="muted">{ui('链接只关联公开文章；更新本地合集不会自动修改 CSDN 正文。')}</p>}
        <p className="muted">{ui("公开文章请使用通用案例，不写课程、PPT 或个人信息。原题关联只保存在学习库。")}</p>
        {writable && <div className="note-actions">
          <Button className="note-action-btn" disabled={note.generation?.status === "running"} lock={saving} onClick={() => perform(async live => {
            const initialMarkdown = current.current?.markdown || "";
            let copiedMarkdown = null;
            if (initialMarkdown && navigator.clipboard?.writeText) {
              try {
                await navigator.clipboard.writeText(initialMarkdown);
                copiedMarkdown = initialMarkdown;
              } catch {
                copiedMarkdown = null;
              }
            }
            const editorTab = window.open("", "_blank");
            try {
              const saved = await persistCurrent();
              if (!live()) { editorTab?.close(); return; }
              let lookupHint = "";
              try { const prepared = await call("note.preparePublish", { id: saved.id });
                lookupHint = prepared.reason || ""; }
              catch (error) { lookupHint = errorMessage(error); }
              let copied = copiedMarkdown !== null && copiedMarkdown === saved.markdown;
              if (!copied && navigator.clipboard?.writeText) {
                try {
                  await navigator.clipboard.writeText(saved.markdown);
                  copied = true;
                } catch {
                  copied = false;
                }
              }
              if (editorTab) { editorTab.opener = null; editorTab.location.href = csdnEditor; }
              else window.open(csdnEditor, "_blank", "noopener,noreferrer");
              if (live()) {
                if (copied) toast.success(uiFormat("草稿已保存，Markdown 已复制；请在 CSDN 审阅并发布。{0}", [lookupHint]));
                else toast.info(uiFormat("草稿已保存并打开 CSDN，但未能自动复制内容，请手动复制 Markdown。{0}", [lookupHint]));
              }
            } catch (error) { editorTab?.close(); throw error; }
          })}>{ui("复制内容并打开 CSDN")}</Button>
          <Button className="note-action-btn" lock={saving} onClick={findPublished}>{ui("查找已发布文章")}</Button>
        </div>}
        <div className="note-card-search"><TextInput className="note-input" aria-label={ui("https://blog.csdn.net/用户名")} value={home} placeholder={ui("https://blog.csdn.net/用户名")}
          onChange={(event) => setHome(event.target.value)} />
          <Button disabled={!home.trim()} lock={busy} onClick={() => act("note.home", { home: home.trim() }, () => toast.success(ui("公开主页已保存")))}>{ui("保存主页")}</Button></div>
        {lookup?.reason && <InlineMessage tone="info">{lookup.reason}</InlineMessage>}
        {lookup?.matches?.map((url) => <Button key={url} onClick={() => linkArticle(url)}>{uiFormat("确认这篇文章 · {0}", [url])}</Button>)}
        {note.publicUrl && <p><a href={note.publicUrl} target="_blank" rel="noopener noreferrer">{ui("打开已发布文章")}<Icon name="external" className="sh-icon--inline sh-icon--trail" /></a></p>}
        {writable && <div className="note-card-search"><TextInput className="note-input" aria-label={ui("找不到时粘贴文章链接")} value={link}
          placeholder={ui("找不到时粘贴文章链接")} onChange={(event) => setLink(event.target.value)}
          onKeyDown={(event) => { if (isImeComposing(event)) return; if (event.key === "Enter" && link.trim() && !saving) { event.preventDefault(); void linkArticle(link); } }} />
          <Button disabled={!link.trim()} lock={saving} onClick={() => linkArticle(link)}>{ui("手动关联")}</Button></div>}
      </Dialog>}
      <details className="note-linking"><summary>{uiFormat("关联题目 · {0} 题", [note.cards.length])}</summary>
        {editing && onPracticeCards && practicePlan.scope.length > 0 && (
          <div className="note-linking__actions">
            <Button size="sm" variant="quiet" iconEnd="arrow-right" lock={busy || saving}
              onClick={() => guardLeave(() => onPracticeCards(practicePlan.scope))}>
              {practicePlan.scope.length === 1 ? ui('练这道关联题') : uiFormat('练这 {0} 道关联题', [practicePlan.scope.length])}
            </Button>
          </div>
        )}
        <ul>{note.cards.map((ref) => <li key={ref.cardId}>
          <Button iconEnd={ref.missing ? undefined : "arrow-right"} disabled={ref.missing || !onOpenCard} onClick={() => guardLeave(() => onOpenCard(ref))}>{ref.missing ? ui('原题已移除') : ref.prompt || ui('查看原题')}</Button>
          {ref.deckTitle && <small className="muted">{ref.deckTitle}</small>}
          {editing && note.status === "draft" && !daily && <Button onClick={() => edit({
            cards: note.cards.filter((item) => item.cardId !== ref.cardId) })}>{ui("移除")}</Button>}</li>)}</ul>
        {editing && note.status === "draft" && !daily && <><div className="note-card-search"><TextInput className="note-input" aria-label={ui("搜索题目或知识点")} value={query}
          placeholder={ui("搜索题目或知识点")} onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onSearchKeyDown} />
          <Button onClick={addCard}>{ui("搜索题目")}</Button></div>
          {results.map((item) => <Button variant="surface" key={item.cardId} className="note-search-result"
            disabled={note.cards.some((ref) => ref.cardId === item.cardId)}
            onClick={() => edit({ cards: [...note.cards, { deckId: item.deckId, cardId: item.cardId, prompt: item.prompt }] })}>
            {item.prompt} <small><Icon name="plus" className="sh-icon--inline sh-icon--lead" />{ui("添加")}</small></Button>)}</>}
      </details>
    </>}
  </section>;
}
