import { createRequire } from 'node:module';
import { GENERATE_KIND_IDS } from '../card-kinds.js';

let cachedDefineTool = null;
function getDefineTool() {
  if (cachedDefineTool) return cachedDefineTool;
  try {
    ({ defineTool: cachedDefineTool } = createRequire(import.meta.url)('@deepseek-ai/dsh-tools'));
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND' && error?.code !== 'MODULE_NOT_FOUND') throw error;
    cachedDefineTool = definition => definition;
  }
  return cachedDefineTool;
}

const object = { type: 'object', additionalProperties: true };
const string = { type: 'string' }, integer = { type: 'integer' };
const specs = {
  bank: { name: 'study_bank', description: 'Read decks (list/get/cards); append only adds to an existing active ordinary deck ({deckId,operationId,expectedVersion,cards}; library.context area decks format, verbatim citations that match library materials, unique prompt/objective). A new deck goes through study_workspace deck.import.',
    operations: ['list', 'get', 'cards', 'append'], parameters: { deckId: string, cardId: string, sourceId: string,
      documentId: string, cards: { type: 'array', items: object }, operationId: string, expectedVersion: integer, selection: object } },
  materials: { name: 'study_materials', description: 'Import documents, read outlines/links and ask over selections. Schema: study_capabilities {operation:"document.import"}.',
    operations: ['document.import', 'document.get', 'document.list', 'document.attach', 'original.status', 'original.probe', 'original.attach', 'original.detach', 'selection.resolve', 'selection.ask', 'outline.suggest', 'outline.save', 'outline.segment', 'outline.clear', 'links.list', 'pages.cards', 'enrich'],
    parameters: { path: string, dataBase64: string, filename: string, format: { type: 'string', enum: ['pdf', 'docx', 'pptx', 'ppt', 'md', 'markdown', 'tex', 'latex', 'html', 'txt', 'json'] },
      title: string, pages: { type: 'array', items: integer }, totalPages: integer, emptiedPages: { type: 'array', items: integer }, course: string, courses: { type: 'array', items: string }, provenance: { type: 'string', enum: ['independent-source', 'ai-drafted-unverified', 'json-card-self-reference'] },
      documentId: string, sourceId: string, revision: string, quote: string, prefix: string, suffix: string,
      start: integer, end: integer, page: integer, selection: object, question: string, cardId: string, query: string, sourceIds: { type: 'array', items: string },
      mode: { type: 'string', enum: ['reference', 'copy', 'outline', 'chapters'] }, confirm: { type: 'boolean' },
      estimate: { type: 'boolean' }, preview: { type: 'boolean' }, level: integer, segmentLevel: integer, entries: { type: 'array', items: object } } },
  generation: { name: 'study_generate_selection', description: 'Generate and commit reviewed questions from a material selection into an existing deck.',
    operations: ['selection.supplement', 'selection.get', 'selection.commit', 'selection.review'], parameters: {
      selection: object, deckId: string, operationId: string, expectedVersion: integer, count: integer,
      kind: { type: 'string', enum: [...GENERATE_KIND_IDS] }, focus: string } },
  study: { name: 'study_practice', description: 'Practice rounds and step-by-step teaching (mode: understanding|calculation; teach.answer/teach.skip take stepIndex). Keep answers hidden before reveal; never answer or advance for the learner.',
    operations: ['review.start', 'review.get', 'review.reveal', 'review.answer', 'review.move', 'review.end', 'exam.report', 'teach.start', 'teach.get', 'teach.answer', 'teach.skip'], parameters: {
      deckId: string, runId: string, cardId: string, mode: string, grade: integer,
      selected: { type: 'array', items: string }, answers: object, index: integer, fresh: { type: 'boolean' },
      id: string, answer: string, stepIndex: integer, queueVersion: integer, language: { type: 'string', enum: ['zh', 'en'] },
      skip: { type: 'boolean' }, all: { type: 'boolean' } } },
  audio: { name: 'study_audio', description: 'Transcribe audio, import subtitles, review corrections and manage live recordings.',
    operations: ['results', 'result.get', 'jobs', 'job.wait', 'job.cancel', 'audio.settings.get', 'audio.import', 'audio.retry', 'audio.subtitles.import', 'audio.corrections.review', 'live.list', 'live.get', 'live.save', 'live.local.status', 'live.local.plan'],
    parameters: { path: string, uploadId: string, files: { type: 'array', items: { type: 'object', properties: { path: string, uploadId: string }, additionalProperties: false } },
      id: string, jobId: string, title: string, course: string, modelId: { type: 'string', enum: ['sense-voice', 'whisper-turbo'] }, location: string,
      filename: string, text: string, sourceId: string, subject: string, terms: { oneOf: [string, { type: 'array', items: string }] }, courses: { type: 'array', items: string }, paidOnly: { type: 'boolean' },
      timeoutSeconds: { type: 'number' }, all: { type: 'boolean' }, proofread: { type: 'boolean' } } },
};

