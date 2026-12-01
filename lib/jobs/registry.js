const modes = ['unsupported', 'queued-only', 'checkpoint'];
const RECOVERY_MODES = ['none', 'retry-from-start', 'resume-checkpoint'], EXECUTION_MODES = ['direct', 'subagent'];
// Accessors the kernel defines on every work.jobs record; a definition cannot shadow them.
const RESERVED_FIELDS = ['root', 'contract', 'id', 'type', 'status', 'stage', 'startedAt', 'finishedAt', 'constructor', 'prototype'];
const legacyFieldValid = key => typeof key === 'string' && /^[a-zA-Z][\w]*$/.test(key) && !RESERVED_FIELDS.includes(key);

function validateDefinition(scope, definition) {
  if (!definition?.kind || !Number.isSafeInteger(definition.version) || definition.version < 1 || typeof definition.run !== 'function') {
    throw new Error('Invalid job definition');
  }
  if (definition.hostExecutor !== undefined && typeof definition.hostExecutor !== 'boolean') throw new Error('Invalid host executor policy');
  const hostExecutor = definition.hostExecutor === true;
  const capabilities = {
    cancel: true, pauseMode: 'unsupported', recoveryMode: 'none', retry: false, set: false,
    executionModes: hostExecutor ? [] : ['direct'], ...definition.capabilities,
  };
  if (!modes.includes(capabilities.pauseMode) || !Array.isArray(capabilities.executionModes) || capabilities.executionModes.some(mode => !EXECUTION_MODES.includes(mode))) {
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

/** Definitions, not a second jobs table. Every registration is a Cordis effect. */
export function createJobRegistry(onRemove) {
  const definitions = new Map();
  const lazyEntries = new Map();
  const key = (scope, kind) => `${scope}:${kind}`;

  function registerLazy(ctx, scope, kind, loader) {
    if (typeof ctx?.effect !== 'function' || !scope) throw new Error('Job registration requires a Cordis scope');
    if (typeof kind !== 'string' || !kind || typeof loader !== 'function') throw new Error('Invalid lazy job definition');
    const name = key(scope, kind);
    if (definitions.has(name) || lazyEntries.has(name)) throw new Error(`Job definition conflict: ${name}`);
    const lazy = { scope, kind, loader, pending: null, resolved: null, removed: false };
    lazyEntries.set(name, lazy);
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
    register(ctx, scope, definition) {
      if (typeof ctx?.effect !== 'function' || !scope) throw new Error('Job registration requires a Cordis scope');
      if (definition && typeof definition.load === 'function' && definition.run === undefined) {
        return registerLazy(ctx, scope, definition.kind, definition.load);
      }
      const entry = validateDefinition(scope, definition);
      const name = key(scope, definition.kind);
      if (definitions.has(name) || lazyEntries.has(name)) throw new Error(`Job definition conflict: ${name}`);
      definitions.set(name, entry);
      let closing;
      const remove = () => {
        if (!closing) { if (definitions.get(name) === entry) definitions.delete(name); closing = Promise.resolve(onRemove(entry)); }
        return closing;
      };
      ctx.effect(() => remove);
      return remove;
    },
    registerLazy,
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
    get(scope, kind) { const definition = definitions.get(key(scope, kind)); if (!definition) throw new Error(`Job definition unavailable: ${scope}:${kind}`); return definition; },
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
    has(entryOrScope, kind) {
      if (typeof entryOrScope === 'string') {
        const name = key(entryOrScope, kind);
        return definitions.has(name) || lazyEntries.has(name);
      }
      return definitions.get(key(entryOrScope.scope, entryOrScope.kind)) === entryOrScope;
    },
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
