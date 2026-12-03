import { Context } from '@deepseek-ai/cordis';
import { singleAudioDefinition } from '../contexts/audio/jobs/single-import.js';
import { batchAudioDefinition } from '../contexts/audio/jobs/batch-import.js';
import { subtitlesDefinition } from '../contexts/audio/jobs/subtitles.js';
import { reviewDefinition } from '../contexts/audio/jobs/review.js';
import { liveSaveDefinition } from '../contexts/audio/jobs/live-save.js';
import { liveCorrectionDefinition } from '../contexts/audio/jobs/live-correction.js';
import { markerInstallDefinition } from '../contexts/audio/install/marker-install-job.js';
import { mineruInstallDefinition } from '../contexts/audio/install/mineru-install-job.js';
import { pdfConvertDefinition } from '../contexts/audio/pdf/pdf-convert-job.js';
import { generationDefinition, supplementDefinition, repairDefinition, publishDefinition } from '../contexts/generation/jobs/generation.js';
import { translationDefinition } from '../contexts/generation/translation/jobs/translation.js';
import { examBlueprintDefinition } from '../contexts/generation/blueprint/jobs/exam-blueprint-build.js';
import { courseOutlineDefinition } from '../contexts/generation/outline/jobs/course-outline-build.js';
import { courseBookDefinition } from '../contexts/generation/book/jobs/course-book-build.js';
import { courseBookAiDefinition } from '../contexts/generation/book-ai/jobs/course-book-ai.js';
import { answerCardDefinition } from '../contexts/generation/answer-card/jobs/case-answer-card.js';
import { companionLessonDefinition } from '../contexts/generation/companion/jobs/companion-lesson-build.js';
import { courseOrganizeDefinition } from '../contexts/generation/course-organize/jobs/course-organize.js';
import { coachPrepDefinition } from '../contexts/coach/jobs/coach-prep.js';
import { createDailyRecapDefinition } from '../contexts/notes/jobs/daily-recap.js';
import { noteGenerateDefinition } from '../contexts/notes/jobs/note-generate.js';
import { teachingDefinition } from '../contexts/workflows/jobs/teaching.js';
import { skeletonDefinition } from '../contexts/workflows/jobs/skeleton.js';
import { assistDefinition } from '../contexts/study/jobs/assist.js';
import { runAssistJob } from '../contexts/study/jobs/run-assist.js';
import { notify } from '../inbox.js';
import { retrievalIndexDefinition } from '../contexts/generation/retrieval/jobs/retrieval-index.js';
import { retrievalRuntimePort } from '../contexts/generation/retrieval/runtime-port.js';
import { StudyRuntime } from '../runtime.js';
import { fields, reads, actionGrants, writesFor } from './domain-contracts.js';
import { createStatePort } from './state-port.js';
import { writeScopeFor } from './write-scope.js';
import { createInstant } from './instant.js';
import { cloneJobForLibrary, createJobServices, supplementPublication } from './jobs.js';
import { createJobNotifier } from './job-notice.js';
import { failStep, observeJob } from '../job-calls.js';
import { readSessionReply } from '../session-reply.js';
import { hostModelTakesImages, hostOffersModel } from '../host-capabilities.js';
import { LINK_BATCH_LIMIT } from '../prereq.js';
import { calibrationModel } from '../estimate-calibration.js';
import { usageFrequencySchemas } from '../contexts/system/contracts.js';
import { usageLedger, featureOf } from '../model-usage.js';
import * as system from '../contexts/system/index.js';
import * as bank from '../contexts/bank/index.js';
import * as study from '../contexts/study/index.js';
import * as authoring from '../contexts/authoring/index.js';
import * as generation from '../contexts/generation/index.js';
import * as audio from '../contexts/audio/index.js';
import * as materials from '../contexts/materials/index.js';
import * as coach from '../contexts/coach/index.js';
import * as workflows from '../contexts/workflows/index.js';
import * as notes from '../contexts/notes/index.js';
import * as recording from '../contexts/recording/index.js';
import * as skeleton from '../contexts/skeleton/index.js';
import * as notifications from '../contexts/notifications/index.js';
import * as jobs from '../contexts/jobs/index.js';
import * as library from '../contexts/library/index.js';
import * as courses from '../contexts/courses/index.js';
import { materialsSchemas, sourceFolderSchemas } from '../contexts/materials/contracts.js';
import { selectionSchemas } from '../contexts/generation/contracts.js';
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
import { createCompanionOperations } from '../companion/companion-operations.js';
import { createLiveRegistry } from '../live.js';
import { createUploadRegistry } from '../audio-upload.js';
import { oralAction } from '../oral-exam-service.js';
import { commitAssist } from '../assist-content.js';
import { validateDeck, defaults as settingsDefaults } from '../domain.js';
import { createWorkflowTeaching } from '../workflow-teaching.js';
import { createWorkflowSkeleton } from '../workflow-skeleton.js';
import { createWorkflowGuide } from '../workflow-guide.js';
import { archiveSources } from '../source-archive.js';
import { isCourseInventorySource, isLibraryListSource } from '../exam-point-list.js';
import { writeAiBlock } from '../course-book-ai.js';
import { bookQueue } from '../course-book-writer.js';
import { pushHistory } from '../course-book-history.js';
import { bookActionSchemas } from '../contexts/library/book-schemas.js';
import { sourcesWithCourses } from '../source-courses.js';
import { learnerFacts } from '../learner-facts.js';

