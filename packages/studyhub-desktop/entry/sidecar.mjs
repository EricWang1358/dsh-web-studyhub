import { randomBytes } from 'node:crypto';
import { access, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startLocalServer } from '../adapters/http/local-server.mjs';
import { createBootTimer, formatBootProfileLine } from '../domain/boot-timing.js';

const desktopRoot = fileURLToPath(new URL('../', import.meta.url));
const HANDSHAKE_TIMEOUT_MS = 15_000;
const HANDSHAKE_MAX_BYTES = 4096;
const PROCESS_BOOT_ORIGIN_MS = performance.now();

const RUNTIME_MODULE_PATHS = Object.freeze([
  '../application/desktop-host.js', '../application/provider-discovery.js', '../application/retrieval-runtime.js',
  '../adapters/cli/agy-adapter.mjs', '../adapters/cli/agy-spare.mjs', '../adapters/cli/codex-adapter.mjs',
  '../adapters/cli/candidate-paths.mjs', '../adapters/cli/process-runner.mjs', '../adapters/http/openai-adapter.mjs',
  '../adapters/os/open-external.mjs', '../adapters/os/open-terminal.mjs', '../adapters/retrieval/runtime-ports.mjs',
  '../adapters/runtime/job-executor.mjs', '../adapters/storage/config-store.mjs', '../adapters/storage/library-watcher.mjs',
]);

async function resolveStudyCliPath(env = process.env) {
  const candidates = [
    env.STUDYHUB_DESKTOP_RUNTIME_ROOT ? join(resolve(env.STUDYHUB_DESKTOP_RUNTIME_ROOT), 'scripts', 'study-cli.mjs') : '',
    join(resolve(desktopRoot, '../..'), 'scripts', 'study-cli.mjs'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (await access(candidate).then(() => true, () => false)) return candidate;
  }
  return '';
}

/**
 * The node this sidecar runs on (the desktop app ships its own portable node, so `process.execPath` is the bundled one), for the hand-off command an
 * outside agent runs: desktop users have no Node.js of their own. Empty when the executable is not a node binary, so the command falls back to `node`.
 */
export function resolveStudyNodePath(execPath = process.execPath) {
  const name = String(execPath ?? '').match(/[^\\/]*$/)[0];
  return /^node(\.exe)?$/i.test(name) ? String(execPath) : '';
}

function parseCliArgs(argv) {
  const dev = argv.includes('--dev');
  const devToken = argv.find((arg) => arg.startsWith('--dev-token='))?.slice(12) || '';
  const portArg = argv.find((arg) => arg.startsWith('--port='))?.slice(7);
  const parsedPort = portArg ? Number(portArg) : 0;
  const port = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 0;
  const serveUiArg = argv.find((arg) => arg === '--serve-ui' || arg.startsWith('--serve-ui='));
  const serveUiDir = serveUiArg === '--serve-ui'
    ? resolve(desktopRoot, 'dist', 'ui')
    : serveUiArg
      ? resolve(serveUiArg.slice(11))
      : '';
  return { dev, devToken, port, serveUiDir };
}

function readHandshakeToken(stdin, timeoutMs = HANDSHAKE_TIMEOUT_MS) {
  return new Promise((resolveToken, rejectToken) => {
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      stdin.off('error', onError);
    };
    const fail = (message) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectToken(new Error(message));
    };
    const timer = setTimeout(() => fail('Timed out waiting for sidecar handshake token on stdin'), timeoutMs);
    timer.unref?.();
    const onData = (chunk) => {
      buffer += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      if (buffer.length > HANDSHAKE_MAX_BYTES) { fail('Sidecar handshake line exceeded maximum length'); return; }
      const nl = buffer.indexOf('\n');
      if (nl < 0) return;
      settled = true;
      cleanup();
      try {
        const parsed = JSON.parse(buffer.slice(0, nl).trim());
        if (!parsed || typeof parsed.token !== 'string' || parsed.token.length < 16) rejectToken(new Error('Invalid handshake token payload'));
        else resolveToken(parsed.token);
      } catch { rejectToken(new Error('Malformed handshake JSON on stdin')); }
    };
    const onEnd = () => fail('stdin closed before handshake token arrived');
    const onError = (error) => fail(`stdin error during handshake: ${error?.message || error}`);
    stdin.on('data', onData).on('end', onEnd).on('error', onError).resume();
  });
}

