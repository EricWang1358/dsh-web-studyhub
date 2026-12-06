import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveClient } from '../ui/live-client.js';
import { captureAudio, isAudioCaptureActive } from '../ui/live-audio.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 12) {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

function filledBuffer(byteLength, seed = 1) {
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i += 1) bytes[i] = (i * 31 + seed) & 0xff;
  return bytes.buffer;
}

function withFakeAudioGlobals(config, fn) {
  const saved = {
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    AudioContext: Object.getOwnPropertyDescriptor(globalThis, 'AudioContext'),
    AudioWorkletNode: Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode'),
    MediaStream: Object.getOwnPropertyDescriptor(globalThis, 'MediaStream'),
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };
  const state = {
    createdUrls: [],
    revokedUrls: [],
    ports: [],
    stoppedTracks: 0,
    closeCalls: 0,
  };
  const track = {
    label: 'Built-in Mic', muted: false, enabled: true,
    addEventListener() {}, removeEventListener() {},
    stop() { state.stoppedTracks += 1; },
  };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class FakeMediaStream { constructor(tracks) { this.tracks = tracks; } }
  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.destination = {};
      this.audioWorklet = {
        addModule: async (url) => { if (config.addModuleError) throw config.addModuleError; return url; },
      };
    }
    addEventListener() {}
    removeEventListener() {}
    async resume() {}
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    async close() {
      state.closeCalls += 1;
      if (config.closeGate) await config.closeGate.promise;
      if (config.closeError) throw config.closeError;
      this.state = 'closed';
    }
  }
  class FakeAudioWorkletNode {
    constructor() {
      let currentHandler = null;
      const seenHandlers = [];
      const port = {
        closed: false,
        posted: [],
        get onmessage() { return currentHandler; },
        set onmessage(handler) {
          currentHandler = handler;
          if (typeof handler === 'function') seenHandlers.push(handler);
        },
        postMessage(message) {
          port.posted.push(message);
          if (message === 'flush' && config.flushError) throw config.flushError;
          if (message === 'flush' && config.autoFlush) queueMicrotask(() => currentHandler?.({ data: 'flushed' }));
        },
        close() { port.closed = true; },
        deliverLate(data) {
          if (currentHandler) currentHandler({ data });
          else seenHandlers.at(-1)?.({ data });
        },
      };
      this.port = port;
      state.ports.push(port);
    }
    connect() {}
    disconnect() {}
  }

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => stream, getDisplayMedia: async () => stream } },
  });
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: FakeAudioContext });
  Object.defineProperty(globalThis, 'AudioWorkletNode', { configurable: true, value: FakeAudioWorkletNode });
  Object.defineProperty(globalThis, 'MediaStream', { configurable: true, value: FakeMediaStream });
  URL.createObjectURL = () => {
    const url = `blob:test-worklet-${state.createdUrls.length + 1}`;
    state.createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => { state.revokedUrls.push(url); };

  const restore = () => {
    URL.createObjectURL = saved.createObjectURL;
    URL.revokeObjectURL = saved.revokeObjectURL;
    for (const key of ['navigator', 'AudioContext', 'AudioWorkletNode', 'MediaStream']) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  };
  return Promise.resolve().then(() => fn(state)).finally(restore);
}

test('upload failure aborts queued backlog instead of sending remaining chunks or hanging stop()', async () => {
  const firstChunk = deferred();
  const stopDone = deferred();
  const audioCalls = [];
  const stopCalls = [];
  let emit;

  const client = new LiveClient(async (action, args) => {
    if (action === 'live.start') return { id: 's-fail', status: 'live', segments: [], revision: 0 };
    if (action === 'live.audio') {
      audioCalls.push(args);
      if (audioCalls.length === 1) return firstChunk.promise;
      return { status: 'live' };
    }
    if (action === 'live.stop') {
      stopCalls.push(args);
      stopDone.resolve();
      return { id: 's-fail', status: 'ended', segments: [], revision: 1 };
    }
    throw new Error(`unexpected action: ${action}`);
  }, {
    capture: async (_kind, onAudio) => {
      emit = onAudio;
      return { stop: async () => {}, pause() {} };
    },
  });

  await client.start('microphone', {});
  for (let i = 0; i < 5; i += 1) emit(filledBuffer(3200, i));
  assert.equal(client.queuedBytes, 16000);

  firstChunk.reject(new Error('network reset'));
  await stopDone.promise;
  await flushMicrotasks();

  assert.equal(audioCalls.length, 1, 'remaining 4 queued chunks must be aborted, not uploaded');
  assert.deepEqual(stopCalls, [{ id: 's-fail' }]);
  assert.equal(client.queuedBytes, 0);
  assert.equal(client.health.getSnapshot().queuedBytes, 0);
  assert.equal(client.getSnapshot().busy, false);
  assert.equal(client.getSnapshot().capturing, false);
  assert.equal(client.getSnapshot().session.status, 'ended');
  assert.equal(client.getSnapshot().error, 'network reset');
});