// The job kinds each context runs on the unified runtime (their entry points choose it behind a `runtime.pilot` switch).
// What each context runs as Jobs of the unified runtime. The recap's settled-event sink writes its letter through the library's own runtime.
const managedDefinitions = runtime => ({
  audio: [
    singleAudioDefinition,
    batchAudioDefinition,
    subtitlesDefinition,
    markerInstallDefinition,
    mineruInstallDefinition,
    reviewDefinition,
    liveCorrectionDefinition,
    pdfConvertDefinition,
    liveSaveDefinition,
  ],
  coach: [coachPrepDefinition],
  generation: [generationDefinition, supplementDefinition, repairDefinition, publishDefinition, translationDefinition, retrievalIndexDefinition, examBlueprintDefinition,
    courseOutlineDefinition, courseBookDefinition, courseBookAiDefinition, answerCardDefinition, companionLessonDefinition, courseOrganizeDefinition],
  notes: [createDailyRecapDefinition({ sendLetter: letter => runtime.invoke('notes.v1', 'note.daily.letter', { letter }) }), noteGenerateDefinition],
  study: [assistDefinition],
  workflows: [teachingDefinition, skeletonDefinition],
});
const modules = { system, bank, study, authoring, generation, audio, materials, coach, workflows, notes, recording, skeleton, notifications, jobs, library, courses };
export const fullContextIds = Object.freeze(Object.keys(fields));
const whole = new Set(['teaching', 'coach', 'feedback', 'prepared', 'inbox', 'skeletons', 'topicGroups', 'notes']);
const scalarDefaults = { settings: settingsDefaults, focus: undefined, learner: undefined, ingest: undefined, csdnHome: '' };
const defaultFor = field => Object.hasOwn(scalarDefaults, field) ? structuredClone(scalarDefaults[field]) : [];
const descriptors = Object.fromEntries(fullContextIds.map(id => [id, fields[id].filter(field => !Object.hasOwn(scalarDefaults, field)).map(name =>
  ({ name, mode: name === 'attempts' ? 'chunk' : whole.has(name) ? 'whole' : 'item', ...(name === 'attempts' ? { chunkSize: 1000 } : {}) }))]));

const actionWrites = (id, action) => action === 'review.undo' ? ['runs', 'decks', 'attempts'] : writesFor(id, action);