async function loadDefaultRuntimeModules() {
  const loaded = await Promise.all(RUNTIME_MODULE_PATHS.map((spec) => import(spec)));
  return Object.assign({}, ...loaded);
}

function normalizeSidecarOptions(options = {}) {
  const defaults = {
    port: 0, serveUiDir: '', injectDevToken: false, env: process.env, stderr: process.stderr,
    injectedComplete: null, retrievalRuntime: null, libraryEvents: null,
    studyCliPath: '', studyNodePath: resolveStudyNodePath(),
    deferHost: false, loadRuntimeModules: loadDefaultRuntimeModules,
  };
  const merged = { ...defaults, ...options };
  return {
    ...merged,
    deferHost: merged.deferHost === true,
    loadRuntimeModules: merged.loadRuntimeModules || loadDefaultRuntimeModules,
    bootTimer: merged.bootTimer || createBootTimer({ now: () => performance.now() }),
  };
}

function createSidecarDiscovery(mods, runner, env, getCustomPath) {
  return mods.createProviderDiscovery({
    listCandidates: (id, opts) => mods.listCandidatePaths(id, { ...opts, env }),
    probeVersion: (_id, executablePath) => mods.probeCliVersion(runner, executablePath),
    listAgyModels: (executablePath) => mods.probeAgyModels(runner, executablePath),
    checkCodexAuth: (executablePath) => mods.probeCodexAuth(runner, executablePath),
    listCodexModels: (executablePath) => mods.probeCodexModels(runner, executablePath),
    getCustomPath,
  });
}

function buildSidecarHostOptions(mods, opts) {
  return {
    configStore: opts.configStore, providerDiscovery: opts.providerDiscovery, jobExecutor: opts.jobExecutor,
    openaiComplete: (config, callOpts) => mods.createOpenAiCompleteAdapter(config, callOpts),
    openaiModels: mods.listOpenAiModels,
    agyComplete: (config, callOpts) => mods.createAgyCompleteAdapter(config, { ...callOpts, runner: opts.runner, warm: callOpts?.fresh ? null : opts.agyWarm }),
    codexComplete: (config, callOpts) => mods.createCodexCompleteAdapter(config, { ...callOpts, runner: opts.runner }),
    openExternal: (url) => mods.openExternalUrl(url),
    openCliTerminal: (request) => mods.openCliTerminal(request, { env: opts.env }),
    ensureDir: (dirPath) => mkdir(dirPath, { recursive: true }),
    injectedComplete: opts.injectedComplete, retrievalRuntime: opts.retrievalRuntime, libraryEvents: opts.libraryEvents,
    systemDrive: opts.env.SystemDrive || 'C:', studyCliPath: opts.resolvedStudyCliPath, studyNodePath: opts.studyNodePath,
    getBootTimings: () => opts.bootTimer.snapshot(),
  };
}

function maybeWarmConfiguredCli({ host, injectedComplete, providerDiscovery, syncAfterCall, isClosed }) {
  if (isClosed() || injectedComplete || !host?.config) return;
  const mode = host.config.mode;
  const needsWarm = (mode === 'agy' && !host.config.agy?.executablePath) || mode === 'codex';
  if (!needsWarm) return;
  const probe = typeof providerDiscovery.scanProvider === 'function'
    ? providerDiscovery.scanProvider(mode, { force: false })
    : providerDiscovery.scan({ force: false });
  void probe.then(() => syncAfterCall()).catch(() => {});
}

