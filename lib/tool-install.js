import { access, lstat, mkdir, readFile, readdir, rm, rmdir, stat, statfs } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { atomicUpdateJson, atomicWriteFile, corruptJsonError, parseJsonObject, retryDenied, unreadableJsonError } from './atomic-json.js';
import { runLocalCommand } from './local-command.js';
import { STORED_VERSIONS, UnsupportedVersionError, knownVersion } from './stored-version.js';

/* The one-click install engine shared by the local tools StudyHub can install for the learner (Marker: lib/marker-install.js; MinerU:
   lib/mineru-install.js). A spec says what is installed and how (its stages, its plan, its words); the engine owns what must be the same for
   every tool:
   - one install folder per tool, marked by a sentinel file written before anything is downloaded; a folder without that sentinel is never
     installed into (a non-empty foreign folder gets a "<picked>\<folderName>" inside it) and never deleted from;
   - deletion only ever of the known children of a sentinel folder, then the sentinel, then the folder and the parents the install created,
     each only when empty: never a recursive delete of the root;
   - the durable state file (a restart reads it: a run that was live when the app stopped reads as interrupted) with its format version;
   - one live run per state file (a second start is refused), cancel through the run's AbortController (the process tree is killed);
   - stages in a fixed order, each declaring whether it changes the folder (a Job never repeats one blindly); a stage that finds its work
     already done completes at once, so "继续安装" and "修复" are the same start again;
   - the log (bounded, secrets in URLs hidden) and an optional `row` seam that shows the run in the shared task console. */

export class InstallError extends Error {
  constructor(code, message, options) { super(message, options); this.name = 'InstallError'; this.code = code; }
}

const clip = (value, length) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, length);
const hide = line => line.replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//***@');
export const flavourOf = platform => (platform === 'win32' ? path.win32 : path.posix);

/* ---------- folders ---------- */

export async function exists(file) { try { await stat(file); return true; } catch { return false; } }

/** The nearest folder (or file) on the way up from `target` that exists: { path, directory } or null. */
export async function nearestExisting(target, flavour = path) {
  let current = target;
  for (;;) {
    try { const info = await stat(current); return { path: current, directory: info.isDirectory() }; }
    catch { const parent = flavour.dirname(current); if (parent === current) return null; current = parent; }
  }
}

/** Free megabytes on the disk a folder (or its nearest existing parent) is on, or null when that cannot be read. */
export async function freeMegabytes(folder, platform = process.platform) {
  const near = await nearestExisting(folder, flavourOf(platform));
  if (!near) return null;
  try { const info = await statfs(near.path); return Math.floor((Number(info.bavail) * Number(info.bsize)) / 1_048_576); } catch { return null; }
}

/** The sentinel of a folder this tool created, or null. */
export async function readSentinel(folder, { sentinel, createdBy }, platform = process.platform, { read = readFile, tries = 5, wait } = {}) {
  const file = flavourOf(platform).join(folder, sentinel);
  try {
    const raw = await retryDenied(() => read(file, 'utf8'), { tries, ...(wait ? { wait } : {}) });
    const value = parseJsonObject(raw);
    return value.createdBy === createdBy ? value : null;
  } catch { return null; }
}
async function emptyFolder(folder) { try { return !(await readdir(folder)).length; } catch { return false; } }

/** The folder an install would really use: the one asked for when it is new, empty or ours, else a `folderName` folder inside it.
 *  Resolves { folder, adjusted? } or { problem: 'bad-location' | 'folder-in-use', folder }. */
export async function resolveInstallFolder(location, { spec, platform = process.platform, defaultFolder }) {
  const flavour = flavourOf(platform);
  const asked = typeof location === 'string' && location.trim() ? location.trim() : defaultFolder;
  if (/[\u0000\r\n]/.test(asked) || !flavour.isAbsolute(asked)) return { problem: 'bad-location', folder: asked };
  const folder = flavour.resolve(asked);
  let info = null;
  try { info = await stat(folder); } catch { /* it will be created */ }
  if (!info) return { folder };
  if (!info.isDirectory()) return { problem: 'bad-location', folder };
  if ((await emptyFolder(folder)) || await readSentinel(folder, spec, platform)) return { folder };
  const inner = flavour.join(folder, spec.folderName);
  let innerInfo = null;
  try { innerInfo = await stat(inner); } catch { /* new */ }
  if (!innerInfo) return { folder: inner, adjusted: true };
  if (innerInfo.isDirectory() && ((await emptyFolder(inner)) || await readSentinel(inner, spec, platform))) return { folder: inner, adjusted: true };
  return { problem: 'folder-in-use', folder };
}

