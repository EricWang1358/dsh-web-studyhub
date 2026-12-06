import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { failureBackoffDelay } from '../ui/poll-schedule.js';
import { BOOK_AI_POLL_INTERVAL_MS, MAX_CONCURRENT_POLLS, MAX_CONSECUTIVE_POLL_FAILURES, pollBookAiJobs } from '../ui/book/book-ai-poll.js';

// Allow importing createPoller from ui/use-polling.js even in worktrees without local node_modules/react.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== 'react') return nextResolve(specifier, context);
    try { return nextResolve(specifier, context); } catch {
      return { url: 'data:text/javascript,export const useEffect=()=>{};export const useMemo=f=>f();export const useRef=v=>({current:v});', shortCircuit: true };
    }
  },
});

const { createPoller } = await import('../ui/use-polling.js');
const settleMicrotasks = async (rounds = 24) => { for (let i = 0; i < rounds; i += 1) await Promise.resolve(); };

function createFakeEnv() {
  const timers = new Map();
  let nextId = 1;
  return {
    hidden: () => false,
    offline: () => false,
    onVisibility: () => () => {},
    onNetwork: () => () => {},
    setTimer(callback, ms) { const id = nextId++; timers.set(id, { callback, ms }); return id; },
    clearTimer: id => timers.delete(id),
    pending: () => [...timers.values()],
    async fireNext() {
      const first = timers.entries().next();
      assert.equal(first.done, false, 'expected a pending timer');
      const [id, timer] = first.value;
      timers.delete(id);
      await timer.callback();
      await settleMicrotasks();
    },
  };
}

function createLineStore(initial) {
  let lines = initial.map(item => ({ ...item }));
  const edit = (key, change) => { lines = lines.flatMap(line => (line.key !== key ? [line] : change ? [{ ...line, ...change(line) }] : [])); };
  return {
    edit,
    getLines: () => lines,
    getRunning: () => lines.filter(line => line.kind === 'writing' && line.jobId),
    isLineActive: target => lines.some(line => line.key === target.key && line.kind === 'writing' && line.jobId === target.jobId),
  };
}

const transientError = (msg = 'StudyHub 还没有启动好（DSH 可能刚重启）。等几秒再点一次。') => Object.assign(new Error(msg), { code: 'STUDY_UNAVAILABLE' });

test('createPoller + pollBookAiJobs engages failureBackoffDelay on consecutive transient failures and degrades at cap', async () => {
  const env = createFakeEnv();
  const store = createLineStore([{ key: 'line-1', kind: 'writing', jobId: 'job-1' }]);
  const failuresByJob = new Map();
  let calls = 0;

  const poller = createPoller({
    intervalMs: BOOK_AI_POLL_INTERVAL_MS,
    env,
    run: () => pollBookAiJobs({
      running: store.getRunning(),
      call: async () => {
        calls += 1;
        throw transientError();
      },
      edit: store.edit,
      reload: () => {},
      getBook: () => ({ version: 1 }),
      failuresByJob,
      isLineActive: store.isLineActive,
    }),
  });

  poller.start();
  assert.equal(env.pending()[0].ms, BOOK_AI_POLL_INTERVAL_MS);

  const expectedDelays = [1, 2, 3, 4].map(n => failureBackoffDelay(BOOK_AI_POLL_INTERVAL_MS, n));
  const observedDelays = [];
  for (let tick = 1; tick <= MAX_CONSECUTIVE_POLL_FAILURES; tick += 1) {
    await env.fireNext();
    if (tick < MAX_CONSECUTIVE_POLL_FAILURES) {
      assert.equal(store.getLines()[0].kind, 'writing', `tick ${tick} stays writing before cap`);
      assert.equal(failuresByJob.get('job-1'), tick);
      observedDelays.push(env.pending()[0].ms);
    }
  }

  assert.equal(calls, MAX_CONSECUTIVE_POLL_FAILURES);
  assert.deepEqual(observedDelays, expectedDelays, 'consecutive job.status errors must trigger exponential backoff');
  assert.equal(store.getLines()[0].kind, 'failed');
  assert.match(store.getLines()[0].error, /StudyHub/);
  assert.equal(failuresByJob.has('job-1'), false, 'degraded job counter is cleared');
  poller.stop();
});

