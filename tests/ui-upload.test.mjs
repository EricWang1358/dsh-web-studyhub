import test from 'node:test';
import assert from 'node:assert/strict';
import { loadUi } from './helpers/ui-module.mjs';

// #127 / #120: one base64 helper, one chunked-upload protocol (start, chunks, finish, cancel on failure), one set of
// path and file-name helpers.
const m = await loadUi(`export * from './ui/upload.js'; export * from './ui/paths.js'; export * from './ui/file-names.js';`);
const MB = 1024 * 1024;

const blobOf = (bytes) => ({ name: 'talk.mp3', size: bytes.length, slice: (from, to) => ({ arrayBuffer: async () => bytes.subarray(from, to) }) });
function host({ chunkBytes, fail } = {}) {
  const calls = [];
  const call = async (action, args) => {
    calls.push([action, args]);
    if (fail?.(action, calls)) throw new Error(`${action} failed`);
    return action.endsWith('.start') ? { uploadId: 'u1', ...(chunkBytes ? { chunkBytes } : {}) } : {};
  };
  return { call, calls, actions: () => calls.map(([action]) => action), chunks: () => calls.filter(([action]) => action.endsWith('.chunk')).map(([, args]) => args) };
}

test('toBase64 encodes a blob or a slice without FileReader', async () => {
  assert.equal(await m.toBase64({ arrayBuffer: async () => Buffer.from('hello world') }), Buffer.from('hello world').toString('base64'));
  assert.equal(await m.toBase64({ arrayBuffer: async () => new Uint8Array(0) }), '');
  const big = Buffer.alloc(100_000, 3);
  assert.equal(await m.toBase64({ arrayBuffer: async () => big }), big.toString('base64'), 'larger than one encoding step');
});

test('uploadInChunks goes start, chunks, finish under the given namespace and returns the upload id', async () => {
  const bytes = Buffer.alloc(5 * MB + 123, 7), api = host({ chunkBytes: 3 * MB }), progress = [], started = [];
  const id = await m.uploadInChunks(api.call, 'audio', blobOf(bytes), { onProgress: (fraction, sent) => progress.push([fraction, sent]), onStart: info => started.push(info.uploadId) });
  assert.equal(id, 'u1');
  assert.deepEqual(started, ['u1']);
  assert.deepEqual(api.actions(), ['audio.upload.start', 'audio.upload.chunk', 'audio.upload.chunk', 'audio.upload.chunk', 'audio.upload.finish']);
  assert.deepEqual(api.calls[0][1], { name: 'talk.mp3', size: bytes.length });
  assert.deepEqual(api.chunks().map(chunk => chunk.offset), [0, 2 * MB, 4 * MB], 'the default piece (2 MB) is the ceiling');
  assert.equal(Buffer.compare(Buffer.concat(api.chunks().map(chunk => Buffer.from(chunk.data, 'base64'))), bytes), 0, 'every byte arrives once, in order');
  assert.equal(progress.at(-1)[0], 1);
  assert.equal(progress.at(-1)[1], bytes.length);
  assert.ok(progress.every(([fraction], index) => index === 0 || fraction >= progress[index - 1][0]));
});

test('the host chunk size is honoured when it is smaller, and a larger ceiling can be asked for', async () => {
  const bytes = Buffer.alloc(3 * MB, 1);
  const small = host({ chunkBytes: MB });
  await m.uploadInChunks(small.call, 'audio', blobOf(bytes));
  assert.deepEqual(small.chunks().map(chunk => chunk.offset), [0, MB, 2 * MB], 'the host said 1 MB');
  const roomy = host({ chunkBytes: 8 * MB });
  await m.uploadInChunks(roomy.call, 'audio', blobOf(bytes), { maxChunkBytes: 3 * MB });
  assert.deepEqual(roomy.chunks().map(chunk => chunk.offset), [0], 'min(host, ceiling)');
  const silent = host();
  await m.uploadInChunks(silent.call, 'mineru', blobOf(bytes));
  assert.deepEqual(silent.chunks().map(chunk => chunk.offset), [0, 2 * MB], 'no host answer: the default piece');
});

