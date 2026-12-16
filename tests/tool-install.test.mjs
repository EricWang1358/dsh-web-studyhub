import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InstallError, classifyFailure, createToolInstaller, inspectState, liveRun, readSentinel, readState, writeState } from '../lib/tool-install.js';

/* The install engine shared by Marker and MinerU, with a toy tool whose stages only write files: the order, the done-checks, cancel and resume, the
   restart, the format version, the one slot per state file, the uninstall rules and the task-console row. */

const exists = file => stat(file).then(() => true, () => false);
const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const timer = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

async function toy(t, { hold = false, holdOne = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tool-install-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const ran = [], gate = { hold, holdOne };
  const stage = (id, { mutating = true, file } = {}) => ({ id, mutating,
    isDone: async ctx => exists(join(ctx.folder, file || id, 'done')),
    run: async ctx => {
      ran.push(id);
      await mkdir(join(ctx.folder, file || id), { recursive: true });
      await writeFile(join(ctx.folder, file || id, 'part'), 'downloading');
      while (gate.hold && id === 'two') await wait(20, ctx.signal);
      while (gate.holdOne && id === 'one') await wait(20);
      await writeFile(join(ctx.folder, file || id, 'done'), 'ok');
    } });
  const spec = {
    id: 'toy', versionKey: 'markerInstall', label: 'Toy install state', stateFile: () => join(dir, 'state', 'toy-install.json'),
    sentinel: '.toy.json', createdBy: 'toy-installer', folderName: 'Toy', children: ['one', 'two', 'three'], trackParents: true,
    messages: { needConfirm: 'confirm', needConfirmUninstall: 'confirm', busy: 'busy', uninstallBusy: 'busy', notOurs: 'not ours', interrupted: 'interrupted', cancelled: 'cancelled' },
    explain: (_stage, text) => ({ code: classifyFailure(text) || 'toy-failed', message: 'failed' }),
    unknownFailure: () => ({ code: 'toy-failed', message: 'failed' }),
    plan: async args => ({ ok: true, problems: [], folder: args.location }),
    installedProgram: async folder => exists(join(folder, 'three', 'done')),
    view: (state, { status, error, installed }) => ({ status, stage: state.stage, done: state.done || [], error, installed, installedFolder: installed ? state.installedFolder : '', log: state.log || [] }),
    stages: [stage('one'), stage('two'), stage('three', { mutating: false })],
  };
  return { dir, spec, ran, gate, location: join(dir, 'Apps', 'Toy'), stateFile: spec.stateFile() };
}

test('stages run in order; a second start skips what is done; the parents it made are recorded', async t => {
  const h = await toy(t);
  const installer = createToolInstaller(h.spec);
  await installer.start({ confirm: true, location: h.location }); await installer.idle();
  const done = await installer.status();
  assert.deepEqual([done.status, done.done, done.installed], ['complete', ['one', 'two', 'three'], true]);
  assert.deepEqual(h.ran, ['one', 'two', 'three']);
  const sentinel = JSON.parse(await readFile(join(h.location, '.toy.json'), 'utf8'));
  assert.deepEqual(sentinel.createdParents, [join(h.dir, 'Apps')]);
  await installer.start({ confirm: true, location: h.location }); await installer.idle();
  assert.deepEqual(h.ran, ['one', 'two', 'three'], 'nothing ran again');
  assert.ok((await installer.status()).log.some(line => /already done/.test(line)));
});

test('cancel mid-stage keeps the sentinel and the partial files; the next start resumes from that stage', async t => {
  const h = await toy(t, { hold: true });
  const installer = createToolInstaller(h.spec);
  await installer.start({ confirm: true, location: h.location });
  for (let i = 0; i < 400 && !(await exists(join(h.location, 'two', 'part'))); i++) await wait(10);
  await assert.rejects(installer.start({ confirm: true, location: h.location }), error => error.code === 'busy');
  await installer.cancel(); await installer.idle();
  const cancelled = await installer.status();
  assert.deepEqual([cancelled.status, cancelled.stage, cancelled.error.code], ['cancelled', 'two', 'cancelled']);
  assert.ok(await exists(join(h.location, '.toy.json')));
  assert.ok(await exists(join(h.location, 'two', 'part')));
  h.gate.hold = false;
  await installer.start({ confirm: true, location: h.location }); await installer.idle();
  assert.equal((await installer.status()).status, 'complete');
  assert.deepEqual(h.ran, ['one', 'two', 'two', 'three']);
});

test('a running state without a live run reads as interrupted; a later format is refused and left alone', async t => {
  const h = await toy(t);
  await mkdir(join(h.dir, 'state'), { recursive: true });
  await writeFile(h.stateFile, JSON.stringify({ status: 'running', stage: 'two', folder: h.location }));
  const view = await createToolInstaller(h.spec).status();
  assert.deepEqual([view.status, view.error.code], ['interrupted', 'interrupted']);
  await writeFile(h.stateFile, JSON.stringify({ version: 7, status: 'complete' }));
  await assert.rejects(createToolInstaller(h.spec).start({ confirm: true, location: h.location }), error => error.code === 'unsupported-store-version');
  assert.equal(JSON.parse(await readFile(h.stateFile, 'utf8')).version, 7);
});

test('uninstall removes only the known children and the empty parents it made, never a folder without the sentinel', async t => {
  const h = await toy(t);
  const installer = createToolInstaller(h.spec);
  await installer.start({ confirm: true, location: h.location }); await installer.idle();
  await writeFile(join(h.location, 'mine.txt'), 'keep');
  await installer.uninstall({ confirm: true });
  assert.deepEqual(await readdir(h.location), ['mine.txt'], 'the stranger stays, so the folder and its parent stay');
  const fresh = join(h.dir, 'More', 'Deeper', 'Toy');
  await installer.start({ confirm: true, location: fresh }); await installer.idle();
  await installer.uninstall({ confirm: true });
  assert.equal(await exists(join(h.dir, 'More')), false, 'emptied, so the folder and the parents it made are removed');
  // A folder whose sentinel was removed is not ours: nothing is deleted.
  await installer.start({ confirm: true, location: h.location }); await installer.idle();
  await rm(join(h.location, '.toy.json'));
  await assert.rejects(installer.uninstall({ confirm: true }), error => error.code === 'not-ours');
  assert.ok(await exists(join(h.location, 'one', 'done')));
});

test('one slot per state file: two tools run side by side, one tool only once', async t => {
  const a = await toy(t, { hold: true }), b = await toy(t);
  const first = createToolInstaller(a.spec), other = createToolInstaller(b.spec);
  await first.start({ confirm: true, location: a.location });
  for (let i = 0; i < 400 && !(await exists(join(a.location, 'two', 'part'))); i++) await wait(10);
  await other.start({ confirm: true, location: b.location }); await other.idle();
  assert.equal((await other.status()).status, 'complete');
  assert.ok(liveRun(a.stateFile));
  await assert.rejects(createToolInstaller(a.spec).start({ confirm: true, location: a.location }), error => error.code === 'busy');
  await first.cancel(); await first.idle();
  assert.equal(liveRun(a.stateFile), null);
});

test('the row seam shows the run in the console: opened with the run, updated, closed with the end; its abort reaches the run', async t => {
  const h = await toy(t, { hold: true });
  const events = [];
  let controller;
  const installer = createToolInstaller(h.spec, { row: run => { controller = run.controller; events.push(['open', run.state.status]); return { update: state => events.push(['update', state.stage]), close: state => events.push(['close', state.status]) }; } });
  await installer.start({ confirm: true, location: h.location });
  for (let i = 0; i < 400 && !(await exists(join(h.location, 'two', 'part'))); i++) await wait(10);
  controller.abort(new Error('stopped in the console'));
  await installer.idle();
  assert.deepEqual(events[0], ['open', 'running']);
  assert.ok(events.some(([kind, stage]) => kind === 'update' && stage === 'two'));
  assert.deepEqual(events.at(-1), ['close', 'cancelled']);
  assert.equal((await installer.status()).status, 'cancelled');
});

test('a cancel during a step that ignores it stops before the next step', async t => {
  const h = await toy(t, { hold: true, holdOne: true });
  const installer = createToolInstaller(h.spec);
  await installer.start({ confirm: true, location: h.location });
  for (let i = 0; i < 400 && !(await exists(join(h.location, 'one', 'part'))); i++) await wait(10);
  await installer.cancel();
  h.gate.holdOne = false;
  await installer.idle();
  const view = await installer.status();
  assert.deepEqual([view.status, view.stage, view.error.code], ['cancelled', 'one', 'cancelled']);
  assert.deepEqual(h.ran, ['one'], 'step two never started');
  assert.equal(await exists(join(h.location, 'two')), false);
});

test('the shared failure reading', () => {
  assert.equal(classifyFailure('error: Failed to fetch: https://x\n  Caused by: error sending request'), 'network');
  assert.equal(classifyFailure('failed to write (os error 112)'), 'no-space');
  assert.equal(classifyFailure('拒绝访问。 (os error 5)'), 'not-writable');
  assert.equal(classifyFailure('ImportError: DLL load failed while importing x'), 'vc-runtime');
  assert.equal(classifyFailure('服务启动失败：端口被占用'), 'port-in-use');
  assert.equal(classifyFailure('The filename or extension is too long. (os error 206)'), 'path-too-long');
  assert.equal(classifyFailure('something else'), null);
  // A native addon that cannot load on English Windows (a missing VC++ runtime DLL), and Node's own code for it; a module Node or Python cannot resolve is not that.
  assert.equal(classifyFailure('Error: The specified module could not be found.\r\n\\\\?\\D:\\StudyHub\\live\\sherpa-onnx.node'), 'vc-runtime');
  assert.equal(classifyFailure("Error: ... code: 'ERR_DLOPEN_FAILED'"), 'vc-runtime');
  assert.equal(classifyFailure('OSError: [WinError 126] Error loading "c10.dll" or one of its dependencies.'), 'vc-runtime');
  for (const unresolved of ["Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'D:\\x\\worker.mjs'", "Error: Cannot find module 'sherpa-onnx-node'", "ModuleNotFoundError: No module named 'mineru'", "ModuleNotFoundError: No module named 'torch'"])
    assert.equal(classifyFailure(unresolved), null, unresolved);
  assert.equal(classifyFailure('Error: getaddrinfo ENOTFOUND pypi.org'), 'network');
  assert.equal(classifyFailure('requests.exceptions.ConnectionError: Connection refused'), 'network');
  assert.equal(classifyFailure('urllib3.exceptions.ReadTimeoutError: HTTPSConnectionPool: Read timed out.'), 'network');
  assert.equal(classifyFailure('OSError: [Errno 101] Network is unreachable'), 'network');
  for (const ordinaryLog of [
    'INFO: Connection pool initialized (size=4)',
    'INFO: local network interface ready',
    'INFO: idle worker timed out after 30s, exiting cleanly',
  ]) assert.equal(classifyFailure(ordinaryLog), null, ordinaryLog);
  assert.ok(new InstallError('x', 'y') instanceof Error);
});

/* Windows scanners and indexers briefly deny replacing or reading a file. The state file is how a restart (and the next status) learns the result of a run,
   so a denied write that is dropped reads as "interrupted" and a denied read as "idle" while the tool is in fact installed (issue #920). */
const denied = (code = 'EPERM') => Object.assign(new Error(`${code}: operation not permitted`), { code });

test('a state write survives a briefly denied replace, and writes to one file never overlap', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tool-state-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = join(dir, 'state', 'toy.json'), store = { versionKey: 'markerInstall', label: 'Toy' };
  let calls = 0, open = 0, widest = 0;
  const flaky = async (from, to) => {
    calls += 1; open += 1; widest = Math.max(widest, open);
    try { await wait(15); if (calls <= 2) throw denied(); await rename(from, to); } finally { open -= 1; }
  };
  await writeState(file, { status: 'complete', stage: 'done' }, { ...store, rename: flaky });
  assert.equal(calls, 3, 'the same finished file is replaced again until the replace is allowed');
  assert.deepEqual([(await readState(file, 'markerInstall')).status, (await readdir(join(dir, 'state'))).length], ['complete', 1], 'no half-written copy is left');
});