test('backpressure overflow (> 960000 bytes) aborts queued backlog and completes live.stop cleanly', async () => {
  const firstChunk = deferred();
  const stopDone = deferred();
  const audioCalls = [];
  const stopCalls = [];
  let emit;

  const client = new LiveClient(async (action, args) => {
    if (action === 'live.start') return { id: 's-bp', status: 'live', segments: [], revision: 0 };
    if (action === 'live.audio') {
      audioCalls.push(args);
      if (audioCalls.length === 1) return firstChunk.promise;
      return { status: 'live' };
    }
    if (action === 'live.stop') {
      stopCalls.push(args);
      stopDone.resolve();
      return { id: 's-bp', status: 'ended', segments: [], revision: 1 };
    }
    throw new Error(`unexpected action: ${action}`);
  }, {
    capture: async (_kind, onAudio) => {
      emit = onAudio;
      return { stop: async () => {}, pause() {} };
    },
  });

  await client.start('microphone', {});
  emit(filledBuffer(96000, 0));
  await flushMicrotasks();
  assert.equal(audioCalls.length, 1, 'chunk #1 is in flight on the stalled connection');
  for (let i = 1; i < 10; i += 1) emit(filledBuffer(96000, i));
  assert.equal(client.queuedBytes, 960000);

  // One more chunk exceeds the 960000-byte cap and triggers backpressure abort.
  emit(filledBuffer(3200, 99));
  assert.match(client.getSnapshot().error, /音频上传跟不上/);

  firstChunk.resolve({ status: 'live' });
  await stopDone.promise;
  await flushMicrotasks();

  assert.equal(audioCalls.length, 1, 'overflowed backlog must not keep sending live.audio');
  assert.deepEqual(stopCalls, [{ id: 's-bp' }]);
  assert.equal(client.queuedBytes, 0);
  assert.equal(client.health.getSnapshot().queuedBytes, 0);
  assert.equal(client.getSnapshot().busy, false);
  assert.equal(client.getSnapshot().capturing, false);
  assert.equal(client.getSnapshot().session.status, 'ended');
});

test('normal user stop() still drains queued and flushed chunks (including >0x8000 buffers) before live.stop', async () => {
  const actions = [];
  const payloads = [];
  const chunkGates = [deferred(), deferred(), deferred()];
  const oversized = filledBuffer(140000, 7);
  let emit;

  const client = new LiveClient(async (action, args) => {
    actions.push(action);
    if (action === 'live.start') return { id: 's-drain', status: 'live', segments: [], revision: 0 };
    if (action === 'live.audio') {
      const idx = payloads.length;
      payloads.push(args.data);
      await chunkGates[idx].promise;
      return { status: 'live' };
    }
    if (action === 'live.stop') return { id: 's-drain', status: 'ended', segments: [], revision: 1 };
    throw new Error(`unexpected action: ${action}`);
  }, {
    capture: async (_kind, onAudio) => {
      emit = onAudio;
      return {
        stop: async () => { onAudio(oversized); },
        pause() {},
      };
    },
  });

  await client.start('microphone', {});
  emit(filledBuffer(3200, 1));
  emit(filledBuffer(3200, 2));

  const stopping = client.stop();
  for (const gate of chunkGates) {
    gate.resolve();
    await flushMicrotasks();
  }
  await stopping;

  assert.deepEqual(actions, ['live.start', 'live.audio', 'live.audio', 'live.audio', 'live.stop']);
  assert.equal(Buffer.from(payloads[2], 'base64').compare(Buffer.from(oversized)), 0);
  assert.equal(client.queuedBytes, 0);
  assert.equal(client.getSnapshot().busy, false);
  assert.equal(client.getSnapshot().capturing, false);
  assert.equal(client.getSnapshot().session.status, 'ended');
});