async function initializeSidecarRuntime(options, isClosed) {
  const { env, stderr, injectedComplete, studyCliPath, studyNodePath, bootTimer } = options;
  const [mods, resolvedStudyCliPath] = await Promise.all([
    options.loadRuntimeModules(),
    studyCliPath ? Promise.resolve(studyCliPath) : resolveStudyCliPath(env),
  ]);
  bootTimer.mark('importsLoadedMs');
  if (isClosed()) return null;

  const configStore = mods.createConfigStore({ env });
  const runner = mods.createProcessRunner();
  const jobExecutor = mods.createInProcessJobExecutor();
  const retrievalRuntime = options.retrievalRuntime || mods.createRetrievalRuntime(
    mods.createRetrievalRuntimePorts({ env, dshHome: configStore.dshHome, runner }),
  );
  const libraryEvents = options.libraryEvents || mods.createDesktopLibraryEvents();
  let host = null;
  const providerDiscovery = createSidecarDiscovery(mods, runner, env, (id) => host?.config?.[id]?.executablePath || '');

  // A stub model needs no agy; otherwise one spare may wait for the next call, as the settings say.
  const agyWarm = injectedComplete ? null : mods.createAgyWarm({
    runner, getConfig: () => host?.config ?? null, findExecutablePath: () => providerDiscovery.findReadyAgyPath(),
  });
  host = await mods.createDesktopHost(buildSidecarHostOptions(mods, {
    configStore, providerDiscovery, runner, jobExecutor, retrievalRuntime,
    libraryEvents, env, injectedComplete, resolvedStudyCliPath, studyNodePath, agyWarm, bootTimer,
  }));
  if (isClosed()) {
    await Promise.allSettled([host.dispose(), agyWarm?.dispose()]);
    return null;
  }
  const syncAfterCall = () => {
    if (isClosed()) return;
    agyWarm?.sync();
  };
  syncAfterCall();
  bootTimer.mark('hostReadyMs');
  bootTimer.mark('sidecarReadyMs');
  maybeWarmConfiguredCli({ host, injectedComplete, providerDiscovery, syncAfterCall, isClosed });
  if (env.STUDYHUB_BOOT_PROFILE === '1') stderr.write(`${formatBootProfileLine(bootTimer.snapshot())}\n`);
  return { host, agyWarm, syncAfterCall };
}

const makeHttp503 = (message, code) => Object.assign(new Error(message), { statusCode: 503, code });

function hostInitErrorOf(error) {
  const detail = error instanceof Error ? error.message : String(error || 'unknown error');
  return makeHttp503(`Sidecar host initialization failed: ${detail}`, 'host-init-failed');
}

/**
 * Sole Composition Root wiring domain policies, application use-cases, and Node adapters.
 * When `deferHost: true`, binds the loopback HTTP server first so `{"port":N}` unblocks Tauri
 * immediately while heavy ESM runtime modules load concurrently behind `ensureRuntime()`.
 */
