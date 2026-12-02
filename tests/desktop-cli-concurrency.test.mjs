import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { StudyService } from '../lib/service.js';
import { registerHostConcurrencyCap } from '../lib/generation-settings.js';
import { createTextPool } from '../lib/audio-pool.js';
import { audioControl } from '../lib/job-control.js';
import { sectionWeights } from '../lib/section-weights.js';
import { COURSE, outlineLibrary } from './helpers/course-outline-library.mjs';
import { until } from './helpers/wait.mjs';

/* With a local CLI as the model (agy, codex) every model call is a process of its own, and the desktop host caps how many run together.
   The cap holds for each kind of work that sends calls side by side, not only for question generation. */

const CLI_CAP = 2;
const READY_AGY = { id: 'agy', name: 'agy', supported: true, status: 'ready', executablePath: 'C:\\tools\\agy.exe', version: '1.0.0', models: [], reason: '' };

/** A model that takes a moment for every call and remembers how many were open at once. Its proofreading answer is a real one: the audio pipeline sends one window alone until one has succeeded. */
function countingModel() {
  const seen = { open: 0, peak: 0, calls: 0 };
  const complete = async (system, prompt, execution = {}) => {
    seen.calls++;
    seen.peak = Math.max(seen.peak, ++seen.open);
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 150);
        execution.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(execution.signal.reason); }, { once: true });
      });
      return `${system}\n${prompt}`.includes('You proofread') ? '{"corrections":[]}' : '{}';
    } finally { seen.open--; }
  };
  /** Wait until `calls` calls went out (enough for a pool to have filled), and answer the most that were open together. */
  const peakAfter = async calls => {
    await until(() => seen.calls >= calls, `${calls} model calls`, { timeoutMs: 60_000 });
    return seen.peak;
  };
  return { complete, seen, peakAfter };
}