test('bounded concurrency prevents head-of-line blocking when one job.status hangs and caps in-flight calls', async () => {
  const items = Array.from({ length: 10 }, (_, idx) => ({
    key: `line-${idx + 1}`,
    kind: 'writing',
    jobId: `job-${idx + 1}`,
  }));
  const store = createLineStore(items);
  const failuresByJob = new Map();
  let reloads = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const deferred = new Map();

  const pollPromise = pollBookAiJobs({
    running: store.getRunning(),
    call: async (_action, { jobId }) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try { return await new Promise((resolve, reject) => deferred.set(jobId, { resolve, reject })); }
      finally { inFlight -= 1; }
    },
    edit: store.edit, reload: () => { reloads += 1; }, getBook: () => 'book-v1', failuresByJob, isLineActive: store.isLineActive,
  });

  await settleMicrotasks();
  assert.equal(inFlight, MAX_CONCURRENT_POLLS, 'initial wave caps in-flight calls at MAX_CONCURRENT_POLLS');

  // Resolve every job except hung job-1 as workers pick up the remaining queue.
  for (let round = 0; round < 4; round += 1) {
    for (const [jobId, controls] of [...deferred.entries()]) {
      if (jobId === 'job-1') continue;
      deferred.delete(jobId);
      if (jobId === 'job-2') controls.resolve({ status: 'complete' });
      else if (jobId === 'job-3') controls.resolve({ status: 'failed', error: { message: 'model error' } });
      else if (jobId === 'job-4') controls.resolve({ status: 'cancelled' });
      else controls.resolve({ status: 'running' });
    }
    await settleMicrotasks();
  }

  assert.equal(maxInFlight, MAX_CONCURRENT_POLLS, 'never exceeds bounded concurrency limit');
  assert.equal(inFlight, 1, 'only the hung job-1 request remains in flight');
  assert.equal(store.getLines().find(l => l.key === 'line-1')?.kind, 'writing');
  assert.equal(store.getLines().find(l => l.key === 'line-2')?.kind, 'done');
  assert.equal(store.getLines().find(l => l.key === 'line-2')?.seenOn, 'book-v1');
  assert.equal(reloads, 1, 'completed job-2 triggers reload without waiting for hung job-1');
  assert.deepEqual(
    store.getLines().find(l => l.key === 'line-3'),
    { key: 'line-3', kind: 'failed', jobId: 'job-3', error: 'model error' },
  );
  assert.equal(store.getLines().find(l => l.key === 'line-4'), undefined, 'cancelled job-4 is removed');

  deferred.get('job-1').resolve({ status: 'running' });
  const result = await pollPromise;
  assert.deepEqual(result, { failed: false, polled: 10 });
  assert.equal(inFlight, 0);
});