/** One compact typed domain tool; no serialized argument string or duplicated long prompt. */
export function domainTool(id, core) {
  const spec = specs[id];
  if (!spec) return null;
  return getDefineTool()({ name: spec.name, description: spec.description,
    parameters: { operation: { type: 'string', enum: spec.operations, required: true }, ...spec.parameters },
    output: { schema: object, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: async ({ operation, ...args }, execution) => {
      const root = await core.resolveWorkspace(execution);
      if (!root) throw new Error('A session workspace is required');
      const services = await core.requestServices(execution) || {};
      const runtime = core.forLibrary(root);
      const value = id === 'materials' && (operation === 'links.list' || operation === 'pages.cards')
        ? await runtime.call(`materials.${operation}`, args, services) : await runtime.invoke(`${id}.v1`, operation, args, services);
      return JSON.parse(JSON.stringify(value && typeof value === 'object' && !Array.isArray(value) ? value : { result: value ?? null }));
    },
  });
}

/* study_capabilities without arguments is an index the model can afford to read (every schema at once was about 106 000 characters with every StudyHub part installed):
   per context its id and operation names, one prefix written once (audio.settings.get/set), * after a name that needs a model it does not
   have now. state.read is the contexts' own read of each other and is left out. {context} and/or {operation} return the exact schemas. */
// mineru.edit.*: the learner's own clicks in the panel (lib/assistant-boundary.js).
// job.live.list: the panel's read of the running jobs between snapshots (#886); the main chat reads a job with job.status.
// review.lookBack: the result page's read of a finished round's questions (#1009); the main chat reads the round with review.get.
// review.similar, teach.retell, book.retell: the learning loop under a question and on a book point (#1015, #1016), the learner's own clicks (lib/assistant-boundary.js).
// review.grading, review.correction.ack, review.grade.adjust, audio.clip.transcribe: a practice answer's background grade and voice input (#1031), the learner's panel only.
// card.place: the practice page and sibling UI reads of a card's course/document/chapter/leaf (#1197); the main chat reads card.locate and course.outline.
// course.evidence.summary: unified per-hid evidence projection for BookPage / planners (5.0.0); the main chat reads learnerFacts, book.crunch, course.custom.readiness and study.scene.get.
const INTERNAL = new Set(['state.read', 'mineru.edit.read', 'mineru.edit.save', 'mineru.edit.import', 'job.live.list', 'review.lookBack', 'review.similar', 'teach.retell', 'book.retell', 'socratic.get', 'socratic.step', 'materials.marks.reread',
  'review.grading', 'review.correction.ack', 'review.grade.adjust', 'attempt.errorReason.set', 'audio.clip.transcribe', 'companion.progress', 'companion.roots.set', 'companion.registerGenerated',
  'sync.export', 'sync.preview', 'sync.apply', 'sync.undo', 'library.restorePoints.list', 'library.restorePoints.restore', 'card.place', 'course.evidence.summary', 'capture.confirmed']);
const compactNames = operations => {
  const groups = [];
  for (const { name, available } of operations) {
    if (INTERNAL.has(name)) continue;
    const cut = name.lastIndexOf('.'), prefix = cut > 0 ? name.slice(0, cut) : '', label = `${cut > 0 ? name.slice(cut + 1) : name}${available ? '' : '*'}`;
    const last = groups.at(-1);
    if (prefix && last?.prefix === prefix) last.labels.push(label); else groups.push({ prefix, labels: [label] });
  }
  return groups.map(({ prefix, labels }) => (prefix ? `${prefix}.` : '') + labels.join('/')).join(' ');
};

/** The no-argument answer: { contexts: [{ id, operations: 'a.b/c d' }] } plus how to ask for schemas. */
export function capabilityIndex(contexts) {
  return { contexts: contexts.map(domain => ({ id: domain.id, operations: compactNames(domain.operations) })),
    note: 'Operation names only; * needs a model that is not available now. Call study_capabilities {context} or {operation} (e.g. document.import) for exact input schemas.' };
}

/* A field that holds its default is left out of the answer: the library context alone carried about 3 000 characters of "description":"", "output":{}, "requiresModel":false and "available":true,
   and the host cuts a tool result at 8 192. Only the defaults go; requiresModel:true, available:false and its reason are still written. */
const isDefault = (key, value) => (key === 'description' && value === '') || (key === 'output' && value && typeof value === 'object' && !Object.keys(value).length) || (key === 'requiresModel' && value === false) || (key === 'available' && value === true);
const withoutDefaults = item => Object.fromEntries(Object.entries(item).filter(([key, value]) => !isDefault(key, value)));
const slimDomain = domain => ({ ...withoutDefaults(domain), operations: domain.operations.map(withoutDefaults) });

/** {context} (an id like materials or its api materials.v1) and/or {operation} (an exact name): those contexts and operations with their schemas, fields at their default left out. */
export function filterCapabilities(contexts, { context, operation } = {}) {
  const known = contexts.filter(domain => !context || domain.id === context || domain.api === context);
  if (context && !known.length) throw new Error(`Unknown study context: ${context}. Known: ${contexts.map(domain => domain.id).join(', ')}`);
  // Panel-only reads (INTERNAL) are refused to the assistant (lib/assistant-boundary.js), so a context listing never shows their schemas either.
  if (!operation) return { contexts: known.map(domain => slimDomain({ ...domain, operations: domain.operations.filter(item => !INTERNAL.has(item.name)) })) };
  const found = known.map(domain => ({ ...domain, operations: domain.operations.filter(item => item.name === operation) })).filter(domain => domain.operations.length);
  if (found.length) return { contexts: found.map(slimDomain) };
  const near = [...new Set(known.flatMap(domain => domain.operations.map(item => item.name)).filter(name => !INTERNAL.has(name) && name.includes(operation)))].slice(0, 40);
  return { contexts: [], matches: near, note: near.length ? 'No operation has exactly this name; these contain it.' : 'No operation has this name.' };
}

export function discoveryTool(core) {
  return getDefineTool()({ name: 'study_capabilities', description: 'List study contexts/operations (no args) or read input schemas and model states ({context} and/or {operation}).',
    parameters: { context: string, operation: string }, output: { schema: object, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: async ({ context, operation } = {}, execution) => {
      const root = await core.resolveWorkspace(execution);
      if (!root) return { contexts: core.contextIds() };
      const contexts = core.forLibrary(root).capabilities(await core.requestServices(execution) || {});
      return context || operation ? filterCapabilities(contexts, { context, operation }) : capabilityIndex(contexts);
    },
  });
}
