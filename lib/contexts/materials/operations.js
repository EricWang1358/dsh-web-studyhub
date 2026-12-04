import { bytesHash, documentBytes, filenameFor, formatFor, mimeFor, attachmentPath, presentationFormat, projectDocument, retainOriginal, textRevision } from './files.js';
import { isPagedFormat } from '../../office/limits.js';
import { ORIGINAL_MAX_BYTES, externalRecord, inspectFile, originalLocation, originalStatus, readOriginal } from './original-file.js';
import { DEFAULT_RANGE_CHUNK_BYTES, pageSource, rangeSource } from './original-pages.js';
import { ANNOTATION_LIMITS, passageKey, textHash } from '../../annotation.js';
import { MARK_LIMITS, markId } from './mark-model.js';
import { cardCurrentAnswers, cardStemText } from '../../cloze-text.js';

function cardAnswerOf(card, language) {
  const sep = /^en/i.test(String(language ?? '').trim()) ? '; ' : '；';
  const answers = cardCurrentAnswers(card, { includeAccepted: true, ignoreAliasCase: true });
  if (answers.length) return answers.join(sep);
  if (typeof card?.answer === 'string' && card.answer.trim()) return card.answer;
  if (typeof card?.explanation === 'string' && card.explanation.trim()) return card.explanation;
  return '';
}

/** What a page request may be refused for (lib/contexts/materials/original-pages.js): answered as `unavailable` with the reason, so the reader says it in words. */
const PAGE_REFUSALS = new Set(['encrypted', 'file-too-large', 'page-too-big']);
/** Runtime file-state refusals on a byte-range read: answered as `unavailable` rather than throwing. */
const RANGE_REFUSALS = new Set(['missing', 'unreadable', 'changed']);
import { createOriginalOperations } from './original-operations.js';
import { createRenameOperations } from './rename-operations.js';
import { fileNameOf, retitleSources } from '../../document-title.js';
import { reanchorPosition, resolvePosition } from './positions.js';
import { importCourses, sourcesWithCourses, knownCourseNames } from '../../source-courses.js';
import { courseScope } from '../../course-tree.js';
import { materialsSchemas } from './contracts.js';
import { currentFollowups } from '../../followup.js';
import { createOutlineHandlers, outlineDescriptor } from './outline-operations.js';
import { createTranslationHandlers } from './translation-operations.js';
import { createAnnotationHandlers } from './annotation-operations.js';
import { createMarkHandlers } from './mark-operations.js';
import { createReadingHandlers } from './reading-operations.js';
import { askSystemPrompt, askUserInput, normalizeIntent, normalizeTerm, normalizeThread, pageEvidence, rangeEvidence, SELECTION_CONTEXT_CHARS } from './ask-prompt.js';
import { pageRangeState } from './page-range.js';
import { isLibraryListSource, assertMaterials } from '../../exam-point-list.js';
import { linesIn, restoreRepeatedLines } from '../../repeated-lines.js';
import { withoutEmptied } from '../../converted-edit.js';
import { normalizePages, normalizeVisuals } from './unread-visuals.js';
import { CONVERTED_REVISION_TAG } from '../../converted-chapter-stamps.js';
import { AI_DRAFTED_SOURCE, INDEPENDENT_SOURCE, JSON_CARD_SOURCE, isAiDraftedSource, isJsonCardSource, normalizeSourceProvenance } from '../../source-provenance.js';

const versionProvenance = (sources, keepIndependent = false) => sources.some(isAiDraftedSource) ? AI_DRAFTED_SOURCE
  : sources.some(isJsonCardSource) ? JSON_CARD_SOURCE
    : keepIndependent && sources.some(source => source?.provenance === INDEPENDENT_SOURCE) ? INDEPENDENT_SOURCE : undefined;

const required = (value, label) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  return value;
};
const safeClone = value => structuredClone(value);
const empty = state => ({ sources: state.sources || [], documents: state.documents || [] });

/* O(1) indexes cached on the store's deep-frozen committed arrays so read-only material endpoints
   never scan the entire library per document or per card link. */
const sourceIndexes = new WeakMap();
function sourceIndex(sources) {
  const list = Array.isArray(sources) ? sources : [];
  if (Object.isFrozen(list) && sourceIndexes.has(list)) return sourceIndexes.get(list);
  const index = new Map();
  for (const source of list) if (source && !index.has(source.id)) index.set(source.id, source);
  if (Object.isFrozen(list)) sourceIndexes.set(list, index);
  return index;
}

const documentIndexes = new WeakMap();
function documentIndex(documents) {
  const list = Array.isArray(documents) ? documents : [];
  if (Object.isFrozen(list) && documentIndexes.has(list)) return documentIndexes.get(list);
  const byId = new Map(), bySourceId = new Map();
  for (const doc of list) {
    if (!doc) continue;
    if (!byId.has(doc.id)) byId.set(doc.id, doc);
    for (const version of doc.versions || []) {
      for (const sourceId of version.sourceIds || []) {
        if (!bySourceId.has(sourceId)) bySourceId.set(sourceId, doc);
      }
    }
  }
  const index = { byId, bySourceId };
  if (Object.isFrozen(list)) documentIndexes.set(list, index);
  return index;
}

function legacyDocument(sources, source) {
  const id = source.document?.materialId || (source.document?.id ? `legacy-${source.document.id}` : `source-${source.id}`);
  const members = source.document?.id ? sources.filter(item => item.document?.id === source.document.id) : [source];
  const format = source.document?.page ? 'pdf' : source.format === 'markdown' ? 'md' : source.format === 'latex' ? 'tex' : source.format || 'txt';
  const revision = members.length === 1 ? textRevision(source.text) : textRevision(JSON.stringify(members.map(item => [item.id, item.text])));
  return { id, title: source.title, archived: members.every(item => item.archived === true), filename: source.document?.filename || source.title, format, currentRevision: revision,
    ...(members.some(isAiDraftedSource) ? { provenance: AI_DRAFTED_SOURCE } : {}),
    legacy: true, versions: [{ revision, sourceIds: members.map(item => item.id), importedAt: source.importedAt || source.createdAt || null, attachment: null }] };
}

function findDocument(state, args, { clone = true } = {}) {
  const requested = args.documentId || args.id;
  const bySource = sourceIndex(state.sources), docs = documentIndex(state.documents);
  const source = bySource.get(args.sourceId || requested);
  const document = requested ? docs.byId.get(requested) : undefined;
  if (document) return clone ? safeClone(document) : document;
  if (!args.documentId && source) {
    const owner = docs.bySourceId.get(source.id);
    return owner ? (clone ? safeClone(owner) : owner) : legacyDocument(state.sources, source);
  }
  const member = requested && (
    (requested.startsWith('source-') ? bySource.get(requested.slice('source-'.length)) : undefined)
    || state.sources.find(item => item.document?.id === requested || `legacy-${item.document?.id}` === requested || `source-${item.id}` === requested)
  );
  if (member) return legacyDocument(state.sources, member);
  throw new Error('Material document or source not found');
}