/** Registration owns plumbing; domains receive named snapshot, model, work and transaction ports. */
export function createBuiltinEnvironment(root, runtime) {
  const work = runtime.work, jobServices = createJobServices(work), owner = Symbol('runtime work owner'), definitions = managedDefinitions(runtime);
  const sessions = createLiveRegistry(), uploads = createUploadRegistry(), rawBackup = runtime.backupPort();
  const backup = Object.freeze({
    ...rawBackup,
    inspect: async () => {
      const entry = await rawBackup.inspect();
      return entry?.state ? { ...entry, state: study.withAttemptHistory(entry.state) } : entry;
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
  // Every model a request or an executor is handed is made here: usage booked once, instant requests under the shared provider quota (lib/runtime/instant.js).
  const instant = createInstant();
  runtime.liveSessions = sessions; runtime.uploads = uploads;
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
  const jobMethods = { coach: ['pruneJobs'], bank: ['assertDraftWritable'], materials: ['activeJob', 'pruneJobs', 'publicJob'], generation: ['activeJob', 'pruneJobs'], audio: ['activeJob', 'publicJob', 'dropRetry', 'pruneJobs'],
    authoring: ['activeJob', 'checkSupplementPublication'], jobs: ['activeJob', 'publicJob', 'dropRetry', 'forgetRetry', 'snapshotJob'], library: ['activeJob', 'publicJob', 'snapshotJob'] };
  const domainWork = id => Object.freeze(Object.fromEntries((workFields[id] || []).map(name => [name,
    id === 'library' && name === 'jobs'
      ? Object.freeze({ values: () => [...work.jobs.values()].filter(job => !job.root || job.root === root).map(job => cloneJobForLibrary(job, observeJob)).values() })
      : work[name]])));
  /** The review of a publication asked outside a Job (the learner or an agent calls `draft.publish` itself) is an instant request: one lease, the usage booked once. A Job's own review (it names
   * its Job, or brings the gateway's `ask`) keeps the model of its action: the gateway behind `generationPublish`, the ledger-only path before it. */
  const authoringPorts = (ports, action, args, context) => {
    const jobOwned = args.publishJobId || args[supplementPublication] || typeof args.ask === 'function';
    if (action !== 'draft.publish' || jobOwned) return ports;
    return { ...ports, complete: instant.models(context.services, { ledger, feature: featureOf('authoring', 'draft.publish'), action: 'draft.publish.review', workOwner: context.services.workOwner || owner }).complete };
  };
  const basePorts = (id, action, context) => {
    const state = createStatePort(root, context, { reads: reads[id].map(domain => `${domain}.v1`),
      writes: actionWrites(id, action), participants: participantsFor(id), defaults: defaultsFor(id) }, id === 'library' ? backup : undefined);
    const models = instant.models(context.services, { ledger, feature: featureOf(id, action), action, workOwner: context.services.workOwner || owner });
    const call = (target, args = {}) => {
      const route = routes.get(target);
      if (!route) throw new Error(`Capability unavailable: ${target}`);
      return context.invoke(route.api, route.operation, args);
    };
    const mutate = (target, state, args = {}) => {
      const route = routes.get(target);
      if (!route) throw new Error(`Capability unavailable: ${target}`);
      return context.mutate(route.api, route.operation, state, args);
    };
    const scopedWork = id === 'audio' && context.services.audioGate
      ? Object.freeze({ ...domainWork(id), audioGate: context.services.audioGate }) : domainWork(id), scopedJobs = Object.freeze(Object.fromEntries((jobMethods[id] || []).map(name => [name, jobServices[name]])));
    const workOwner = context.services.workOwner || owner;
    const worker = { store: state, ...models, workOwner };
    const ports = { state, ...models, worker, work: scopedWork, jobServices: scopedJobs, call, workOwner, announceJob: createJobNotifier(models.notify),
      ports: { mutate, hasMaterials: () => has(context, 'materials') } };
    if (id === 'audio') {
      worker.runtimeJobs = context.jobs;
      worker.runtimePilot = context.services.runtimePilot;
      worker.runtimeBinding = () => { const background = basePorts(id, action, context.background()); return { worker: background.worker, work: background.work }; };
      worker.providerResources = context.services.providerResources?.scoped(workOwner, 'audio.v1');
      if (worker.providerResources?.enabled && ['audio.test', 'audio.subtitles.import', 'audio.corrections.review',
        'live.start', 'live.audio', 'live.resume', 'live.retry', 'live.correct', 'live.correct.background', 'live.generate', 'live.save'].includes(action))
        throw Object.assign(new Error('Shared provider quota is not verified for this audio path'), { code: 'capability-unverified' });
      Object.assign(worker, { sessions, uploads });
      // PDF conversion saves its merged result through the ordinary document import of the materials context.
      worker.documents = has(context, 'materials') ? Object.freeze({ import: args => context.invoke('materials.v1', 'document.import', args), attachOriginal: args => context.invoke('materials.v1', 'original.attach', args) }) : null;
      const publishSources = async (records, { assertCurrent } = {}) => {
        await context.state.update(state => {
          assertCurrent?.();
          for (const record of records) if (!state.audioResults.some(item => item.id === record.id)) state.audioResults.push(structuredClone(record));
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
      const audioServices = audio.createAudioWorker(worker, scopedWork, scopedJobs);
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
    if (id === 'generation' || id === 'library') ports.currentModel = () => {
      if (context.services.model !== undefined) return calibrationModel(context.services.model);
      const route = context.services.jobModelHost?.route;
      return calibrationModel(typeof route === 'function' ? route() : route);
    };
    if (id === 'notes') {
      // A daily recap generation runs as a Job (runtime.pilot.dailyRecap); the Job carries on in the background, not tied to this request.
      Object.assign(worker, { runtimeJobs: context.jobs, runtimePilot: context.services.runtimePilot,
        runtimeBinding: () => ({ worker: basePorts(id, action, context.background()).worker }) });
    }
    if (id === 'coach') {
      // A batch of variants runs as a Job (runtime.pilot.coach); its model is the gateway's light lane, which books the usage.
      Object.assign(worker, { runtimeJobs: context.jobs, runtimePilot: context.services.runtimePilot, pruneJobs: scopedJobs.pruneJobs,
        runtimeBinding: () => ({ worker: basePorts(id, action, context.background()).worker }) });
      Object.assign(ports, coach.createCoachWorker(worker, scopedWork));
    }
    // jobs: the final reply of a finished DSH sub-agent, read from its session on demand; never throws, null when the session cannot be read.
    if (id === 'jobs') ports.runtimeJobs = context.runtimeJobs;
    if (id === 'generation') ports.retrievalRuntime = retrievalRuntimePort(context, () => basePorts(id, action, context.background()));
    if (id === 'jobs') ports.sessions = Object.freeze({ lastReply: (childId, options) => readSessionReply(models.sessionQuery, childId, options) });
    if (id === 'workflows') {
      const outline = createWorkflowSkeleton(worker, scopedWork);
      const teaching = createWorkflowTeaching(worker, scopedWork, outline);
      const guide = createWorkflowGuide(worker, scopedWork, { ...outline, ...teaching });
      Object.assign(ports, teaching, { workflowHandlers: { ...teaching.workflowTeachingHandlers, ...outline.workflowSkeletonHandlers, ...guide.workflowGuideHandlers } });
      // A teaching and a skeleton run as Jobs (runtime.pilot.workflow); a Job carries on in the background, not tied to this request.
      ports.workflowRuns = { teaching: teaching.runTeaching, skeleton: outline.runSkeleton };
      Object.assign(worker, { runtimeJobs: context.jobs, runtimePilot: context.services.runtimePilot,
        runtimeBinding: () => ({ runs: basePorts(id, action, context.background()).workflowRuns }) });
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
    if (id === 'system') ports.uploads = uploads;
    if (id === 'library') {
      ports.usage = ledger;
      ports.uploads = uploads;
      // What the instant requests waited for, counted in memory by the entry that makes them (lib/runtime/instant.js); the usage panel may show it.
      ports.instantStats = instant.stats;
      ports.coachActivity = async () => has(context, 'coach') ? context.invoke('coach.v1', 'coach.activity') : [[], 0];
      ports.coachStatus = async () => has(context, 'coach') ? context.invoke('coach.v1', 'coach.status') : { enabled: false, ready: 0, tasks: [] };
      ports.attachments = { export: documents => context.invoke('materials.v1', 'attachments.export', { documents }),
        import: attachments => context.invoke('materials.v1', 'attachments.import', { attachments }),
        prune: documents => context.invoke('materials.v1', 'attachments.prune', { documents }) };
    }
    return ports;
  };
  const table = (id, action, context) => {
    const runContext = id === 'materials' && ['source.folder.classify', 'source.organize.start'].includes(action) ? context.background() : context;
    const ports = basePorts(id, action, runContext);
    if (id === 'materials') {
      ports.failStep = failStep;
      ports.jevOrganizeHook = opts => library.createJevOrganizeHook({ seam: runContext.services.jev, ...opts });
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
    const operations = modules[id]?.createOperations?.(ports) || { handlers: {}, mutations: {} };
    if (id === 'workflows') Object.assign(operations.handlers, ports.workflowHandlers);
    return { ports, ...operations };
  };
  return { install(id) {
    if (!Object.hasOwn(fields, id)) throw new Error(`Unknown built-in context: ${id}`);
    const declaration = modules[id]?.createOperations?.({ work, jobServices, audioServices: {}, state: {}, worker: { sessions, uploads } }) || { handlers: {}, mutations: {} };
    const actions = [...Object.keys(declaration.handlers), ...Object.keys(declaration.mutations)];
    if (id === 'workflows') {
      const worker = { store: {} }, outline = createWorkflowSkeleton(worker, work), teaching = createWorkflowTeaching(worker, work, outline), guide = createWorkflowGuide(worker, work, { ...outline, ...teaching });
      actions.push(...Object.keys({ ...outline.workflowSkeletonHandlers, ...teaching.workflowTeachingHandlers, ...guide.workflowGuideHandlers }));
    }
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
        const projected = study.withAttemptHistory(snap);
        if (includeRuns) delete projected.runs;
        return args?.shared ? projected : structuredClone(projected);
      } } },
      mutate(action, state, args, context) {
        const operations = table(id, action, context), mutation = operations.mutations[action];
        if (!mutation) throw new Error(`Mutation unavailable: ${id}.v1.${action}`);
        return mutation(state, args, operations.ports.ports);
      } };
    for (const action of actions) {
      // The review book's write actions and source.courses.set (which materials registers too) carry their input schemas (study_capabilities shows them; lib/contexts/library/book-schemas.js).
      const actionSchema = id === 'library' || id === 'materials' ? (bookActionSchemas[action] || sourceFolderSchemas[action]) : undefined;
      descriptor.operations[action] = { ...actionSchema, execute: async (args, context) => {
        const operations = table(id, action, context), ports = operations.ports;
        if (id === 'bank' && ['draft.save', 'draft.delete'].includes(action)) ports.jobServices.assertDraftWritable(root, action === 'draft.save' ? args.deck?.id : args.id, args.publishJobId);
        if (id === 'authoring') args = await authoring.preparePublication(action, args, authoringPorts(ports, action, args, context));
        if (action === 'deck.remove' && [...work.jobs.values()].some(job => jobServices.activeJob(job) &&
          (job.deckId === args.id || job.mergeTargetId === args.id)))
          throw new Error('这个题组正在用于后台任务，请等待或取消任务后再删除');
        if (id === 'library' && action === 'source.remove') {
          if (!has(context, 'bank') || !has(context, 'study')) throw new Error('删除资料前请启用题库和学习组件，以检查已保存题目与学习记录的引用');
          const ids = new Set(args.sourceIds || [args.id]);
          if ([...work.jobs.values()].some(job => jobServices.activeJob(job) && job.sourceIds?.some(id => ids.has(id)))) throw new Error('这份资料正在用于出题，请等待或取消生成任务后再删除');
        }
        if (id === 'audio' && ['audio.import', 'audio.retry'].includes(action)) await ports.audioServices.recoverAudioBatches(ports.worker);
        if (((id === 'library' && action === 'snapshot') || id === 'jobs') && has(context, 'audio')) await context.invoke('audio.v1', 'recover', { again: action === 'job.control' && ['resume', 'retry'].includes(args.action) });
        // A coverage run the last process left running comes back as an interrupted job (lib/contexts/generation/operations.js coverage.recover); the draft is its checkpoint.
        if (((id === 'library' && action === 'snapshot') || id === 'jobs') && has(context, 'generation')) await context.invoke('generation.v1', 'coverage.recover').catch(() => {});
        if (action.startsWith('oral.')) return recapAfter(action, args, await oralAction(ports.worker, action, args), context);
        if (action === 'assist.commit') return recapAfter(args.mode === 'grade' ? 'card.grade' : action, args,
          await ports.state.update(state => commitAssist(state, args, Object.fromEntries(['card.update', 'card.link', 'card.followup.add', 'course.terms.attach'].map(name => [name, (state, args) => ports.ports.mutate(name, state, args)]))),
            writeScopeFor(action, args)), context);
        if (action === 'coach.activity') return ports.coachActivity();
        if (action === 'coach.idle') return ports.coachIdle();
        if (action === 'coach.flush') return ports.flushPrep();
        if (action === 'coach.queue') return ports.queuePrep(args);
        if (action === 'settings' && !Object.keys(args).length) return (await context.state.read()).settings;
        if (operations.mutations[action]) {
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
                      const root = findCardInSnap(deckId, cardId);
                      const resolvedDeckId = root.deck?.id || deckId;
                      if (!resolvedDeckId) return;
                      deckIds.add(resolvedDeckId);
                      const seen = new Set([`${resolvedDeckId}\0${cardId || ''}`]);
                      const stack = Array.isArray(root.card?.requires) ? [...root.card.requires] : [];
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
            const beforePaths = trackAttachments ? materials.retainedAttachmentPaths(state.documents) : null;
            let answer;
            try { answer = operations.mutations[action](state, args, ports.ports); }
            catch (failure) { if (failure?.keepsWrites !== action) throw failure; failedAfterCommit = failure; return null; }
            if (beforePaths?.size) {
              const afterPaths = materials.retainedAttachmentPaths(state.documents);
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
        descriptor.operations[name] = { ...schema, requiresModel: ['selection.ask', 'outline.suggest', 'translation.translate'].includes(name), execute: (args, context) => {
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
            const resolved = sourcesWithCourses(full).find(item => item.id === source?.id);
            return learnerFacts(full, resolved?.courses?.[0] ?? '');
          } : null;
          const owner = materials.createMaterialsOperations({ root, read, readLearner, update: context.state.update, complete: metered });
          // Answering a question about a selection prefers the request's own model: that is the metered one too, so what it spends is booked once and leased like every instant request.
          return owner.handlers[action](args, name === 'selection.ask' ? { ...context.services, complete: metered } : context.services);
        } }; descriptor.aliases[action] = name;
        // Pricing the one call needs no model: the panel shows the estimate before it asks for a model.
        if (name === 'outline.suggest') descriptor.operations[name].canRunWithoutModel = args => args.estimate === true;
        // Cached, reused, skipped and unlocated passages and the price need no model: the operation says plainly what it could not do.
        if (name === 'translation.translate') descriptor.operations[name].canRunWithoutModel = () => true;
      }
      descriptor.operations['sources.ingest'] = { execute: (args, context) => context.state.update(state => {
        for (const source of args.sources) { const existing = state.sources.find(item => item.id === source.id); if (existing && existing.text !== source.text) throw new Error('Source identity conflict');
          if (!existing) state.sources.push(structuredClone(source)); else existing.courses = [...new Set([...(existing.courses || []), ...(source.courses || [])])];
          // A list saved again (the same outline made again after 撤销这次整理, #461) is the current one again; left archived the course would have none.
          if (existing?.archived && isLibraryListSource(existing)) archiveSources(state, { sourceIds: [existing.id], archived: false }); }
        // A rebuilt 考点清单 or 课程总纲 archives the one it replaces in the same write (never deletes it); anything that is not such a list is left alone.
        const asked = (Array.isArray(args.archive) ? args.archive : []).filter(id => !args.sources.some(source => source.id === id));
        // The 清点 is a machine cache, not something the learner keeps versions of: the one a new 清点 replaces is removed, not archived.
        // Every other inventory of a course a new one is ingested for goes too, whether or not the caller named it (a build may have written several).
        const courses = new Set(args.sources.filter(isCourseInventorySource).map(source => source.courseInventory.course)), fresh = new Set(args.sources.map(source => source.id));
        const cache = new Set([...asked.filter(id => state.sources.some(item => item.id === id && isCourseInventorySource(item))),
          ...state.sources.filter(item => isCourseInventorySource(item) && courses.has(item.courseInventory.course) && !fresh.has(item.id)).map(item => item.id)]);
        if (cache.size) state.sources = state.sources.filter(item => !cache.has(item.id));
        const replaced = asked.filter(id => !cache.has(id) && state.sources.some(item => item.id === id && isLibraryListSource(item)));
        if (replaced.length) archiveSources(state, { sourceIds: replaced, archived: true });
        return { sourceIds: args.sources.map(source => source.id) };
      }) };
      // The 复习全书's 弄懂 block (lib/course-book-ai.js): one new block into a point's own file, in the book's writer queue, one transaction, the text it replaced into the history.
      descriptor.operations['book.aiWrite'] = { execute: (args, context) => bookQueue(root, async () => {
        const done = await context.state.update(state => writeAiBlock(state, args));
        await pushHistory(root, args.course, [done.before]);
        return { file: done.file };
      }) };
      descriptor.operations['attachments.export'] = { execute: args => materials.exportAttachments(root, args.documents) };
      descriptor.operations['attachments.import'] = { execute: args => materials.importAttachments(root, args.attachments) };
      descriptor.operations['attachments.prune'] = { execute: async (args, context) => materials.pruneAttachments(root, args?.documents ?? (await context.state.read()).documents, { paths: args?.paths }) };
    }
    // The usage frequency record's operations carry real input contracts like the other typed operations.
    if (id === 'system') for (const [action, schema] of Object.entries(usageFrequencySchemas)) Object.assign(descriptor.operations[action], schema);
    if (id === 'bank') { Object.assign(descriptor.operations, bank.createBankOperations()); Object.assign(descriptor.aliases, { 'bank.deck.get': 'get', 'bank.cards.list': 'cards', 'bank.decks.list': 'list', 'card.find': 'card.search' }); }
    if (id === 'authoring') descriptor.operations.validate = { execute: args => validateDeck(args.deck, args.sources || []) };
    if (id === 'study') {
      // One assistant request as a Job of this context (default on for `mode: 'terms'` when admitted; `runtime.pilot.assist` for other modes): internal like `recover`, started only by the assistant service of the host.
      descriptor.writes['assist.job'] = []; descriptor.transactions['assist.job'] = [];
      descriptor.operations['assist.job'] = { execute: (args, context) => runAssistJob(context, { ...args, outputs: work.jobOutputs }) };
    }
    if (id === 'notes') {
      // The letter of a settled recap Job (its definition's settled-event sink): written on its own, so a failed letter never changes how the Job ended.
      descriptor.writes['note.daily.letter'] = writesFor(id, 'note.daily.letter'); descriptor.transactions['note.daily.letter'] = participantsFor(id);
      descriptor.operations['note.daily.letter'] = { execute: (args, context) => basePorts(id, 'note.daily.letter', context).state.update(state => { notify(state, args.letter); }) };
    }
    if (id === 'audio') {
      Object.assign(descriptor.operations, audio.createAudioOperations(root, work, sessions));
      descriptor.writes.recover = writesFor(id, 'audio.import'); descriptor.transactions.recover = participantsFor(id);
      descriptor.operations.recover = { execute: (args, context) => { const ports = basePorts(id, 'audio.import', context); return ports.audioServices.recoverAudioBatches(ports.worker, { again: args?.again === true }).then(() => ({ recovered: true })); } };
      // The jobs context reads a folder again after an archived job is unarchived (the grant `jobs → audio: recover`).
      routes.set('recover', { api: 'audio.v1', operation: 'recover' });
      descriptor.operations['settings.resolved'] = { execute: (_args, context) => basePorts(id, 'audio.settings.get', context).worker.audioSettings() };
    }
    if (id === 'generation') for (const name of ['selection.supplement', 'selection.get', 'selection.commit', 'selection.review', 'selection.start', 'selection.status', 'selection.jobs', 'selection.saveAnswer']) {
      descriptor.operations[name] = { ...selectionSchemas[name], requiresModel: ['selection.supplement', 'selection.review', 'selection.start'].includes(name), execute: (args, context) => {
        // Passage supplementation runs as an ordinary background job: the job table, queue, notice and inbox of every generation job.
        const jobPorts = ['selection.start', 'selection.status', 'selection.jobs'].includes(name) ? (() => {
          const started = basePorts('generation', 'selection.start', context);
          return { work: { jobs: work.jobs, queues: work.queues, settled: work.settled, generationControllers: work.generationControllers, generationMessengers: work.generationMessengers, jobOutputs: work.jobOutputs },
            jobServices: { activeJob: jobServices.activeJob, pruneJobs: jobServices.pruneJobs, publicJob: jobServices.publicJob }, runtime: started.runtime,
            mail: update => started.state.update(update), announce: started.announceJob };
        })() : undefined;
        const selectionOwner = generation.createSelectionOperations({ root, read: context.state.read, update: context.state.update, complete: instant.models(context.services, { ledger, feature: featureOf('generation', name), action: `generation.${name}` }).complete, active: work.selectionActive, workOwner: context.services.workOwner || owner, jobs: jobPorts,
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
      descriptor.operations[name] = { ...translationJobSchemas[name], requiresModel: name === 'translation.start', canRunWithoutModel: () => true, execute: (args, context) => {
        const started = basePorts('generation', 'translation.start', context);
        const handlers = generation.createTranslationJobs({ root, workOwner: context.services.workOwner || owner, complete: instant.models(context.services, { ledger, feature: featureOf('generation', 'translation.start'), action: 'generation.translation.start' }).complete,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request) },
        { work: { jobs: work.jobs, queues: work.queues, settled: work.settled, generationControllers: work.generationControllers, jobControls: work.jobControls, jobOutputs: work.jobOutputs },
          jobServices: { activeJob: jobServices.activeJob, pruneJobs: jobServices.pruneJobs, publicJob: jobServices.publicJob }, mail: update => started.state.update(update), announce: started.announceJob,
          runtime: started.runtime });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
    }
    // The exam blueprint build (3.1 step 2): a job kind of the generation context behind runtime.pilot.examBlueprint; the blueprint itself is a material saved through the materials context.
    if (id === 'generation') for (const name of Object.keys(blueprintJobSchemas)) {
      descriptor.operations[name] = { ...blueprintJobSchemas[name], requiresModel: true, canRunWithoutModel: args => args.estimate === true, execute: (args, context) => {
        const started = basePorts('generation', 'blueprint.build', context);
        const handlers = generation.createBlueprintJobs({ runtime: started.runtime, read: started.state.read, work: { jobs: work.jobs }, activeJob: jobServices.activeJob,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request) });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
    }
    if (id === 'generation') { descriptor.writes['blueprint.build'] = writesFor(id, 'blueprint.build'); descriptor.transactions['blueprint.build'] = participantsFor(id); }
    // The 课程总纲 build (step 2 of the course outline): a job kind of the generation context; the outline itself is a material saved through the materials context.
    if (id === 'generation') for (const name of Object.keys(courseOutlineJobSchemas)) {
      descriptor.operations[name] = { ...courseOutlineJobSchemas[name], requiresModel: true, execute: (args, context) => {
        const started = basePorts('generation', 'courseOutline.build', context);
        const handlers = generation.createCourseOutlineJobs({ runtime: started.runtime, read: started.state.read, work: { jobs: work.jobs }, activeJob: jobServices.activeJob,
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
      descriptor.operations[name] = { ...courseBookJobSchemas[name], requiresModel: true, execute: (args, context) => {
        const started = basePorts('generation', 'courseBook.build', context);
        const handlers = generation.createCourseBookJobs({ runtime: started.runtime, read: started.state.read, work: { jobs: work.jobs }, activeJob: jobServices.activeJob,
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
      descriptor.operations[name] = { ...courseBookAiJobSchemas[name], requiresModel: true, execute: (args, context) => {
        const started = basePorts('generation', 'courseBook.explain', context);
        const handlers = generation.createCourseBookAiJobs({ runtime: started.runtime, read: started.state.read,
          materials: (action, payload, request) => context.invoke('materials.v1', action.replace(/^materials\./, ''), payload, request) });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
      descriptor.writes[name] = writesFor(id, name); descriptor.transactions[name] = participantsFor(id);
    }
    // 分析题答案卡 (M5): a job kind of the generation context; the card is saved beside its question by the bank context (card.answerCard.set).
    if (id === 'generation') for (const name of Object.keys(answerCardJobSchemas)) {
      descriptor.operations[name] = { ...answerCardJobSchemas[name], requiresModel: true, execute: (args, context) => {
        const started = basePorts('generation', 'answerCard.build', context);
        const handlers = generation.createAnswerCardJobs({ runtime: started.runtime, read: started.state.read, work: { jobs: work.jobs }, activeJob: jobServices.activeJob,
          bank: (action, payload, request) => context.invoke('bank.v1', action, payload, request) });
        return handlers[`generation.${name}`](args, context.services);
      } };
      descriptor.aliases[`generation.${name}`] = name;
      descriptor.writes[name] = writesFor(id, name); descriptor.transactions[name] = participantsFor(id);
    }
    // Interactive Companions (`generation.companion.build`): 4-stage cross-discipline lesson HTML build; Stage 4 commits course record, projected source and cards atomically.
    if (id === 'generation') for (const name of Object.keys(companionJobSchemas)) {
      descriptor.operations[name] = { ...companionJobSchemas[name], requiresModel: true, canRunWithoutModel: args => args.estimate === true, execute: (args, context) => {
        const started = basePorts('generation', 'companion.build', context);
        const handlers = generation.createCompanionJobs({
          root,
          runtime: started.runtime,
          read: started.state.read,
          work: { jobs: work.jobs },
          activeJob: jobServices.activeJob,
          registerCompanion: payload => {
            const commitPorts = basePorts('generation', 'companion.commit', context.background());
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
      descriptor.operations[name] = { ...courseOrganizeJobSchemas[name], requiresModel: false, canRunWithoutModel: () => true, execute: (args, context) => {
        const started = basePorts('generation', 'course.organize.start', context);
        const bgContext = context.background();
        const handlers = generation.createCourseOrganizeJobs({
          runtime: started.runtime,
          read: started.state.read,
          work: { jobs: work.jobs },
          activeJob: jobServices.activeJob,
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
            const commitPorts = basePorts('generation', 'course.organize.commit', bgContext);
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
      descriptor.operations['material.links.list'] = { execute: (args, context) => { const state = basePorts(id, 'material.links.list', context).state;
        const owner = materials.createMaterialsOperations({ root, read: state.view, update: state.update, bankCards: filter => bank.createBankOperations().cards.execute(filter, context) }); return owner.handlers['materials.links.list'](args, context.services); } };
    }
    descriptor.dispose = () => {
      for (const [action, route] of routes) if (route.api === `${id}.v1`) routes.delete(action);
      if (id === 'generation' || id === 'audio') {
        for (const job of work.jobs.values()) if (jobServices.activeJob(job) && (id === 'audio' ? ['audio-import', 'pdf-convert'].includes(job.type) : !job.type || ['draft-publish', 'draft-repair', 'supplement', 'translation'].includes(job.type))) { job.cancelRequestedAt ||= new Date().toISOString(); work.generationControllers.get(job.id)?.abort(new Error(`${id} plugin unloaded; approved content retained`)); }
        if (id === 'generation') for (const running of work.selectionActive.values()) running.controller?.abort(new Error('Generation plugin unloaded'));
        if (id === 'audio') { void sessions.activeSession(root)?.stop('音频插件已卸载'); sessions.clear(); }
      }
      if (id === 'materials') {
        for (const job of work.jobs.values()) {
          if (jobServices.activeJob(job) && ['material-classify', 'material-organize'].includes(job.type)) {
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
      const scope = new Context(), previousDispose = descriptor.dispose;
      for (const definition of definitions[id]) runtime.registerJob(scope, `${id}.v1`, definition);
      descriptor.dispose = async () => { await scope.fiber.dispose(); previousDispose(); };
    }
    runtime.registerParticipant(`${id}.v1`, { name: `${id}.state`, fields: fields[id], validate: state => state });
    if (id === 'materials') {
      runtime.registerParticipant('materials.v1', { name: 'materials.selection', fields: ['sources', 'documents'], validate: (state, args) => materials.validateSelection(state, args.selection) });
      runtime.registerParticipant('materials.v1', { name: 'materials.evidence', fields: ['sources'], validate: state => state.sources });
    }
    return dispose;
  } };
}

export function createStudyRuntime(root, { contexts: selected = fullContextIds, ...options } = {}) {
  const runtime = new StudyRuntime(root, { services: options, storage: options.storage }), environment = createBuiltinEnvironment(root, runtime);
  for (const id of selected) environment.install(id);
  return runtime;
}
