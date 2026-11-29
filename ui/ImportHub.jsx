import React, { cloneElement, isValidElement, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ui, uiFormat, errorMessage } from './i18n.js';
import { useInjectCss } from './shared.js';
import { Button, Disclosure, Field, FileDrop, Icon, InlineMessage, SegmentedControl, TextArea, TextInput } from './components/index.js';
import CourseField, { parseCourses } from './CourseField.jsx';
import { coursesForFile } from './import-course.js';
import { sourceFormatLabel } from './SourcePicker.jsx';
import LargeDocumentCard, { ConverterMain } from './LargeDocumentCard.jsx';
import { PdfConversion } from './pdf-conversion-lazy.jsx';
import { looksLikeConvertedJson } from '../lib/converted-document.js';
import { LARGE_DOCUMENT_LIMITS, classifyImportFailure } from '../lib/large-documents.js';
import { MAX_OFFICE_BYTES, MAX_TEXT_DOCUMENT_BYTES, isPagedFormat, isSlideFormat, maxBytesFor, megabytes } from '../lib/office/limits.js';
import { AUDIO_EXTENSIONS, SUBTITLE_TIMED_EXTENSIONS } from '../lib/audio-formats.js';
import { useRetrievalStatus } from './retrieval-status.js';
import { IMPORT_ERROR } from '../lib/import-errors.js';
import { SELECTION_CHARS } from '../lib/limits.js';
import { extensionOf } from './file-names.js';
import { formatNumber } from './format.js';
import { toBase64 } from './upload.js';
import css from './import-hub.css';
import { hasContext, pageAvailable } from './capabilities.js';
import { useStudy } from './study-context.jsx';
import { canPickNative, pickNativePdf } from './pdf-source.js';
import { repeatedText, restoreRepeated } from './RepeatedNote.jsx';
import { useHandOff } from './hand-off/use-hand-off.js';
import { HandOff } from './hand-off/HandOff.jsx';
import { failedImportInput, lastingFailures, rejectedFilesInput } from './import-hand-off.js';
import { CUSTOM_BOOK_LABEL, customOfferOf, customOffered, markCustomOffered } from './custom-entry.js';
import IndexHint from './IndexHint.jsx';
import { hintDocOf } from './index-hint.js';
import { pageListText } from './unread-visuals.js';

/* The one way to add material (O-3, O-4, P19–P21, P05). The course is one line
   (the current course, or what the learner chose, or the course a file name
   names when nothing is chosen) with 更改 beside it; one drop zone takes documents
   and JSON decks together and routes each file by type; recordings and subtitles
   go to the audio tab (which shows the estimate first), pasting text is the third.
   Every file shows its own status, failures stay next to the file with a plain
   reason (a PDF with no text, or too large, with the converter staged right under
   it), and a fully successful batch hands its summary to onComplete (the App
   closes the dialog, shows the toast and highlights the new material). */

/** PDF, Markdown, LaTeX, HTML and TXT. Word and PowerPoint (.pptx and the old .ppt) have MAX_OFFICE_BYTES (one constant per format: lib/office/limits.js). */
export const MAX_DOCUMENT_BYTES = MAX_TEXT_DOCUMENT_BYTES;
export { MAX_OFFICE_BYTES };
export const MAX_DECK_BYTES = 2_000_000;
/** PDF and text documents; Word and PowerPoint follow them in the picker (HUB_DOCUMENTS). */
const DOCUMENT_EXTENSIONS = ['.pdf', '.md', '.markdown', '.tex', '.ltx', '.latex', '.html', '.htm', '.txt'];
const OFFICE_EXTENSIONS = ['.docx', '.pptx', '.ppt'];
// Documents in the order the native picker shows them: .docx, .pptx and .ppt right after .pdf.
const HUB_DOCUMENTS = ['.pdf', ...OFFICE_EXTENSIONS, ...DOCUMENT_EXTENSIONS.slice(1)];
/* Old Office and other word-processor formats are accepted only to explain, per file, what to do instead. */
const LEGACY_EXTENSIONS = ['.doc', '.wps', '.key', '.pages'];
const DECK_EXTENSIONS = ['.json'];
const SUBTITLE_EXTENSIONS = SUBTITLE_TIMED_EXTENSIONS;
// '.json' is only a document when it is a converter's output (MinerU, Docling); a question deck takes the deck route.
const FORMAT_OF = { '.pdf': 'pdf', '.docx': 'docx', '.pptx': 'pptx', '.ppt': 'ppt', '.md': 'md', '.markdown': 'md', '.tex': 'tex', '.ltx': 'tex', '.latex': 'tex', '.html': 'html', '.htm': 'html', '.txt': 'txt', '.json': 'json' };

/** The size limit of a file, by its format. */
export const documentLimit = name => maxBytesFor(FORMAT_OF[extensionOf(name)]);

const LEGACY_MESSAGES = {
  '.doc': '暂不支持旧版 .doc，请在 Word 里另存为 .docx 或 PDF 后再导入。',
  '.wps': '暂不支持 .wps 文件，请在 WPS 里另存为 .docx 或 PDF 后再导入。',
  '.key': '暂不支持 Keynote（.key），请在 Keynote 里导出为 PowerPoint 或 PDF 后再导入。',
  '.pages': '暂不支持 Pages（.pages），请在 Pages 里导出为 Word 或 PDF 后再导入。',
};

/**
 * Extensions the drop zone accepts, documents first (the native picker shows one
 * long list and cuts it off at the end). Subtitles and audio need the audio
 * component; audio stays so a dropped recording is routed to its own tab.
 */
export function importAccept({ audio = false } = {}) {
  return [...HUB_DOCUMENTS, ...DECK_EXTENSIONS, ...LEGACY_EXTENSIONS, ...(audio ? [...SUBTITLE_EXTENSIONS, ...AUDIO_EXTENSIONS] : [])];
}

/** 'document' | 'deck' | 'subtitle' | 'audio' | 'legacy' | null for a dropped file. */
export function routeImportFile(file, { audio = false } = {}) {
  const extension = extensionOf(file?.name);
  if (LEGACY_EXTENSIONS.includes(extension)) return 'legacy';
  if (HUB_DOCUMENTS.includes(extension)) return 'document';
  if (DECK_EXTENSIONS.includes(extension)) return 'deck';
  if (audio && SUBTITLE_EXTENSIONS.includes(extension)) return 'subtitle';
  if (audio && AUDIO_EXTENSIONS.includes(extension)) return 'audio';
  return null;
}