test('a failure in the middle cancels the upload so nothing is left behind', async () => {
  const bytes = Buffer.alloc(5 * MB, 2);
  for (const failing of ['chunk', 'finish']) {
    let seen = 0;
    const api = host({ chunkBytes: 2 * MB, fail: action => (failing === 'chunk' ? action.endsWith('.chunk') && ++seen === 2 : action.endsWith('.finish')) });
    await assert.rejects(m.uploadInChunks(api.call, 'audio', blobOf(bytes)), new RegExp(`${failing} failed`));
    assert.equal(api.actions().at(-1), 'audio.upload.cancel');
    assert.equal(api.calls.at(-1)[1].uploadId, 'u1');
  }
  const refused = host({ fail: action => action.endsWith('.start') });
  await assert.rejects(m.uploadInChunks(refused.call, 'audio', blobOf(bytes)), /start failed/);
  assert.deepEqual(refused.actions(), ['audio.upload.start'], 'nothing to cancel before it started');
});

test('an AbortSignal stops between pieces, cancels the upload and rejects with the abort reason', async () => {
  const bytes = Buffer.alloc(6 * MB, 2), controller = new AbortController();
  const api = host({ chunkBytes: 2 * MB });
  const inner = api.call;
  const call = async (action, args) => { const answer = await inner(action, args); if (action.endsWith('.chunk') && args.offset === 2 * MB) controller.abort(new Error('stopped by the learner')); return answer; };
  await assert.rejects(m.uploadInChunks(call, 'audio', blobOf(bytes), { signal: controller.signal }), /stopped by the learner/);
  assert.equal(api.chunks().length, 2, 'no piece after the abort');
  assert.equal(api.actions().at(-1), 'audio.upload.cancel');
  assert.ok(!api.actions().includes('audio.upload.finish'));
  const early = new AbortController(); early.abort(new Error('before it began'));
  const idle = host();
  await assert.rejects(m.uploadInChunks(idle.call, 'audio', blobOf(bytes), { signal: early.signal }), /before it began/);
  assert.ok(!idle.actions().includes('audio.upload.finish'));
});

test('a failing cancel does not hide the original error', async () => {
  const api = host({ fail: (action) => action.endsWith('.chunk') || action.endsWith('.cancel') });
  await assert.rejects(m.uploadInChunks(api.call, 'audio', blobOf(Buffer.alloc(10, 1))), /chunk failed/);
});

