import { StudyRuntime } from '../runtime.js';
import { fields, reads, actionGrants, writesFor } from './domain-contracts.js';
import { createStatePort } from './state-port.js';
import { createRecoveryPreflight, mutationTargetsFor, needsUploads } from './snapshot-preflight.js';
import { activeJob as isActiveJob } from './job-active.js';
import { createLiveSessionMap } from './live-registry.js';
import { hostModelTakesImages, hostOffersModel } from '../host-capabilities.js';
import { usageFrequencySchemas } from '../contexts/system/contracts.js';
import { usageLedger, featureOf } from '../model-usage.js';
import { materialsSchemas, sourceFolderSchemas } from '../contexts/materials/schemas.js';
import { selectionSchemas } from '../contexts/generation/schemas.js';
import { translationSchemas } from '../contexts/materials/translation-contracts.js';
import { annotationSchemas } from '../contexts/materials/annotation-contracts.js';
import { markSchemas } from '../contexts/materials/mark-contracts.js';
import { readingSchemas } from '../contexts/materials/reading-contracts.js';
import { translationJobSchemas } from '../contexts/generation/translation-contracts.js';
import { blueprintJobSchemas } from '../contexts/generation/blueprint/contracts.js';
import { courseOutlineJobSchemas } from '../contexts/generation/outline/contracts.js';
import { courseBookJobSchemas } from '../contexts/generation/book/contracts.js';
import { courseBookAiJobSchemas } from '../contexts/generation/book-ai/contracts.js';
import { answerCardJobSchemas } from '../contexts/generation/answer-card/contracts.js';
import { companionJobSchemas } from '../contexts/generation/companion/contracts.js';
import { courseOrganizeJobSchemas } from '../contexts/generation/course-organize/contracts.js';
import { validateDeck, defaults as settingsDefaults } from '../domain.js';
import { bookActionSchemas } from '../contexts/library/book-schemas.js';

/** Static action inventory per built-in context so install/describe/capabilities stay synchronous and zero-context-import at boot. */
export const ACTION_MANIFEST = Object.freeze({
  system: Object.freeze({
    handlers: ['backup.upload.start', 'backup.upload.chunk', 'backup.upload.finish', 'backup.upload.cancel', 'update.check', 'update.preferences', 'experimental.get', 'experimental.set', 'jev.settings.get', 'jev.settings.set', 'jev.test', 'jev.outline.classify', 'jev.usage', 'usage.frequency.status', 'usage.frequency.set', 'usage.frequency.record', 'usage.frequency.report', 'usage.frequency.export', 'usage.frequency.clear'],
    mutations: ['settings', 'settings.examPrep.set', 'settings.examPrep.reset', 'settings.practice.set', 'settings.practice.reset', 'settings.book.set'],
  }),
  notifications: Object.freeze({
    handlers: ['inbox.raw'],
    mutations: ['inbox.mark'],
  }),
  learner: Object.freeze({ handlers: [], mutations: [] }),
  'workflow-data': Object.freeze({ handlers: [], mutations: [] }),
  'skeleton-data': Object.freeze({ handlers: [], mutations: [] }),
  materials: Object.freeze({
    handlers: ['source.import', 'source.organize.start', 'source.organize.dismiss', 'source.folder.suggest', 'source.folder.classify', 'source.folder.dismiss'],
    mutations: ['source.folder.create', 'source.folder.set', 'source.folder.rename', 'source.folder.delete', 'source.folder.apply', 'source.archive', 'source.courses.set', 'source.add'],
  }),
  bank: Object.freeze({
    handlers: ['deck.merge.suggest', 'draft.import.propose', 'draft.get', 'deck.get', 'card.link.batch', 'card.search'],
    mutations: ['deck.course', 'deck.reorder', 'draft.import', 'deck.edit', 'card.followup.add', 'card.link', 'deck.move', 'draft.save', 'draft.delete', 'card.flag', 'card.focus', 'card.suspend'],
  }),
  courses: Object.freeze({
    handlers: ['course.list', 'course.get', 'course.examAlignment.preview', 'course.profile', 'course.method.get', 'course.method.save', 'course.terms.get', 'companion.list', 'companion.get', 'companion.attach', 'companion.sync', 'companion.compile', 'companion.registerGenerated', 'companion.progress', 'companion.ask', 'companion.catchup.save', 'companion.catchup.remove', 'companion.feedback.sync', 'companion.remove', 'companion.roots.get', 'companion.roots.set'],
    mutations: ['course.save', 'course.setActive', 'course.examAlignment.set', 'course.examAlignment.restore', 'course.activate', 'course.deactivate', 'course.terms.mark', 'course.terms.unmark', 'course.terms.attach', 'course.terms.clear'],
  }),
  study: Object.freeze({
    handlers: ['card.update.batch', 'card.get', 'card.current', 'card.translate', 'card.terms', 'card.locate', 'review.lookBack', 'review.get', 'card.grade', 'exam.report', 'focus.suggest', 'teach.get', 'teach.start', 'teach.answer', 'teach.skip', 'teach.retell', 'socratic.get', 'socratic.step', 'review.similar', 'study.session.get', 'study.session.list', 'study.scene.get', 'study.voicePack', 'daily.plan.get', 'daily.plan.profile', 'daily.plan.suggest', 'daily.plan.accept', 'daily.plan.start', 'daily.plan.complete'],
    mutations: ['card.review.batch', 'card.slay', 'card.restore', 'deck.remove', 'deck.archive', 'card.update', 'card.convert', 'card.revert', 'review.weak.start', 'review.start', 'review.queue.edit', 'review.end', 'review.reveal', 'review.answer', 'review.move', 'review.skip', 'exam.submit', 'review.highlights', 'focus.set', 'study.session.start', 'study.session.update', 'study.session.artifact.save', 'study.session.pause', 'study.session.resume', 'study.session.end', 'review.draft.save', 'study.branch.open', 'study.branch.return', 'study.qa.organize', 'study.question.wait', 'study.question.settle', 'study.question.release', 'review.grading', 'review.correction.ack', 'review.grade.adjust', 'review.undo', 'attempt.errorReason.set'],
  }),
  generation: Object.freeze({
    handlers: ['draft.publish.start', 'generate.weakTopics', 'focus.extract', 'generation.courseRules.extract', 'generate.suggest', 'generate.path.suggest', 'supplement', 'generate.preview', 'generate', 'case.drills', 'coverage.recover', 'draft.repair', 'retrieval.status', 'retrieval.set', 'retrieval.preview', 'retrieval.endpoint.set', 'retrieval.index.plan', 'retrieval.index.coverage', 'retrieval.index.start', 'retrieval.index.status', 'retrieval.index.cancel', 'retrieval.index.repair', 'retrieval.test'],
    mutations: [],
  }),
  audio: Object.freeze({
    handlers: ['audio.settings.get', 'audio.settings.set', 'audio.test', 'audio.preflight', 'audio.upload.start', 'audio.upload.chunk', 'audio.upload.finish', 'audio.upload.cancel', 'audio.clip.transcribe', 'audio.import', 'audio.retry', 'audio.subtitles.import', 'audio.corrections.review', 'live.start', 'live.audio', 'live.poll', 'live.get', 'live.pause', 'live.resume', 'live.retry', 'live.stop', 'live.correct', 'live.correct.background', 'live.list', 'live.archive', 'live.delete', 'live.generate', 'live.save', 'audio.usage', 'mineru.history.list', 'mineru.history.remove', 'mineru.history.clear', 'mineru.edit.read', 'mineru.edit.save', 'mineru.edit.import', 'marker.settings.get', 'marker.settings.set', 'marker.local.status', 'marker.install.plan', 'marker.install.start', 'marker.install.status', 'marker.install.cancel', 'marker.install.uninstall', 'marker.import', 'mineru.settings.get', 'mineru.settings.set', 'mineru.test', 'mineru.local.status', 'mineru.local.start', 'mineru.local.stop', 'mineru.install.plan', 'mineru.install.start', 'mineru.install.status', 'mineru.install.cancel', 'mineru.install.uninstall', 'mineru.upload.start', 'mineru.upload.chunk', 'mineru.upload.finish', 'mineru.upload.cancel', 'mineru.plan', 'mineru.import', 'mineru.retry', 'live.local.status', 'live.local.plan', 'live.local.install', 'live.local.cancel', 'live.local.select', 'live.local.uninstall', 'live.loopback.status', 'live.loopback.plan', 'live.loopback.install', 'live.loopback.cancel', 'live.loopback.uninstall'],
    mutations: [],
  }),
  notes: Object.freeze({
    handlers: ['note.daily.status', 'note.daily.generate', 'note.daily.advance', 'note.daily.cancel', 'note.daily.reconcile', 'note.material.prepare', 'note.generate', 'note.cancel', 'note.list', 'note.get', 'note.lookup', 'note.preparePublish'],
    mutations: ['note.home', 'note.create', 'note.qa.add', 'note.qa.save', 'note.save', 'note.link', 'note.delete'],
  }),
  recording: Object.freeze({
    handlers: ['capture', 'ingest.status', 'ingest'],
    mutations: ['capture.confirmed', 'ingest.start', 'ingest.stop'],
  }),
  coach: Object.freeze({
    handlers: ['coach.variants', 'card.followup.suggest', 'card.followup', 'coach.status', 'coach.profile', 'coach.nudge', 'coach.reply', 'coach.feedback', 'coach.consent', 'coach.rewrite.retry', 'coach.prepare', 'coach.debrief', 'coach.calibration.get', 'coach.calibration.analyze', 'coach.calibration.buildRequest', 'coach.mockPaper.compose'],
    mutations: ['coach.forget', 'coach.preferences', 'coach.goal', 'coach.practice', 'coach.revert', 'coach.calibration.save', 'coach.calibration.confirm'],
  }),
  workflows: Object.freeze({
    handlers: ['workflow.list', 'workflow.context', 'workflow.session.get'],
    mutations: ['workflow.save', 'workflow.delete', 'workflow.session.start', 'workflow.session.record', 'workflow.session.material', 'workflow.session.material.restore', 'workflow.session.advance', 'workflow.session.goto', 'workflow.session.status', 'workflow.session.delete', 'workflow.practice.start'],
    extraHandlers: ['workflow.teaching.start', 'workflow.teaching.estimate', 'workflow.teaching.undo', 'workflow.skeleton.generate', 'workflow.quickstart', 'workflow.rescope', 'workflow.feedback'],
  }),
  skeleton: Object.freeze({
    handlers: ['skeleton.topics', 'skeleton.lint', 'skeleton.context', 'skeleton.list', 'skeleton.get', 'skeleton.diagram.attach', 'skeleton.diagram.list', 'skeleton.diagram.get', 'skeleton.diagram.remove', 'skeleton.delete'],
    mutations: ['skeleton.save', 'skeleton.patch', 'topic.groups.save'],
  }),
  jobs: Object.freeze({
    handlers: ['study.question.prepare', 'study.question.result', 'study.question.cancel', 'job.cancel', 'job.dismiss', 'job.parallel', 'job.archive', 'job.unarchive', 'job.delete', 'job.control', 'job.output', 'job.trace', 'job.trace.export', 'job.trace.delete', 'job.message', 'job.status', 'job.live.list', 'job.wait'],
    mutations: [],
  }),
  library: Object.freeze({
    handlers: ['source.import', 'inbox', 'library.context', 'materials.pages.cards', 'materials.marks.reread', 'coverage.get', 'snapshot', 'library.revision', 'library.notifyChanged', 'ui.refresh', 'export', 'restore', 'library.restorePoints.list', 'library.restorePoints.restore', 'legacy.import', 'usage.estimate', 'usage.summary', 'source.coverage', 'source.organize.suggest', 'source.organize.jev', 'jev.levels.check', 'source.get', 'source.search', 'source.list', 'search.content', 'course.route', 'course.focusProgress', 'course.outline', 'card.place', 'course.book.open', 'course.book.rebuild', 'course.book.revision', 'course.book.save', 'book.qa.add', 'book.qa.remove', 'book.qa.list', 'course.book.block', 'course.book.suggestion', 'course.book.revert', 'course.book.rename', 'course.book.move', 'course.book.delete', 'course.book.place', 'course.book.export', 'book.toc', 'book.read', 'book.coverage', 'source.pages', 'book.write', 'book.crunch', 'course.plan', 'course.custom.preview', 'course.custom.readiness', 'course.evidence.summary', 'course.custom.fill', 'course.custom.apply', 'book.retell', 'book.crunch.mark', 'book.mock.plan', 'course.outline.qa', 'map', 'stats', 'wrongbook', 'wrongbook.recommend', 'wrongbook.detail', 'graph'],
    mutations: ['source.courses.set', 'book.mock', 'source.pin', 'source.pin.move', 'course.rename', 'course.merge', 'inbox.read', 'inbox.unread', 'source.remove', 'inbox.open'],
  }),
  authoring: Object.freeze({
    handlers: ['draft.check', 'draft.publish.plan', 'draft.similar', 'deck.import'],
    mutations: ['deck.merge', 'deck.split', 'draft.publish.quick', 'draft.publish'],
  }),
});

