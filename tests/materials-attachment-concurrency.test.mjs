import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ATTACHMENT_IO_CONCURRENCY,
  attachmentPath,
  bytesHash,
  exportAttachments,
  importAttachments,
  retainOriginal,
} from '../lib/contexts/materials/files.js';
import { mapWithConcurrency } from '../lib/shared/async.js';

function createDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flushMicrotasks = async (turns = 4) => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
};

async function measurePeakFsConcurrency(fn) {
  let active = 0;
  let peak = 0;
  const inflight = new Set();
  const hook = createHook({
    init(asyncId, type) {
      if (type === 'FSREQPROMISE' || type === 'FSREQCALLBACK') {
        inflight.add(asyncId);
        active += 1;
        if (active > peak) peak = active;
      }
    },
    after(asyncId) {
      if (inflight.delete(asyncId)) active -= 1;
    },
    destroy(asyncId) {
      if (inflight.delete(asyncId)) active -= 1;
    },
  });
  hook.enable();
  try {
    const result = await fn();
    return { result, peak };
  } finally {
    hook.disable();
  }
}

test('mapWithConcurrency caps active workers, preserves input order, and handles iterables/empty/invalid limits', async () => {
  assert.deepEqual(
    await mapWithConcurrency([], 4, () => {
      throw new Error('empty input must not invoke worker');
    }),
    [],
  );

  assert.deepEqual(
    await mapWithConcurrency(new Set(['a', 'b', 'c']).values(), 2, item => item.toUpperCase()),
    ['A', 'B', 'C'],
  );

  await assert.rejects(() => mapWithConcurrency(null, 2, x => x), TypeError);
  await assert.rejects(() => mapWithConcurrency([1], 2, null), TypeError);
  await assert.rejects(() => mapWithConcurrency([], 2, null), TypeError);

  // Invalid / non-positive limits clamp to 1.
  for (const badLimit of [0, -5, NaN, undefined, 0.5]) {
    let active = 0;
    let maxActive = 0;
    const gates = Array.from({ length: 4 }, createDeferred);
    const pending = mapWithConcurrency([0, 1, 2, 3], badLimit, async idx => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        return await gates[idx].promise;
      } finally {
        active -= 1;
      }
    });
    for (let i = 0; i < gates.length; i += 1) {
      await flushMicrotasks();
      assert.equal(active, 1);
      gates[i].resolve(i * 10);
    }
    assert.deepEqual(await pending, [0, 10, 20, 30]);
    assert.equal(maxActive, 1);
  }

  // 12 items with concurrency=4: exactly 4 start initially and out-of-order completion still preserves input order.
  const gates = Array.from({ length: 12 }, createDeferred);
  const started = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const pending = mapWithConcurrency(
    Array.from({ length: 12 }, (_, idx) => `item-${idx}`),
    4,
    async (item, idx) => {
      started.push(idx);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        return await gates[idx].promise;
      } finally {
        inFlight -= 1;
      }
    },
  );

  await flushMicrotasks();
  assert.deepEqual(started, [0, 1, 2, 3]);
  assert.equal(inFlight, 4);

  const releaseOrder = [2, 0, 3, 1, 7, 5, 4, 6, 11, 9, 8, 10];
  for (const idx of releaseOrder) {
    gates[idx].resolve(`done-${idx}`);
    await flushMicrotasks();
  }

  const output = await pending;
  assert.equal(maxInFlight, 4);
  assert.deepEqual(
    output,
    Array.from({ length: 12 }, (_, idx) => `done-${idx}`),
  );
});

test('mapWithConcurrency fails fast on first error, stops starting remaining items, and avoids unhandled sibling rejections', async t => {
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  const gates = Array.from({ length: 8 }, createDeferred);
  const started = [];
  const boom = new Error('first failure');

  const pending = mapWithConcurrency([0, 1, 2, 3, 4, 5, 6, 7], 3, async idx => {
    started.push(idx);
    return await gates[idx].promise;
  });

  await flushMicrotasks();
  assert.deepEqual(started, [0, 1, 2]);

  gates[1].reject(boom);
  await assert.rejects(pending, err => err === boom);

  // Already-running sibling rejects/resolves afterwards without triggering unhandledRejection or starting 3..7.
  gates[0].reject(new Error('late sibling error'));
  gates[2].resolve('late sibling success');
  await flushMicrotasks(8);

  assert.deepEqual(started, [0, 1, 2]);
  assert.deepEqual(unhandled, []);

  // Synchronous throw on index 0 prevents starting siblings.
  const syncStarted = [];
  await assert.rejects(
    mapWithConcurrency([0, 1, 2, 3], 4, idx => {
      syncStarted.push(idx);
      throw boom;
    }),
    err => err === boom,
  );
  assert.deepEqual(syncStarted, [0]);
});

