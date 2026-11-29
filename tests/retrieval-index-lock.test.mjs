import test from 'node:test';
import assert from 'node:assert/strict';
import nodeFs from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import lockfile from 'proper-lockfile';
import { atomicJson } from '../lib/atomic-json.js';
import { buildIndex, contentHash, indexLockPath, manifestPath, readManifest, retrievalHome, withIndexLock, writeManifest } from '../lib/retrieval-index.js';
import { retrievalPort } from '../lib/retrieval-host.js';
import { INDEX_TEXT } from '../lib/retrieval-messages.js';
import { localizeAppMessage } from '../lib/application-messages.js';
import { formatRetrievalError } from '../packages/studyhub-desktop/domain/retrieval-policy.js';
import { fakeIndexPort } from './helpers/index-port.mjs';
import { loadUi } from './helpers/ui-module.mjs';

/* The one lock of the search index, `<home>/study/retrieval/.index.lock`: what a holder, a waiter and a late caller each get. */

async function home(t) {
  const dir = await mkdtemp(join(tmpdir(), 'index-lock-')), before = process.env.DSH_HOME;
  process.env.DSH_HOME = join(dir, 'home');
  t.after(async () => {
    if (before === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = before;
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  await mkdir(retrievalHome(), { recursive: true });
  return dir;
}

/** What another process writing the index does: it holds the same lock file. */
const holdElsewhere = () => lockfile.lock(retrievalHome(), { lockfilePath: indexLockPath(), realpath: false, stale: 30_000, update: 10_000, retries: 0 });
const quick = { retries: { retries: 1, minTimeout: 10, maxTimeout: 20 } };

/** A holder of this process that keeps the lock until `free()`. */
async function holdHere() {
  const entered = Promise.withResolvers(), hold = Promise.withResolvers();
  const done = withIndexLock(async () => { entered.resolve(); await hold.promise; });
  await entered.promise;
  return async () => { hold.resolve(); await done; };
}

test('a caller inside the lock takes it again without waiting, however many layers ask', async t => {
  await home(t);
  const waits = [];
  const value = await withIndexLock(() => withIndexLock(() => withIndexLock(async () => 'inside', { onWait: () => waits.push(1) })));
  assert.equal(value, 'inside');
  assert.deepEqual(waits, []);
});

test('work left over from a finished holder does not still count as holding the lock', async t => {
  await home(t);
  const later = Promise.withResolvers();
  let leftover;
  // Started inside the lock and run after it was given back: it carries the holder's async context.
  await withIndexLock(async () => { leftover = later.promise.then(() => withIndexLock(async () => 'ran without the lock', quick)); });
  const release = await holdElsewhere();
  try {
    later.resolve();
    await assert.rejects(leftover, error => error.code === 'retrieval-index-locked');
  } finally { await release(); }
});

for (const [where, hold] of [['another process', holdElsewhere], ['this process', holdHere]]) {
  test(`a wait for ${where} is announced once and ends at once when stopped`, async t => {
    await home(t);
    const free = await hold();
    const controller = new AbortController(), announced = Promise.withResolvers();
    let waits = 0, ran = false;
    const waiting = withIndexLock(async () => { ran = true; }, { signal: controller.signal, onWait: () => { waits++; announced.resolve(); } });
    waiting.catch(() => {});
    await announced.promise;
    const stopped = Date.now();
    controller.abort(new Error('stopped by the learner'));
    await assert.rejects(waiting, /stopped by the learner/);
    assert.ok(Date.now() - stopped < 2000, 'the stop does not wait for the holder');
    assert.deepEqual([waits, ran], [1, false]);
    await free();
  });
}

test('a stopped waiter does not let the one behind it run while the first holder is still writing', async t => {
  await home(t);
  const free = await holdHere();
  const controller = new AbortController(), order = [];
  const stopped = withIndexLock(async () => order.push('stopped waiter'), { signal: controller.signal });
  const behind = withIndexLock(async () => order.push('behind'));
  controller.abort();
  await assert.rejects(stopped);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(order, []);
  await free();
  await behind;
  assert.deepEqual(order, ['behind']);
});

test('a wait that runs out of time says another build is still writing, in both languages and the same words on the desktop', async t => {
  await home(t);
  const release = await holdElsewhere();
  try {
    await assert.rejects(withIndexLock(async () => {}, quick),
      error => error.code === 'retrieval-index-locked' && error.message === INDEX_TEXT.locked);
  } finally { await release(); }
  assert.equal(formatRetrievalError('retrieval-index-locked', 'zh'), INDEX_TEXT.locked);
  assert.equal(formatRetrievalError('retrieval-index-locked', 'en'), localizeAppMessage(INDEX_TEXT.locked));
});

test('a build that had to wait plans against the library and the record as they are then, and keeps what the other writer recorded', async t => {
  const dir = await home(t);
  const root = join(dir, 'library');
  const mine = { id: 'mine', title: 'Mine', text: 'a page only this build was asked for' };
  const theirs = { id: 'theirs', title: 'Theirs', text: 'a page the other writer indexes first' };
  // Added to the library while this build waits, and indexed by the other writer: this build's earlier list of pages has never heard of it.
  const added = { id: 'added-meanwhile', title: 'Added', text: 'a page added to the library during the wait' };
  const before = { picked: [mine], library: [mine.id, theirs.id], manifest: await readManifest(root) };
  const after = async () => ({ picked: [mine], library: [mine.id, theirs.id, added.id], manifest: await readManifest(root) });
  const release = await holdElsewhere();
  const fake = fakeIndexPort(), waits = [], announced = Promise.withResolvers();
  const building = buildIndex({ port: fake.port, sources: before.picked, library: before.library, manifest: before.manifest, libraryId: before.manifest.libraryId,
    save: value => writeManifest(root, value), reload: after, onWait: waiting => { waits.push(waiting); if (waiting) announced.resolve(); } });
  await announced.promise;
  // The other writer holds the lock, so it writes the record the way it does while holding it: straight to the file.
  const record = source => ({ hash: contentHash(source.text), at: new Date().toISOString(), v: 2 });
  await atomicJson(manifestPath(root), { libraryId: before.manifest.libraryId, keyVersion: 2, sources: { theirs: record(theirs), [added.id]: record(added) } }, { ensureDir: true, trailingNewline: true });
  await release();
  const summary = await building;
  assert.deepEqual(waits, [true, false]);
  assert.deepEqual([summary.added, summary.removed], [1, 0]);
  assert.deepEqual(fake.deleted(), [], 'a page this build had not heard of is not taken out of the index');
  assert.deepEqual(Object.keys((await readManifest(root)).sources).sort(), [added.id, 'mine', 'theirs']);
});

test('a build plans against what is there once it holds the lock, whether or not it had to wait for it', async t => {
  const dir = await home(t);
  const root = join(dir, 'library');
  const mine = { id: 'mine', title: 'Mine', text: 'a page this build writes' };
  const theirs = { id: 'theirs', title: 'Theirs', text: 'a page another writer indexed just before this build took the lock' };
  const stale = await readManifest(root);
  // Written and released again between this build's first reading and its taking the lock: nothing to wait for.
  await writeManifest(root, { libraryId: stale.libraryId, sources: { theirs: { hash: contentHash(theirs.text), at: new Date().toISOString(), v: 2 } } });
  const fake = fakeIndexPort(), waits = [];
  const summary = await buildIndex({ port: fake.port, sources: [mine], library: [mine.id], manifest: stale, libraryId: stale.libraryId, save: value => writeManifest(root, value),
    reload: async () => ({ picked: [mine], library: [mine.id, theirs.id], manifest: await readManifest(root) }), onWait: waiting => waits.push(waiting) });
  assert.deepEqual([waits, summary.added, summary.removed], [[], 1, 0]);
  assert.deepEqual(Object.keys((await readManifest(root)).sources).sort(), ['mine', 'theirs']);
});

test('an error that passes while another program clears a lock folder is tried again; one that stays is reported as it is', async t => {
  await home(t);
  /** node:fs, with the first `times` attempts to make the lock folder refused the way Windows refuses while the folder is being removed. */
  const refusing = times => {
    let left = times;
    return { ...nodeFs, mkdir: (path, ...rest) => (left-- > 0 ? rest.at(-1)(Object.assign(new Error('operation not permitted'), { code: 'EPERM' })) : nodeFs.mkdir(path, ...rest)) };
  };
  const fast = { retries: { retries: 50, minTimeout: 5, maxTimeout: 10 } };
  const waits = [];
  assert.equal(await withIndexLock(async () => 'got it', { ...fast, fs: refusing(2), onWait: () => waits.push(1) }), 'got it');
  assert.deepEqual(waits, [], 'nobody holds the index: no wait is announced');
  await assert.rejects(withIndexLock(async () => 'never', { ...fast, fs: refusing(1000) }), error => error.code === 'EPERM');
});

test('a tool call that runs into its time limit says so; a stop by the caller stays the caller\'s', async () => {
  const port = retrievalPort({ tools: { execute: ({ signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) } });
  // The limit's own timer does not hold the process open.
  const alive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(port.call('mcp__studyhub__ingest_data_batch', {}, { timeoutMs: 20 }),
      error => error.code === 'retrieval-call-timeout' && error.message === INDEX_TEXT.callTimeout);
    // The port also carries tools that are not the search extension's: their timeout is not worded as the extension's.
    await assert.rejects(port.call('mcp__web__ask_gemini', {}, { timeoutMs: 20 }), error => error.name === 'TimeoutError');
    const controller = new AbortController();
    const call = port.call('mcp__studyhub__ingest_data_batch', {}, { signal: controller.signal, timeoutMs: 60_000 });
    controller.abort(new Error('stopped by the learner'));
    await assert.rejects(call, /stopped by the learner/);
  } finally { clearInterval(alive); }
  assert.doesNotMatch(localizeAppMessage(INDEX_TEXT.callTimeout), /[一-鿿]/);
});

test('the settings card and the job console use the same words while a build waits', async () => {
  const ui = await loadUi(`
    export { indexProgress } from './ui/retrieval-extension-flow.js';
    export { logLines } from './ui/tasks/call-model.js';
    export { setUiLanguage } from './ui/i18n.js';`);
  ui.setUiLanguage('zh');
  const run = { stage: 'waiting', done: 0, total: 937 };
  assert.equal(ui.indexProgress(run).label, INDEX_TEXT.stage('waiting'));
  const events = [['index-start', 'step', { pages: 937 }], ['index-lock-wait', 'warn'], ['index-lock-acquired', 'step']]
    .map(([code, level, args], at) => ({ id: `e${at}`, at: `2026-11-29T08:00:0${at}.000Z`, level, code, args: args ?? null }));
  const lines = language => { ui.setUiLanguage(language); try { return ui.logLines({ events, calls: [], detail: {} }).map(line => line.text); } finally { ui.setUiLanguage('zh'); } };
  const zh = lines('zh'), en = lines('en');
  assert.equal(zh.length, 3);
  for (const line of zh) assert.match(line, /[一-鿿]/, line);
  assert.match(zh.at(-1), /937/);
  for (const line of en) assert.doesNotMatch(line, /[一-鿿]|index-/, line);
  ui.setUiLanguage('en');
  try {
    assert.doesNotMatch(ui.indexProgress(run).label, /[一-鿿]/);
    assert.doesNotMatch(localizeAppMessage(INDEX_TEXT.stage('waiting')), /[一-鿿]/);
  } finally { ui.setUiLanguage('zh'); }
});
