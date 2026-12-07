import { workOwnedBy } from '../runtime/work-ownership.js';
import { createJobRegistry } from './registry.js';

const errorOf = (code, message = code) => Object.assign(new Error(message), { code });

let lifecycleModulesPromise;
const loadLifecycleModules = () => (lifecycleModulesPromise ??= Promise.all([
  import('./lifecycle/state.js'),
  import('./lifecycle/view.js'),
  import('./lifecycle/timers.js'),
  import('./lifecycle/settlement.js'),
  import('./lifecycle/attempt.js'),
  import('./lifecycle/recovery.js'),
  import('./lifecycle/job-record.js'),
  import('./lifecycle/control.js'),
  import('./lifecycle/scoped.js'),
]).then(([
  { createKernelState },
  { viewOps },
  { timerOps },
  { settlementOps },
  { attemptOps },
  { recoveryOps },
  { jobRecordOps },
  { controlOps },
  { scopedOps },
]) => ({
  createKernelState, viewOps, timerOps, settlementOps, attemptOps, recoveryOps, jobRecordOps, controlOps, scopedOps,
}), error => {
  lifecycleModulesPromise = null;
  throw error;
}));

/** The one business lifecycle over work.jobs. Each concern lives in ./lifecycle/;
 * this file lazily assembles them on the first submit/restore over one shared kernel state. */
export function createJobLifecycle(root, work) {
  let k = {
    root,
    work,
    entries: new WeakMap(),
    contracts: new WeakMap(),
    revokedOwners: new Set(),
    revokedDomains: new Set(),
    disposed: false,
    all: () => [...work.jobs.values()].map(job => k.entries.get(job)).filter(Boolean),
  };
  let kernelReady = false;
  let kernelLoading = null;
  let realScopedFactory = null;
  const stopWhere = predicate => (kernelReady ? k.stopWhere(predicate) : Promise.resolve());
  k.registry = createJobRegistry(definition => stopWhere(entry => entry.definition === definition));

  const ensureKernel = () => {
    if (kernelReady) return Promise.resolve();
    return (kernelLoading ??= loadLifecycleModules().then(mods => {
      const full = mods.createKernelState(root, work);
      full.revokedOwners = k.revokedOwners;
      full.revokedDomains = k.revokedDomains;
      full.disposed = k.disposed;
      full.registry = k.registry;
      k = full;
      for (const ops of [mods.viewOps, mods.timerOps, mods.settlementOps, mods.attemptOps, mods.recoveryOps, mods.jobRecordOps, mods.controlOps]) {
        Object.assign(k, ops(k));
      }
      realScopedFactory = mods.scopedOps(k);
      kernelReady = true;
    }, error => {
      kernelLoading = null;
      throw error;
    }));
  };

  const scoped = scopeArgs => {
    const { owner, domain, assertActive = () => {} } = scopeArgs;
    let real = null;
    const getReal = () => (real ??= realScopedFactory(scopeArgs));
    const assertNotFound = () => {
      if (owner === undefined || !domain) throw errorOf('scope-required');
      throw errorOf('job-not-found', 'Job not found for this owner/domain');
    };
    return Object.freeze({
      async submit(kind, input, policy = {}, bindings) {
        assertActive();
        if (owner === undefined || !domain || k.disposed || k.revokedOwners.has(owner) || k.revokedDomains.has(domain)) throw errorOf('scope-unloaded');
        await ensureKernel();
        return getReal().submit(kind, input, policy, bindings);
      },
      async restore(kind, input, bindings) {
        assertActive();
        if (owner === undefined || !domain || k.disposed) throw errorOf('scope-unloaded');
        await ensureKernel();
        return getReal().restore(kind, input, bindings);
      },
      async recover(id, action = 'retry') {
        if (!kernelReady) assertNotFound();
        return getReal().recover(id, action);
      },
      status(id) {
        if (!kernelReady) assertNotFound();
        return getReal().status(id);
      },
      list() {
        if (!kernelReady) return [];
        return getReal().list();
      },
      async wait(id, options) {
        if (!kernelReady) assertNotFound();
        return getReal().wait(id, options);
      },
      async control(id, action, patch) {
        if (!kernelReady) assertNotFound();
        return getReal().control(id, action, patch);
      },
      output(id, options) {
        if (!kernelReady) assertNotFound();
        return getReal().output(id, options);
      },
    });
  };

  const find = id => k.all().find(entry => entry.job.id === id);
  return Object.freeze({
    register(ctx, domain, definition) { const remove = k.registry.register(ctx, domain, definition); k.revokedDomains.delete(domain); return remove; },
    scoped,
    visible(id, owner) { const entry = find(id); return !entry || (owner !== undefined && workOwnedBy(entry.job, owner)); },
    compatible(id, owner, services = {}) {
      const entry = find(id);
      if (!entry) return null;
      if (owner === undefined || !workOwnedBy(entry.job, owner)) throw errorOf('job-not-found', 'Job not found for this owner');
      return scoped({ owner, domain: entry.domain, executor: services.jobExecutor || entry.executor,
        resourceScope: services.providerResources?.forDomain(owner, entry.domain) || entry.resourceScope, modelHost: services.jobModelHost || entry.modelHost });
    },
    cancelOwner(owner) { k.revokedOwners.add(owner); return stopWhere(entry => entry.owner === owner); },
    cancelDomain(domain) { k.revokedDomains.add(domain); return k.registry.removeScope(domain); },
    diagnostics(owner) {
      const entries = k.all().filter(entry => owner === undefined || entry.owner === owner);
      let activeJobs = 0, queuedJobs = 0, cancellingJobs = 0, stopRefusedJobs = 0, activeTimers = 0;
      const jobs = entries.map(entry => {
        const c = k.contracts.get(entry.job) || entry.job.contract;
        const status = c.status;
        if (['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(status)) activeJobs++;
        if (status === 'queued') queuedJobs++;
        if (status === 'cancelling') cancellingJobs++;
        if (c.detail?.stopConfirmation === 'unknown') stopRefusedJobs++;
        const timers = entry.timers?.size || 0;
        activeTimers += timers;
        return {
          jobId: c.jobId,
          legacyId: c.runtime.legacyId,
          kind: c.kind,
          status,
          stopConfirmation: c.detail?.stopConfirmation || null,
          cancelRequestedAt: entry.cancelRequestedIso || null,
          settledAt: entry.settledIso || c.finishedAt || null,
          cancelSettleMs: entry.cancelSettleMs ?? null,
          activeTimers: timers,
          retainedCalls: c.calls.length,
          archivedCalls: c.detail?.archivedCalls?.totalCalls || 0,
          retainedSteps: c.runtime.steps.length,
          archivedSteps: c.detail?.archivedSteps || 0,
        };
      });
      return {
        totalJobs: entries.length,
        activeJobs,
        queuedJobs,
        cancellingJobs,
        stopRefusedJobs,
        activeTimers,
        settledWaiters: k.work.settled.size,
        jobs,
      };
    },
    dispose() { k.disposed = true; return stopWhere(() => true); },
  });
}