test('non-transient errors and interrupted jobs degrade immediately to failed with diagnostics', async () => {
  const solo = createLineStore([{ key: 'line-solo', kind: 'writing', jobId: 'job-solo' }]);
  const soloRes = await pollBookAiJobs({
    running: solo.getRunning(),
    call: async () => { throw Object.assign(new Error('Job not found'), { code: 'not-found' }); },
    edit: solo.edit, failuresByJob: new Map(), isLineActive: solo.isLineActive,
  });
  assert.equal(soloRes.failed, true);
  assert.equal(solo.getLines()[0].kind, 'failed');

  const store = createLineStore([
    { key: 'line-missing', kind: 'writing', jobId: 'job-missing' },
    { key: 'line-interrupted', kind: 'writing', jobId: 'job-interrupted' },
  ]);
  const failuresByJob = new Map();
  let reloads = 0;
  const result = await pollBookAiJobs({
    running: store.getRunning(),
    call: async (_action, { jobId }) => {
      if (jobId === 'job-missing') throw Object.assign(new Error('Job not found'), { code: 'not-found' });
      return { status: 'interrupted' };
    },
    edit: store.edit, reload: () => { reloads += 1; }, getBook: () => 'book-v1', failuresByJob, isLineActive: store.isLineActive,
  });

  assert.equal(result.failed, false, 'degraded line + RPC-answering sibling does not trigger backoff');
  assert.equal(reloads, 0, 'interrupted job must not be treated as done');
  assert.equal(store.getLines().find(l => l.key === 'line-missing')?.kind, 'failed');
  assert.equal(store.getLines().find(l => l.key === 'line-missing')?.error, 'Job not found');
  assert.equal(store.getLines().find(l => l.key === 'line-interrupted')?.kind, 'failed');
  assert.equal(store.getLines().find(l => l.key === 'line-interrupted')?.error, '没有写成。');
  assert.equal(failuresByJob.size, 0);
});

test('transient failure streak resets on success and stale failure counters are pruned', async () => {
  const store = createLineStore([{ key: 'line-1', kind: 'writing', jobId: 'job-1' }]);
  const failuresByJob = new Map([['job-stale-1', 3], ['job-stale-2', 4]]);
  let failNext = true;

  const runOnce = () => pollBookAiJobs({
    running: store.getRunning(),
    call: async () => {
      if (failNext) throw transientError();
      return { status: 'running' };
    },
    edit: store.edit,
    reload: () => {},
    getBook: () => 'book-v1',
    failuresByJob,
    isLineActive: store.isLineActive,
  });

  for (let i = 0; i < MAX_CONSECUTIVE_POLL_FAILURES - 1; i += 1) {
    const res = await runOnce();
    assert.equal(res.failed, true);
  }
  assert.equal(failuresByJob.has('job-stale-1'), false, 'stale entries pruned on tick');
  assert.equal(failuresByJob.has('job-stale-2'), false);
  assert.equal(failuresByJob.get('job-1'), MAX_CONSECUTIVE_POLL_FAILURES - 1);

  failNext = false;
  const recovery = await runOnce();
  assert.equal(recovery.failed, false);
  assert.equal(failuresByJob.has('job-1'), false, 'success resets failure count');
  assert.equal(store.getLines()[0].kind, 'writing');

  failNext = true;
  for (let i = 0; i < MAX_CONSECUTIVE_POLL_FAILURES - 1; i += 1) {
    await runOnce();
    assert.equal(store.getLines()[0].kind, 'writing', 'counter restarted from zero after recovery');
  }

  await pollBookAiJobs({
    running: [],
    call: async () => ({ status: 'running' }),
    edit: store.edit,
    failuresByJob,
  });
  assert.equal(failuresByJob.size, 0, 'empty running list prunes remaining entries');
});

test('stale-line and unmount guards ignore in-flight responses for removed or unmounted lines', async () => {
  const store = createLineStore([
    { key: 'line-cancel', kind: 'writing', jobId: 'job-cancel' },
    { key: 'line-unmount', kind: 'writing', jobId: 'job-unmount' },
  ]);
  const failuresByJob = new Map([['job-cancel', 2]]);
  let mounted = true;
  let reloads = 0;
  let editCalls = 0;
  const trackedEdit = (key, change) => {
    editCalls += 1;
    store.edit(key, change);
  };

  const deferred = new Map();
  const pollPromise = pollBookAiJobs({
    running: store.getRunning(),
    call: (_action, { jobId }) => new Promise((resolve, reject) => deferred.set(jobId, { resolve, reject })),
    edit: trackedEdit,
    reload: () => { reloads += 1; },
    getBook: () => 'book-v1',
    failuresByJob,
    isMounted: () => mounted,
    isLineActive: store.isLineActive,
  });

  await settleMicrotasks();
  // User cancels line-cancel while its job.status RPC is in flight.
  store.edit('line-cancel', null);
  deferred.get('job-cancel').reject(new Error('Job not found'));
  await settleMicrotasks();

  // Component unmounts while line-unmount's job.status RPC is in flight.
  mounted = false;
  deferred.get('job-unmount').resolve({ status: 'complete' });

  const result = await pollPromise;
  assert.deepEqual(result, { failed: false, polled: 2 });
  assert.equal(editCalls, 0, 'neither cancelled line nor unmounted hook mutates state');
  assert.equal(reloads, 0, 'neither triggers reload');
  assert.equal(failuresByJob.size, 0, 'stale failure entry is removed');
});

