import { randomUUID } from 'node:crypto';
import { INDEX_TEXT } from '../../../retrieval-messages.js';
import { buildIndex, canIngest, indexUnavailable, writeManifest } from '../../../retrieval-index.js';
import { adoptIndexProvider } from './adopt-index.js';
import { ALL_COURSES } from './index-plan.js';

/* The build of each library runs in the background (one at a time) and is polled; it is not a generation job.
   This is the build with runtime.pilot.retrievalIndex off; the same entry points on the runtime are in ./jobs. */
const runs = new Map();
const publicRun = ({ controller: _controller, promise: _promise, ...run }) => ({ ...run, failed: run.failed.slice(0, 10), failedCount: run.failed.length });

/** start / status / cancel / building over the host port of `ports`; `planner` is the library reader of ./index-plan.js.
 * `busy()` is the runtime's build of this library, if one runs (../index-runs.js): it is the one build, so a start after the planning answers it.
 * `running()` is this path's running build, or null, at once. */
export function createLegacyIndexRuns({ ports, planner, busy = () => null }) {
  const root = ports.state.root;
  const running = () => { const run = runs.get(root); return run?.status === 'running' ? publicRun(run) : null; };
  return Object.freeze({
    async start(a) {
      const current = runs.get(root);
      if (current?.status === 'running') return publicRun(current);
      if (!canIngest(ports.retrieval)) throw indexUnavailable();
      const { picked, library, manifest, libraryId, plan, firstRun } = await planner.prepare(a.course);
      if (!picked.length) throw new Error(INDEX_TEXT.noSources);
      // The planning awaited: a build another request started meanwhile, on either path, is the one build.
      const meanwhile = running() ?? busy();
      if (meanwhile) return meanwhile;
      const run = { runId: randomUUID(), course: a.course ?? ALL_COURSES, status: 'running', stage: 'preparing', done: 0, total: plan.add.length + plan.remove.length,
        added: 0, removed: 0, unchanged: plan.unchanged, skipped: plan.skipped, failed: [], firstRun, startedAt: new Date().toISOString(), controller: new AbortController() };
      runs.set(root, run);
      run.promise = (async () => {
        try {
          const summary = await buildIndex({ port: ports.retrieval, sources: picked, library, manifest, libraryId, firstRun: run.firstRun, signal: run.controller.signal,
            onWait: waiting => { if (waiting) run.stage = 'waiting'; }, reload: () => planner.prepare(a.course),
            onProgress: event => { run.stage = event.stage; run.done = event.done; run.total = event.total; }, save: value => writeManifest(root, value) });
          Object.assign(run, summary, { status: 'complete', stage: 'done', done: run.total });
          await adoptIndexProvider(ports.retrieval);
        } catch (error) {
          // A build that stopped on failures still says which pages failed and what it did before.
          if (error?.summary) Object.assign(run, error.summary);
          if (run.controller.signal.aborted) Object.assign(run, { status: 'cancelled', stage: 'cancelled' });
          else Object.assign(run, { status: 'failed', stage: 'failed', error: String(error?.message || error).slice(0, 400), ...(error?.code ? { errorCode: error.code } : {}) });
        } finally { run.finishedAt = new Date().toISOString(); }
      })();
      return publicRun(run);
    },
    running,
    async status() { const run = runs.get(root); return run ? publicRun(run) : { status: 'idle' }; },
    async cancel() {
      const run = runs.get(root);
      if (run?.status === 'running') run.controller.abort();
      return run ? publicRun(run) : { status: 'idle' };
    },
    async building() { const run = runs.get(root); return run?.status === 'running' ? { course: run.course, stage: run.stage, done: run.done, total: run.total } : null; },
  });
}
