import React, { Suspense, lazy, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import MathText from '../MathText.jsx';
import { AudioCorrections } from '../audio/AudioCorrections.jsx';
import { ui, uiFormat, useUiLanguage } from '../i18n.js';
import { useInjectCss } from '../shared.js';
import { Button, HelpTip, IconButton, InlineMessage, LoadingState, SegmentedControl, Tooltip } from '../components/index.js';
import DocumentLearning from './DocumentLearning.jsx';
import { ReaderModelContext } from './ReaderModelGate.jsx';
import { OriginalNotice, OriginalDialog } from './OriginalFile.jsx';
import { isPagedUrl, originalBytes, pagedFileUrl } from './peek/paged-original.js';
import { canSyncReferencedText, handOffOriginal, issueOf } from './original-file.js';
import { peekStatus } from './peek/peek-logic.js';
import { renderPageImages } from './peek/page-image.js';
import { captureSelection, fuzzyPassageRange, groupPassageLinks, isPlaced, locateQuote, renderedPassageRange, resolveQuote } from './selection.js';
import PassageLinksPanel, { linkTitleWords } from './links/PassageLinksPanel.jsx';
import { buildLinkModel, groupTitle } from './links/link-model.js';
import { usePassageLinkLayer } from './links/usePassageLinkLayer.js';
import useBilingual from './translation/useBilingual.jsx';
import { annotationLinks, loadAnnotationMode, saveAnnotationMode } from './annotation/model.js';
import StaleAnnotations from './annotation/StaleAnnotations.jsx';
import { useReaderMarks } from './marks/useReaderMarks.jsx';
import ExplainCard from './marks/ExplainCard.jsx';
import { collectMarksSummary } from './marks-export.js';
import { MarksSummaryDialog, MarksSummarySection } from './MarksSummaryPanel.jsx';
import { isOfficeFormat, isPagedFormat, isSlideFormat } from '../../lib/office/limits.js';
import { groupSourcesByDocument } from '../../lib/source-groups.js';
import { displayTitle } from '../../lib/document-title.js';
import ReadingPractice from './practice/ReadingPractice.jsx';
import SectionPractice from './practice/SectionPractice.jsx';
import { noteKey, notePlaces } from './practice/section-practice.js';
import RereadBar from './RereadBar.jsx';
import { masteryText } from './practice/mastery-copy.js';
import { coverageChipText } from '../coverage/copy.js';
import DocumentTopUp, { offersDocumentTopUp } from '../coverage/DocumentTopUp.jsx';
import { modelReadiness } from '../generation-status.js';
import { useReadingLoop } from './practice/useReadingLoop.js';
import OutlinePanel from './reader/OutlinePanel.jsx';
import OutlineAssist from './reader/OutlineAssist.jsx';
import FindBar from './reader/FindBar.jsx';
import DisplayDialog from './reader/DisplayDialog.jsx';
import ReaderMore from './reader/ReaderMore.jsx';
import WrongPanel from './reader/WrongPanel.jsx';
import MindMapPanel from './reader/MindMapPanel.jsx';
import { moreItems } from './reader/more-items.js';
import { buildMindMap, headingNode } from './reader/mind-map.js';
import { readWrongBook } from './reader/wrong-rows.js';
import PdfOriginal from './reader/PdfOriginal.jsx';
import { clampPage, pageCount, pageScopeOf } from './page-scope.js';
import ReadingSections from './reader/ReadingSections.jsx';
import { renderReaderMarkdown } from './reader/markdown.js';
import { copyText, pickFormula } from './reader/formula.js';
import { useReaderSettings } from './reader/useReaderSettings.js';
import { useReadingPosition, scrollToNode, anchorScroll, cancelAnchorScroll, scrollerScale, targetRect } from './reader/useReadingPosition.js';
import { lastReadKey } from './reader/last-read.js';
import { useLastReadOpening, useKeepLastRead, useKeepLastView } from './reader/useLastRead.js';
import { useChapterReads } from './reader/useChapterReads.js';
import { chapterStep, outlineChapterMarks } from './reader/chapter-reads.js';
import { looksGarbled } from './reader/formula-garble.js';
import { formulaHintTold, tellFormulaHint } from './reader/formula-hint.js';
import { readerVars, underlineShown } from './reader/settings.js';
import { readingSections } from './reader/text-sections.js';
import { sectionAtOffset } from '../../lib/sections.js';
import { outlineFromSections, collectHeadings, withoutLabels, structureOutline, sectionNeighbours, chapterNeighbours, outlinePath } from './reader/outline.js';
import { applyOutline, clearOutlineTags } from './reader/ai-outline.js';
import { drawnSectionText, findRanges, paintMatches, textHits } from './reader/find.js';
import { studyHighlights } from '../highlight-gate.js';
import { chapterFindGroups, chapterOutline, findStop, withElsewhere } from './reader/chapters.js';
import { useChapterGoal, useReaderChapters } from './reader/useReaderChapters.js';
import { chapterName, chapterRange, chapterTitle, chapterPagerLabel, elsewhereCount, nextChapterWord, previousChapterWord } from './reader/chapter-copy.js';
import { useNarrow } from '../use-narrow.js';
import { hasContext } from '../capabilities.js';
import { useStudy } from '../study-context.jsx';
import { openCompanionTarget, resolveSourceCompanionTarget } from '../companions/companion-ref.js';

/** Under this width of the viewer the toolbar's controls fill one row (reader-slim.css, @container reader 520px): 待出题 moves into 更多. */
const COMPACT_TOOLBAR = 520;
import css from './document-preview.css';
import readerCss from './reader/reader.css';
import slimCss from './reader/reader-slim.css';
import linksCss from './links/links.css';
import marksCss from './marks/marks.css';
import translationCss from './translation/translation.css';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
// 看原页 (pdf.js and its worker) is fetched on the first peek, never with the reader.
const PagePeek = lazy(() => import('./peek/PagePeek.jsx'));
/* Within this many pixels of the first chapter's top, the learner is at the material's start: 上次读到 is forgotten, not kept. */
const START_PX = 80;

const READER_HTML_CACHE_LIMIT = 16;
const readerHtmlCache = new Map();
function cachedMarkdownHtml(content, markdownImages) {
  const text = String(content || '');
  if (!text) return '';
  const key = `${markdownImages ? '1' : '0'}:${text}`;
  if (readerHtmlCache.has(key)) {
    const hit = readerHtmlCache.get(key);
    readerHtmlCache.delete(key);
    readerHtmlCache.set(key, hit);
    return hit;
  }
  const rendered = safeDocumentHtml(renderReaderMarkdown(text), { markdownImages });
  if (readerHtmlCache.size >= READER_HTML_CACHE_LIMIT) readerHtmlCache.delete(readerHtmlCache.keys().next().value);
  readerHtmlCache.set(key, rendered);
  return rendered;
}

const groupedSourcesCache = new WeakMap();
function cachedGroupSources(sources) {
  if (!Array.isArray(sources)) return [];
  if (groupedSourcesCache.has(sources)) return groupedSourcesCache.get(sources);
  const grouped = groupSourcesByDocument(sources);
  groupedSourcesCache.set(sources, grouped);
  return grouped;
}

/** HTML is inert reading content. Only Markdown already filtered by renderNoteMarkdown may keep its safe images. */
export function safeDocumentHtml(text, { markdownImages = false } = {}) {
  return DOMPurify.sanitize(String(text || ''), { USE_PROFILES: { html: true, mathMl: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'input', 'button', 'textarea', 'select', 'svg', 'canvas', 'mglyph', ...(!markdownImages ? ['img'] : []), 'picture', 'audio', 'video', 'source', 'track'],
    FORBID_ATTR: [...(!markdownImages ? ['src'] : []), 'srcset', 'poster', 'xlink:href', 'style', 'autofocus', 'contenteditable'], ADD_ATTR: ['target'] });
}

/**
 * The text style for a source in the 原文 view. Only PDF page text keeps its layout
 * (monospace, no wrapping, horizontal scroll); TXT, transcripts, Markdown 原文 and older
 * text-only sources are set for reading: proportional, wrapped, a comfortable measure.
 */
export const sourceTextClass = ({ format } = {}) => format === 'pdf' ? 'source-text source-text--pdf' : 'source-text source-text--reading';

/**
 * What to do with a retained original: show a PDF, read text formats as text,
 * offer Word / PowerPoint files as a download (they are zip files, never text),
 * or nothing when only extracted text was kept.
 */
export function originalHandling(value) {
  if (!value?.originalAvailable) return 'none';
  if (value.format === 'pdf') return 'pdf';
  return isOfficeFormat(value.format) || value.format === 'tex' ? 'download' : 'text';
}

/** The 文字 | 原始 PDF switch of the toolbar (#1001): only for an original shown in place (originalHandling 'pdf') whose file is here. */
export const showsViewSwitch = ({ localMode = false, document, fileUrl }) => !localMode && originalHandling(document) === 'pdf' && !!fileUrl;

/**
 * Whether the 公式乱码 notice offers 用 MinerU 重新转换 (#1001): there is the 添加资料 › PDF 解析 entry to open (`onReconvert`, `canImport`), MinerU did
 * not make this book (`converter`), and the reader holds the whole PDF to hand over (not an original served page by page).
 */
export const offersReconvert = ({ onReconvert, canImport, converter, fileUrl }) => !!onReconvert && !!canImport && converter !== 'mineru' && !!fileUrl && !isPagedUrl(fileUrl);

/** The format the viewer lays out: the loaded document's, else the source's own (a slide is a slide before loading). */
export const viewerFormat = (document, source) => document?.format
  || (source?.document ? source.document.format || 'pdf' : source?.audio ? 'txt' : 'md');


/** The stored text with the quote marked: as written, else by its letters (resolveQuote), found once per text and quote, not per render. */
function QuotedText({ text, quote, anchor, format, scroller }) {
  const hit = useMemo(() => resolveQuote(text, quote, anchor), [text, quote, anchor]), mark = useRef(null);
  useEffect(() => {
    const node = mark.current;
    if (!node) return undefined;
    const container = scroller?.current || node.closest?.('.reader-scroll');
    if (container) return anchorScroll(container, node, { center: true, smooth: false });
    node.scrollIntoView?.({ block: 'center' });
    return undefined;
  }, [quote, text, scroller]);
  return <pre className={sourceTextClass({ format })} data-study-text="true">{isPlaced(hit.status)
    ? <>{text.slice(0, hit.start)}<mark ref={mark} className="source-hit">{text.slice(hit.start, hit.end)}</mark>{text.slice(hit.end)}</> : text}</pre>;
}

/**
 * The source reader. Three views: 阅读 (reflowed, with an outline), 原文 (the stored text
 * exactly, for checking citations) and 原始 PDF. Props: source, quote, call, data, host,
 * onGenerateStarted(job) (一次性出题 of the 待出题 list started a run; the reader stays), onOpenCard, onPublished, onCaseFromPassage(passage), onGenerate() (shows 「出题」 as the toolbar's primary action; its arrow opens 做这几页的题), generateDisabled, initialMode
 * ('read' | 'text' | 'original'), moreItems (menu items the dialog adds to 更多: rename, today's tasks, the question sets).
 * The toolbar keeps 目录, 出题, 错题, 思维导图 and 更多; everything else is in 更多 (reader/more-items.js).
 * localContent ({ id, title, markdown }) reads saved writing in the same reader without a material identity or material actions.
 * peekPage: a page number to open the 看原页 panel at once the document can show it (a question's 看原页图 sets it).
 * onOpenModelSettings / onOpenSettings(section): where the gates of the reader's model features and the 前往设置 link lead (ReaderModelGate.jsx); without them the app's own are used.
 * onReconvert(file | null): converts the original PDF again with MinerU (the 添加资料 › PDF 解析 entry, with the file when the reader holds it); offered by the
 * 公式乱码 suggestion (#1001).
 * The 对照栏 beside a question (#1012): fromQuestion (opened at a question's place: never at the last-read place, as with onBack), seek ({ source, quote,
 * peekPage, nonce }: a one-shot request to show a place of this material, without loading or mounting anything again), onSeekMissed(seek) (the place is not
 * in this material), strip (what is kept in view above the text: the 题干条 of the question the reader was opened from).
 */
export default function DocumentViewer(props) {
  const { data, onOpenModelSettings, onOpenSettings } = props, model = modelReadiness(data);
  const services = useMemo(() => ({ model, openModelSettings: onOpenModelSettings, openSettings: onOpenSettings }), [model.ready, model.reason, model.label, onOpenModelSettings, onOpenSettings]); // eslint-disable-line react-hooks/exhaustive-deps
  return <ReaderModelContext.Provider value={services}><DocumentReader {...props} /></ReaderModelContext.Provider>;
}

function DocumentReader({ source, quote, call, data, host, onOpenCard, onOpenDeck, onPractice, onStarted, onPublished, onCaseFromPassage, onGenerate, onGenerateStarted, generateDisabled = false, initialMode = 'read',
  onPracticePages, onGeneratePages, onOpenDraftPages, resume: resumeProp, backLabel, onBack, localContent, moreItems: extraItems, peekPage, pickPages = false, onReconvert, inlinePractice = null, reread = null,
  fromQuestion = false, docked = false, seek = null, onSeekMissed, strip = null, onAppendQuestionNote, onOpenCompanion }) {
  const language = useUiLanguage();
  const study = useStudy();
  const localMode = localContent != null;
  const fallbackCompanionTarget = useMemo(
    () => (!localMode && !onOpenCompanion && source
      ? resolveSourceCompanionTarget({ source, quote, courses: data?.courses, sources: data?.sources })
      : null),
    [localMode, onOpenCompanion, source, quote, data?.courses, data?.sources],
  );
  const openCompanion = onOpenCompanion || (fallbackCompanionTarget && study?.openModal
    ? () => openCompanionTarget(study.openModal, fallbackCompanionTarget)
    : null);
  useInjectCss(css, 'study-document-preview');
  useInjectCss(readerCss, 'study-reader');
  useInjectCss(slimCss, 'study-reader-slim');
  useInjectCss(linksCss, 'study-reader-links');
  useInjectCss(marksCss, 'study-reader-marks');
  useInjectCss(translationCss, 'study-reader-translation');
  const [loadedDocument, setDocument] = useState(null), [loadedContent, setContent] = useState(''), [fileUrl, setFileUrl] = useState('');
  const [error, setError] = useState(''), [fetching, setLoading] = useState(true), [mode, setMode] = useState(initialMode);
  const [pendingOriginal, setPendingOriginal] = useState(false);
  // The text view the 文字 | 原始 PDF switch goes back to (阅读 or 原文: the one last chosen).
  const [textView, setTextView] = useState(initialMode === 'original' ? 'read' : initialMode);
  // Local writing is authoritative on every render, including edits and a switch from an open material.
  const document = localMode ? null : loadedDocument, content = localMode ? String(localContent.markdown ?? '') : loadedContent;
  const loading = !localMode && fetching;
  const [capture, setCapture] = useState(null), [links, setLinks] = useState([]), [focusedKey, setFocusedKey] = useState(null);
  const [settings, updateSettings, resetSettings] = useReaderSettings();
  // 阅读 / 批注: in 批注 the answers of the learning panel are kept with their passage, and the annotated passages are marked like the linked ones.
  const [annotationMode, setAnnotationMode] = useState(loadAnnotationMode), [kept, setKept] = useState({ items: [], stale: [] }), [keptReload, setKeptReload] = useState(0);
  const [overlay, setOverlay] = useState(null);
  const [finding, setFinding] = useState(false), [query, setQuery] = useState(''), [caseSensitive, setCaseSensitive] = useState(false), [total, setTotal] = useState(0), [match, setMatch] = useState(0);
  const [returnSpot, setReturnSpot] = useState(null), pendingReturn = useRef(null), restoreScroll = useRef(null);
  const [headings, setHeadings] = useState([]);
  const [aiOutline, setAiOutline] = useState(null), [aiItems, setAiItems] = useState([]), [emptyOpen, setEmptyOpen] = useState(false);
  const [pdfPage, setPdfPage] = useState(() => source.document?.page || source.selection?.page || 1), [pdfView, setPdfView] = useState({ zoom: 1, native: false });
  const [attaching, setAttaching] = useState(null), [reload, setReload] = useState(0), attachTarget = useRef(null); // 补全原文件 (OriginalFile.jsx)
  const [syncedTarget, setSyncedTarget] = useState(null), [syncingOriginal, setSyncingOriginal] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false); // 批注与划线汇总
  const [peek, setPeek] = useState(null); // 看原页 (peek/PagePeek.jsx): { page, figure }
  const [displayOpen, setDisplayOpen] = useState(false); // 更多 › 显示设置…
  const [pickPagesGuide, setPickPagesGuide] = useState(!!pickPages);
  useEffect(() => { setPickPagesGuide(!!pickPages); }, [pickPages, source.id]);
  useEffect(() => { setSyncedTarget(null); }, [source.id]);
  const root = useRef(null), body = useRef(null), scroller = useRef(null), progressBarRef = useRef(null), findInput = useRef(null), ranges = useRef([]), openedAt = useRef('');
  // Narrow panes (under NARROW px of the viewer, ui/use-narrow.js): the outline and the learning panel slide over the text instead of sitting beside it.
  const narrow = useNarrow(root), compact = useNarrow(root, COMPACT_TOOLBAR);
  const outlineId = useId(), toolsId = useId();
  useEffect(() => {
    let current = true, objectUrl = '';
    setLoading(true); setError(''); setDocument(null); setContent(''); setFileUrl(''); setCapture(null); setPendingOriginal(false);
    setPdfView(previous => previous.slow || previous.keepSinglePage ? { zoom: previous.zoom, native: false, slow: false, keepSinglePage: false } : previous);
    setLinks([]);
    if (localMode) { setLoading(false); return undefined; }
    (async () => {
      try {
        const getArgs = syncedTarget
          ? { documentId: syncedTarget.documentId, revision: syncedTarget.revision }
          : { sourceId: source.id, ...(source.selection?.revision ? { revision: source.selection.revision } : {}) };
        const value = await call('materials.document.get', getArgs);
        if (!current) return;
        setDocument(value);
        // Load backlinks in parallel with original bytes (or while rendering extracted text) instead of serializing the open path.
        const linksPromise = call('materials.links.list', { documentId: value.documentId || value.id })
          .then(backlink => { if (current) setLinks(backlink.links || []); });
        const original = originalHandling(value);
        if (original === 'download' || original === 'none') {
          setContent(value.sources?.find(item => item.id === source.id)?.text || value.sources?.[0]?.text || source.text);
        } else {
          const bytes = await call('materials.document.bytes', { documentId: value.documentId || value.id, revision: value.revision });
          if (!current) return;
          if (bytes.status === 'paged') {
            setFileUrl(pagedFileUrl(call, bytes.paged));
            await linksPromise;
            return; // too big to send whole: its pages are asked for as they are drawn
          }
          if (!bytes.dataBase64) {
            // The original is not there (a referenced file moved or changed): say so, and keep reading the stored text.
            setDocument({ ...value, originalAvailable: false, original: { ...value.original, status: bytes.reason === 'none' ? 'none' : bytes.reason === 'missing' || bytes.reason === 'unreadable' ? bytes.reason : 'changed', reason: bytes.reason, ...(bytes.path ? { path: bytes.path } : {}) } });
            setContent(value.sources?.find(item => item.id === source.id)?.text || value.sources?.[0]?.text || source.text);
            await linksPromise;
            return;
          }
          const data = Uint8Array.from(atob(bytes.dataBase64), char => char.charCodeAt(0));
          if (value.format === 'pdf') {
            objectUrl = URL.createObjectURL(new Blob([data], { type: bytes.mime })); setFileUrl(objectUrl);
          } else setContent(new TextDecoder().decode(data));
        }
        await linksPromise;
      } catch (e) {
        if (current) { setError(e.message); setContent(source.text || ''); }
      } finally { if (current) setLoading(false); }
    })();
    return () => { current = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [call, source.id, source.text, source.selection?.revision, syncedTarget, reload, localMode]);
  const format = localMode ? 'md' : viewerFormat(document, source), paged = isPagedFormat(format);
  const view = mode === 'original' && !(format === 'pdf' && fileUrl) ? 'read' : mode, reading = view === 'read';
  const downloadOriginal = async () => {
    try {
      const bytes = await call('materials.document.bytes', { documentId: document.documentId || document.id, revision: document.revision });
      const data = Uint8Array.from(atob(bytes.dataBase64), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([data], { type: bytes.mime || 'application/octet-stream' }));
      const link = window.document.createElement('a');
      link.href = url; link.download = document.filename || source.document?.filename || `${source.title || 'document'}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e.message); }
  };
  // The kept 批注 are read in both modes: 批注 marks them all, 阅读 only the 词解 among them (right-click › AI 词解), which show on hover.
  useEffect(() => {
    if (localMode || !document) return undefined;
    let current = true;
    call('materials.annotation.list', { documentId: document.documentId || document.id, revision: document.revision })
      .then(value => { if (current) setKept({ items: value.items || [], stale: value.stale || [] }); })
      .catch(() => { if (current) setKept({ items: [], stale: [] }); });
    return () => { current = false; };
  }, [call, document, annotationMode, keptReload, localMode]);
  const learningDocument = useMemo(() => document ? { ...document, sourceId: source.id } : { sourceId: source.id }, [document, source.id]);
  const sources = useMemo(() => localMode ? [{ id: localContent.id, title: localContent.title, text: content, format: 'md' }] : document?.sources || [source], [localMode, localContent?.id, localContent?.title, content, document, source]);
  // A page section's text is its source's (readingSections makes one section per source); find reads the chapters not drawn from it.
  const textBySource = useMemo(() => new Map(sources.map(item => [item.id, item.text ?? ''])), [sources]);
  const expandSelection = useCallback(at => {
    if (!at || !Number.isInteger(at.start) || !Number.isInteger(at.end) || at.end <= at.start) return at;
    const sliced = textBySource.get(at.sourceId)?.slice(at.start, at.end);
    return sliced && sliced !== at.quote ? { ...at, quote: sliced } : at;
  }, [textBySource]);
  const keptItems = useMemo(() => kept.items.map(item => {
    if (item.status !== 'resolved') return item;
    const selection = expandSelection(item.selection);
    return selection === item.selection ? item : { ...item, selection };
  }), [kept.items, expandSelection]);
  const annotationMarks = useMemo(() => (localMode ? [] : annotationLinks(keptItems)), [keptItems, localMode]);
  // 批注 n of the 本节题目 line (#1013): the kept threads (not the AI 词解), placed with the questions by the reading loop.
  const notesNow = useMemo(() => (localMode ? [] : notePlaces(annotationLinks(keptItems).filter(link => !link.explain))), [keptItems, localMode]);
  // One identity while the places are the same (practice/section-practice.js noteKey): the reading loop places them only when they change.
  const notesKey = noteKey(notesNow);
  const noteLinks = useMemo(() => notesNow, [notesKey]); // eslint-disable-line react-hooks/exhaustive-deps -- the key is the content
  const expandedLinks = useMemo(() => links.map(link => {
    if (link.status !== 'resolved') return link;
    const selection = expandSelection(link.selection);
    return selection === link.selection ? link : { ...link, selection };
  }), [links, expandSelection]);
  const groups = useMemo(() => groupPassageLinks(localMode ? [] : [...expandedLinks, ...annotationMarks]), [expandedLinks, annotationMarks, localMode]);
  const openAnnotationRef = useRef(null);
  const annotation = useMemo(() => ({ mode: annotationMode, items: keptItems, stale: kept.stale,
    onMode: next => { setAnnotationMode(next); saveAnnotationMode(next); }, onChanged: () => setKeptReload(count => count + 1),
    onSelect: selection => selection && openAnnotationRef.current?.({ selection }) }), [annotationMode, keptItems, kept.stale]);
  const clearStaleAnnotations = async () => {
    await call('materials.annotation.delete', { documentId: document.documentId || document.id, revision: document.revision, stale: true });
    setKeptReload(count => count + 1);
  };
  const dismissStaleAnnotation = async ids => {
    if (!ids?.length) return;
    await call('materials.annotation.delete', { documentId: document.documentId || document.id, revision: document.revision, ids, stale: true });
    setKeptReload(count => count + 1);
  };
  const syncExternalOriginal = async () => {
    if (!document || syncingOriginal) return;
    setSyncingOriginal(true); setError('');
    try {
      const updated = await call('materials.document.get', { documentId: document.documentId || document.id, refresh: true });
      if (updated?.revision) setSyncedTarget({ documentId: updated.documentId || updated.id, revision: updated.revision });
      setReload(count => count + 1);
      setKeptReload(count => count + 1);
      await onPublished?.(updated);
    } catch (e) { setError(e.message); }
    finally { setSyncingOriginal(false); }
  };
  // 原始 PDF: the learning panel asks about the page our own controls show (page-scope.js). It is a panel of its own, mounted the first time the
  // view is opened and then kept: the reading panel (its selection, its thread, a question still being answered and kept as 批注) is only hidden
  // meanwhile, so it is never shown with an old quote in 原始 PDF and is all there again on the way back to 阅读.
  const totalPages = pageCount(sources);
  // A range of pages (#488) belongs to the page it was made on: turning the page, by any way, ends it.
  const [pageRange, setPageRange] = useState(null), pageTo = pageRange?.from === pdfPage ? pageRange.to : 0;
  if (pageRange && !pageTo) setPageRange(null); // gone for good: turning back does not bring it back
  const askThrough = to => setPageRange(to ? { from: pdfPage, to } : null);
  const pageScope = useMemo(() => format === 'pdf' && fileUrl ? pageScopeOf(sources, pdfPage, pageTo) : null, [format, fileUrl, sources, pdfPage, pageTo]);
  const goToPage = page => { const next = clampPage(page, totalPages); if (next !== null) setPdfPage(next); };
  // 发给主会话 of a page: the picture of its pages, from the file this view already holds (peek/page-image.js; pdf.js is fetched on the first use).
  const pageBytes = useRef(null); pageBytes.current = fileUrl;
  const pageImages = useCallback(pages => renderPageImages({ pages, totalPages, loadBytes: async () => pageBytes.current ? originalBytes(pageBytes.current) : null }), [totalPages]);
  const [pagePanel, setPagePanel] = useState(false);
  if (view === 'original' && pageScope && !pagePanel) setPagePanel(true);
  // In 原始 PDF the reading panel shows only its 补题 job cards (it holds and polls them, once), above the page panel; the rest of it waits for 阅读.
  const learningPanels = [{ scope: 'selection', hidden: false, props: { capture, annotation, jobsOnly: view === 'original' } },
    ...(pagePanel && pageScope ? [{ scope: 'page', hidden: view !== 'original', props: { capture: null, scope: pageScope, pageTotal: totalPages, onPage: goToPage, onRange: askThrough, pageImages } }] : [])];
  const html = useMemo(() => !reading ? '' : format === 'md' ? cachedMarkdownHtml(content, localMode)
    : format === 'html' ? safeDocumentHtml(content) : '', [content, format, reading, localMode]);
  const allSections = useMemo(() => (reading && !html) || paged ? readingSections({ paged, sources, text: sources[0]?.text || content, sourceId: sources[0]?.id }) : [],
    [reading, html, paged, sources, content]);
  // One chapter at a time (reader/chapters.js): the document's own chapters, the 「查看 N 章」 list of its 资料 row (groupSourcesByDocument), else blocks of pages.
  const documentChapters = useMemo(() => {
    if (!paged || localMode) return null;
    const items = cachedGroupSources(sources);
    return (items.find(item => item.sourceIds.includes(source.id)) || items[0])?.chapters ?? null;
  }, [paged, localMode, sources, source.id]);
  // The material this source belongs to (its 资料 row).
  const documentItem = useMemo(() => data?.sources ? cachedGroupSources(data.sources).find(item => item.sourceIds.includes(source.id)) || null : null, [data?.sources, source.id]);
  // 上次读到 (reader/useLastRead.js): opened plainly from its 资料 row, a material goes back to where it was last read; the reader keeps that place while the learner reads.
  const materialKey = lastReadKey(data?.root, documentItem?.key);
  const lastReadOpening = useLastReadOpening({ key: materialKey, sourceId: source.id, firstSourceId: documentItem?.sourceIds?.[0], quote, resume: resumeProp, peekPage, localMode,
    pickPages: !!pickPages, back: !!onBack || fromQuestion });
  const resume = resumeProp || lastReadOpening;
  // The view it was left in (#1001): opened plainly, a material last read in 原始 PDF opens there again at its page (once the file is there; until then, and
  // when it never comes, the text).
  useIsoLayoutEffect(() => {
    if (lastReadOpening?.view === 'original') { setMode('original'); setPdfPage(lastReadOpening.originalPage); }
  }, [lastReadOpening]);
  // A kept page past the end (the file was replaced by a shorter one) is the last page, once the document says how many it has.
  useEffect(() => { if (document && totalPages && pdfPage > totalPages) setPdfPage(totalPages); }, [document, totalPages, pdfPage]);
  // Where the reader opens: a stored reading position (its section, its page), else the source it was opened with (a page, a chapter's first page, a citation).
  const opening = useMemo(() => resume?.sectionId || Number.isInteger(resume?.page) ? { sectionId: resume.sectionId, page: resume.page } : { sourceId: source.id, page: source.document?.page },
    [resume, source.id, source.document?.page]);
  const chapter = useReaderChapters({ paged, sections: allSections, chapters: documentChapters, opening, openKey: `${source.id}:${resume?.nonce ?? ''}` });
  const chaptered = chapter.chapters.length > 0, sections = chapter.sections;
  const slides = isSlideFormat(format);
  const pageLabel = useCallback(page => slides ? uiFormat('第 {0} 张', [page]) : uiFormat('第 {0} 页', [page]), [slides]);
  // A recording's entry says which one it is; a part that carries on from the previous volume says so.
  const recordingLabel = useCallback(item => item.kind === 'recording' ? uiFormat('录音 {0}', [item.recording]) : item.continued ? ui('接上一卷') : '', []);
  const labelOf = useCallback(section => section.kind === 'page' ? pageLabel(section.page) : recordingLabel(section), [pageLabel, recordingLabel, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const itemLabel = useCallback(item => item.kind === 'chapter' ? chapterRange(item.chapter, slides) : item.page ? pageLabel(item.page) : recordingLabel(item), [slides, pageLabel, recordingLabel]);
  const textOutline = useMemo(() => outlineFromSections(allSections), [allSections]);
  const chapterEntries = useMemo(() => chaptered ? chapterOutline(chapter.chapters.map(entry => ({ ...entry, title: chapterTitle(entry) })), textOutline) : null,
    [chaptered, chapter.chapters, textOutline, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const collectDomHeadings = reading && (html || (!paged && !textOutline.length));
  const autoOutline = collectDomHeadings ? headings : chapterEntries || textOutline;
  // The labels of a bilingual Markdown transcript (### 英文原句, ### 中文对照) stay in the text; they are not sections of it.
  // Set the outline before the first paint of the headings it lists, including when a Markdown original arrives later.
  useIsoLayoutEffect(() => { setHeadings(collectDomHeadings ? withoutLabels(collectHeadings(body.current, { markedOnly: !html })) : []); }, [collectDomHeadings, html, sections]);
  // Place a kept outline against the text as it is drawn. Original bytes and backlinks can still be pending.
  useIsoLayoutEffect(() => { setAiOutline(document?.outline ?? null); }, [document]);
  useIsoLayoutEffect(() => {
    const drawn = body.current;
    if (!document || !aiOutline || view === 'original') { clearOutlineTags(drawn); setAiItems(items => items.length ? [] : items); return; }
    const placed = applyOutline(drawn, aiOutline.entries);
    // One chapter is drawn: the entries of the others stay listed, and a click opens their chapter (reader/chapters.js withElsewhere).
    setAiItems(chaptered ? withElsewhere(aiOutline.entries, placed, { drawn: new Set(sections.map(section => section.sourceId)), known: new Set(allSections.map(section => section.sourceId)) }) : placed);
  }, [aiOutline, view, html, sections, allSections, chaptered, content, document]);
  const aiOn = !localMode && view !== 'original' && aiItems.length > 0;
  const outlineItems = aiOn ? aiItems : autoOutline;
  // The chapters of the reader fold their pages themselves (outline.js defaultExpanded); a page heading met in many chapters is no label.
  const outline = useMemo(() => structureOutline(outlineItems, { fold: !aiOn && !chapterEntries }), [outlineItems, aiOn, chapterEntries]);
  const handleScrollProgress = useCallback(progress => {
    if (progressBarRef.current) progressBarRef.current.style.transform = `scaleX(${view === 'original' ? 0 : progress})`;
  }, [view]);
  const [position, jump] = useReadingPosition(scroller, outline, `${view}:${html.length}:${sections.length}:${aiItems.length}:${chapter.current?.id ?? ''}`, { onProgress: handleScrollProgress });
  const activeId = view === 'original' ? textOutline.find(item => item.page === pdfPage)?.id ?? null : position.activeId;
  // Previous / next walk the sections; once the learner has applied the outline as the document's chapters, they walk the chapters.
  const chapterLevel = aiOn && aiOutline?.segmentation?.level;
  const around = useMemo(() => chapterLevel ? chapterNeighbours(outline, activeId, chapterLevel) : sectionNeighbours(outline, activeId), [outline, activeId, chapterLevel]);
  const here = outline.find(item => item.id === activeId);
  const where = here ? [itemLabel(here), outlinePath(outline, here.id).join(' › ')].filter(Boolean).join(' · ') : '';
  const snapshotSpot = () => {
    if (view === 'original' || loading) return null;
    const raw = here?.title || (here ? itemLabel(here) : '') || (chapter.current ? chapterTitle(chapter.current) : '');
    const label = raw.length > 20 ? `${raw.slice(0, 19)}…` : raw || ui('刚才的位置');
    return { chapterId: chapter.current?.id ?? null, scrollTop: scroller.current?.scrollTop ?? 0, clientHeight: scroller.current?.clientHeight ?? 0, label };
  };
  const armReturnCheck = () => {
    const origin = snapshotSpot();
    if (!origin) return;
    pendingReturn.current = origin;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const pending = pendingReturn.current;
      if (!pending || pending !== origin) return;
      if ((chapter.current?.id ?? null) !== pending.chapterId) {
        pendingReturn.current = null;
        setReturnSpot({ chapterId: pending.chapterId, scrollTop: pending.scrollTop, label: pending.label });
        return;
      }
      const dist = Math.abs((scroller.current?.scrollTop ?? 0) - pending.scrollTop);
      if (dist >= Math.max(600, 1.5 * (pending.clientHeight || scroller.current?.clientHeight || 0))) {
        pendingReturn.current = null;
        setReturnSpot({ chapterId: pending.chapterId, scrollTop: pending.scrollTop, label: pending.label });
      }
    }));
  };
  const activeChapterId = chapter.current?.id ?? null;
  useEffect(() => {
    const pending = pendingReturn.current;
    if (!pending || activeChapterId === pending.chapterId) return;
    pendingReturn.current = null;
    setReturnSpot({ chapterId: pending.chapterId, scrollTop: pending.scrollTop, label: pending.label });
  }, [activeChapterId]);
  useEffect(() => {
    if (!returnSpot) return undefined;
    const timer = setTimeout(() => setReturnSpot(null), 8000);
    return () => clearTimeout(timer);
  }, [returnSpot]);
  useEffect(() => { pendingReturn.current = null; restoreScroll.current = null; setReturnSpot(null); }, [source.id]);
  const jumpBack = () => {
    if (!returnSpot) return;
    const spot = returnSpot;
    pendingReturn.current = null;
    setReturnSpot(null);
    if (chaptered && spot.chapterId && spot.chapterId !== (chapter.current?.id ?? null)) {
      restoreScroll.current = { chapterId: spot.chapterId, top: spot.scrollTop };
      chapter.goTo({ chapterId: spot.chapterId });
    } else {
      cancelAnchorScroll(scroller.current);
      scroller.current?.scrollTo?.({ top: spot.scrollTop, behavior: 'auto' });
    }
  };
  const jumpTo = item => {
    if (view !== 'original') armReturnCheck();
    if (view === 'original') { const page = item.kind === 'chapter' ? item.chapter.startPage : item.page; if (page) setPdfPage(page); }
    // A chapter opens at its top; an entry of a chapter that is not drawn opens its chapter and lands on it (useReaderChapters).
    else if (item.kind === 'chapter') chapter.goTo({ chapterId: item.id });
    else if (item.elsewhere) chapter.goTo({ sourceId: item.sourceId, outlineId: item.id });
    else if (chaptered && !sections.some(section => section.id === item.id) && chapter.goTo({ sectionId: item.id, page: item.page })) { /* its chapter opens and scrolls to it */ }
    else if (item.range && item.tagged === false) scrollToNode(scroller.current, item.range);
    else jump(item.id);
    if (narrow) setOverlay(null);
  };
  const assistTarget = useMemo(() => document ? { documentId: document.documentId || document.id, sourceId: source.id, revision: document.revision, legacy: !!document.legacy } : null, [document, source.id]);

  useEffect(() => { setOverlay(null); }, [narrow]);
  // The panel is also there when no headings were found, so "让 AI 帮你" can be asked for (it then opens only on request).
  const canOutline = outline.length > 0 || (!!assistTarget && view !== 'original' && !loading && !!call);
  const outlineOn = canOutline && (narrow ? overlay === 'outline' : outline.length > 0 ? settings.outline : emptyOpen);
  // The snapshot already knows how many page sources were retained. Only those become outline entries, even if the original had more pages.
  const reserveOutline = loading && !document && !outlineOn && !narrow && settings.outline && paged && documentItem?.sourceIds.length > 1;
  const toolsOn = !localMode && (narrow ? overlay === 'tools' : settings.tools);
  const toggle = panel => narrow ? setOverlay(current => current === panel ? null : panel)
    : panel === 'outline' && outline.length === 0 ? setEmptyOpen(open => !open) : updateSettings({ [panel]: !settings[panel] });
  // The learning panel slides over the text on a narrow reader and sits beside it otherwise (the browser's scroll anchoring keeps the reading place as the text narrows).
  const openTools = () => { if (narrow) setOverlay('tools'); else if (!settings.tools) updateSettings({ tools: true }); };

  const select = () => {
    // 原始 PDF draws the page in a frame whose selection never reaches here: the panel asks about the page (pageScope), not a selection.
    if (localMode || view === 'original') return;
    const value = captureSelection(body.current);
    if (!value) return;
    setCapture(value);
    if (!narrow) openTools();
  };
  // A click on a formula selects it whole, so one click asks about one formula (on click: the browser has collapsed any selection it was in).
  const pick = event => { if (pickFormula(window.getSelection(), event.target)) select(); };
  // A copy that touches a formula carries the stored text (the formula's source), not the glyphs it is drawn with.
  const copy = event => {
    const text = copyText(window.getSelection());
    if (text !== null) { event.clipboardData.setData('text/plain', text); event.preventDefault(); }
  };
  const refreshLinks = async value => {
    if (document) {
      const result = await call('materials.links.list', { documentId: document.documentId || document.id });
      setLinks(result.links || []);
    }
    await onPublished?.(value);
  };
  // Link layer: [n] markers, underlines (when shown) and their click. Ranges are located once per links/text change.
  const rendered = useMemo(() => ({ html, content, view, sections, document, language }), [html, content, view, sections, document, language]);
  // 读 → 做这几页的题 → 回到阅读 → 掌握度: the questions linked to this document placed under the outline, the range chooser, and the way back to a stored position.
  // A place named by its offset into the text (在资料中查看 on a part of a question run) is the section that offset is in (lib/sections.js; ids are the outline's own); a page of a PDF opens at its page.
  const place = useMemo(() => resume && Number.isInteger(resume.at) && !paged && !html && !resume.sectionId ? sectionAtOffset([{ id: sources[0]?.id ?? source.id, text: sources[0]?.text || content }], sources[0]?.id ?? source.id, resume.at) : null,
    [resume, paged, html, sources, content, source.id]);
  // Only the sections this reader draws (a transcript's recordings and parts) can be started at; Markdown draws its own headings, text without structure has none.
  const resumeAt = useMemo(() => resume && (place?.kind === 'recording' || place?.kind === 'part') ? { ...resume, sectionId: place.sectionId } : resume, [resume, place]);
  const unit = aiOn || !paged ? 'section' : isSlideFormat(format) ? 'slide' : 'page';
  const loop = useReadingLoop({ call, document, source, version: data?.revision, view, paged, unit, sections: allSections, outline, activeId, chapterLevel, documentItem, body, scroller, loading, rendered, resume: resumeAt, notes: noteLinks });
  // `relanded`: counted each time the learner goes back from 原始 PDF to the text, which lands at the PDF's page; that landing is their new place.
  const [relanded, setRelanded] = useState(0);
  useKeepLastRead({ key: materialKey, enabled: !localMode && view !== 'original' && !loading, root, scroller, here: loop.here, watch: chapter.current?.id, moved: relanded,
    atStart: () => (!chaptered || chapter.index <= 0) && (scroller.current?.scrollTop ?? 0) < START_PX });
  // 原始 PDF and its page are kept in the same record (useKeepLastView); `switchPlace` is the text place taken as the learner switched to it.
  const switchPlace = useRef(null);
  useKeepLastView({ key: materialKey, enabled: !localMode, original: view === 'original', page: pdfPage, place: switchPlace });
  // 已读 of the chapters (#1014), kept in the study library (reader/useChapterReads.js): a ✓ in the 目录 and 已读 7/24 章.
  const readTarget = useMemo(() => (!localMode && chaptered && document ? { sourceId: source.id, revision: document.revision } : null), [localMode, chaptered, document, source.id]);
  const reads = useChapterReads({ call, target: readTarget, chapters: chapter.chapters, current: chapter.current, scroller, root, watching: view !== 'original' && !loading });
  // In the 目录: the chapter rows, or under a kept AI outline the first entry of each chapter (reader/chapter-reads.js outlineChapterMarks).
  const readMarks = useMemo(() => (chaptered ? outlineChapterMarks(outline, chapter.chapters) : null), [chaptered, outline, chapter.chapters]);
  const outlineReads = useMemo(() => (reads.ready ? { read: reads.read, count: reads.count, total: chapter.chapters.length, onUnread: reads.unread, marks: readMarks } : null),
    [reads.ready, reads.read, reads.count, reads.unread, chapter.chapters.length, readMarks]);
  // The linked questions in the order of the text, and the chapter on screen for their 本章 / 全书 (links/PassageLinksPanel.jsx).
  const sourceOrder = useMemo(() => {
    const order = new Map();
    allSections.forEach((section, index) => { if (!order.has(section.sourceId)) order.set(section.sourceId, index); });
    return order;
  }, [allSections]);
  const drawnChapter = chapter.current;
  const chapterSources = useMemo(() => (chaptered && drawnChapter ? new Set(drawnChapter.sourceIds) : null), [chaptered, drawnChapter]);
  useEffect(() => { if (loop.open && pickPagesGuide) setPickPagesGuide(false); }, [loop.open, pickPagesGuide]);
  const practise = option => { const started = loop.start(option); loop.setOpen(false); onPracticePages?.(started); };
  // 本节题目 (#1013): 做这几页的题 › 在这里做 hands its range to the panel, which starts the round beside the text; 错题 n opens the 错题 panel.
  // Both requests are used once: the panel that takes one clears it (it is drawn again after 原始 PDF, and must not start the round again).
  const [practiceRequest, setPracticeRequest] = useState(null), [wrongRequest, setWrongRequest] = useState(false);
  const practiseHere = option => { loop.setOpen(false); openTools(); setPracticeRequest({ option }); };
  const showNotes = () => {
    annotation.onMode('annotate');
    requestAnimationFrame(() => root.current?.querySelector('.reader-links')?.scrollIntoView?.({ block: 'nearest' }));
  };
  // A source link of the round (看原文, a citation, a figure's page, the question's page): shown in this reader when its source is part of this material
  // (false: it is in another one). A figure's page opens in 看原页; otherwise its chapter is drawn and its quote marked as a citation opened here is.
  const [seekGoal, setSeekGoal] = useState(null);
  const seekMark = useRef(null);
  const unmarkSeek = () => { seekMark.current?.(); seekMark.current = null; };
  const seekSource =({ source: target, quote: cited, peekPage: figurePage } = {}) => {
    if (!target?.id || !allSections.some(section => section.sourceId === target.id)) return false;
    // In 原始 PDF the place is its page there (the 对照栏 follows the questions in either view, #1012).
    if (view === 'original') { const page = Number.isInteger(figurePage) ? figurePage : target.document?.page; if (Number.isInteger(page)) goToPage(page); return true; }
    if (Number.isInteger(figurePage) && canPeek) { openPeek(figurePage, { figure: true }); return true; }
    armReturnCheck();
    if (chaptered && !sections.some(section => section.sourceId === target.id)) chapter.goTo({ sourceId: target.id });
    setSeekGoal({ sourceId: target.id, quote: cited || '' });
    if (narrow) setOverlay(null);
    return true;
  };
  // `seek` (the 对照栏, #1012): a one-shot request from outside to show a place of this material, used once the text is there; a place this reader does not
  // hold is handed back (onSeekMissed), never sought again. Nothing is loaded or mounted again for it.
  // Every seek takes down the mark of the one before (it may be an earlier answer's passage); one with no place does only that.
  const sought = useRef(0);
  useEffect(() => {
    if (!seek || sought.current === seek.nonce || loading) return;
    sought.current = seek.nonce;
    unmarkSeek();
    if (seek.source && !seekSource(seek)) onSeekMissed?.(seek);
  }, [seek, loading]); // eslint-disable-line react-hooks/exhaustive-deps -- each request is used once, when the text is there
  const generatePages = option => { loop.setOpen(false); onGeneratePages?.(loop.generateIds(option)); };
  const openDraftPages = draftIds => { loop.setOpen(false); onOpenDraftPages?.(draftIds); };
  const meters = !localMode && loop.status === 'ready' && loop.total > 0 && view !== 'original' ? loop.meters : null;
  // Which passages are underlined (resolved links), their mastery state, and which must be selected again; notes follow their cards.
  const cardMastery = useMemo(() => (!localMode && loop.cards?.length ? new Map(loop.cards.map(card => [`${card.deckId}:${card.cardId}`, card])) : null), [localMode, loop.cards]);
  const model = useMemo(() => buildLinkModel(groups, { noteBadges: data?.noteBadges, cardMastery }), [groups, data?.noteBadges, cardMastery]);
  const linkTitle = group => groupTitle(group, linkTitleWords());
  // A kept thread is opened in the learning panel: its passage becomes the selection there, and the panel brings its answers back.
  const openAnnotation = link => {
    const at = expandSelection(link.selection);
    if (view === 'original') setMode('read'); // a kept passage is shown where it can be selected
    setCapture(previous => previous?.sourceId === at.sourceId && previous?.start === at.start && previous?.end === at.end ? previous
      : { quote: at.quote, prefix: at.prefix || '', suffix: at.suffix || '', sourceId: at.sourceId, start: at.start, end: at.end, ...(at.page ? { page: at.page } : {}) });
    openTools();
  };
  openAnnotationRef.current = selection => {
    const sel = selection?.selection || selection;
    if (!sel?.quote) return;
    openAnnotation({ selection: sel });
    const at = expandSelection(sel);
    if (at?.sourceId && allSections.some(section => section.sourceId === at.sourceId)) {
      armReturnCheck();
      if (chaptered && !sections.some(section => section.sourceId === at.sourceId)) chapter.goTo({ sourceId: at.sourceId });
      setSeekGoal({ sourceId: at.sourceId, quote: at.quote || '' });
    }
  };
  const openGroup = group => {
    setFocusedKey(group.key);
    const note = group.links.find(link => link.kind === 'annotation');
    if (note) openAnnotation(note);
    else openTools();
  };
  // A 词解 shows its answer in a card while the pointer is on its line (marks/ExplainCard.jsx), not in hover text.
  const [explainShown, setExplainShown] = useState(null);
  const explainOf = group => { const link = group.links.find(item => item.explain); return link ? { term: link.term, answer: link.answer } : null; };
  usePassageLinkLayer({ body, groups: model.groups, rendered, underline: underlineShown(settings), onOpen: openGroup, titleOf: linkTitle, cardOf: explainOf, onCard: setExplainShown });
  const canStudyBank = hasContext(data, 'bank') && hasContext(data, 'study');
  const canBatchTranslate = hasContext(data, 'generation');
  const canAudio = hasContext(data, 'audio');
  const canQueueGenerate = hasContext(data, 'generation') && hasContext(data, 'bank') && hasContext(data, 'authoring');
  const materialName = documentItem?.title ? displayTitle(documentItem.title) : source.title || '';
  // Right-click on the text: 下划线 / 加粗 / 荧光笔, 加入待出题 and AI 词解 (marks/useReaderMarks.jsx); 待出题 N in the toolbar starts one run for the list.
  const marks = useReaderMarks({ call, document: learningDocument, data, body, rendered, enabled: !localMode && view !== 'original' && !!document, compact,
    canQueue: canQueueGenerate, onExplained: () => setKeptReload(count => count + 1), onBatchStarted: onGenerateStarted, busy: generateDisabled,
    materialName, slides, onAppendQuestionNote });
  // The bilingual reading (译): marks and blocks beside the paragraphs, the page / chapter job, the glossary (translation/useBilingual.jsx).
  const bilingual = useBilingual({ call, document, source, view, paged, narrow, body, scroller, rendered, outline, activeId, chapterLevel, enabled: !localMode, batchEnabled: canBatchTranslate });
  const quoteText = sources.find(item => item.id === source.id)?.text || content;
  const quoteState = useMemo(() => !quote ? null : view === 'text' ? resolveQuote(quoteText, quote, source.selection) : locateQuote(quoteText, quote, source.selection),
    [quote, quoteText, source.selection, view === 'text']); // eslint-disable-line react-hooks/exhaustive-deps
  // A paged document is opened at the page a citation is on (page 1 is the top).
  const showSourcePage = () => {
    if (paged && (source.document?.page || 1) > 1) anchorScroll(scroller.current, scroller.current?.querySelector(`[data-study-source="${source.id}"]`), { smooth: false });
  };
  // Where a quote is in what the reading view draws: as written ('resolved'), else by its letters ('fuzzy': hyphenation, markup, width), else not ('missing').
  const findQuote = selection => {
    const range = renderedPassageRange(body.current, selection);
    if (range) return { range, how: 'resolved' };
    const found = fuzzyPassageRange(body.current, selection);
    return { range: found.range || null, how: found.status };
  };
  // A placed quote is centred and marked (until the next one); returns the unmarking.
  const markQuote = range => {
    const stopAnchor = anchorScroll(scroller.current, range, { center: true, smooth: false });
    const highlights = studyHighlights(); // the one way the panel writes a highlight (ui/highlight-gate.js)
    highlights?.set('study-source-quote', new window.Highlight(range));
    return () => {
      stopAnchor();
      highlights?.delete('study-source-quote');
    };
  };
  // A new view starts at the top; a page or slide opened from a link starts at that page.
  useEffect(() => { cancelAnchorScroll(scroller.current); scroller.current?.scrollTo?.({ top: 0 }); }, [view]);
  // How the quote was placed in what the reading view draws: 'resolved' (as written), 'fuzzy' (by its letters: hyphenation, markup, width), 'ambiguous', 'missing'.
  const [placed, setPlaced] = useState(null);
  useEffect(() => {
    if (!reading || !quote || loading) { setPlaced(null); return undefined; }
    // One chapter at a time: the quote is placed while the chapter of its page is drawn. In another chapter it is neither found nor missing: no notice, no scroll.
    if (chaptered && !sections.some(section => section.sourceId === source.id)) return undefined;
    if (quoteState?.status === 'ambiguous' || quoteState?.status === 'stale') { setPlaced(null); showSourcePage(); return undefined; }
    const { range, how } = findQuote({ ...source.selection, sourceId: source.id, quote });
    setPlaced(how);
    // Not found in the drawn text: the page it belongs to is shown, and the notice says the place is not exact.
    if (!range) { showSourcePage(); return undefined; }
    return markQuote(range);
  }, [reading, loading, html, sections, quote, quoteState?.status, source.id, source.selection]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back from 原始 PDF in a document shown whole (no chapters), the text opens at the page the PDF was on (a chaptered one goes there through its chapter).
  const landing = useRef(0);
  useEffect(() => {
    if (view === 'original' || loading || !landing.current) return;
    scrollToNode(scroller.current, body.current?.querySelector(`[data-study-page="${landing.current}"]`), { smooth: false });
    landing.current = 0;
  }, [view, loading]);
  useEffect(() => {
    const key = `${source.id}:${view}`;
    // A quote owns the scroll when the reading view places it (above, which also falls back to the page) or the 原文 view marks it.
    if (!paged || (quote && (reading || isPlaced(quoteState?.status))) || loading || !sections.length || view === 'original' || openedAt.current === key) return;
    openedAt.current = key;
    showSourcePage();
  }, [paged, quote, reading, quoteState?.status, loading, sections, view, source.id, source.document?.page]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another chapter, once drawn, opens at its top or at the page / entry the jump named (after the effects above, so it has the last word).
  useChapterGoal({ goal: chapter.goal, reached: chapter.reached, scroller, body, ready: !loading && view !== 'original', drawn: sections });
  useEffect(() => {
    const restore = restoreScroll.current;
    if (!restore || loading || view === 'original') return;
    if (activeChapterId !== restore.chapterId) return;
    restoreScroll.current = null;
    requestAnimationFrame(() => { cancelAnchorScroll(scroller.current); scroller.current?.scrollTo?.({ top: restore.top, behavior: 'auto' }); });
  }, [activeChapterId, loading, view]);
  // A source link of the round, once its chapter is drawn (after the chapter's own landing): its quote, else the top of its page. Its mark stays until the
  // next link or `seek`, and goes with the reader.
  useEffect(() => {
    if (!seekGoal || loading || view === 'original' || !sections.some(section => section.sourceId === seekGoal.sourceId)) return;
    setSeekGoal(null);
    unmarkSeek();
    const { range } = seekGoal.quote ? findQuote({ sourceId: seekGoal.sourceId, quote: seekGoal.quote }) : { range: null };
    if (range) seekMark.current = markQuote(range);
    else seekMark.current = anchorScroll(scroller.current, scroller.current?.querySelector(`[data-study-source="${seekGoal.sourceId}"]`), { smooth: false });
  }, [seekGoal, loading, view, sections]);
  useEffect(() => {
    const scrollerEl = scroller.current;
    return () => { unmarkSeek(); cancelAnchorScroll(scrollerEl); };
  }, []); // on unmount only

  // Search in the document: matches are DOM ranges painted with the Custom Highlight API.
  const deferredQuery = useDeferredValue(query);
  // The chapter drawn is searched in the page; every chapter also in the text the view draws of it (find.js textHits), so another chapter's count is the one found there.
  const [findRun, setFindRun] = useState(0), findLanding = useRef(null);
  useEffect(() => {
    ranges.current = finding && view !== 'original' && deferredQuery.trim() ? findRanges(body.current, deferredQuery, { caseSensitive }) : [];
    const landing = findLanding.current;
    findLanding.current = null;
    // Arriving in another chapter from find: at its first match, or at its last when Shift+Enter went back.
    const at = landing === 'last' ? ranges.current.length - 1 : 0;
    setTotal(ranges.current.length);
    setMatch(Math.max(0, at));
    setFindRun(count => count + 1);
  }, [finding, deferredQuery, caseSensitive, view, html, sections, content, model]);
  useEffect(() => {
    if (!total) return undefined;
    const index = Math.min(match, total - 1), clear = paintMatches(ranges.current, index);
    const rect = targetRect(ranges.current[index]), area = scroller.current?.getBoundingClientRect();
    if (rect && area) {
      const scale = scrollerScale(scroller.current, area) || 1;
      const relTop = (rect.top - area.top) / scale, relBottom = (rect.bottom - area.top) / scale;
      const areaH = (area.height || 0) / scale;
      if (relTop < 56 || relBottom > areaH - 56) {
        cancelAnchorScroll(scroller.current);
        const offset = Math.max(24, areaH / 3);
        scroller.current.scrollTo({ top: Math.max(0, scroller.current.scrollTop + relTop - offset), behavior: 'auto' });
      }
    }
    return clear;
  }, [total, match, findRun]);
  // What find reads in each chapter: the reading view's paragraphs, or each page's stored text in 原文 (folded once per chapter, kept while the text is).
  const findGroups = useMemo(() => chaptered ? chapterFindGroups(chapter.chapters, allSections, view === 'text' ? section => textBySource.get(section.sourceId) ?? '' : drawnSectionText) : [],
    [chaptered, chapter.chapters, allSections, view, textBySource]);
  const findHits = useMemo(() => finding && chaptered && view !== 'original' && deferredQuery.trim() ? textHits(findGroups, deferredQuery, { caseSensitive })
    .map(hit => ({ ...hit, at: chapter.chapters.findIndex(entry => entry.id === hit.key) })) : [], [finding, chaptered, view, deferredQuery, caseSensitive, findGroups, chapter.chapters]);
  const findIn = (at, landing) => { armReturnCheck(); findLanding.current = landing; chapter.goTo({ chapterId: chapter.chapters[at].id }); };
  const elsewhere = useMemo(() => findHits.filter(hit => hit.at !== chapter.index).map(hit => ({ key: hit.key, title: chapterTitle(chapter.chapters[hit.at]),
    detail: elsewhereCount(hit.first.page, hit.count, slides), onGo: () => findIn(hit.at, 'first') })),
  [findHits, chapter.index, chapter.chapters, slides, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const openFind = () => {
    const selected = window.getSelection?.()?.toString().trim();
    if (selected && selected.length <= 80 && !selected.includes('\n')) setQuery(selected);
    setFinding(true);
    requestAnimationFrame(() => { findInput.current?.focus(); findInput.current?.select(); });
  };
  const closeFind = () => { setFinding(false); scroller.current?.focus?.({ preventScroll: true }); };
  // Enter / Shift+Enter: the next / previous match of the chapter, then on to the next chapter that has one (the one before, at its last match), round the book.
  const stepFind = delta => {
    if (!chaptered) { armReturnCheck(); setMatch(current => total ? (current + delta + total) % total : 0); return; }
    const stop = findStop({ hits: findHits.map(hit => hit.at), current: chapter.index, total, match: Math.min(match, Math.max(total - 1, 0)), delta });
    if (stop?.chapter !== undefined) findIn(stop.chapter, stop.landing);
    else if (stop) { armReturnCheck(); setMatch(stop.match); }
  };
  const onKeyDown = event => {
    // A round of 本节题目 answers with its own keys (1–4, Enter, P…): only Esc is the reader's there.
    if (event.key !== 'Escape' && event.target.closest?.('[data-inline-run]')) return;
    if (reread?.onDone && event.altKey && !event.ctrlKey && !event.metaKey && event.key === 'Enter') { event.preventDefault(); reread.onDone(); return; }
    if (returnSpot && view !== 'original' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === 'ArrowLeft') { event.preventDefault(); jumpBack(); return; }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f' && view !== 'original') { event.preventDefault(); openFind(); }
    else if (event.key === 'Escape' && overlay) { event.preventDefault(); event.stopPropagation(); setOverlay(null); }
    else if (!localMode && onPracticePages && view !== 'original' && event.key.toLowerCase() === 'p' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
      && !event.target.closest?.('input,textarea,select,[contenteditable]')) { event.preventDefault(); loop.setOpen(!loop.open); }
    // [ / ]: the chapter before / after (reader/chapter-reads.js chapterStep), from the text views.
    else if (chaptered && view !== 'original' && chapterStep(event)) {
      const target = chapterStep(event) < 0 ? chapter.around.previous : chapter.around.next;
      if (target) { event.preventDefault(); chapter.goTo({ chapterId: target.id }); }
    }
  };

  const loadingOriginalPdf = !localMode && fetching && format === 'pdf' && (!document || originalHandling(document) === 'pdf');
  useEffect(() => {
    if (!pendingOriginal || loading) return;
    setPendingOriginal(false);
    if (!fileUrl) {
      setMode(textView);
      if (document && !error) setAttaching(issueOf(document.original)?.kind === 'none' ? 'attach' : 'relink');
    }
  }, [pendingOriginal, loading, fileUrl, document, error, textView]);

  // The 原始 PDF tab without a file is not dead: it explains and offers 补全原文件.
  const chooseView = value => {
    if (value !== 'original') setPendingOriginal(false);
    if (value === 'original' && !fileUrl) {
      if (!loadingOriginalPdf) {
        if (document) setAttaching(issueOf(document.original)?.kind === 'none' ? 'attach' : 'relink');
        return;
      }
      setPendingOriginal(true);
    }
    // To 原始 PDF, it opens at the page being read (#1001); the text place of this moment is kept with the view (上次读到), before the text goes.
    if (value === 'original' && view !== 'original' && mode !== 'original') {
      const place = loop.here();
      if (Number.isInteger(place?.page)) goToPage(place.page);
      switchPlace.current = place;
    }
    // Back from 原始 PDF, the text opens at the page the PDF was on, in its chapter.
    if (view === 'original' && value !== 'original') { if (chaptered) chapter.goTo({ page: pdfPage }); else if (paged) landing.current = pdfPage; setRelanded(count => count + 1); }
    if (value !== 'original') setTextView(value);
    setMode(value);
  };
  const canOriginal = showsViewSwitch({ localMode, document, fileUrl });
  // 公式乱码 (#1001): when the converted text of the chapter on screen looks like its formulas fell apart (reader/formula-garble.js, worked out once per
  // chapter), a notice suggests 原始 PDF, or converting the PDF again with MinerU; once per material (reader/formula-hint.js), for that chapter only.
  const garbleCache = useRef(new Map()), [formulaHint, setFormulaHint] = useState(null); // { chapterId, open }
  const hintChapter = chapter.current?.id ?? '';
  const garbled = useMemo(() => {
    if (!canOriginal || view === 'original' || loading || !sections.length || formulaHint || formulaHintTold(materialKey)) return false;
    const id = `${document?.revision}:${hintChapter}`;
    if (!garbleCache.current.has(id)) garbleCache.current.set(id, looksGarbled(sections.map(section => textBySource.get(section.sourceId) ?? '').join('\n')));
    return garbleCache.current.get(id);
  }, [canOriginal, view, loading, sections, formulaHint, materialKey, document?.revision, hintChapter, textBySource]);
  useEffect(() => { if (garbled && tellFormulaHint(materialKey)) setFormulaHint({ chapterId: hintChapter, open: true }); }, [garbled]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeFormulaHint = () => setFormulaHint(hint => ({ ...hint, open: false }));
  // Converting again with MinerU is the 添加资料 › PDF 解析 entry, with this PDF when the reader holds all of it; not offered for a book MinerU made.
  const canReconvert = offersReconvert({ onReconvert, canImport: hasContext(data, 'audio'), converter: sources[0]?.document?.converter, fileUrl });
  const reconvert = async () => {
    let file = null;
    try { file = new File([await originalBytes(fileUrl)], document?.filename || `${source.title || 'document'}.pdf`, { type: 'application/pdf' }); } catch { file = null; }
    onReconvert(file);
  };
  // What the original file is: nothing was kept ('none': said in 更多), or a file that went missing or changed (a fault: its notice stays).
  const canSyncOriginalText = canSyncReferencedText(document);
  const originalIssue = !localMode && document && !document.originalAvailable ? issueOf(document.original, { canSyncText: canSyncOriginalText }) : null;
  const originalNone = originalIssue?.kind === 'none', originalFault = !!originalIssue && !originalNone;
  if (document) attachTarget.current = { documentId: document.documentId || document.id, revision: document.revision, title: document.filename || document.title || source.title, format };
  const notices = [
    !localMode && pickPagesGuide && view !== 'original' && onPracticePages && (
      <InlineMessage key="pick-pages" tone="info" onDismiss={() => setPickPagesGuide(false)}
        action={{ label: ui('做这几页的题'), disabled: generateDisabled, onClick: () => loop.setOpen(!loop.open) }}>
        {ui('先翻到正在看的那一章或那几页，再点「做这几页的题」（或「AI 出题」旁的箭头 / 快捷键 P），就只会抽已学范围的题。')}
      </InlineMessage>
    ),
    // A document that only kept its text is said in 更多 (the 原始 PDF item, or 补全原文件…); a file that went missing or changed is a fault and keeps its notice.
    !localMode && originalFault && <OriginalNotice key="original" document={document} syncing={syncingOriginal} onSync={syncExternalOriginal}
      onAction={kind => (kind === 'sync' ? syncExternalOriginal() : setAttaching(kind))} />,
    !localMode && error && <InlineMessage key="error" tone="error">{error}</InlineMessage>,
    (quoteState?.status === 'ambiguous' || (reading && placed === 'ambiguous')) && <InlineMessage key="ambiguous" tone="warning">{ui('引用在资料中出现多次，请结合上下文核对位置。')}</InlineMessage>,
    quoteState?.status === 'stale' && <InlineMessage key="stale" tone="warning">{ui('引用位置与当前文字不一致，请重新核对这段原文。')}</InlineMessage>,
    quote && !loading && (view === 'text' ? quoteState?.status === 'missing' : reading && placed === 'missing')
      && <InlineMessage key="unplaced" tone="warning">{ui('没能精确定位这段引文，已显示所在资料。')}</InlineMessage>,
    source.selection && document?.currentRevision && document.currentRevision !== source.selection.revision
      && <InlineMessage key="revision" tone="warning">{ui('此引用来自较早版本，当前资料已有更新。')}</InlineMessage>,
    bilingual.notice,
    !localMode && loop.resumeNote === 'updated' && <p key="resume" className="reader-resume-note" role="status">{ui('资料已更新，已回到该章节大致的位置。')}</p>,
    formulaHint?.open && formulaHint.chapterId === hintChapter && view !== 'original' && (
      <InlineMessage key="formula" tone="info" data-formula-hint onDismiss={closeFormulaHint} dismissText={ui('关闭提示')}
        action={{ label: ui('看原始 PDF'), onClick: () => { closeFormulaHint(); chooseView('original'); } }}
        secondary={canReconvert ? { label: ui('用 MinerU 重新转换'), tip: ui('打开「添加资料」里的 PDF 解析，用本机 MinerU 把这份 PDF 再转换一次，公式会转成可读的写法。已经导入的这份不会变。'),
          onClick: () => { closeFormulaHint(); reconvert(); } } : undefined}>
        {ui('这一章公式较多，转换后的文字可能不好读。')}
      </InlineMessage>
    ),
  ].filter(Boolean);
  const pagerTitle = item => [itemLabel(item), item.title].filter(Boolean).join(' · ');
  // The links under the text: 上一章 / 下一章 when one chapter is drawn, else 上一节 / 下一节.
  const pagerLink = (target, word) => !target ? null : chaptered ? { word, title: chapterName(target, slides), go: () => chapter.goTo({ chapterId: target.id }) }
    : { word, title: pagerTitle(target), go: () => jumpTo(target) };
  // The chapter pager says its key ([ / ], onKeyDown).
  const pagerKey = direction => chaptered ? <kbd className="reader-pager__key" aria-hidden="true">{direction === 'previous' ? '[' : ']'}</kbd> : null;
  const pager = chaptered ? { label: chapterPagerLabel(), previous: pagerLink(chapter.around.previous, previousChapterWord()), next: pagerLink(chapter.around.next, nextChapterWord()) }
    : { label: ui('上一节与下一节'), previous: pagerLink(around.previous, ui('上一节')), next: pagerLink(around.next, ui('下一节')) };
  const pageText = section => textBySource.get(section.sourceId) ?? '';
  // 看原页: one page of the attached original PDF in a small panel, from the text views of a page-based document (never in the PDF tab).
  const peekable = paged && format === 'pdf' && view !== 'original', canPeek = peekable && !loading && !!document;
  // While the material opens, each page's 看原页 holds its place (hidden, not offered): a page does not grow a line when the material is there.
  const holdPeek = peekable && loading;
  const openPeek = useCallback((page, { figure = false } = {}) => setPeek({ page, figure }), []);
  useEffect(() => { if (!canPeek) setPeek(null); }, [canPeek]);
  // Opened from a question's 看原页图: the original page is up as soon as the document can show it, once (closing it does not bring it back).
  const peekOnOpen = useRef(peekPage);
  useEffect(() => { if (canPeek && peekOnOpen.current) { openPeek(peekOnOpen.current, { figure: true }); peekOnOpen.current = 0; } }, [canPeek, openPeek]);
  const peekBytes = async () => fileUrl ? originalBytes(fileUrl) : null;
  // Unread-image / skipped-page inline notice + quick handoff in 阅读 mode (#1457).
  const documentSkippedPages = useMemo(() => {
    const list = Array.isArray(document?.skippedPages) ? document.skippedPages
      : Array.isArray(documentItem?.skippedPages) ? documentItem.skippedPages : [];
    const existing = new Set(sources.map(item => item?.document?.page).filter(Number.isInteger));
    return [...new Set(list.filter(page => Number.isInteger(page) && page > 0 && !existing.has(page)))].sort((a, b) => a - b);
  }, [document?.skippedPages, documentItem?.skippedPages, sources]);
  const chapterIndex = chapter.index, chapterCount = chapter.chapters.length;
  const visibleSkippedPages = useMemo(() => {
    if (!documentSkippedPages.length) return [];
    if (!chaptered || !drawnChapter) return documentSkippedPages;
    const { startPage, endPage } = drawnChapter;
    const isFirst = chapterIndex === 0;
    const isLast = chapterIndex === chapterCount - 1;
    return documentSkippedPages.filter(page => (
      (page >= startPage && page <= endPage)
      || (isFirst && page < startPage)
      || (isLast && page > endPage)
    ));
  }, [documentSkippedPages, chaptered, drawnChapter, chapterIndex, chapterCount]);
  const loadOnePageImage = useCallback(page => pageImages([page]), [pageImages]);
  const readerOriginal = useMemo(() => handOffOriginal(document), [document]);
  const unreadImages = useMemo(() => {
    if (localMode || !paged) return null;
    const imageSet = new Set(Array.isArray(document?.imagePages) ? document.imagePages : Array.isArray(documentItem?.imagePages) ? documentItem.imagePages : []);
    const bySourceId = new Map();
    for (const item of sources) {
      if (!item?.id) continue;
      const docMeta = item.document || {};
      bySourceId.set(item.id, {
        hasImages: Boolean(docMeta.hasImages || imageSet.has(docMeta.page)),
        omittedVisuals: Array.isArray(docMeta.omittedVisuals) ? docMeta.omittedVisuals : [],
        text: item.text ?? '',
      });
    }
    return {
      title: materialName || document?.title || document?.filename || source.title || '',
      format,
      original: readerOriginal,
      canRenderImage: format === 'pdf' && !!fileUrl,
      loadPageImages: format === 'pdf' && fileUrl ? loadOnePageImage : null,
      bySourceId,
      skippedPages: visibleSkippedPages,
    };
  }, [localMode, paged, sources, document?.imagePages, documentItem?.imagePages, document?.title, document?.filename, materialName, source.title, format, readerOriginal, fileUrl, loadOnePageImage, visibleSkippedPages]);

  // 思维导图: the current chapter drawn from its headings, no model (reader/mind-map.js). Built lazily when the popover opens.
  const chapterPages = chapter.current ? { from: chapter.current.startPage, to: chapter.current.endPage } : null;
  const buildCurrentMindMap = useCallback(() => {
    if (paged && !aiOn) {
      const ids = new Set(sections.map(section => section.id));
      return buildMindMap({ title: chapter.current ? chapterTitle(chapter.current) : materialName, sections, outline: outline.filter(item => ids.has(item.id)) });
    }
    return buildMindMap({ title: materialName, sections: paged ? sections : [], outline, activeId, branch: true });
  }, [paged, aiOn, sections, outline, activeId, chapter.current, materialName, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const jumpMap = node => {
    const target = node.target || {};
    if (target.outlineId != null) { const item = outline.find(entry => entry.id === target.outlineId); if (item) jumpTo(item); return; }
    if (view === 'original') { if (target.page) setPdfPage(target.page); return; }
    armReturnCheck();
    scrollToNode(scroller.current, headingNode(scroller.current, target), { smooth: false });
  };
  // 错题: the rows of the 错题与待巩固 page that are questions of this material, this chapter's first (reader/wrong-rows.js).
  const drawnIds = useMemo(() => chaptered ? new Set(sections.map(section => section.id)) : null, [chaptered, sections]);
  const readWrong = useCallback(keys => readWrongBook({ call, keys }), [call]);
  const seekRow = row => { const item = outline.find(entry => entry.id === row.entryId); if (item) jumpTo(item); };
  const practiseRow = row => {
    const cards = [{ deckId: row.deckId, cardId: row.cardId }];
    if (onPracticePages) onPracticePages(loop.start({ kind: 'here', count: 1, cards }));
    else onPractice?.({ deckId: row.deckId, cardIds: [row.cardId] });
  };
  const marksSummary = useMemo(() => (localMode || !document ? null : collectMarksSummary({
    title: materialName || document.title || document.filename || source.title || '',
    sources,
    chapters: chapter.chapters || [],
    marks: marks.items || [],
    staleMarks: marks.staleMarks || [],
    annotations: keptItems,
    staleAnnotations: kept.stale || [],
    links: expandedLinks,
    slides,
  })), [localMode, document, materialName, source.title, sources, chapter.chapters, marks.items, marks.staleMarks, keptItems, kept.stale, expandedLinks, slides, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const jumpSummaryEntry = entry => {
    if (!entry) return;
    if (view === 'original' && Number.isInteger(entry.page)) { goToPage(entry.page); return; }
    const targetSource = sources.find(item => item.id === entry.sourceId) || (Number.isInteger(entry.page) ? sources.find(item => item.document?.page === entry.page) : null);
    if (targetSource) seekSource({ source: targetSource, quote: entry.quote || '' });
  };
  // 更多: what the toolbar does not show (reader/more-items.js). Each item opens what it always opened; 掌握度与覆盖 and AI 整理目录 open the 目录, where they live.
  const qualityText = [meters && masteryText(loop.current), !localMode && view !== 'original' && loop.coverage?.cards > 0 && coverageChipText(loop.coverage)].filter(Boolean).join(' · ');
  const openOutlineAnd = focus => {
    if (!outlineOn) toggle('outline');
    if (focus) requestAnimationFrame(() => requestAnimationFrame(() => root.current?.querySelector(focus)?.focus?.()));
  };
  const lifecycleMoreItems = [
    ...(!localMode && document ? [{
      id: 'marks-summary',
      icon: 'note',
      label: ui('批注与划线汇总…'),
      ...(marksSummary?.total ? { hint: String(marksSummary.total) } : {}),
      run: () => setSummaryOpen(true),
    }] : []),
    ...(!localMode && document?.original?.mode === 'reference' && canSyncOriginalText ? [{
      id: 'sync-original',
      icon: 'refresh',
      label: ui('同步最新文件内容'),
      run: syncExternalOriginal,
    }] : []),
  ];
  const dockedMoreItems = docked && !localMode ? [
    ...(onGenerate ? [{
      id: 'generate',
      icon: 'sparkle',
      label: ui('AI 出题'),
      disabled: generateDisabled,
      run: onGenerate,
    }] : []),
    ...(openCompanion ? [{
      id: 'companion',
      icon: 'book',
      label: ui('交互伴学页'),
      run: openCompanion,
    }] : []),
  ] : [];
  const menu = moreItems({ view, format, fileUrl: !!fileUrl, originalLoading: loadingOriginalPdf, localMode, translate: bilingual.supported, display: true, tools: localMode ? null : { on: toolsOn, count: groups.length },
    quality: qualityText && canOutline ? { text: qualityText } : null, assist: !!(assistTarget && call && view !== 'original'), download: originalHandling(document) === 'download',
    hostPreview: !!(document?.preview?.kind === 'file' && host?.openDocument), attach: !localMode && format !== 'pdf' && originalNone, extra: [...dockedMoreItems, ...lifecycleMoreItems, ...marks.moreItems, ...(extraItems || [])] },
  { setView: chooseView, find: openFind, translate: bilingual.openDialog, display: () => setDisplayOpen(true), tools: () => toggle('tools'), quality: () => openOutlineAnd(),
    assist: () => openOutlineAnd('.reader-outline__foot button'), download: downloadOriginal, hostPreview: () => host.openDocument(document.preview.path), attach: () => setAttaching('attach') });

  return <div className="study-document-viewer reader" ref={root} data-usage-area="reader" data-mode={view} data-tone={settings.tone} data-face={settings.face}
    data-narrow={narrow || undefined} data-docked={docked || undefined} style={readerVars(settings)} onKeyDown={onKeyDown}>
    <div className="reader-toolbar">
      <div className="reader-toolbar__group">
        {onBack && <Button size="sm" variant="secondary" icon="arrow-left" className="reader-back-to-question" onClick={onBack}>{backLabel}</Button>}
        {canOutline && <IconButton size="sm" icon="list" className="reader-toolbar__icon-btn" label={ui('目录')} aria-pressed={outlineOn} aria-controls={outlineOn ? outlineId : undefined}
          onClick={() => toggle('outline')} />}
        {/* While the material opens, 目录's place is held (hidden, not offered), so the toolbar does not grow or move when 目录 comes with the material. */}
        {!canOutline && loading && <IconButton size="sm" icon="list" className="reader-toolbar__icon-btn" label={ui('目录')} data-reserved="" aria-hidden="true" tabIndex={-1} disabled />}
      </div>
      {/* 出题 is the one primary control; the arrow beside it opens 做这几页的题 (shortcut P). 错题 and 思维导图 are panels.
          When docked beside a question, heavy authoring controls (AI 出题, 伴学页, 思维导图) fold out of the toolbar so the split pane stays calm. */}
      <div className="reader-toolbar__actions">
        {!localMode && !docked && openCompanion && (
          <Button size="sm" variant="secondary" iconEnd="arrow-right" onClick={openCompanion}>
            {ui('打开交互伴学页')}
          </Button>
        )}
        {!localMode && !docked && onGenerate && <span className="reader-split" data-tour="reader-generate">
          <Tooltip layer content={ui('从这份资料出题')}><Button variant="primary" size="sm" icon="sparkle" className="reader-split__main" disabled={generateDisabled} onClick={onGenerate}>{ui('AI 出题')}</Button></Tooltip>
          {view !== 'original' && onPracticePages && <ReadingPractice split loop={loop} unit={unit} busy={generateDisabled} onStart={practise} onStartHere={inlinePractice ? practiseHere : undefined} onGenerate={generatePages} onOpenDraft={onOpenDraftPages ? openDraftPages : undefined} />}
        </span>}
        {!localMode && (docked || !onGenerate) && view !== 'original' && onPracticePages && <ReadingPractice loop={loop} unit={unit} busy={generateDisabled} onStart={practise} onStartHere={inlinePractice ? practiseHere : undefined} onGenerate={generatePages} onOpenDraft={onOpenDraftPages ? openDraftPages : undefined} />}
        {!localMode && document && call && canStudyBank && <WrongPanel read={readWrong} cards={loop.cards} entryOf={loop.entryOf} drawn={drawnIds} chapterTitle={chapter.current ? chapterTitle(chapter.current) : ''}
          disabled={loop.status !== 'ready'} onPractice={practiseRow} onSeek={seekRow} openRequest={wrongRequest} onOpenRequested={() => setWrongRequest(false)} />}
        {!loading && !docked && <MindMapPanel buildMap={buildCurrentMindMap} document={materialName} pages={chapterPages} onJump={jumpMap} />}
        {marks.chip}
      </div>
      <p className="reader-toolbar__where">{where ? <Tooltip layer content={where}><span tabIndex={0}>{where}</span></Tooltip> : null}</p>
      {view === 'original' && <HelpTip label={ui('在原始 PDF 里怎么提问')} placement="bottom-end">{ui('在原始 PDF 里按页提问（「学习工具」）；要问选中的一段，请切换到「阅读」。')}</HelpTip>}
      {!localMode && loop.returnDelta > 0 && <span className="reader-toolbar__delta" role="status">{uiFormat('本轮 +{0}%', [loop.returnDelta])}</span>}
      <div className="reader-toolbar__group reader-toolbar__group--end">
        {/* 文字 | 原始 PDF (#1001): for a PDF whose original file is here; in a narrow reader the views stay in 更多 only, so the toolbar keeps one row. */}
        {canOriginal && !compact && <SegmentedControl size="xs" className="reader-view-switch" itemClassName="reader-view-switch__item" data-tour="reader-view-switch" label={ui('显示方式')} value={view === 'original' ? 'original' : 'text'}
          onChange={value => chooseView(value === 'original' ? 'original' : textView)} options={[{ value: 'text', label: ui('文字') }, { value: 'original', label: ui('原始 PDF') }]} />}
        <ReaderMore items={menu} attention={(!!capture && !toolsOn) || marks.moreItems.length > 0} />
      </div>
    </div>
    {view !== 'original' && <div className="reader-progress" aria-hidden="true"><span ref={progressBarRef} style={{ transform: `scaleX(${position.progress})` }} /></div>}
    {finding && view !== 'original' && <FindBar query={query} onQuery={setQuery} total={total} index={Math.min(match, Math.max(total - 1, 0))} elsewhere={elsewhere}
      caseSensitive={caseSensitive} onCaseSensitive={setCaseSensitive} onStep={stepFind} onClose={closeFind} inputRef={findInput} />}
    <div className="study-document-notices reader-notices">{notices}</div>
    <div className="reader-aux">
      {strip}
      {quote && <div className="reader-aux__bar"><blockquote className="highlight-quote reader-aux__quote"><MathText text={quote} /></blockquote>
        {canPeek && !!fileUrl && Number.isInteger(source.document?.page) && <Button variant="quiet" size="sm" className="reader-peek" data-peek-page={source.document.page} title={ui('看原页')} onClick={() => openPeek(source.document.page)}>{ui('看原页')}</Button>}
        {reread && <RereadBar reread={reread} onPractise={!localMode && onPracticePages && loop.selected?.cards?.length ? () => practise(loop.selected) : null} />}</div>}
      {!localMode && <AudioCorrections audio={source.audio} onReview={call && canAudio && source.audio?.corrections ? () => call('audio.corrections.review', { sourceId: source.id }) : null} />}
      {!localMode && !toolsOn && view !== 'original' && <StaleAnnotations stale={kept.stale} staleMarks={marks.staleMarks} onClear={clearStaleAnnotations}
        onDismissAnnotation={dismissStaleAnnotation} onDismissMark={marks.dismissStaleMark} onClearMarks={marks.clearStaleMarks} />}
    </div>
    <div className="reader-layout" data-outline={outlineOn ? 'on' : 'off'} data-tools={toolsOn ? 'on' : 'off'}>
      {narrow && (outlineOn || toolsOn) && <Button variant="surface" className="reader-scrim" aria-label={ui('关闭面板')} onClick={() => setOverlay(null)} />}
      {reserveOutline && <div className="reader-outline" aria-hidden="true" />}
      {/* 正在打开资料… floats at the bottom of the layout instead of taking a line above the text: when the material comes, nothing on screen moves up. */}
      {loading && <LoadingState className="reader-loading" label={ui('正在打开资料…')} />}
      {outlineOn && <OutlinePanel id={outlineId} data-tour="reader-outline" items={outline} activeId={activeId} labelOf={itemLabel} onJump={jumpTo} meters={meters} upgradedIds={loop.upgradedIds} reads={outlineReads}
        coverage={!localMode && view !== 'original' && loop.coverage?.cards > 0 ? loop.outlineCoverage : null} coverageTotals={loop.coverage}
        coverageAction={!localMode && data && canQueueGenerate && offersDocumentTopUp({ item: documentItem, coverage: loop.coverage, hasTopUpTarget: loop.hasTopUpTarget, jobs: data.jobs, modelReady: modelReadiness(data).ready })
          ? <DocumentTopUp item={documentItem} revision={data.revision} placement="bottom-start" block /> : null}
        footer={assistTarget && call && view !== 'original' ? <OutlineAssist call={call} target={assistTarget} current={outline} saved={aiOutline} stale={document?.outlineStale}
          missing={aiOutline ? Math.max(0, aiOutline.entries.length - aiItems.length) : 0} onSaved={setAiOutline} onCleared={() => setAiOutline(null)} onChanged={() => onPublished?.()} /> : null} />}
      {returnSpot && view !== 'original' && (
        <Button variant="secondary" size="sm" icon="arrow-left" className="reader-jump-back" aria-keyshortcuts="Alt+ArrowLeft" onClick={jumpBack}>
          {uiFormat('回到{0}', [returnSpot.label])}
        </Button>
      )}
      <div className="reader-scroll" ref={scroller} tabIndex={0} role="region" aria-label={localMode ? localContent.title || source.title || ui('资料内容') : ui('资料内容')} data-mode={view}>
        <div className="reader-page">
          <div className="study-document-body" ref={body} onMouseUp={select} onKeyUp={select} onTouchEnd={select} onClick={pick} onCopy={copy} onContextMenu={marks.onContextMenu}>
            {view === 'original'
              ? <PdfOriginal fileUrl={fileUrl} title={source.title || ui('原始 PDF')} page={pdfPage} total={totalPages} onPage={goToPage} settings={pdfView} onSettings={change => setPdfView(current => ({ ...current, ...change }))} />
              : reading
                ? html ? <div className="reader-html source-md" data-study-text="true" dangerouslySetInnerHTML={{ __html: html }} />
                  : <ReadingSections key={chapter.current?.id} sections={sections} labelOf={labelOf} onPeek={canPeek ? openPeek : undefined} peekHeld={holdPeek} scrollRoot={scroller} unreadImages={unreadImages} />
                : paged ? sections.map(section => <section key={section.id} className="study-document-page reader-section reader-section--page"
                  data-outline-id={section.id} data-study-page={section.page} data-study-source={section.sourceId}>
                  <header className="reader-section__head" data-find-skip="true">
                    <span className="reader-section__label">{labelOf(section)}</span>
                    {canPeek ? <Button variant="quiet" size="sm" className="reader-peek" data-peek-page={section.page} title={ui('看原页')} onClick={() => openPeek(section.page)}>{ui('看原页')}</Button>
                      : holdPeek && <Button variant="quiet" size="sm" className="reader-peek" data-reserved="" aria-hidden="true" tabIndex={-1} disabled>{ui('看原页')}</Button>}
                  </header>
                  <QuotedText format={format} text={pageText(section)} quote={section.sourceId === source.id ? quote : ''} anchor={source.selection} scroller={scroller} />
                </section>)
                  : <QuotedText format={format} text={content || sources[0]?.text || ''} quote={quote} anchor={source.selection} scroller={scroller} />}
          </div>
          {view !== 'original' && (pager.previous || pager.next) && <nav className="reader-pager" data-pager={chaptered ? 'chapter' : 'section'} aria-label={pager.label}>
            {pager.previous ? <Button variant="surface" className="reader-pager__link" data-direction="previous" aria-keyshortcuts={chaptered ? '[' : undefined} onClick={pager.previous.go}>
              <small>{pager.previous.word}{pagerKey('previous')}</small><span>{pager.previous.title}</span></Button> : <span />}
            {pager.next ? <Button variant="surface" className="reader-pager__link" data-direction="next" aria-keyshortcuts={chaptered ? ']' : undefined} onClick={pager.next.go}>
              <small>{pager.next.word}{pagerKey('next')}</small><span>{pager.next.title}</span></Button> : <span />}
          </nav>}
        </div>
      </div>
      {!localMode && <aside className="study-document-side reader-tools" data-tour="source-tools" id={toolsId} aria-label={ui('学习工具')} hidden={!toolsOn}>
        {inlinePractice && view !== 'original' && <SectionPractice loop={loop} outline={outline} title={here ? [itemLabel(here), here.title].filter(Boolean).join(' · ') : ''}
          chapterName={chapter.current ? chapterTitle(chapter.current) : ''} unit={unit}
          inline={inlinePractice} version={data?.revision} visible={toolsOn} request={practiceRequest} onRequested={() => setPracticeRequest(null)}
          onWrong={canStudyBank ? () => setWrongRequest(true) : undefined}
          onNotes={showNotes} onSeek={seekSource} onElsewhere={onPracticePages ? practise : undefined} />}
        <h3 className="reader-panel__title">{ui('学习')}</h3>
        <div className="study-document-selection">
          {view !== 'original' && <Button className="study-document-wide" icon="plus" onPointerDown={event => { event.preventDefault(); select(); }} onClick={select}>{ui('使用当前选区')}</Button>}
          {learningPanels.map(panel => <div key={panel.scope} className="reader-learning" data-scope={panel.scope} hidden={panel.hidden}>
            <DocumentLearning call={call} document={learningDocument} {...panel.props} data={data} primary={!onGenerate} usedBy={source.usedBy} onPublished={refreshLinks} onOpenCard={onOpenCard}
              onOpenDeck={onOpenDeck} onPractice={onPractice} onStarted={onStarted} />
          </div>)}
          {/* Case practice (WP12): a passage can be the seed of a case paper. */}
          {onCaseFromPassage && view !== 'original' && <Button className="study-document-wide" disabled={!capture?.quote || !!capture.crossPage} title={!capture?.quote ? ui('先在原文中选中一段文字') : capture.crossPage ? ui('选区跨了多页，请在一页内选择。') : undefined}
            onClick={() => onCaseFromPassage({ sourceId: capture.sourceId || source.id, quote: capture.quote })}>{ui('围绕这段出案例题')}</Button>}
        </div>
        <PassageLinksPanel model={model} focusedKey={focusedKey} onFocus={setFocusedKey} onOpen={onOpenCard} onAnnotation={openAnnotation} order={sourceOrder} chapterSources={chapterSources} />
        {marksSummary?.total > 0 && <MarksSummarySection summary={marksSummary} onJump={jumpSummaryEntry} onOpenAnnotation={openAnnotation} onOpenSheet={() => setSummaryOpen(true)} />}
        {toolsOn && <StaleAnnotations stale={kept.stale} staleMarks={marks.staleMarks} onClear={clearStaleAnnotations} onDismissAnnotation={dismissStaleAnnotation}
          onDismissMark={marks.dismissStaleMark} onClearMarks={marks.clearStaleMarks} />}
      </aside>}
    </div>
    {bilingual.layer}
    {bilingual.dialog}
    {marks.menu}
    <ExplainCard shown={explainShown} />
    {summaryOpen && marksSummary && <MarksSummaryDialog open={summaryOpen} summary={marksSummary} onClose={() => setSummaryOpen(false)}
      onJump={jumpSummaryEntry} onOpenAnnotation={openAnnotation} />}
    {displayOpen && <DisplayDialog settings={settings} onChange={updateSettings} onReset={resetSettings} underline={!localMode} extra={bilingual.displayRow} onClose={() => setDisplayOpen(false)} />}
    {peek && canPeek && <Suspense fallback={null}><PagePeek key={document.revision} page={peek.page} figure={peek.figure} totalPages={Math.max(0, ...sources.map(item => item.document?.totalPages || 0))}
      status={peekStatus({ available: !!fileUrl, original: document.original })} loadBytes={peekBytes} onClose={() => setPeek(null)} onAttach={kind => { setPeek(null); setAttaching(kind); }}
      onShowOriginal={page => { setPeek(null); if (page) setPdfPage(page); setMode('original'); }} /></Suspense>}
    {!localMode && attaching && attachTarget.current && <OriginalDialog target={attachTarget.current}
      call={call} host={host} intent={attaching} onClose={() => setAttaching(null)} onChanged={result => {
        if (result?.revision) setSyncedTarget({ documentId: result.documentId || result.id, revision: result.revision });
        setReload(count => count + 1);
        setKeptReload(count => count + 1);
      }} />}
  </div>;
}
