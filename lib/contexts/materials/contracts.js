import { ASK_INTENTS, PAGE_EVIDENCE_MAX, PAGE_RANGE_EVIDENCE_MAX, PAGE_RANGE_MAX } from '../../ask-prompt.js';
// The marks that still stand, for 今日 「重读 N 段」 in the library context (it also reads the review state).
export { currentMarks } from './mark-current.js';
export { materialFoldersView } from './material-folders.js';
export { estimateMaterialClassify } from './folder-suggest.js';
export { pickPracticeRefs } from './material-practice.js';
export { suggestSourceCourses } from './course-suggest.js';

export const iso = () => new Date().toISOString();
export const text = { type: 'string' }, integer = { type: 'integer' }, boolean = { type: 'boolean' };
export const object = properties => ({ type: 'object', additionalProperties: true, properties });
export const identity = { id: text, documentId: text, sourceId: text, revision: text };
export const selection = object({ documentId: text, sourceId: text, revision: text, quote: text, prefix: text, suffix: text, start: integer, end: integer, page: integer });
const file = { path: text, dataBase64: text, filename: text, format: { type: 'string', enum: ['pdf', 'docx', 'pptx', 'ppt', 'md', 'markdown', 'tex', 'latex', 'html', 'txt', 'json'] },
  title: text, pages: { type: 'array', items: integer }, totalPages: integer, emptiedPages: { type: 'array', items: integer },
  course: text, courses: { type: 'array', items: text }, documentId: text,
  provenance: { type: 'string', enum: ['independent-source', 'ai-drafted-unverified', 'json-card-self-reference'] } };
export const result = object({});
const fileInput = properties => ({ oneOf: [{ ...object(properties), required: ['path'] }, { ...object(properties), required: ['dataBase64'] }] });