/** Bilibili-style subtitle JSON ({ body: [{ from, to, content }] }) rather than a question deck. */
export function looksLikeSubtitleJson(text) {
  try {
    const value = JSON.parse(String(text).replace(/^﻿/, ''));
    const body = Array.isArray(value) ? value : value?.body;
    return Array.isArray(body) && body.length > 0 && !Array.isArray(value?.cards) &&
      body.every(cue => cue && typeof cue === 'object' && 'content' in cue && ('from' in cue || 'to' in cue));
  } catch { return false; }
}

/* Why an import failed, in words a student can act on. The host sends a code (lib/import-errors.js; Word and PowerPoint
   failures carry OfficeFileError's own) and, for a limit, the number it enforced: the sentence is picked by the code and
   prints that number, so a limit changed in lib/ changes what is read here. `format` is the file's own format, known to
   the panel, for the two Office messages. */
const damaged = ({ format }) => isSlideFormat(format)
  ? ui('这个 PowerPoint 文件读不出来（可能已损坏）。请在 PowerPoint 里重新另存为 .pptx 后再试。')
  : ui('这个 Word 文件读不出来（可能已损坏）。请在 Word 里重新另存为 .docx 后再试。');
const protectedFile = () => ui('这个文件有密码保护，或是旧版格式。请去掉密码并另存为 .docx、.pptx 或 PDF 后再导入。');
const tooBigUnpacked = () => ui('这个文件展开后太大或格式特殊，无法读取。请拆分，或另存为 PDF 后再导入。');
const IMPORT_COPY = {
  [IMPORT_ERROR.PDF_INVALID]: ({ limit = MAX_TEXT_DOCUMENT_BYTES }) => uiFormat('这个 PDF 读不出来（可能已损坏或超过 {0} MB）。请重新导出 PDF 后再试。', [megabytes(limit)]),
  [IMPORT_ERROR.DOCUMENT_TOO_LARGE]: ({ limit = MAX_TEXT_DOCUMENT_BYTES }) => uiFormat('文件超过 {0} MB。请按章节拆分后再导入。', [megabytes(limit)]),
  [IMPORT_ERROR.OFFICE_TOO_LARGE]: ({ limit = MAX_OFFICE_BYTES }) => uiFormat('文件超过 {0} MB。请压缩图片或拆分后再导入。', [megabytes(limit)]),
  [IMPORT_ERROR.TOO_MANY_PAGES]: ({ limit = LARGE_DOCUMENT_LIMITS.pdfPages }) => uiFormat('PDF 超过 {0} 页。请按章节拆分后再导入。', [limit]),
  [IMPORT_ERROR.TEXT_TOO_LONG]: ({ limit = SELECTION_CHARS }) => uiFormat('提取出的文字超过 {0} 字符。请按章节拆分后再导入。', [formatNumber(limit)]),
  [IMPORT_ERROR.NOT_UTF8]: () => ui('文本文件需要是 UTF-8 编码。请在编辑器里“另存为 UTF-8”后再导入。'),
  [IMPORT_ERROR.UNSUPPORTED_FORMAT]: () => ui('不支持这种文件。可以导入 PDF、Word、PowerPoint、Markdown、LaTeX、HTML、TXT、JSON 题组和字幕。'),
  [IMPORT_ERROR.UPLOAD_INCOMPLETE]: () => ui('文件没能完整读取，请重试。'),
  // OfficeFileError codes (lib/office/zip.js): unreadable package, locked or old file, unpacked size.
  corrupt: damaged, invalid: damaged, xml: damaged, 'not-zip': damaged, 'unsupported-method': damaged,
  encrypted: protectedFile, ole: protectedFile,
  zip64: tooBigUnpacked, bomb: tooBigUnpacked, 'too-many-entries': tooBigUnpacked,
};
// Failures that repeat when tried again (size, encoding, format, no text); only an interrupted upload is worth a retry.
const RETRYABLE = new Set([IMPORT_ERROR.UPLOAD_INCOMPLETE]);
/* Only for a host that sends words and no code (it predates lib/import-errors.js): the wording picks the code. Delete this
   table once no such host is supported; the copy above stays. */
const OLD_HOST_WORDING = [
  [/not a valid PDF|不是有效 PDF|PDF 文件无效|PDF is invalid/i, IMPORT_ERROR.PDF_INVALID],
  [/exceeds 40 MB|at most 40 MB|超过 40 MB/i, IMPORT_ERROR.OFFICE_TOO_LARGE],
  [/not a valid DOCX/i, 'corrupt', { format: 'docx' }],
  [/not a valid PPTX/i, 'corrupt', { format: 'pptx' }],
  [/password-protected or in an old format/i, 'encrypted'],
  [/too large when unpacked|ZIP64/i, 'bomb'],
  [/exceeds 8 MB|at most 8 MB|超过 8 MB|8 MB/i, IMPORT_ERROR.DOCUMENT_TOO_LARGE],
  [/UTF-8/i, IMPORT_ERROR.NOT_UTF8],
  [/200 (?:页|pages)/i, IMPORT_ERROR.TOO_MANY_PAGES],
  [/600,000/, IMPORT_ERROR.TEXT_TOO_LONG],
  [/Supported document formats/i, IMPORT_ERROR.UNSUPPORTED_FORMAT],
  [/dataBase64/i, IMPORT_ERROR.UPLOAD_INCOMPLETE],
];
const limitOf = error => [error?.limit, error?.details?.limit].find(Number.isFinite);

/** { code, limit?, format? } when the failure is one this panel can explain, else null. */
function classifyImport(error, context = {}) {
  if (typeof error?.code === 'string' && Object.hasOwn(IMPORT_COPY, error.code)) return { code: error.code, limit: limitOf(error), format: context.format };
  const message = String(error?.message ?? error ?? '');
  const hit = OLD_HOST_WORDING.find(([pattern]) => pattern.test(message));
  return hit ? { code: hit[1], format: context.format, ...hit[2] } : null;
}
/* Failures that will repeat on retry. */
const permanentError = (message, extra) => Object.assign(new Error(message), { permanent: true, ...extra });
const limitError = (code, limit) => permanentError(IMPORT_COPY[code]({ limit }), { code, limit });
export function isPermanentImportError(error, context) {
  if (error?.permanent) return true;
  const found = classifyImport(error, context);
  return !!found && !RETRYABLE.has(found.code);
}

/** A failure in words a student can act on; unknown messages are kept as they are. */
export function plainImportError(error, context) {
  const found = classifyImport(error, context);
  if (found) return IMPORT_COPY[found.code](found);
  return String(error?.message ?? error ?? '').trim() || ui('导入失败，请重试。');
}