test('cross-session queueGen isolation prevents late chunk from aborted session 1 from corrupting session 2', async () => {
  const s1Chunk = deferred();
  const s2Chunk = deferred();
  let startCount = 0;
  let emit;

  const client = new LiveClient(async (action, args) => {
    if (action === 'live.start') {
      startCount += 1;
      return { id: `s-${startCount}`, status: 'live', segments: [], revision: 0 };
    }
    if (action === 'live.audio') {
      if (args.id === 's-1') return s1Chunk.promise;
      return s2Chunk.promise;
    }
    if (action === 'live.poll') return { id: 's-1', status: 'ended', segments: [], revision: 2 };
    if (action === 'live.stop') return { id: args.id, status: 'ended', segments: [], revision: 3 };
    throw new Error(`unexpected action: ${action}`);
  }, {
    capture: async (_kind, onAudio) => {
      emit = onAudio;
      return { stop: async () => {}, pause() {} };
    },
  });

  await client.start('microphone', {});
  emit(filledBuffer(3200, 1));
  assert.equal(client.queuedBytes, 3200);

  // Server ends s-1 while its in-flight upload is still stalled on the network.
  await client.poll();
  assert.equal(client.getSnapshot().capturing, false);

  // Learner starts s-2 and queues a chunk before s-1's stalled upload rejects.
  await client.start('microphone', {});
  emit(filledBuffer(6400, 2));
  assert.equal(client.queuedBytes, 6400);

  s1Chunk.reject(new Error('late s-1 failure'));
  await flushMicrotasks();

  assert.equal(client.getSnapshot().session.id, 's-2');
  assert.equal(client.getSnapshot().capturing, true);
  assert.equal(client.getSnapshot().error, '');
  assert.equal(client.queuedBytes, 6400, 'late s-1 settlement must not decrement s-2 queuedBytes');
  assert.equal(client.health.getSnapshot().queuedBytes, 6400);

  s2Chunk.resolve({ status: 'live' });
  await flushMicrotasks();
  assert.equal(client.queuedBytes, 0);
  await client.stop();
});

test('open(id) drops stale responses when superseded by open(B), close(), or active start()', async () => {
  // 1) open('A') superseded by open('B')
  const getA1 = deferred();
  const client1 = new LiveClient(async (action, args) => {
    if (action === 'live.get' && args.id === 'A') return getA1.promise;
    if (action === 'live.get' && args.id === 'B') return { id: 'B', status: 'ended', segments: [], revision: 2 };
    throw new Error(`unexpected: ${action}`);
  });
  const openingA1 = client1.open('A');
  await client1.open('B');
  getA1.resolve({ id: 'A', status: 'ended', segments: [], revision: 1 });
  await openingA1;
  assert.equal(client1.getSnapshot().session.id, 'B');

  // 2) open('A') superseded by close('X')
  const getA2 = deferred();
  const client2 = new LiveClient(async (action, args) => {
    if (action === 'live.get' && args.id === 'A') return getA2.promise;
    throw new Error(`unexpected: ${action}`);
  });
  client2.update({ session: { id: 'X', status: 'ended', segments: [], revision: 0 } });
  const openingA2 = client2.open('A');
  client2.close('X');
  getA2.resolve({ id: 'A', status: 'ended', segments: [], revision: 1 });
  await openingA2;
  assert.equal(client2.getSnapshot().session, null);

  // 3) open('A') superseded by active start()
  const getA3 = deferred();
  const client3 = new LiveClient(async (action, args) => {
    if (action === 'live.get' && args.id === 'A') return getA3.promise;
    if (action === 'live.start') return { id: 'live-now', status: 'live', segments: [], revision: 0 };
    if (action === 'live.stop') return { id: 'live-now', status: 'ended', segments: [], revision: 1 };
    throw new Error(`unexpected: ${action}`);
  }, {
    capture: async () => ({ stop: async () => {}, pause() {} }),
  });
  const openingA3 = client3.open('A');
  await client3.start('microphone', {});
  getA3.resolve({ id: 'A', status: 'ended', segments: [], revision: 1 });
  await openingA3;
  assert.equal(client3.getSnapshot().session.id, 'live-now');
  assert.equal(client3.getSnapshot().capturing, true);
  await client3.stop();
});