test('mapWithConcurrency with settleOnError stops new work and waits for in-flight siblings before rethrowing first error', async t => {
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  const gates = Array.from({ length: 8 }, createDeferred);
  const started = [];
  const firstBoom = new Error('first settleOnError failure');
  const secondBoom = new Error('second sibling failure');

  let settled = false;
  let caught;
  const pending = mapWithConcurrency(
    [0, 1, 2, 3, 4, 5, 6, 7],
    3,
    async idx => {
      started.push(idx);
      return await gates[idx].promise;
    },
    { settleOnError: true },
  ).catch(err => {
    caught = err;
  }).finally(() => {
    settled = true;
  });

  await flushMicrotasks();
  assert.deepEqual(started, [0, 1, 2]);

  // First sibling rejects while items 0 and 2 are still in flight -> must NOT reject yet.
  gates[1].reject(firstBoom);
  await flushMicrotasks(8);
  assert.equal(settled, false);
  assert.deepEqual(started, [0, 1, 2]);

  // Rejecting item 0 still waits for item 2 to finish.
  gates[0].reject(secondBoom);
  await flushMicrotasks(8);
  assert.equal(settled, false);

  // Once final in-flight sibling settles, pending rejects with the FIRST error and never starts items 3..7.
  gates[2].resolve('done-2');
  await pending;
  assert.equal(settled, true);
  assert.equal(caught, firstBoom);
  assert.deepEqual(started, [0, 1, 2]);
  assert.deepEqual(unhandled, []);
});

test('exportAttachments bounds concurrent FS I/O, preserves order, skips ENOENT, and rejects tampered originals', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-att-export-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const payloads = Array.from({ length: 12 }, (_, idx) => Buffer.from(`Attachment payload #${idx}\n`.repeat(128)));
  const attachments = [];
  for (const bytes of payloads) {
    attachments.push(await retainOriginal(root, bytes, 'txt'));
  }
  // Include a duplicate reference to ensure deduplication preserves first-seen order.
  const docs = attachments.map((attachment, idx) => ({
    id: `doc-${idx}`,
    versions: [{ attachment }],
  }));
  docs.push({ id: 'doc-dup', versions: [{ attachment: attachments[0] }] });

  const { result: exported, peak } = await measurePeakFsConcurrency(() => exportAttachments(root, docs));
  assert.ok(peak >= 2 && peak <= ATTACHMENT_IO_CONCURRENCY, `expected export peak FS ops in [2..${ATTACHMENT_IO_CONCURRENCY}], got ${peak}`);
  assert.equal(exported.length, 12);
  for (let i = 0; i < 12; i += 1) {
    assert.equal(exported[i].path, attachments[i].path);
    assert.deepEqual(Buffer.from(exported[i].dataBase64, 'base64'), payloads[i]);
  }

  // Delete 2 files -> skipped via ENOENT while preserving remaining order.
  await unlink(attachmentPath(root, attachments[3]));
  await unlink(attachmentPath(root, attachments[8]));
  const partial = await exportAttachments(root, docs);
  assert.deepEqual(
    partial.map(item => item.path),
    attachments.filter((_, idx) => idx !== 3 && idx !== 8).map(item => item.path),
  );

  // Tamper 1 byte of an attachment on disk -> export rejects.
  const tamperedPath = attachmentPath(root, attachments[5]);
  const modified = Buffer.from(payloads[5]);
  modified[0] ^= 0xff;
  await writeFile(tamperedPath, modified);
  await assert.rejects(() => exportAttachments(root, docs), /changed material original/);
});