const versionOf = (document, revision) => {
  const version = document.versions.find(item => item.revision === (revision || document.currentRevision));
  if (!version) throw new Error('Material document revision not found');
  return version;
};

const sourceRecords = (state, version) => {
  const byId = sourceIndex(state.sources);
  const out = [];
  for (const id of version.sourceIds) {
    const source = byId.get(id);
    if (source) out.push(source);
  }
  return out;
};

export { reanchorPosition };

export function resolveSelectionState(rawState, input) {
  const state = empty(rawState); let document;
  try { document = findDocument(state, input, { clone: false }); }
  catch (error) { if (error.message !== 'Material document or source not found') throw error; return { status: 'missing', message: error.message }; }
  const current = versionOf(document), sources = sourceRecords(state, current);
  const legacySource = !input.documentId && input.sourceId && document.legacy && sourceIndex(state.sources).get(input.sourceId);
  if (legacySource) return resolvePosition([legacySource], input, { revision: textRevision(legacySource.text) });
  if (!input.revalidate && input.sourceId && !input.documentId && !current.sourceIds.includes(input.sourceId)) {
    const historical = document.versions.find(version => version.sourceIds.includes(input.sourceId));
    if (historical) return resolvePosition(sourceRecords(state, historical), input, { documentId: document.id, revision: historical.revision });
  }
  const currentInput = input.revalidate && input.revision !== document.currentRevision
    ? { ...input, revalidate: true }
    : input;
  return resolvePosition(sources, currentInput, { documentId: document.id, revision: document.currentRevision });
}

export const reanchorSelection = (rawState, selection) => resolveSelectionState(rawState, { ...selection, revalidate: true });

function reanchorHeldRecords({ previousHolder, targetVersion, importedSources, documentId, revision, now }) {
  if (!previousHolder || !targetVersion || !importedSources.length) return;
  const sourcesById = new Map(importedSources.map(source => [source.id, source]));
  if (previousHolder.annotations?.items?.length) {
    const groups = new Map();
    for (const item of previousHolder.annotations.items) {
      const list = groups.get(item.key) || groups.set(item.key, []).get(item.key);
      list.push(item);
    }
    const existingItems = targetVersion.annotations?.revision === revision ? targetVersion.annotations.items : [];
    const existingIds = new Set(existingItems.map(item => item.id));
    const migrated = [];
    for (const group of groups.values()) {
      const sample = group[0];
      const resolved = reanchorPosition(importedSources, {
        quote: sample.quote, prefix: sample.prefix, suffix: sample.suffix, page: sample.page,
        sourceId: sample.sourceId, revision: previousHolder.annotations.revision, revalidate: true,
      }, { documentId, revision });
      if (resolved.status !== 'resolved') continue;
      const sel = resolved.selection, src = sourcesById.get(sel.sourceId);
      if (!src) continue;
      const slice = src.text.slice(sel.start, sel.end), key = passageKey(sel), hash = textHash(slice);
      for (const item of group) {
        if (existingIds.has(item.id) || existingItems.length + migrated.length >= ANNOTATION_LIMITS.items) continue;
        existingIds.add(item.id);
        const { page: _oldPage, ...rest } = safeClone(item);
        migrated.push({ ...rest, key, sourceId: sel.sourceId, start: sel.start, end: sel.end, hash,
          quote: slice.slice(0, ANNOTATION_LIMITS.quote),
          prefix: (sel.prefix || '').slice(0, ANNOTATION_LIMITS.context),
          suffix: (sel.suffix || '').slice(0, ANNOTATION_LIMITS.context),
          ...(sel.page ? { page: sel.page } : {}) });
      }
    }
    if (migrated.length) {
      targetVersion.annotations = { revision, updatedAt: now, items: [...existingItems, ...migrated] };
    }
  }
  if (previousHolder.marks?.items?.length) {
    const existingItems = targetVersion.marks?.revision === revision ? targetVersion.marks.items : [];
    const existingIds = new Set(existingItems.map(item => item.id));
    const migrated = [];
    for (const item of previousHolder.marks.items) {
      if (existingItems.length + migrated.length >= MARK_LIMITS.items) break;
      const resolved = reanchorPosition(importedSources, {
        quote: item.quote, prefix: item.prefix, suffix: item.suffix, page: item.page,
        sourceId: item.sourceId, revision: previousHolder.marks.revision, revalidate: true,
      }, { documentId, revision });
      if (resolved.status !== 'resolved') continue;
      const sel = resolved.selection, src = sourcesById.get(sel.sourceId);
      if (!src) continue;
      const slice = src.text.slice(sel.start, sel.end), key = passageKey(sel), id = markId(key, item.style);
      if (existingIds.has(id)) continue;
      existingIds.add(id);
      migrated.push({ id, originId: item.originId || item.id, key, style: item.style, sourceId: sel.sourceId,
        start: sel.start, end: sel.end, hash: textHash(slice),
        quote: slice.slice(0, MARK_LIMITS.quote),
        prefix: (sel.prefix || '').slice(0, MARK_LIMITS.context),
        suffix: (sel.suffix || '').slice(0, MARK_LIMITS.context),
        ...(sel.page ? { page: sel.page } : {}), at: item.at, ...(item.rereadAt ? { rereadAt: item.rereadAt } : {}) });
    }
    if (migrated.length) {
      targetVersion.marks = { revision, updatedAt: now, items: [...existingItems, ...migrated] };
    }
  }
}

/**
 * The page a question with scope 'page' is about (the 原始 PDF view has no selection): the one source of the document's current
 * revision with that page number (or that sourceId). Resolved as a selection over the whole page text, without a quote (the page is
 * the evidence and is not repeated); a page that is not there is 'missing', one with no saved text 'missing' with reason 'empty',
 * an older revision 'stale', like a selection.
 */
export function resolvePageState(rawState, input = {}) {
  const state = empty(rawState); let document;
  if (!input.sourceId && !Number.isInteger(input.page)) throw new Error('A page or sourceId is required for a page question');
  try { document = findDocument(state, input, { clone: false }); }
  catch (error) { if (error.message !== 'Material document or source not found') throw error; return { status: 'missing', message: error.message }; }
  if (input.revision !== undefined && input.revision !== document.currentRevision)
    return { status: 'stale', currentRevision: document.currentRevision, requestedRevision: input.revision, message: 'Document revision changed; open the current document before asking about this page.' };
  if (input.to !== undefined) return pageRangeState({ documentId: document.id, revision: document.currentRevision, records: sourceRecords(state, versionOf(document)), from: input.page, to: input.to });
  const eligible = sourceRecords(state, versionOf(document)).filter(source => (!input.sourceId || source.id === input.sourceId)
    && (!Number.isInteger(input.page) || source.document?.page === input.page));
  if (eligible.length !== 1) return { status: eligible.length ? 'ambiguous' : 'missing', currentRevision: document.currentRevision,
    message: eligible.length ? 'More than one source has this page; name the sourceId.' : 'This page has no saved text in the current document.' };
  const [source] = eligible, text = source.text || '', page = source.document?.page;
  if (!text.trim()) return { status: 'missing', reason: 'empty', currentRevision: document.currentRevision, ...(page ? { page } : {}), message: 'This page has no saved text to answer from.' };
  return { status: 'resolved', currentRevision: document.currentRevision, selection: { documentId: document.id, revision: document.currentRevision, sourceId: source.id,
    start: 0, end: text.length, ...(page ? { page } : {}) } };
}

