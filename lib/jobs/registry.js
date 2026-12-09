import { EXECUTION_MODES, PAUSE_MODES, RECOVERY_MODES } from './constants.js';

/** @typedef {{
 *   cancel: boolean, retry: boolean, set: boolean,
 *   pauseMode: (typeof PAUSE_MODES)[number], recoveryMode: (typeof RECOVERY_MODES)[number],
 *   executionModes: readonly (typeof EXECUTION_MODES)[number][]
 * }} JobCapabilities */
/** The registry checks that domain adapters are callable. The lifecycle owns their arguments and invocation. */
/** @typedef {(...args: never[]) => unknown} JobAdapter */
/** @typedef {{channel: string, deliver: JobAdapter, idempotent?: boolean}} NoticeAdapter */
/** @typedef {{
 *   kind: string, version?: number, run?: JobAdapter, load?: JobLoader, hostExecutor?: boolean,
 *   capabilities?: (Partial<JobCapabilities> & Record<string, unknown>) | null,
 *   admit?: JobAdapter, checkRetry?: JobAdapter, legacyId?: JobAdapter,
 *   legacyFields?: readonly string[], persistence?: {open: JobAdapter} | null,
 *   initialPresentation?: JobAdapter, notifications?: readonly NoticeAdapter[]
 * } & Record<string, unknown>} JobDefinition */
/** @typedef {JobDefinition & {version: number, run: JobAdapter}} RunnableJobDefinition */
/** @typedef {Readonly<RunnableJobDefinition & {scope: string, hostExecutor: boolean,
 *   capabilities: Readonly<JobCapabilities>}>} RegisteredJob */
/** @typedef {() => JobDefinition | null | undefined | PromiseLike<JobDefinition | null | undefined>} JobLoader */
/** @typedef {() => Promise<void>} RemoveRegistration */
/** @typedef {{effect: (setup: () => RemoveRegistration) => unknown}} RegistrationContext */
/** @typedef {{scope: string, kind: string, loader: JobLoader, pending: Promise<RegisteredJob> | null,
 *   resolved: RegisteredJob | null, removed: boolean}} LazyJob */

// Accessors the kernel defines on every work.jobs record; a definition cannot shadow them.
const RESERVED_FIELDS = ['root', 'contract', 'id', 'type', 'status', 'stage', 'startedAt', 'finishedAt', 'constructor', 'prototype'];
/** @param {unknown} key */
const legacyFieldValid = key => typeof key === 'string' && /^[a-zA-Z][\w]*$/.test(key) && !RESERVED_FIELDS.includes(key);

/** @param {JobDefinition | null | undefined} definition @returns {definition is RunnableJobDefinition} */
const isRunnable = definition => !!definition?.kind && typeof definition.version === 'number' &&
  Number.isSafeInteger(definition.version) && definition.version >= 1 && typeof definition.run === 'function';

/** @param {string} scope @param {JobDefinition | null | undefined} definition @returns {RegisteredJob} */
function validateDefinition(scope, definition) {
  if (!isRunnable(definition)) {
    throw new Error('Invalid job definition');
  }
  if (definition.hostExecutor !== undefined && typeof definition.hostExecutor !== 'boolean') throw new Error('Invalid host executor policy');
  const hostExecutor = definition.hostExecutor === true;
  /** @type {JobCapabilities} */
  const capabilities = {
    cancel: true, pauseMode: 'unsupported', recoveryMode: 'none', retry: false, set: false,
    executionModes: hostExecutor ? [] : ['direct'], ...definition.capabilities,
  };
  if (!PAUSE_MODES.includes(capabilities.pauseMode) || !Array.isArray(capabilities.executionModes) || capabilities.executionModes.some(mode => !EXECUTION_MODES.includes(mode))) {
    throw new Error('Unsupported runtime definition capability');
  }
  if (hostExecutor && capabilities.executionModes.length) throw new Error('Host executor definitions must be model-free');
  if (definition.admit !== undefined && typeof definition.admit !== 'function') throw new Error('Invalid admission adapter');
  if (definition.checkRetry !== undefined && typeof definition.checkRetry !== 'function') throw new Error('Invalid retry check');
  if (definition.legacyId !== undefined && typeof definition.legacyId !== 'function') throw new Error('Invalid legacy id');
  if (definition.legacyFields !== undefined && (!Array.isArray(definition.legacyFields) || !definition.legacyFields.every(legacyFieldValid))) {
    throw new Error('Invalid legacy presentation fields');
  }
  if (!RECOVERY_MODES.includes(capabilities.recoveryMode) || (capabilities.recoveryMode !== 'none' && typeof definition.persistence?.open !== 'function')) {
    throw new Error('Persistent recovery requires S1-5 admission');
  }
  if (definition.persistence && typeof definition.persistence.open !== 'function') throw new Error('Invalid persistence adapter');
  if (hostExecutor && (definition.persistence || capabilities.recoveryMode !== 'none')) {
    throw new Error('Host executor definitions cannot persist attempts');
  }
  if (definition.initialPresentation !== undefined && typeof definition.initialPresentation !== 'function') throw new Error('Invalid initial presentation');
  // In-process settlement sinks (used when the job is not durable). A definition with `persistence` declares them in addition to the sinks of its port (used when it is durable,
  // lib/jobs/notices.js checks that the two lists match when the port is opened), so there each sink also says whether it is idempotent and its channel is unique.
  if (definition.notifications !== undefined && (!Array.isArray(definition.notifications)
    || definition.notifications.some(sink => typeof sink?.channel !== 'string' || !sink.channel || typeof sink.deliver !== 'function')
    || (definition.persistence && (definition.notifications.some(sink => typeof sink.idempotent !== 'boolean')
      || new Set(definition.notifications.map(sink => sink.channel)).size !== definition.notifications.length)))) {
    throw new Error('Invalid notification adapters');
  }
  return Object.freeze({ ...definition, hostExecutor, scope, capabilities: Object.freeze(structuredClone(capabilities)) });
}