test('writes to one file land in the order they were asked, even when the first replace is slower', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tool-state-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = join(dir, 'toy.json'), store = { versionKey: 'markerInstall', label: 'Toy' };
  let calls = 0, open = 0, widest = 0;
  const slowFirst = async (from, to) => {
    const mine = ++calls; open += 1; widest = Math.max(widest, open);
    try { await wait(mine === 1 ? 80 : 0); await rename(from, to); } finally { open -= 1; }
  };
  const first = writeState(file, { status: 'running' }, { ...store, rename: slowFirst });
  const second = writeState(file, { status: 'failed' }, { ...store, rename: slowFirst });
  await Promise.all([first, second]);
  assert.equal(widest, 1, 'two writes never replace the file at the same time');
  assert.equal((await readState(file, 'markerInstall')).status, 'failed', 'the later state is the one on disk');
});

test('a state write that stays denied gives up with the error and leaves no temporary file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tool-state-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = join(dir, 'toy.json');
  await assert.rejects(writeState(file, { status: 'complete' }, { versionKey: 'markerInstall', label: 'Toy', rename: async () => { throw denied('EBUSY'); } }), { code: 'EBUSY' });
  assert.deepEqual(await readdir(dir), []);
});

test('a state read survives a briefly denied open; a missing or broken file still reads as empty', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tool-state-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = join(dir, 'toy.json');
  await writeFile(file, JSON.stringify({ version: 1, status: 'complete' }));
  let tries = 0;
  const flaky = async (...args) => { tries += 1; if (tries <= 2) throw denied('EBUSY'); return readFile(...args); };
  assert.equal((await readState(file, 'markerInstall', { read: flaky })).status, 'complete');
  assert.equal(tries, 3);
  assert.deepEqual(await readState(join(dir, 'missing.json'), 'markerInstall'), {});
  await writeFile(file, '{ not json');
  assert.deepEqual(await readState(file, 'markerInstall'), {});
});