test('weak-network transport errors (TimeoutError, Load failed, HTTP 503) retry with backoff and format cleanly', async () => {
  const store = createLineStore([
    { key: 'line-timeout', kind: 'writing', jobId: 'job-timeout' },
    { key: 'line-load', kind: 'writing', jobId: 'job-load' },
    { key: 'line-503', kind: 'writing', jobId: 'job-503' },
    { key: 'line-notfound', kind: 'writing', jobId: 'job-notfound' },
  ]);
  const failuresByJob = new Map();
  const errorsByJob = new Map([
    ['job-timeout', new DOMException('The operation was aborted due to timeout', 'TimeoutError')],
    ['job-load', new TypeError('Load failed')],
    ['job-503', Object.assign(new Error('Service Unavailable'), { status: 503 })],
    ['job-notfound', Object.assign(new Error('Job not found'), { code: 'not-found' })],
  ]);

  const tick1 = await pollBookAiJobs({
    running: store.getRunning(),
    call: async (_a, { jobId }) => { throw errorsByJob.get(jobId); },
    edit: store.edit, failuresByJob, isLineActive: store.isLineActive,
  });
  assert.equal(tick1.failed, true);
  assert.equal(store.getLines().find(l => l.key === 'line-notfound')?.kind, 'failed', 'non-transient degrades on tick 1');
  for (const key of ['line-timeout', 'line-load', 'line-503']) {
    assert.equal(store.getLines().find(l => l.key === key)?.kind, 'writing', `${key} retries on tick 1`);
  }

  for (let tick = 2; tick <= MAX_CONSECUTIVE_POLL_FAILURES; tick += 1) {
    await pollBookAiJobs({
      running: store.getRunning(),
      call: async (_a, { jobId }) => { throw errorsByJob.get(jobId); },
      edit: store.edit, failuresByJob, isLineActive: store.isLineActive,
    });
  }
  assert.equal(store.getLines().find(l => l.key === 'line-timeout')?.error, '请求超时，请检查网络后重试。');
  assert.equal(store.getLines().find(l => l.key === 'line-load')?.error, '检查网络后重试。');
  assert.equal(store.getLines().find(l => l.key === 'line-503')?.error, '请求超时，请检查网络后重试。');
});