/** Definitions, not a second jobs table. Every registration is a Cordis effect.
 * @param {(entry: RegisteredJob) => void | PromiseLike<void>} onRemove
 */
export function createJobRegistry(onRemove) {
  /** @type {Map<string, RegisteredJob>} */
  const definitions = new Map();
  /** @type {Map<string, LazyJob>} */
  const lazyEntries = new Map();
  /** @param {string} scope @param {string | undefined} kind */
  const key = (scope, kind) => `${scope}:${kind}`;

  /** @param {RegistrationContext} ctx @param {string} scope @param {string} kind @param {JobLoader} loader */
  function registerLazy(ctx, scope, kind, loader) {
    if (typeof ctx?.effect !== 'function' || !scope) throw new Error('Job registration requires a Cordis scope');
    if (typeof kind !== 'string' || !kind || typeof loader !== 'function') throw new Error('Invalid lazy job definition');
    const name = key(scope, kind);
    if (definitions.has(name) || lazyEntries.has(name)) throw new Error(`Job definition conflict: ${name}`);
    /** @type {LazyJob} */
    const lazy = { scope, kind, loader, pending: null, resolved: null, removed: false };
    lazyEntries.set(name, lazy);
    /** @type {Promise<void> | undefined} */
    let closing;
    const remove = () => {
      if (!closing) {
        lazy.removed = true;
        if (lazyEntries.get(name) === lazy) lazyEntries.delete(name);
        if (lazy.resolved && definitions.get(name) === lazy.resolved) {
          definitions.delete(name);
          closing = Promise.resolve(onRemove(lazy.resolved));
        } else {
          closing = Promise.resolve();
        }
      }
      return closing;
    };
    ctx.effect(() => remove);
    return remove;
  }

  return Object.freeze({
    /** @param {RegistrationContext} ctx @param {string} scope @param {JobDefinition} definition */
    register(ctx, scope, definition) {
      if (typeof ctx?.effect !== 'function' || !scope) throw new Error('Job registration requires a Cordis scope');
      if (definition && typeof definition.load === 'function' && definition.run === undefined) {
        return registerLazy(ctx, scope, definition.kind, definition.load);
      }
      const entry = validateDefinition(scope, definition);
      const name = key(scope, definition.kind);
      if (definitions.has(name) || lazyEntries.has(name)) throw new Error(`Job definition conflict: ${name}`);
      definitions.set(name, entry);
      /** @type {Promise<void> | undefined} */
      let closing;
      const remove = () => {
        if (!closing) { if (definitions.get(name) === entry) definitions.delete(name); closing = Promise.resolve(onRemove(entry)); }
        return closing;
      };
      ctx.effect(() => remove);
      return remove;
    },
    registerLazy,
    /** @param {string} scope */
    removeScope(scope) {
      for (const [name, lazy] of [...lazyEntries.entries()]) {
        if (lazy.scope === scope) {
          lazy.removed = true;
          lazyEntries.delete(name);
        }
      }
      const selected = [...definitions.entries()].filter(([, entry]) => entry.scope === scope);
      for (const [name] of selected) definitions.delete(name);
      return Promise.all(selected.map(([, entry]) => onRemove(entry)));
    },
    /** @param {string} scope @param {string} kind */
    get(scope, kind) { const definition = definitions.get(key(scope, kind)); if (!definition) throw new Error(`Job definition unavailable: ${scope}:${kind}`); return definition; },
    /** @param {string} scope @param {string} kind */
    async resolve(scope, kind) {
      const name = key(scope, kind);
      const existing = definitions.get(name);
      if (existing) return existing;
      const lazy = lazyEntries.get(name);
      if (!lazy || lazy.removed) throw new Error(`Job definition unavailable: ${name}`);
      if (!lazy.pending) {
        lazy.pending = (async () => {
          try {
            const loaded = await lazy.loader();
            if (loaded?.kind !== kind) throw new Error(`Lazy job kind mismatch: expected ${kind}, got ${loaded?.kind}`);
            const entry = validateDefinition(scope, loaded);
            if (lazy.removed || lazyEntries.get(name) !== lazy) {
              throw new Error(`Job definition unavailable: ${name}`);
            }
            lazy.resolved = entry;
            lazyEntries.delete(name);
            definitions.set(name, entry);
            return entry;
          } catch (error) {
            lazy.pending = null;
            throw error;
          }
        })();
      }
      return lazy.pending;
    },
    /** @param {RegisteredJob | string} entryOrScope @param {string} [kind] */
    has(entryOrScope, kind) {
      if (typeof entryOrScope === 'string') {
        const name = key(entryOrScope, kind);
        return definitions.has(name) || lazyEntries.has(name);
      }
      return definitions.get(key(entryOrScope.scope, entryOrScope.kind)) === entryOrScope;
    },
    /** @param {string} [scope] */
    kinds(scope) {
      const out = [];
      for (const entry of definitions.values()) {
        if (scope === undefined || entry.scope === scope) out.push(entry.kind);
      }
      for (const lazy of lazyEntries.values()) {
        if (scope === undefined || lazy.scope === scope) out.push(lazy.kind);
      }
      return out;
    },
  });
}