/** Used by a runtime transaction participant while the library lock is held. */
export function validateSelection(state, selection) {
  if (!selection || typeof selection.revision !== 'string' || typeof selection.sourceId !== 'string' ||
      !Number.isInteger(selection.start) || !Number.isInteger(selection.end)) throw new Error('A resolved, versioned material selection is required');
  const owner = selection.documentId
    ? state.documents?.find(document => document.id === selection.documentId && document.versions.some(version => version.sourceIds.includes(selection.sourceId)))
    : state.documents?.find(document => document.versions.some(version => version.sourceIds.includes(selection.sourceId)));
  if (owner && (selection.revision !== owner.currentRevision || !versionOf(owner).sourceIds.includes(selection.sourceId)))
    throw new Error('Material selection is stale; resolve it again before committing');
  const resolved = resolveSelectionState(state, { ...selection, revalidate: false });
  if (resolved.status !== 'resolved') throw new Error(`Material selection is ${resolved.status}; resolve it again before committing`);
  if (resolved.selection.quote !== selection.quote) throw new Error('Material selection quote changed; resolve it again before committing');
  return resolved.selection;
}

const LIST_DESCRIBE_CONCURRENCY = 8;

async function mapWithLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

const revisionTagFor = (format, converted) => (converted ? CONVERTED_REVISION_TAG : format === 'pdf' ? 'text2' : format === 'md' ? 'md2' : 'text1');

async function describe(root, state, document, requestedRevision, { withOutline = false } = {}) {
  const version = versionOf(document, requestedRevision), sources = sourceRecords(state, version), provenance = versionProvenance(sources, true);
  const { provenance: _staleProvenance, ...docFields } = document;
  // `original` says where the original stands: a copy in the library, a reference to the learner's own file, or none (and why).
  const original = await originalStatus(root, version, { deep: false }), available = original.status === 'ok', copy = available && original.mode === 'copy';
  // A referenced original over the copy limit is never sent whole: the reader asks for the pages it shows (materials.document.pages); `tooLargeForReader` says so.
  // Only a PDF can be shown a page at a time: a big Word, PowerPoint or text original stays at its path, and the reader keeps the extracted text.
  const tooLarge = available && !copy && original.bytes > ORIGINAL_MAX_BYTES, shown = available && (!tooLarge || document.format === 'pdf');
  const skippedPages = normalizePages(version.skippedPages);
  const imagePages = normalizePages([
    ...(Array.isArray(version.imagePages) ? version.imagePages : []),
    ...sources.filter(source => source.document?.hasImages === true && Number.isInteger(source.document?.page)).map(source => source.document.page),
  ]);
  const omittedVisuals = normalizeVisuals([
    ...(Array.isArray(version.omittedVisuals) ? version.omittedVisuals : []),
    ...sources.flatMap(source => (Array.isArray(source.document?.omittedVisuals) ? source.document.omittedVisuals : [])),
  ]);
  // A kept outline travels beside the version list, not inside it; the document list never carries one.
  return { ...docFields, ...(provenance ? { provenance } : {}), versions: document.versions.map(({ outline: _outline, translations: _translations, annotations: _annotations, marks: _marks, reading: _reading, ...rest }) => rest), ...(withOutline ? outlineDescriptor(state, document, version) : {}),
    documentId: document.id, revision: version.revision, sourceIds: [...version.sourceIds], sources: safeClone(sources).map(({ translations: _translations, annotations: _annotations, marks: _marks, reading: _reading, ...rest }) => rest),
    skippedPages, imagePages, omittedVisuals,
    originalAvailable: shown, original: tooLarge ? { ...original, tooLargeForReader: true } : original,
    preview: { kind: copy ? 'file' : shown ? 'reference' : 'extracted', available: shown, format: document.format, mime: mimeFor(document.format),
      ...(copy ? { path: attachmentPath(root, version.attachment), absolutePath: attachmentPath(root, version.attachment) }
        : shown ? {} : { reason: 'Original file is unavailable; retained extracted text remains readable.' }),
      sourceIds: [...version.sourceIds] },
    capabilities: { original: available, selection: sources.length > 0, ...(isPagedFormat(document.format) ? { pageRequiredForRepeatedQuotes: true } : {}) } };
}

/** The library can supply citation-derived courses; a standalone materials context needs only its own records. */
async function listMaterialDocuments(root, rawState, args = {}) {
  const state = empty(rawState), documents = state.documents.map(safeClone), known = new Set(documents.flatMap(document => document.versions.flatMap(version => version.sourceIds)));
  for (const source of state.sources) {
    if (known.has(source.id) || isLibraryListSource(source)) continue; // a 考点清单 or 课程总纲 is not a material (lib/exam-point-list.js)
    const document = legacyDocument(state.sources, source);
    if (!documents.some(item => item.id === document.id)) documents.push(document);
  }
  const courses = new Map(sourcesWithCourses(rawState).map(source => [source.id, source.courses]));
  const within = typeof args.course === 'string' && args.course !== '' && args.course !== '*' ? courseScope(args.course, knownCourseNames(rawState)) : null;
  const query = String(args.query || '').toLowerCase();
  const matches = documents.filter(document => (args.includeArchived === true || !document.archived) && versionOf(document).sourceIds.some(id => courses.has(id)) &&
    (!query || `${document.title} ${document.filename}`.toLowerCase().includes(query)) &&
    (args.course === undefined || args.course === '*' || versionOf(document).sourceIds.some(id => args.course === '' ? !(courses.get(id) || []).length : (courses.get(id) || []).some(within))));
  const offset = Math.max(0, Math.floor(Number(args.offset) || 0)), limit = Math.min(200, Math.max(1, Math.floor(Number(args.limit) || 50)));
  const items = await mapWithLimit(matches.slice(offset, offset + limit), LIST_DESCRIBE_CONCURRENCY, async document => {
    const descriptor = await describe(root, state, document);
    const { sources, versions, ...summary } = descriptor;
    return { ...summary, chars: sources.reduce((total, source) => total + source.text.length, 0), versions: versions.map(({ revision, sourceIds, importedAt }) => ({ revision, sourceIds, importedAt })) };
  });
  return { documents: items, total: matches.length, offset, limit };
}