const MUTATION_SETS = Object.freeze(Object.fromEntries(
  Object.entries(ACTION_MANIFEST).map(([id, entry]) => [id, new Set(entry.mutations)]),
));

const bankObjectSchema = { type: 'object', additionalProperties: true };
const bankDeckInputSchema = { ...bankObjectSchema, properties: { deckId: { type: 'string' }, id: { type: 'string' } } };
const bankAppendInputSchema = {
  ...bankObjectSchema,
  properties: {
    deckId: { type: 'string' },
    cards: { type: 'array', items: bankObjectSchema },
    operationId: { type: 'string' },
    expectedVersion: { type: 'integer' },
    selection: bankObjectSchema,
  },
  required: ['deckId', 'cards', 'operationId', 'expectedVersion'],
};
const BANK_API_SCHEMAS = Object.freeze({
  list: { input: bankObjectSchema, description: 'List available destination decks and their content versions.' },
  get: { input: bankDeckInputSchema, description: 'Read a JSON deck and its optimistic content version.' },
  cards: { input: bankObjectSchema, description: 'Read card and explanation DTOs for cross-plugin links.' },
  append: { input: bankAppendInputSchema, description: 'Atomically append accepted cards once, retaining all prior progress.' },
  'deck.ensure': {
    input: { ...bankObjectSchema, properties: { course: { type: 'string' }, title: { type: 'string' }, purpose: { type: 'string', enum: ['source-qa'] } }, required: ['title', 'purpose'] },
    description: 'Find or create the one active ordinary deck of a course that is kept for a stated purpose (grounded Q&A cards). The course is written exactly as given.',
  },
  'card.answerCard.set': {
    input: { ...bankObjectSchema, properties: { deckId: { type: 'string' }, cardId: { type: 'string' }, answerCard: bankObjectSchema, basis: { type: 'string' } }, required: ['deckId', 'cardId', 'answerCard', 'basis'] },
    description: 'Save the checked answer card of a case question when the question has not changed since it was made.',
  },
  'schedule.update': {
    input: { ...bankObjectSchema, properties: { deckId: { type: 'string' }, cardId: { type: 'string' }, review: bankObjectSchema }, required: ['deckId', 'cardId', 'review'] },
    description: 'Study policy writes only a card review schedule.',
  },
});

const audioApiInputSchema = {
  type: 'object',
  additionalProperties: true,
  properties: { id: { type: 'string' }, jobId: { type: 'string' }, timeoutSeconds: { type: 'number' }, all: { type: 'boolean' } },
};
const audioApiOutputSchema = { type: 'object', additionalProperties: true };
const AUDIO_API_SCHEMAS = Object.freeze({
  results: { input: audioApiInputSchema, output: audioApiOutputSchema, description: 'Read retained audio transcripts, including standalone results without materials installed.' },
  'result.get': { input: audioApiInputSchema, output: audioApiOutputSchema, description: 'Read one independently retained transcript.' },
  jobs: { input: audioApiInputSchema, output: audioApiOutputSchema, description: 'Read only this audio context’s jobs.' },
  'job.wait': { input: audioApiInputSchema, output: audioApiOutputSchema, description: 'Wait for an audio job without requiring generation or the workbench.' },
  'job.cancel': { input: audioApiInputSchema, output: audioApiOutputSchema, description: 'Cancel this context’s own audio jobs while retaining transcription checkpoints.' },
});

/** On-demand context module loaders. `generation` loads core operations only; job-family starters load separately on demand. */
const CONTEXT_LOADERS = Object.freeze({
  system: () => import('../contexts/system/index.js'),
  bank: () => import('../contexts/bank/index.js'),
  study: () => import('../contexts/study/index.js'),
  authoring: () => import('../contexts/authoring/index.js'),
  generation: () => import('../contexts/generation/operations.js'),
  audio: () => import('../contexts/audio/index.js'),
  materials: () => import('../contexts/materials/index.js'),
  coach: () => import('../contexts/coach/index.js'),
  workflows: () => import('../contexts/workflows/index.js'),
  notes: () => import('../contexts/notes/index.js'),
  recording: () => import('../contexts/recording/index.js'),
  skeleton: () => import('../contexts/skeleton/index.js'),
  notifications: () => import('../contexts/notifications/index.js'),
  jobs: () => import('../contexts/jobs/index.js'),
  library: () => import('../contexts/library/index.js'),
  courses: () => import('../contexts/courses/index.js'),
});

const GENERATION_FAMILY_LOADERS = Object.freeze({
  selection: () => import('../contexts/generation/selection.js'),
  translation: () => import('../contexts/generation/translation-jobs.js'),
  blueprint: () => import('../contexts/generation/blueprint/start.js'),
  outline: () => import('../contexts/generation/outline/start.js'),
  book: () => import('../contexts/generation/book/start.js'),
  bookAi: () => import('../contexts/generation/book-ai/start.js'),
  answerCard: () => import('../contexts/generation/answer-card/start.js'),
  companion: () => import('../contexts/generation/companion/start.js'),
  courseOrganize: () => import('../contexts/generation/course-organize/start.js'),
});

/** Lightweight effect scope matching the Cordis `ctx.effect` contract without eagerly loading `@deepseek-ai/cordis`. */
export function createEffectScope() {
  const disposers = [];
  let disposePromise = null;
  return {
    effect(callback) {
      const cleanup = callback();
      if (typeof cleanup !== 'function') return () => {};
      if (disposePromise) {
        void Promise.resolve().then(() => cleanup()).catch(() => {});
        return () => {};
      }
      disposers.push(cleanup);
      return () => {
        const index = disposers.indexOf(cleanup);
        if (index >= 0) disposers.splice(index, 1);
      };
    },
    dispose() {
      if (!disposePromise) {
        const pending = disposers.splice(0).map(fn => Promise.resolve().then(() => fn()));
        disposePromise = Promise.allSettled(pending).then(results => {
          const rejected = results.find(item => item.status === 'rejected');
          if (rejected) throw rejected.reason;
        });
      }
      return disposePromise;
    },
  };
}

/** Lazy live session registry: synchronous Map operations stay zero-import; disk listing loads `lib/live.js` on demand. */
function createLazyLiveSessions() {
  const registry = new Map();
  let backingPromise = null;
  const loadBacking = () => {
    if (!backingPromise) {
      backingPromise = import('../live.js').then(({ createLiveRegistry }) => createLiveRegistry(registry), error => {
        backingPromise = null;
        throw error;
      });
    }
    return backingPromise;
  };
  return Object.freeze({
    ...createLiveSessionMap(registry),
    listSaved: async root => (await loadBacking()).listSaved(root),
  });
}

// The job kinds each context runs on the unified runtime, registered lazily so none of the 22 job modules load at cold boot.
const managedLazyDefinitions = (runtime, loadJob) => ({
  audio: {
    'audio-import': () => loadJob('audio-import', async () => (await import('../contexts/audio/jobs/single-import.js')).singleAudioDefinition),
    'audio-batch': () => loadJob('audio-batch', async () => (await import('../contexts/audio/jobs/batch-import.js')).batchAudioDefinition),
    'audio-subtitles': () => loadJob('audio-subtitles', async () => (await import('../contexts/audio/jobs/subtitles.js')).subtitlesDefinition),
    'marker-install': () => loadJob('marker-install', async () => (await import('../contexts/audio/install/marker-install-job.js')).markerInstallDefinition),
    'mineru-install': () => loadJob('mineru-install', async () => (await import('../contexts/audio/install/mineru-install-job.js')).mineruInstallDefinition),
    'audio-review': () => loadJob('audio-review', async () => (await import('../contexts/audio/jobs/review.js')).reviewDefinition),
    'audio-live-correction': () => loadJob('audio-live-correction', async () => (await import('../contexts/audio/jobs/live-correction.js')).liveCorrectionDefinition),
    'pdf-convert': () => loadJob('pdf-convert', async () => (await import('../contexts/audio/pdf/pdf-convert-job.js')).pdfConvertDefinition),
    'audio-live-save': () => loadJob('audio-live-save', async () => (await import('../contexts/audio/jobs/live-save.js')).liveSaveDefinition),
  },
  coach: {
    'coach-prep': () => loadJob('coach-prep', async () => (await import('../contexts/coach/jobs/coach-prep.js')).coachPrepDefinition),
  },
  generation: {
    generation: () => loadJob('generation', async () => (await import('../contexts/generation/jobs/generation.js')).generationDefinition),
    supplement: () => loadJob('supplement', async () => (await import('../contexts/generation/jobs/generation.js')).supplementDefinition),
    'draft-repair': () => loadJob('draft-repair', async () => (await import('../contexts/generation/jobs/generation.js')).repairDefinition),
    'draft-publish': () => loadJob('draft-publish', async () => (await import('../contexts/generation/jobs/generation.js')).publishDefinition),
    translation: () => loadJob('translation', async () => (await import('../contexts/generation/translation/jobs/translation.js')).translationDefinition),
    'retrieval-index': () => loadJob('retrieval-index', async () => (await import('../contexts/generation/retrieval/jobs/retrieval-index.js')).retrievalIndexDefinition),
    'exam-blueprint-build': () => loadJob('exam-blueprint-build', async () => (await import('../contexts/generation/blueprint/jobs/exam-blueprint-build.js')).examBlueprintDefinition),
    'course-outline-build': () => loadJob('course-outline-build', async () => (await import('../contexts/generation/outline/jobs/course-outline-build.js')).courseOutlineDefinition),
    'course-book-build': () => loadJob('course-book-build', async () => (await import('../contexts/generation/book/jobs/course-book-build.js')).courseBookDefinition),
    'course-book-ai': () => loadJob('course-book-ai', async () => (await import('../contexts/generation/book-ai/jobs/course-book-ai.js')).courseBookAiDefinition),
    'case-answer-card': () => loadJob('case-answer-card', async () => (await import('../contexts/generation/answer-card/jobs/case-answer-card.js')).answerCardDefinition),
    'companion-lesson-build': () => loadJob('companion-lesson-build', async () => (await import('../contexts/generation/companion/jobs/companion-lesson-build.js')).companionLessonDefinition),
    'course-organize': () => loadJob('course-organize', async () => (await import('../contexts/generation/course-organize/jobs/course-organize.js')).courseOrganizeDefinition),
  },
  notes: {
    'daily-recap': () => loadJob('daily-recap', async () => (await import('../contexts/notes/jobs/daily-recap.js')).createDailyRecapDefinition({
      sendLetter: letter => runtime.invoke('notes.v1', 'note.daily.letter', { letter }),
    })),
    'note-generate': () => loadJob('note-generate', async () => (await import('../contexts/notes/jobs/note-generate.js')).noteGenerateDefinition),
  },
  study: {
    assist: () => loadJob('assist', async () => (await import('../contexts/study/jobs/assist.js')).assistDefinition),
  },
  workflows: {
    'workflow-teaching': () => loadJob('workflow-teaching', async () => (await import('../contexts/workflows/jobs/teaching.js')).teachingDefinition),
    'workflow-skeleton': () => loadJob('workflow-skeleton', async () => (await import('../contexts/workflows/jobs/skeleton.js')).skeletonDefinition),
  },
});