/** Whether the nearest existing folder of `folder` can be written to: 'ok', 'not-writable' or 'bad-location' (a file is in the way). */
export async function writable(folder, platform = process.platform) {
  const near = await nearestExisting(folder, flavourOf(platform));
  if (!near) return 'bad-location';
  if (!near.directory) return 'bad-location';
  try { await access(near.path, constants.W_OK); return 'ok'; } catch { return 'not-writable'; }
}

/** mkdir -p that says which folders it made (outermost first), so an uninstall can remove exactly those when they are empty. */
export async function makeFolder(folder, platform = process.platform) {
  const flavour = flavourOf(platform), missing = [];
  let current = folder;
  while (!(await exists(current))) { missing.unshift(current); const parent = flavour.dirname(current); if (parent === current) break; current = parent; }
  await mkdir(folder, { recursive: true });
  return missing.slice(0, -1);
}

/* ---------- reading why a command failed ---------- */

/** A DLL a native module needs is missing (usually the VC++ runtime): Python's "DLL load failed" and WinError 126, Node's ERR_DLOPEN_FAILED, and Windows'
 * own sentence in Chinese and English. "Cannot find module" (Node) and "No module named" (Python) are a module that does not resolve, not this. */
export const VC_RUNTIME_FAILURE = /DLL load failed|vcruntime140|msvcp140|找不到指定的模块|The specified module could not be found|ERR_DLOPEN_FAILED|WinError 126\b/i;

export const NETWORK_ERRNO = /\b(?:ECONNRESET|ENOTFOUND|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)\b/;
export const NETWORK_PHRASE = /error sending request|Failed to fetch|fetch failed|dns error|tcp connect error|(?:operation|connection|connect|read|request|download|handshake|socket) timed out|Could not find a version|No matching distribution|\b(?:ConnectionError|ConnectTimeout|ReadTimeout|ConnectionRefusedError|ConnectionResetError|ConnectionAbortedError|NetworkError)\b|Connection (?:refused|reset|aborted|broken|timed out|closed|failed)|network (?:is unreachable|unreachable|error|timeout|down|changed|failure)|Temporary failure|Name or service not known|getaddrinfo|ProxyError|SSLError|Max retries/i;

/** What the output of a failed command says, as a code shared by the tools (null when it says nothing known). */
export function classifyFailure(text) {
  const said = String(text ?? '');
  if (/No space left|ENOSPC|not enough space|磁盘空间不足|os error 112/i.test(said)) return 'no-space';
  if (/os error 206|\bENAMETOOLONG\b|path too long|filename or extension is too long|文件名或扩展名太长/i.test(said)) return 'path-too-long';
  if (VC_RUNTIME_FAILURE.test(said)) return 'vc-runtime';
  if (/端口被占用|address already in use|os error 10048|\b10048\b/i.test(said)) return 'port-in-use';
  if (/Permission denied|Access (?:to the path .+? )?is denied|\bEACCES\b|WinError 5\b|os error 5\b|拒绝访问|Credential configuration (?:directory|file)|cannot enforce private credential/i.test(said)) return 'not-writable';
  if (NETWORK_ERRNO.test(said) || NETWORK_PHRASE.test(said)) return 'network';
  return null;
}

/* ---------- durable state ---------- */

async function assertStateParentDir(file, retryOpts) {
  let current = path.dirname(file);
  for (;;) {
    try {
      const info = await retryDenied(() => stat(current), retryOpts);
      if (!info.isDirectory()) throw Object.assign(new Error(`Expected directory at ${current}`), { code: 'ENOTDIR' });
      return;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const link = await retryDenied(() => lstat(current), retryOpts).catch(linkError => {
        if (linkError?.code === 'ENOENT') return null;
        throw linkError;
      });
      if (link && !link.isDirectory()) throw Object.assign(new Error(`Expected directory at ${current}`), { code: 'ENOTDIR' });
      const parent = path.dirname(current);
      if (parent === current) return;
      current = parent;
    }
  }
}

