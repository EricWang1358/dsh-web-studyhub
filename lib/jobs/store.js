import Schema from 'schemastery';
import { atomicJson, readJsonFile, serializeJsonFile } from '../atomic-json.js';
import { logError } from '../runtime/diagnostic-log.js';
import { validateRuntimeContract } from './contract.js';
import { isPlainObject } from './validate-primitives.js';

/** @typedef {ReturnType<typeof validateRuntimeContract>} RuntimeJob */
/** @param {string} code */
const failure = code => Object.assign(new Error(code), { code });
const word = () => Schema.string().min(1).required();
/** The envelope accepts these values for validation by the contract or receipt reader.
 * @returns {Schema<unknown>}
 */
const rawValue = () => Schema.any();
/** @param {number} minimum */
const integer = minimum => Schema.number().min(minimum).step(1).required();
/** @template S,T @param {Schema<S,T>} schema */
const nullable = schema => Schema.union([Schema.const(null), schema]);
/**
 * @template {Record<string, Schema<never, unknown>>} F
 * @param {F} fields
 * @returns {Schema<unknown, { [K in keyof F]: ReturnType<F[K]> }>}
 */
const closed = fields => Schema.transform(rawValue().required(), value => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !Object.hasOwn(fields, key))) throw failure('invalid-store-shape');
  const shape = Schema.object(fields);
  return shape(/** @type {Parameters<typeof shape>[0]} */ (value));
}, true);
const Input = closed({ id: word(), hash: word(), size: integer(0) });
const Checkpoint = closed({ version: Schema.const(1).required(), ref: word(), digest: word(), stepKey: word() });
const Witness = closed({ pid: integer(1), host: word(), instance: word() });
// The persisted shapes stay exactly what the previous release (v2.7.1) reads, so turning the switches off and going back to it keeps every library
// readable (tests/unified-runtime-rollback-shape.test.mjs checks the written manifests against that release's own validators).
const Intent = closed({ callId: word(), attemptId: word(), stepKey: word(), stepRunId: word(),
  status: Schema.union(['pending', 'completed', 'not-dispatched']).required(), remoteOperationId: Schema.string().min(1) });
const Commit = closed({ stepKey: word(), attemptId: word(), status: Schema.union(['pending', 'complete']).required(), receipt: rawValue() });
const Delivery = closed({ eventId: word(), channel: word(), status: Schema.union(['claimed', 'delivered', 'failed']).required() });
const Envelope = closed({ schemaVersion: Schema.const(1).required(), revision: integer(0), contract: rawValue().required(), inputRef: Input.required(),
  checkpoint: nullable(Checkpoint), executorWitness: nullable(Witness), requestIntents: Schema.array(Intent).required(),
  commits: Schema.array(Commit).required(), deliveries: Schema.array(Delivery).required() });
/** @typedef {Omit<ReturnType<typeof Intent>, 'remoteOperationId'> & {remoteOperationId?: string | null}} RequestIntent */
/** @typedef {Omit<ReturnType<typeof Envelope>, 'contract' | 'requestIntents'> & {requestIntents: RequestIntent[]}} JobMetadata */
/** @typedef {JobMetadata & {contract: RuntimeJob}} StoredJob */