test('while the replace stays denied, timer writes do not pile up behind the final one', async t => {
  const h = await toy(t);
  const saved = process.env.STUDY_FS_RETRY_MS;
  process.env.STUDY_FS_RETRY_MS = '2'; // a whole retry cycle of a denied replace is then about 140 ms
  t.after(() => { if (saved === undefined) delete process.env.STUDY_FS_RETRY_MS; else process.env.STUDY_FS_RETRY_MS = saved; });
  let attempts = 0, last = 0;
  const alwaysDenied = async () => { attempts += 1; throw denied(); };
  const busy = { id: 'one', mutating: false, run: async ctx => { for (let i = 0; i < 30; i++) { ctx.push(`line ${i}`); await wait(20); } last = Date.now(); } };
  const installer = createToolInstaller({ ...h.spec, stages: [busy] }, { flushMs: 20, stateRename: alwaysDenied });
  await installer.start({ confirm: true, location: h.location });
  await installer.idle();
  const settled = Date.now() - last;
  assert.ok(settled < 1000, `the final write waited ${settled} ms behind earlier timer writes (${attempts} replace attempts)`);
});

test('a log line pushed while a timer write is in flight still reaches the state file without another push', async t => {
  const h = await toy(t);
  const first = Promise.withResolvers(), tick = Promise.withResolvers(), saved = Promise.withResolvers();
  let onDisk, running = false;
  // Keep the first snapshot at rename until the timer for the late line has actually fired.
  const row = () => ({ update(state) { if (state.lastLine === 'late') tick.resolve(); } });
  const stateRename = async (from, to) => {
    if (!running) return rename(from, to);
    const { lastLine } = JSON.parse(await readFile(from, 'utf8'));
    if (lastLine === 'first') {
      first.resolve();
      await tick.promise;
    }
    await rename(from, to);
    if (lastLine === 'late') saved.resolve();
  };
  const stage = { id: 'one', mutating: false, run: async ctx => {
    // A missing retry must end the test without letting the final install write supply the answer.
    const timeout = setTimeout(() => { first.resolve(); saved.resolve(); }, 10000);
    running = true;
    try {
      ctx.push('first');
      await first.promise;
      ctx.push('late');
      await saved.promise;
      onDisk = JSON.parse(await readFile(h.stateFile, 'utf8')).lastLine;
    } finally {
      running = false;
      clearTimeout(timeout);
      tick.resolve();
    }
  } };
  const installer = createToolInstaller({ ...h.spec, stages: [stage] }, { flushMs: 1, stateRename, row });
  await installer.start({ confirm: true, location: h.location });
  await installer.idle();
  assert.equal(onDisk, 'late', 'the write that found one in flight is asked again when that one ends');
});