test('pause() aborts cleanly when superseded by stop() during queue drain, and rolls back mic/health on RPC failure', async () => {
  // Part A: stop() during pause()'s await this.queue prevents live.pause
  const pendingChunk = deferred();
  const actions = [];
  let emit;
  const raceClient = new LiveClient(async (action) => {
    actions.push(action);
    if (action === 'live.start') return { id: 's-race', status: 'live', segments: [], revision: 0 };
    if (action === 'live.audio') return pendingChunk.promise;
    if (action === 'live.stop') return { id: 's-race', status: 'ended', segments: [], revision: 1 };
    return { status: 'paused' };
  }, {
    capture: async (_kind, onAudio) => {
      emit = onAudio;
      return { stop: async () => {}, pause() {} };
    },
  });
  await raceClient.start('microphone', {});
  emit(filledBuffer(3200, 3));
  const pausing = raceClient.pause();
  const stopping = raceClient.stop();
  pendingChunk.resolve({ status: 'live' });
  await Promise.all([pausing, stopping]);

  assert.equal(actions.includes('live.pause'), false, 'superseded pause() must not send live.pause');
  assert.equal(raceClient.getSnapshot().session.status, 'ended');
  assert.equal(raceClient.getSnapshot().busy, false);
  assert.equal(raceClient.getSnapshot().capturing, false);

  // Part B: live.pause failure rolls back audio mute and health phase
  const pauseCalls = [];
  const failClient = new LiveClient(async (action) => {
    if (action === 'live.start') return { id: 's-pfail', status: 'live', segments: [], revision: 0 };
    if (action === 'live.pause') throw new Error('weak network timeout');
    if (action === 'live.stop') return { id: 's-pfail', status: 'ended', segments: [], revision: 1 };
    throw new Error(`unexpected: ${action}`);
  }, {
    capture: async () => ({
      stop: async () => {},
      pause(value) { pauseCalls.push(value); },
    }),
  });
  await failClient.start('microphone', {});
  await assert.rejects(failClient.pause(), /weak network timeout/);

  assert.deepEqual(pauseCalls, [true, false], 'mic must be unmuted when live.pause fails');
  assert.equal(failClient.health.getSnapshot().phase, 'running');
  assert.equal(failClient.getSnapshot().session.status, 'live');
  assert.equal(failClient.getSnapshot().error, 'weak network timeout');
  assert.equal(failClient.getSnapshot().busy, false);
  await failClient.stop();
});

test('superseding stop(), close(), or dispose() during busy transitions never deadlocks busy', async () => {
  const startRpc = deferred();
  const stopRpc = deferred();
  const client = new LiveClient(async (action, args) => {
    if (action === 'live.start') return startRpc.promise;
    if (action === 'live.stop') {
      if (args.id === 'stale-live') throw new Error('stale cleanup failure');
      return stopRpc.promise;
    }
    throw new Error(`unexpected: ${action}`);
  }, { capture: async () => ({ stop: async () => {}, pause() {} }) });

  // Existing archived session is open when learner starts a new live session.
  client.update({ session: { id: 'prev-session', status: 'ended', segments: [], revision: 1 } });
  const starting = client.start('microphone', {});
  await flushMicrotasks();
  assert.equal(client.getSnapshot().busy, true);

  // Delayed close('prev-session') while busy must be ignored (no abort / busy deadlock).
  client.close('prev-session');
  assert.equal(client.getSnapshot().session.id, 'prev-session');

  const stopping = client.stop();
  await flushMicrotasks();
  client.close('prev-session');
  assert.equal(client.getSnapshot().busy, true);

  // Stale start() settles while stop() is still awaiting live.stop().
  startRpc.resolve({ id: 'stale-live', status: 'live', segments: [], revision: 0 });
  await starting;
  assert.equal(client.getSnapshot().busy, true, 'stale start() finally must not clear busy while stop() is running');
  assert.equal(client.getSnapshot().error, '', 'stale start() cleanup failure must not poison active error state');

  // dispose() during in-flight stop() must still let stop() release busy when done.
  client.dispose();
  stopRpc.resolve({ id: 'prev-session', status: 'ended', segments: [], revision: 2 });
  await stopping;
  assert.equal(client.getSnapshot().busy, false);
  assert.equal(client.getSnapshot().capturing, false);

  // dispose() during in-flight start() must release busy immediately without deadlock.
  const hungStart = deferred();
  const client2 = new LiveClient(async (action) => (action === 'live.start' ? hungStart.promise : { id: 's-disp', status: 'ended', segments: [], revision: 1 }),
    { capture: async () => ({ stop: async () => {}, pause() {} }) });
  const starting2 = client2.start('microphone', {});
  await flushMicrotasks();
  assert.equal(client2.getSnapshot().busy, true);
  client2.dispose();
  assert.equal(client2.getSnapshot().busy, false, 'dispose() during start() must clear busy');
  hungStart.resolve({ id: 's-disp', status: 'live', segments: [], revision: 0 });
  await starting2;
  assert.equal(client2.getSnapshot().busy, false);
});

