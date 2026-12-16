import { randomUUID } from 'node:crypto';
import { ownWork } from '../../runtime/work-ownership.js';
import { errorOf } from './shared.js';

/** @typedef {import('./view.js').PendingView} PendingView */
/** @typedef {{legacyId?: (input: unknown) => unknown}} IdProvider */
/** @typedef {IdProvider & {title?: string, version: number, capabilities: PendingView['capabilities']}} JobSeed */
/** @typedef {{root: string, readonly contract: PendingView, readonly id: PendingView['runtime']['legacyId'],
 *   readonly type: string, readonly status: ReturnType<typeof legacyStatus>, readonly stage: string,
 *   readonly startedAt: PendingView['startedAt'], readonly finishedAt: PendingView['finishedAt']}} JobRecord
 */

const LEGACY_ID = /^[\w.-]{1,128}$/;
/** The id a Job is listed under (work.jobs): fresh, unless its definition names the work it runs (a retry keeps that name).
 * @param {IdProvider} definition @param {unknown} input
 */
export function legacyIdOf(definition, input) {
  if (!definition.legacyId) return randomUUID();
  const id = definition.legacyId(structuredClone(input));
  if (typeof id !== 'string' || !LEGACY_ID.test(id)) throw errorOf('invalid-legacy-id');
  return id;
}

/** A fresh v2 contract for a definition. Shape lives here only.
 * @param {JobSeed} definition @param {string} kind @param {string} domain @param {unknown} input
 * @returns {PendingView}
 */
export function newContract(definition, kind, domain, input) {
  return { contractVersion: 2, jobId: randomUUID(), kind, title: definition.title || kind, status: 'queued',
    stage: { code: 'queued' }, progress: { done: 0, total: null, unit: null, percent: null, segments: [] },
    result: { refs: [], completeness: null }, error: null, usage: { tokens: null, tokenUsage: null, calls: null }, execution: { mode: null },
    detail: {}, startedAt: null, calls: [], events: [], capabilities: structuredClone(definition.capabilities),
    runtime: { schemaVersion: 1, definitionVersion: definition.version, scopeId: domain, legacyId: legacyIdOf(definition, input), activeAttemptId: null, attempts: [], steps: [] } };
}

/** @param {PendingView} contract */
const legacyStatus = contract => ['paused', 'pausing'].includes(contract.status) ? 'running'
  : contract.status === 'interrupted' ? 'failed' : contract.status;

/** The work.jobs record: read-only getters over the authoritative contract, so
 * legacy readers and the console see one fact source.
 * @template {{presentedThisTurn?: boolean}} Entry
 * @param {{root: string, contracts: WeakMap<object, PendingView>, entries: WeakMap<object, Entry>,
 *   present: (contract: PendingView, entry: Entry | undefined) => void}} k
 */
export function jobRecordOps(k) {
  /** @param {PendingView} contract @param {unknown} owner @param {{legacyFields?: readonly string[]}} definition */
  const makeJob = (contract, owner, definition) => {
    const job = ownWork({ root: k.root }, owner);
    k.contracts.set(job, contract);
    // Reading the fields of a record one after the other (a spread, a scan of the table) is one read: a presentation validates the whole contract.
    // Constraint: a presentation is reused within one synchronous turn. A reader that mutates the domain view and re-reads the record in the SAME turn
    // sees the earlier presentation; executors write their views, readers read records in other turns.
    const presented = () => {
      const entry = k.entries.get(job);
      if (entry?.presentedThisTurn) return contract;
      k.present(contract, entry);
      if (entry) { entry.presentedThisTurn = true; queueMicrotask(() => { entry.presentedThisTurn = false; }); }
      return contract;
    };
    Object.defineProperty(job, 'contract', { enumerable: true, get: presented });
    for (const key of definition.legacyFields || []) Object.defineProperty(job, key, { enumerable: true,
      get: () => /** @type {import('../validate-primitives.js').JsonMap | undefined} */ (presented().detail.legacy)?.[key] });
    const getters = { id: () => contract.runtime.legacyId, type: () => contract.kind, status: () => legacyStatus(contract),
      stage: () => contract.error?.message || contract.stage.text || contract.stage.code, startedAt: () => contract.startedAt, finishedAt: () => contract.finishedAt };
    for (const [key, get] of Object.entries(getters)) Object.defineProperty(job, key, { enumerable: true, get });
    return /** @type {JobRecord} */ (job);
  };
  return { makeJob };
}
