import test from 'node:test';
import assert from 'node:assert/strict';
import { createRetrievalRuntime } from '../packages/studyhub-desktop/application/retrieval-runtime.js';
import { INDEX_TOOLS } from '../lib/retrieval-index.js';

const COMPANION = `mcp:${INDEX_TOOLS.query}`;

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function makeFakeClient({ id, hfEndpoint = '', alive: initialAlive = true, closeGate = null, onCloseStart = null, onClose = null } = {}) {
  let alive = initialAlive;
  const client = {
    id,
    hfEndpoint,
    closeCalls: 0,
    isRunning: () => alive,
    listTools: () => [
      { name: 'query_documents', description: 'q', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
      { name: 'ingest_data', description: 'i', inputSchema: { type: 'object', properties: {} } },
    ],
    callTool: async (name) => ({ content: [{ type: 'text', text: `${id}:${hfEndpoint}:${name}` }] }),
    close: async () => {
      client.closeCalls += 1;
      onCloseStart?.(client);
      if (closeGate) await closeGate.promise;
      alive = false;
      onClose?.(client);
    },
  };
  return client;
}

function makeDesktopCandidate(version = '4.15.1', dir = '/fake/desktop-ext') {
  return { valid: true, source: 'desktop', dir, version, serverPath: `${dir}/server.mjs`, ragEntry: `${dir}/rag.js` };
}

test('#2321 restart() during in-flight startClient and runHeal closes superseded client and starts fresh client with updated hfEndpoint', async () => {
  // Sub-case A: restart() while startClient is suspended
  let hfEndpoint = '';
  const startEntered = [createDeferred(), createDeferred()];
  const startGates = [createDeferred(), createDeferred()];
  const startCalls = [];
  const spawnedClients = [];

  const runtime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin', hfEndpoint }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async (_candidate, { hfEndpoint: ep }) => {
      const idx = startCalls.length;
      startCalls.push(ep);
      const client = makeFakeClient({ id: `c${idx + 1}`, hfEndpoint: ep });
      spawnedClients.push(client);
      startEntered[idx].resolve();
      await startGates[idx].promise;
      return client;
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const firstBoot = runtime.ensureReady({ allowStart: true });
  await startEntered[0].promise;
  assert.equal(startCalls.length, 1);
  assert.equal(startCalls[0], '');

  hfEndpoint = 'https://hf-mirror.com';
  let restartSettled = false;
  const restarted = runtime.restart().then((res) => { restartSettled = true; return res; });
  await flushMicrotasks();
  assert.equal(restartSettled, false, 'restart() must wait for in-flight startClient to settle');
  assert.equal(startCalls.length, 1, 'restart() must not spawn a second client before first settles');

  startGates[0].resolve();
  await startEntered[1].promise;
  assert.equal(spawnedClients[0].closeCalls, 1, 'superseded client is closed immediately');
  assert.equal(startCalls.length, 2, 'restart() starts fresh client after superseded one settles');
  assert.equal(startCalls[1], 'https://hf-mirror.com');

  startGates[1].resolve();
  const [bootRes, restartRes] = await Promise.all([firstBoot, restarted]);
  assert.equal(bootRes.running, false);
  assert.equal(restartRes.running, true);
  assert.equal(runtime.isRunning(), true);
  assert.equal(spawnedClients[0].isRunning(), false);
  assert.equal(spawnedClients[1].isRunning(), true);
  const callRes = await runtime.asDshToolsService().execute({ name: 'mcp__studyhub__query_documents', arguments: { query: 'hi' } });
  assert.equal(callRes.content[0].text, 'c2:https://hf-mirror.com:query_documents');
  await runtime.dispose();

  // Sub-case B: restart() while runHeal is suspended
  let healEndpoint = '';
  const healEntered = createDeferred();
  const healGate1 = createDeferred();
  let healCount = 0;
  const startEndpoints = [];
  const runtimeHeal = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin', hfEndpoint: healEndpoint }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => {
      healCount += 1;
      if (healCount === 1) {
        healEntered.resolve();
        await healGate1.promise;
      }
      return {};
    },
    startClient: async (_candidate, { hfEndpoint: ep }) => {
      startEndpoints.push(ep);
      return makeFakeClient({ id: `h${startEndpoints.length}`, hfEndpoint: ep });
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const healBoot = runtimeHeal.ensureReady({ allowStart: true });
  await healEntered.promise;
  assert.equal(healCount, 1);
  assert.equal(startEndpoints.length, 0);

  healEndpoint = 'https://mirror-2.example';
  const healRestart = runtimeHeal.restart();
  await flushMicrotasks();
  assert.equal(healCount, 1, 'restart() waits for in-flight runHeal before starting a new heal');

  healGate1.resolve();
  const [healBootRes, healRestartRes] = await Promise.all([healBoot, healRestart]);
  assert.equal(healBootRes.running, false);
  assert.equal(healRestartRes.running, true);
  assert.deepEqual(startEndpoints, ['https://mirror-2.example'], 'superseded runHeal bails out without calling startClient');
  await runtimeHeal.dispose();

  // Sub-case C: stale in-flight startClient rejection does not pollute error state after restart()
  const failEntered = createDeferred();
  const failGate = createDeferred();
  let attempt = 0;
  const runtimeErr = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      attempt += 1;
      if (attempt === 1) {
        failEntered.resolve();
        await failGate.promise;
        throw new Error('stale-boot-error');
      }
      return makeFakeClient({ id: 'recovered' });
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const errBoot = runtimeErr.ensureReady({ allowStart: true });
  await failEntered.promise;
  const errRestart = runtimeErr.restart();
  await flushMicrotasks();
  failGate.resolve();
  const [errBootRes, errRestartRes] = await Promise.all([errBoot, errRestart]);
  assert.equal(errBootRes.running, false);
  assert.equal(errRestartRes.running, true);
  const status = runtimeErr.enrichStatus({ companion: { id: COMPANION, running: true } });
  assert.equal(status.extension.error, undefined);
  await runtimeErr.dispose();
});

test('#2321 stop() during in-flight startClient waits for settlement, closes late-arriving client, and leaves client null', async () => {
  const startEntered = createDeferred();
  const startGate = createDeferred();
  const closeEntered = createDeferred();
  const closeGate = createDeferred();
  let capturedOnExit = null;
  let startCount = 0;
  let firstClient = null;

  const runtime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async (_candidate, { onExit }) => {
      startCount += 1;
      capturedOnExit = onExit;
      if (startCount === 1) {
        startEntered.resolve();
        await startGate.promise;
        firstClient = makeFakeClient({ id: 'zombie', closeGate, onCloseStart: () => closeEntered.resolve() });
        return firstClient;
      }
      return makeFakeClient({ id: 'fresh' });
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const boot = runtime.ensureReady({ allowStart: true });
  await startEntered.promise;

  let stopSettled = false;
  const stopped = runtime.stop().then(() => { stopSettled = true; });
  await flushMicrotasks();
  assert.equal(stopSettled, false, 'stop() must wait for in-flight startClient to settle');

  startGate.resolve();
  await closeEntered.promise;
  await flushMicrotasks();
  assert.equal(firstClient.closeCalls, 1, 'late-arriving client close() is invoked immediately');
  assert.equal(stopSettled, false, 'stop() must wait until late-arriving client.close() finishes');

  closeGate.resolve();
  const [bootRes] = await Promise.all([boot, stopped]);
  assert.equal(stopSettled, true);
  assert.equal(bootRes.running, false);
  assert.equal(runtime.isRunning(), false, 'no zombie resurrection after stop()');

  capturedOnExit?.({ code: 1, stderr: 'late exit noise' });
  const statusAfterStop = runtime.enrichStatus({ companion: { id: COMPANION, running: false } });
  assert.equal(Boolean(statusAfterStop.companion.notStarted), false);
  assert.equal(statusAfterStop.extension.error, undefined);

  const freshRes = await runtime.ensureReady({ allowStart: true });
  assert.equal(freshRes.running, true);
  assert.equal(startCount, 2);
  await runtime.dispose();
});

test('#2321 beforeRepair(), beforeSwap(), and uninstall() wait for in-flight runHeal/startClient and never resurrect old client', async () => {
  // 1. beforeRepair() during in-flight runHeal
  const repairEvents = [];
  const healEntered = createDeferred();
  const healGate = createDeferred();
  let repairStartCalls = 0;
  const repairRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => {
      repairEvents.push('heal-start');
      healEntered.resolve();
      await healGate.promise;
      repairEvents.push('heal-end');
      return {};
    },
    startClient: async () => {
      repairStartCalls += 1;
      return makeFakeClient({ id: 'should-not-start' });
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const repairBoot = repairRuntime.ensureReady({ allowStart: true });
  await healEntered.promise;
  repairEvents.push('beforeRepair-start');
  const prep = repairRuntime.beforeRepair().then(() => { repairEvents.push('beforeRepair-end'); });
  await flushMicrotasks();
  assert.deepEqual(repairEvents, ['heal-start', 'beforeRepair-start'], 'beforeRepair() must not return while runHeal is still active');

  healGate.resolve();
  await Promise.all([repairBoot, prep]);
  assert.deepEqual(repairEvents, ['heal-start', 'beforeRepair-start', 'heal-end', 'beforeRepair-end']);
  assert.equal(repairStartCalls, 0, 'superseded boot must not spawn client after beforeRepair()');
  assert.equal(repairRuntime.isRunning(), false);
  await repairRuntime.dispose();

  // 2. install() beforeSwap() during in-flight startClient
  const swapEvents = [];
  const swapStartEntered = createDeferred();
  const swapStartGate = createDeferred();
  let swapStartCount = 0;
  let swapOldClient = null;
  let installedVersion = '4.15.0';
  const swapRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate(installedVersion) }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async (candidate) => {
      swapStartCount += 1;
      if (swapStartCount === 1) {
        swapStartEntered.resolve();
        await swapStartGate.promise;
        swapOldClient = makeFakeClient({ id: `v-${candidate.version}`, onClose: () => swapEvents.push('old-client-closed') });
        return swapOldClient;
      }
      return makeFakeClient({ id: `v-${candidate.version}` });
    },
    installer: {
      async install({ beforeSwap }) {
        swapEvents.push('beforeSwap-called');
        await beforeSwap();
        swapEvents.push('swap-disk-begin');
        installedVersion = '4.15.1';
        return { version: '4.15.1', dir: '/fake/desktop-ext' };
      },
      async uninstall() { return { removed: true }; },
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const swapBoot = swapRuntime.ensureReady({ allowStart: true });
  await swapStartEntered.promise;
  const installing = swapRuntime.install();
  await flushMicrotasks();
  assert.deepEqual(swapEvents, ['beforeSwap-called'], 'beforeSwap() must wait for in-flight startup before disk swap begins');

  swapStartGate.resolve();
  await Promise.all([swapBoot, installing]);
  assert.deepEqual(swapEvents, ['beforeSwap-called', 'old-client-closed', 'swap-disk-begin']);
  assert.equal(swapOldClient.closeCalls, 1);
  assert.equal(swapRuntime.isRunning(), true);
  await swapRuntime.dispose();

  // 3. uninstall() during in-flight startClient
  const uninstallEvents = [];
  const uninstallStartEntered = createDeferred();
  const uninstallStartGate = createDeferred();
  let removed = false;
  let uninstallOldClient = null;
  const uninstallRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: removed ? null : makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    saveSettings: async () => {},
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      uninstallStartEntered.resolve();
      await uninstallStartGate.promise;
      uninstallOldClient = makeFakeClient({ id: 'pre-uninstall', onClose: () => uninstallEvents.push('pre-uninstall-closed') });
      return uninstallOldClient;
    },
    installer: {
      async install() { return { version: '4.15.1', dir: '/fake/desktop-ext' }; },
      async uninstall() {
        uninstallEvents.push('uninstall-disk-begin');
        removed = true;
        return { removed: true };
      },
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const uninstallBoot = uninstallRuntime.ensureReady({ allowStart: true });
  await uninstallStartEntered.promise;
  const uninstalling = uninstallRuntime.uninstall();
  await flushMicrotasks();
  assert.deepEqual(uninstallEvents, [], 'uninstall() must not remove files while in-flight startup is pending');

  uninstallStartGate.resolve();
  const [uninstallBootRes, uninstallRes] = await Promise.all([uninstallBoot, uninstalling]);
  assert.equal(uninstallBootRes.running, false);
  assert.equal(uninstallRes.status, 'removed');
  assert.deepEqual(uninstallEvents, ['pre-uninstall-closed', 'uninstall-disk-begin']);
  assert.equal(uninstallOldClient.closeCalls, 1);
  assert.equal(uninstallRuntime.isRunning(), false);
  await uninstallRuntime.dispose();
});

test('#2321 concurrent stop(), restart(), and dispose() during in-flight startup have zero deadlocks and close every spawned client', async () => {
  // Sub-case A: restart() immediately followed by stop() must not resurrect a client
  const gateAEntered = createDeferred();
  const gateA = createDeferred();
  const clientsA = [];
  const runtimeA = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      const client = makeFakeClient({ id: `a${clientsA.length + 1}` });
      clientsA.push(client);
      if (clientsA.length === 1) {
        gateAEntered.resolve();
        await gateA.promise;
      }
      return client;
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const bootA = runtimeA.ensureReady({ allowStart: true });
  await gateAEntered.promise;
  const restartA = runtimeA.restart();
  const stopA = runtimeA.stop();
  await flushMicrotasks();
  gateA.resolve();
  const [bootARes, restartARes] = await Promise.all([bootA, restartA, stopA]);
  assert.equal(bootARes.running, false);
  assert.equal(restartARes.running, false);
  assert.equal(clientsA.length, 1, 'stop() after restart() prevents spawning a second client');
  assert.equal(clientsA[0].closeCalls, 1);
  assert.equal(runtimeA.isRunning(), false);
  await runtimeA.dispose();

  // Sub-case B: concurrent restart(), stop(), restart(), dispose() with slow close()
  const gateBEntered = createDeferred();
  const gateB = createDeferred();
  const closeEnteredB = createDeferred();
  const closeGateB = createDeferred();
  const clientsB = [];
  const runtimeB = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      const first = clientsB.length === 0;
      const client = makeFakeClient({
        id: `b${clientsB.length + 1}`,
        closeGate: first ? closeGateB : null,
        onCloseStart: first ? () => closeEnteredB.resolve() : null,
      });
      clientsB.push(client);
      if (first) {
        gateBEntered.resolve();
        await gateB.promise;
      }
      return client;
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const bootB = runtimeB.ensureReady({ allowStart: true });
  await gateBEntered.promise;
  const ops = [runtimeB.restart(), runtimeB.stop(), runtimeB.restart(), runtimeB.dispose()];
  await flushMicrotasks();
  gateB.resolve();
  await closeEnteredB.promise;
  closeGateB.resolve();
  await Promise.all([bootB, ...ops]);

  assert.equal(runtimeB.isRunning(), false);
  assert.ok(clientsB.length >= 1);
  for (const client of clientsB) {
    assert.equal(client.closeCalls, 1, `client ${client.id} must be closed cleanly`);
    assert.equal(client.isRunning(), false);
  }
  const afterDispose = await runtimeB.ensureReady({ allowStart: true });
  assert.equal(afterDispose.running, false);
});

test('#2321 ensureReady() never returns an invalidated epoch promise or weaker allowStart/forceRediscover promise', async () => {
  // Sub-case A: ensureReady({ allowStart: true }) after stop() while prior start is still draining starts fresh client for new epoch
  const startEntered = createDeferred();
  const startGate1 = createDeferred();
  let starts = 0;
  const runtime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      starts += 1;
      if (starts === 1) {
        startEntered.resolve();
        await startGate1.promise;
      }
      return makeFakeClient({ id: `s${starts}` });
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const boot1 = runtime.ensureReady({ allowStart: true });
  await startEntered.promise;
  const stopping = runtime.stop();
  const boot2 = runtime.ensureReady({ allowStart: true });
  await flushMicrotasks();
  assert.equal(starts, 1, 'boot2 must wait for doomed boot1 to settle before spawning');

  startGate1.resolve();
  const [res1, , res2] = await Promise.all([boot1, stopping, boot2]);
  assert.equal(res1.running, false);
  assert.equal(res2.running, true, 'post-stop ensureReady must launch a client for the new epoch');
  assert.equal(starts, 2);
  assert.equal(runtime.isRunning(), true);
  await runtime.dispose();

  // Sub-case B: concurrent allowStart:true is not swallowed by an in-flight allowStart:false probe
  const discoverEntered = createDeferred();
  const discoverGate = createDeferred();
  let discoverCalls = 0;
  let probeStarts = 0;
  const probeRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => {
      discoverCalls += 1;
      if (discoverCalls === 1) {
        discoverEntered.resolve();
        await discoverGate.promise;
      }
      return { selected: makeDesktopCandidate() };
    },
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      probeStarts += 1;
      return makeFakeClient({ id: `p${probeStarts}` });
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const probeOnly = probeRuntime.ensureReady({ allowStart: false });
  await discoverEntered.promise;
  const fullBoot = probeRuntime.ensureReady({ allowStart: true });
  discoverGate.resolve();
  const [probeRes, fullRes] = await Promise.all([probeOnly, fullBoot]);
  assert.equal(probeRes.running, false);
  assert.equal(fullRes.running, true, 'allowStart:true must not be swallowed by in-flight allowStart:false');
  assert.equal(probeStarts, 1);
  assert.equal(probeRuntime.isRunning(), true);
  await probeRuntime.dispose();
});

test('#2321 exclusive maintenance hold blocks StartupWait/ensureReady polls during swap, uninstall, and repair windows', async () => {
  // 1. Mid-swap hold (pre-swap download keeps active server running; mid-swap blocks polls; post-swap restarts)
  const swapMidEntered = createDeferred();
  const swapMidGate = createDeferred();
  let swapSpawnCount = 0;
  let swapDiscoverDuringWindow = 0;
  let inSwapWindow = false;
  const swapRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => {
      if (inSwapWindow) swapDiscoverDuringWindow += 1;
      return { selected: makeDesktopCandidate() };
    },
    readSettings: async () => ({ provider: COMPANION }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      swapSpawnCount += 1;
      return makeFakeClient({ id: `sw${swapSpawnCount}` });
    },
    installer: {
      async install({ beforeSwap }) {
        await beforeSwap();
        inSwapWindow = true;
        swapMidEntered.resolve();
        await swapMidGate.promise;
        inSwapWindow = false;
        return { version: '4.15.1', dir: '/fake/desktop-ext' };
      },
      async uninstall() { return { removed: true }; },
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  await swapRuntime.ensureReady({ allowStart: true });
  assert.equal(swapSpawnCount, 1);
  const installTask = swapRuntime.install();
  await swapMidEntered.promise;

  const pollDuringSwap = await swapRuntime.ensureReady({ allowStart: true });
  const configuredDuringSwap = await swapRuntime.ensureReadyIfConfigured();
  assert.equal(pollDuringSwap.running, false, 'ensureReady must not spawn during active swap window');
  assert.equal(configuredDuringSwap.running, false, 'ensureReadyIfConfigured must not spawn during active swap window');
  assert.equal(swapSpawnCount, 1, 'zero clients spawned while swapping');
  assert.equal(swapDiscoverDuringWindow, 0);

  swapMidGate.resolve();
  await installTask;
  assert.equal(swapSpawnCount, 2, 'post-install startup runs once swap hold is cleared');
  assert.equal(swapRuntime.isRunning(), true);
  await swapRuntime.dispose();

  // 2. Mid-uninstall hold
  const uninstallMidEntered = createDeferred();
  const uninstallMidGate = createDeferred();
  let removed = false;
  let uninstallStarts = 0;
  const uninstallRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: removed ? null : makeDesktopCandidate() }),
    readSettings: async () => ({ provider: COMPANION }),
    saveSettings: async () => {},
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      uninstallStarts += 1;
      return makeFakeClient({ id: `u${uninstallStarts}` });
    },
    installer: {
      async install() { return { version: '4.15.1', dir: '/fake/desktop-ext' }; },
      async uninstall() {
        uninstallMidEntered.resolve();
        await uninstallMidGate.promise;
        removed = true;
        return { removed: true };
      },
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const uninstallTask = uninstallRuntime.uninstall();
  await uninstallMidEntered.promise;
  const pollDuringUninstall = await uninstallRuntime.ensureReady({ allowStart: true });
  assert.equal(pollDuringUninstall.running, false);
  assert.equal(uninstallStarts, 0, 'zero clients spawned while uninstalling');
  uninstallMidGate.resolve();
  await uninstallTask;
  assert.equal(uninstallStarts, 0);
  await uninstallRuntime.dispose();

  // 3. Mid-repair hold (beforeRepair -> polls blocked -> afterRepair releases hold and restarts)
  let repairStarts = 0;
  const repairRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: COMPANION }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async () => {
      repairStarts += 1;
      return makeFakeClient({ id: `r${repairStarts}` });
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  await repairRuntime.beforeRepair();
  const pollDuringRepair = await repairRuntime.ensureReady({ allowStart: true });
  assert.equal(pollDuringRepair.running, false);
  assert.equal(repairStarts, 0, 'zero clients spawned between beforeRepair() and afterRepair()');
  const afterRepairRes = await repairRuntime.afterRepair();
  assert.equal(afterRepairRes.running, true);
  assert.equal(repairStarts, 1);
  await repairRuntime.dispose();
});

test('#2321 early onExit before promotion never pollutes stop() state or promotes a dead client, and write-tool re-checks client after lock', async () => {
  // Sub-case A: handshake crash fires onExit before startClient rejects, while stop() supersedes it
  const crashEntered = createDeferred();
  const crashRelease = createDeferred();
  let crashAttempt = 0;
  const crashRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async (_candidate, { onExit }) => {
      crashAttempt += 1;
      if (crashAttempt === 1) {
        onExit({ code: 1, stderr: 'handshake crash stderr' });
        crashEntered.resolve();
        await crashRelease.promise;
        throw new Error('handshake failed');
      }
      return makeFakeClient({ id: 'clean-after-stop' });
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const crashingBoot = crashRuntime.ensureReady({ allowStart: true });
  await crashEntered.promise;
  const stopping = crashRuntime.stop();
  crashRelease.resolve();
  await Promise.all([crashingBoot, stopping]);

  const statusAfterStop = crashRuntime.enrichStatus({ companion: { id: COMPANION, running: false } });
  assert.equal(Boolean(statusAfterStop.companion.notStarted), false, 'early onExit of superseded start must not stick notStarted');
  assert.equal(statusAfterStop.extension.error, undefined);
  const nextBoot = await crashRuntime.ensureReady({ allowStart: true });
  assert.equal(nextBoot.running, true, 'subsequent start must not be blocked by stale failedKey');
  assert.equal(crashAttempt, 2);
  await crashRuntime.dispose();

  // Sub-case B: onExit fires just before startClient resolves (dead client must be closed, never promoted)
  let deadClient = null;
  const deadRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    startClient: async (_candidate, { onExit }) => {
      deadClient = makeFakeClient({ id: 'dead-on-arrival', alive: false });
      onExit({ code: 137, stderr: 'killed right after handshake' });
      return deadClient;
    },
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  const deadRes = await deadRuntime.ensureReady({ allowStart: true });
  assert.equal(deadRes.running, false, 'already-exited client must never be promoted');
  assert.equal(deadRes.notStarted, true);
  assert.match(deadRes.error, /killed right after handshake/);
  assert.equal(deadClient.closeCalls, 1, 'already-exited client is closed cleanly');
  assert.equal(deadRuntime.isRunning(), false);
  await deadRuntime.dispose();

  // Sub-case C: write-tool waiting on withIndexLock gets structured retrieval-start-failed if stopped mid-wait
  const lockEntered = createDeferred();
  const lockRelease = createDeferred();
  const lockRuntime = createRetrievalRuntime({
    canInstallPlatform: true,
    discover: async () => ({ selected: makeDesktopCandidate() }),
    readSettings: async () => ({ provider: 'builtin' }),
    ensureRetrievalDirs: async () => {},
    runHeal: async () => ({}),
    withIndexLock: async (work) => {
      lockEntered.resolve();
      await lockRelease.promise;
      return work();
    },
    startClient: async () => makeFakeClient({ id: 'locked-client' }),
    getCurrentVersion: () => '4.15.1',
    getSinceVersion: () => '4.6.2',
  });

  await lockRuntime.ensureReady({ allowStart: true });
  const writePromise = lockRuntime.asDshToolsService().execute({ name: 'mcp__studyhub__ingest_data', arguments: {} });
  await lockEntered.promise;
  await lockRuntime.stop();
  lockRelease.resolve();
  await assert.rejects(writePromise, (err) => err?.code === 'retrieval-start-failed');
  await lockRuntime.dispose();
});