test('importAttachments bounds concurrency, enforces all-or-nothing atomicity, handles duplicate hashes without EEXIST race, and round-trips', async t => {
  const srcRoot = await mkdtemp(join(tmpdir(), 'study-att-import-src-'));
  const dstRoot = await mkdtemp(join(tmpdir(), 'study-att-import-dst-'));
  const atomicRoot = await mkdtemp(join(tmpdir(), 'study-att-import-atomic-'));
  const failFastRoot = await mkdtemp(join(tmpdir(), 'study-att-import-failfast-'));
  const dupRoot = await mkdtemp(join(tmpdir(), 'study-att-import-dup-'));
  const tamperRoot = await mkdtemp(join(tmpdir(), 'study-att-import-tamper-'));
  const noBufferRoot = await mkdtemp(join(tmpdir(), 'study-att-import-nobuf-'));
  const dupCorruptRoot = await mkdtemp(join(tmpdir(), 'study-att-import-dupcorrupt-'));
  t.after(async () => {
    await Promise.all(
      [srcRoot, dstRoot, atomicRoot, failFastRoot, dupRoot, tamperRoot, noBufferRoot, dupCorruptRoot].map(dir =>
        rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
      ),
    );
  });

  const docs = [];
  for (let i = 0; i < 12; i += 1) {
    const bytes = Buffer.from(`Import payload #${i}\n`.repeat(1024));
    const attachment = await retainOriginal(srcRoot, bytes, 'txt');
    docs.push({ id: `doc-${i}`, versions: [{ attachment }] });
  }
  const exported = await exportAttachments(srcRoot, docs);
  assert.equal(exported.length, 12);

  // 1. Bounded concurrency round-trip (Pass 2 writes concurrently within ATTACHMENT_IO_CONCURRENCY).
  const { result: imported, peak } = await measurePeakFsConcurrency(() => importAttachments(dstRoot, exported));
  assert.deepEqual(imported, { restored: 12 });
  assert.ok(peak >= 2 && peak <= ATTACHMENT_IO_CONCURRENCY, `expected import peak FS ops in [2..${ATTACHMENT_IO_CONCURRENCY}], got ${peak}`);
  const reExported = await exportAttachments(dstRoot, docs);
  assert.deepEqual(reExported, exported);

  // 2. Pass 1 bounds concurrency and fails fast (does not decode all 12 records upfront via unbounded Promise.all).
  let dataReads = 0;
  const wrongBase64 = Buffer.from('wrong-bytes-for-record-0').toString('base64');
  const instrumented = exported.map((record, idx) => {
    const base64 = idx === 0 ? wrongBase64 : record.dataBase64;
    return {
      path: record.path,
      hash: record.hash,
      bytes: record.bytes,
      format: record.format,
      get dataBase64() {
        dataReads += 1;
        return base64;
      },
    };
  });
  await assert.rejects(() => importAttachments(failFastRoot, instrumented), /hash or size mismatch/);
  assert.ok(dataReads >= 1 && dataReads <= ATTACHMENT_IO_CONCURRENCY, `expected bounded Pass 1 reads in [1..${ATTACHMENT_IO_CONCURRENCY}], got ${dataReads}`);

  // 3. All-or-nothing atomicity: invalid last record writes ZERO files to disk.
  const invalidLast = exported.map((record, idx) =>
    idx === exported.length - 1
      ? { ...record, dataBase64: Buffer.from('tampered-last').toString('base64') }
      : record,
  );
  await assert.rejects(() => importAttachments(atomicRoot, invalidLast), /hash or size mismatch/);
  await assert.rejects(() => readdir(join(atomicRoot, 'attachments', 'materials')), { code: 'ENOENT' });

  // 4. Duplicate identical attachments (interleaved large buffers) import cleanly without EEXIST partial-read race.
  const largeDocs = [];
  for (let i = 0; i < 4; i += 1) {
    const bytes = Buffer.alloc(256 * 1024, i + 65);
    const attachment = await retainOriginal(srcRoot, bytes, 'txt');
    largeDocs.push({ id: `large-${i}`, versions: [{ attachment }] });
  }
  const largeExported = await exportAttachments(srcRoot, largeDocs);
  const duplicated = [...largeExported, ...largeExported, ...largeExported];
  assert.deepEqual(await importAttachments(dupRoot, duplicated), { restored: 12 });
  const restoredFiles = await readdir(join(dupRoot, 'attachments', 'materials'));
  assert.equal(restoredFiles.length, 4);
  for (const record of largeExported) {
    const onDisk = await readFile(attachmentPath(dupRoot, record));
    assert.equal(bytesHash(onDisk), record.hash);
  }

  // 5. Existing tampered file on disk is still rejected via EEXIST check.
  const targetFile = attachmentPath(tamperRoot, exported[0]);
  await mkdir(join(tamperRoot, 'attachments', 'materials'), { recursive: true });
  await writeFile(targetFile, Buffer.from('tampered-on-disk'));
  await assert.rejects(() => importAttachments(tamperRoot, [exported[0]]), /retained original has changed/);

  // 6. C59 check for no verified[] buffer retention: unique records read dataBase64 twice (Pass 1 verify + Pass 2 decode),
  //    while duplicate occurrences beyond the first are read once (Pass 1 verify only, deduplicated before Pass 2).
  const readCounts = [0, 0, 0, 0, 0];
  const noBufferRecords = [exported[0], exported[1], exported[2], exported[3], exported[0]].map((record, idx) => {
    const base64 = record.dataBase64;
    return {
      path: record.path,
      hash: record.hash,
      bytes: record.bytes,
      format: record.format,
      get dataBase64() {
        readCounts[idx] += 1;
        return base64;
      },
    };
  });
  assert.deepEqual(await importAttachments(noBufferRoot, noBufferRecords), { restored: 5 });
  assert.deepEqual(readCounts, [2, 2, 2, 2, 1]);

  // 7. Duplicate-path batch where occurrence #1 is valid and occurrence #2 is corrupted still rejects in Pass 1 and writes 0 files.
  const corruptDuplicateBatch = [
    exported[0],
    { ...exported[0], dataBase64: Buffer.from('corrupt-duplicate-occurrence').toString('base64') },
  ];
  await assert.rejects(() => importAttachments(dupCorruptRoot, corruptDuplicateBatch), /hash or size mismatch/);
  await assert.rejects(() => readdir(join(dupCorruptRoot, 'attachments', 'materials')), { code: 'ENOENT' });
});