export const fullContextIds = Object.freeze(Object.keys(fields));
const whole = new Set(['teaching', 'coach', 'feedback', 'prepared', 'inbox', 'skeletons', 'topicGroups', 'notes']);
const scalarDefaults = { settings: settingsDefaults, focus: undefined, learner: undefined, ingest: undefined, csdnHome: '' };
const defaultFor = field => Object.hasOwn(scalarDefaults, field) ? structuredClone(scalarDefaults[field]) : [];
const descriptors = Object.fromEntries(fullContextIds.map(id => [id, fields[id].filter(field => !Object.hasOwn(scalarDefaults, field)).map(name =>
  ({ name, mode: name === 'attempts' ? 'chunk' : whole.has(name) ? 'whole' : 'item', ...(name === 'attempts' ? { chunkSize: 1000 } : {}) }))]));

const actionWrites = (id, action) => action === 'review.undo' ? ['runs', 'decks', 'attempts'] : writesFor(id, action);
const roundMs = value => Math.round(value * 1000) / 1000;

/** Registration owns plumbing; domains receive named snapshot, model, work and transaction ports. */
export function createBuiltinEnvironment(root, runtime) {
  const work = runtime.work, owner = Symbol('runtime work owner');
  const sessions = createLazyLiveSessions(), rawBackup = runtime.backupPort();

  // Structured cold-start / lazy-load telemetry (monotonic performance.now(), zero PII).
  const telemetry = {
    installMs: 0,
    contextsLoaded: [],
    jobsLoaded: [],
    contextLoadMs: {},
    totalLazyLoadMs: 0,
  };
  runtime.setLazyTelemetry?.(() => ({
    installMs: roundMs(telemetry.installMs),
    contextsLoaded: telemetry.contextsLoaded.slice(),
    jobsLoaded: telemetry.jobsLoaded.slice(),
    contextLoadMs: { ...telemetry.contextLoadMs },
    totalLazyLoadMs: roundMs(telemetry.totalLazyLoadMs),
  }));

  const loadedContexts = new Map();
  const contextPromises = new Map();
  const generationFamilies = new Map();
  const generationFamilyPromises = new Map();

  function loadContext(id) {
    if (!CONTEXT_LOADERS[id]) return Promise.resolve(null);
    if (loadedContexts.has(id)) return Promise.resolve(loadedContexts.get(id));
    if (contextPromises.has(id)) return contextPromises.get(id);
    const started = performance.now();
    const pending = CONTEXT_LOADERS[id]().then(mod => {
      const elapsed = roundMs(performance.now() - started);
      loadedContexts.set(id, mod);
      if (!telemetry.contextsLoaded.includes(id)) telemetry.contextsLoaded.push(id);
      telemetry.contextLoadMs[id] = roundMs((telemetry.contextLoadMs[id] || 0) + elapsed);
      telemetry.totalLazyLoadMs += elapsed;
      return mod;
    }, error => {
      contextPromises.delete(id);
      throw error;
    });
    contextPromises.set(id, pending);
    return pending;
  }

  function loadGenerationFamily(family) {
    if (generationFamilies.has(family)) return Promise.resolve(generationFamilies.get(family));
    if (generationFamilyPromises.has(family)) return generationFamilyPromises.get(family);
    const started = performance.now();
    const pending = GENERATION_FAMILY_LOADERS[family]().then(mod => {
      const elapsed = roundMs(performance.now() - started);
      generationFamilies.set(family, mod);
      if (!telemetry.contextsLoaded.includes('generation')) telemetry.contextsLoaded.push('generation');
      telemetry.contextLoadMs.generation = roundMs((telemetry.contextLoadMs.generation || 0) + elapsed);
      telemetry.totalLazyLoadMs += elapsed;
      return mod;
    }, error => {
      generationFamilyPromises.delete(family);
      throw error;
    });
    generationFamilyPromises.set(family, pending);
    return pending;
  }

  async function loadJob(kind, loader) {
    const started = performance.now();
    const definition = await loader();
    const elapsed = roundMs(performance.now() - started);
    if (!telemetry.jobsLoaded.includes(kind)) telemetry.jobsLoaded.push(kind);
    telemetry.totalLazyLoadMs += elapsed;
    return definition;
  }

  // Lazy cached runtime helper loaders (deduplicated, error-safe so transient failures never poison retries).
  const helperCache = new Map();
  const helperPromises = new Map();
  function loadHelper(key, loader) {
    if (helperCache.has(key)) return Promise.resolve(helperCache.get(key));
    if (helperPromises.has(key)) return helperPromises.get(key);
    const pending = loader().then(value => {
      helperCache.set(key, value);
      return value;
    }, error => {
      helperPromises.delete(key);
      throw error;
    });
    helperPromises.set(key, pending);
    return pending;
  }

  let instantInstance = null;
  let jobServicesInstance = null;
  let uploadsInstance = null;
  let bankApiOps = null;
  let audioApiOps = null;

  const ensureInstant = () => loadHelper('instant', async () => {
    const { createInstant } = await import('./instant.js');
    instantInstance = createInstant();
    return instantInstance;
  });
  const ensureJobsRuntime = () => loadHelper('jobsRuntime', async () => {
    const mod = await import('./jobs.js');
    jobServicesInstance = mod.createJobServices(work);
    return { ...mod, jobServices: jobServicesInstance };
  });
  const ensureJobNotice = () => loadHelper('jobNotice', () => import('./job-notice.js'));
  const ensureJobCalls = () => loadHelper('jobCalls', () => import('../job-calls.js'));
  const ensureWriteScope = () => loadHelper('writeScope', () => import('./write-scope.js'));
  const ensureUploads = () => loadHelper('uploads', async () => {
    const { createUploadRegistry } = await import('../audio-upload.js');
    uploadsInstance = createUploadRegistry();
    runtime.uploads = uploadsInstance;
    return uploadsInstance;
  });
  const ensureCalibration = () => loadHelper('calibration', () => import('../estimate-calibration.js'));
  const ensureSessionReply = () => loadHelper('sessionReply', () => import('../session-reply.js'));
  const ensureRetrievalPort = () => loadHelper('retrievalPort', () => import('../contexts/generation/retrieval/runtime-port.js'));
  const ensureWorkflowHelpers = () => loadHelper('workflows', async () => {
    const [skeleton, teaching, guide] = await Promise.all([
      import('../workflow-skeleton.js'),
      import('../workflow-teaching.js'),
      import('../workflow-guide.js'),
    ]);
    return {
      createWorkflowSkeleton: skeleton.createWorkflowSkeleton,
      createWorkflowTeaching: teaching.createWorkflowTeaching,
      createWorkflowGuide: guide.createWorkflowGuide,
    };
  });
  const ensureCompanionOps = () => loadHelper('companionOps', () => import('../companion/companion-operations.js'));
  const ensureOralService = () => loadHelper('oralService', () => import('../oral-exam-service.js'));
  const ensureAssistContent = () => loadHelper('assistContent', () => import('../assist-content.js'));
  const ensureAssistJob = () => loadHelper('assistJob', () => import('../contexts/study/jobs/run-assist.js'));
  const ensureActiveAttempts = () => loadHelper('activeAttempts', () => import('../contexts/study/active-attempts.js'));
  const ensureCoachStatusView = () => loadHelper('coachStatusView', () => import('../contexts/coach/status-view.js'));
  const preflight = createRecoveryPreflight({ root, readStamp: () => rawBackup.stamp(), isLoaded: ctxId => loadedContexts.has(ctxId) });
  const ensureInbox = () => loadHelper('inbox', () => import('../inbox.js'));
  const ensurePrereq = () => loadHelper('prereq', () => import('../prereq.js'));
  const ensureSourcesIngestHelpers = () => loadHelper('sourcesIngest', async () => {
    const [archive, list] = await Promise.all([
      import('../source-archive.js'),
      import('../exam-point-list.js'),
    ]);
    return {
      archiveSources: archive.archiveSources,
      isCourseInventorySource: list.isCourseInventorySource,
      isLibraryListSource: list.isLibraryListSource,
    };
  });
  const ensureBookAiHelpers = () => loadHelper('bookAi', async () => {
    const [ai, writer, history] = await Promise.all([
      import('../course-book-ai.js'),
      import('../course-book-writer.js'),
      import('../course-book-history.js'),
    ]);
    return {
      writeAiBlock: ai.writeAiBlock,
      bookQueue: writer.bookQueue,
      pushHistory: history.pushHistory,
    };
  });
  const ensureAskHelpers = () => loadHelper('askHelpers', async () => {
    const [coursesMod, factsMod] = await Promise.all([
      import('../source-courses.js'),
      import('../learner-facts.js'),
    ]);
    return {
      sourcesWithCourses: coursesMod.sourcesWithCourses,
      learnerFacts: factsMod.learnerFacts,
    };
  });

  const definitions = managedLazyDefinitions(runtime, loadJob);
  const backup = Object.freeze({
    ...rawBackup,
    inspect: async () => {
      const entry = await rawBackup.inspect();
      if (!entry?.state?.attempts?.length) return entry;
      const { withAttemptHistory } = await ensureActiveAttempts();
      return { ...entry, state: withAttemptHistory(entry.state) };
    },
  });
  const routes = new Map();
  // Optional post-write composition keeps study independent of the notes plugin.
  const recapAfter = async (action, args, value, context) => {
    if (!has(context, 'notes')) return value;
    if (['course.rename', 'course.merge'].includes(action)) {
      await runtime.invoke('notes.v1', 'note.daily.reconcile', {}, context.services).catch(() => {});
      return value;
    }
    if (!['review.answer', 'review.undo', 'review.move', 'review.skip', 'review.end', 'exam.submit', 'card.grade', 'card.review.batch', 'oral.submit', 'oral.assess'].includes(action)) return value;
    const runId = args.runId || value?.runId;
    const final = ['review.end', 'exam.submit', 'oral.submit', 'oral.assess'].includes(action) || value?.complete === true ||
      (action === 'card.grade' && !!runId);
    // Calling the optional composer entry is safe after the study transaction has committed.
    await runtime.invoke('notes.v1', 'note.daily.advance', { ...(runId ? { runId } : {}), final }, context.services).catch(() => {});
    return value;
  };
  // What the study model uses is tallied per day and feature in the library (WP27).
  const ledger = usageLedger(root);
  runtime.liveSessions = sessions;
  runtime.uploads = null;
  const has = (context, id) => context.hasContext(id);
  const extraDependencies = { generation: ['authoring'], audio: ['generation'], jobs: ['audio', 'generation'], library: ['coach', 'jobs'] };
  const readFields = id => [...new Set(reads[id].flatMap(domain => fields[domain]))];
  // One frozen template per context: ports clone it when they read or write, so it is never handed out for mutation.
  const defaultTemplates = new Map();
  const defaultsFor = id => {
    if (!defaultTemplates.has(id)) defaultTemplates.set(id, Object.freeze(Object.fromEntries(readFields(id).map(field => [field, defaultFor(field)]))));
    return defaultTemplates.get(id);
  };
  const participantsFor = id => reads[id].filter(domain => domain !== id).map(domain => `${domain}.state`);
  const workFields = {
    bank: [], study: ['translateInflight', 'termsInflight'], authoring: ['jobs', 'generationControllers'],
    materials: ['jobs', 'queues', 'settled', 'generationControllers', 'jobControls', 'jobOutputs'],
    generation: ['jobs', 'queues', 'settled', 'generationControllers', 'generationMessengers', 'selectionActive', 'jobControls', 'jobOutputs'],
    audio: ['jobs', 'queues', 'settled', 'retryable', 'generationControllers', 'generationMessengers', 'audioGate', 'recoveredBatches', 'jobControls', 'jobOutputs'],
    coach: ['coachInflight', 'coachReplyInflight', 'followupInflight', 'suggestionInflight', 'coachTasks', 'coachQueues', 'rewriteSlots', 'prepPending'],
    workflows: ['workflowTeachingJobs', 'workflowSkeletonJobs', 'workflowModelCalls'], notes: ['noteJobs'],
    recording: ['captureQueues'], jobs: ['jobs', 'settled', 'generationMessengers', 'generationControllers', 'jobControls', 'jobOutputs'], library: ['jobs'],
  };
  const jobMethods = {
    coach: ['pruneJobs'], bank: ['assertDraftWritable'], materials: ['activeJob', 'pruneJobs', 'publicJob'], generation: ['activeJob', 'pruneJobs'], audio: ['activeJob', 'publicJob', 'dropRetry', 'pruneJobs'],
    authoring: ['activeJob', 'checkSupplementPublication'], jobs: ['activeJob', 'publicJob', 'dropRetry', 'forgetRetry', 'snapshotJob'], library: ['activeJob', 'publicJob', 'snapshotJob'],
  };

  const domainWork = id => {
    const jobsRuntime = helperCache.get('jobsRuntime');
    const jobCalls = helperCache.get('jobCalls');
    return Object.freeze(Object.fromEntries((workFields[id] || []).map(name => [name,
      id === 'library' && name === 'jobs'
        ? Object.freeze({ values: () => [...work.jobs.values()].filter(job => !job.root || job.root === root).map(job => jobsRuntime.cloneJobForLibrary(job, jobCalls.observeJob)).values() })
        : work[name]])));
  };

  /** Preload everything `basePortsSync` and `tableSync` need for `id` (plus any granted mutation targets). */
  async function ensurePortsReady(id, action, context, { loadOwnerContext = true } = {}) {
    const pending = [ensureInstant(), ensureJobsRuntime(), ensureJobNotice(), ensureJobCalls()];
    if (loadOwnerContext) pending.push(loadContext(id));
    if (needsUploads(id, action)) pending.push(ensureUploads());
    if (id === 'generation' || id === 'library') pending.push(ensureCalibration());
    if (id === 'generation') pending.push(ensureRetrievalPort());
    if (id === 'jobs') pending.push(ensureSessionReply());
    if (id === 'workflows') pending.push(ensureWorkflowHelpers());
    if (context) {
      for (const targetId of mutationTargetsFor(id, action, target => has(context, target), { actionWrites, mutationSets: MUTATION_SETS })) {
        pending.push(loadContext(targetId));
        if (targetId === 'audio') pending.push(ensureUploads());
        if (targetId === 'generation' || targetId === 'library') pending.push(ensureCalibration());
        if (targetId === 'workflows') pending.push(ensureWorkflowHelpers());
      }
    }
    await Promise.all(pending);
  }

  /** The review of a publication asked outside a Job (the learner or an agent calls `draft.publish` itself) is an instant request: one lease, the usage booked once. A Job's own review (it names
   * its Job, or brings the gateway's `ask`) keeps the model of its action: the gateway behind `generationPublish`, the ledger-only path before it. */
  const authoringPorts = (ports, action, args, context) => {
    const { supplementPublication } = helperCache.get('jobsRuntime');
    const jobOwned = args.publishJobId || args[supplementPublication] || typeof args.ask === 'function';
    if (action !== 'draft.publish' || jobOwned) return ports;
    return { ...ports, complete: instantInstance.models(context.services, { ledger, feature: featureOf('authoring', 'draft.publish'), action: 'draft.publish.review', workOwner: context.services.workOwner || owner }).complete };
  };

  const basePortsSync = (id, action, context) => {
    const { createJobNotifier } = helperCache.get('jobNotice');
    const state = createStatePort(root, context, { reads: reads[id].map(domain => `${domain}.v1`),
      writes: actionWrites(id, action), participants: participantsFor(id), defaults: defaultsFor(id) }, id === 'library' ? backup : undefined);
    const models = instantInstance.models(context.services, { ledger, feature: featureOf(id, action), action, workOwner: context.services.workOwner || owner });
    const call = (target, args = {}) => {
      const route = routes.get(target);
      if (!route) throw new Error(`Capability unavailable: ${target}`);
      return context.invoke(route.api, route.operation, args);
    };
    const mutate = (target, stateArg, args = {}) => {
      const route = routes.get(target);
      if (!route) throw new Error(`Capability unavailable: ${target}`);
      return context.mutate(route.api, route.operation, stateArg, args);
    };
    const scopedWork = id === 'audio' && context.services.audioGate
      ? Object.freeze({ ...domainWork(id), audioGate: context.services.audioGate }) : domainWork(id);
    const scopedJobs = Object.freeze(Object.fromEntries((jobMethods[id] || []).map(name => [name, jobServicesInstance[name]])));
    const workOwner = context.services.workOwner || owner;
    const worker = { store: state, ...models, workOwner };
    const ports = { state, ...models, worker, work: scopedWork, jobServices: scopedJobs, call, workOwner, announceJob: createJobNotifier(models.notify),
      ports: { mutate, hasMaterials: () => has(context, 'materials') } };
    if (id === 'audio') {
      const audioMod = loadedContexts.get('audio');
      worker.runtimeJobs = context.jobs;
      worker.runtimePilot = context.services.runtimePilot;
      worker.runtimeBinding = () => { const background = basePortsSync(id, action, context.background()); return { worker: background.worker, work: background.work }; };
      worker.providerResources = context.services.providerResources?.scoped(workOwner, 'audio.v1');
      if (worker.providerResources?.enabled && ['audio.test', 'audio.subtitles.import', 'audio.corrections.review',
        'live.start', 'live.audio', 'live.resume', 'live.retry', 'live.correct', 'live.correct.background', 'live.generate', 'live.save'].includes(action))
        throw Object.assign(new Error('Shared provider quota is not verified for this audio path'), { code: 'capability-unverified' });
      Object.assign(worker, { sessions, uploads: uploadsInstance });
      // PDF conversion saves its merged result through the ordinary document import of the materials context.
      worker.documents = has(context, 'materials') ? Object.freeze({ import: args => context.invoke('materials.v1', 'document.import', args), attachOriginal: args => context.invoke('materials.v1', 'original.attach', args) }) : null;
      const publishSources = async (records, { assertCurrent } = {}) => {
        await context.state.update(st => {
          assertCurrent?.();
          for (const record of records) if (!st.audioResults.some(item => item.id === record.id)) st.audioResults.push(structuredClone(record));
        });
        assertCurrent?.();
        if (has(context, 'materials')) await context.invoke('materials.v1', 'sources.ingest', { sources: records });
      };
      publishSources.supportsAttemptGuard = true;
      worker.audioStore = Object.freeze({ root, publishSources, update: state.update, read: async () => {
        const snapshot = await state.read();
        if (!has(context, 'materials')) snapshot.sources = snapshot.audioResults;
        return snapshot;
      } });
      const audioServices = audioMod.createAudioWorker(worker, scopedWork, scopedJobs);
      Object.assign(ports, { audioServices, audioStore: worker.audioStore, audioSettings: worker.audioSettings, announceJob: worker.announceJob });
    }
    if (id === 'generation') {
      ports.runtime = Object.freeze({ jobs: context.jobs, pilot: context.services.runtimePilot,
        sharedQuota: !!context.services.providerResources?.enabled, feature: featureOf(id, action) });
      if (has(context, 'materials')) {
        ports.publishLiveExcerpt = (record) => context.invoke('materials.v1', 'sources.ingest', { sources: [record] });
        ports.readDocumentBytes = (documentId, revision) => context.invoke('materials.v1', 'document.bytes', { documentId, ...(revision ? { revision } : {}) });
        ports.applyVisualSlides = (payload) => context.invoke('materials.v1', 'document.applyVisualSlides', payload);
      }
      ports.supportsImages = async route => {
        if (typeof context.services.supportsImages === 'function') return context.services.supportsImages(route);
        if (typeof context.services.supportsImages === 'boolean') return context.services.supportsImages;
        const host = context.services.jobModelHost;
        const resolved = route || (typeof host?.route === 'function' ? host.route() : host?.route);
        if (!host?.ctx || !resolved) return undefined;
        return hostModelTakesImages(host.ctx, resolved);
      };
      if (typeof context.services.renderSlide === 'function') ports.renderSlide = context.services.renderSlide;
    }
    // Whether the host offers a model a run chose for itself (lib/job-model.js): the provider check of the host's own registry, nothing more of the host.
    if (id === 'generation') ports.offersModel = route => hostOffersModel(context.services.jobModelHost?.ctx, route);
    if (id === 'generation' || id === 'library') {
      const { calibrationModel } = helperCache.get('calibration');
      ports.currentModel = () => {
        if (context.services.model !== undefined) return calibrationModel(context.services.model);
        const route = context.services.jobModelHost?.route;
        return calibrationModel(typeof route === 'function' ? route() : route);
      };
    }
    if (id === 'notes') {
      // A daily recap generation runs as a Job (runtime.pilot.dailyRecap); the Job carries on in the background, not tied to this request.
      Object.assign(worker, { runtimeJobs: context.jobs, runtimePilot: context.services.runtimePilot,
        runtimeBinding: () => ({ worker: basePortsSync(id, action, context.background()).worker }) });
    }
    if (id === 'coach') {
      const coachMod = loadedContexts.get('coach');
      // A batch of variants runs as a Job (runtime.pilot.coach); its model is the gateway's light lane, which books the usage.
      Object.assign(worker, { runtimeJobs: context.jobs, runtimePilot: context.services.runtimePilot, pruneJobs: scopedJobs.pruneJobs,
        runtimeBinding: () => ({ worker: basePortsSync(id, action, context.background()).worker }) });
      Object.assign(ports, coachMod.createCoachWorker(worker, scopedWork));
    }
    // jobs: the final reply of a finished DSH sub-agent, read from its session on demand; never throws, null when the session cannot be read.
    if (id === 'jobs') ports.runtimeJobs = context.runtimeJobs;
    if (id === 'generation') {
      const { retrievalRuntimePort } = helperCache.get('retrievalPort');
      ports.retrievalRuntime = retrievalRuntimePort(context, () => basePortsSync(id, action, context.background()));
    }
    if (id === 'jobs') {
      const { readSessionReply } = helperCache.get('sessionReply');
      ports.sessions = Object.freeze({ lastReply: (childId, options) => readSessionReply(models.sessionQuery, childId, options) });
    }
    if (id === 'workflows') {
      const { createWorkflowSkeleton, createWorkflowTeaching, createWorkflowGuide } = helperCache.get('workflows');
      const outline = createWorkflowSkeleton(worker, scopedWork);
      const teaching = createWorkflowTeaching(worker, scopedWork, outline);
      const guide = createWorkflowGuide(worker, scopedWork, { ...outline, ...teaching });
      Object.assign(ports, teaching, { workflowHandlers: { ...teaching.workflowTeachingHandlers, ...outline.workflowSkeletonHandlers, ...guide.workflowGuideHandlers } });
      // A teaching and a skeleton run as Jobs (runtime.pilot.workflow); a Job carries on in the background, not tied to this request.
      ports.workflowRuns = { teaching: teaching.runTeaching, skeleton: outline.runSkeleton };
      Object.assign(worker, { runtimeJobs: context.jobs, runtimePilot: context.services.runtimePilot,
        runtimeBinding: () => ({ runs: basePortsSync(id, action, context.background()).workflowRuns }) });
    }
    if (id === 'courses') {
      // 学法 progress & gate (#775 / #1508-8) read attempts and learner solutionExposures when installed, without adding reverse courses dependencies.
      ports.readAttempts = async () => (has(context, 'study')
        ? (await runtime.invoke('study.v1', 'state.read', { fields: ['attempts'], shared: true }, context.services)).attempts
        : []);
      ports.readLearner = async () => (has(context, 'learner')
        ? (await runtime.invoke('learner.v1', 'state.read', { fields: ['learner'], shared: true }, context.services)).learner
        : null);
    }
    if (id === 'system') ports.uploads = uploadsInstance;
    if (id === 'library') {
      ports.usage = ledger;
      ports.uploads = uploadsInstance;
      // What the instant requests waited for, counted in memory by the entry that makes them (lib/runtime/instant.js); the usage panel may show it.
      ports.instantStats = instantInstance.stats;
      ports.coachActivity = async () => has(context, 'coach') ? context.invoke('coach.v1', 'coach.activity') : [[], 0];
      ports.coachStatus = async () => has(context, 'coach') ? context.invoke('coach.v1', 'coach.status') : { enabled: false, ready: 0, tasks: [] };
      ports.attachments = {
        export: (documents, options) => context.invoke('materials.v1', 'attachments.export', options ? { documents, ...options } : { documents }),
        exportFigures: options => context.invoke('materials.v1', 'attachments.export', { mode: 'figures', ...(options || {}) }),
        import: (attachments, options) => context.invoke('materials.v1', 'attachments.import', options ? { attachments, ...options } : { attachments }),
        importFigures: figureAttachments => context.invoke('materials.v1', 'attachments.import', { mode: 'figures', attachments: figureAttachments }),
        prune: documents => context.invoke('materials.v1', 'attachments.prune', { documents }),
      };
    }
    return ports;
  };

  const tableSync = (id, action, context) => {
    const runContext = id === 'materials' && ['source.folder.classify', 'source.organize.start'].includes(action) ? context.background() : context;
    const ports = basePortsSync(id, action, runContext);
    if (id === 'materials') {
      const { failStep } = helperCache.get('jobCalls');
      ports.failStep = failStep;
      ports.jevOrganizeHook = async opts => (await loadContext('library')).createJevOrganizeHook({ seam: runContext.services.jev, ...opts });
      ports.readFullState = async () => {
        const full = { ...(await ports.state.read()) };
        for (const [domain, domainFields] of [['courses', ['courses']], ['bank', ['decks', 'drafts']]]) {
          if (has(runContext, domain)) {
            Object.assign(full, await runtime.invoke(`${domain}.v1`, 'state.read', { fields: domainFields, shared: true }, runContext.services));
          }
        }
        return full;
      };
    }
    const mod = loadedContexts.get(id);
    const operations = mod?.createOperations?.(ports) || { handlers: {}, mutations: {} };
    if (id === 'workflows') Object.assign(operations.handlers, ports.workflowHandlers);
    return { ports, ...operations };
  };

  return { install(id) {
    if (!Object.hasOwn(fields, id)) throw new Error(`Unknown built-in context: ${id}`);
    const installStarted = performance.now();
    const manifest = ACTION_MANIFEST[id] || { handlers: [], mutations: [] };
    const actions = [...manifest.handlers, ...manifest.mutations, ...(manifest.extraHandlers || [])];
    if (id === 'study') actions.push(...['active', 'start', 'get', 'report', 'answer', 'next', 'followup', 'submit', 'assess'].map(name => `oral.${name}`), 'assist.commit');
    if (id === 'coach') actions.push('coach.activity', 'coach.idle', 'coach.flush', 'coach.queue');
    const dependencies = [...new Set([...reads[id].filter(domain => domain !== id), ...Object.keys(actionGrants[id] || {}), ...(extraDependencies[id] || [])])].map(domain => `${domain}.v1`);
    const grants = Object.fromEntries(dependencies.map(api => [api, ['state.read', ...(actionGrants[id]?.[api.replace('.v1', '')] || [])]]));
    const descriptor = { id, version: 1, fields: fields[id], collections: descriptors[id], dependencies, grants, defaults: defaultsFor(id), readFields: readFields(id),
      writes: Object.fromEntries(actions.map(action => [action, actionWrites(id, action)])),
      transactions: Object.fromEntries(actions.map(action => [action, participantsFor(id)])),
      aliases: Object.fromEntries(actions.filter(action => !action.startsWith('assist.')).map(action => [action, action])),
      // Keep one committed view for attempt history and its timing evidence. Copy only the fields a private reader requested.
      operations: { 'state.read': { ownsResult: true, execute: async (args, context) => {
        const requested = args?.fields;
        const needsAttempts = id === 'study' && (!Array.isArray(requested) || requested.includes('attempts'));
        if (!needsAttempts) return args?.shared ? context.state.view(requested) : context.state.read(requested);
        const includeRuns = Array.isArray(requested) && !requested.includes('runs');
        const snap = await context.state.view(includeRuns ? [...requested, 'runs'] : requested);
        const projected = snap?.attempts?.length ? (await ensureActiveAttempts()).withAttemptHistory(snap) : snap;
        if (includeRuns) delete projected.runs;
        return args?.shared ? projected : structuredClone(projected);
      } } },
      mutate(action, state, args, context) {
        const operations = tableSync(id, action, context), mutation = operations.mutations[action];
        if (!mutation) throw new Error(`Mutation unavailable: ${id}.v1.${action}`);
        return mutation(state, args, operations.ports.ports);
      } };
    for (const action of actions) {
      // The review book's write actions and source.courses.set (which materials registers too) carry their input schemas (study_capabilities shows them; lib/contexts/library/book-schemas.js).
      const actionSchema = id === 'library' || id === 'materials' ? (bookActionSchemas[action] || sourceFolderSchemas[action]) : undefined;
      descriptor.operations[action] = { ...actionSchema, ...(id === 'library' && action === 'snapshot' ? { ownsResult: true } : {}), execute: async (args, context) => {
        if (id === 'coach' && (action === 'coach.activity' || action === 'coach.status')) {
          const statusView = await ensureCoachStatusView(), workOwner = context.services.workOwner || owner;
          if (action === 'coach.activity') return statusView.coachActivityOf({ root, workOwner, coachTasks: work.coachTasks, prepPending: work.prepPending });
          const state = createStatePort(root, context, { reads: reads[id].map(domain => `${domain}.v1`), writes: [], participants: participantsFor(id), defaults: defaultsFor(id) });
          const enabled = Boolean(context.services.coach) && Boolean(context.services.light || context.services.completeLight || context.services.complete);
          return statusView.coachStatusOf(await state.view(statusView.COACH_STATUS_FIELDS), { root, workOwner, enabled, coachTasks: work.coachTasks, prepPending: work.prepPending });
        }
        await ensurePortsReady(id, action, context);
        const operations = tableSync(id, action, context), ports = operations.ports;
        const jobServices = jobServicesInstance;
        if (id === 'bank' && ['draft.save', 'draft.delete'].includes(action)) ports.jobServices.assertDraftWritable(root, action === 'draft.save' ? args.deck?.id : args.id, args.publishJobId);
        if (id === 'authoring') args = await loadedContexts.get('authoring').preparePublication(action, args, authoringPorts(ports, action, args, context));
        if (action === 'deck.remove' && [...work.jobs.values()].some(job => jobServices.activeJob(job) &&
          (job.deckId === args.id || job.mergeTargetId === args.id)))
          throw new Error('这个题组正在用于后台任务，请等待或取消任务后再删除');
        if (id === 'library' && action === 'source.remove') {
          if (!has(context, 'bank') || !has(context, 'study')) throw new Error('删除资料前请启用题库和学习组件，以检查已保存题目与学习记录的引用');
          const ids = new Set(args.sourceIds || [args.id]);
          if ([...work.jobs.values()].some(job => jobServices.activeJob(job) && job.sourceIds?.some(sourceId => ids.has(sourceId)))) throw new Error('这份资料正在用于出题，请等待或取消生成任务后再删除');
        }
        if (id === 'audio' && ['audio.import', 'audio.retry'].includes(action)) await ports.audioServices.recoverAudioBatches(ports.worker);
        if ((id === 'library' && action === 'snapshot') || id === 'jobs') {
          const again = action === 'job.control' && ['resume', 'retry'].includes(args.action);
          const readInbox = has(context, 'notifications') ? async () => (await context.readSnapshot(['notifications.v1'], ['inbox'], true))[0]?.inbox : undefined;
          const readDrafts = has(context, 'bank') ? async () => (await context.readSnapshot(['bank.v1'], ['drafts'], true))[0]?.drafts : undefined;
          const [needAudio, needGen] = await Promise.all([
            has(context, 'audio') ? preflight.shouldRecoverAudio({ again, readInbox }) : false,
            has(context, 'generation') ? preflight.shouldRecoverGeneration({ readDrafts }) : false,
          ]);
          if (needAudio) await context.invoke('audio.v1', 'recover', { again });
          if (needGen) await context.invoke('generation.v1', 'coverage.recover').catch(() => {});
        }
        if (action.startsWith('oral.')) {
          const { oralAction } = await ensureOralService();
          return recapAfter(action, args, await oralAction(ports.worker, action, args), context);
        }
        if (action === 'assist.commit') {
          const [{ commitAssist }, { writeScopeFor }] = await Promise.all([ensureAssistContent(), ensureWriteScope()]);
          return recapAfter(args.mode === 'grade' ? 'card.grade' : action, args,
            await ports.state.update(state => commitAssist(state, args, Object.fromEntries(['card.update', 'card.link', 'card.followup.add', 'course.terms.attach'].map(name => [name, (st, a) => ports.ports.mutate(name, st, a)]))),
              writeScopeFor(action, args)), context);
        }
        if (action === 'coach.idle') return ports.coachIdle();
        if (action === 'coach.flush') return ports.flushPrep();
        if (action === 'coach.queue') return ports.queuePrep(args);
        if (action === 'settings' && !Object.keys(args).length) return (await context.state.read()).settings;
        if (operations.mutations[action]) {
          const [{ writeScopeFor }, materialsMod] = await Promise.all([
            ensureWriteScope(),
            id === 'library' && action === 'source.remove' ? loadContext('materials') : Promise.resolve(null),
          ]);
          let changed = writeScopeFor(action, args);
          if (['review.move', 'review.reveal', 'review.skip', 'review.answer', 'review.undo', 'review.draft.save', 'review.grading', 'review.correction.ack', 'review.grade.adjust'].includes(action) && typeof args.runId === 'string') {
            changed = { runs: new Set([args.runId]) };
            if (action === 'review.answer' || action === 'review.undo' || action === 'review.grade.adjust') {
              let touchedDecks = 'all';
              try {
                const needsAttempts = action === 'review.undo' || action === 'review.grade.adjust';
                const snap = await ports.state.view(needsAttempts ? ['runs', 'decks', 'attempts'] : ['runs', 'decks']);
                const targetRun = (snap.runs || []).find(item => item?.id === args.runId);
                if (targetRun) {
                  if (action === 'review.answer' && targetRun.mode === 'exam') {
                    touchedDecks = new Set();
                  } else {
                    const decks = snap.decks || [];
                    const decksById = new Map(decks.map(deck => [deck.id, deck]));
                    const deckIds = new Set();
                    const findCardInSnap = (deckId, cardId) => {
                      const directDeck = deckId ? decksById.get(deckId) : null;
                      const directCard = cardId ? directDeck?.cards?.find(c => c?.id === cardId) : null;
                      if (directCard) return { deck: directDeck, card: directCard };
                      if (cardId) {
                        for (const deck of decks) {
                          const card = deck?.cards?.find(c => c?.id === cardId);
                          if (card) return { deck, card };
                        }
                      }
                      return { deck: directDeck, card: null };
                    };
                    const addWithPrereqs = (deckId, cardId) => {
                      const found = findCardInSnap(deckId, cardId);
                      const resolvedDeckId = found.deck?.id || deckId;
                      if (!resolvedDeckId) return;
                      deckIds.add(resolvedDeckId);
                      const seen = new Set([`${resolvedDeckId}\0${cardId || ''}`]);
                      const stack = Array.isArray(found.card?.requires) ? [...found.card.requires] : [];
                      while (stack.length) {
                        const req = stack.pop();
                        if (!req?.deckId && !req?.cardId) continue;
                        const pre = findCardInSnap(req.deckId, req.cardId);
                        const preDeckId = pre.deck?.id || req.deckId;
                        if (preDeckId) deckIds.add(preDeckId);
                        const key = `${preDeckId || ''}\0${req.cardId || ''}`;
                        if (seen.has(key)) continue;
                        seen.add(key);
                        if (Array.isArray(pre.card?.requires)) for (const next of pre.card.requires) stack.push(next);
                      }
                    };
                    const addEntry = entry => {
                      const entryDeckId = entry?.deckId ?? targetRun.deckId;
                      if (entryDeckId || entry?.card?.id) addWithPrereqs(entryDeckId, entry?.card?.id);
                    };
                    const addRunImplicitDecks = () => {
                      for (const imp of snap.attempts || []) {
                        if (imp && !imp.voidedAt && imp.implicit && imp.runId === targetRun.id && imp.deckId) deckIds.add(imp.deckId);
                      }
                    };
                    if (action === 'review.undo') {
                      const latestAttempt = (snap.attempts || []).findLast(item => item && !item.voidedAt && !item.implicit && item.runId === targetRun.id);
                      if (latestAttempt) addWithPrereqs(latestAttempt.deckId ?? targetRun.deckId, latestAttempt.quiz_id);
                      // Also cover an in-flight review.answer queued just ahead of review.undo on the current/previous entry.
                      addEntry(targetRun.entries?.[targetRun.index]);
                      if (targetRun.index > 0) addEntry(targetRun.entries?.[targetRun.index - 1]);
                      addRunImplicitDecks();
                      if (deckIds.size) touchedDecks = deckIds;
                    } else {
                      const idx = action === 'review.grade.adjust' && Number.isInteger(args.entryIndex) ? args.entryIndex : targetRun.index;
                      addEntry(targetRun.entries?.[idx]);
                      // Also cover any entry matching args.cardId (handles concurrent review.move + review.answer across decks and cardId-addressed grade.adjust).
                      if (typeof args.cardId === 'string' && args.cardId) {
                        for (const entry of targetRun.entries || []) {
                          if (entry?.card?.id === args.cardId) addEntry(entry);
                        }
                      }
                      if (action === 'review.grade.adjust') addRunImplicitDecks();
                      if (deckIds.size) touchedDecks = deckIds;
                    }
                  }
                }
              } catch { /* fall back to decks: 'all' on unexpected shapes */ }
              changed.decks = touchedDecks;
              changed.attempts = action === 'review.answer' ? { appendOnly: true } : true;
            }
          }
          // A mutation that finds nothing to change throws { noWrite: answer }: the transaction ends without a commit, so the revision does not move.
          // A mutation that must record something and still fail the call (a prepared variant found unusable) throws an error with keepsWrites: <its own action name>: what it wrote is committed, then the error reaches the caller. The mark of another action (the same error passing through a caller that did not catch it) commits nothing.
          let failedAfterCommit = null;
          let releasedPaths = [];
          const trackAttachments = id === 'library' && action === 'source.remove';
          const value = await ports.state.update(state => {
            if (args.publishJobId) jobServices.checkSupplementPublication(args);
            const beforePaths = trackAttachments ? materialsMod.retainedAttachmentPaths(state.documents) : null;
            let answer;
            try { answer = operations.mutations[action](state, args, ports.ports); }
            catch (failure) { if (failure?.keepsWrites !== action) throw failure; failedAfterCommit = failure; return null; }
            if (beforePaths?.size) {
              const afterPaths = materialsMod.retainedAttachmentPaths(state.documents);
              releasedPaths = [...beforePaths].filter(path => !afterPaths.has(path));
            }
            return answer;
          }, changed)
            .catch(failure => { if (failure?.noWrite) return failure.noWrite; throw failure; });
          if (failedAfterCommit) throw failedAfterCommit;
          if (action === 'draft.delete') for (const job of work.jobs.values()) if (job.draftId === args.id && jobServices.activeJob(job)) { job.cancelRequestedAt ||= new Date().toISOString(); work.generationControllers.get(job.id)?.abort(new Error('Draft deleted')); }
          if (trackAttachments && releasedPaths.length && has(context, 'materials')) {
            await context.invoke('materials.v1', 'attachments.prune', { paths: releasedPaths }).catch(() => {});
          }
          return recapAfter(action, args, value, context);
        }
        return recapAfter(action, args, await operations.handlers[action](args), context);
      } };
      routes.set(action, { api: `${id}.v1`, operation: action });
    }
    if (id === 'materials') {
      for (const [action, schema] of Object.entries({ ...materialsSchemas, ...translationSchemas, ...annotationSchemas, ...markSchemas, ...readingSchemas })) {
        const name = action.replace(/^materials\./, '');
        descriptor.operations[name] = { ...schema, requiresModel: ['selection.ask', 'outline.suggest', 'translation.translate'].includes(name), execute: async (args, context) => {
          const [materialsMod, instant, askHelpers] = await Promise.all([
            loadContext('materials'),
            ensureInstant(),
            name === 'selection.ask' ? ensureAskHelpers() : Promise.resolve(null),
          ]);
          // The composer adds optional public bank DTOs for legacy course inference without a reverse materials dependency.
          const read = name === 'document.list' ? async () => {
            const own = await context.state.view();
            if (!has(context, 'bank')) return own;
            const related = await runtime.invoke('bank.v1', 'state.read', { fields: ['decks', 'drafts'], shared: true }, context.services);
            return { ...related, ...own };
          } : context.state.view;
          const metered = instant.models(context.services, { ledger, feature: featureOf('materials', name), action: `materials.${name}` }).complete;
          const readLearner = name === 'selection.ask' ? async source => {
            const full = { ...(await context.state.view()) };
            for (const [domain, domainFields] of [['system', ['settings', 'focus']], ['learner', ['learner']], ['courses', ['courses']], ['bank', ['decks', 'drafts']], ['study', ['attempts']]]) {
              if (has(context, domain)) Object.assign(full, await runtime.invoke(`${domain}.v1`, 'state.read', { fields: domainFields, shared: true }, context.services));
            }
            const resolved = askHelpers.sourcesWithCourses(full).find(item => item.id === source?.id);
            return askHelpers.learnerFacts(full, resolved?.courses?.[0] ?? '');
          } : null;
          const materialsOwner = materialsMod.createMaterialsOperations({ root, read, readLearner, update: context.state.update, complete: metered });
          // Answering a question about a selection prefers the request's own model: that is the metered one too, so what it spends is booked once and leased like every instant request.
          return materialsOwner.handlers[action](args, name === 'selection.ask' ? { ...context.services, complete: metered } : context.services);
        } }; descriptor.aliases[action] = name;
        // Pricing the one call needs no model: the panel shows the estimate before it asks for a model.
        if (name === 'outline.suggest') descriptor.operations[name].canRunWithoutModel = args => args.estimate === true;
        // Cached, reused, skipped and unlocated passages and the price need no model: the operation says plainly what it could not do.
        if (name === 'translation.translate') descriptor.operations[name].canRunWithoutModel = () => true;
      }
      descriptor.operations['sources.ingest'] = { execute: async (args, context) => {
        const { archiveSources, isCourseInventorySource, isLibraryListSource } = await ensureSourcesIngestHelpers();
        return context.state.update(state => {
          for (const source of args.sources) { const existing = state.sources.find(item => item.id === source.id); if (existing && existing.text !== source.text) throw new Error('Source identity conflict');
            if (!existing) state.sources.push(structuredClone(source)); else existing.courses = [...new Set([...(existing.courses || []), ...(source.courses || [])])];
            // A list saved again (the same outline made again after 撤销这次整理, #461) is the current one again; left archived the course would have none.
            if (existing?.archived && isLibraryListSource(existing)) archiveSources(state, { sourceIds: [existing.id], archived: false }); }
          // A rebuilt 考点清单 or 课程总纲 archives the one it replaces in the same write (never deletes it); anything that is not such a list is left alone.
          const asked = (Array.isArray(args.archive) ? args.archive : []).filter(idArg => !args.sources.some(source => source.id === idArg));
          // The 清点 is a machine cache, not something the learner keeps versions of: the one a new 清点 replaces is removed, not archived.
          // Every other inventory of a course a new one is ingested for goes too, whether or not the caller named it (a build may have written several).
          const courses = new Set(args.sources.filter(isCourseInventorySource).map(source => source.courseInventory.course)), fresh = new Set(args.sources.map(source => source.id));
          const cache = new Set([...asked.filter(idArg => state.sources.some(item => item.id === idArg && isCourseInventorySource(item))),
            ...state.sources.filter(item => isCourseInventorySource(item) && courses.has(item.courseInventory.course) && !fresh.has(item.id)).map(item => item.id)]);
          if (cache.size) state.sources = state.sources.filter(item => !cache.has(item.id));
          const replaced = asked.filter(idArg => !cache.has(idArg) && state.sources.some(item => item.id === idArg && isLibraryListSource(item)));
          if (replaced.length) archiveSources(state, { sourceIds: replaced, archived: true });
          return { sourceIds: args.sources.map(source => source.id) };
        });
      } };
      // The 复习全书's 弄懂 block (lib/course-book-ai.js): one new block into a point's own file, in the book's writer queue, one transaction, the text it replaced into the history.
      descriptor.operations['book.aiWrite'] = { execute: async (args, context) => {
        const { bookQueue, writeAiBlock, pushHistory } = await ensureBookAiHelpers();
        return bookQueue(root, async () => {
          const done = await context.state.update(state => writeAiBlock(state, args));
          await pushHistory(root, args.course, [done.before]);
          return { file: done.file };
        });
      } };
      descriptor.operations['attachments.export'] = { execute: async args => (await loadContext('materials')).exportAttachments(root, args?.documents, args) };
      descriptor.operations['attachments.import'] = { execute: async args => (await loadContext('materials')).importAttachments(root, args?.attachments ?? args?.figureAttachments, args) };
      descriptor.operations['attachments.prune'] = { execute: async (args, context) => (await loadContext('materials')).pruneAttachments(root, args?.documents ?? (await context.state.read()).documents, { paths: args?.paths }) };
    }
    // The usage frequency record's operations carry real input contracts like the other typed operations.
    if (id === 'system') for (const [action, schema] of Object.entries(usageFrequencySchemas)) Object.assign(descriptor.operations[action], schema);
    if (id === 'bank') {
      for (const [opName, schema] of Object.entries(BANK_API_SCHEMAS)) {
        descriptor.operations[opName] = {
          ...schema,
          execute: async (args, context) => {
            const bankMod = await loadContext('bank');
            bankApiOps ||= bankMod.createBankOperations();
            return bankApiOps[opName].execute(args, context);
          },
        };
      }
      Object.assign(descriptor.aliases, { 'bank.deck.get': 'get', 'bank.cards.list': 'cards', 'bank.decks.list': 'list', 'card.find': 'card.search' });
    }
    if (id === 'authoring') descriptor.operations.validate = { execute: args => validateDeck(args.deck, args.sources || []) };
    if (id === 'study') {
      // One assistant request as a Job of this context (default on for `mode: 'terms'` when admitted; `runtime.pilot.assist` for other modes): internal like `recover`, started only by the assistant service of the host.
      descriptor.writes['assist.job'] = []; descriptor.transactions['assist.job'] = [];
      descriptor.operations['assist.job'] = { execute: async (args, context) => (await ensureAssistJob()).runAssistJob(context, { ...args, outputs: work.jobOutputs }) };
    }
    if (id === 'notes') {
      // The letter of a settled recap Job (its definition's settled-event sink): written on its own, so a failed letter never changes how the Job ended.
      descriptor.writes['note.daily.letter'] = writesFor(id, 'note.daily.letter'); descriptor.transactions['note.daily.letter'] = participantsFor(id);
      descriptor.operations['note.daily.letter'] = { execute: async (args, context) => {
        const [{ notify }] = await Promise.all([ensureInbox(), ensurePortsReady(id, 'note.daily.letter', context, { loadOwnerContext: false })]);
        return basePortsSync(id, 'note.daily.letter', context).state.update(state => { notify(state, args.letter); });
      } };
    }
    if (id === 'audio') {
      for (const [opName, schema] of Object.entries(AUDIO_API_SCHEMAS)) {
        descriptor.operations[opName] = {
          ...schema,
          execute: async (args, context) => {
            const audioMod = await loadContext('audio');
            audioApiOps ||= audioMod.createAudioOperations(root, work, sessions);
            return audioApiOps[opName].execute(args, context);
          },
        };
      }
      descriptor.writes.recover = writesFor(id, 'audio.import'); descriptor.transactions.recover = participantsFor(id);
      descriptor.operations.recover = { execute: async (args, context) => {
        await ensurePortsReady(id, 'audio.import', context);
        const ports = basePortsSync(id, 'audio.import', context);
        await ports.audioServices.recoverAudioBatches(ports.worker, { again: args?.again === true });
        return { recovered: true };
      } };
      // The jobs context reads a folder again after an archived job is unarchived (the grant `jobs → audio: recover`).
      routes.set('recover', { api: 'audio.v1', operation: 'recover' });
      descriptor.operations['settings.resolved'] = { execute: async (_args, context) => {
        await ensurePortsReady(id, 'audio.settings.get', context);
        return basePortsSync(id, 'audio.settings.get', context).worker.audioSettings();
      } };
    }
    if (id === 'generation') for (const name of ['selection.supplement', 'selection.get', 'selection.commit', 'selection.review', 'selection.start', 'selection.status', 'selection.jobs', 'selection.saveAnswer']) {
      descriptor.operations[name] = { ...selectionSchemas[name], requiresModel: ['selection.supplement', 'selection.review', 'selection.start'].includes(name), execute: async (args, context) => {
        const needsJobs = ['selection.start', 'selection.status', 'selection.jobs'].includes(name);
        const [familyMod, instant] = await Promise.all([
          loadGenerationFamily('selection'),
          ensureInstant(),
          needsJobs ? ensurePortsReady('generation', 'selection.start', context, { loadOwnerContext: false }) : Promise.resolve(),
        ]);
        // Passage supplementation runs as an ordinary background job: the job table, queue, notice and inbox of every generation job.
        const jobPorts = needsJobs ? (() => {
          const started = basePortsSync('generation', 'selection.start', context);
          return { work: { jobs: work.jobs, queues: work.queues, settled: work.settled, generationControllers: work.generationControllers, generationMessengers: work.generationMessengers, jobOutputs: work.jobOutputs },
            jobServices: { activeJob: jobServicesInstance.activeJob, pruneJobs: jobServicesInstance.pruneJobs, publicJob: jobServicesInstance.publicJob }, runtime: started.runtime,
            mail: update => started.state.update(update), announce: started.announceJob };
        })() : undefined;
        const selectionOwner = familyMod.createSelectionOperations({ root, read: context.state.read, update: context.state.update, complete: instant.models(context.services, { ledger, feature: featureOf('generation', name), action: `generation.${name}` }).complete, active: work.selectionActive, workOwner: context.services.workOwner || owner, jobs: jobPorts,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request),
          bank: { get: (deckId, request) => context.invoke('bank.v1', 'get', { deckId }, request), append: (payload, request) => context.invoke('bank.v1', 'append', payload, request),
            ensureDeck: (payload, request) => context.invoke('bank.v1', 'deck.ensure', payload, request) } });
        return selectionOwner[`generation.${name}`](args, context.services);
      } };
      descriptor.operations[name].canRunWithoutModel = async (args, state) => { const job = (await state.read()).selectionJobs?.find(item => item.operationId === args.operationId); return !!job && (job.reviewPassed || !['preparing', 'writing', 'reviewing'].includes(job.status)); };
      descriptor.aliases[`generation.${name}`] = name;
    }
    // 翻译本页 / 翻译本章: the same job table, queue, notice and inbox as the passage supplement; the translations themselves are the materials context's.
    if (id === 'generation') for (const name of Object.keys(translationJobSchemas)) {
      descriptor.operations[name] = { ...translationJobSchemas[name], requiresModel: name === 'translation.start', canRunWithoutModel: () => true, execute: async (args, context) => {
        const [familyMod] = await Promise.all([
          loadGenerationFamily('translation'),
          ensurePortsReady('generation', 'translation.start', context, { loadOwnerContext: false }),
        ]);
        const started = basePortsSync('generation', 'translation.start', context);
        const handlers = familyMod.createTranslationJobs({ root, workOwner: context.services.workOwner || owner, complete: instantInstance.models(context.services, { ledger, feature: featureOf('generation', 'translation.start'), action: 'generation.translation.start' }).complete,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request) },
        { work: { jobs: work.jobs, queues: work.queues, settled: work.settled, generationControllers: work.generationControllers, jobControls: work.jobControls, jobOutputs: work.jobOutputs },
          jobServices: { activeJob: jobServicesInstance.activeJob, pruneJobs: jobServicesInstance.pruneJobs, publicJob: jobServicesInstance.publicJob }, mail: update => started.state.update(update), announce: started.announceJob,
          runtime: started.runtime });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
    }
    // The exam blueprint build (3.1 step 2): a job kind of the generation context behind runtime.pilot.examBlueprint; the blueprint itself is a material saved through the materials context.
    if (id === 'generation') for (const name of Object.keys(blueprintJobSchemas)) {
      descriptor.operations[name] = { ...blueprintJobSchemas[name], requiresModel: true, canRunWithoutModel: args => args.estimate === true, execute: async (args, context) => {
        const [familyMod] = await Promise.all([
          loadGenerationFamily('blueprint'),
          ensurePortsReady('generation', 'blueprint.build', context, { loadOwnerContext: false }),
        ]);
        const started = basePortsSync('generation', 'blueprint.build', context);
        const handlers = familyMod.createBlueprintJobs({ runtime: started.runtime, read: started.state.read, work: { jobs: work.jobs }, activeJob: jobServicesInstance.activeJob,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request) });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
    }
    if (id === 'generation') { descriptor.writes['blueprint.build'] = writesFor(id, 'blueprint.build'); descriptor.transactions['blueprint.build'] = participantsFor(id); }
    // The 课程总纲 build (step 2 of the course outline): a job kind of the generation context; the outline itself is a material saved through the materials context.
    if (id === 'generation') for (const name of Object.keys(courseOutlineJobSchemas)) {
      descriptor.operations[name] = { ...courseOutlineJobSchemas[name], requiresModel: true, execute: async (args, context) => {
        const [familyMod] = await Promise.all([
          loadGenerationFamily('outline'),
          ensurePortsReady('generation', 'courseOutline.build', context, { loadOwnerContext: false }),
        ]);
        const started = basePortsSync('generation', 'courseOutline.build', context);
        const handlers = familyMod.createCourseOutlineJobs({ runtime: started.runtime, read: started.state.read, work: { jobs: work.jobs }, activeJob: jobServicesInstance.activeJob,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request) });
        return handlers[`generation.${name}`](args, context.services);
      } };
      // An estimate spends no model call: the expected points, nodes and text are answered before any task starts (#462).
      descriptor.operations[name].canRunWithoutModel = args => args.estimate === true;
      descriptor.aliases[`generation.${name}`] = name;
      descriptor.writes[name] = writesFor(id, name); descriptor.transactions[name] = participantsFor(id);
    }
    // The 复习全书 build (the explanation layer on the 课程总纲): a job kind of the generation context; the notes (and an outline it organises first) are saved through the materials context.
    if (id === 'generation') for (const name of Object.keys(courseBookJobSchemas)) {
      descriptor.operations[name] = { ...courseBookJobSchemas[name], requiresModel: true, execute: async (args, context) => {
        const [familyMod] = await Promise.all([
          loadGenerationFamily('book'),
          ensurePortsReady('generation', 'courseBook.build', context, { loadOwnerContext: false }),
        ]);
        const started = basePortsSync('generation', 'courseBook.build', context);
        const handlers = familyMod.createCourseBookJobs({ runtime: started.runtime, read: started.state.read, work: { jobs: work.jobs }, activeJob: jobServicesInstance.activeJob,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request) });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
      // The library's course.custom.apply and course.custom.fill (补齐) start the build as any other action of the context (domain-contracts actionGrants.library).
      routes.set(name, { api: 'generation.v1', operation: name });
      descriptor.writes[name] = writesFor(id, name); descriptor.transactions[name] = participantsFor(id);
    }
    // 弄懂 / 加一段 of the 复习全书: a job kind of the generation context; its block is written by the materials context (book.aiWrite) in the book's writer queue.
    if (id === 'generation') for (const name of Object.keys(courseBookAiJobSchemas)) {
      descriptor.operations[name] = { ...courseBookAiJobSchemas[name], requiresModel: true, execute: async (args, context) => {
        const [familyMod] = await Promise.all([
          loadGenerationFamily('bookAi'),
          ensurePortsReady('generation', 'courseBook.explain', context, { loadOwnerContext: false }),
        ]);
        const started = basePortsSync('generation', 'courseBook.explain', context);
        const handlers = familyMod.createCourseBookAiJobs({ runtime: started.runtime, read: started.state.read,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request) });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
      descriptor.writes[name] = writesFor(id, name); descriptor.transactions[name] = participantsFor(id);
    }
    // 分析题答案卡 (M5): a job kind of the generation context; the card is saved beside its question by the bank context (card.answerCard.set).
    if (id === 'generation') for (const name of Object.keys(answerCardJobSchemas)) {
      descriptor.operations[name] = { ...answerCardJobSchemas[name], requiresModel: true, execute: async (args, context) => {
        const [familyMod] = await Promise.all([
          loadGenerationFamily('answerCard'),
          ensurePortsReady('generation', 'answerCard.build', context, { loadOwnerContext: false }),
        ]);
        const started = basePortsSync('generation', 'answerCard.build', context);
        const handlers = familyMod.createAnswerCardJobs({ runtime: started.runtime, read: started.state.read, work: { jobs: work.jobs }, activeJob: jobServicesInstance.activeJob,
          bank: (action, payload, request) => context.invoke('bank.v1', action, payload, request) });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
      descriptor.writes[name] = writesFor(id, name); descriptor.transactions[name] = participantsFor(id);
    }
    // Interactive Companions (`generation.companion.build`): 4-stage cross-discipline lesson HTML build; Stage 4 commits course record, projected source and cards atomically.
    if (id === 'generation') for (const name of Object.keys(companionJobSchemas)) {
      descriptor.operations[name] = { ...companionJobSchemas[name], requiresModel: true, canRunWithoutModel: args => args.estimate === true, execute: async (args, context) => {
        const [familyMod, { createCompanionOperations }] = await Promise.all([
          loadGenerationFamily('companion'),
          ensureCompanionOps(),
          ensurePortsReady('generation', 'companion.build', context, { loadOwnerContext: false }),
        ]);
        const started = basePortsSync('generation', 'companion.build', context);
        const handlers = familyMod.createCompanionJobs({
          root,
          runtime: started.runtime,
          read: started.state.read,
          work: { jobs: work.jobs },
          activeJob: jobServicesInstance.activeJob,
          registerCompanion: payload => {
            const commitPorts = basePortsSync('generation', 'companion.commit', context.background());
            const ops = createCompanionOperations({ storagePort: commitPorts.state });
            return ops['companion.registerGenerated'](payload);
          },
        });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
      descriptor.aliases[name] = name;
      descriptor.writes[name] = writesFor(id, name); descriptor.transactions[name] = participantsFor(id);
    }
    // Course-level batch organize (`course.organize.start`): offline acyclic prerequisite linking + optional AI batch card.terms pre-extraction (#1293).
    if (id === 'generation') for (const name of Object.keys(courseOrganizeJobSchemas)) {
      descriptor.operations[name] = { ...courseOrganizeJobSchemas[name], requiresModel: false, canRunWithoutModel: () => true, execute: async (args, context) => {
        const [familyMod, { LINK_BATCH_LIMIT }] = await Promise.all([
          loadGenerationFamily('courseOrganize'),
          ensurePrereq(),
          ensurePortsReady('generation', 'course.organize.start', context, { loadOwnerContext: false }),
        ]);
        const started = basePortsSync('generation', 'course.organize.start', context);
        const bgContext = context.background();
        const handlers = familyMod.createCourseOrganizeJobs({
          runtime: started.runtime,
          read: started.state.read,
          work: { jobs: work.jobs },
          activeJob: jobServicesInstance.activeJob,
          // The model the job's gateway calls is the runtime's model host of this request (lib/runtime.js preparedModelHost); no request port goes into the job.
          hasModel: () => typeof context.services.jobModelHost?.complete === 'function',
          applyLink: (candidate) => runtime.invoke('bank.v1', 'card.link', {
            deckId: candidate.dependent.deckId,
            cardId: candidate.dependent.cardId,
            requires: candidate.requires,
            origin: candidate.origin,
            silent: true,
          }, bgContext.services),
          // A course can hold more automatic links than one batch call takes: they go in batches, and the count is the sum.
          removeLinks: async (links) => {
            let linked = 0;
            for (let at = 0; at < links.length; at += LINK_BATCH_LIMIT) {
              linked += Number((await runtime.invoke('bank.v1', 'card.link.batch', { links: links.slice(at, at + LINK_BATCH_LIMIT) }, bgContext.services))?.linked) || 0;
            }
            return { linked };
          },
          saveCardTerms: (deckId, cardId, record) => {
            const commitPorts = basePortsSync('generation', 'course.organize.commit', bgContext);
            return commitPorts.state.update(state => {
              const deck = (state.decks || []).find(item => item.id === deckId);
              const card = deck?.cards?.find(item => item.id === cardId);
              if (card) card.terms = record;
              return { saved: Boolean(card) };
            });
          },
        });
        return handlers[name](args, context.services);
      } };
      if (name === 'course.organize.start') descriptor.aliases['generation.courseOrganize.start'] = name;
      descriptor.aliases[name] = name;
      descriptor.writes[name] = writesFor(id, name); descriptor.transactions[name] = participantsFor(id);
    }
    if (id === 'generation') { descriptor.writes['selection.start'] = writesFor(id, 'selection.start'); descriptor.transactions['selection.start'] = participantsFor(id); descriptor.writes['translation.start'] = writesFor(id, 'translation.start'); descriptor.transactions['translation.start'] = participantsFor(id); }
    if (id === 'library') {
      descriptor.aliases['source.find'] = 'source.search';
      descriptor.aliases['materials.pages.cards'] = { operation: 'materials.pages.cards', priority: 1 };
      descriptor.aliases['materials.marks.reread'] = { operation: 'materials.marks.reread', priority: 1 };
      for (const action of ['source.import', 'source.courses.set']) descriptor.aliases[action] = { operation: action, priority: 1 };
    }
    if (id === 'bank') {
      descriptor.aliases['materials.links.list'] = { operation: 'material.links.list', priority: 1 };
      descriptor.operations['material.links.list'] = { execute: async (args, context) => {
        const [bankMod, materialsMod] = await Promise.all([
          loadContext('bank'),
          loadContext('materials'),
          ensurePortsReady(id, 'material.links.list', context, { loadOwnerContext: false }),
        ]);
        const state = basePortsSync(id, 'material.links.list', context).state;
        const materialsOwner = materialsMod.createMaterialsOperations({ root, read: state.view, update: state.update, bankCards: filter => bankMod.createBankOperations().cards.execute(filter, context) });
        return materialsOwner.handlers['materials.links.list'](args, context.services);
      } };
    }
    descriptor.dispose = () => {
      const activeJob = jobServicesInstance?.activeJob || isActiveJob;
      for (const [action, route] of routes) if (route.api === `${id}.v1`) routes.delete(action);
      if (id === 'generation' || id === 'audio') {
        for (const job of work.jobs.values()) if (activeJob(job) && (id === 'audio' ? ['audio-import', 'pdf-convert'].includes(job.type) : !job.type || ['draft-publish', 'draft-repair', 'supplement', 'translation'].includes(job.type))) { job.cancelRequestedAt ||= new Date().toISOString(); work.generationControllers.get(job.id)?.abort(new Error(`${id} plugin unloaded; approved content retained`)); }
        if (id === 'generation') { preflight.resetGeneration(); for (const running of work.selectionActive.values()) running.controller?.abort(new Error('Generation plugin unloaded')); }
        if (id === 'audio') { preflight.resetAudio(); void sessions.activeSession(root)?.stop('音频插件已卸载'); sessions.clear(); }
      }
      if (id === 'materials') {
        for (const job of work.jobs.values()) {
          if (activeJob(job) && ['material-classify', 'material-organize'].includes(job.type)) {
            job.cancelRequestedAt ||= new Date().toISOString();
            work.generationControllers.get(job.id)?.abort(new Error('materials plugin unloaded'));
          }
        }
      }
      if (id === 'coach') {
        for (const pending of work.prepPending.values()) clearTimeout(pending.timer); work.prepPending.clear();
        for (const tasks of work.coachTasks.values()) for (const task of tasks) task.cancelled = true;
      }
      if (id === 'notes') for (const pending of work.noteJobs.values()) pending.controller?.abort(new Error('Notes plugin unloaded'));
      if (id === 'workflows') for (const job of [...work.workflowTeachingJobs.values(), ...work.workflowSkeletonJobs.values()]) job.cancelled = true;
    };
    const dispose = runtime.register(descriptor);
    if (definitions[id]) {
      const scope = createEffectScope(), previousDispose = descriptor.dispose;
      for (const [kind, loader] of Object.entries(definitions[id])) runtime.registerLazyJob(scope, `${id}.v1`, kind, loader);
      descriptor.dispose = async () => { try { await scope.dispose(); } finally { previousDispose(); } };
    }
    runtime.registerParticipant(`${id}.v1`, { name: `${id}.state`, fields: fields[id], validate: state => state });
    if (id === 'materials') {
      runtime.registerParticipant('materials.v1', { name: 'materials.selection', fields: ['sources', 'documents'], validate: async (state, args) => (await loadContext('materials')).validateSelection(state, args.selection) });
      runtime.registerParticipant('materials.v1', { name: 'materials.evidence', fields: ['sources'], validate: state => state.sources });
    }
    telemetry.installMs += performance.now() - installStarted;
    return dispose;
  } };
}

export function createStudyRuntime(root, { contexts: selected = fullContextIds, ...options } = {}) {
  const runtime = new StudyRuntime(root, { services: options, storage: options.storage }), environment = createBuiltinEnvironment(root, runtime);
  for (const id of selected) environment.install(id);
  return runtime;
}