const CAN_CHMOD = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0;

function withFastRetry(t) {
  const prev = process.env.STUDY_FS_RETRY_MS;
  process.env.STUDY_FS_RETRY_MS = '1';
  t.after(() => {
    if (prev === undefined) delete process.env.STUDY_FS_RETRY_MS;
    else process.env.STUDY_FS_RETRY_MS = prev;
  });
}

test('unreadable state file (EISDIR, ancestor ENOTDIR, and POSIX chmod 000) fails closed without clobbering or bypassing locks', async t => {
  withFastRetry(t);

  // 1) Cross-platform EISDIR: directory at stateFile path
  {
    const h = await toy(t);
    await mkdir(h.stateFile, { recursive: true });
    const installer = createToolInstaller(h.spec);

    const inspected = await inspectState(h.stateFile, 'markerInstall');
    assert.equal(inspected.status, 'unreadable');
    assert.equal(inspected.error?.code, 'json-unreadable');
    assert.equal(inspected.error?.cause?.code, 'EISDIR');
    assert.deepEqual(await readState(h.stateFile, 'markerInstall'), {});

    await assert.rejects(
      writeState(h.stateFile, { status: 'idle' }, { versionKey: 'markerInstall', label: 'Toy install state' }),
      error => error?.code === 'json-unreadable' && error?.cause?.code === 'EISDIR',
    );
    await assert.rejects(installer.prepare({ confirm: true, location: h.location }), error => error?.code === 'json-unreadable');
    await assert.rejects(installer.start({ confirm: true, location: h.location }), error => error?.code === 'json-unreadable');
    await assert.rejects(installer.uninstall({ confirm: true }), error => error?.code === 'json-unreadable');
    assert.equal((await stat(h.stateFile)).isDirectory(), true);
    assert.deepEqual(await readdir(join(h.dir, 'state')), ['toy-install.json']);
  }

  // 2) Cross-platform ancestor-is-file (Windows ENOTDIR parity)
  {
    const dir = await mkdtemp(join(tmpdir(), 'tool-state-parent-'));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    const fileAncestor = join(dir, 'not-a-dir');
    await writeFile(fileAncestor, 'file', 'utf8');
    const stateFile = join(fileAncestor, 'nested', 'toy.json');

    const inspected = await inspectState(stateFile, 'markerInstall');
    assert.equal(inspected.status, 'unreadable');
    assert.equal(inspected.error?.code, 'json-unreadable');
    assert.equal(inspected.error?.cause?.code, 'ENOTDIR');

    await assert.rejects(
      writeState(stateFile, { status: 'idle' }, { versionKey: 'markerInstall', label: 'Toy install state' }),
      error => error?.code === 'json-unreadable' && error?.cause?.code === 'ENOTDIR',
    );
  }

  // 3) POSIX chmod 000: protects v7 state and live-PID running lock from silent clobber / lock bypass
  if (CAN_CHMOD) {
    const h = await toy(t);
    await mkdir(join(h.dir, 'state'), { recursive: true });
    const v7 = JSON.stringify({ version: 7, status: 'complete', installedFolder: '/opt/toy-v7' });
    await writeFile(h.stateFile, v7, 'utf8');
    await chmod(h.stateFile, 0o000);
    t.after(() => chmod(h.stateFile, 0o600).catch(() => {}));

    await assert.rejects(
      writeState(h.stateFile, { status: 'idle' }, { versionKey: 'markerInstall', label: 'Toy install state' }),
      error => error?.code === 'json-unreadable',
    );
    await chmod(h.stateFile, 0o600);
    assert.equal(await readFile(h.stateFile, 'utf8'), v7, 'v7 bytes preserved after unreadable write refusal');

    const running = JSON.stringify({ version: 1, status: 'running', pid: 42424, startedAt: new Date().toISOString(), folder: h.location });
    await writeFile(h.stateFile, running, 'utf8');
    await chmod(h.stateFile, 0o000);
    const inst = createToolInstaller(h.spec, { pid: 99999, isPidAlive: p => p === 42424, live: new Map() });
    await assert.rejects(inst.prepare({ confirm: true, location: h.location }), error => error?.code === 'json-unreadable');
    await assert.rejects(inst.uninstall({ confirm: true }), error => error?.code === 'json-unreadable');
    await chmod(h.stateFile, 0o600);
    assert.equal(await readFile(h.stateFile, 'utf8'), running, 'live-PID running state preserved');
  }
});

