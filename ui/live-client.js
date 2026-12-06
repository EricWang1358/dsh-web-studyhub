import { captureAudio } from './live-audio.js';
import { LiveAudioHealth } from './live-audio-health.js';

const MAX_QUEUED_BYTES = 960000;
const BASE64_CHUNK_BYTES = 0x8000;

function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let offset = 0; offset < view.length; offset += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...view.subarray(offset, offset + BASE64_CHUNK_BYTES));
  }
  return btoa(binary);
}

export function mergeLiveSnapshot(previous, patch) {
  if (!previous || previous.id !== patch.id) return patch;
  if (!patch.segments?.length) return { ...previous, ...patch, segments: previous.segments };
  const segments = new Map(previous.segments.map((segment) => [segment.id, segment]));
  for (const segment of patch.segments || []) segments.set(segment.id, segment);
  return { ...previous, ...patch, segments: [...segments.values()].sort((a, b) => a.id - b.id) };
}

/** Kept alive above page navigation so creating questions never stops the class. */
export class LiveClient {
  constructor(call, { capture = captureAudio } = {}) {
    this.call = call;
    this.capture = capture;
    this.listeners = new Set();
    this.state = { session: null, capturing: false, busy: false, error: '', errorKind: '', errorFacts: null };
    this.queue = Promise.resolve();
    this.queuedBytes = 0;
    this.queueGen = 0;
    this.queueAborted = false;
    this.epoch = 0;
    this.health = new LiveAudioHealth();
    this.captureId = 0;
    this.subscribe = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
    this.getSnapshot = () => this.state;
  }
  update(patch) { this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  resetQueue() {
    this.queueGen += 1;
    this.queueAborted = false;
    this.queue = Promise.resolve();
    this.queuedBytes = 0;
    this.health.update({ queuedBytes: 0 });
  }
  abortQueue() {
    this.queueAborted = true;
    this.queuedBytes = 0;
    this.health.update({ queuedBytes: 0 });
  }
  syncInputAudio(input, status = this.state.session?.status) {
    if (!input || (input.source ? input.source !== 'system' : this.health.getSnapshot().kind !== 'system')) return;
    const now = this.health.now();
    const phase = status === 'paused' ? 'paused' : ['ended', 'error'].includes(status) ? 'stopped' : (input.phase || 'running');
    this.health.update({
      kind: 'system',
      phase,
      label: input.label || '',
      context: '',
      muted: !!input.muted,
      level: phase === 'running' ? (input.level || 0) : 0,
      peak: phase === 'running' ? (input.peak || 0) : 0,
      capturedMs: input.capturedMs || 0,
      acceptedMs: input.acceptedMs || 0,
      queuedBytes: 0,
      lastFrameAt: input.frameAgeMs == null ? null : now - input.frameAgeMs,
      lastSoundAt: input.soundAgeMs == null ? null : now - input.soundAgeMs,
      lastAckAt: input.ackAgeMs == null ? null : now - input.ackAgeMs,
    });
  }
  accept(rawPatch) {
    if (!rawPatch) return;
    const { inputAudio, ...patch } = rawPatch;
    const session = mergeLiveSnapshot(this.state.session, patch);
    this.syncInputAudio(inputAudio, session?.status);
    const previous = this.state.session;
    if (previous && Object.keys(session).every((key) => session[key] === previous[key] ||
      (key !== 'segments' && JSON.stringify(session[key]) === JSON.stringify(previous[key])))) return;
    this.update({ session });
  }
  async start(kind, args) {
    if (this.state.busy || this.state.capturing) return;
    const epoch = ++this.epoch;
    const captureId = ++this.captureId;
    this.health.reset(kind, 'requesting');
    this.update({ busy: true, error: '', errorKind: '', errorFacts: null });
    let capture, session;
    try {
      if (kind === 'system') {
        const started = await this.call('live.start', { ...args, audioSource: 'system' });
        const { inputAudio, ...rest } = started || {};
        session = rest;
        if (epoch !== this.epoch) {
          if (session?.id) await Promise.resolve(this.call('live.stop', { id: session.id })).catch(() => {});
          return;
        }
        this.audio = null;
        this.health.phase('running');
        this.syncInputAudio(inputAudio);
        this.resetQueue();
        this.update({ session, capturing: true });
        return;
      }
      capture = await this.capture(kind, (bytes) => { if (captureId === this.captureId) this.enqueue(bytes); },
        () => { if (captureId === this.captureId) void this.stop().catch((error) => this.fail(error)); },
        (state) => { if (captureId === this.captureId) this.health.update(state); });
      if (epoch !== this.epoch) { await Promise.resolve(capture.stop()).catch(() => {}); return; }
      this.audio = capture;
      this.health.phase('running');
      session = await this.call('live.start', args);
      if (epoch !== this.epoch) {
        if (this.audio === capture) this.audio = null;
        await Promise.resolve(capture.stop()).catch(() => {});
        if (session?.id) await Promise.resolve(this.call('live.stop', { id: session.id })).catch(() => {});
        return;
      }
      this.resetQueue();
      this.update({ session, capturing: true });
    } catch (error) {
      if (this.audio === capture) this.audio = null;
      await Promise.resolve(capture?.stop()).catch(() => {});
      if (this.epoch === epoch) {
        this.health.phase('stopped');
        this.fail(error);
      }
      throw error;
    } finally {
      if (this.epoch === epoch) this.update({ busy: false });
    }
  }
  enqueue(bytes) {
    this.health.frame(bytes);
    const id = this.state.session?.id;
    if (!id || !this.state.capturing || this.queueAborted) return;
    const size = bytes.byteLength;
    const gen = this.queueGen;
    if (this.queuedBytes + size > MAX_QUEUED_BYTES) {
      this.abortQueue();
      this.fail(new Error('音频上传跟不上，已停止实录。已收到的内容仍然保留，请检查连接后继续'));
      void this.stop().catch((error) => this.fail(error));
      return;
    }
    this.queuedBytes += size;
    this.health.update({ queuedBytes: this.queuedBytes });
    // One request in flight; no blind retries that could duplicate speech.
    this.queue = this.queue.then(async () => {
      if (this.queueAborted || gen !== this.queueGen) return;
      const data = bytesToBase64(bytes);
      const result = await this.call('live.audio', { id, data });
      if (gen === this.queueGen && !this.queueAborted && !['paused', 'ended', 'error'].includes(result?.status)) {
        this.health.acknowledge(size);
      }
    }).catch((error) => {
      if (gen !== this.queueGen || this.queueAborted) return;
      this.abortQueue();
      this.fail(error);
      // Stop after the queue drains; never wait on that queue from within itself.
      void this.stop().catch((failure) => this.fail(failure));
    }).finally(() => {
      if (gen !== this.queueGen) return;
      this.queuedBytes = this.queueAborted ? 0 : Math.max(0, this.queuedBytes - size);
      this.health.update({ queuedBytes: this.queuedBytes });
    });
  }
  fail(error) { this.update({ error: String(error.message || error), errorKind: error?.tabRefusal || '', errorFacts: error?.captureFacts || null }); }
  async poll() {
    const session = this.state.session;
    const epoch = this.epoch;
    if (!session || this.polling || this.state.busy) return;
    this.polling = true;
    try {
      const patch = await this.call('live.poll', { id: session.id, since: session.revision });
      if (this.epoch === epoch && this.state.session?.id === session.id) {
        this.accept(patch);
        if (['ended', 'error'].includes(patch?.status) && this.state.capturing) {
          this.abortQueue();
          this.update({ capturing: false });
          const audio = this.audio;
          this.audio = null;
          await audio?.stop();
          if (this.epoch === epoch) this.health.phase('stopped');
        }
      }
    } finally { this.polling = false; }
  }
  async open(id) {
    if (this.state.capturing || this.state.busy) throw new Error('请先结束当前实录');
    const epoch = ++this.epoch;
    this.health.reset();
    const session = await this.call('live.get', { id });
    if (this.epoch !== epoch) return;
    const { inputAudio, ...rest } = session || {};
    this.syncInputAudio(inputAudio);
    this.update({ session: rest, error: '' });
  }
  close(id) {
    if (this.state.session?.id !== id || this.state.capturing || this.state.busy) return;
    ++this.epoch;
    this.health.reset();
    this.update({ session: null });
  }
  async pause() {
    const sessionId = this.state.session?.id;
    if (this.state.busy || !sessionId) return;
    const epoch = ++this.epoch;
    this.update({ busy: true });
    const paused = this.state.session.status !== 'paused';
    this.audio?.pause(true);
    this.health.phase('paused');
    try {
      await this.queue;
      if (this.epoch !== epoch || this.state.session?.id !== sessionId) return;
      const result = await this.call(paused ? 'live.pause' : 'live.resume', { id: sessionId });
      if (this.epoch !== epoch || this.state.session?.id !== sessionId) return;
      const nowPaused = result.status === 'paused';
      this.update({ session: { ...this.state.session, status: result.status } });
      this.audio?.pause(nowPaused);
      this.health.phase(nowPaused ? 'paused' : 'running');
      this.syncInputAudio(result?.inputAudio);
    } catch (error) {
      if (this.epoch === epoch && this.state.session?.id === sessionId) {
        this.audio?.pause(!paused);
        this.health.phase(paused ? 'running' : 'paused');
        this.fail(error);
      }
      throw error;
    } finally {
      if (this.epoch === epoch) this.update({ busy: false });
    }
    if (this.epoch === epoch && this.state.session?.id === sessionId) await this.poll();
  }
  async stop() {
    if (this.stopping) return this.stopping;
    const stopEpoch = ++this.epoch;
    const sessionId = this.state.session?.id;
    if (!sessionId && !this.audio && !this.state.busy && !this.state.capturing) {
      this.health.phase('stopped');
      return;
    }
    const pending = (async () => {
      this.update({ busy: true });
      try {
        const audio = this.audio;
        this.audio = null;
        await audio?.stop();
        this.health.phase('stopped');
        if (this.state.capturing) this.update({ capturing: false });
        if (!sessionId) return;
        await this.queue;
        const stopped = await this.call('live.stop', { id: sessionId });
        if (this.epoch === stopEpoch) this.accept(stopped);
      } finally {
        if (this.stopping === pending) {
          this.stopping = null;
          this.update({ busy: false });
        }
      }
    })();
    this.stopping = pending;
    return pending;
  }
  dispose() {
    ++this.epoch;
    this.abortQueue();
    if (this.state.capturing) void this.stop().catch(() => {});
    else if (!this.stopping) {
      const audio = this.audio;
      this.audio = null;
      void Promise.resolve(audio?.stop()).catch(() => {});
      this.health.phase('stopped');
      if (this.state.busy) this.update({ busy: false });
    }
  }
}