/* One document through the ordinary import (a PDF, Word, text, or a converter's JSON/Markdown). `courses` is the field (the learner's choice or the
   current course); when it is empty the file's own name may name one course (ui/import-course.js), and the result says so. `convertible`: the PDF
   converters are there, so a PDF with no text can be handed to them (the hub offers it; nothing runs until the learner presses start). */
async function importDocumentFile(file, { call, courses = [], known = [], convertible = false, canChat = true }) {
  const limit = documentLimit(file.name);
  if (file.size > limit) throw limitError(limit > MAX_DOCUMENT_BYTES ? IMPORT_ERROR.OFFICE_TOO_LARGE : IMPORT_ERROR.DOCUMENT_TOO_LARGE, limit);
  const filed = coursesForFile(file, { chosen: courses, known });
  const value = await call('materials.document.import', { dataBase64: await toBase64(file), filename: file.name, courses: filed.courses });
  const sourceIds = value?.sourceIds || value?.document?.sourceIds || [];
  const format = value?.document?.format || FORMAT_OF[extensionOf(file.name)];
  const converted = value?.document?.sources?.find(source => source?.document?.converter)?.document.converter;
  const skippedPages = Array.isArray(value?.skippedPages) ? value.skippedPages : Array.isArray(value?.document?.skippedPages) ? value.document.skippedPages : [];
  const imagePages = Array.isArray(value?.imagePages) ? value.imagePages : Array.isArray(value?.document?.imagePages) ? value.document.imagePages : [];
  const omittedVisuals = Array.isArray(value?.omittedVisuals) ? value.omittedVisuals : Array.isArray(value?.document?.omittedVisuals) ? value.document.omittedVisuals : [];
  if (!sourceIds.length) {
    if (format === 'pdf') throw permanentError(convertible
      ? ui('没有读到可用的文字，可能是扫描件或图片。下面可以在本机解析它（带文字识别，不会上传）。')
      : ui('没有读到可用的文字，可能是扫描件或图片。请先做文字识别（OCR）再导入。'), convertible ? { scanned: true, allImages: true } : { allImages: true });
    throw permanentError(isSlideFormat(format)
      ? ui(canChat ? '没有读到可用的文字，这份幻灯片里的图片不会自动识别。可以发给主会话或 agy CLI 看图，或先导出为带文字的 PDF 再导入。'
        : '没有读到可用的文字，这份幻灯片里的图片不会自动识别。可以交给 agy CLI 看图，或先导出为带文字的 PDF 再导入。')
      : ui('文件里没有可用的文字。'), isSlideFormat(format) ? { allImages: true } : {});
  }
  return { kind: 'document', title: value?.document?.title || file.name, format, documentId: value?.documentId, sourceIds,
    pages: sourceIds.length, skippedPages, ...(imagePages.length ? { imagePages } : {}), ...(omittedVisuals.length ? { omittedVisuals } : {}),
    courses: filed.courses, courseHow: filed.how, ...(converted ? { converted } : {}),
    ...(value?.repeated ? { repeated: value.repeated } : {}) };
}

async function importOne(file, { call, courses = [], known = [], audio = false, convertible = false, deckImport = true, canChat = true }) {
  const kind = routeImportFile(file, { audio });
  if (kind === 'audio') throw permanentError(ui('音频请在「音频 / 录音」里导入，那里会先转写成文字。'), { carry: true });
  if (kind === 'subtitle') throw permanentError(ui('字幕要在「音频 / 录音」里确认后再导入：那里会先估算用量。'), { carry: true });
  if (kind === 'legacy') throw permanentError(ui(LEGACY_MESSAGES[extensionOf(file.name)]));
  if (!kind) throw permanentError(ui('不支持这种文件。可以导入 PDF、Word、PowerPoint、Markdown、LaTeX、HTML、TXT、JSON 题组和字幕。'));
  if (kind === 'document') return importDocumentFile(file, { call, courses, known, convertible, canChat });
  const text = await file.text();
  // A converter's JSON (WP28) is a textbook, not a question deck.
  if (kind === 'deck' && looksLikeConvertedJson(text)) return importDocumentFile(file, { call, courses, known, convertible, canChat });
  if (kind === 'deck' && !looksLikeSubtitleJson(text)) {
    if (!deckImport) throw permanentError(ui('这是题组文件，需要启用题库与出题组件后才能导入。'));
    if (file.size > MAX_DECK_BYTES) throw permanentError(ui('题组文件不能超过 2 MB。'));
    const proposal = await call('draft.import.propose', { text });
    // A JSON deck keeps one course: the first (a deck belongs to one course).
    const deck = await call('draft.import', { text, title: proposal?.title, course: courses[0] ?? proposal?.course ?? '' });
    return { kind: 'deck', title: deck.title, deck, count: deck.cards?.length || 0 };
  }
  // Bilibili-style subtitle JSON: a subtitle, so it is confirmed in the audio form like .srt and .vtt.
  throw permanentError(audio ? ui('字幕要在「音频 / 录音」里确认后再导入：那里会先估算用量。') : ui('这是字幕文件，需要启用音频组件后才能导入。'), audio ? { carry: true } : {});
}

/**
 * Import files one after another. onUpdate(index, { status, result?, error? })
 * reports 'working', then 'done' or 'error'. Resolves to
 * [{ file, status: 'done'|'error', result?, error?, permanent? }]; it never
 * throws. `permanent` errors repeat on retry (offer removal instead).
 * `known`: the library's courses (a file name may name one when `courses` is empty); `convertible`: PDF conversion is available.
 * An error may carry `carry` (the file belongs in the audio form), `scanned` (a PDF with no text that the converters can read) or `large`.
 */
export async function runImport(files, { call, courses = [], known = [], audio = false, convertible = false, deckImport = true, canChat = true, onUpdate } = {}) {
  const results = [];
  for (const [index, file] of [...files].entries()) {
    onUpdate?.(index, { status: 'working' });
    try {
      const result = await importOne(file, { call, courses, known, audio, convertible, deckImport, canChat });
      results.push({ file, status: 'done', result });
      onUpdate?.(index, { status: 'done', result });
    } catch (error) {
      const format = FORMAT_OF[extensionOf(file.name)];
      const context = { format: routeImportFile(file, { audio }) === 'document' ? format : undefined };
      const message = plainImportError(error, context), permanent = isPermanentImportError(error, context);
      /* Too large to import as it is (WP28): the hub explains how a big book is used instead. Only a PDF can be converted:
         a text file over the limit is split by chapter, as the message says. */
      const kind = classifyImportFailure(error), large = format === 'pdf' && (kind === 'pdf-size' || kind === 'pdf-pages' || kind === 'text-chars') ? kind : undefined;
      const flags = { ...(large ? { large } : {}), ...(error?.scanned ? { scanned: true } : {}), ...(error?.allImages ? { allImages: true } : {}), ...(error?.carry ? { carry: true } : {}) };
      results.push({ file, status: 'error', error: message, permanent, ...flags });
      onUpdate?.(index, { status: 'error', error: message, permanent, ...flags });
    }
  }
  return results;
}