test('corrupt and non-object JSON state files fail closed on mutations and never leak arrays from readState', async t => {
  withFastRetry(t);
  const badPayloads = [
    ['truncated json', '{"version":1,"installedFolder":"/opt/toy",TRUNC'],
    ['empty file', ''],
    ['array json', '[1,2,3]'],
    ['null json', 'null'],
    ['primitive string', '"hello"'],
    ['primitive number', '42'],
  ];

  for (const [name, raw] of badPayloads) {
    const h = await toy(t);
    await mkdir(join(h.dir, 'state'), { recursive: true });
    await writeFile(h.stateFile, raw, 'utf8');
    const installer = createToolInstaller(h.spec);

    const inspected = await inspectState(h.stateFile, 'markerInstall');
    assert.equal(inspected.status, 'corrupt', `${name}: inspectState`);
    assert.equal(inspected.error?.code, 'json-corrupt', `${name}: error.code`);

    const read = await readState(h.stateFile, 'markerInstall');
    assert.equal(Array.isArray(read), false, `${name}: readState must never return an array`);
    assert.deepEqual(read, {}, `${name}: readState stays fail-safe empty object`);

    await assert.rejects(
      writeState(h.stateFile, { status: 'idle' }, { versionKey: 'markerInstall', label: 'Toy install state' }),
      error => error?.code === 'json-corrupt',
      `${name}: writeState fails closed`,
    );
    await assert.rejects(installer.prepare({ confirm: true, location: h.location }), error => error?.code === 'json-corrupt', `${name}: prepare`);
    await assert.rejects(installer.start({ confirm: true, location: h.location }), error => error?.code === 'json-corrupt', `${name}: start`);
    await assert.rejects(installer.uninstall({ confirm: true }), error => error?.code === 'json-corrupt', `${name}: uninstall`);

    assert.equal(await readFile(h.stateFile, 'utf8'), raw, `${name}: bytes untouched`);
    assert.deepEqual(await readdir(join(h.dir, 'state')), ['toy-install.json'], `${name}: no .tmp files left behind`);
  }
});