/** Inspect a tool install state file without modifying it: `ok`, `missing`, `corrupt`, `unreadable`, or `unsupported-version`. */
export async function inspectState(file, versionKey, { read = readFile, tries = 5, wait } = {}) {
  const retryOpts = { tries, ...(wait ? { wait } : {}) };
  let raw;
  try {
    raw = await retryDenied(() => read(file, 'utf8'), retryOpts);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      try {
        await assertStateParentDir(file, retryOpts);
        return { status: 'missing' };
      } catch (dirError) {
        return { status: 'unreadable', error: unreadableJsonError(file, dirError) };
      }
    }
    return { status: 'unreadable', error: unreadableJsonError(file, error) };
  }
  let value;
  try {
    value = parseJsonObject(raw);
  } catch (error) {
    return { status: 'corrupt', error: corruptJsonError(file, error) };
  }
  if (!knownVersion(versionKey, value)) return { status: 'unsupported-version', version: value.version };
  return { status: 'ok', value };
}

// A read that gives up on the first denial (a scanner holding the file just written) reports an installed tool as idle: ask again a few times.
// Display/status callers keep reading fail-safely as `{}` on missing/corrupt/unreadable files; mutating paths use inspectState() to fail closed.
export async function readState(file, versionKey, options = {}) {
  const inspected = await inspectState(file, versionKey, options);
  if (inspected.status === 'ok') return inspected.value;
  // A state file of a later format is not read as v1: it shows as idle, and writeState refuses to write over it.
  if (inspected.status === 'unsupported-version') return { laterVersion: inspected.version };
  return {};
}
/** One write at a time per file (the run's timer and its final state are written by different callers), each replacing the file with the retry
 * other stores use. `rename` and `read` are seams for tests. */
export async function writeState(file, state, { versionKey, label, rename, read, tries, wait }) {
  const supported = STORED_VERSIONS[versionKey][0];
  const retryOpts = { ...(wait ? { wait } : {}), ...(tries !== undefined ? { tries } : {}) };
  try {
    await atomicUpdateJson(file, async prev => {
      if (prev === undefined) {
        try { await assertStateParentDir(file, retryOpts); }
        catch (error) { throw unreadableJsonError(file, error); }
      }
      return { version: supported, ...state };
    }, {
      parse: parseJsonObject,
      supported,
      mode: 0o600,
      space: 2,
      trailingNewline: true,
      sync: true,
      ensureDir: true,
      ...(rename ? { rename } : {}),
      ...(read ? { read } : {}),
      ...retryOpts,
    });
  } catch (error) {
    if (error?.code === 'json-unsupported-version') throw new UnsupportedVersionError(label, error.version);
    throw error;
  }
}

/** How often a running install's progress is written to its state file (and shown in the console row). */
const STATE_FLUSH_MS = 1000;
/** Upper bound on how long a persisted `running` PID is trusted before treating PID reuse as stale. */
export const MAX_INSTALL_RUNNING_MS = 6 * 60 * 60 * 1000;

/** Whether `pid` currently names a live OS process on this machine (`EPERM` means the process exists under another user). */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code === 'EPERM'; }
}

/** Runs by state file: a restart (a new process, or a new service) finds the file, not the run. Marker and MinerU have separate slots. */
const live = new Map();
/** The live run of a state file (for a caller that must know whether an install is running right now). */
export const liveRun = file => live.get(file) || null;

export const samePath = (a, b, platform) => (platform === 'win32' ? String(a).toLowerCase() === String(b).toLowerCase() : a === b);
export const inside = (child, parent, platform) => {
  const flavour = flavourOf(platform), relative = flavour.relative(parent, child);
  return !!relative && !relative.startsWith('..') && !flavour.isAbsolute(relative);
};

/**
 * The installer of one tool. `spec` (see the files of each tool) and `seams` (tests and previews: platform, the tool's own stand-ins, and `row(run)`
 * which may return { update(state), close(state) } to show the run in the task console).
 * Resolves { plan, start, status, cancel, uninstall, idle, prepare, claim, release, begin, removeCreated }.
 */