test('uploadInChunks retries transient errors on start, chunk and finish without cancelling, duplicating progress or re-encoding chunks', async () => {
  const bytes = Buffer.alloc(5 * MB + 321);
  for (let i = 0; i < bytes.length; i += 4099) bytes[i] = (i * 17) & 0xff;
  let sliceReads = 0;
  const countedBlob = {
    name: 'talk.mp3',
    size: bytes.length,
    slice: (from, to) => ({
      arrayBuffer: async () => {
        sliceReads += 1;
        return bytes.subarray(from, to);
      },
    }),
  };

  const failures = new Map([
    ['audio.upload.start:1', Object.assign(new Error('StudyHub 还没有启动好'), { code: 'STUDY_UNAVAILABLE' })],
    ['audio.upload.chunk:0:1', new TypeError('Failed to fetch')],
    ['audio.upload.chunk:0:2', new DOMException('The operation was aborted due to timeout', 'TimeoutError')],
    ['audio.upload.chunk:2097152:1', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
    ['audio.upload.finish:1', Object.assign(new Error('HTTP 503 Service Unavailable'), { status: 503 })],
  ]);
  const counts = new Map();
  const calls = [];
  const delaysSeen = [];
  const progress = [];
  const started = [];

  const call = async (action, args) => {
    calls.push([action, args]);
    const key = action.endsWith('.chunk') ? `${action}:${args.offset}` : action;
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    const err = failures.get(`${key}:${n}`);
    if (err) throw err;
    return action.endsWith('.start') ? { uploadId: 'u-retry', chunkBytes: 2 * MB } : {};
  };

  const id = await m.uploadInChunks(call, 'audio', countedBlob, {
    onStart: (info) => started.push(info.uploadId),
    onProgress: (fraction, sent) => progress.push([fraction, sent]),
    sleep: async (ms) => { delaysSeen.push(ms); },
  });

  assert.equal(id, 'u-retry');
  assert.deepEqual(started, ['u-retry']);
  assert.ok(!calls.some(([action]) => action === 'audio.upload.cancel'), 'transient recoveries must not cancel');
  assert.equal(sliceReads, 3, 'each chunk is read and base64-encoded once before its retry loop');
  assert.deepEqual(delaysSeen, [250, 250, 750, 250, 250], 'default backoff schedule applied per failing call');
  assert.deepEqual(
    progress,
    [
      [(2 * MB) / bytes.length, 2 * MB],
      [(4 * MB) / bytes.length, 4 * MB],
      [1, bytes.length],
    ],
    'onProgress fires once per committed chunk, monotonically without regression or duplicates',
  );
  // Deduplicate by offset (keeping the succeeded payload) and verify exact byte fidelity.
  const byOffset = new Map();
  for (const [action, args] of calls) {
    if (action === 'audio.upload.chunk') byOffset.set(args.offset, Buffer.from(args.data, 'base64'));
  }
  assert.equal(Buffer.compare(Buffer.concat([...byOffset.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b)), bytes), 0);
});

test('uploadInChunks cancels once and rejects when transient retries are exhausted', async () => {
  const bytes = Buffer.alloc(3 * MB, 5);
  const delaysSeen = [];
  const calls = [];
  const call = async (action, args) => {
    calls.push([action, args]);
    if (action === 'audio.upload.start') return { uploadId: 'u-exhaust', chunkBytes: 2 * MB };
    if (action === 'audio.upload.chunk' && args.offset === 2 * MB) throw new TypeError('Failed to fetch');
    return {};
  };

  await assert.rejects(
    m.uploadInChunks(call, 'audio', blobOf(bytes), {
      sleep: async (ms) => { delaysSeen.push(ms); },
    }),
    /Failed to fetch/,
  );
  assert.deepEqual(delaysSeen, [250, 750]);
  assert.equal(calls.filter(([a, args]) => a === 'audio.upload.chunk' && args.offset === 2 * MB).length, 3, '1 initial + 2 retries');
  assert.deepEqual(calls.filter(([a]) => a === 'audio.upload.cancel').map(([, args]) => args.uploadId), ['u-exhaust'], 'cancels exactly once');

  const startCalls = [];
  await assert.rejects(
    m.uploadInChunks(
      async (action) => {
        startCalls.push(action);
        throw new TypeError('Failed to fetch');
      },
      'audio',
      blobOf(bytes),
      { retryDelaysMs: [10, 20], sleep: async () => {} },
    ),
    /Failed to fetch/,
  );
  assert.deepEqual(startCalls, ['audio.upload.start', 'audio.upload.start', 'audio.upload.start'], 'start retries bounded and never cancels without uploadId');
});

test('uploadInChunks fails fast without retrying non-transient domain errors or AbortError', async () => {
  const bytes = Buffer.alloc(2 * MB, 9);
  const nonTransient = [
    new Error('上传顺序不对，请重新选择文件'),
    Object.assign(new Error('HTTP 400 Bad Request'), { status: 400 }),
    Object.assign(new Error('请求体超过单次传输上限'), { code: 'payload-too-large' }),
    Object.assign(new Error('StudyHub 只对这台电脑上的 DSH 主人开放'), { code: 'STUDY_OWNER_ONLY' }),
    new DOMException('Aborted externally', 'AbortError'),
  ];
  for (const failure of nonTransient) {
    const calls = [];
    let slept = 0;
    const call = async (action, args) => {
      calls.push([action, args]);
      if (action === 'audio.upload.start') return { uploadId: 'u-perm', chunkBytes: 2 * MB };
      if (action === 'audio.upload.chunk') throw failure;
      return {};
    };
    await assert.rejects(
      m.uploadInChunks(call, 'audio', blobOf(bytes), {
        sleep: async () => { slept += 1; },
      }),
      (err) => err === failure,
    );
    assert.equal(slept, 0, `must not sleep/retry for ${failure.message}`);
    assert.equal(calls.filter(([a]) => a === 'audio.upload.chunk').length, 1, `single attempt for ${failure.message}`);
    assert.equal(calls.at(-1)[0], 'audio.upload.cancel');
  }
});

test('aborting during retry backoff rejects immediately, cancels upload and cleans up abort listeners', async () => {
  const bytes = Buffer.alloc(2 * MB, 4);
  const controller = new AbortController();
  let activeListeners = 0;
  let onAdded;
  const listenerAdded = new Promise((resolve) => { onAdded = resolve; });
  const trackedSignal = {
    get aborted() { return controller.signal.aborted; },
    get reason() { return controller.signal.reason; },
    throwIfAborted() { controller.signal.throwIfAborted(); },
    addEventListener(type, fn, opts) {
      activeListeners += 1;
      controller.signal.addEventListener(type, fn, opts);
      onAdded?.();
    },
    removeEventListener(type, fn, opts) {
      activeListeners -= 1;
      controller.signal.removeEventListener(type, fn, opts);
    },
  };

  const calls = [];
  const call = async (action, args) => {
    calls.push([action, args]);
    if (action === 'audio.upload.start') return { uploadId: 'u-abort-wait', chunkBytes: 2 * MB };
    if (action === 'audio.upload.chunk') throw new TypeError('Failed to fetch');
    return {};
  };

  // Use a very long real timer (60s): if abort didn't cancel the timer, this test would hang.
  const uploadPromise = m.uploadInChunks(call, 'audio', blobOf(bytes), {
    signal: trackedSignal,
    retryDelaysMs: [60_000],
  });
  await listenerAdded;
  controller.abort(new Error('cancelled during backoff'));

  await assert.rejects(uploadPromise, /cancelled during backoff/);
  assert.equal(activeListeners, 0, 'abort listener removed when aborted during backoff');
  assert.equal(calls.filter(([a]) => a === 'audio.upload.chunk').length, 1, 'no retry sent after abort');
  assert.equal(calls.at(-1)[0], 'audio.upload.cancel');

  // Also verify listener cleanup when default backoff resolves normally.
  const normalController = new AbortController();
  let normalListeners = 0;
  const normalSignal = {
    get aborted() { return normalController.signal.aborted; },
    get reason() { return normalController.signal.reason; },
    throwIfAborted() { normalController.signal.throwIfAborted(); },
    addEventListener(type, fn, opts) { normalListeners += 1; normalController.signal.addEventListener(type, fn, opts); },
    removeEventListener(type, fn, opts) { normalListeners -= 1; normalController.signal.removeEventListener(type, fn, opts); },
  };
  let attempts = 0;
  const okId = await m.uploadInChunks(
    async (action) => {
      if (action === 'audio.upload.start') return { uploadId: 'u-clean', chunkBytes: 2 * MB };
      if (action === 'audio.upload.chunk' && ++attempts === 1) throw new TypeError('Failed to fetch');
      return {};
    },
    'audio',
    blobOf(bytes),
    { signal: normalSignal, retryDelaysMs: [1] },
  );
  assert.equal(okId, 'u-clean');
  assert.equal(normalListeners, 0, 'abort listener removed after backoff timer resolves');
});

test('isAbsolutePath knows drive, UNC and rooted paths', () => {
  for (const path of ['D:\\a\\b.pdf', 'D:/a/b.pdf', '/home/me/b.pdf', '\\\\server\\share\\b.pdf']) assert.equal(m.isAbsolutePath(path), true, path);
  for (const path of ['b.pdf', '..\\b.pdf', 'dir/b.pdf', '', undefined, null, 5]) assert.equal(m.isAbsolutePath(path), false, String(path));
});

test('unquotePath cleans a path as a person pastes it', () => {
  assert.equal(m.unquotePath('  "D:\\a b\\book.pdf" '), 'D:\\a b\\book.pdf');
  assert.equal(m.unquotePath('@D:\\a\\book.pdf'), 'D:\\a\\book.pdf');
  assert.equal(m.unquotePath('file:///D:/a%20b/book.pdf'), 'D:/a b/book.pdf');
  assert.equal(m.unquotePath('file:///home/me/book.pdf'), '/home/me/book.pdf');
  assert.equal(m.unquotePath('file:///bad%E0%A4%A'), '');
  assert.equal(m.unquotePath('book.pdf'), 'book.pdf');
  assert.equal(m.unquotePath(undefined), '');
});

test('extensionOf is the lower-case suffix with its dot, and empty without one', () => {
  assert.equal(m.extensionOf('Lecture.MP3'), '.mp3');
  assert.equal(m.extensionOf('a.b.flac'), '.flac');
  assert.equal(m.extensionOf('talk'), '', 'no dot: not the last letter');
  assert.equal(m.extensionOf('recording'), '');
  assert.equal(m.extensionOf('.hidden'), '.hidden');
  assert.equal(m.extensionOf('dir.d/file'), '', 'a dot in a folder name is not an extension');
  assert.equal(m.extensionOf('D:\\dir.d\\file'), '');
  assert.equal(m.extensionOf('trailing.'), '');
  assert.equal(m.extensionOf(''), '');
  assert.equal(m.extensionOf(undefined), '');
});

test('baseName is the last path segment of either kind', () => {
  assert.equal(m.baseName('D:\\a\\b\\book.pdf'), 'book.pdf');
  assert.equal(m.baseName('/home/me/book.pdf'), 'book.pdf');
  assert.equal(m.baseName('book.pdf'), 'book.pdf');
  assert.equal(m.baseName('dir/'), '');
  assert.equal(m.baseName(undefined), '');
});
