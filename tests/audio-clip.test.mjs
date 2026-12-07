import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StudyService } from '../lib/service.js';
import { drainLocalClipPool, transcribeClip, transcribeLocally, wavPcm } from '../lib/contexts/audio/clip.js';
import { createUploadRegistry } from '../lib/audio-upload.js';
import { wavBytes, VOICE_MAX_SECONDS } from '../ui/voice/wav.js';

/* A voice answer is transcribed once (#1031): audio.clip.transcribe reads the uploaded clip, asks one tier (a configured cloud provider, else the
   local live engine), and deletes the raw audio on every path, success or failure. No real provider: a fake fetch and the fake sherpa engine. */

const FAKE_ENGINE = fileURLToPath(new URL('./fixtures/live-local/fake-sherpa.cjs', import.meta.url));
const KEY = 'AIzaClipTestKey_00000000000000001';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const square = (seconds) => Int16Array.from({ length: Math.round(seconds * 16000) }, (_, i) => (i % 32 < 16 ? 8000 : -8000));

async function fixture(t, { fetch, key = KEY, engine = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'audio-clip-')), previous = process.env.DSH_HOME;
  process.env.DSH_HOME = join(dir, 'home');
  let modelDir;
  if (engine) {
    modelDir = join(dir, 'model');
    await import('node:fs/promises').then(({ mkdir }) => mkdir(modelDir, { recursive: true }));
    for (const name of ['model.int8.onnx', 'tokens.txt', 'silero_vad.onnx']) await writeFile(join(modelDir, name), 'fake');
  }
  const root = join(dir, 'library');
  const service = new StudyService(root, { fetch: fetch || (async () => { throw new Error('no provider in this test'); }),
    liveLocal: { engine: engine ? { enginePath: FAKE_ENGINE, modelDir } : null } });
  t.after(async () => {
    // The warm recognizer owns this fixture's model files until the process-wide pool releases it.
    if (engine) await drainLocalClipPool();
    await service.dispose?.();
    if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  if (key) await service.call('audio.settings.set', { paidKey: key });
  const call = (action, args) => service.call(action, args);
  const upload = async (bytes, { finish = true } = {}) => {
    const { uploadId } = await call('audio.upload.start', { name: 'voice-answer.wav', size: bytes.length });
    for (let offset = 0; offset < bytes.length; offset += 1024 * 1024)
      await call('audio.upload.chunk', { uploadId, offset, data: Buffer.from(bytes.subarray(offset, offset + 1024 * 1024)).toString('base64') });
    if (finish) await call('audio.upload.finish', { uploadId });
    return uploadId;
  };
  const folders = () => readdir(join(root, 'audio-uploads')).catch(() => []);
  return { call, upload, folders };
}

test('the WAV of the recorder is 16 kHz mono PCM16, and the server reads its samples back byte for byte', () => {
  const samples = Int16Array.from({ length: 16000 }, (_, i) => Math.round(Math.sin(i / 10) * 8000));
  const wav = Buffer.from(wavBytes([samples]));
  const read = wavPcm(wav);
  assert.equal(read.rate, 16000);
  assert.equal(read.seconds, 1);
  assert.ok(Buffer.from(samples.buffer).equals(read.pcm));
  assert.equal(wavPcm(Buffer.from('not a wav file at all, just text')), null);
});

/** Build a custom RIFF/WAVE Buffer from `[id, bodyBuffer]` chunks for parser boundary tests. */
function makeWav(chunks) {
  const parts = [Buffer.from('RIFF\0\0\0\0WAVE', 'ascii')];
  for (const [id, body] of chunks) {
    const header = Buffer.alloc(8);
    header.write(id, 0, 4, 'ascii');
    header.writeUInt32LE(body.length, 4);
    parts.push(header, body);
    if (body.length % 2 === 1) parts.push(Buffer.from([0]));
  }
  const out = Buffer.concat(parts);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
}

/** Build a 16-byte PCM `fmt ` body with configurable header fields. */
function fmtBody({ tag = 1, channels = 1, rate = 16000, bits = 16 } = {}) {
  const body = Buffer.alloc(16);
  body.writeUInt16LE(tag, 0);
  body.writeUInt16LE(channels, 2);
  body.writeUInt32LE(rate, 4);
  const blockAlign = Math.max(1, Math.floor((channels * bits) / 8));
  body.writeUInt32LE(rate * blockAlign, 8);
  body.writeUInt16LE(blockAlign, 12);
  body.writeUInt16LE(bits, 14);
  return body;
}

test('wavPcm returns null on non-Buffer inputs, truncated fmt chunks, and invalid format fields instead of throwing or returning Infinity/NaN', () => {
  for (const bad of [null, undefined, 'RIFF0000WAVEfmt ', wavBytes([square(0.1)]), { length: 64 }, Buffer.alloc(43)]) {
    assert.equal(wavPcm(bad), null);
  }

  // 44-byte RIFF/WAVE where a 16-byte JUNK chunk pushes a fmt header to offset 36 (body = 44 == EOF).
  const truncatedFmtAtEof = Buffer.alloc(44);
  truncatedFmtAtEof.write('RIFF', 0, 'ascii');
  truncatedFmtAtEof.writeUInt32LE(36, 4);
  truncatedFmtAtEof.write('WAVEJUNK', 8, 'ascii');
  truncatedFmtAtEof.writeUInt32LE(16, 16);
  truncatedFmtAtEof.write('fmt ', 36, 'ascii');
  truncatedFmtAtEof.writeUInt32LE(16, 40);
  assert.equal(wavPcm(truncatedFmtAtEof), null);

  // fmt chunk claiming size 18 while only 16 bytes remain after its header.
  const truncatedExtendedFmt = Buffer.alloc(44);
  truncatedExtendedFmt.write('RIFF', 0, 'ascii');
  truncatedExtendedFmt.writeUInt32LE(36, 4);
  truncatedExtendedFmt.write('WAVE', 8, 'ascii');
  truncatedExtendedFmt.write('JUNK', 12, 'ascii');
  truncatedExtendedFmt.writeUInt32LE(0, 16);
  truncatedExtendedFmt.write('fmt ', 20, 'ascii');
  truncatedExtendedFmt.writeUInt32LE(18, 24);
  fmtBody().copy(truncatedExtendedFmt, 28);
  assert.equal(wavPcm(truncatedExtendedFmt), null);

  // Zero or invalid rate / channels / bits / tag must return null (never Infinity or NaN).
  const pcm = Buffer.alloc(64);
  for (const fields of [
    { rate: 0 },
    { channels: 0 },
    { bits: 0 },
    { bits: 12 },
    { tag: 3 },
  ]) {
    assert.equal(wavPcm(makeWav([['fmt ', fmtBody(fields)], ['data', pcm]])), null);
  }

  // Odd-sized preceding chunk padding + truncated data chunk clamps cleanly to available bytes.
  const oddAndTruncatedData = makeWav([['JUNK', Buffer.from([1, 2, 3])], ['fmt ', fmtBody()], ['data', Buffer.alloc(100)]]);
  oddAndTruncatedData.writeUInt32LE(0xffffffff, oddAndTruncatedData.indexOf('data') + 4);
  const parsed = wavPcm(oddAndTruncatedData);
  assert.ok(parsed);
  assert.equal(parsed.pcm.length, 100);
  assert.ok(Number.isFinite(parsed.seconds) && parsed.seconds > 0);
});

test('wavPcm never throws across every byte-by-byte prefix of a WAV with an odd-sized JUNK chunk', () => {
  const full = makeWav([['JUNK', Buffer.from([1, 2, 3, 4, 5])], ['fmt ', fmtBody()], ['data', Buffer.alloc(320)]]);
  for (let len = 0; len <= full.length; len++) {
    const parsed = wavPcm(full.subarray(0, len));
    if (parsed !== null) {
      assert.ok(Number.isFinite(parsed.seconds) && parsed.seconds >= 0, `prefix ${len} had non-finite seconds`);
      assert.ok(Buffer.isBuffer(parsed.pcm));
    }
  }
});

test('transcribeClip rejects truncated and malformed WAVs with a format error and deletes the upload on both cloud and local paths', async (t) => {
  const truncatedFmt = Buffer.alloc(44);
  truncatedFmt.write('RIFF', 0, 'ascii');
  truncatedFmt.writeUInt32LE(36, 4);
  truncatedFmt.write('WAVEJUNK', 8, 'ascii');
  truncatedFmt.writeUInt32LE(16, 16);
  truncatedFmt.write('fmt ', 36, 'ascii');
  truncatedFmt.writeUInt32LE(16, 40);

  const invalidBits = makeWav([['fmt ', fmtBody({ bits: 12 })], ['data', Buffer.alloc(320)]]);
  const invalidChannels = makeWav([['fmt ', fmtBody({ channels: 0 })], ['data', Buffer.alloc(320)]]);

  for (const opts of [{ key: KEY }, { key: null, engine: true }]) {
    const h = await fixture(t, opts);
    for (const bad of [truncatedFmt, invalidBits, invalidChannels]) {
      const id = await h.upload(bad);
      await assert.rejects(h.call('audio.clip.transcribe', { uploadId: id }), /格式/);
      assert.deepEqual(await h.folders(), []);
    }
  }
});

test('a cloud tier transcribes the clip once, and the raw audio is gone afterwards', async (t) => {
  let asked = 0;
  const h = await fixture(t, { fetch: async (url) => {
    if (String(url).includes('transcribe:') || String(url).includes('generateContent')) { asked++; return json({ candidates: [{ content: { parts: [{ text: '幂等和指数退避' }] } }], usageMetadata: {} }); }
    return json({});
  } });
  const id = await h.upload(wavBytes([square(1.5)]));
  const result = await h.call('audio.clip.transcribe', { uploadId: id });
  assert.equal(result.text, '幂等和指数退避');
  assert.equal(asked, 1);
  assert.deepEqual(await h.folders(), [], 'the clip is deleted after it was read');
  await assert.rejects(h.call('audio.clip.transcribe', { uploadId: id }), /失效/, 'a clip is transcribed once');
});

test('a failing provider still deletes the raw audio', async (t) => {
  const h = await fixture(t, { fetch: async () => json({ error: { message: 'upstream STT failure' } }, 400) });
  const id = await h.upload(wavBytes([square(1)]));
  await assert.rejects(h.call('audio.clip.transcribe', { uploadId: id }));
  assert.deepEqual(await h.folders(), []);
});

test('no provider and no local engine: a setup error with its own code (no message matching), and the clip is deleted', async (t) => {
  const h = await fixture(t, { key: null });
  const id = await h.upload(wavBytes([square(1)]));
  await assert.rejects(h.call('audio.clip.transcribe', { uploadId: id }), (error) => error.code === 'AUDIO_SETUP');
  assert.deepEqual(await h.folders(), []);
});

test('an upload that never finished is cancelled, not left behind, when it is asked to be transcribed', async (t) => {
  const h = await fixture(t);
  const bytes = wavBytes([square(1)]);
  const { uploadId } = await h.call('audio.upload.start', { name: 'voice-answer.wav', size: bytes.length });
  await assert.rejects(h.call('audio.clip.transcribe', { uploadId }), /没有传完/);
  assert.deepEqual(await h.folders(), []);
});

test('a clip longer than the voice limit is refused and deleted', async (t) => {
  const h = await fixture(t);
  const id = await h.upload(wavBytes([new Int16Array((VOICE_MAX_SECONDS + 10) * 16000)]));
  await assert.rejects(h.call('audio.clip.transcribe', { uploadId: id }), new RegExp(`${VOICE_MAX_SECONDS} 秒`));
  assert.deepEqual(await h.folders(), []);
});

test('without a cloud key, the installed local live engine transcribes the clip on this computer', async (t) => {
  const h = await fixture(t, { key: null, engine: true });
  const id = await h.upload(wavBytes([square(1), new Int16Array(9600), square(0.5)]));
  const result = await h.call('audio.clip.transcribe', { uploadId: id });
  assert.equal(result.text, '句（10）句（5）', 'every final of the local engine, in order, the open segment flushed');
  assert.equal(result.tier, 'local');
  assert.deepEqual(await h.folders(), []);
});

test('只用付费密钥 is honoured: the default of the audio settings or the request, never a free key when it is on', async (t) => {
  const FREE = 'AIzaClipTestFreeKey_000000000000001';
  let asked = 0;
  const h = await fixture(t, { key: null, fetch: async () => { asked++; return json({ candidates: [{ content: { parts: [{ text: '免费转写' }] } }], usageMetadata: {} }); } });
  await h.call('audio.settings.set', { freeKey: FREE, paidOnlyByDefault: true });
  const first = await h.upload(wavBytes([square(1)]));
  await assert.rejects(h.call('audio.clip.transcribe', { uploadId: first }), (error) => error.code === 'AUDIO_SETUP', 'the default is paid only and there is no paid key');
  assert.equal(asked, 0, 'the free key was not used');
  assert.deepEqual(await h.folders(), []);
  await h.call('audio.settings.set', { paidOnlyByDefault: false });
  const second = await h.upload(wavBytes([square(1)]));
  await assert.rejects(h.call('audio.clip.transcribe', { uploadId: second, paidOnly: true }), (error) => error.code === 'AUDIO_SETUP', 'the request asks for paid only');
  assert.equal(asked, 0, 'the free key was not used');
  const third = await h.upload(wavBytes([square(1)]));
  assert.equal((await h.call('audio.clip.transcribe', { uploadId: third })).text, '免费转写', 'with paid-only off the free key transcribes');
  assert.equal(asked, 1);
});

test('a clip whose declared size is over the limit is refused before it is read, and a WAV with no sensible length is refused as a format', async (t) => {
  let read = false;
  const removed = [];
  const uploads = { claimUpload: () => ({ path: '/never/read.wav', size: 200 * 32000 }), cancelUpload: async () => {}, dropUnclaimedUpload: async () => {},
    discardUpload: async (upload) => { removed.push(upload.path); } };
  await assert.rejects(transcribeClip({ root: '/r', uploadId: 'u', uploads, settings: {}, local: async () => { read = true; return null; } }), /90 秒/);
  assert.equal(read, false, 'no tier was asked');
  assert.deepEqual(removed, ['/never/read.wav'], 'the clip is deleted all the same');
  const h = await fixture(t);
  const silentRate = Buffer.from(wavBytes([square(1)], 0));
  const id = await h.upload(silentRate);
  await assert.rejects(h.call('audio.clip.transcribe', { uploadId: id }), /格式/);
  assert.deepEqual(await h.folders(), []);
});

test('the local engine that never answers after the clip is sent gives up instead of hanging the answer', async () => {
  class Silent {
    constructor() { this.listeners = {}; setTimeout(() => this.emit('message', { data: JSON.stringify({ setupComplete: {} }) }), 5); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    emit(type, event) { for (const fn of this.listeners[type] || []) fn(event); }
    send() {}
    close() { this.emit('close', { code: 1006, reason: '' }); }
  }
  const started = Date.now();
  await assert.rejects(transcribeLocally(Silent, Buffer.alloc(3200), { replyTimeoutMs: 50 }), /没有按时/);
  assert.ok(Date.now() - started < 5000);
});

test('the local engine gets time for the clip it was sent: 30 s plus 1.5 times the clip, not a fixed minute for up to 92 s', async (t) => {
  class Silent {
    constructor() { this.listeners = {}; setTimeout(() => this.emit('message', { data: JSON.stringify({ setupComplete: {} }) }), 5); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    emit(type, event) { for (const fn of this.listeners[type] || []) fn(event); }
    send() {}
    close() { this.emit('close', { code: 1006, reason: '' }); }
  }
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  let outcome = null;
  // 90 s of 16 kHz mono PCM16.
  transcribeLocally(Silent, Buffer.alloc(90 * 32000)).then(() => { outcome = 'text'; }, (error) => { outcome = error.message; });
  t.mock.timers.tick(5);
  await settle();
  t.mock.timers.tick(150_000);
  await settle();
  assert.equal(outcome, null, 'a minute and a half of speech is still being worked on after 150 s');
  t.mock.timers.tick(15_001);
  await settle();
  assert.match(String(outcome), /没有按时/, 'it gives up at 30 s + 1.5 × 90 s');
});

test('a clip another import has already claimed is not cancelled under it; an unfinished one is', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'audio-clip-claim-'));
  try {
    const registry = createUploadRegistry();
    const { uploadId } = await registry.startUpload(dir, { name: 'a.wav', size: 4 });
    await registry.appendUpload(dir, { uploadId, offset: 0, data: Buffer.from('abcd').toString('base64') });
    registry.finishUpload(dir, uploadId);
    registry.claimUpload(dir, uploadId);
    const settings = {}, local = async () => null;
    await assert.rejects(transcribeClip({ root: dir, uploadId, uploads: registry, settings, local }), /已经在导入/);
    assert.deepEqual(await readdir(join(dir, 'audio-uploads')), [uploadId], 'the claimed upload is still there');
    const open = await registry.startUpload(dir, { name: 'b.wav', size: 4 });
    await assert.rejects(transcribeClip({ root: dir, uploadId: open.uploadId, uploads: registry, settings, local }), /没有传完/);
    assert.deepEqual(await readdir(join(dir, 'audio-uploads')), [uploadId], 'the unfinished one is gone');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

/** Build a deterministic fake WebSocket class that tracks close calls and listener removal. */
function makeFakeSocketClass({ onCreate, onSend, onClose } = {}) {
  const instances = [];
  class FakeSocket {
    constructor() {
      this.listeners = { message: [], error: [], close: [] };
      this.removed = [];
      this.closeCalls = 0;
      this.sent = [];
      instances.push(this);
      onCreate?.(this);
    }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    removeEventListener(type, fn) {
      this.removed.push(type);
      const list = this.listeners[type];
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    emit(type, event) { for (const fn of [...(this.listeners[type] || [])]) fn(event); }
    send(payload) { this.sent.push(payload); onSend?.(this, payload); }
    close() { this.closeCalls += 1; onClose?.(this); }
  }
  return { FakeSocket, instances };
}

test('transcribeLocally rejects malformed/non-object JSON messages before and after setupComplete without waiting for timeout', async () => {
  for (const badData of ['{not-valid-json', 'null']) {
    const before = makeFakeSocketClass({
      onCreate: (sock) => queueMicrotask(() => sock.emit('message', { data: badData })),
      // Even if close() synchronously emits a 1006 close event, the invalid-message error must win.
      onClose: (sock) => sock.emit('close', { code: 1006, reason: 'closed' }),
    });
    await assert.rejects(
      transcribeLocally(before.FakeSocket, Buffer.alloc(640), { openTimeoutMs: 60_000, replyTimeoutMs: 60_000 }),
      /无效消息/,
    );
    assert.equal(before.instances[0].closeCalls, 1);
    assert.deepEqual([...before.instances[0].removed].sort(), ['close', 'error', 'message']);
  }

  const after = makeFakeSocketClass({
    onCreate: (sock) => queueMicrotask(() => sock.emit('message', { data: JSON.stringify({ setupComplete: {} }) })),
    onSend: (sock, payload) => {
      if (payload.includes('audioStreamEnd')) {
        queueMicrotask(() => sock.emit('message', { data: '{truncated' }));
      }
    },
    onClose: () => { throw new Error('close already failed'); },
  });
  await assert.rejects(
    transcribeLocally(after.FakeSocket, Buffer.alloc(640), { openTimeoutMs: 60_000, replyTimeoutMs: 60_000 }),
    /无效消息/,
  );
  assert.equal(after.instances[0].closeCalls, 1);
  assert.deepEqual([...after.instances[0].removed].sort(), ['close', 'error', 'message']);
});

test('transcribeLocally fails fast on socket error events without close both before and after setupComplete', async () => {
  const before = makeFakeSocketClass({
    onCreate: (sock) => queueMicrotask(() => sock.emit('error', { message: 'socket reset' })),
  });
  await assert.rejects(
    transcribeLocally(before.FakeSocket, Buffer.alloc(640), { openTimeoutMs: 60_000, replyTimeoutMs: 60_000 }),
    /socket reset/,
  );
  assert.equal(before.instances[0].closeCalls, 1);
  assert.deepEqual([...before.instances[0].removed].sort(), ['close', 'error', 'message']);

  const beforeAnonymous = makeFakeSocketClass({
    onCreate: (sock) => queueMicrotask(() => sock.emit('error', {})),
  });
  await assert.rejects(
    transcribeLocally(beforeAnonymous.FakeSocket, Buffer.alloc(640), { openTimeoutMs: 60_000, replyTimeoutMs: 60_000 }),
    /本地识别引擎中断/,
  );
  assert.equal(beforeAnonymous.instances[0].closeCalls, 1);

  const after = makeFakeSocketClass({
    onCreate: (sock) => queueMicrotask(() => sock.emit('message', { data: JSON.stringify({ setupComplete: {} }) })),
    onSend: (sock, payload) => {
      if (payload.includes('audioStreamEnd')) {
        queueMicrotask(() => sock.emit('error', { error: new Error('pipe broken') }));
      }
    },
  });
  await assert.rejects(
    transcribeLocally(after.FakeSocket, Buffer.alloc(640), { openTimeoutMs: 60_000, replyTimeoutMs: 60_000 }),
    /pipe broken/,
  );
  assert.equal(after.instances[0].closeCalls, 1);
  assert.deepEqual([...after.instances[0].removed].sort(), ['close', 'error', 'message']);
});

test('transcribeLocally closes socket and cleans up listeners when socket.send throws synchronously', async () => {
  const failing = makeFakeSocketClass({
    onCreate: (sock) => queueMicrotask(() => sock.emit('message', { data: JSON.stringify({ setupComplete: {} }) })),
    onSend: () => { throw new Error('send boom'); },
    onClose: () => { throw new Error('close boom'); },
  });
  await assert.rejects(
    transcribeLocally(failing.FakeSocket, Buffer.alloc(640), { openTimeoutMs: 60_000, replyTimeoutMs: 60_000 }),
    /send boom/,
  );
  assert.equal(failing.instances[0].closeCalls, 1);
  assert.deepEqual([...failing.instances[0].removed].sort(), ['close', 'error', 'message']);
});

test('transcribeLocally clears replyTimer (kept refed) and preserves close code 1000 vs non-1000 semantics', async () => {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const tracked = new Map();
  const records = [];
  globalThis.setTimeout = (fn, ms, ...args) => {
    const handle = origSetTimeout(fn, ms, ...args);
    const record = { ms, unrefCalls: 0, cleared: false };
    const origUnref = handle.unref?.bind(handle);
    handle.unref = () => { record.unrefCalls += 1; return origUnref ? origUnref() : handle; };
    tracked.set(handle, record);
    records.push(record);
    return handle;
  };
  globalThis.clearTimeout = (handle) => {
    const record = tracked.get(handle);
    if (record) record.cleared = true;
    return origClearTimeout(handle);
  };
  try {
    const happy = makeFakeSocketClass({
      onCreate: (sock) => queueMicrotask(() => sock.emit('message', { data: JSON.stringify({ setupComplete: {} }) })),
      onSend: (sock, payload) => {
        if (payload.includes('audioStreamEnd')) {
          queueMicrotask(() => {
            sock.emit('message', { data: JSON.stringify({ serverContent: { inputTranscription: { text: '你好世界' } } }) });
            sock.emit('close', { code: 1000, reason: '' });
          });
        }
      },
    });
    const text = await transcribeLocally(happy.FakeSocket, Buffer.alloc(640), { openTimeoutMs: 60_000, replyTimeoutMs: 43_210 });
    assert.equal(text, '你好世界');
    const openRec = records.find((r) => r.ms === 60_000);
    const replyRec = records.find((r) => r.ms === 43_210);
    assert.ok(openRec, 'openTimer should be armed');
    assert.equal(openRec.unrefCalls, 0, 'openTimer must stay refed so silent sockets do not drain the event loop');
    assert.equal(openRec.cleared, true, 'openTimer should be cleared');
    assert.ok(replyRec, 'replyTimer should be armed');
    assert.equal(replyRec.unrefCalls, 0, 'replyTimer must stay refed so silent sockets do not drain the event loop');
    assert.equal(replyRec.cleared, true, 'replyTimer should be cleared on settle');
    assert.deepEqual([...happy.instances[0].removed].sort(), ['close', 'error', 'message']);

    const abnormal = makeFakeSocketClass({
      onCreate: (sock) => queueMicrotask(() => sock.emit('message', { data: JSON.stringify({ setupComplete: {} }) })),
      onSend: (sock, payload) => {
        if (payload.includes('audioStreamEnd')) {
          queueMicrotask(() => sock.emit('close', { code: 1006, reason: 'engine crashed' }));
        }
      },
    });
    await assert.rejects(
      transcribeLocally(abnormal.FakeSocket, Buffer.alloc(640), { openTimeoutMs: 60_000, replyTimeoutMs: 43_210 }),
      /engine crashed/,
    );
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});
