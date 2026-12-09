import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson, inspectJsonFile, parseJsonObject, sidecarDirectory } from '../../lib/atomic-json.js';
import { withStoreLock } from '../../lib/store-lock.js';

const VERSION = 1;
const ID = /^sync-[a-f0-9]{64}$/;
const STATUS = new Set(['queued', 'retry-wait', 'completed', 'failed', 'canceled']);
const text = item => typeof item === 'string' && item.length > 0 && item.length <= 4096;
const itemsValid = items => Array.isArray(items) && items.length > 0 && items.length <= 100 && items.every(text);
const validPolicy = ({ maxAttempts, baseDelayMs }) => Number.isSafeInteger(maxAttempts)
  && maxAttempts >= 1 && maxAttempts <= 10 && Number.isSafeInteger(baseDelayMs) && baseDelayMs >= 1 && baseDelayMs <= 60_000;
const terminal = job => ['completed', 'failed', 'canceled'].includes(job.status);
const jobId = items => 'sync-' + createHash('sha256').update(JSON.stringify([VERSION, items])).digest('hex');
const unitId = (id, index) => id + ':' + index;

function readState(raw, id) {
  const state = parseJsonObject(raw);
  if (state.version !== VERSION || state.id !== id || !itemsValid(state.items) || id !== jobId(state.items) || !validPolicy(state)
    || !STATUS.has(state.status) || !Number.isSafeInteger(state.attempts) || state.attempts < 0
    || !Array.isArray(state.checkpoints) || state.checkpoints.length > state.items.length
    || state.checkpoints.some((step, index) => step?.id !== unitId(id, index) || !text(step.value))
    || (state.status === 'completed') !== (state.checkpoints.length === state.items.length)
    || (state.status === 'retry-wait' && !Number.isSafeInteger(state.nextAt)))
    throw new Error('Invalid sync prototype checkpoint.');
  return state;
}

/** A local fake-worker queue. Each advance claims one existing job and can commit one output. */
export function createJobQueue(root, { now = Date.now, maxAttempts = 3, baseDelayMs = 1000 } = {}) {
  if (typeof root !== 'string' || !root || !validPolicy({ maxAttempts, baseDelayMs }))
    throw new Error('Invalid queue configuration.');
  const active = new Map();

  async function lock(name, work) {
    const folders = ['sync-prototype', name];
    const path = await sidecarDirectory(root, folders);
    return withStoreLock(path, async () => work(await sidecarDirectory(root, folders)));
  }

  async function inspect(path, id) {
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.nlink !== 1) throw new Error('Checkpoint must be an ordinary local file.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const result = await inspectJsonFile(path, { supported: VERSION, parse: raw => readState(raw, id) });
    if (result.status === 'missing') return null;
    if (result.status !== 'ok') throw result.error;
    return result.value;
  }

  function transact(id, update, { create = false } = {}) {
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid queue job ID.');
    return lock('ledger', async directory => {
      const path = join(directory, id + '.json');
      const before = await inspect(path, id);
      if (!before && !create) throw new Error('Unknown queue job ID.');
      const after = update(before);
      if (after !== before) await atomicJson(path, after, { sync: true, mode: 0o600, trailingNewline: true });
      return after;
    });
  }

  return {
    enqueue(items) {
      if (!itemsValid(items)) throw new Error('Expected one or more local fixture inputs.');
      const copied = [...items], id = jobId(copied);
      return transact(id, existing => existing ?? {
        version: VERSION, id, items: copied, status: 'queued', attempts: 0, maxAttempts, baseDelayMs, checkpoints: [],
      }, { create: true });
    },

    inspect(id) { return transact(id, state => state); },

    async cancel(id) {
      const result = await transact(id, state => terminal(state) ? state : { ...state, status: 'canceled' });
      if (result.status === 'canceled') active.get(id)?.abort();
      return result;
    },

    async advance(id, worker) {
      if (typeof id !== 'string' || !ID.test(id) || typeof worker !== 'function') throw new Error('Invalid job worker.');
      return lock(id, async () => {
        const controller = new AbortController();
        active.set(id, controller);
        try {
          const job = await transact(id, state => state);
          if (terminal(job) || (job.status === 'retry-wait' && now() < job.nextAt)) return job;
          const index = job.checkpoints.length, stepId = unitId(id, index);
          let value, failure;
          try {
            controller.signal.throwIfAborted();
            value = await worker({ jobId: id, stepId, input: job.items[index], signal: controller.signal });
            if (!text(value)) throw new Error('The fake worker returned an invalid checkpoint value.');
          } catch (error) {
            failure = { retryable: error?.code === 'TRANSIENT' };
          }

          return await transact(id, state => {
            if (terminal(state)) return state;
            if (state.checkpoints.length !== index) throw new Error('The checkpoint changed during this step.');
            if (!failure) {
              const checkpoints = [...state.checkpoints, { id: stepId, value }];
              const status = checkpoints.length === state.items.length ? 'completed' : 'queued';
              return { ...state, status, attempts: 0, nextAt: null, checkpoints };
            }
            const attempts = state.attempts + 1;
            if (!failure.retryable || attempts >= state.maxAttempts) return {
              ...state, status: 'failed', attempts, nextAt: null,
              reason: failure.retryable ? 'transient-exhausted' : 'permanent',
            };
            return { ...state, status: 'retry-wait', attempts, nextAt: now() + state.baseDelayMs * (2 ** (attempts - 1)) };
          });
        } finally {
          active.delete(id);
        }
      });
    },
  };
}