/** { done, failed, documents, decks, sourceIds, conversions?, chatless? } of finished imports. `chatless`: this host has no main chat, so the done message offers
    what it can do instead. */
export function importSummary(results, { canChat = true } = {}) {
  const done = results.filter(item => item.status === 'done' && item.result);
  const of = kind => done.map(item => item.result).filter(result => result.kind === kind);
  const documents = of('document'), conversions = of('conversion');
  return { done: done.length, failed: results.filter(item => item.status === 'error').length, documents,
    decks: of('deck').map(result => result.deck), sourceIds: documents.flatMap(document => document.sourceIds),
    ...(conversions.length ? { conversions } : {}), ...(canChat ? {} : { chatless: true }) };
}

/** The confirmation toast: “已导入「X」（N 页）” and what else happened. */
export function importDoneMessage({ documents = [], decks = [], conversions = [], chatless = false } = {}) {
  const parts = [];
  if (documents.length === 1) {
    const [document] = documents;
    parts.push(!isPagedFormat(document.format) ? uiFormat('已导入「{0}」', [document.title])
      : document.pages === 1 ? uiFormat('已导入「{0}」（1 页）', [document.title]) : uiFormat('已导入「{0}」（{1} 页）', [document.title, document.pages]));
    // A course the name of the file suggested is said (it was a guess); the learner's own choice is already on the screen.
    if (document.courseHow === 'file-name' && document.courses?.[0]) parts.push(uiFormat('归入「{0}」（文件名里有课程名）', [document.courses[0]]));
    const slide = isSlideFormat(document.format);
    if (document.skippedPages?.length) {
      parts.push(slide
        ? uiFormat('第 {0} 张仅含图片或没有文字已跳过', [pageListText(document.skippedPages)])
        : uiFormat('第 {0} 页仅含图片或没有文字已跳过', [pageListText(document.skippedPages)]));
    }
    if (document.imagePages?.length) {
      parts.push(slide
        ? uiFormat(chatless ? '第 {0} 张含未识别图片、图表或嵌入对象，可在阅读器复制给 agy CLI' : '第 {0} 张含未识别图片、图表或嵌入对象，可在阅读器发给主会话或 agy CLI', [pageListText(document.imagePages)])
        : uiFormat(chatless ? '第 {0} 页含未识别图片，可在阅读器复制给 agy CLI' : '第 {0} 页含未识别图片，可在阅读器发给主会话或 agy CLI', [pageListText(document.imagePages)]));
    }
  } else if (documents.length > 1) {
    parts.push(uiFormat('已导入 {0} 份资料', [documents.length]));
    const withUnread = documents.filter(document => document.imagePages?.length || document.skippedPages?.length).length;
    if (withUnread > 0) parts.push(uiFormat(chatless ? '其中 {0} 份含未识别图片或仅图片页，可在阅读器复制给 agy CLI' : '其中 {0} 份含未识别图片或仅图片页，可在阅读器发给主会话或 agy CLI', [withUnread]));
  }
  if (decks.length === 1) parts.push(uiFormat('题组「{0}」已存为草稿（{1} 题）', [decks[0].title, decks[0].cards?.length || 0]));
  else if (decks.length > 1) parts.push(uiFormat('{0} 个题组已存为草稿', [decks.length]));
  const providers = new Set(conversions.map(job => job.converter === 'marker' ? 'Marker' : 'MinerU'));
  const provider = providers.size === 1 ? [...providers][0] : '';
  if (conversions.length === 1) parts.push(uiFormat('「{0}」正在后台用 {2} 解析（{1} 页），进度在资料页', [conversions[0].name, conversions[0].pages, provider]));
  else if (conversions.length > 1) parts.push(provider
    ? uiFormat('{0} 份 PDF 正在后台用 {1} 解析，进度在资料页', [conversions.length, provider])
    : uiFormat('{0} 份 PDF 正在后台解析，进度在资料页', [conversions.length]));
  return parts.join(ui('；'));
}

/**
 * What the App does once an import is complete. From 创建题组 the new material
 * is ticked where the learner is; otherwise 资料 opens with it highlighted.
 * A single JSON deck opens its draft. Returns { page?, highlight?, select?,
 * openDraft?, notice: { text, tone, action?: 'generate' } } or null.
 */
export function importOutcome(summary, { page } = {}) {
  if (!summary?.done) return null;
  const ids = summary.sourceIds || [], decks = summary.decks || [];
  const text = importDoneMessage(summary);
  if (ids.length && page === 'generate')
    return { select: ids, notice: { text: uiFormat('{0}。已勾选，可以直接生成题组。', [text]), tone: 'success' } };
  if (ids.length) return { page: 'sources', highlight: ids, select: ids, notice: { text, tone: 'success', action: 'generate' } };
  if (decks.length === 1)
    return { openDraft: decks[0], notice: { text: uiFormat('已导入「{0}」共 {1} 题。可检查后直接发布。', [decks[0].title, decks[0].cards?.length || 0]), tone: 'success' } };
  if (decks.length) return { page: 'library', notice: { text, tone: 'success' } };
  return { page: 'sources', notice: { text, tone: 'success' } };
}

const isFileDrag = event => Array.from(event?.dataTransfer?.types || []).includes('Files');
const swallow = event => {
  event.preventDefault();
  event.stopPropagation();
  if (event.type !== 'drop' && event.dataTransfer) event.dataTransfer.dropEffect = 'none';
};

/**
 * Listener for the hub's own area, attached natively so it runs before the
 * dialog's drop guard (Dialog guardDrops refuses what lands on the header and
 * margins). Inner drop zones that took the file (they call preventDefault) keep
 * it; anything else is refused with a hint. Either way propagation stops here,
 * before the host sees it.
 */