/** Additive v1 contracts shared by structured tools and UI operation discovery. */
export const materialsSchemas = {
  'materials.document.import': { input: fileInput(file),
    output: result, description: 'Retain an original PDF, Word (.docx), PowerPoint (.pptx, .ppt), Markdown, LaTeX (.tex), HTML or TXT and create versioned, selectable text projections.' },
  'materials.document.get': { input: object({ ...identity, path: text, refresh: boolean }), output: result,
    description: 'Read an original preview descriptor, exact document revision and retained text. Explicit refresh reads a previously imported external file.' },
  'materials.document.bytes': { input: object(identity), output: result,
    description: 'Read verified retained original bytes for a document revision; unavailable originals return an explicit capability state.' },
  'materials.document.pages': { input: object({ ...identity, from: integer, to: integer }), output: result,
    description: 'Pages from (1-based) to (default: from; at most 8) of a PDF original as a small PDF in base64, for an original too big to send whole (a referenced file over 40 MB). Only the requested pages are copied; the file itself is held in memory briefly and let go when idle.' },
  'materials.document.range': { input: object({ ...identity, begin: integer, end: integer, expectedBytes: integer }), output: result,
    description: 'Read a bounded byte range [begin, end) (at most 256 KB) of a verified PDF original directly from disk without loading the file into memory.' },
  'materials.document.list': { input: object({ query: text, course: text, includeArchived: boolean, offset: integer, limit: integer }), output: result,
    description: 'List active material documents including readable legacy extracted-only sources; includeArchived:true also returns archived documents.' },
  'materials.document.restoreRepeated': { input: object(identity), output: result,
    description: 'Put back the lines a converted book left out as repeated on many of its pages (a running header, an advertisement, page numbers), as a new revision of the same document.' },
  'materials.document.applyVisualSlides': { input: object({ ...identity, slides: { type: 'array', items: object({ page: integer, title: text, text, visualExtracted: boolean }) } }), output: result,
    description: 'Persist vision-extracted text and LaTeX evidence for low-text/image-only presentation slides as a new document revision while preserving the original file and citation history.' },
  'materials.document.attach': { input: fileInput({ ...file, ...identity }),
    output: result, description: 'Attach an original or revised file while preserving historical source IDs and citation text.' },
  'materials.original.status': { input: object(identity), output: result,
    description: "Where a document revision's original stands: a copy in the library, a reference to the learner's own file, or none; for a reference, whether the file is still there and unchanged." },
  'materials.original.probe': { input: object({ ...identity, path: text, dataBase64: text, filename: text, format: { type: 'string', enum: ['pdf', 'docx', 'pptx', 'ppt', 'md', 'markdown', 'tex', 'latex', 'html', 'txt'] } }), output: result,
    description: 'Check, without a model and without writing anything, whether a file is the document the stored text came from: page count, per-page text similarity (whitespace folded like citations), size and hash.' },
  'materials.original.attach': { input: object({ ...identity, mode: { type: 'string', enum: ['reference', 'copy'] }, path: text, dataBase64: text, filename: text, confirm: boolean,
    format: { type: 'string', enum: ['pdf', 'docx', 'pptx', 'ppt', 'md', 'markdown', 'tex', 'latex', 'html', 'txt'] } }), output: result,
    description: 'Attach the original file to an existing document without changing its text, revision, citations, selections or card links. mode "reference" remembers the path (size, date, hash); "copy" keeps a copy in the library. A file that does not match the stored text is attached only with confirm: true. Idempotent.' },
  'materials.original.detach': { input: object(identity), output: result,
    description: "Forget the attached original (a reference or a copy) of a document revision. The text and the learner's file are left alone." },
  'materials.document.rename': { input: object({ ...identity, title: text, expectedTitle: text, restore: boolean, undo: boolean }), output: result,
    description: 'Change only the title of a document (not its file name): text, ids, revisions, selections, citations and card links are never touched. Pages and parts whose title was derived from the document title follow it; titles that came from the content do not. title is trimmed, whitespace collapsed, 1-200 characters, no control characters, not only dots. expectedTitle guards against a concurrent rename; revision must be the current one; restore:true goes back to the original name, undo:true to the previous one (a short history of ten is kept). Idempotent: the same name writes nothing.' },
  'materials.selection.resolve': { input: object({ ...selection.properties, selection, revalidate: boolean }), output: result,
    description: 'Resolve visible text to a checked revision and exact source offsets. Duplicate, stale and missing positions remain explicit.' },
  'materials.selection.ask': { input: { ...object({ selection, question: text, language: text, term: text, terms: boolean, scope: { type: 'string', enum: ['selection', 'page'] }, offset: { type: 'integer', minimum: 0 }, intent: { type: 'string', enum: [...ASK_INTENTS] },
    thread: { type: 'array', maxItems: 3, items: object({ question: text, answer: text }) } }), required: ['selection', 'question'] }, output: result,
    description: `Answer a question from a validated selected passage and nearby evidence with the request model. An explanation request ("没听懂", "explain") gets a fixed shape: what the passage is about, then its points in source order. Optional, inside an earlier answer: term (explained from the passage first, else from labelled general knowledge) and thread (earlier { question, answer } pairs, oldest first, at most 3, each side clipped to 1500 characters; context only). terms:true marks at most 6 key terms as [[term]]. Optional scope "page" (default "selection"): selection {documentId, revision, page or sourceId}, no quote; evidence is the page's saved text up to ${PAGE_EVIDENCE_MAX} characters; the answer carries scope and evidence {page, chars, used, truncated}; a page without text is missing with reason empty. selection.to: last page of a range (at most ${PAGE_RANGE_MAX} pages, ${PAGE_RANGE_EVIDENCE_MAX} characters, marked [page N]; evidence.emptyPages names pages without text). offset: go on from that character, sending only that part. Optional intent (${ASK_INTENTS.join(', ')}): a preset question; it chooses a fixed instruction only. Without them the call behaves as before.` },
  'materials.outline.suggest': { input: object({ ...identity, estimate: boolean, language: text, mode: { type: 'string', enum: ['outline', 'chapters'] } }), output: result,
    description: 'Ask the request model, in ONE call, for a better table of contents of a document revision (any format; a recording of several files is one document) from its numbered text blocks. mode "chapters" asks for chapter boundaries only (cheaper). estimate:true prices the call without making it. The answer is checked in code (short grounded titles, levels 1-3, real increasing positions) and is only proposed; save it with materials.outline.save.' },
  'materials.outline.save': { input: { ...object({ ...identity, mode: { type: 'string', enum: ['outline', 'chapters'] }, segmentLevel: integer,
    entries: { type: 'array', items: object({ title: text, level: integer, startBlock: integer }) }, usage: object({}) }), required: ['entries'] }, output: result,
    description: 'Keep a checked outline on one document revision as a reading override; segmentLevel (1-3) also applies it as the document\'s chapters. It never changes the stored text, citations, selections or card links and is not applied to another revision.' },
  'materials.outline.segment': { input: object({ ...identity, preview: boolean, level: { oneOf: [integer, { type: 'null' }] } }), output: result,
    description: 'Use the kept outline of a document revision as its chapters, as a view over the same text (no page or character is rewritten; source ids, page numbers, citations and card links keep working). preview:true (or no level) lists the chapters each level would give with page ranges; level 1-3 applies one (idempotent, reports how many chapters changed); level null restores the automatic chapters and keeps the outline.' },
  'materials.outline.clear': { input: object(identity), output: result,
    description: 'Remove the kept outline of a document revision (and the chapters it defined); the reader and the 资料 page return to the automatic table of contents and chapters.' },
  'materials.links.list': { input: object({ documentId: text, sourceId: text, cardId: text, selection }), output: result,
    description: 'Read durable passage links and current question explanations from authoritative existing question JSON.' },
  'materials.pages.cards': { input: object({ documentId: text, sourceId: text, sourceIds: { type: 'array', items: text }, chapter: integer }), output: result,
    description: "The questions that point into a document (or into some of its pages), each with its review state (new, weak, learning, familiar, mastered; due; whether its course is parked) and where it points, plus the document's mastery summary. chapter (a chapter index of the 资料 row) narrows it to that chapter's questions. Derived from the cards' own SM-2 state: read-only, no model. Practise them with review.start {mode:path, scope:[{deckId,cardId}]}."},
  'materials.enrich': { input: object({ sourceIds: { type: 'array', items: text } }), output: result,
    description: 'Fill missing deterministic material metadata, preserve authored values and report unresolved original/time facts.' },
};