test('pre-dispatch guard skips queued lines when cancelled or unmounted during Wave 1', async () => {
  const mkLines = () => Array.from({ length: 6 }, (_, i) => ({ key: `line-${i + 1}`, kind: 'writing', jobId: `job-${i + 1}` }));

  // Case A: queued line-5 cancelled while Wave 1 (lines 1..4) is in flight.
  const storeA = createLineStore(mkLines()), callsA = [], deferredA = new Map();
  const promiseA = pollBookAiJobs({
    running: storeA.getRunning(),
    call: (_a, { jobId }) => { callsA.push(jobId); return new Promise(r => deferredA.set(jobId, r)); },
    edit: storeA.edit, failuresByJob: new Map([['job-5', 2]]), isLineActive: storeA.isLineActive,
  });
  await settleMicrotasks();
  assert.deepEqual(callsA.length, MAX_CONCURRENT_POLLS);
  storeA.edit('line-5', null);
  for (const resolve of deferredA.values()) resolve({ status: 'running' });
  await settleMicrotasks();
  deferredA.get('job-6')?.({ status: 'running' });
  const resA = await promiseA;
  assert.equal(callsA.includes('job-5'), false, 'cancelled queued line-5 never dispatches job.status');
  assert.equal(callsA.includes('job-6'), true, 'active queued line-6 still dispatches');
  assert.equal(resA.polled, 5);

  // Case B: unmount while Wave 1 is in flight skips all remaining queued lines.
  const storeB = createLineStore(mkLines()), callsB = [], deferredB = new Map();
  let mounted = true;
  const promiseB = pollBookAiJobs({
    running: storeB.getRunning(),
    call: (_a, { jobId }) => { callsB.push(jobId); return new Promise(r => deferredB.set(jobId, r)); },
    edit: storeB.edit, failuresByJob: new Map(), isMounted: () => mounted, isLineActive: storeB.isLineActive,
  });
  await settleMicrotasks();
  mounted = false;
  for (const resolve of deferredB.values()) resolve({ status: 'running' });
  const resB = await promiseB;
  assert.deepEqual(callsB.length, MAX_CONCURRENT_POLLS, 'unmount stops queued wave before dispatching RPCs');
  assert.equal(resB.polled, MAX_CONCURRENT_POLLS);
});

test('mixed-tick recovery resets createPoller backoff when degraded line leaves healthy sibling', async () => {
  const env = createFakeEnv();
  const store = createLineStore([
    { key: 'line-1', kind: 'writing', jobId: 'job-1' },
    { key: 'line-2', kind: 'writing', jobId: 'job-2' },
  ]);
  const failuresByJob = new Map();
  const poller = createPoller({
    intervalMs: BOOK_AI_POLL_INTERVAL_MS,
    env,
    run: () => pollBookAiJobs({
      running: store.getRunning(),
      call: async (_a, { jobId }) => {
        if (jobId === 'job-1') throw transientError();
        return { status: 'running' };
      },
      edit: store.edit, reload: () => {}, getBook: () => 'v1', failuresByJob, isLineActive: store.isLineActive,
    }),
  });
  poller.start();
  for (let tick = 1; tick < MAX_CONSECUTIVE_POLL_FAILURES; tick += 1) {
    await env.fireNext();
    assert.equal(env.pending()[0].ms, failureBackoffDelay(BOOK_AI_POLL_INTERVAL_MS, tick));
  }
  // Tick 5: line-1 degrades at cap while line-2 succeeds -> delay must reset to 1500ms, not 24000ms.
  await env.fireNext();
  assert.equal(store.getLines().find(l => l.key === 'line-1')?.kind, 'failed');
  assert.equal(store.getLines().find(l => l.key === 'line-2')?.kind, 'writing');
  assert.equal(env.pending()[0].ms, BOOK_AI_POLL_INTERVAL_MS, 'healthy sibling resets backoff immediately');
  poller.stop();

  // Also verify immediate non-transient error on line-1 alongside healthy line-2 returns failed: false.
  const store2 = createLineStore([
    { key: 'line-a', kind: 'writing', jobId: 'job-a' },
    { key: 'line-b', kind: 'writing', jobId: 'job-b' },
  ]);
  const mixed = await pollBookAiJobs({
    running: store2.getRunning(),
    call: async (_a, { jobId }) => {
      if (jobId === 'job-a') throw Object.assign(new Error('Job not found'), { code: 'not-found' });
      return { status: 'running' };
    },
    edit: store2.edit, failuresByJob: new Map(), isLineActive: store2.isLineActive,
  });
  assert.equal(mixed.failed, false);
  assert.equal(store2.getLines().find(l => l.key === 'line-a')?.kind, 'failed');
});