/** @param {unknown} value */
function assertPlain(value) {
  if (value === null || ['string', 'boolean'].includes(typeof value) || (typeof value === 'number' && Number.isFinite(value))) return;
  if (!value || typeof value !== 'object' || (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))) throw failure('invalid-store-shape');
  for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
    if (descriptor.get || descriptor.set) throw failure('invalid-store-shape');
    assertPlain(descriptor.value);
  }
}
/** @param {unknown} raw @returns {StoredJob} */
export function validateStoredJob(raw) {
  const value = /** @type {Record<string, unknown> | null | undefined} */ (raw);
  if (value?.schemaVersion !== 1) throw failure('unsupported-store-version');
  let stored;
  try {
    assertPlain(value);
    // Canonical validation also rejects non-JSON values carried by the contract.
    const contract = validateRuntimeContract(value.contract);
    for (const key of ['checkpoint', 'executorWitness']) if (!Object.hasOwn(value, key) || value[key] === undefined) throw failure('invalid-store-shape');
    JSON.stringify(value, function (key, entry) {
      const raw = this[key];
      if (raw === undefined || ['function', 'symbol', 'bigint'].includes(typeof raw) || (typeof raw === 'number' && !Number.isFinite(raw))) throw failure('invalid-store-shape');
      return entry;
    });
    stored = Object.assign(Envelope(structuredClone(value)), { contract });
    if (!Number.isSafeInteger(stored.revision) || !Number.isSafeInteger(stored.inputRef.size)) throw failure('invalid-store-shape');
  } catch (error) { throw Object.assign(failure('invalid-store-shape'), { cause: error }); }
  /** @template T @param {readonly T[]} items @param {(item: T) => string} key */
  const unique = (items, key) => { const keys = items.map(key); if (new Set(keys).size !== keys.length) throw failure('invalid-store-reference'); };
  for (const commit of stored.commits) if (!Object.hasOwn(commit, 'receipt')) throw failure('invalid-store-shape');
  unique(stored.requestIntents, item => item.callId); unique(stored.commits, item => `${item.attemptId}:${item.stepKey}`);
  unique(stored.deliveries, item => `${item.eventId}:${item.channel}`);
  const { attempts, steps } = stored.contract.runtime;
  for (const item of [...stored.requestIntents, ...stored.commits]) if (!attempts.some(attempt => attempt.attemptId === item.attemptId)) throw failure('invalid-store-reference');
  /** @param {RequestIntent} item @returns {(step: RuntimeJob['runtime']['steps'][number]) => boolean} */
  const stepMatches = item => step => step.stepRunId === item.stepRunId && step.stepKey === item.stepKey && step.attemptId === item.attemptId;
  for (const item of stored.requestIntents) if (!steps.some(stepMatches(item))) throw failure('invalid-store-reference');
  for (const item of stored.deliveries) if (!stored.contract.events.some(event => event.eventId === item.eventId)) throw failure('invalid-store-reference');
  return stored;
}

/** Trusted domain code chooses the existing manifest path and legacy projection.
 * No new Job index/file; revision conflicts never overwrite another writer.
 * @param {string} file
 * @param {{projectLegacy?: (job: RuntimeJob, previous: unknown) => unknown}} [options]
 */
export function createManifestJobStore(file, { projectLegacy } = {}) {
  // Assigning runtimeJob to an array succeeds in memory, but JSON drops that property.
  const readManifest = async () => {
    const manifest = await readJsonFile(file);
    if (!isPlainObject(manifest)) throw failure('invalid-store-shape');
    return manifest;
  };
  return Object.freeze({
    load: () => serializeJsonFile(file, async () => {
      const manifest = await readManifest();
      return Object.hasOwn(manifest, 'runtimeJob') ? validateStoredJob(manifest.runtimeJob) : null;
    }),
    /** @param {unknown} value @param {{expectedRevision?: number | null}} [options] */
    save(value, { expectedRevision } = {}) {
      const next = validateStoredJob(value);
      return serializeJsonFile(file, async () => {
        const manifest = await readManifest();
        const current = Object.hasOwn(manifest, 'runtimeJob') ? validateStoredJob(manifest.runtimeJob) : null;
        if ((current?.revision ?? null) !== expectedRevision) {
          logError({
            module: 'jobs/store',
            jobId: next.contract.jobId || current?.contract?.jobId,
            code: 'revision-conflict',
            message: `[study] revision-conflict in save: manifest at ${current?.revision ?? 'none'}, the writer expected ${expectedRevision ?? 'none'}`,
          });
          throw failure('revision-conflict');
        }
        if (current && current.contract.jobId !== next.contract.jobId) throw failure('job-identity-conflict');
        next.revision = (current?.revision || 0) + 1;
        if (!Number.isSafeInteger(next.revision)) throw failure('invalid-store-shape');
        manifest.runtimeJob = next;
        if (projectLegacy) manifest.job = structuredClone(projectLegacy(next.contract, manifest.job));
        await atomicJson(file, manifest);
        return structuredClone(next);
      });
    },
  });
}