export function hubDropHandler(onStray) {
  return event => {
    if (!isFileDrag(event)) return;
    event.stopPropagation();
    if (event.type !== 'dragover' && event.type !== 'drop') return;
    const handled = typeof event.isDefaultPrevented === 'function' ? event.isDefaultPrevented() : event.defaultPrevented;
    if (handled) return;
    swallow(event);
    onStray?.(event.type);
  };
}

const WORKING = { document: '正在保存并提取文字…', deck: '正在检查题目…' };
const PENDING = { document: '讲义 / 笔记 → 资料', deck: '题组 JSON → 草稿', audio: '音频' };

/** The line under a file in the hub: what it is, or what happened to it. */
export function itemDetail(item) {
  if (item.status === 'error') return item.error;
  if (item.status === 'working') return ui(WORKING[item.kind] || '处理中');
  if (item.status !== 'done') return PENDING[item.kind] ? ui(PENDING[item.kind]) : '';
  const result = item.result;
  if (result.kind === 'deck') return uiFormat('已存为草稿「{0}」 · {1} 题', [result.title, result.count]);
  if (result.kind === 'conversion') {
    const tool = result.converter === 'marker' ? 'Marker' : 'MinerU';
    return result.queuedBehind > 0
      ? uiFormat('{0} · {1} 页 · 已加入解析队列（前序完成后自动开始）', [tool, result.pages || 0])
      : uiFormat('{0} · {1} 页 · 正在后台解析', [tool, result.pages || 0]);
  }
  const slide = isSlideFormat(result.format);
  const label = result.format === 'docx' ? ui('Word') : slide
    ? (result.sourceIds.length === 1 ? ui('PowerPoint · 1 页') : uiFormat('PowerPoint · {0} 页', [result.sourceIds.length]))
    : sourceFormatLabel({ format: result.format, sourceIds: result.sourceIds });
  const said = result.skippedPages?.length
    ? uiFormat('{0} · 第 {1} 页没有文字，已跳过', [label, pageListText(result.skippedPages)])
    : uiFormat('{0} · 已保存到资料', [label]);
  const unread = result.imagePages?.length
    ? (slide
      ? uiFormat('第 {0} 张含未识别图片、图表或嵌入对象', [pageListText(result.imagePages)])
      : uiFormat('第 {0} 页含未识别图片', [pageListText(result.imagePages)]))
    : '';
  // A converted book that left out lines repeated on most pages says so; its row offers 恢复 (ui/RepeatedNote.jsx).
  const removed = result.restored ? ui('已放回这些重复的行。') : repeatedText(result.repeated);
  return [said, unread, removed].filter(Boolean).join(' · ');
}

function PasteForm({ courses, disabled, draft, onDraft, onSaved }) {
  const { call } = useStudy();
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const errorId = useId();
  async function submit(event) {
    event.preventDefault();
    setSaving(true); setError('');
    try {
      const source = await call('source.add', { title: draft.title, text: draft.text, courses });
      onDraft({ title: '', text: '' });
      await onSaved({ done: 1, failed: 0, documents: [{ kind: 'document', title: source?.title || draft.title, format: 'text', pages: 1, sourceIds: [source?.id].filter(Boolean) }],
        decks: [], sourceIds: [source?.id].filter(Boolean) });
    } catch (failure) { setError(plainImportError(failure)); }
    finally { setSaving(false); }
  }
  return (
    <form className="import-hub__paste" onSubmit={submit}>
      <Field label={ui('资料名称')} width="full" required>
        <TextInput value={draft.title} disabled={disabled || saving} placeholder={ui('例如：设计模式 · 第 4 章')}
          onChange={event => onDraft({ ...draft, title: event.target.value })} />
      </Field>
      <Field label={ui('原文')} width="full" required>
        <TextArea className="import-hub__paste-input" rows={10} maxLength={SELECTION_CHARS} value={draft.text} disabled={disabled || saving}
          aria-describedby={error ? errorId : undefined} placeholder={ui('粘贴讲义、笔记或材料。生成内容将引用这里的原文。')}
          onChange={event => onDraft({ ...draft, text: event.target.value })} />
      </Field>
      {error && <InlineMessage id={errorId} className="import-hub__paste-error">{error}</InlineMessage>}
      <div className="import-hub__paste-footer">
        <small>{uiFormat('{0} / {1} 字符', [formatNumber(draft.text.length), formatNumber(SELECTION_CHARS)])}</small>
        <Button type="submit" variant="primary" busy={saving} disabled={disabled}>{ui('保存资料')}</Button>
      </div>
    </form>
  );
}

/** Where the new materials are filed, in one line: the course and the reason, with 更改 to pick another. The field itself is behind 更改. */
function CourseChoice({ value, focus, from, courses, onChange, disabled }) {
  const [editing, setEditing] = useState(false);
  const openedWith = useRef(value), fieldId = useId();
  const chosen = parseCourses(value);
  // No course yet and none to be named: nothing to explain (a first-time learner has no courses).
  const reason = !chosen.length ? (courses.length ? ui('文件名里有课程名时，会按它归入') : '')
    : chosen.length === 1 && chosen[0] === focus ? ui('当前课程')
      : from === 'page' && value === openedWith.current ? ui('沿用当前页面的课程') : ui('你选的课程');
  return (
    <div className="import-hub__course">
      <p className="import-hub__chip">
        <strong>{chosen.length ? uiFormat('归入「{0}」', [chosen.join(ui('、'))]) : ui('归入：未分类')}</strong>
        {reason && <small>{reason}</small>}
        <Button variant="link" size="sm" aria-expanded={editing} aria-controls={fieldId} disabled={disabled} onClick={() => setEditing(open => !open)}>
          {editing ? ui('收起') : ui('更改')}
        </Button>
      </p>
      {editing && <div id={fieldId}><CourseField label={ui('这些资料属于哪门课？')} value={value} onChange={onChange} courses={courses} multiple disabled={disabled} /></div>}
    </div>
  );
}

/**
 * Props: data (for the course list), call(action, args), busy, course +
 * onCourseChange (course text, chosen first), audio (node for the audio tab;
 * omit when the audio component is off), initialTab 'files'|'paste'|'audio',
 * pasteDraft + onPasteDraftChange ({ title, text }, optional), onImported(summary)
 * after anything was saved (refresh data), onComplete(summary) when the batch
 * is finished without failures or the learner confirms a partial one,
 * onOpenSources(sourceIds) to jump to a material the 解析历史 lists, onOpenSettings(section, { file?, courses? })
 * (the file is the PDF being prepared, so the caller can bring the learner back to it), resumeFile (a PDF to prepare at once, after Settings),
 * and courseFrom ('page': the course came from the page that opened the dialog).
 */