test('UTF-8 BOM is tolerated on v1/v7 state and sentinels; sentinel reads retry locks and reject non-objects; begin writes sentinel atomically', async t => {
  withFastRetry(t);
  const h = await toy(t);
  await mkdir(join(h.dir, 'state'), { recursive: true });

  // 1) BOM + v7 state must be recognized as unsupported-version and never clobbered
  const bomV7 = `\uFEFF${JSON.stringify({ version: 7, status: 'complete', installedFolder: '/opt/v7' })}`;
  await writeFile(h.stateFile, bomV7, 'utf8');
  assert.deepEqual(await inspectState(h.stateFile, 'markerInstall'), { status: 'unsupported-version', version: 7 });
  assert.deepEqual(await readState(h.stateFile, 'markerInstall'), { laterVersion: 7 });
  const installer = createToolInstaller(h.spec);
  await assert.rejects(
    writeState(h.stateFile, { status: 'idle' }, { versionKey: 'markerInstall', label: 'Toy install state' }),
    error => error?.code === 'unsupported-store-version' && error?.version === 7,
  );
  await assert.rejects(installer.prepare({ confirm: true, location: h.location }), error => error?.code === 'unsupported-store-version');
  await assert.rejects(installer.uninstall({ confirm: true }), error => error?.code === 'unsupported-store-version');
  assert.equal(await readFile(h.stateFile, 'utf8'), bomV7, 'BOM + v7 file left untouched');

  // 2) BOM + v1 state reads cleanly and updates cleanly
  const bomV1 = `\uFEFF${JSON.stringify({ version: 1, status: 'complete', installedFolder: h.location })}`;
  await writeFile(h.stateFile, bomV1, 'utf8');
  assert.equal((await inspectState(h.stateFile, 'markerInstall')).status, 'ok');
  assert.equal((await readState(h.stateFile, 'markerInstall')).status, 'complete');
  await writeState(h.stateFile, { status: 'idle' }, { versionKey: 'markerInstall', label: 'Toy install state' });
  assert.equal((await readState(h.stateFile, 'markerInstall')).status, 'idle');

  // 3) Sentinel BOM, non-object rejection, and transient lock retry
  const sentSpec = { sentinel: h.spec.sentinel, createdBy: h.spec.createdBy };
  await mkdir(h.location, { recursive: true });
  const sentFile = join(h.location, h.spec.sentinel);

  await writeFile(sentFile, '[1,2,3]', 'utf8');
  assert.equal(await readSentinel(h.location, sentSpec), null, 'array sentinel rejected');
  await writeFile(sentFile, '"toy-installer"', 'utf8');
  assert.equal(await readSentinel(h.location, sentSpec), null, 'primitive sentinel rejected');

  const priorCreatedAt = '2025-01-02T03:04:05.000Z';
  const priorParent = join(h.dir, 'PriorParent');
  await writeFile(sentFile, `\uFEFF${JSON.stringify({ createdBy: h.spec.createdBy, version: 1, createdAt: priorCreatedAt, createdParents: [priorParent] })}`, 'utf8');
  let sentReads = 0;
  const flakySentinelRead = async (...args) => {
    sentReads += 1;
    if (sentReads <= 2) throw denied('EBUSY');
    return readFile(...args);
  };
  const sentinel = await readSentinel(h.location, sentSpec, process.platform, { read: flakySentinelRead });
  assert.equal(sentReads, 3, 'readSentinel retried transient lock');
  assert.equal(sentinel?.createdAt, priorCreatedAt);
  assert.deepEqual(sentinel?.createdParents, [priorParent]);

  // 4) begin() preserves prior createdAt/createdParents from BOM sentinel and writes sentinel atomically via rename (not in-place truncation) with zero .tmp residue
  const sentSnap = join(h.location, '.toy.snap.json');
  const bomSentinelText = await readFile(sentFile, 'utf8');
  let linked = false;
  try { await link(sentFile, sentSnap); linked = true; } catch { /* hardlinks unsupported */ }
  await installer.start({ confirm: true, location: h.location });
  await installer.idle();
  if (linked) {
    assert.equal(await readFile(sentSnap, 'utf8'), bomSentinelText, 'sentinel replaced atomically via rename rather than overwriting inode in place');
    await rm(sentSnap, { force: true });
  }
  const writtenSentinel = JSON.parse(await readFile(sentFile, 'utf8'));
  assert.equal(writtenSentinel.createdAt, priorCreatedAt);
  assert.ok(writtenSentinel.createdParents.includes(priorParent));
  assert.equal((await readdir(h.location)).some(name => name.endsWith('.tmp')), false);
});