async function openDesktop(t, { mode = 'agy' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-desktop-concurrency-'));
  const priorHome = process.env.DSH_HOME;
  let host = null;
  t.after(async () => {
    await host?.dispose();
    if (priorHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = priorHome;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const library = join(root, 'library');
  // A course big enough that every stage has more calls ready than any cap: 134 materials and about 900 questions.
  const seed = new StudyService(library);
  const { sources, decks } = outlineLibrary();
  await seed.store.update(state => { state.sources.push(...structuredClone(sources)); state.decks.push(...structuredClone(decks)); state.focus = { mode: 'class', course: COURSE }; });
  await seed.dispose();

  const env = { DSH_HOME: join(root, 'dsh-home'), STUDYHUB_LIBRARY: library };
  const configStore = createConfigStore({ env, home: root, documentsDir: join(root, 'Documents') });
  const saved = (await configStore.load()).config;
  await configStore.save(mode === 'agy' ? { ...saved, mode, agy: { executablePath: READY_AGY.executablePath, model: 'test-model', effort: '' } }
    : { ...saved, mode, openai: { providerId: 'custom', baseUrl: 'http://127.0.0.1:9/v1', model: 'test-model', apiKey: 'test-only-not-a-key' } });
  const model = countingModel();
  host = await createDesktopHost({
    configStore,
    providerDiscovery: { scan: async () => [READY_AGY], getCached: () => [READY_AGY], findReadyAgyPath: () => READY_AGY.executablePath, findReadyCodexPath: () => '' },
    openaiComplete: () => model.complete,
    agyComplete: () => model.complete,
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => {},
    ensureDir: path => mkdir(path, { recursive: true }),
  });
  const call = async (action, args = {}) => {
    const answer = await host.call(action, args);
    assert.equal(answer.ok, true, `${action} failed: ${JSON.stringify(answer.error)}`);
    return answer.value;
  };
  // The learner's own setting for proofreading and translation, which the outline and the review book also run by.
  await call('audio.settings.set', { textConcurrency: 6 });
  const stop = () => host.call('job.cancel', { all: true });
  return { call, model, stop };
}

/** A material of many pages' worth of paragraphs, enough for several translation batches side by side. */
async function importLongText(desktop) {
  const paragraph = index => `Paragraph ${index}: the scheduler picks the next process and the dispatcher switches the processor to it. `.repeat(6);
  const text = Array.from({ length: 90 }, (_, i) => paragraph(i + 1)).join('\n\n');
  const imported = await desktop.call('materials.document.import', { dataBase64: Buffer.from(text, 'utf8').toString('base64'), filename: 'scheduling.md', courses: [COURSE] });
  const documentId = imported.documentId ?? imported.document?.id ?? imported.id;
  const { sourceIds } = await desktop.call('materials.translation.plan', { documentId, target: 'zh' });
  return { documentId, sourceIds };
}

/** Ten windows of proofreading: far more than any cap. */
const SUBTITLES = Array.from({ length: 900 }, (_, i) => {
  const at = second => `00:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')},000`;
  return `${i + 1}\n${at(i * 2)} --> ${at(i * 2 + 1)}\n第 ${i + 1} 句：今天我们讲进程调度和同步，先看一个银行排队的例子，再看信号量怎样保护临界区，最后讲死锁的四个必要条件。\n`;
}).join('\n');

test('课程总纲 on a local CLI runs no more calls together than the host allows', async t => {
  const desktop = await openDesktop(t);
  await desktop.call('generation.courseOutline.build', { course: COURSE, language: 'zh' });
  const peak = await desktop.model.peakAfter(6);
  await desktop.stop();
  assert.equal(peak, CLI_CAP);
});

test('the proofreading of 录音文本 on a local CLI keeps to the cap', async t => {
  const desktop = await openDesktop(t);
  await desktop.call('audio.settings.set', { textProvider: 'host' });
  await desktop.call('audio.subtitles.import', { filename: 'week-1.srt', text: SUBTITLES, courses: [COURSE] });
  const peak = await desktop.model.peakAfter(8);
  await desktop.stop();
  assert.equal(peak, CLI_CAP);
});

test('translating pages of a material on a local CLI keeps to the cap', async t => {
  const desktop = await openDesktop(t);
  const { documentId, sourceIds } = await importLongText(desktop);
  await desktop.call('materials.translation.translate', { documentId, target: 'zh', scope: { sourceIds }, concurrency: 3 });
  assert.ok(desktop.model.seen.calls > CLI_CAP, `enough calls to tell: ${desktop.model.seen.calls}`);
  assert.equal(desktop.model.seen.peak, CLI_CAP);
});

test('filing materials into folders on a local CLI keeps to the cap', async t => {
  const desktop = await openDesktop(t);
  const state = await desktop.call('snapshot');
  await desktop.call('source.folder.suggest', { sourceIds: state.sources.map(source => source.id) }).catch(() => {});
  assert.ok(desktop.model.seen.calls > CLI_CAP, `enough calls to tell: ${desktop.model.seen.calls}`);
  assert.equal(desktop.model.seen.peak, CLI_CAP);
});

test('filing materials into courses on a local CLI keeps to the cap', async t => {
  const desktop = await openDesktop(t);
  const state = await desktop.call('snapshot');
  await desktop.call('source.organize.suggest', { sourceIds: state.sources.map(source => source.id) }).catch(() => {});
  assert.ok(desktop.model.seen.calls > CLI_CAP, `enough calls to tell: ${desktop.model.seen.calls}`);
  assert.equal(desktop.model.seen.peak, CLI_CAP);
});

test('a 翻译本章 task on a local CLI offers no more paragraphs at once than really go out', async t => {
  const desktop = await openDesktop(t);
  const { documentId, sourceIds } = await importLongText(desktop);
  const { jobId } = await desktop.call('generation.translation.start', { documentId, target: 'zh', scope: { sourceIds }, concurrency: 3 });
  const setting = await until(async () => (await desktop.call('snapshot')).jobs.find(job => job.id === jobId)?.contract.actions.set.settings?.find(item => item.key === 'concurrency'),
    'the running task to offer its settings');
  await desktop.model.peakAfter(CLI_CAP + 1);
  await desktop.stop();
  assert.deepEqual({ max: setting.max, value: setting.value }, { max: CLI_CAP, value: CLI_CAP });
  assert.equal(desktop.model.seen.peak, CLI_CAP);
});

test('section weights are asked within the cap too', async t => {
  registerHostConcurrencyCap({ max: CLI_CAP });
  t.after(() => registerHostConcurrencyCap(null));
  const model = countingModel();
  const sources = [{ id: 'book', text: 'scheduling and synchronisation '.repeat(2000) }];
  await sectionWeights({ sections: Array.from({ length: 100 }, (_, i) => ({ id: `part-${i + 1}`, sourceId: 'book', title: `Section ${i + 1}`, start: i * 400, end: i * 400 + 400, chars: 400 })),
    sources, light: model.complete, language: 'en' });
  assert.equal(model.seen.peak, CLI_CAP);
});

/** What an audio task runs on and what its console takes, for these settings. */
function audioTask(settings) {
  const pools = { text: createTextPool(settings) };
  return { pool: pools.text, control: audioControl({ job: { tasks: [] }, settings, pools }) };
}

test('the console of an audio task takes no text concurrency above the cap, and the pool stays within it', t => {
  registerHostConcurrencyCap({ max: CLI_CAP });
  t.after(() => registerHostConcurrencyCap(null));
  const { pool, control } = audioTask({ textProvider: 'host', textConcurrency: 5 });
  assert.deepEqual([pool.state.limit, control.values.textConcurrency, control.spec.textConcurrency.max], [CLI_CAP, CLI_CAP, CLI_CAP]);
  assert.throws(() => control.patch({ textConcurrency: 5 }), /textConcurrency/);
  pool.setLimit(5);
  assert.equal(pool.state.limit, CLI_CAP);
});

test('Gemini text starts no local process, and a host that registers no cap (DSH) changes nothing: both keep the number the learner chose', t => {
  registerHostConcurrencyCap({ max: CLI_CAP });
  t.after(() => registerHostConcurrencyCap(null));
  const gemini = audioTask({ textProvider: 'gemini', textConcurrency: 5 });
  assert.deepEqual([gemini.pool.state.limit, gemini.control.spec.textConcurrency.max], [5, 6]);
  registerHostConcurrencyCap(null);
  const plain = audioTask({ textProvider: 'host', textConcurrency: 5 });
  assert.deepEqual([plain.pool.state.limit, plain.control.spec.textConcurrency.max], [5, 6]);
  plain.control.patch({ textConcurrency: 6 });
  assert.equal(plain.pool.state.limit, 6);
});

test('with a model reached over the network the desktop sets no cap: 课程总纲 runs at the learner\'s own setting', async t => {
  const desktop = await openDesktop(t, { mode: 'openai' });
  await desktop.call('generation.courseOutline.build', { course: COURSE, language: 'zh' });
  const peak = await desktop.model.peakAfter(12);
  await desktop.stop();
  assert.equal(peak, 6);
});

test('multiple tasks running together on a local CLI share the process cap of 2', async t => {
  const desktop = await openDesktop(t, { mode: 'agy' });
  await desktop.call('audio.settings.set', { textProvider: 'host' });
  const { documentId, sourceIds } = await importLongText(desktop);
  await Promise.all([
    desktop.call('generation.courseOutline.build', { course: COURSE, language: 'zh' }),
    desktop.call('generation.translation.start', { documentId, target: 'zh', scope: { sourceIds }, concurrency: 2 }),
    desktop.call('audio.subtitles.import', { filename: 'week-2.srt', text: SUBTITLES, courses: [COURSE] }),
  ]);
  const peak = await desktop.model.peakAfter(8);
  await desktop.stop();
  assert.equal(peak, CLI_CAP, `expected total active CLI calls across concurrent tasks to stay at ${CLI_CAP}, got ${peak}`);
});

test('a queued local CLI call aborts immediately without blocking later calls', async () => {
  const { createDesktopCompletePort } = await import('../packages/studyhub-desktop/application/complete-port.js');
  const gates = [];
  let active = 0;
  let peak = 0;
  const agyRunner = async (_system, prompt, execution = {}) => {
    active += 1;
    peak = Math.max(peak, active);
    try {
      await new Promise((resolve, reject) => {
        const entry = { prompt, resolve };
        gates.push(entry);
        execution.signal?.addEventListener('abort', () => reject(execution.signal.reason || new Error('aborted')), { once: true });
      });
      return `ok:${prompt}`;
    } finally {
      active -= 1;
    }
  };
  const port = createDesktopCompletePort({
    getConfig: () => ({ mode: 'agy', agy: { executablePath: '/fake/agy', model: 'm', effort: '' }, openai: {}, codex: {} }),
    getAgyExecutablePath: () => '/fake/agy',
    openaiComplete: () => agyRunner,
    agyComplete: () => agyRunner,
  });
  const complete = port.makeComplete();
  const c1 = complete('s', 'one');
  const c2 = complete('s', 'two');
  await until(() => gates.length === 2, 'two active CLI calls');

  const ac = new AbortController();
  const c3 = complete('s', 'three', { signal: ac.signal });
  const c4 = complete('s', 'four');
  ac.abort(new Error('user-cancelled'));
  await assert.rejects(c3, /user-cancelled/);
  assert.equal(peak, CLI_CAP);

  gates[0].resolve();
  await until(() => gates.length === 3, 'fourth call enters after slot opens');
  assert.equal(peak, CLI_CAP);
  gates[1].resolve();
  gates[2].resolve();
  assert.deepEqual(await Promise.all([c1, c2, c4]), ['ok:one', 'ok:two', 'ok:four']);
});
