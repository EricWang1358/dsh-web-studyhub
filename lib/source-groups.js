/* Materials as people think of them (plan §4 C5, P18): one item per document.
   A PDF is stored as one source per page so citations can point at a page;
   pages imported through materials.document.import (document.materialId) and
   through the older source.import path (document.id only) share the PDF's
   content hash and group into one item. A transcript split into volumes is one
   recording. Everything else is a single item. Pure, no I/O: the Sources page,
   the generation picker and the tour share it. */
import { AI_DRAFTED_SOURCE, INDEPENDENT_SOURCE, isAiDraftedSource, isJsonCardSource } from './source-provenance.js';
import { stampSourceVersions } from './material-source-versions.js';
import { fileNameOf } from './document-title.js';
import { inputFingerprint, isLibraryListSource } from './exam-point-list.js';
import { isPagedFormat, isSlideFormat } from './office/limits.js';
import { restampConvertedChapters } from './converted-chapter-stamps.js';
import { activeVersion, normalizePages, normalizeVisuals } from './contexts/materials/unread-visuals.js';

const PDF_MATERIAL = /^document-([a-f0-9]{64})-pdf$/;
const LEGACY_MATERIAL = /^legacy-([a-f0-9]{64})$/;
const CONVERTED_MATERIAL = /^document-([a-f0-9]{64})-(?:json|md|txt)$/;
const DAMAGED_PDF_KEY = /^pdf:document-([a-f0-9]{64})-pdf(?::[^#@~:]+)?((?:[#@~].*)?)$/;
const DAMAGED_LEGACY_KEY = /^pdf:legacy-([a-f0-9]{64})(?::[^#@~:]+)?((?:[#@~].*)?)$/;
const DAMAGED_CONVERTED_KEY = /^pdf:(document-([a-f0-9]{64})-(?:json|md|txt)):[^#@~:]+((?:[#@~].*)?)$/;
const PAGE_SUFFIX = /\s·\s(?:p\.\s?\d+|第\s?\d+\s?页)$/;
const PART_SUFFIX = /\s\(\d+\/\d+\)$/;
const FORMATS = { pdf: 'pdf', docx: 'docx', pptx: 'pptx', ppt: 'ppt', md: 'md', markdown: 'md', tex: 'tex', latex: 'tex', ltx: 'tex', html: 'html', htm: 'html', txt: 'txt' };
// Word and PowerPoint declare their format; a PowerPoint slide carries a page number like a PDF page but is not a PDF.
const OFFICE = new Set(['docx', 'pptx', 'ppt']);

const isPdf = source => {
  const document = source?.document;
  return !!document && !OFFICE.has(document.format) && (Number.isInteger(document.page) || document.format === 'pdf' || PDF_MATERIAL.test(document.materialId || ''));
};

/** pdf | docx | pptx | ppt | md | tex | html | txt | audio | json | text — what kind of material a source came from. */
export function sourceFormat(source) {
  if (isPdf(source)) return 'pdf';
  const declared = FORMATS[String(source?.document?.format || '').toLowerCase()];
  if (declared) return declared;
  if (source?.audio) return 'audio';
  if (isJsonCardSource(source)) return 'json';
  const legacy = FORMATS[String(source?.format || '').toLowerCase()];
  return legacy === 'md' || legacy === 'tex' ? legacy : 'text';
}

/** Only PDF pages from the first text parser need a fresh import; text documents never do. */
export const isLegacyExtraction = source => isPdf(source) && !(Number(source.document.extractionVersion) >= 2);

/* The fingerprints of a document and of its chapters, kept with the record of its first page (and gone with it). The page data groups the library
   several times per build and again after every write; one is reused only while every text it was made from is the same. */
const keptPrints = new WeakMap();
const SINGLE_TEXT_PRINT_LIMIT = 4096;
const SINGLE_TEXT_PRINT_MAX_CHARS = 8_000_000;
const singleTextPrints = new Map();
let singleTextPrintChars = 0;

function singleTextPrintOf(text) {
  const cached = singleTextPrints.get(text);
  if (cached !== undefined) {
    singleTextPrints.delete(text);
    singleTextPrints.set(text, cached);
    return cached;
  }
  const print = inputFingerprint([text]);
  const textLen = text.length;
  if (textLen > SINGLE_TEXT_PRINT_MAX_CHARS) return print;
  while (
    singleTextPrints.size >= SINGLE_TEXT_PRINT_LIMIT
    || (singleTextPrints.size > 0 && singleTextPrintChars + textLen > SINGLE_TEXT_PRINT_MAX_CHARS)
  ) {
    const oldest = singleTextPrints.keys().next().value;
    singleTextPrints.delete(oldest);
    singleTextPrintChars -= oldest.length;
  }
  singleTextPrints.set(text, print);
  singleTextPrintChars += textLen;
  return print;
}

function textPrintOf(holder, slot, texts) {
  if (Array.isArray(texts) && texts.length === 1 && typeof texts[0] === 'string') {
    return singleTextPrintOf(texts[0]);
  }
  if (!holder || typeof holder !== 'object') return inputFingerprint(texts);
  let slots = keptPrints.get(holder);
  if (!slots) keptPrints.set(holder, slots = new Map());
  const kept = slots.get(slot);
  if (kept && kept.texts.length === texts.length && kept.texts.every((text, index) => text === texts[index])) return kept.print;
  const print = inputFingerprint(texts);
  slots.set(slot, { texts: texts.slice(), print });
  return print;
}

const charsOf = source => typeof source?.text === 'string' ? source.text.length : Number(source?.chars) || 0;
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const hasTexts = ordered => ordered.length > 0 && ordered.every(({ source }) => typeof source?.text === 'string');

function sliceBetween(ordered, fromAt, fromOffset, toAt, toOffset) {
  if (fromAt === toAt) return [ordered[fromAt].source.text.slice(fromOffset, toOffset)];
  return [
    ordered[fromAt].source.text.slice(fromOffset),
    ...ordered.slice(fromAt + 1, toAt).map(entry => entry.source.text),
    ordered[toAt].source.text.slice(0, toOffset),
  ];
}

/** Normalize legacy damaged synced PDF/legacy/converted keys back to their canonical form while preserving #/@/~ suffixes. */
export function canonicalSourceItemKey(key) {
  if (typeof key !== 'string') return key;
  const pdfMatch = DAMAGED_PDF_KEY.exec(key);
  if (pdfMatch) return `pdf:${pdfMatch[1]}${pdfMatch[2] || ''}`;
  const legacyMatch = DAMAGED_LEGACY_KEY.exec(key);
  if (legacyMatch) return `pdf:${legacyMatch[1]}${legacyMatch[2] || ''}`;
  const convMatch = DAMAGED_CONVERTED_KEY.exec(key);
  if (convMatch) return `pdf:${convMatch[1]}:${convMatch[2]}${convMatch[3] || ''}`;
  return key;
}

/** The key of the item (document) a source belongs to: a PDF's pages share one, a recording's volumes share one, everything else is itself. */
export function sourceItemKey(source) { return keyOf(source); }

function keyOf(source) {
  const document = source.document;
  if (isPdf(source)) {
    const materialId = document?.materialId || '';
    const pdfMatch = PDF_MATERIAL.exec(materialId);
    if (pdfMatch) return `pdf:${pdfMatch[1]}`;
    const legacyMatch = LEGACY_MATERIAL.exec(materialId);
    if (legacyMatch) return `pdf:${legacyMatch[1]}`;
    const convMatch = CONVERTED_MATERIAL.exec(materialId);
    if (convMatch) return `pdf:${materialId}:${convMatch[1]}`;
    if (materialId) return `pdf:${materialId}`;
    return `pdf:${document?.id || source.id}`;
  }
  if (document?.materialId) return `doc:${document.materialId}`;
  const audio = source.audio;
  if (audio?.batch?.id) return `audio:${audio.batch.id}`;
  if (Array.isArray(audio?.sourceIds) && audio.sourceIds.length > 1) return `audio:${audio.sourceIds[0]}`;
  return `source:${source.id}`;
}

// Never the host's attachment storage path (#207): a stored title that is one is listed by its file name. The name SHOWN is ui displayTitle of this (#229).
function titleOf(first, format) {
  const title = String(first.title ?? '');
  if (format === 'pdf') return fileNameOf(first.document.bookTitle || first.document.filename || title.replace(PAGE_SUFFIX, ''));
  if (isSlideFormat(format)) return fileNameOf(title.replace(PAGE_SUFFIX, '') || first.document.filename || title);
  if (format === 'audio') return fileNameOf(first.audio?.batch?.title || title.replace(PART_SUFFIX, ''));
  return fileNameOf(title);
}

function pageOf(source, index, format) {
  if (isPagedFormat(format) && Number.isInteger(source.document.page)) return source.document.page;
  if (format === 'audio' && Number.isInteger(source.audio?.batch?.volume)) return source.audio.batch.volume;
  return index + 1;
}

const unique = (values, key = value => value) => [...new Map(values.map(value => [key(value), value])).values()];

const SKIP_PATH_DIRS = new Set([
  'root', 'var', 'tmp', 'temp', 'private', 'opt', 'etc', 'mnt', 'media', 'volumes',
  'desktop', 'documents', 'downloads', 'onedrive', 'icloud', 'library', 'appdata', 'local', 'roaming',
  'attachments', 'node_modules', 'dist', 'build', 'docs', 'doc',
]);

/** Extract at most 2 safe topic directory segments before a file name, stripping drive roots, OS user homes, and generic containers. */
export function sanitizePathHint(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return '';
  const cleaned = rawPath.replace(/[\u0000-\u001f]+/g, '').trim();
  const segments = cleaned.split(/[\\/]+/).map(part => part.trim()).filter(Boolean);
  if (segments.length < 2) return '';
  let dirs = segments.slice(0, -1);
  if (/^(?:\\\\|\/\/)/.test(cleaned)) dirs = dirs.slice(2);
  for (let i = 0; i < dirs.length; i++) {
    const lower = dirs[i].toLowerCase();
    if (lower === 'users' || lower === 'home' || lower === 'appdata') {
      dirs = dirs.slice(i + 2);
      i = -1;
    }
  }
  const meaningful = dirs.filter(seg => {
    if (!seg || seg.startsWith('.') || /^[a-zA-Z]:$/.test(seg) || /^[a-f0-9]{16,}$/i.test(seg)) return false;
    return !SKIP_PATH_DIRS.has(seg.toLowerCase());
  }).map(seg => seg.slice(0, 40));
  if (!meaningful.length) return '';
  return meaningful.slice(-2).join('/');
}

/* Chapters of a converted book (WP28): pages grouped by the chapter they were stored under, in page order (a book stored under an older chapter
   rule is stamped again first: lib/converted-chapter-stamps.js). Pages before the first chapter form a front-matter group (index -1). Empty when
   the book has no chapters. */
function chaptersOf(ordered) {
  const groups = new Map(), withText = hasTexts(ordered);
  for (const { source, page } of ordered) {
    const chapter = source.document?.chapter;
    const index = Number.isInteger(chapter?.index) ? chapter.index : -1;
    if (!groups.has(index)) groups.set(index, { index, title: index < 0 ? '' : String(chapter.title ?? ''), level: index < 0 ? 0 : Number(chapter.level) || 1,
      front: index < 0, startPage: page, endPage: page, sourceIds: [], chars: 0, texts: [], holder: source.document });
    const group = groups.get(index);
    group.startPage = Math.min(group.startPage, page); group.endPage = Math.max(group.endPage, page);
    group.sourceIds.push(source.id); group.chars += charsOf(source);
    if (withText) group.texts.push(source.text);
    if (source.document?.chapterMoved) group.reread = true;
  }
  if (!(groups.size > 1 || (groups.size === 1 && !groups.has(-1)))) return [];
  return [...groups.values()].sort((a, b) => a.startPage - b.startPage || a.index - b.index)
    .map(({ texts, holder, ...group }) => ({ ...group, ...(withText ? { textPrint: textPrintOf(holder, `chapter:${group.index}`, texts) } : {}) }));
}

/* Chapters the learner chose (a kept outline applied as the document's segmentation; lib/document-outline.js). The view is
   stamped on the document's first source and holds while its pages are exactly this document's pages. Pages follow the
   chapter that contains their START; a chapter that starts inside a page remembers where (startSourceId, startOffset) and
   holds no page of its own unless a later page starts inside it. Pages before the first chapter are front matter. */
function chaptersFromSegmentation(ordered, segmentation) {
  const position = new Map(ordered.map((entry, index) => [entry.source.id, index]));
  const starts = (segmentation.chapters || []).map(chapter => ({ chapter, at: position.get(chapter.sourceId), offset: Number(chapter.offset) || 0 }))
    .filter(start => start.at !== undefined).sort((a, b) => a.at - b.at || a.offset - b.offset);
  if (!starts.length) return [];
  const withText = hasTexts(ordered);
  const groups = starts.map(({ chapter, at, offset }) => ({ index: chapter.index, title: String(chapter.title ?? ''), level: Number(chapter.level) || 1, front: false,
    startPage: ordered[at].page, endPage: ordered[at].page, sourceIds: [], chars: 0, startSourceId: chapter.sourceId, startOffset: offset, partial: offset > 0 }));
  const stampTexts = () => {
    if (!withText) return;
    const endPos = { at: ordered.length - 1, offset: ordered.at(-1).source.text.length };
    groups.forEach((group, index) => {
      const next = index + 1 < starts.length ? starts[index + 1] : endPos;
      group.textPrint = textPrintOf(ordered[starts[index].at].source.document, `kept:${group.index}`, sliceBetween(ordered, starts[index].at, starts[index].offset, next.at, next.offset));
    });
  };
  const front = { index: -1, title: '', level: 0, front: true, startPage: 0, endPage: 0, sourceIds: [], chars: 0 };
  if (ordered.length === 1) {
    // One text (Markdown, Word, a transcript, a pasted note): the chapters are places inside it and hold no whole source, so
    // generation stays whole-document; their sizes come from where they start.
    const { source, page } = ordered[0], total = charsOf(source);
    groups.forEach((group, index) => { group.chars = Math.max(0, (index + 1 < starts.length ? starts[index + 1].offset : total) - starts[index].offset); });
    stampTexts();
    const head = starts[0].offset > 0
      ? [{ ...front, startPage: page, endPage: page, chars: starts[0].offset, ...(withText ? { textPrint: textPrintOf(source.document, 'front', [source.text.slice(0, starts[0].offset)]) } : {}) }]
      : [];
    return [...head, ...groups];
  }
  let owner = -1;
  ordered.forEach(({ source, page }, at) => {
    while (owner + 1 < starts.length && (starts[owner + 1].at < at || (starts[owner + 1].at === at && starts[owner + 1].offset === 0))) owner += 1;
    const group = owner < 0 ? front : groups[owner];
    if (owner < 0 && !group.sourceIds.length) group.startPage = page;
    group.sourceIds.push(source.id); group.chars += charsOf(source); group.endPage = Math.max(group.endPage, page);
  });
  stampTexts();
  if (withText && front.sourceIds.length) front.textPrint = textPrintOf(ordered[0].source.document, 'front', sliceBetween(ordered, 0, 0, starts[0].at, starts[0].offset));
  return front.sourceIds.length ? [front, ...groups] : groups;
}

/** The stamped segmentation of a document, when it still describes exactly these pages. */
function segmentationOf(members) {
  const stamped = members.find(source => source.segmentation && typeof source.segmentation === 'object')?.segmentation;
  if (!stamped || !Array.isArray(stamped.chapters) || !stamped.chapters.length || !Array.isArray(stamped.sourceIds)) return null;
  const ids = new Set(members.map(source => source.id));
  return stamped.sourceIds.length === ids.size && stamped.sourceIds.every(id => ids.has(id)) ? stamped : null;
}

function describe(key, members, docPaths, docVersions) {
  const format = sourceFormat(members[0]);
  // Pages in reading order; equal page numbers keep their input order.
  const ordered = members.map((source, index) => ({ source, index, page: pageOf(source, index, format) }))
    .sort((a, b) => (isPagedFormat(format) || format === 'audio' ? a.page - b.page : 0) || a.index - b.index);
  const sources = ordered.map(entry => entry.source), withText = hasTexts(ordered);
  const material = sources.find(source => source.document?.materialId)?.document.materialId;
  const version = material && docVersions?.get(material);
  const pdfHash = format === 'pdf' ? key.slice(4) : '';
  const dated = sources.filter(source => validDate(source.createdAt));
  const newest = dated.reduce((best, source) => !best || source.createdAt > best.createdAt ? source : best, null);
  const warnings = new Set();
  for (const source of sources) {
    if (source.document?.warnings?.length) warnings.add('layout');
    if (source.document?.sparseText) warnings.add('sparse');
    if (isLegacyExtraction(source)) warnings.add('legacy-extraction');
  }
  const totalPages = Math.max(0, ...sources.map(source => Number(source.document?.totalPages) || 0));
  const imagePages = normalizePages([
    ...ordered.filter(({ source }) => source.document?.hasImages === true).map(({ page }) => page),
    ...(Array.isArray(version?.imagePages) ? version.imagePages : []),
  ]);
  const skippedPages = normalizePages([
    ...(Array.isArray(version?.skippedPages) ? version.skippedPages : []),
    ...sources.flatMap(source => (Array.isArray(source.document?.skippedPages) ? source.document.skippedPages : [])),
  ]);
  const omittedVisuals = normalizeVisuals([
    ...ordered.flatMap(({ source }) => (Array.isArray(source.document?.omittedVisuals) ? source.document.omittedVisuals : [])),
    ...(Array.isArray(version?.omittedVisuals) ? version.omittedVisuals : []),
  ]);
  const hasImages = imagePages.length > 0 || sources.some(source => source.document?.hasImages === true);
  const converted = sources.find(source => source.document?.origin === 'converted')?.document.converter;
  // The learner's segmentation wins over the converter's own chapters; a document with neither has no chapters.
  const segmentation = segmentationOf(members);
  const chapters = segmentation ? chaptersFromSegmentation(ordered, segmentation) : converted ? chaptersOf(ordered) : [];
  const chapterUnit = isPagedFormat(format) ? 'page' : sources.length > 1 ? 'part' : 'text';
  const filename = sources.find(source => typeof source.document?.filename === 'string' && source.document.filename)?.document.filename;
  const renamedFrom = sources.find(source => typeof source.renamedFrom === 'string' && source.renamedFrom)?.renamedFrom;
  const rawPath = (material && docPaths?.get(material))
    || sources.find(source => typeof source.document?.externalPath === 'string' && source.document.externalPath)?.document.externalPath
    || '';
  const pathHint = rawPath ? sanitizePathHint(rawPath) : '';
  const item = {
    key,
    documentId: material || (format === 'pdf' && /^[a-f0-9]{64}$/.test(pdfHash) ? `legacy-${pdfHash}` : null),
    title: titleOf(sources[0], format),
    format,
    archived: sources.every(source => source.archived === true),
    sourceIds: sources.map(source => source.id),
    pages: ordered.map(({ source, page }) => ({ sourceId: source.id, page, chars: charsOf(source), title: source.title,
      ...(isLegacyExtraction(source) ? { legacy: true } : {}),
      ...(source.document?.hasImages === true ? { hasImages: true } : {}),
      ...(Array.isArray(source.document?.omittedVisuals) && source.document.omittedVisuals.length ? { omittedVisuals: [...source.document.omittedVisuals] } : {}) })),
    chars: sources.reduce((sum, source) => sum + charsOf(source), 0),
    ...(withText ? { textPrint: textPrintOf(sources[0].document || sources[0].audio || sources[0], 'document', sources.map(source => source.text)) } : {}),
    createdAt: newest?.createdAt,
    createdAtInferred: dated.length > 0 && dated.every(source => source.createdAtInferred),
    courses: unique(sources.flatMap(source => source.courses || [])),
    coursesInferred: sources.some(source => source.coursesInferred),
    usedBy: unique(sources.flatMap(source => source.usedBy || []), deck => `${deck.kind}:${deck.id}`),
    warnings: [...warnings],
    hasImages,
    imagePages,
    skippedPages,
    omittedVisuals,
    excerpt: String(sources[0].excerpt ?? sources[0].text ?? '').slice(0, 160),
    ...(totalPages ? { totalPages } : {}),
    ...(filename ? { filename } : {}),
    ...(renamedFrom ? { renamedFrom } : {}),
    ...(converted ? { converted } : {}),
    ...(chapters.length ? { chapters, chapterUnit } : {}),
    ...(segmentation && chapters.length ? { segmentation: { level: segmentation.level, revision: segmentation.revision, savedAt: segmentation.savedAt } } : {}),
    ...(sources.some(isAiDraftedSource) ? { provenance: AI_DRAFTED_SOURCE } : sources.some(source => source?.provenance === INDEPENDENT_SOURCE) ? { provenance: INDEPENDENT_SOURCE } : {}),
  };
  if (sources.some(source => source.sample === true || String(source.id).startsWith('sample-'))) item.sample = true;
  if (sources.some(source => source.live === true)) item.live = true;
  if (sources.some(source => Boolean(source.companionId || source.companion === true))) item.companion = true;
  if (pathHint) item.pathHint = pathHint;
  return item;
}

/** The item (document) of `items` an id names: its `documentId` (or key), its `key`, or any `sourceId` of its pages. The rule coverage.get and a build's `papers` share. */
export const findDocumentItem = (items, args) => {
  const docId = canonicalSourceItemKey(args.documentId);
  const key = canonicalSourceItemKey(args.key);
  return items.find(entry => (args.documentId && (entry.documentId === args.documentId || entry.key === args.documentId || canonicalSourceItemKey(entry.key) === docId))
    || (args.key && (entry.key === args.key || canonicalSourceItemKey(entry.key) === key))
    || (args.sourceId && entry.sourceIds.includes(args.sourceId)));
};

function externalPathsOf(documents) {
  if (!Array.isArray(documents) || !documents.length) return null;
  const map = new Map();
  for (const doc of documents) {
    if (!doc || typeof doc.id !== 'string') continue;
    const ext = typeof doc.externalPath === 'string' && doc.externalPath
      ? doc.externalPath
      : Array.isArray(doc.versions)
        ? [...doc.versions].reverse().find(v => typeof v?.external?.path === 'string' && v.external.path)?.external.path
        : '';
    if (ext) map.set(doc.id, ext);
  }
  return map.size ? map : null;
}

function activeVersionsOf(documents) {
  if (!Array.isArray(documents) || !documents.length) return null;
  const map = new Map();
  for (const doc of documents) {
    if (!doc || typeof doc.id !== 'string') continue;
    const active = activeVersion(doc);
    if (active) map.set(doc.id, active);
  }
  return map.size ? map : null;
}

/**
 * [{ key, documentId, title, format, sourceIds, pages:[{sourceId,page,chars,title,legacy?,hasImages?,omittedVisuals?}],
 *    chars, createdAt, createdAtInferred, courses, coursesInferred, usedBy, warnings, hasImages, imagePages, skippedPages, omittedVisuals, excerpt, totalPages?, sample?,
 *    filename? (the original file name), renamedFrom? (what the document was called before its first rename; 恢复原名 goes back to it),
 *    converted? (converter name), chapters? [{ index, title, level, front, startPage, endPage, sourceIds, chars, reread? }] (reread: a chapter of a book
 *    stored under an older chapter rule that holds a page whose chapter was another one: lib/converted-chapter-stamps.js chapterMoved),
 *    chapterUnit? ('page' | 'part' | 'text'), segmentation? { level, revision, savedAt } (the chapters are the learner's: a kept outline
 *    applied; each chapter then also has startSourceId, startOffset, partial) }]
 * Items keep the order in which their first source appears; pages are in page order.
 */
export function groupSourcesByDocument(sources, { documents } = {}) {
  const groups = new Map();
  const docPaths = externalPathsOf(documents);
  const docVersions = activeVersionsOf(documents);
  // Superseded revisions are marked first, so only current pages are read again.
  for (const source of restampConvertedChapters(stampSourceVersions(Array.isArray(sources) ? sources : [], documents), { documents })) {
    if (!source || typeof source !== 'object') continue;
    // A 考点清单 or a 课程总纲 is not a material (lib/exam-point-list.js): the lists of materials leave it out; it stays a readable source.
    if (source.historical || isLibraryListSource(source)) continue;
    const key = keyOf(source);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(source);
  }
  return [...groups].map(([key, members]) => describe(key, members, docPaths, docVersions));
}

/** How many materials a learner sees (the nav badge counts documents, not pages). */
export const countDocuments = sources => groupSourcesByDocument(sources).filter(item => !item.archived).length;

/** How many materials the given source ids belong to (#661): ids of one PDF's pages are one material. An id the library no longer holds is a material of its own. The one count behind 「查看 N 份资料」. */
export function countMaterials(sources, ids) {
  const byId = new Map((Array.isArray(sources) ? sources : []).filter(source => source && typeof source === 'object').map(source => [source.id, source]));
  return new Set((Array.isArray(ids) ? ids : []).map(id => (byId.has(id) ? keyOf(byId.get(id)) : `source:${id}`))).size;
}

/** Every source id of the document that contains `sourceId` (a page opens as its whole PDF). */
export function documentSourceIds(sources, sourceId) {
  const item = groupSourcesByDocument(sources).find(group => group.sourceIds.includes(sourceId));
  return item ? item.sourceIds : [sourceId];
}