test('concurrent writeState calls never clobber a newer-version file or corrupt JSON', async t => {
  withFastRetry(t);
  const dir = await mkdtemp(join(tmpdir(), 'tool-state-conc-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = join(dir, 'toy.json');
  const v7 = JSON.stringify({ version: 7, status: 'complete' });
  await writeFile(file, v7, 'utf8');
  const results = await Promise.allSettled([
    writeState(file, { status: 'running' }, { versionKey: 'markerInstall', label: 'Toy' }),
    writeState(file, { status: 'complete' }, { versionKey: 'markerInstall', label: 'Toy' }),
    writeState(file, { status: 'idle' }, { versionKey: 'markerInstall', label: 'Toy' }),
  ]);
  assert.ok(results.every(r => r.status === 'rejected' && r.reason?.code === 'unsupported-store-version'));
  assert.equal(await readFile(file, 'utf8'), v7);
  assert.deepEqual(await readdir(dir), ['toy.json']);
});

test('writeState forwards custom read hook for transient lock recovery and persistent read failure', async t => {
  withFastRetry(t);
  const dir = await mkdtemp(join(tmpdir(), 'tool-state-readhook-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = join(dir, 'toy.json');
  const initial = JSON.stringify({ version: 1, status: 'complete' });
  await writeFile(file, initial, 'utf8');

  let calls = 0;
  const flakyRead = async (...args) => {
    calls += 1;
    if (calls <= 2) throw denied('EBUSY');
    return readFile(...args);
  };
  await writeState(file, { status: 'idle' }, { versionKey: 'markerInstall', label: 'Toy', read: flakyRead });
  assert.equal(calls, 3);
  assert.equal((await readState(file, 'markerInstall')).status, 'idle');

  const alwaysDeniedRead = async () => { throw denied('EACCES'); };
  await assert.rejects(
    writeState(file, { status: 'complete' }, { versionKey: 'markerInstall', label: 'Toy', read: alwaysDeniedRead }),
    error => error?.code === 'json-unreadable' && error?.cause?.code === 'EACCES',
  );
  assert.equal((await readState(file, 'markerInstall')).status, 'idle');
});