export async function composeDesktopSidecar(rawOptions) {
  const options = normalizeSidecarOptions(rawOptions);
  const { token, port, serveUiDir, injectDevToken, deferHost, bootTimer, stderr } = options;
  let closed = false;
  let runtime = null;
  let runtimePromise = null;
  let initError = null;
  let kickstartTimer = null;

  const ensureRuntime = () => {
    if (closed) return Promise.reject(makeHttp503('Sidecar is shutting down', 'sidecar-closing'));
    if (runtime) return Promise.resolve(runtime);
    if (initError) return Promise.reject(initError);
    if (!runtimePromise) {
      runtimePromise = initializeSidecarRuntime(options, () => closed).then((ready) => {
        runtime = ready;
        return ready;
      }, (error) => {
        initError = hostInitErrorOf(error);
        stderr.write(`[studyhub-desktop] deferred host startup failed: ${error?.message || error}\n`);
        throw initError;
      });
    }
    return runtimePromise;
  };

  if (!deferHost) await ensureRuntime();

  const onCall = async (action, args) => {
    const ready = await ensureRuntime();
    if (closed || !ready) throw makeHttp503('Sidecar is shutting down', 'sidecar-closing');
    const result = await ready.host.call(action, args);
    ready.syncAfterCall();
    return result;
  };
  const onSubscribeEvents = (listener) => (runtime && !closed ? runtime.host.subscribeEvents(listener) : () => {});
  const waitUntilReady = deferHost ? async () => {
    const ready = await ensureRuntime();
    if (closed || !ready) throw makeHttp503('Sidecar is shutting down', 'sidecar-closing');
  } : null;

  const server = await startLocalServer({
    token, onCall, onSubscribeEvents, waitUntilReady, port, serveUiDir, injectDevToken,
  });
  bootTimer.mark('serverListeningMs');

  const kickstart = () => {
    if (!deferHost || closed || runtimePromise) return;
    kickstartTimer = setImmediate(() => {
      kickstartTimer = null;
      if (!closed) void ensureRuntime().catch(() => {});
    });
    kickstartTimer.unref?.();
  };

  async function shutdown() {
    if (closed) return;
    closed = true;
    if (kickstartTimer) { clearImmediate(kickstartTimer); kickstartTimer = null; }
    const serverClosing = server.close();
    const settledRuntime = runtime || (runtimePromise ? await runtimePromise.catch(() => null) : null);
    await Promise.allSettled([serverClosing, settledRuntime?.host?.dispose(), settledRuntime?.agyWarm?.dispose()]);
  }

  return Object.freeze({
    port: server.port, baseUrl: server.baseUrl,
    get host() { return runtime?.host ?? null; },
    kickstart, shutdown,
  });
}

function resolveMainIo(rawOptions) {
  return {
    argv: process.argv.slice(2), env: process.env, stdin: process.stdin, stdout: process.stdout,
    stderr: process.stderr, onExit: (code) => process.exit(code), loadRuntimeModules: null,
    ...rawOptions,
  };
}

function wireSidecarExit({ sidecar, stdin, dev, onExit }) {
  let exiting = false;
  const onSignal = () => void handleExit();
  async function handleExit() {
    if (exiting) return;
    exiting = true;
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await sidecar.shutdown();
    onExit(0);
  }
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  if (!dev) {
    stdin.once('end', () => void handleExit());
    stdin.once('close', () => void handleExit());
    stdin.resume();
    if (stdin.readableEnded || stdin.destroyed) void handleExit();
  }
}

/** Run the desktop sidecar CLI lifecycle with injectable stdio/env for deterministic in-process testing. */
export async function runSidecarMain(rawOptions = {}) {
  const { argv, env, stdin, stdout, stderr, onExit, loadRuntimeModules } = resolveMainIo(rawOptions);
  const bootTimer = createBootTimer({ now: () => performance.now(), originMs: stdin === process.stdin ? PROCESS_BOOT_ORIGIN_MS : performance.now() });
  const cli = parseCliArgs(argv);
  const token = cli.dev ? (cli.devToken || randomBytes(32).toString('hex')) : await readHandshakeToken(stdin);
  bootTimer.mark('handshakeReceivedMs');

  const sidecar = await composeDesktopSidecar({
    token, port: cli.port, serveUiDir: cli.serveUiDir, injectDevToken: cli.dev && Boolean(cli.serveUiDir),
    env, stderr, deferHost: true, bootTimer, ...(loadRuntimeModules ? { loadRuntimeModules } : {}),
  });

  stdout.write(`${JSON.stringify({ port: sidecar.port })}\n`);
  sidecar.kickstart();
  if (cli.dev) stderr.write(`[studyhub-desktop] dev server listening at ${sidecar.baseUrl}\n`);
  wireSidecarExit({ sidecar, stdin, dev: cli.dev, onExit });
  return sidecar;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runSidecarMain().catch((error) => {
    process.stderr.write(`[studyhub-desktop] fatal startup error: ${error?.message || error}\n`);
    process.exit(1);
  });
}