/** Input schemas for lightweight material folder actions (settings.materialFolders). */
export const sourceFolderSchemas = {
  'source.folder.create': { input: { type: 'object', properties: { name: text } },
    description: 'Create an empty material folder (settings.materialFolders).' },
  'source.folder.set': { input: { type: 'object', properties: { key: text, keys: { type: 'array', items: text }, folder: { oneOf: [text, { type: 'null' }] } } },
    description: 'Assign 1–5000 material keys (sourceItemKey) to a folder, or null/"" to unfile.' },
  'source.folder.rename': { input: { type: 'object', properties: { from: text, to: text } },
    description: 'Rename a material folder and update all assigned items.' },
  'source.folder.delete': { input: { type: 'object', properties: { folder: text, unfile: boolean } },
    description: 'Delete an empty material folder (or pass unfile:true to unfile its materials first).' },
  'source.folder.apply': {
    input: {
      type: 'object',
      properties: {
        assignments: {
          type: 'array',
          items: { type: 'object', properties: { key: text, folder: { type: ['string', 'null'] } } },
        },
      },
    },
    description: 'Atomically create any missing folders and assign or clear 1–5000 material keys in settings.materialFolders.',
  },
  'source.folder.suggest': {
    input: {
      type: 'object',
      properties: {
        keys: { type: 'array', items: text },
        course: { type: ['string', 'null'] },
        mode: { type: 'string', enum: ['auto', 'taxonomy', 'batch'] },
        onlyUnfiled: boolean,
        targetFolders: { type: 'array', items: text },
        maxFolders: { type: 'number' },
        estimate: boolean,
        language: { type: ['string', 'null'] },
      },
    },
    requiresModel: true,
    canRunWithoutModel: args => args?.estimate === true,
    description: 'Propose concise content/topic folders and batched folder assignments for materials using compact metadata (estimate:true prices without a model).',
  },
  'source.folder.classify': {
    input: {
      type: 'object',
      properties: {
        keys: { type: 'array', items: text },
        course: { type: ['string', 'null'] },
        onlyUnfiled: boolean,
        maxFolders: { type: 'number' },
      },
    },
    requiresModel: true,
    description: 'Start or reuse a background DSH subagent job to classify materials into topic folders and persist proposals in settings.materialClassifyPending.',
  },
  'source.folder.dismiss': {
    input: {
      type: 'object',
      properties: {
        jobId: { type: ['string', 'null'] },
      },
    },
    description: 'Dismiss pending AI material folder proposals in settings.materialClassifyPending.',
  },
  'source.organize.start': {
    input: {
      type: 'object',
      properties: {
        sourceIds: { type: 'array', items: text, minItems: 1, maxItems: 5000 },
      },
    },
    requiresModel: true,
    description: 'Start or reuse a background DSH subagent job to suggest course assignments for 1–5000 sources and persist proposals in settings.materialOrganizePending.',
  },
  'source.organize.dismiss': {
    input: {
      type: 'object',
      properties: {
        jobId: { type: ['string', 'null'] },
      },
    },
    description: 'Dismiss pending AI course attribution proposals in settings.materialOrganizePending.',
  },
};