export function createToolInstaller(spec, seams = {}) {
  const platform = seams.platform || process.platform, flavour = flavourOf(platform);
  const ownPid = Number.isInteger(seams.pid) && seams.pid > 0 ? seams.pid : process.pid;
  const checkPid = typeof seams.isPidAlive === 'function' ? seams.isPidAlive : pidAlive;
  const now = typeof seams.now === 'function' ? seams.now : Date.now;
  const runs = seams.live instanceof Map ? seams.live : live;
  const file = () => spec.stateFile();
  const fail = (code, message, options) => (spec.error ? spec.error(code, message, options) : new InstallError(code, message, options));
  const store = { versionKey: spec.versionKey, label: spec.label, ...(seams.stateRename ? { rename: seams.stateRename } : {}) };
  const flushMs = seams.flushMs ?? STATE_FLUSH_MS;
  const logLines = spec.logLines ?? 200, lineLength = spec.lineLength ?? 300;
  const sentinelOf = folder => flavour.join(folder, spec.sentinel);
  const ours = folder => readSentinel(folder, spec, platform);
  const aliveElsewhere = state => {
    if (state?.status !== 'running' || !Number.isInteger(state.pid) || state.pid <= 0 || state.pid === ownPid) return false;
    const started = typeof state.startedAt === 'string' ? Date.parse(state.startedAt) : Number.NaN;
    if (Number.isFinite(started) && now() - started > MAX_INSTALL_RUNNING_MS) return false;
    return !!checkPid(state.pid);
  };

  const view = async (state, run) => {
    const otherProcess = !run && aliveElsewhere(state);
    const status = state.status === 'running' && !run && !otherProcess ? 'interrupted' : state.status || 'idle';
    const error = status === 'interrupted' ? { code: 'interrupted', message: spec.messages.interrupted } : state.error || null;
    const installed = !!state.installedFolder && !!(await ours(state.installedFolder)) && await spec.installedProgram(state.installedFolder, { platform, seams });
    const result = await spec.view(state, { status, error, installed, platform, seams });
    return otherProcess ? { ...result, otherProcess: true } : result;
  };

  async function status() {
    const run = runs.get(file());
    // A run that has just ended is still writing its result: wait for it, so whoever reads the state file next (which program runs) agrees with this answer.
    if (run && run.state.status !== 'running' && run.promise) { await run.promise.catch(() => {}); return view(await readState(file(), spec.versionKey), null); }
    return view(run ? run.state : await readState(file(), spec.versionKey), run);
  }

  const plan = async (args = {}) => {
    const active = runs.get(file());
    const remote = !active ? await readState(file(), spec.versionKey) : null;
    const current = active || (aliveElsewhere(remote) ? { state: remote, otherProcess: true } : null);
    return spec.plan(args, { platform, seams, ours, live: () => current });
  };

  async function readCheckedState() {
    const inspected = await inspectState(file(), spec.versionKey);
    if (inspected.status === 'missing') return {};
    if (inspected.status === 'ok') return inspected.value;
    if (inspected.status === 'unsupported-version') throw new UnsupportedVersionError(spec.label, inspected.version);
    throw inspected.error;
  }

  /** Refuse while an install is running (here or in another live StudyHub process); a run that just ended may still be writing its result, so wait for it first. */
  async function quiet(message) {
    const run = runs.get(file());
    if (run) {
      if (run.state.status === 'running') throw fail('busy', message);
      await run.promise;
    }
    const stored = await readCheckedState();
    if (aliveElsewhere(stored)) throw fail('busy', message);
  }

  /** Remove one folder this installer created: its known children, the sentinel, then the folder and the parents it created, each only when empty. */
  async function removeCreated(folder) {
    const sentinel = folder ? await ours(folder) : null;
    if (!sentinel) throw fail('not-ours', spec.messages.notOurs);
    for (const child of spec.children) await rm(flavour.join(folder, child), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    await rm(sentinelOf(folder), { force: true });
    await rmdir(folder).catch(() => {});
    const parents = Array.isArray(sentinel.createdParents) ? [...sentinel.createdParents].reverse() : [];
    for (const parent of parents) if (typeof parent === 'string' && inside(folder, parent, platform)) await rmdir(parent).catch(() => {});
    await spec.onRemove?.(folder, { platform, seams });
  }

  /** Everything a start checks before any process or file exists: the confirmation, that no install is running, and the plan.
   * Resolves what a run needs (plain data, so it can also travel as a Job's input); a refusal is the spec's error. */
  async function prepare(args = {}) {
    if (args.confirm !== true) throw fail('need-confirm', spec.messages.needConfirm);
    await quiet(spec.messages.busy);
    // A later release's state file is refused first: the plan's checks (free space of the folder) must not hide it, nor start anything over it.
    const before = await readCheckedState();
    const checked = await plan({ ...args }), folder = checked.folder;
    const blocking = checked.problems[0];
    if (blocking) throw fail(blocking.code, blocking.message);
    let previous = args.removePrevious === true && before.installedFolder && !samePath(before.installedFolder, folder, platform) ? before.installedFolder : '';
    // A first install that stopped (no space, cancelled, failed) and starts again elsewhere: its partial folder is the previous one, removed after the check.
    if (!previous && spec.cleanAbandoned && !before.installedFolder) {
      for (const left of [before.folder, before.previous]) if (typeof left === 'string' && left && !samePath(left, folder, platform) && await ours(left)) { previous = left; break; }
    }
    return { confirm: true, folder, previous, installedFolder: before.installedFolder || '', ...(spec.prepare ? spec.prepare(checked, args, before) : {}) };
  }

  /** Take the one install slot of this tool, whichever installer object (or Job) asks. `controller` is the legacy run's own stop; a Job passes its signal. */
  function claim(prepared, { controller, signal = controller?.signal } = {}) {
    const key = file();
    if (runs.has(key)) throw fail('busy', spec.messages.busy);
    const state = { status: 'running', pid: ownPid, stage: spec.stages[0].id, folder: prepared.folder, ...(spec.stateOf ? spec.stateOf(prepared) : {}), startedAt: new Date(now()).toISOString(),
      finishedAt: '', lastLine: '', log: [], error: null, command: '', ...(prepared.installedFolder ? { installedFolder: prepared.installedFolder } : {}),
      // Remembered until it is removed, so an uninstall (or the next start elsewhere) still knows the folder this run is moving away from.
      ...(spec.cleanAbandoned && prepared.previous ? { previous: prepared.previous } : {}) };
    const run = { state, controller, signal, timer: null, row: null };
    runs.set(key, run);
    return run;
  }

  /** Give the slot back without having run (a Job stopped before its first stage). */
  function release(run) { const key = file(); if (runs.get(key) === run) runs.delete(key); }

  /** Write the state down and start the stages; resolves with the run's first state on disk, `run.promise` ends when the run does.
   * `observe(kind, work, { sideEffect })` runs one piece of work that starts a process: directly, or as an observed Call of a Job. */
  async function begin(prepared, run, observe = (_kind, work) => work(run.signal)) {
    const key = file(), { state, signal } = run, { folder, previous } = prepared;
    run.row = seams.row?.(run) || null;
    const tell = () => { try { run.row?.update(state); } catch { /* the console row is best effort */ } };
    const persist = async () => { clearTimeout(run.timer); run.timer = null; tell(); await writeState(key, state, store).catch(() => {}); };
    // One timer write at a time: the write reads the shared state when it runs, so a tick that finds one in flight adds nothing now (it is asked
    // again when that one ends, if the run is still going), and a replace that stays denied cannot build a backlog the final write would wait for.
    const flush = () => {
      run.timer ||= setTimeout(async () => {
        run.timer = null; tell();
        if (run.writing) { run.again = true; return; }
        run.writing = true;
        try { await writeState(key, state, store); } catch { /* best effort */ } finally {
          run.writing = false;
          if (run.again && state.status === 'running') { run.again = false; flush(); }
        }
      }, flushMs);
    };
    const push = line => {
      const text = hide(clip(line, lineLength));
      if (!text) return;
      state.lastLine = text; state.log.push(text);
      if (state.log.length > logLines) state.log.splice(0, state.log.length - logLines);
      flush();
    };
    const stage = async name => { state.stage = name; delete state.stageFraction; push(`== ${name} ==`); await persist(); };
    const ctx = { folder, prepared, state, signal, platform, seams, observe, push, data: {},
      /** How far the current stage is, 0..1 (a parsed percentage or bytes downloaded), for the progress bar. */
      progress(fraction) { if (Number.isFinite(fraction)) { state.stageFraction = Math.max(0, Math.min(1, fraction)); flush(); } },
      /** Run one command: logged, observed (with the stage's side effect unless said otherwise), its failure explained by the spec. Resolves the result. */
      async go(name, cli, argv, { timeoutMs, sideEffect, onText, allowFailure = false } = {}) {
        let tail = '';
        push(`$ ${[cli.file, ...(cli.prefix || []), ...argv].join(' ')}`);
        const mutating = sideEffect ?? !!spec.stages.find(item => item.id === name)?.mutating;
        const result = await observe(name, runSignal => runLocalCommand(cli, argv, { signal: runSignal, timeoutMs,
          onLine: line => { tail = `${tail}\n${line}`.slice(-4000); push(line); }, ...(onText ? { onText } : {}) }), { sideEffect: mutating });
        if (result.code !== 0 && !allowFailure) {
          const failure = spec.explain(name, tail || `${result.stderr}\n${result.stdout}`, { folder, platform });
          throw fail(failure.code, failure.message);
        }
        return result;
      },
      fail };
    await persist();
    run.promise = (async () => {
      try {
        await spec.before?.(ctx);
        const createdParents = await makeFolder(folder, platform);
        const had = await ours(folder);
        // The sentinel first: written before anything is downloaded, so a cancelled or failed folder can always be uninstalled cleanly.
        const parents = [...new Set([...(Array.isArray(had?.createdParents) ? had.createdParents : []), ...(spec.trackParents ? createdParents : [])])];
        await atomicWriteFile(
          sentinelOf(folder),
          `${JSON.stringify({ createdBy: spec.createdBy, version: 1, createdAt: had?.createdAt || state.startedAt, ...(parents.length ? { createdParents: parents } : {}) }, null, 2)}\n`,
          { encoding: 'utf8', sync: true, ensureDir: true },
        );
        await spec.ready?.(ctx);
        state.done = [];
        for (const item of spec.stages) {
          // A cancel that landed while the previous step ignored the signal stops here, before the next step starts.
          signal.throwIfAborted();
          await stage(item.id);
          if (item.isDone && await item.isDone(ctx)) { push(`(${item.id}: already done)`); state.done.push(item.id); continue; }
          await item.run(ctx);
          state.done.push(item.id);
        }
        state.installedFolder = folder;
        await spec.after?.(ctx);
        if (previous) { try { await removeCreated(previous); delete state.previous; push(`removed the previous environment: ${previous}`); } catch (error) { push(`kept the previous environment: ${error.message}`); } }
        Object.assign(state, { status: 'complete', stage: 'done', error: null });
        delete state.stageFraction;
      } catch (error) {
        if (signal.aborted) Object.assign(state, { status: 'cancelled', error: { code: 'cancelled', message: spec.messages.cancelled } });
        else {
          const known = !!error?.code && (error instanceof InstallError || error.name === spec.errorName);
          if (!known) push(clip(error?.message || error, lineLength));
          const fallback = spec.unknownFailure(state.stage);
          Object.assign(state, { status: 'failed', error: { code: known ? error.code : fallback.code, message: known ? error.message : fallback.message } });
        }
      } finally {
        delete state.pid;
        state.finishedAt = new Date(now()).toISOString();
        await persist();
        try { run.row?.close(state); } catch { /* best effort */ }
        runs.delete(key);
      }
    })();
  }

  async function start(args = {}) {
    const prepared = await prepare(args), run = claim(prepared, { controller: new AbortController() });
    await begin(prepared, run);
    return view(run.state, run);
  }

  async function cancel() {
    const run = runs.get(file());
    if (run) run.controller?.abort(new Error('cancelled'));
    return status();
  }

  async function uninstall(args = {}) {
    if (args.confirm !== true) throw fail('need-confirm', spec.messages.needConfirmUninstall);
    await quiet(spec.messages.uninstallBusy);
    const state = await readCheckedState();
    const folders = [...new Set([state.installedFolder, state.folder, state.previous].filter(item => typeof item === 'string' && item))];
    await spec.beforeUninstall?.({ state, folders, platform, seams });
    let removed = 0;
    const gone = [];
    for (const folder of folders) {
      if (await ours(folder)) { await removeCreated(folder); removed += 1; gone.push(folder); }
    }
    if (!removed) throw fail('not-ours', spec.messages.notOurs);
    await writeState(file(), { status: 'idle' }, store);
    return { ...(await status()), removed, ...(spec.reportRemoved ? { removedFolders: gone } : {}) };
  }

  /** Resolves when the run in progress (if any) has ended: for tests and for a caller that must wait. */
  const idle = async () => { await runs.get(file())?.promise; };
  return { plan, start, status, cancel, uninstall, idle, prepare, claim, release, begin, removeCreated, live: () => runs.get(file()) || null };
}