/** Owns only material records. Bank access is a read-only public DTO port. */
export function createMaterialsOperations({ root, read, readLearner, update, bankCards, complete } = {}) {
  if (typeof root !== 'string' || typeof read !== 'function' || typeof update !== 'function') throw new Error('Materials requires its library root and scoped persistence port');

  const importDocument = async args => {
    const named = formatFor(args), filename = filenameFor(args, named), bytes = await documentBytes(args, named);
    const format = presentationFormat(bytes, named);
    const projection = await projectDocument(bytes, { format, filename, pages: args.pages, totalPages: args.totalPages });
    // Converter output has no original file to keep (WP28); everything else keeps its bytes.
    const attachment = projection.converted ? null : await retainOriginal(root, bytes, format);
    const recordFormat = projection.recordFormat || format;
    // conv2: a converted book's chapters follow its headings' numbering (lib/heading-levels.js) and its lines repeated on many pages are left out
    // (lib/repeated-lines.js), so the same file converted again is a new revision, not the old text and chapters. conv3: sections numbered N—M
    // and chapter titles with no number; a book of an older tag is stamped again on read (lib/converted-chapter-stamps.js).
    // md2: plain Markdown retains its normalized headings, code fences and LaTeX instead of stripping rendered HTML.
    const revision = `${bytesHash(bytes)}-${format}-${revisionTagFor(format, projection.converted)}`;
    return storeProjection(args, { projection, attachment, recordFormat, revision, filename, newId: `document-${bytesHash(bytes)}-${format}` });
  };

  // Only converter output says so: its revision tag (…-conv3) and the origin its pages are stored with. `bookTitle` is no evidence:
  // a rename writes it onto every paged source (lib/document-title.js), ordinary PDFs included.
  const isConvertedVersion = (version, sources) => Boolean(
    /-conv\d*(?:-whole)?$/i.test(String(version?.revision || ''))
    || (Array.isArray(sources) && sources.some(source => source?.document?.origin === 'converted')),
  );

  /** Re-parse an external referenced file in-place without copying bytes into attachments/, preserving `reference` mode. */
  const syncReferencedDocument = async syncArgs => {
    const existingState = empty(await read());
    const existingDoc = syncArgs.documentId ? existingState.documents.find(item => item.id === syncArgs.documentId) : null;
    if (existingDoc) {
      const currentVer = versionOf(existingDoc);
      const currentSources = sourceRecords(existingState, currentVer);
      if (isConvertedVersion(currentVer, currentSources)) {
        throw new Error('这份资料来自 PDF 深度转换，不能用内置文本提取覆盖正文；请重新绑定原文件引用或重新转换。');
      }
    }
    const named = formatFor(syncArgs);
    const file = await inspectFile(syncArgs.path, named, { limit: ORIGINAL_MAX_BYTES });
    const bytes = await documentBytes({ path: file.path }, named, ORIGINAL_MAX_BYTES);
    if (bytes.length !== file.bytes) throw new Error('The original changed while being read');
    const hash = bytesHash(bytes);
    const format = presentationFormat(bytes, named);
    const filename = filenameFor({ path: file.path }, format);
    const projection = await projectDocument(bytes, { format, filename });
    const recordFormat = projection.recordFormat || format;
    const verifiedAt = new Date().toISOString();
    const external = externalRecord(file, hash, recordFormat, verifiedAt);
    const revision = `${hash}-${format}-${revisionTagFor(format, projection.converted)}`;
    const { path: _omitExternalPath, ...storeArgs } = syncArgs;
    return storeProjection({ ...storeArgs, syncing: true }, { projection, attachment: null, external, recordFormat, revision, filename, newId: syncArgs.documentId });
  };

  /** A projection as a revision of a document: the one of `args.documentId` (else a new one, `newId`), its pages added, the revision made current. */
  const storeProjection = async (args, { projection, attachment, external = null, originalCheck = null, recordFormat, revision, filename, newId, expectedRevision }) => {
    const snapshot = empty(await read());
    const explicitUpdate = Boolean(args.documentId);
    const existing = explicitUpdate ? findDocument(snapshot, args) : snapshot.documents.find(item => item.id === newId);
    const documentId = existing?.id || newId;
    if (existing && existing.format !== recordFormat) throw new Error('Document refresh must retain the original format');
    const title = args.title !== undefined ? fileNameOf(required(args.title, 'Document title')) : existing?.title || projection.title || filename;
    const explicitProvenance = normalizeSourceProvenance(args.provenance);
    const existingSources = existing ? sourceRecords(snapshot, versionOf(existing)) : [];
    // #1436 Item 5: a text sync (refreshing a referenced original) never blanks the readable pages the document already has. An ordinary
    // re-import is the learner replacing the file itself (a scan of the same chapter, say), so an empty projection there is their choice.
    if (args.syncing && existing && existingSources.length > 0 && (!Array.isArray(projection?.sources) || projection.sources.length === 0 || projection.projectionUnavailable)) {
      throw new Error('无法同步：新文件未提取到可读文字，已保留现有版本内容。');
    }
    const currentProvenance = existing ? (versionProvenance(existingSources, true) ?? normalizeSourceProvenance(existing.provenance)) : undefined;
    const replacingMarked = Boolean(explicitUpdate && existing && (currentProvenance || isAiDraftedSource({ title }) || isJsonCardSource({ title })));
    const provenance = explicitProvenance ?? (replacingMarked ? INDEPENDENT_SOURCE : currentProvenance);
    const now = new Date().toISOString();
    const courses = args.courses !== undefined || args.course !== undefined || !existing ? importCourses(args)
      : [...new Set(sourceRecords(snapshot, versionOf(existing)).flatMap(source => source.courses || []))];
    const projected = projection.sources.map((source, index) => ({ ...source,
      id: source.id || `${documentId}-${revision}-${projection.converted ? `p${source.document.page}` : `s${index + 1}`}`, title: source.title || title,
      createdAt: now, importedAt: now, courses, ...(provenance ? { provenance } : {}),
      document: { ...source.document, materialId: documentId, materialRevision: revision, format: recordFormat, filename,
        ...(projection.converted ? { bookTitle: title } : {}) } }));
    // A document the learner renamed keeps its name when a revised original is attached: the new pages follow the title, not the file name.
    if (existing?.titleHistory?.length) {
      const original = sourceRecords(snapshot, versionOf(existing)).find(source => typeof source.renamedFrom === 'string')?.renamedFrom;
      if (original) for (const source of projected) source.renamedFrom = original;
      retitleSources(projected, { from: projection.title || filename, to: title, filename });
    }
    const result = await update(state => {
      state.sources ||= []; state.documents ||= [];
      let document = state.documents.find(item => item.id === documentId);
      if (expectedRevision !== undefined && document?.currentRevision !== expectedRevision) {
        throw Object.assign(new Error('The document changed while visual evidence was being prepared'), { code: 'material-revision-changed' });
      }
      if (!document) { document = existing ? safeClone(existing) : { id: documentId, format: recordFormat, filename, title, currentRevision: revision, versions: [] }; state.documents.push(document); }
      const prior = document.versions.find(item => item.revision === revision);
      const foreignSources = new Set(state.documents.filter(item => item.id !== documentId)
        .flatMap(item => item.versions.flatMap(version => version.sourceIds)));
      const sourcesById = new Map();
      for (const source of state.sources) if (!sourcesById.has(source.id)) sourcesById.set(source.id, source);
      const priorIds = new Set(prior?.sourceIds || []);
      // PDF extraction names a page by bytes. Reusing those bytes in a different document needs its own projection;
      // existing revisions retain every historical source id, including shared pages from older imports.
      const importedSources = projected.map((source, index) => {
        const present = sourcesById.get(source.id);
        const foreign = foreignSources.has(source.id) || present?.document?.materialId && present.document.materialId !== documentId;
        return foreign && !priorIds.has(source.id)
          ? { ...source, id: `${documentId}-${revision}-${source.document?.page ? `p${source.document.page}` : `s${index + 1}`}` }
          : source;
      });
      let added = 0;
      for (const source of importedSources) {
        // Use the archive state under the lock, including a concurrent archive or restore.
        if (document.archived) source.archived = true;
        const present = sourcesById.get(source.id);
        if (!present) { state.sources.push(source); sourcesById.set(source.id, source); added++; }
        else if (present.text !== source.text) throw new Error('Existing material projection differs; retain the original citation evidence');
        else if (!foreignSources.has(source.id)) {
          present.document = { ...source.document, ...present.document, materialId: documentId, materialRevision: revision };
          if (courses.length) present.courses = [...new Set([...(present.courses || []), ...courses])];
          if (provenance !== undefined) present.provenance = provenance;
        }
      }
      const previousRevision = document.currentRevision;
      const previousVersion = previousRevision && previousRevision !== revision
        ? document.versions.find(item => item.revision === previousRevision) : null;
      const legacyFirstId = existing?.legacy ? existing.versions?.[0]?.sourceIds?.[0] : null;
      const legacyFirstSource = legacyFirstId ? state.sources.find(item => item.id === legacyFirstId) : null;
      if (existing?.legacy && legacyFirstSource && document.versions[0]) {
        if (legacyFirstSource.annotations?.items?.length && !document.versions[0].annotations) document.versions[0].annotations = safeClone(legacyFirstSource.annotations);
        if (legacyFirstSource.marks?.items?.length && !document.versions[0].marks) document.versions[0].marks = safeClone(legacyFirstSource.marks);
      }
      const previousHolder = previousVersion || legacyFirstSource;
      const emptied = normalizePages(args.emptiedPages);
      const effective = emptied.length ? { ...projection, ...withoutEmptied(projection, emptied) } : projection;
      const skippedPages = normalizePages(effective.skippedPages);
      const imagePages = normalizePages(effective.imagePages);
      const omittedVisuals = normalizeVisuals(effective.omittedVisuals);
      const warnings = Array.isArray(effective.warnings) ? effective.warnings : [];
      if (!prior) document.versions.push({ revision, attachment, ...(external ? { external } : {}), ...(originalCheck ? { originalCheck } : {}), sourceIds: importedSources.map(source => source.id), importedAt: now,
        ...(warnings.length ? { warnings } : {}), ...(effective.totalPages ? { totalPages: effective.totalPages } : {}),
        ...(skippedPages.length ? { skippedPages } : {}), ...(imagePages.length ? { imagePages } : {}), ...(omittedVisuals.length ? { omittedVisuals } : {}),
        ...(effective.repeated ? { repeated: effective.repeated } : {}) });
      else {
        prior.attachment = attachment;
        if (external) prior.external = external;
        if (originalCheck) prior.originalCheck = originalCheck;
        prior.sourceIds = [...new Set([...prior.sourceIds, ...importedSources.map(source => source.id)])];
        const keptPages = new Set(importedSources.map(source => source.document?.page).filter(Number.isInteger));
        const mergedSkipped = normalizePages([...(prior.skippedPages || []).filter(page => !keptPages.has(page) && !emptied.includes(page)), ...skippedPages]);
        if (mergedSkipped.length) prior.skippedPages = mergedSkipped; else delete prior.skippedPages;
        const mergedImages = normalizePages([...(prior.imagePages || []).filter(page => !emptied.includes(page)), ...imagePages]);
        if (mergedImages.length) prior.imagePages = mergedImages; else delete prior.imagePages;
        const mergedVisuals = normalizeVisuals([...(prior.omittedVisuals || []), ...omittedVisuals]);
        if (mergedVisuals.length) prior.omittedVisuals = mergedVisuals;
      }
      const targetVersion = prior || document.versions.at(-1);
      if (previousHolder && previousRevision !== revision) {
        reanchorHeldRecords({ previousHolder, targetVersion, importedSources, documentId, revision, now });
      }
      document.currentRevision = revision;
      document.title = title; document.filename = filename;
      delete document.legacy;
      if (provenance && provenance !== INDEPENDENT_SOURCE) document.provenance = provenance; else delete document.provenance;
      if (args.path) document.externalPath = args.path;
      return { documentId, revision, sourceIds: [...versionOf(document).sourceIds], added, warnings, ...(effective.repeated ? { repeated: effective.repeated } : {}),
        ...(effective.selectedPages ? { selectedPages: effective.selectedPages, sparsePages: effective.sparsePages } : {}),
        skippedPages, imagePages, omittedVisuals, originalAvailable: !effective.converted };
    });
    // A converted book answers without its page texts (hundreds of pages); the learner already has them in the library.
    const described = await getDocument({ id: documentId, ...(expectedRevision !== undefined ? { revision } : {}) });
    return { ...result, document: projection.converted ? { ...described, sources: described.sources.map(({ text, ...source }) => ({ ...source, chars: text.length })) } : described };
  };

  /** 恢复 what a converted book left out as repeated on many pages (lib/repeated-lines.js): its pages with those lines back where they were, as a new revision
      of the same document; the trimmed revision stays in its history and the citations follow the text as after any new version. */
  const restoreRepeated = async args => {
    const state = empty(await read()), document = findDocument(state, args), version = versionOf(document), sources = sourceRecords(state, version);
    const restored = sources.reduce((sum, source) => sum + linesIn(source.document?.repeated), 0);
    if (!restored) return { status: 'unchanged', restored: 0, documentId: document.id, revision: version.revision };
    const projection = { converted: true, title: document.title, warnings: version.warnings || [], ...(version.totalPages ? { totalPages: version.totalPages } : {}),
      ...(version.skippedPages?.length ? { skippedPages: version.skippedPages } : {}),
      ...(version.imagePages?.length ? { imagePages: version.imagePages } : {}),
      ...(version.omittedVisuals?.length ? { omittedVisuals: version.omittedVisuals } : {}),
      sources: sources.map(({ text, title, document: { repeated, materialId: _id, materialRevision: _revision, ...own } }) => ({ text: restoreRepeatedLines(text, repeated), title, document: own })) };
    const keptProvenance = versionProvenance(sources, true);
    const stored = await storeProjection({ documentId: document.id, ...(keptProvenance ? { provenance: keptProvenance } : {}) }, { projection, attachment: version.attachment ?? null,
      external: version.external ?? null, originalCheck: version.originalCheck ?? null, recordFormat: document.format,
      revision: `${version.revision}-whole`, filename: document.filename, newId: document.id });
    return { status: 'restored', restored, documentId: stored.documentId, revision: stored.revision };
  };

  /** Persist vision-extracted evidence for low-text / image-only presentation slides as a new revision of the same document (#2080). */
  const applyVisualSlides = async args => {
    const state = empty(await read()), document = findDocument(state, args), version = versionOf(document, args.revision);
    if (version.revision !== document.currentRevision) return { status: 'stale', applied: 0, documentId: document.id, revision: document.currentRevision };
    const existing = sourceRecords(state, version);
    const incoming = (Array.isArray(args.slides) ? args.slides : [])
      .filter(slide => slide && Number.isInteger(slide.page) && slide.page >= 1 && typeof slide.text === 'string' && slide.text.trim());
    if (!incoming.length) return { status: 'unchanged', applied: 0, documentId: document.id, revision: version.revision, sourceIds: [...version.sourceIds], sources: existing };
    const totalPages = version.totalPages || Math.max(0, ...existing.map(source => source.document?.totalPages || 0), ...incoming.map(slide => slide.page));
    const byPage = new Map();
    for (const source of existing) if (Number.isInteger(source.document?.page)) byPage.set(source.document.page, source);
    for (const slide of incoming) {
      const prior = byPage.get(slide.page);
      const baseDoc = prior ? { ...prior.document } : { page: slide.page, totalPages };
      delete baseDoc.materialId; delete baseDoc.materialRevision;
      const visuals = normalizeVisuals([...(baseDoc.omittedVisuals || []), ...(slide.omittedVisuals || [])]);
      byPage.set(slide.page, {
        title: prior?.title || slide.title || `${document.title} · p.${slide.page}`,
        text: slide.text,
        document: { ...baseDoc, page: slide.page, totalPages, hasImages: true, visualExtracted: true, ...(visuals.length ? { omittedVisuals: visuals } : {}) },
      });
    }
    const mergedSources = [...byPage.entries()].sort((a, b) => a[0] - b[0]).map(([, item]) => {
      if (!item.id) return item;
      const own = { ...item.document };
      delete own.materialId; delete own.materialRevision;
      return { title: item.title, text: item.text, document: own };
    });
    const presentPages = new Set(byPage.keys());
    const remainingSkipped = normalizePages(version.skippedPages).filter(page => !presentPages.has(page));
    const imagePages = normalizePages([...(version.imagePages || []), ...incoming.map(slide => slide.page)]);
    const omittedVisuals = normalizeVisuals([...(version.omittedVisuals || []), ...incoming.flatMap(slide => slide.omittedVisuals || [])]);
    const digest = textRevision(JSON.stringify([version.revision, incoming.map(slide => [slide.page, slide.text])])).slice(0, 8);
    const baseRev = String(version.revision).replace(/-vis[a-f0-9]{8}$/, '');
    const nextRevision = `${baseRev}-vis${digest}`;
    const projection = {
      title: document.title,
      warnings: remainingSkipped.length ? [`Slides ${remainingSkipped.join(', ')} have no text (pictures or diagrams only) and were skipped.`] : [],
      ...(totalPages ? { totalPages } : {}),
      ...(remainingSkipped.length ? { skippedPages: remainingSkipped } : {}),
      ...(imagePages.length ? { imagePages } : {}),
      ...(omittedVisuals.length ? { omittedVisuals } : {}),
      sources: mergedSources,
    };
    const keptProvenance = versionProvenance(existing, true);
    let stored;
    try {
      stored = await storeProjection({ documentId: document.id, ...(keptProvenance ? { provenance: keptProvenance } : {}) }, {
        projection,
        attachment: version.attachment ?? null,
        external: version.external ?? null,
        originalCheck: version.originalCheck ?? null,
        recordFormat: document.format,
        revision: nextRevision,
        filename: document.filename,
        newId: document.id,
        expectedRevision: version.revision,
      });
    } catch (error) {
      if (error.code === 'material-revision-changed') return { status: 'stale', applied: 0, documentId: document.id };
      throw error;
    }
    return { status: 'applied', applied: incoming.length, documentId: stored.documentId, revision: stored.revision, sourceIds: stored.sourceIds, sources: stored.document?.sources || [] };
  };

  const getDocument = async args => {
    let state = empty(await read());
    if (args.path) {
      let matchedVersion;
      const match = state.documents.find(document => {
        const version = document.versions.find(version => version.attachment && attachmentPath(root, version.attachment) === args.path);
        if (version) { matchedVersion = version; return true; }
        return document.externalPath === args.path;
      });
      if (!match) throw new Error('Material document or source not found');
      if (args.documentId && args.documentId !== match.id) throw new Error('Document path does not match the requested material');
      if (matchedVersion && args.revision && args.revision !== matchedVersion.revision) throw new Error('Document path does not match the requested revision');
      args = { ...args, documentId: match.id, revision: args.revision || matchedVersion?.revision };
    }
    let document = findDocument(state, args, { clone: false });
    // A versioned source citation names its retained evidence, even without a stored selection revision.
    // Extracted-only legacy sources, explicit revisions and refresh requests retain their existing meaning.
    const cited = args.sourceId && sourceIndex(state.sources).get(args.sourceId);
    if (cited?.document?.materialRevision && args.revision === undefined && !args.refresh && !versionOf(document).sourceIds.includes(args.sourceId)) {
      const historical = document.versions.find(version => version.sourceIds.includes(args.sourceId));
      if (historical) args = { ...args, revision: historical.revision };
    }
    if (args.refresh) {
      const currentVersion = versionOf(document);
      const externalPath = currentVersion?.external?.path || document.externalPath
        || [...(document.versions || [])].reverse().find(item => item.external?.path)?.external?.path;
      if (!externalPath) throw new Error('This document has no external file to refresh; import an updated original explicitly');
      const refreshProvenance = versionProvenance(sourceRecords(state, currentVersion), true);
      const keepReference = Boolean(currentVersion?.external && !currentVersion?.attachment);
      const refreshArgs = { path: externalPath, documentId: document.id, format: document.format, title: document.title, ...(refreshProvenance ? { provenance: refreshProvenance } : {}) };
      if (keepReference) await syncReferencedDocument(refreshArgs);
      else await importDocument(refreshArgs);
      state = empty(await read()); document = findDocument(state, { id: document.id }, { clone: false });
      return describe(root, state, document, undefined, { withOutline: true });
    }
    return describe(root, state, document, args.revision, { withOutline: true });
  };

  const resolveSelection = async args => {
    const input = args.selection ? { ...args.selection, ...Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'selection')) } : args;
    required(input.quote, 'Selected quote');
    return resolveSelectionState(await read(), input);
  };

  const handlers = {
    'materials.document.import': importDocument,
    'materials.document.restoreRepeated': restoreRepeated,
    'materials.document.applyVisualSlides': applyVisualSlides,
    'materials.document.get': getDocument,
    'materials.document.bytes': async args => {
      const state = empty(await read()), document = findDocument(state, args, { clone: false }), version = versionOf(document, args.revision);
      // Only the original stored for this revision is read (a copy in the library, or the one path recorded when it was attached); nothing the caller sends names a file.
      const original = await readOriginal(root, version);
      // Too big to send whole: the reader gets what it needs to ask for pages (materials.document.pages), never the file.
      if (original.reason === 'too-large' && document.format !== 'pdf') return { status: 'unavailable', revision: version.revision, reason: 'too-large', path: original.path,
        message: 'The original file is too large to send; it stays at its path and the extracted text remains readable.' };
      if (original.reason === 'too-large') return { status: 'paged', revision: version.revision, mode: original.mode, paged: { documentId: document.id, revision: version.revision, mime: mimeFor(document.format),
        filename: document.filename, totalPages: version.totalPages || Math.max(0, ...sourceRecords(state, version).map(source => source.document?.totalPages || 0)),
        bytes: original.bytes || version.external?.bytes || 0, rangeSupported: true, rangeChunkSize: DEFAULT_RANGE_CHUNK_BYTES } };
      if (original.status !== 'ok') return { status: 'unavailable', revision: version.revision, reason: original.reason, ...(original.path ? { path: original.path } : {}),
        message: original.reason === 'none' ? 'The original file was not retained or is unavailable.' : `The referenced original file is ${original.reason === 'missing' ? 'missing' : original.reason === 'unreadable' ? 'unreadable' : 'no longer the file that was verified'}.` };
      return { dataBase64: original.bytes.toString('base64'), mime: mimeFor(document.format), filename: document.filename, format: document.format, revision: version.revision, mode: original.mode };
    },
    'materials.document.range': async args => {
      const state = empty(await read()), document = findDocument(state, args, { clone: false }), version = versionOf(document, args.revision);
      if (document.format !== 'pdf') throw new Error('Only a PDF original supports byte-range reading');
      const where = await originalLocation(root, version);
      if (where.status !== 'ok') return { status: 'unavailable', revision: version.revision, reason: where.reason, ...(where.path ? { path: where.path } : {}) };
      if (args.expectedBytes !== undefined && args.expectedBytes !== where.bytes) {
        return { status: 'unavailable', revision: version.revision, reason: 'changed', message: 'The original file size changed.' };
      }
      let answer;
      try { answer = await rangeSource.read(where, args.begin, args.end); }
      catch (error) {
        if (RANGE_REFUSALS.has(error.code)) return { status: 'unavailable', revision: version.revision, reason: error.code, message: error.message };
        throw error;
      }
      return { status: 'ok', dataBase64: answer.bytes.toString('base64'), begin: answer.begin, end: answer.end, totalBytes: answer.totalBytes, mime: mimeFor('pdf'), revision: version.revision, mode: where.mode };
    },
    'materials.document.pages': async args => {
      const state = empty(await read()), document = findDocument(state, args, { clone: false }), version = versionOf(document, args.revision);
      if (document.format !== 'pdf') throw new Error('Only a PDF original has pages to ask for');
      const where = await originalLocation(root, version);
      if (where.status !== 'ok') return { status: 'unavailable', revision: version.revision, reason: where.reason, ...(where.path ? { path: where.path } : {}) };
      let answer;
      try { answer = await pageSource.extract(where, args.from, args.to ?? args.from); }
      catch (error) { if (PAGE_REFUSALS.has(error.code)) return { status: 'unavailable', revision: version.revision, reason: error.code, message: error.message }; throw error; }
      const { bytes, pages, numPages } = answer;
      return { status: 'ok', dataBase64: Buffer.from(bytes).toString('base64'), mime: mimeFor('pdf'), pages, numPages, revision: version.revision, mode: where.mode };
    },
    'materials.document.list': async args => listMaterialDocuments(root, await read(), args),
    'materials.document.attach': async args => {
      const state = empty(await read()), document = findDocument(state, args);
      return importDocument({ ...args, documentId: document.id, format: args.format || document.format });
    },
    'materials.selection.resolve': resolveSelection,
    'materials.selection.ask': async (args, request = {}) => {
      // scope 'page' (the 原始 PDF view): the question is about the whole page the selection names, not a passage of it.
      if (args.scope !== undefined && args.scope !== 'selection' && args.scope !== 'page') throw new Error('scope must be "selection" or "page"');
      const page = args.scope === 'page';
      const selected = page ? resolvePageState(await read(), args.selection || {}) : await resolveSelection(args.selection || args);
      if (selected.status !== 'resolved') return selected;
      const model = request.complete || complete;
      if (!model) return { status: 'unavailable', capability: 'model', selection: selected.selection, message: 'A model connection is required to answer questions.' };
      required(args.question, 'Question'); request.signal?.throwIfAborted();
      // A term and an earlier thread are optional (a question asked inside an answer); both are untrusted content like the question.
      // A preset (翻译 / 按知识点拆分 / 提取公式与代码 …) only chooses a fixed instruction sentence; it never travels in the untrusted input.
      const term = normalizeTerm(args.term), thread = normalizeThread(args.thread), intent = normalizeIntent(args.intent);
      const state = empty(await read()), source = state.sources.find(item => item.id === selected.selection.sourceId);
      const selection = selected.selection;
      const language = request.language || args.language || '中文';
      const extra = { ...(term ? { term } : {}), ...(thread.length ? { thread } : {}) };
      // A selection travels with the text around it; a page is its own evidence, one window of it (lib/ask-prompt.js pageEvidence), never sent twice. A range is its pages' text, marked.
      const range = selected.pages ? selected : null, emptyPages = range?.emptyPages.length ? { emptyPages: range.emptyPages } : {}, to = selection.to ? { to: selection.to } : {};
      const window = { offset: args.offset ?? 0 }, cut = !page ? null : range ? rangeEvidence(range.pages, window) : pageEvidence(source.text, window);
      if (cut && !cut.context.trim()) return { status: 'missing', reason: 'past-end', selection, message: 'There is no more text after this point.' };
      const input = page ? { question: args.question, scope: 'page', page: selection.page ?? null, ...to, context: cut.context, ...(cut.truncated ? { truncated: true } : {}), ...(cut.offset ? { offset: cut.offset } : {}), ...emptyPages, language, ...extra }
        : { question: args.question, selection, context: source.text.slice(Math.max(0, selection.start - SELECTION_CONTEXT_CHARS), Math.min(source.text.length, selection.end + SELECTION_CONTEXT_CHARS)), language, ...extra };
      const payload = askUserInput(input, readLearner ? await readLearner(source) : null);
      const answer = await model(askSystemPrompt({ question: args.question, term, thread, language, terms: args.terms === true, scope: page ? 'page' : 'selection', intent, range: !!range, continued: !!cut?.offset }),
        JSON.stringify(payload), { signal: request.signal });
      request.signal?.throwIfAborted();
      const text = typeof answer === 'string' ? answer : String(answer);
      if (page) return { status: 'answered', answer: text, scope: 'page', selection, evidence: { page: selection.page ?? null, ...to, chars: cut.chars, used: cut.used, truncated: cut.truncated, ...(cut.offset ? { offset: cut.offset } : {}), ...(range ? { pages: cut.pages } : {}), ...emptyPages },
        citations: range ? range.pages.filter(item => cut.pages.includes(item.page)).map(item => ({ sourceId: item.sourceId, page: item.page, selection })) : [{ sourceId: selection.sourceId, ...(selection.page ? { page: selection.page } : {}), selection }] };
      return { status: 'answered', answer: text, selection, citations: [{ sourceId: selection.sourceId, quote: selection.quote, selection }] };
    },
    ...createOutlineHandlers({ read, update, complete, findDocument: (state, args) => findDocument(state, args, { clone: false }), versionOf, empty }),
    ...createTranslationHandlers({ read, update, complete, findDocument: (state, args) => findDocument(state, args, { clone: false }), versionOf, empty }),
    ...createAnnotationHandlers({ read, update, findDocument: (state, args) => findDocument(state, args, { clone: false }), versionOf, empty, resolveSelection: resolveSelectionState }),
    ...createMarkHandlers({ read, update, findDocument: (state, args) => findDocument(state, args, { clone: false }), versionOf, empty, resolveSelection: resolveSelectionState }),
    ...createReadingHandlers({ read, update, findDocument: (state, args) => findDocument(state, args, { clone: false }), versionOf, empty }),
    'materials.original.sync': async args => getDocument({ ...args, refresh: true }),
    'materials.links.list': async (args = {}, request = {}) => {
      if (!bankCards) return { links: [], capability: 'bank', status: 'unavailable' };
      const response = await bankCards({ ...(args.cardId ? { cardId: args.cardId } : {}), ...(args.sourceId ? { sourceId: args.sourceId } : {}), ...(args.documentId ? { documentId: args.documentId } : {}) });
      const cards = Array.isArray(response) ? response : response.cards || [];
      const state = await read();
      const links = [];
      for (const entry of cards) {
        const card = entry.card || entry;
        if (args.cardId && card.id !== args.cardId && entry.cardId !== args.cardId) continue;
        const selections = [...(card.selections || []), ...(card.citations || []).flatMap(citation => citation.selection ? [citation.selection] : [])];
        const seen = new Set();
        for (const selection of selections) {
          if (args.documentId && selection.documentId && selection.documentId !== args.documentId) continue;
          if (args.selection && (selection.documentId !== args.selection.documentId || selection.revision !== args.selection.revision || selection.sourceId !== args.selection.sourceId || selection.start !== args.selection.start || selection.end !== args.selection.end)) continue;
          const key = JSON.stringify(selection); if (seen.has(key)) continue; seen.add(key);
          const direct = resolveSelectionState(state, selection);
          let resolvedSelection = safeClone(selection), status = direct.status, currentRevision = direct.currentRevision, staleFlag = false;
          if (direct.status === 'stale' && !args.selection) {
            const reanchored = resolveSelectionState(state, { ...selection, revalidate: true });
            currentRevision = reanchored.currentRevision ?? currentRevision;
            if (reanchored.status === 'resolved') {
              resolvedSelection = safeClone(reanchored.selection);
              status = 'resolved';
            } else {
              resolvedSelection = { ...resolvedSelection, stale: true };
              status = 'stale';
              staleFlag = true;
            }
          }
          if (args.documentId && !selection.documentId && resolvedSelection.documentId && resolvedSelection.documentId !== args.documentId) continue;
          if (args.sourceId && selection.sourceId !== args.sourceId && resolvedSelection.sourceId !== args.sourceId) continue;
          links.push({ deckId: entry.deckId || card.deckId, deckTitle: entry.deckTitle || card.deckTitle, cardId: card.id || entry.cardId,
            kind: card.kind, sourceQa: card.sourceQa === true, prompt: cardStemText(card), answer: cardAnswerOf(card, request.language), explanation: card.explanation,
            // The extra Q&A of the card (讲解追问), stored oldest first, shown newest first; only answers to the card as it reads now.
            followups: currentFollowups(card).map(({ id, at, question, answer }) => ({ id, at, question, answer })).reverse(),
            selection: resolvedSelection, status, ...(staleFlag ? { stale: true } : {}), currentRevision });
        }
      }
      return { links, total: links.length };
    },
    // The cards live in the library context (it also reads the review state); this module only owns the contract.
    'materials.pages.cards': async () => ({ status: 'unavailable', capability: 'library', cards: [], sourceIds: [] }),
    // 今日 「重读 N 段」 ranks marks by the review state of their section: the library context answers it (lib/contexts/library/mark-reread.js).
    'materials.marks.reread': async () => ({ status: 'unavailable', capability: 'library', items: [], count: 0, total: 0 }),
    'materials.enrich': async args => {
      const wanted = args.sourceIds === undefined ? null : new Set(args.sourceIds);
      const unresolved = [], changes = [];
      await update(state => {
        // A 考点清单 is not a material to complete: naming one is refused, and a pass over everything leaves the lists alone.
        assertMaterials(wanted ? state.sources.filter(source => wanted.has(source.id)) : []);
        const normalized = new Map(sourcesWithCourses({ sources: state.sources }).map(source => [source.id, source]));
        for (const source of state.sources) {
          if ((wanted && !wanted.has(source.id)) || isLibraryListSource(source)) continue;
          const fields = [];
          const knownCourses = normalized.get(source.id).courses;
          // Keep missing attribution inferable by consumers with bank context.
          if (source.courses === undefined && knownCourses.length) { source.courses = knownCourses; fields.push('courses'); }
          if (source.format === undefined) { source.format = source.document?.format || (source.document?.page ? 'pdf' : 'txt'); fields.push('format'); }
          if (source.contentRevision === undefined) { source.contentRevision = textRevision(source.text || ''); fields.push('contentRevision'); }
          if (fields.length) changes.push({ id: source.id, fields });
          const document = state.documents.find(item => item.versions?.some(version => version.sourceIds.includes(source.id)));
          const missing = [];
          if (!document?.versions.some(version => version.attachment || version.external)) missing.push('original');
          if (!source.importedAt && !source.createdAt) missing.push('importedAt');
          if (missing.length) unresolved.push({ id: source.id, fields: missing });
        }
      });
      return { updated: changes.length, changes, unresolved };
    },
  };
  const locate = (state, args) => {
    const own = empty(state), document = findDocument(own, args), version = versionOf(document, args.revision);
    return { document, version, sources: sourceRecords(own, version) };
  };
  Object.assign(handlers, createOriginalOperations({ root, read, update, locate }));
  Object.assign(handlers, createRenameOperations({ read, update, locate }));
  return { handlers, schemas: materialsSchemas };
}
