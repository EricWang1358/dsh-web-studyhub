import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Store, isStoreShared } from './store.js';
import { createRuntimeWork } from './runtime/work.js';
import { createJobLifecycle } from './jobs/lifecycle.js';
import { hostOnlyJobExecutor } from './jobs/executor.js';
import { createTaskService } from './runtime/tasks.js';
import { preparedModelHost } from './runtime/models.js';
import { workOwnedBy } from './runtime/work-ownership.js';
import { checkSchema, validate, warnSchema } from './runtime/schema.js';
import { validLanguage } from './language.js';
import { localizeAppResponse, localizedAppError } from './application-messages.js';

const clone = value => value === undefined ? undefined : structuredClone(value);
/** A copy to write on. What the store shares cannot be written (it is deep-frozen), so it is handed on as it is: a transaction pays for the records
 * it may change, not for the whole library. A list is always a new one, so adding to the copy leaves the original alone. */
const writableCopy = value => value === null || typeof value !== 'object' ? value : Array.isArray(value) ? value.map(writableCopy) : isStoreShared(value) ? value : structuredClone(value);
const objectSchema = Object.freeze({ type: 'object', additionalProperties: true });
const defaultJobExecutor = hostOnlyJobExecutor();

/** Public capability registry. Domain handlers receive only their owned state port. */
export class StudyRuntime {
  #store;
  #domains = new Map();
  #actions = new Map();
  #actionCandidates = new Map();
  #services;
  #participants = new Map();
  #tasks;
  #jobs;
  #workOwner = Symbol('study-runtime');
  #cancelledOwners = new Set();
  #instanceId = randomUUID().slice(0, 8);
  #disposed = false;
  #lastCancelMs = null;
  #lastDisposeMs = null;
  #lazyTelemetry = null;
  constructor(root, { services = {}, storage, ...requestServices } = {}) {
    this.#store = storage || new Store(root);
    this.#store.retainCache?.(this.#workOwner);
    this.#services = { ...services, ...requestServices };
    this.work = createRuntimeWork();
    this.#tasks = createTaskService(root, this.work);
    this.#jobs = createJobLifecycle(root, this.work);
  }
  get storage() { return this.#store; }
  cancelOwner(owner) {
    const started = performance.now();
    if (owner !== undefined) this.#cancelledOwners.add(owner);
    this.#tasks.cancelOwner(owner);
    const stoppingJobs = this.#jobs.cancelOwner(owner);
    for (const [key, pending] of this.work.selectionActive) if (workOwnedBy(pending, owner)) {
      pending.controller.abort(new Error('Work owner unloaded'));
      this.work.selectionActive.delete(key);
    }
    for (const job of this.work.jobs.values()) if (workOwnedBy(job, owner) && ['queued', 'running', 'cancelling'].includes(job.status)) {
      job.cancelRequestedAt ||= new Date().toISOString();
      this.work.generationControllers.get(job.id)?.abort(new Error('Work owner unloaded'));
    }
    for (const job of [...this.work.workflowTeachingJobs.values(), ...this.work.workflowSkeletonJobs.values()])
      if (workOwnedBy(job, owner)) job.cancelled = true;
    for (const [key, pending] of this.work.prepPending) if (workOwnedBy(pending, owner)) {
      clearTimeout(pending.timer); this.work.prepPending.delete(key);
    }
    for (const tasks of this.work.coachTasks.values()) for (const task of tasks) if (workOwnedBy(task, owner)) task.cancelled = true;
    for (const [key, pending] of this.work.noteJobs) if (workOwnedBy(pending, owner)) {
      pending.cancelled = true; pending.controller?.abort(new Error('Work owner unloaded'));
      this.work.noteJobs.delete(key);
    }
    const session = this.liveSessions?.activeSession(this.#store.root);
    const combined = session && workOwnedBy(session, owner)
      ? Promise.all([stoppingJobs, session.stop('学习插件已关闭，实录已保存')])
      : Promise.resolve(stoppingJobs);
    return combined.finally(() => {
      this.#lastCancelMs = Math.round((performance.now() - started) * 1000) / 1000;
    });
  }
  replaceStorage(storage) {
    this.#store.releaseCache?.(this.#workOwner);
    this.#store = storage;
    this.#store.retainCache?.(this.#workOwner);
    for (const domain of this.#domains.values()) domain.state = this.#scoped(domain.fields);
  }
  #scoped(fields) {
    if (this.#store.scoped) return this.#store.scoped(fields);
    const project = (state, wanted) => Object.fromEntries(fields.filter(field => !Array.isArray(wanted) || wanted.includes(field)).map(field => [field, clone(state[field])]));
    return Object.freeze({ read: async wanted => { const state = await this.#store.read(); return { revision: state.revision, ...project(state, wanted) }; },
      update: update => this.#store.update(async state => { const owned = project(state), value = await update(owned); for (const field of fields) state[field] = clone(owned[field]); return value; }) });
  }
  /** Only the administrative library facade receives these backup operations. */
  backupPort() { return Object.freeze({ export: async () => { if (this.#store.load) { const entry = await this.#store.load(); this.#store.assertWritable?.(entry); } return this.#store.read(); }, restore: (backup, options) => this.#store.restore(backup, options),
    listRestorePoints: () => this.#store.listRestorePoints ? this.#store.listRestorePoints() : Promise.resolve({ retention: { daily: 7, weekly: 4 }, totalExtraBytes: 0, points: [] }),
    restorePoint: id => this.#store.restoreFromPoint(id),
    stamp: () => this.#store.stamp(), inspect: async () => {
      const entry = this.#store.load ? await this.#store.load() : null;
      // `state` is the committed library the store caches: shared and read-only, never copied for the snapshot.
      return { stamp: entry?.stamp ?? await this.#store.stamp(), storageIssues: entry?.storageIssues || [], state: entry?.state };
    } }); }
  registerJob(ctx, api, definition) {
    if (![...this.#domains.values()].some(domain => domain.api === api)) throw new Error(`Capability unavailable: ${api}`);
    return this.#jobs.register(ctx, api, definition);
  }
  registerLazyJob(ctx, api, kind, loader) {
    if (![...this.#domains.values()].some(domain => domain.api === api)) throw new Error(`Capability unavailable: ${api}`);
    return this.#jobs.register(ctx, api, { kind, load: loader });
  }
  setLazyTelemetry(reader) {
    this.#lazyTelemetry = typeof reader === 'function' ? reader : null;
  }
  register(definition, { lenientSchemas = false } = {}) {
    const { id, version = 1, operations = {}, collections = [], dependencies = [], aliases = {} } = definition;
    if (!/^[a-z][a-z0-9-]*$/.test(id) || !Number.isInteger(version) || version < 1) throw new Error('Invalid context identity');
    if (this.#domains.has(id)) throw new Error(`Context registration conflict: ${id}`);
    const api = `${id}.v${version}`;
    const cleanOperations = new Map(Object.entries(operations).map(([name, operation]) => [name,
      typeof operation === 'function' ? { execute: operation } : operation]));
    // A schema keyword the validator does not enforce is refused here, not ignored later; the public forLibrary(...).register of outside plugins only warns (lib/runtime/schema.js).
    const checkOf = lenientSchemas ? warnSchema : checkSchema;
    for (const [name, operation] of cleanOperations) { checkOf(operation.input, `${id}.${name} input`); checkOf(operation.output, `${id}.${name} output`); }
    const routes = new Map();
    for (const name of cleanOperations.keys()) routes.set(`${id}.${name}`, { name, priority: 0 });
    // Explicit public aliases can select an optional richer provider without
    // adding a reverse dependency to either provider's qualified API.
    for (const [action, alias] of Object.entries(aliases)) {
      const route = typeof alias === 'string' ? { name: alias, priority: 0 } : { name: alias?.operation, priority: alias?.priority };
      if (!cleanOperations.has(route.name) || !Number.isInteger(route.priority) || route.priority < 0)
        throw new Error(`Invalid action alias: ${action}`);
      routes.set(action, route);
    }
    for (const [action, route] of routes) if ((this.#actionCandidates.get(action) || []).some(candidate => candidate.priority === route.priority))
      throw new Error(`Action registration conflict: ${action}`);
    const fields = definition.fields || collections.map(collection => typeof collection === 'string' ? collection : collection.name);
    for (const field of fields) if ([...this.#domains.values()].some(domain => domain.fields.includes(field)))
      throw new Error(`Collection ownership conflict: ${field}`);
    const collectionDisposers = [];
    let domain;
    try {
      for (const collection of collections) {
        const name = typeof collection === 'string' ? collection : collection.name;
        collectionDisposers.push(this.#store.registerCollection(name, typeof collection === 'string' ? { mode: 'item' } : collection));
      }
      const state = this.#scoped(fields);
      domain = { id, api, definition, operations: cleanOperations, dependencies: [...dependencies], state, fields, collectionDisposers, workOwner: Symbol(id) };
    } catch (error) {
      for (const dispose of collectionDisposers.reverse()) dispose();
      throw error;
    }
    this.#domains.set(id, domain);
    for (const [action, route] of routes) {
      const candidates = [...(this.#actionCandidates.get(action) || []), { api, ...route }].sort((a, b) => b.priority - a.priority);
      this.#actionCandidates.set(action, candidates);
      this.#actions.set(action, candidates[0]);
    }
    let disposed = false;
    domain.dispose = () => {
      if (disposed) return;
      disposed = true;
      this.#tasks.cancelDomain(api);
      const stoppingJobs = this.#jobs.cancelDomain(api);
      this.#domains.delete(id);
      for (const action of routes.keys()) {
        const candidates = this.#actionCandidates.get(action).filter(route => route.api !== api);
        if (candidates.length) { this.#actionCandidates.set(action, candidates); this.#actions.set(action, candidates[0]); }
        else { this.#actionCandidates.delete(action); this.#actions.delete(action); }
      }
      for (const [name, participant] of this.#participants) if (participant.api === api) this.#participants.delete(name);
      for (const dispose of collectionDisposers) dispose();
      return Promise.all([stoppingJobs, definition.dispose?.()]);
    };
    return domain.dispose;
  }
  async invoke(api, name, args = {}, requestServices = {}) {
    return this.#invoke(api, name, args, requestServices);
  }
  async #invoke(api, name, args, requestServices, snapshot) {
    if (args.uiLanguage !== undefined) {
      if (!validLanguage(args.uiLanguage)) throw new Error('Unsupported interface language');
      const { uiLanguage, ...payload } = args;
      return this.#invoke(api, name, payload, { ...requestServices, language: uiLanguage }, snapshot);
    }
    const domain = [...this.#domains.values()].find(candidate => candidate.api === api);
    if (!domain) throw new Error(`Capability unavailable: ${api}`);
    const operation = domain.operations.get(name);
    if (!operation) throw new Error(`Operation unavailable: ${api}.${name}`);
    validate(args, operation.input || objectSchema);
    const { storage: _storage, contexts: _contexts, runtime: _runtime, ...request } = { ...this.#services, ...requestServices };
    const services = Object.freeze(request);
    if (operation.requiresModel && !services.complete && !await operation.canRunWithoutModel?.(args, domain.state))
      return { available: false, reason: 'model_unavailable', api, operation: name };
    const context = this.#context(domain, name, services, snapshot);
    try {
      const result = await operation.execute(args, context);
      if (operation.output) validate(result, operation.output, 'result');
      return localizeAppResponse(operation.ownsResult ? result : clone(result), name, services.language);
    } catch (error) { throw localizedAppError(error, services.language); }
  }
  #context(domain, name, services, snapshot) {
    const api = domain.api;
    const writable = () => { if (snapshot) throw new Error('A committed read snapshot is read-only'); };
    const authorize = (dependencyApi, dependencyOperation) => {
      if (dependencyApi !== api && !domain.dependencies.includes(dependencyApi))
        throw new Error(`Dependency ${dependencyApi} is not declared by ${api}`);
      const grant = domain.definition.grants?.[dependencyApi];
      if (dependencyApi !== api && grant && !grant.includes(dependencyOperation))
        throw new Error(`Operation ${dependencyApi}.${dependencyOperation} is not granted to ${api}`);
    };
    // view: the committed values themselves (frozen by the store), for readers that never write to what they get.
    const view = async wanted => {
      const current = snapshot || await this.#store.read();
      return { revision: current.revision, ...Object.fromEntries(domain.fields.filter(field => !Array.isArray(wanted) || wanted.includes(field))
        .map(field => [field, current[field] ?? (this.#store.collections?.has(field) ? [] : undefined)])) };
    };
    const state = Object.freeze({ view, read: snapshot ? async wanted => ({ revision: snapshot.revision,
      ...Object.fromEntries(domain.fields.filter(field => !Array.isArray(wanted) || wanted.includes(field)).map(field => [field, clone(snapshot[field] ?? (this.#store.collections?.has(field) ? [] : undefined))])) }) : domain.state.read,
    update: update => {
      writable();
      try { this.#assertActive(domain, services); } catch (error) { return Promise.reject(error); }
      return domain.state.update(async owned => {
        this.#assertActive(domain, services);
        const result = await update(owned);
        this.#assertActive(domain, services);
        return result;
      });
    } });
    const workOwner = services.workOwner ?? this.#workOwner;
    return Object.freeze({ api, state, services,
      background: () => { writable(); this.#assertActive(domain, services); return this.#context(domain, name, { ...services, signal: undefined }); },
      hasCapability: dependencyApi => [...this.#domains.values()].some(target => target.api === dependencyApi),
      hasContext: id => this.#domains.has(id),
      jobs: this.#jobs.scoped({ owner: workOwner, domain: api, executor: services.jobExecutor || defaultJobExecutor,
        modelHost: preparedModelHost(services),
        resourceScope: services.providerResources?.forDomain(workOwner, api),
        assertActive: () => this.#assertActive(domain, services) }),
      ...(domain.id === 'jobs' ? { runtimeJobs: Object.freeze({ compatible: id => this.#jobs.compatible(id, workOwner, { ...services, jobModelHost: preparedModelHost(services) }), visible: id => this.#jobs.visible(id, workOwner) }) } : {}),
      work: this.#tasks.scoped(workOwner, api, () => this.#assertActive(domain, services)),
      readSnapshot: async (apis, fields, shared = false) => {
        this.#assertActive(domain, services);
        for (const target of apis) authorize(target, 'state.read');
        const current = snapshot || await this.#store.read();
        return Promise.all(apis.map(target => this.#invoke(target, 'state.read', { ...(fields ? { fields } : {}), ...(shared ? { shared: true } : {}) }, services, current)));
      },
      coordinate: (argumentsValue, update, participants = [], replay) => { writable(); return this.#coordinate(domain, argumentsValue, update, participants, replay, services); },
      transaction: (update, participants = [], fields = [], changed = null) => { writable(); return this.#transaction(domain, name, update, participants, fields, services, changed); },
      mutate: (dependencyApi, dependencyOperation, state, args) => {
        writable();
        if (dependencyApi !== api && (!domain.dependencies.includes(dependencyApi) || !domain.definition.grants?.[dependencyApi]?.includes(dependencyOperation)))
          throw new Error(`Operation ${dependencyApi}.${dependencyOperation} is not granted to ${api}`);
        const target = [...this.#domains.values()].find(candidate => candidate.api === dependencyApi);
        if (!target?.definition.mutate) throw new Error(`Mutation unavailable: ${dependencyApi}.${dependencyOperation}`);
        const fields = target.definition.readFields || target.fields;
        // The mutation writes on a copy, so `state` stays what it was and is what the copy is compared with.
        const before = Object.fromEntries(fields.map(field => [field, state[field] ?? target.definition.defaults?.[field]]));
        const projected = Object.fromEntries(fields.map(field => [field, writableCopy(before[field])]));
        // An error marked keepsWrites: <this operation> (lib/runtime/builtins.js) keeps what the operation wrote before it failed the call; a mark naming another operation, or none, is an ordinary failure.
        let result, failure = null;
        try { result = target.definition.mutate(dependencyOperation, projected, args, this.#context(target, dependencyOperation, services)); }
        catch (error) { if (error?.keepsWrites !== dependencyOperation) throw error; failure = error; }
        for (const field of fields) if (!isDeepStrictEqual(projected[field], before[field])) {
          if (!target.definition.writes?.[dependencyOperation]?.includes(field)) throw new Error(`State field ${field} is read-only in ${dependencyApi}.${dependencyOperation}`);
          state[field] = projected[field];
        }
        if (failure) throw failure;
        return result;
      },
      invoke: (dependencyApi, dependencyOperation, dependencyArgs = {}, overrides = {}) => {
        authorize(dependencyApi, dependencyOperation);
        if (snapshot) return this.#invoke(dependencyApi, dependencyOperation, dependencyArgs, { ...services, ...overrides }, snapshot);
        return this.invoke(dependencyApi, dependencyOperation, dependencyArgs, { ...services, ...overrides });
      },
      capabilities: () => this.capabilities(services),
    });
  }
  #assertActive(domain, services) {
    if (this.#domains.get(domain.id) !== domain) throw new Error(`Capability unavailable: ${domain.api}`);
    if (this.#cancelledOwners.has(services.workOwner ?? this.#workOwner)) throw new Error('Work owner unloaded');
    services.signal?.throwIfAborted();
  }
  registerParticipant(api, { name, fields, validate }) {
    const domain = [...this.#domains.values()].find(candidate => candidate.api === api);
    if (!domain || fields.some(field => !domain.fields.includes(field))) throw new Error('Participant must use owned fields');
    if (this.#participants.has(name)) throw new Error(`Participant registration conflict: ${name}`);
    const participant = { api, fields: fields.slice(), validate };
    this.#participants.set(name, participant);
    return () => { if (this.#participants.get(name) === participant) this.#participants.delete(name); };
  }
  async #transaction(domain, operation, update, participantNames, writable, services, changed) {
    this.#assertActive(domain, services);
    const grants = domain.definition.transactions?.[operation] || [];
    const participants = participantNames.map(name => {
      const participant = this.#participants.get(name);
      if (!participant) throw new Error(`Transaction participant unavailable: ${name}`);
      if (participant.api !== domain.api && !domain.dependencies.includes(participant.api)) throw new Error(`Dependency ${participant.api} is not declared`);
      if (participant.api !== domain.api && !grants.includes(name)) throw new Error(`Transaction participant ${name} is not granted to ${domain.api}.${operation}`);
      return participant;
    });
    const allowed = new Set([...domain.fields, ...participants.flatMap(participant => participant.fields)]);
    return this.#store.update(async current => {
      this.#assertActive(domain, services);
      // Store.update supplies a private draft reconstructed from committed text.
      // Sharing that draft here avoids copying large writable histories twice.
      const projected = { ...clone(domain.definition.defaults || {}), ...Object.fromEntries([...allowed].map(field => [field,
        current[field] ?? clone(domain.definition.defaults?.[field])])) };
      projected.revision = current.revision;
      // A read-only field that arrives deep-frozen (the store's shared parsed shards) cannot be changed in place, so only
      // a replaced value needs a comparison; mutable copies are compared structurally via node:util isDeepStrictEqual.
      const guarded = Object.entries(projected).filter(([field]) => !allowed.has(field) || !writable.includes(field));
      const handed = new Map(guarded.filter(([, value]) => Object.isFrozen(value)));
      const before = new Map(guarded.filter(([field]) => !handed.has(field)).map(([field, value]) => [field, writableCopy(value)]));
      let value;
      try { value = await update(projected); }
      catch (error) {
        if (error instanceof TypeError && /read[- ]only|not extensible|Cannot (add|delete) property/.test(error.message))
          throw new Error(`A read-only state field was changed in ${domain.api}.${operation}: ${error.message}`);
        throw error;
      }
      this.#assertActive(domain, services);
      for (const field of new Set([...before.keys(), ...handed.keys(), ...Object.keys(projected)])) {
        if ((!allowed.has(field) || !writable.includes(field)) &&
            (handed.has(field) ? projected[field] === handed.get(field) : isDeepStrictEqual(projected[field], before.get(field)))) continue;
        if (!allowed.has(field)) throw new Error(`State field ${field} is not granted to ${domain.api}.${operation}`);
        if (!writable.includes(field)) throw new Error(`State field ${field} is read-only in ${domain.api}.${operation}`);
        if (this.#store.collections?.has(field) && !Array.isArray(projected[field])) throw new Error(`Invalid collection ${field}: expected an array`);
        current[field] = projected[field];
      }
      return value;
    }, changed, { reads: [...allowed], writes: writable.filter(field => allowed.has(field)) });
  }
  async #coordinate(domain, args, update, participantNames, replay, services) {
    this.#assertActive(domain, services);
    const participants = participantNames.map(name => {
      const participant = this.#participants.get(name);
      if (!participant) throw new Error(`Transaction participant unavailable: ${name}`);
      if (participant.api !== domain.api && !domain.dependencies.includes(participant.api)) throw new Error(`Dependency ${participant.api} is not declared`);
      return [name, participant];
    });
    return this.#store.update(async current => {
      this.#assertActive(domain, services);
      const owned = Object.fromEntries(domain.fields.map(field => [field, current[field] ?? []]));
      const receipt = replay?.(clone(owned));
      if (receipt !== undefined) return receipt;
      services.signal?.throwIfAborted();
      const checked = {};
      for (const [name, participant] of participants) {
        checked[name] = await participant.validate(Object.fromEntries(participant.fields.map(field => [field, clone(current[field] ?? [])])), args);
        services.signal?.throwIfAborted();
      }
      const value = await update(owned, Object.freeze(checked));
      this.#assertActive(domain, services);
      for (const field of domain.fields) {
        if (this.#store.collections.has(field) && !Array.isArray(owned[field])) throw new Error(`Invalid collection ${field}: expected an array`);
        current[field] = owned[field];
      }
      return value;
    }, null, { reads: [...new Set([...domain.fields, ...participants.flatMap(([, participant]) => participant.fields)])], writes: domain.fields });
  }
  async call(action, args = {}, services = {}) {
    if (action === 'runtime.describe') return this.describe();
    if (action === 'runtime.capabilities') return this.capabilities(services);
    const route = this.#actions.get(action);
    if (!route) throw new Error(`Capability unavailable: ${action}`);
    return this.invoke(route.api, route.name, args, services);
  }
  hasAction(action) { return ['runtime.describe', 'runtime.capabilities'].includes(action) || this.#actions.has(action); }
  disposeContext(id) { return this.#domains.get(id)?.dispose(); }
  contextIds() { return [...this.#domains.keys()]; }
  describe() {
    return [...this.#domains.values()].map(domain => ({ id: domain.id, api: domain.api,
      dependencies: domain.dependencies.slice(), operations: [...domain.operations].map(([name, operation]) => ({ name,
        description: operation.description || '', input: clone(operation.input || objectSchema),
        output: clone(operation.output || {}), requiresModel: !!operation.requiresModel })) }));
  }
  capabilities(services = {}) {
    const available = { ...this.#services, ...services };
    return this.describe().map(domain => ({ ...domain, available: true, operations: domain.operations.map(operation => ({
      ...operation, available: !operation.requiresModel || !!available.complete,
      ...(!operation.requiresModel || available.complete ? {} : { reason: 'model_unavailable' }),
    })) }));
  }
  static storeCacheDiagnostics() {
    return Store.cacheDiagnostics();
  }
  diagnostics() {
    return {
      instanceId: this.#instanceId,
      disposed: this.#disposed,
      domains: this.#domains.size,
      cancelledOwners: this.#cancelledOwners.size,
      lastCancelMs: this.#lastCancelMs,
      lastDisposeMs: this.#lastDisposeMs,
      prepTimers: this.work.prepPending.size,
      activeSelections: this.work.selectionActive.size,
      activeNoteJobs: this.work.noteJobs.size,
      settledWaiters: this.work.settled.size,
      storeCache: this.#store.cacheStats?.() || null,
      jobs: this.#jobs.diagnostics?.() || null,
      lazyLoad: this.#lazyTelemetry ? this.#lazyTelemetry() : null,
    };
  }
  dispose() {
    const started = performance.now();
    this.#disposed = true;
    for (const pending of this.work.selectionActive.values()) pending.controller?.abort(new Error('Runtime disposed'));
    this.work.selectionActive.clear();
    for (const pending of this.work.prepPending.values()) clearTimeout(pending.timer);
    this.work.prepPending.clear();
    for (const pending of this.work.noteJobs.values()) { pending.cancelled = true; pending.controller?.abort(new Error('Runtime disposed')); }
    this.work.noteJobs.clear();
    this.#tasks.dispose();
    const pending = [this.#jobs.dispose(), ...[...this.#domains.values()].map(domain => domain.dispose())];
    this.#participants.clear();
    return Promise.all(pending).finally(() => {
      this.#store.releaseCache?.(this.#workOwner);
      this.#lastDisposeMs = Math.round((performance.now() - started) * 1000) / 1000;
    });
  }
}