test('captureAudio revokes Blob URL, binds timers, handles throwing flush, and deduplicates stop()', async () => {
  // 1) addModule revokes Blob URL immediately; method-bound env timers preserve `this`; timeout detaches port
  await withFakeAudioGlobals({ autoFlush: false }, async (state) => {
    const timers = [];
    const cleared = [];
    const frames = [];
    const env = {
      tag: 'bound-env',
      now: () => 0, tabAllowed: () => true, embedded: () => false, host: () => ({}),
      setTimer(fn, ms) {
        assert.equal(this.tag, 'bound-env', 'env.setTimer must keep its receiver');
        const id = timers.length + 1;
        timers.push({ id, fn, ms });
        return id;
      },
      clearTimer(id) {
        assert.equal(this.tag, 'bound-env', 'env.clearTimer must keep its receiver');
        cleared.push(id);
      },
    };
    const handle = await captureAudio('microphone', (data) => frames.push(data), () => {}, () => {}, env);
    assert.deepEqual(state.revokedUrls, state.createdUrls, 'Blob URL must be revoked immediately after addModule resolves');
    const stopping = handle.stop();
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 250);
    timers[0].fn();
    await stopping;
    const port = state.ports[0];
    assert.equal(port.onmessage, null, 'port.onmessage must be cleared after flush timeout');
    assert.equal(port.closed, true, 'port.close() must be called on teardown');
    assert.equal(state.revokedUrls.length, 1, 'Blob URL must not be double-revoked');
    port.deliverLate(new ArrayBuffer(3200));
    assert.equal(frames.length, 0, 'late worklet frames must be ignored after stop()');
  });

  // 2) addModule rejection revokes Blob URL and stops tracks
  await withFakeAudioGlobals({ addModuleError: new Error('worklet syntax error') }, async (state) => {
    const env = { now: () => 0, tabAllowed: () => true, embedded: () => false, host: () => ({}) };
    await assert.rejects(captureAudio('microphone', () => {}, () => {}, () => {}, env), /worklet syntax error/);
    assert.deepEqual(state.revokedUrls, state.createdUrls, 'Blob URL must be revoked when addModule rejects');
    assert.equal(state.stoppedTracks, 1);
  });

  // 3) throwing port.postMessage('flush') still clears timer, runs cleanup(), and concurrent stop() awaits teardown
  const closeGate = deferred();
  await withFakeAudioGlobals({ flushError: new Error('port closed'), closeGate }, async (state) => {
    const cleared = [];
    const env = {
      now: () => 0, tabAllowed: () => true, embedded: () => false, host: () => ({}),
      setTimer: () => 77,
      clearTimer: (id) => { cleared.push(id); },
    };
    const handle = await captureAudio('microphone', () => {}, () => {}, () => {}, env);
    assert.equal(isAudioCaptureActive(), true);
    let secondDone = false;
    const stop1 = handle.stop();
    const stop2 = handle.stop().then(() => { secondDone = true; });
    await flushMicrotasks();
    assert.equal(secondDone, false, 'concurrent stop() must await full cleanup');
    closeGate.resolve();
    await Promise.all([stop1, stop2]);
    assert.deepEqual(cleared, [77]);
    assert.equal(state.stoppedTracks, 1);
    assert.equal(isAudioCaptureActive(), false);
    assert.equal(state.ports[0].onmessage, null);
    assert.equal(state.ports[0].closed, true);
  });

  // 4) context.close() rejection still detaches port and keeps Blob URL revoked
  await withFakeAudioGlobals({ autoFlush: true, closeError: new Error('close failed') }, async (state) => {
    const env = { now: () => 0, tabAllowed: () => true, embedded: () => false, host: () => ({}) };
    const handle = await captureAudio('microphone', () => {}, () => {}, () => {}, env);
    await assert.rejects(handle.stop(), /close failed/);
    assert.deepEqual(state.revokedUrls, state.createdUrls);
    assert.equal(state.ports[0].onmessage, null);
    assert.equal(state.ports[0].closed, true);
  });
});