/** A file with no readable text (all pictures): StudyHub does not read pictures itself, so it says who can, with the way to hand the file over. */
export function AllImagesNotice({ item, courses }) {
  const { canChat } = useHandOff();
  return (
    <InlineMessage tone="info" boxed title={ui('图片内容不会自动识别')}>
      <p>{ui(canChat ? '这份文件里没有可读文字，StudyHub 不会自动识别图片。可以把文件交给主会话或 agy CLI 来读图并整理导入。'
        : '这份文件里没有可读文字，StudyHub 不会自动识别图片。可以把文件交给 agy CLI 来读图并整理导入。')}</p>
      <HandOff
        id="import.file"
        shape="secondary"
        copyLabel="复制给 agy CLI"
        what="让主会话按这份文件的原因读取图片内容并整理导入；文件在输入框里用 @ 选"
        copyWhat="复制导入提示词到剪贴板，粘贴进 agy CLI 来读取这份图片文件并导入"
        input={() => failedImportInput([item], { courses })}
      />
    </InlineMessage>
  );
}

export default function ImportHub({
  data,
  course,
  onCourseChange,
  courseFrom,
  audio,
  initialTab = 'files',
  pasteDraft,
  onPasteDraftChange,
  onImported,
  onComplete,
  onOpenSettings,
  onOpenSources,
  resumeFile = null,
  className,
  ...rest
}) {
  const { call, busy, host } = useStudy();
  const handOff = useHandOff();
  useInjectCss(css, 'study-import-hub');
  const audioOn = audio !== undefined && audio !== null && audio !== false;
  const convertible = hasContext(data, 'audio');
  const deckImportOn = pageAvailable(data, 'draft');
  const [tab, setTab] = useState(initialTab === 'audio' && !audioOn ? 'files' : initialTab);
  const [ownCourse, setOwnCourse] = useState(() => data?.focus?.course || '');
  const courseText = course ?? ownCourse, setCourseText = onCourseChange || setOwnCourse;
  const [ownDraft, setOwnDraft] = useState({ title: '', text: '' });
  const draft = pasteDraft ?? ownDraft, setDraft = onPasteDraftChange || setOwnDraft;
  const [items, setItemsState] = useState([]), itemsRef = useRef([]);
  const [running, setRunning] = useState(false), [stray, setStray] = useState(false);
  // Audio and subtitle files dropped on the Files tab go to the audio form (which asks for confirmation and shows the estimate).
  const [carried, setCarried] = useState(null);
  const converterBox = useRef(null);
  const root = useRef(null), alive = useRef(true), nextId = useRef(0), strayTimer = useRef(0), strayRef = useRef(null), pdfPicker = useRef(null);
  const setItems = update => { itemsRef.current = typeof update === 'function' ? update(itemsRef.current) : update; setItemsState(itemsRef.current); };
  strayRef.current = type => {
    if (!alive.current) return;
    setStray(true);
    if (tab === 'paste' && !running) setTab('files');
    clearTimeout(strayTimer.current);
    strayTimer.current = setTimeout(() => { if (alive.current) setStray(false); }, type === 'drop' ? 4000 : 900);
  };
  const handleDrag = useMemo(() => hubDropHandler(type => strayRef.current?.(type)), []);
  // A PDF that is too large gets the 大教材建议 card; what DSH can search with is read once, then. A PDF with no text goes straight to the converter, staged.
  const largeItem = items.find(item => item.status === 'error' && item.large);
  const scannedItem = items.find(item => item.status === 'error' && item.scanned);
  const allImagesItem = items.find(item => item.status === 'error' && item.allImages && !item.scanned);
  // The PDF conversion panel also handles files refused by the ordinary import size limit.
  const [conversionOpen, setConversionOpen] = useState(!!resumeFile), [conversionFile, setConversionFile] = useState(resumeFile), [conversionHistory, setConversionHistory] = useState(false);
  const { data: retrieval } = useRetrievalStatus({ enabled: !!largeItem });
  // A PDF with no text puts its converter under the row: bring it into view, the learner's next press is there.
  useEffect(() => { if (scannedItem) converterBox.current?.scrollIntoView?.({ block: 'nearest' }); }, [scannedItem?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    alive.current = true;
    const element = root.current, types = ['dragenter', 'dragover', 'dragleave', 'drop'];
    types.forEach(type => element?.addEventListener(type, handleDrag));
    return () => { alive.current = false; clearTimeout(strayTimer.current); types.forEach(type => element?.removeEventListener(type, handleDrag)); };
  }, [handleDrag]);

  // The course records carry the aliases a file name may use (data.courses); the picker lists the courses with their counts (data.focus.courses).
  const courses = parseCourses(courseText), choices = data?.focus?.courses || [], known = data?.courses?.length ? data.courses : choices;
  // 选择 PDF 解析…: the host's native dialog when it has one (the PDF is chosen by path: nothing is copied through the browser, and the book is linked to that file), else the browser's picker.
  const choosePdfToConvert = async () => {
    if (!canPickNative(host)) { pdfPicker.current?.click(); return; }
    try { const source = await pickNativePdf(host); if (source) { setConversionFile(source); setConversionOpen(true); } } catch { pdfPicker.current?.click(); }
  };
  // The courses a PDF headed for the converter is filed under: the field, else the one course its name names.
  const coursesOf = file => (file ? coursesForFile(file, { chosen: courses, known }).courses : courses);
  // Leaving for Settings with a PDF in hand: the caller keeps it so the learner can come back to it.
  const settingsFor = (section, extra) => onOpenSettings?.(section, { ...extra, courses: courseText });
  // The conversion runs in the background as a job (progress is on the Sources page); in a multi-file drop each PDF queues in turn and the hub closes once all items are handled.
  async function conversionStarted(job, sourceItem = null) {
    const entry = { kind: 'conversion', name: job.filename, pages: job.pages, route: job.route, converter: job.converter, jobId: job.jobId, queuedBehind: job.queuedBehind || 0 };
    if (sourceItem) {
      setItems(current => current.map(item => item.id === sourceItem.id
        ? { ...item, status: 'done', error: undefined, large: undefined, scanned: undefined, result: entry }
        : item));
      const summary = importSummary(itemsRef.current, handOff);
      await onImported?.(summary);
      if (!alive.current) return;
      const open = itemsRef.current.some(item => item.status !== 'done');
      if (!open) onComplete?.(summary);
      return;
    }
    const summary = { done: 1, failed: 0, documents: [], decks: [], sourceIds: [], conversions: [entry] };
    await onImported?.(summary);
    if (alive.current) onComplete?.(summary);
  }
  async function finish(summary, batchHasWork) {
    if (batchHasWork) await onImported?.(summary);
    if (!alive.current) return;
    const open = itemsRef.current.some(item => item.status !== 'done');
    if (!open) onComplete?.(importSummary(itemsRef.current, handOff));
  }
  async function run(batch) {
    setRunning(true);
    const results = await runImport(batch.map(item => item.file), { call, courses, known, audio: audioOn, convertible, deckImport: deckImportOn, canChat: handOff.canChat,
      onUpdate: (index, patch) => { if (alive.current) setItems(current => current.map(item => item.id === batch[index].id ? { ...item, ...patch } : item)); } });
    if (!alive.current) return;
    setRunning(false);
    const summary = importSummary(results, handOff);
    await finish(summary, summary.done > 0);
  }
  function carryToAudio(files) {
    setCarried(current => ({ files, nonce: (current?.nonce ?? 0) + 1 }));
    setTab('audio');
  }
  function add(files) {
    if (!files.length || busy || running) return;
    // Only recordings and subtitles: they belong in the audio form, not in a list of failures.
    if (audioOn && files.every(file => ['audio', 'subtitle'].includes(routeImportFile(file, { audio: true })))) return void carryToAudio(files);
    const names = new Set(files.map(file => file.name));
    const batch = files.map(file => ({ id: `file-${++nextId.current}`, file, name: file.name, kind: routeImportFile(file, { audio: audioOn }), status: 'pending' }));
    // A file dropped again replaces its failed attempt.
    setItems(current => [...current.filter(item => !(item.status === 'error' && names.has(item.name))), ...batch]);
    void run(batch);
  }
  function retry(id) {
    const item = itemsRef.current.find(entry => entry.id === id);
    if (!item || running) return;
    setItems(current => current.map(entry => entry.id === id ? { ...entry, status: 'pending', error: undefined } : entry));
    void run([item]);
  }
  const drop = id => setItems(current => current.filter(entry => entry.id !== id));
  const [restoring, setRestoring] = useState('');
  const [restoreError, setRestoreError] = useState('');
  // 恢复 the lines a converted book left out as repeated (the same op as the conversion's note): the row then says they are back.
  const putBack = async item => {
    if (restoring) return;
    setRestoring(item.id);
    setRestoreError('');
    try {
      await restoreRepeated(call, item.result.documentId);
      setItems(current => current.map(entry => entry.id === item.id ? { ...entry, result: { ...entry.result, repeated: undefined, restored: true } } : entry));
    } catch (error) {
      setRestoreError(errorMessage(error));
    } finally { setRestoring(''); }
  };
  // 深度定制这本书 (skills/study-custom) on the row of a finished book of CUSTOM_BOOK_PAGES pages or more, once (ui/custom-entry.js)
  const customAction = item => {
    const offer = item.status === 'done' && !item.customSent ? customOfferOf(item.result) : null;
    if (!offer || customOffered(offer.document)) return undefined;
    return { label: ui(CUSTOM_BOOK_LABEL), icon: 'external', disabled: running, onClick: async () => {
      if (await handOff.send('custom.start', offer) === 'failed') return;
      markCustomOffered(offer.document);
      setItems(current => current.map(entry => entry.id === item.id ? { ...entry, customSent: true } : entry));
    } };
  };
  const shown = items.map(item => ({ id: item.id, name: item.name, status: item.status, detail: itemDetail(item),
    action: item.status === 'done' && item.result?.repeated?.count > 0 && item.result.documentId
      ? { label: ui('恢复'), onClick: () => putBack(item), disabled: !!restoring || running }
      : item.status !== 'error' ? customAction(item) : item.carry && audioOn ? { label: ui('去音频页'), iconEnd: 'arrow-right', onClick: () => { carryToAudio([item.file]); drop(item.id); } }
      : item.permanent || !item.kind ? { label: ui('移除'), onClick: () => drop(item.id), disabled: running }
        : { label: ui('重试'), onClick: () => retry(item.id), disabled: running } }));
  const finished = items.filter(item => item.status === 'done').length, failed = items.filter(item => item.status === 'error').length;
  // 「发给主会话」 for the batch (the hand-off plan N3): one for every file that will fail again; an upload that broke off is retried on its row instead.
  const lasting = lastingFailures(items).length > 0;
  const tabs = [{ value: 'files', label: ui('文件'), icon: 'upload' }, { value: 'paste', label: ui('粘贴文本'), icon: 'file' },
    ...(audioOn ? [{ value: 'audio', label: ui('音频 / 录音'), icon: 'audio' }] : [])];
  const strayText = tab === 'audio' ? ui('把音频放进虚线框里才会导入。') : ui('把文件放进虚线框里才会导入。');
  const staged = !largeItem && !scannedItem && conversionOpen;
  return (
    <div ref={root} className={`import-hub${className ? ` ${className}` : ''}`} data-tab={tab} {...rest}>
      <CourseChoice value={courseText} focus={data?.focus?.course || ''} from={courseFrom} courses={choices} onChange={setCourseText} disabled={busy || running} />
      <SegmentedControl className="import-hub__tabs" iconClassName="import-hub__tab-icon" label={ui('添加方式')} value={tab} options={tabs} disabled={running} onChange={setTab} />
      {stray && <p className="import-hub__stray" role="status"><Icon name="info" className="import-hub__stray-icon sh-icon--inline" />{strayText}</p>}
      {tab === 'files' && <div className="import-hub__files">
        {restoreError && <InlineMessage tone="error">{restoreError}</InlineMessage>}
        {!running && (failed > 0 || finished > 0) && <InlineMessage tone={failed > 0 ? 'warning' : 'success'} boxed className="import-hub__summary" actionsBelow
          title={failed > 0
            ? (finished ? uiFormat('{0} 个文件已导入，{1} 个没有导入', [finished, failed]) : uiFormat('{0} 个文件没有导入', [failed]))
            : uiFormat('{0} 个文件已导入', [finished])}
          action={finished ? { label: ui('查看已导入的内容'), onClick: () => onComplete?.(importSummary(itemsRef.current, handOff)) } : undefined}
          secondary={failed > 0 && lasting ? handOff.action('import.file', () => failedImportInput(itemsRef.current, { courses }), { what: '让主会话按每个文件的原因换个办法导入；文件在输入框里用 @ 选' }) : undefined}>
          {failed > 0 ? ui('原因写在每个文件旁边。修正后可以重新拖进来。') : ui('已保存到资料，可以继续拖入更多文件，或查看已导入的内容。')}
        </InlineMessage>}
        {(!conversionOpen || items.length > 0 || largeItem) && <FileDrop className={stray ? 'is-attention' : undefined} dropClassName="import-hub__drop" accept={importAccept({ audio: audioOn })} multiple compact
          label={ui('把讲义、笔记或题组文件拖到这里，可以一次放多个')}
          hint={[audioOn ? ui('PDF · Word · PowerPoint · Markdown · LaTeX · HTML · TXT · 转换结果 JSON（PaddleOCR / MinerU / Docling）· JSON 题组 · SRT / VTT 字幕') : ui('PDF · Word · PowerPoint · Markdown · LaTeX · HTML · TXT · 转换结果 JSON（PaddleOCR / MinerU / Docling）· JSON 题组'),
            uiFormat('PDF 与文本最大 {0} MB，Word / PPT / 转换 JSON 最大 {1} MB', [megabytes(MAX_DOCUMENT_BYTES), megabytes(MAX_OFFICE_BYTES)])].join(' · ')}
          buttonLabel={ui('选择文件')} busy={running} disabled={busy && !running} items={shown}
          rejectAction={rejections => handOff.action('import.file', rejectedFilesInput(rejections, { area: '添加资料' }), { what: '让主会话转换这些文件再导入；文件在输入框里用 @ 选' })}
          onFiles={accepted => add(accepted)} data-tour="import-drop" />}
        {/* A finished book long enough for 深度定制 and not indexed yet: one quiet line with the way to build the index (ui/IndexHint.jsx), once per book. */}
        {!running && <IndexHint docs={items.filter(item => item.status === 'done' && customOfferOf(item.result)).map(item => hintDocOf(item.result))} onOpenSettings={settingsFor} />}
        {largeItem && <LargeDocumentCard key={largeItem.id} reason={largeItem.large} detail={{ name: largeItem.name, file: largeItem.file }} retrieval={retrieval} onOpenSettings={settingsFor}
          runnable courses={data?.focus?.courses} defaultCourse={parseCourses(courseText)[0] || data?.focus?.course}
          conversionAvailable={convertible} courseNames={coursesOf(largeItem.file)} jobs={data?.jobs} onConversionStarted={job => conversionStarted(job, largeItem)} />}
        {/* A PDF with no text: the same staged converter, one press from started. Nothing runs before that press. */}
        {!largeItem && scannedItem && <div ref={converterBox}><ConverterMain key={scannedItem.id} available={convertible} runnable file={scannedItem.file} courses={coursesOf(scannedItem.file)}
          jobs={data?.jobs} onOpenSettings={settingsFor} onStarted={job => conversionStarted(job, scannedItem)} showOnline why={scannedItem.error} scanned /></div>}
        {/* An all-image PPTX (or PDF when local conversion is off): explain clearly that pictures are not read automatically and offer direct handoff to 主会话 / agy CLI. */}
        {!largeItem && !scannedItem && allImagesItem && (
          <AllImagesNotice item={allImagesItem} courses={courses} />
        )}
        {staged && <>
          <Button variant="link" size="sm" icon="arrow-left" onClick={() => { setConversionOpen(false); setConversionHistory(false); setConversionFile(null); }}>{ui('返回文件导入')}</Button>
          <PdfConversion available={convertible} file={conversionFile} onFile={setConversionFile} courses={coursesOf(conversionFile)} onStarted={conversionStarted} onOpenSettings={settingsFor}
          jobs={data?.jobs} historyOpen={conversionHistory} onOpenSources={onOpenSources} onOpenJob={job => void conversionStarted({ jobId: job.id, filename: job.filename, pages: job.pages, route: job.route, converter: job.converter })}
          onChanged={() => onImported?.()} />
        </>}
        {/* Rarely needed, so folded: the converters are suggested above for a PDF that fails, and here for one the learner already knows is hard. */}
        {!conversionOpen && <Disclosure className="import-hub__conversion" summary={ui('PDF 解析')} meta={ui('扫描件、公式多或大文件')}>
          <p className="import-hub__routes">{ui('文字读不出来、公式多，或超过 8 MB 的 PDF，可先在本机解析成带页码的文字（不上传）；不想装本机工具，也可在 paddleocr.ai 在线解析后下载 JSON 直接拖进上面的导入框。')}</p>
          {!convertible && <InlineMessage tone="info">{ui('PDF 解析是音频组件的一部分，而音频组件没有启用。在 DSH 插件管理器里启用它，这里就能用。')}</InlineMessage>}
          <input ref={pdfPicker} type="file" accept=".pdf,application/pdf" className="sh-visually-hidden" tabIndex={-1} aria-hidden="true"
            onChange={event => { const chosen = event.target.files?.[0]; event.target.value = ''; if (chosen) { setConversionFile(chosen); setConversionOpen(true); } }} />
          <div className="import-hub__converter-actions">
            <Button size="sm" icon="upload" disabled={!convertible} lock={busy || running} data-tour="import-mineru" onClick={choosePdfToConvert}>{ui('选择 PDF 解析…')}</Button>
            <Button variant="link" size="sm" disabled={!convertible} lock={busy || running} onClick={() => { setConversionHistory(true); setConversionOpen(true); }}>{ui('解析历史')}</Button>
            {onOpenSettings && convertible && <Button iconEnd="arrow-right" variant="link" size="sm" lock={busy || running} onClick={() => settingsFor('settings-mineru')}>{ui('前往设置')}</Button>}
          </div>
        </Disclosure>}
        {!items.length && !conversionOpen && <p className="import-hub__routes">{audioOn
          ? ui('讲义和笔记保存为资料，原文件一并保留；JSON 题组存为草稿；字幕和录音在「音频 / 录音」里确认用量后导入。')
          : ui('讲义和笔记保存为资料，原文件一并保留；JSON 题组存为草稿。')}</p>}
      </div>}
      {tab === 'paste' && <PasteForm courses={courses} disabled={busy} draft={draft} onDraft={setDraft}
        onSaved={async summary => { await onImported?.(summary); if (alive.current) onComplete?.(summary); }} />}
      {tab === 'audio' && audioOn && <div className="import-hub__audio">{isValidElement(audio) && typeof audio.type !== 'string' && carried ? cloneElement(audio, { incoming: carried, onIncomingTaken: () => setCarried(null) }) : audio}</div>}
    </div>
  );
}
