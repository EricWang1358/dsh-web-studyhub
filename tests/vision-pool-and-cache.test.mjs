import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

import { OfficeFileError } from '../lib/office/zip.js';
import { detectRasterImageMime } from '../lib/study-image-policy.js';
import { externalRecord, hashFile, inspectFile, openDocumentSource, readOriginal, storeOriginalBytes } from '../lib/contexts/materials/original-file.js';
import {
  createImageSignalPort,
  createPageRasterPort,
  createVisionAssetStorePort,
  createVisionError,
} from '../lib/vision/ports.js';
import { createBreaker, createVisionPool, parseRetryAfterMs, watchSilence } from '../lib/vision/vision-pool.js';
import {
  MAX_CACHE_RELATIVE_PATH,
  computeIrCacheKey,
  createVisionAssetCache,
  visionCacheRoot,
} from '../lib/vision/asset-cache.js';
import { openZipStream } from '../lib/vision/extractors/zip-stream.js';
import { zipFiles } from './helpers/office.mjs';

const MB = 1024 * 1024;
// Valid 1x1 transparent PNG (67 bytes).
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Write a sparse >40 MiB valid OOXML `.pptx` directly to disk without allocating a 40+ MiB Buffer in RAM.
 * Entry 1 is a stored sparse zero blob (`paddingBytes`); Entry 2 is a real PNG at `ppt/media/image1.png`.
 */
async function writeSparseLargePptx(filePath, { paddingBytes = 42 * MB, pngBytes = PNG_1X1 } = {}) {
  const padName = Buffer.from('ppt/media/padding.bin', 'utf8');
  const pngName = Buffer.from('ppt/media/image1.png', 'utf8');
  const xmlName = Buffer.from('[Content_Types].xml', 'utf8');
  const xmlBytes = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>', 'utf8');

  // Compute CRC-32 of `paddingBytes` zeros using a single reusable 256 KiB chunk (zero multi-MB allocation).
  const zeroChunk = Buffer.alloc(256 * 1024);
  let padCrc = 0;
  let remaining = paddingBytes;
  while (remaining > 0) {
    const step = Math.min(zeroChunk.length, remaining);
    padCrc = crc32(step === zeroChunk.length ? zeroChunk : zeroChunk.subarray(0, step), padCrc);
    remaining -= step;
  }

  const pngDeflated = deflateRawSync(pngBytes);
  const pngCrc = crc32(pngBytes);
  const xmlCrc = crc32(xmlBytes);

  const localHeader = (nameBuf, method, crcVal, compLen, uncompLen) => {
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(method, 8);
    h.writeUInt32LE(crcVal, 14);
    h.writeUInt32LE(compLen, 18);
    h.writeUInt32LE(uncompLen, 22);
    h.writeUInt16LE(nameBuf.length, 26);
    return h;
  };
  const centralHeader = (nameBuf, method, crcVal, compLen, uncompLen, localOffset) => {
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crcVal, 16);
    c.writeUInt32LE(compLen, 20);
    c.writeUInt32LE(uncompLen, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(localOffset, 42);
    return c;
  };

  const handle = await open(filePath, 'w');
  try {
    let offset = 0;

    // Entry 1: stored sparse padding entry (header written, body left as sparse zero hole).
    const padOffset = offset;
    const padLocal = Buffer.concat([localHeader(padName, 0, padCrc, paddingBytes, paddingBytes), padName]);
    await handle.write(padLocal, 0, padLocal.length, offset);
    offset += padLocal.length + paddingBytes;

    // Entry 2: real deflated PNG media entry.
    const pngOffset = offset;
    const pngLocal = Buffer.concat([localHeader(pngName, 8, pngCrc, pngDeflated.length, pngBytes.length), pngName, pngDeflated]);
    await handle.write(pngLocal, 0, pngLocal.length, offset);
    offset += pngLocal.length;

    // Entry 3: stored Content_Types XML.
    const xmlOffset = offset;
    const xmlLocal = Buffer.concat([localHeader(xmlName, 0, xmlCrc, xmlBytes.length, xmlBytes.length), xmlName, xmlBytes]);
    await handle.write(xmlLocal, 0, xmlLocal.length, offset);
    offset += xmlLocal.length;

    // Central directory + EOCD.
    const cdOffset = offset;
    const cd = Buffer.concat([
      centralHeader(padName, 0, padCrc, paddingBytes, paddingBytes, padOffset), padName,
      centralHeader(pngName, 8, pngCrc, pngDeflated.length, pngBytes.length, pngOffset), pngName,
      centralHeader(xmlName, 0, xmlCrc, xmlBytes.length, xmlBytes.length, xmlOffset), xmlName,
    ]);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(3, 8);
    eocd.writeUInt16LE(3, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);

    const tail = Buffer.concat([cd, eocd]);
    await handle.write(tail, 0, tail.length, cdOffset);
  } finally {
    await handle.close();
  }
}

test('vision ports enforce required methods, freeze facades, and validate error codes', async () => {
  assert.throws(() => createImageSignalPort({}), /ImageSignalPort is missing required method\(s\): detectSignals/);
  assert.throws(() => createPageRasterPort({ capabilities: () => ({ canRenderPdf: false, backend: 'none' }) }), /PageRasterPort is missing required method\(s\): renderPage/);
  assert.throws(() => createVisionAssetStorePort({ getIr: async () => null }), /VisionAssetStorePort is missing required method/);

  const signalPort = createImageSignalPort({
    detectSignals: async ({ bytes }) => ({ width: bytes.byteLength, height: 10 }),
  });
  assert.equal(Object.isFrozen(signalPort), true);
  assert.deepEqual(await signalPort.detectSignals({ bytes: new Uint8Array([1, 2, 3]) }), { width: 3, height: 10 });

  const rasterPort = createPageRasterPort({
    capabilities: () => ({ canRenderPdf: true, backend: 'browser-canvas' }),
    renderPage: async ({ page }) => ({ bytes: PNG_1X1, mimeType: 'image/png', width: page, height: 1 }),
  });
  assert.equal(rasterPort.capabilities().canRenderPdf, true);
  assert.equal((await rasterPort.renderPage({ page: 7 }))?.width, 7);

  const err = createVisionError('CORRUPT_IR_CACHE', 'damaged cache', { backupPath: '/tmp/a.bak' });
  assert.equal(err.code, 'CORRUPT_IR_CACHE');
  assert.equal(err.backupPath, '/tmp/a.bak');
  assert.throws(() => createVisionError(/** @type {any} */ ('NOT_A_VISION_CODE'), 'bad'), TypeError);
});

test('vision pool caps 5x6 MiB concurrent tasks to <=16 MiB and fast-passes a 20 MiB task without deadlock', async () => {
  const pool = createVisionPool({ maxSlots: 4, maxInFlightBytes: 16 * MB });
  let observedPeakBytes = 0;
  let activeBytes = 0;

  const results = await Promise.all(
    Array.from({ length: 5 }, (_, index) =>
      pool.run(async () => {
        activeBytes += 6 * MB;
        observedPeakBytes = Math.max(observedPeakBytes, activeBytes);
        await delay(20);
        activeBytes -= 6 * MB;
        return `task-${index}`;
      }, { bytes: 6 * MB }),
    ),
  );

  assert.equal(results.length, 5);
  assert.ok(observedPeakBytes <= 16 * MB, `observed peak ${observedPeakBytes} must stay <= 16 MiB`);
  assert.ok(pool.state.peakInFlightBytes <= 16 * MB, `pool peak ${pool.state.peakInFlightBytes} must stay <= 16 MiB`);
  assert.equal(pool.state.inFlightBytes, 0);
  assert.equal(pool.state.running, 0);

  // Oversized 20 MiB single task when inFlightBytes === 0 must fast-pass without deadlocking.
  let oversizedRan = false;
  const bigResult = await pool.run(async ({ releaseBytes }) => {
    oversizedRan = true;
    assert.equal(pool.state.inFlightBytes, 20 * MB);
    releaseBytes();
    assert.equal(pool.state.inFlightBytes, 0);
    return 'big-ok';
  }, { bytes: 20 * MB });

  assert.equal(oversizedRan, true);
  assert.equal(bigResult, 'big-ok');
  assert.equal(pool.state.inFlightBytes, 0);
});

test('vision pool releases bytes early after serialization so queued byte-heavy tasks overlap within maxSlots', async () => {
  const pool = createVisionPool({ maxSlots: 4, maxInFlightBytes: 10 * MB });
  let releaseFirstNetwork;
  const firstNetworkGate = new Promise((resolve) => { releaseFirstNetwork = resolve; });
  let secondStartedWhileFirstActive = false;
  let firstStillRunning = false;

  const p1 = pool.run(async ({ releaseBytes }) => {
    firstStillRunning = true;
    // Simulate serializing image buffer and releasing bytes before awaiting slow VLM network response.
    releaseBytes();
    await firstNetworkGate;
    firstStillRunning = false;
    return 'first';
  }, { bytes: 8 * MB });

  const p2 = pool.run(async () => {
    secondStartedWhileFirstActive = firstStillRunning;
    releaseFirstNetwork();
    return 'second';
  }, { bytes: 8 * MB });

  assert.deepEqual(await Promise.all([p1, p2]), ['first', 'second']);
  assert.equal(secondStartedWhileFirstActive, true);
  assert.equal(pool.state.inFlightBytes, 0);
});

test('vision pool trips VISION_CIRCUIT_OPEN on 6 consecutive failures and isolates IMAGE_PAYLOAD_REJECTED', async () => {
  const pool = createVisionPool({ maxSlots: 2, maxInFlightBytes: 16 * MB, deadRun: 6 });

  // Single-image permanent errors (413 / corrupt bytes) must NEVER trip the batch breaker.
  for (let i = 0; i < 8; i += 1) {
    await assert.rejects(
      () => pool.run(async () => { throw createVisionError('IMAGE_PAYLOAD_REJECTED', `bad image ${i}`); }),
      (err) => err?.code === 'IMAGE_PAYLOAD_REJECTED',
    );
  }
  assert.equal(pool.state.circuitOpen, false);
  assert.equal(pool.state.consecutiveFailures, 0);

  // 5 consecutive provider failures keep circuit closed; 6th trips VISION_CIRCUIT_OPEN.
  for (let i = 1; i <= 5; i += 1) {
    await assert.rejects(
      () => pool.run(async () => { throw Object.assign(new Error(`upstream 503 #${i}`), { status: 503 }); }),
      /upstream 503/,
    );
    assert.equal(pool.state.circuitOpen, false);
    assert.equal(pool.state.consecutiveFailures, i);
  }

  await assert.rejects(
    () => pool.run(async () => { throw Object.assign(new Error('upstream 503 #6'), { status: 503 }); }),
    (err) => err?.code === 'VISION_CIRCUIT_OPEN',
  );
  assert.equal(pool.state.circuitOpen, true);

  // Subsequent tasks reject immediately without executing work.
  let invokedAfterOpen = false;
  await assert.rejects(
    () => pool.run(async () => { invokedAfterOpen = true; return 'nope'; }),
    (err) => err?.code === 'VISION_CIRCUIT_OPEN',
  );
  assert.equal(invokedAfterOpen, false);

  // Standalone createBreaker resets streak on success.
  const breaker = createBreaker({ deadRun: 2 });
  assert.equal(breaker.recordFailure(new Error('boom')), null);
  breaker.recordSuccess();
  assert.equal(breaker.consecutiveFailures, 0);
  assert.equal(breaker.recordFailure(new Error('boom-2')), null);
  const openErr = breaker.recordFailure(new Error('boom-3'));
  assert.equal(openErr?.code, 'VISION_CIRCUIT_OPEN');
});

test('vision pool AIMD halves concurrency on 429, honors Retry-After, and probes back up on clean successes', async () => {
  const waits = [];
  const slept = [];
  let fakeNow = 10_000;
  const pool = createVisionPool({
    maxSlots: 4,
    floor: 1,
    probeAfter: 2,
    maxRetryAfterMs: 5000,
    now: () => fakeNow,
    sleepFn: async (ms) => {
      slept.push(ms);
      fakeNow += ms;
    },
    onWait: (event) => { if (event.phase === 'start') waits.push(event); },
  });

  // Verify HTTP-Date and numeric Retry-After parsing.
  assert.equal(parseRetryAfterMs('2.5'), 2500);
  assert.equal(parseRetryAfterMs(new Date(fakeNow + 4000).toUTCString(), fakeNow), 4000);

  let attempts = 0;
  const answer = await pool.run(async () => {
    attempts += 1;
    if (attempts === 1) {
      throw Object.assign(new Error('429 Too Many Requests'), { status: 429, headers: { 'retry-after': '0.15' } });
    }
    return 'recovered';
  });

  assert.equal(answer, 'recovered');
  assert.equal(attempts, 2);
  assert.deepEqual(slept, [150]);
  assert.equal(waits[0]?.retryAfterMs, 150);
  assert.equal(pool.state.effectiveSlots, 2, 'AIMD halved slots from 4 to 2');
  assert.equal(pool.state.refused, 1);

  // One more clean success completes probeAfter=2 (1st was the recovered call) -> additive increase to 3.
  await pool.run(async () => 'clean-2');
  assert.equal(pool.state.effectiveSlots, 3);
  await pool.run(async () => 'clean-3');
  await pool.run(async () => 'clean-4');
  assert.equal(pool.state.effectiveSlots, 4);
});

test('watchSilence aborts silent tasks with VISION_TIMEOUT while touch() keeps active tasks alive', async () => {
  // Heartbeat via touch() prevents timeout beyond silentMs.
  const active = watchSilence(40);
  active.start();
  await delay(20);
  active.touch();
  await delay(20);
  active.touch();
  await delay(20);
  assert.equal(active.fired, false);
  active.clear();

  // Pool task that hangs silently gets aborted with VISION_TIMEOUT and frees bytes & slot.
  const pool = createVisionPool({ maxSlots: 2, maxInFlightBytes: 8 * MB, silentMs: 35, deadRun: 6 });
  await assert.rejects(
    () => pool.run(({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }), { bytes: 2 * MB }),
    (err) => err?.code === 'VISION_TIMEOUT' && err?.reason === 'model-silent',
  );
  assert.equal(pool.state.running, 0);
  assert.equal(pool.state.inFlightBytes, 0);
});

test('asset-cache stores sharded IR JSON under <140-char paths, fails closed with CORRUPT_IR_CACHE + .corrupt-* backup on tamper', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vision-cache-corrupt-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dshHomeDir = join(dir, 'dsh');
  const libraryRoot = join(dir, 'library');

  const cache = createVisionAssetCache(libraryRoot, { env: { DSH_HOME: dshHomeDir } });
  const cacheKey = computeIrCacheKey({
    imageSha256: createHash('sha256').update(PNG_1X1).digest('hex'),
    irSchemaVersion: 1,
    promptVersion: 'v1',
    modelFamily: 'openai',
    language: 'zh',
  });

  const expectedRoot = visionCacheRoot(libraryRoot, { dshHomeDir });
  assert.equal(cache.cacheRoot, expectedRoot.cacheRoot);

  const pathInfo = cache.irPathFor(cacheKey);
  assert.ok(pathInfo.dshRelativePath.length < MAX_CACHE_RELATIVE_PATH, `path ${pathInfo.dshRelativePath} must be < 140 chars`);
  assert.equal(pathInfo.relUnderCache, `ir/${cacheKey.slice(0, 2)}/${cacheKey}.json`);

  const payload = { summary1L: 'Raft consensus transition diagram', assertions: ['Candidate steps down on higher term'] };
  await cache.putIr(cacheKey, payload);
  assert.deepEqual(await cache.getIr(cacheKey), payload);

  // Tamper the cached JSON file with broken syntax -> must throw CORRUPT_IR_CACHE and emit .corrupt-*.bak backup.
  const tamperedText = '{ "version": 1, "data": CORRUPTED_BYTES ';
  await writeFile(pathInfo.fullPath, tamperedText, 'utf8');

  let caught;
  await assert.rejects(
    () => cache.getIr(cacheKey),
    (err) => {
      caught = err;
      return err?.code === 'CORRUPT_IR_CACHE' && typeof err?.backupPath === 'string' && /\.corrupt-/.test(err.backupPath);
    },
  );

  // Verify the .corrupt-* backup file exists on disk and preserved exact tampered bytes without silent loss.
  const shardEntries = await readdir(dirname(pathInfo.fullPath));
  const backupFiles = shardEntries.filter((name) => name.includes('.corrupt-'));
  assert.equal(backupFiles.length, 1);
  assert.equal(await readFile(caught.backupPath, 'utf8'), tamperedText);
  // Original file was NOT silently overwritten with empty/default data.
  assert.equal(await readFile(pathInfo.fullPath, 'utf8'), tamperedText);

  // Forward-version file (version: 2) must throw UNSUPPORTED_IR_VERSION without overwriting.
  const futureKey = computeIrCacheKey({
    imageSha256: 'b'.repeat(64),
    irSchemaVersion: 1,
    promptVersion: 'v1',
    modelFamily: 'gemini',
  });
  const futurePath = cache.irPathFor(futureKey).fullPath;
  await cache.putIr(futureKey, { summary1L: 'v1' });
  await writeFile(futurePath, JSON.stringify({ version: 2, cacheKey: futureKey, updatedAt: new Date().toISOString(), data: {} }), 'utf8');
  await assert.rejects(
    () => cache.getIr(futureKey),
    (err) => err?.code === 'UNSUPPORTED_IR_VERSION',
  );

  // Tampering index.json also fails closed with CORRUPT_IR_CACHE + .corrupt-* backup.
  await writeFile(cache.indexPath, 'not valid json', 'utf8');
  await assert.rejects(
    () => cache.stats(),
    (err) => err?.code === 'CORRUPT_IR_CACHE' && typeof err?.backupPath === 'string' && /\.corrupt-/.test(err.backupPath),
  );
});

test('asset-cache enforces LRU eviction, skips Windows EBUSY/EPERM/EACCES locked files, and verifies raster magic bytes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vision-cache-lru-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dshHomeDir = join(dir, 'dsh');
  const libraryRoot = join(dir, 'library');

  let clock = 1000;
  const lockedPaths = new Set();
  const cache = createVisionAssetCache(libraryRoot, {
    dshHomeDir,
    maxBytes: 850,
    now: () => { clock += 100; return clock; },
    unlinkFile: async (filePath) => {
      if (lockedPaths.has(filePath)) {
        throw Object.assign(new Error('Resource busy or locked'), { code: 'EBUSY' });
      }
      const { unlink } = await import('node:fs/promises');
      await unlink(filePath);
    },
  });

  const k1 = '1'.repeat(64);
  const k2 = '2'.repeat(64);
  const k3 = '3'.repeat(64);

  // Lock k1 to simulate Windows antivirus / viewer handle holding EBUSY during eviction.
  // Each IR envelope with 220-char text is ~360 bytes: 2 entries fit in 850 bytes, 3 overflow.
  const p1 = await cache.putIr(k1, { text: 'a'.repeat(220) });
  lockedPaths.add(p1.path);
  await cache.putIr(k2, { text: 'b'.repeat(220) });
  // Writing k3 pushes total > 850 bytes: k1 is oldest but EBUSY-skipped, so k2 is evicted cleanly without throwing!
  await cache.putIr(k3, { text: 'c'.repeat(220) });

  // k2 was evicted; k1 remained intact despite EBUSY; k3 is present.
  assert.equal(await cache.getIr(k2), null);
  assert.deepEqual(await cache.getIr(k1), { text: 'a'.repeat(220) });
  assert.deepEqual(await cache.getIr(k3), { text: 'c'.repeat(220) });

  // Explicit prune() when the only remaining over-budget candidate is locked reports skipped >= 1 without throwing.
  const tightCache = createVisionAssetCache(libraryRoot, {
    dshHomeDir,
    maxBytes: 100,
    now: () => { clock += 100; return clock; },
    unlinkFile: async () => {
      throw Object.assign(new Error('Permission denied'), { code: 'EPERM' });
    },
  });
  const pruneResult = await tightCache.prune();
  assert.ok(pruneResult.skipped >= 1);

  // Asset magic-byte validation & traversal guards.
  const stored = await cache.putAsset(PNG_1X1);
  assert.equal(stored.mimeType, 'image/png');
  assert.equal(stored.ext, 'png');
  assert.ok(relative(dshHomeDir, stored.path).length < MAX_CACHE_RELATIVE_PATH);
  const loaded = await cache.getAsset(stored.sha256);
  assert.ok(loaded && loaded.bytes.equals(PNG_1X1));

  await assert.rejects(
    () => cache.putAsset(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
    (err) => err?.code === 'IMAGE_PAYLOAD_REJECTED',
  );
  await assert.rejects(
    () => cache.getIr('../escape'),
    (err) => err?.code === 'ASSET_ACCESS_DENIED',
  );
  await assert.rejects(
    () => cache.getAsset('not-a-sha256'),
    (err) => err?.code === 'ASSET_ACCESS_DENIED',
  );
});

test('zip-stream extracts 1 PNG from a >40 MiB sparse .pptx with bounded RSS delta and integrates with openDocumentSource', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vision-zip-large-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const pptxPath = join(dir, 'deck-42mb.pptx');
  await writeSparseLargePptx(pptxPath, { paddingBytes: 42 * MB, pngBytes: PNG_1X1 });
  const info = await stat(pptxPath);
  assert.ok(info.size > 40 * MB, `expected >40 MiB sparse pptx, got ${info.size}`);

  // Confirm readOriginal refuses >40 MiB external files with `too-large`, while openDocumentSource opens via fd.
  // Use real inspectFile() so realPath matches fs.realpath() on Windows 8.3 short paths (RUNNER~1) and macOS /private/var.
  const inspected = await inspectFile(pptxPath, 'pptx');
  const hashed = await hashFile(pptxPath);
  const version = {
    external: externalRecord(inspected, hashed.hash, 'pptx'),
  };
  const refused = await readOriginal(dir, version);
  assert.equal(refused.status, 'unavailable');
  assert.equal(refused.reason, 'too-large');

  const rssBefore = process.memoryUsage().rss;
  const docSource = await openDocumentSource(dir, version);
  assert.equal(docSource.status, 'ok');
  assert.equal(docSource.format, 'pptx');
  assert.equal(docSource.bytes, info.size);
  try {
    const zip = await openZipStream({ handle: docSource.handle, ownHandle: false });
    try {
      assert.ok(zip.has('ppt/media/image1.png'));
      const png = await zip.read('ppt/media/image1.png');
      assert.ok(png && png.equals(PNG_1X1));
      assert.equal(detectRasterImageMime(png), 'image/png');
    } finally {
      await zip.close();
    }
  } finally {
    await docSource.close();
  }
  const rssDelta = process.memoryUsage().rss - rssBefore;
  assert.ok(rssDelta < 16 * MB, `RSS delta ${Math.round(rssDelta / MB)} MiB must remain < 16 MiB`);

  // Also test openDocumentSource on a library-copied attachment and on a deleted file.
  const libRoot = join(dir, 'lib');
  const smallPptx = zipFiles([{ name: 'ppt/media/image1.png', data: PNG_1X1 }]);
  const attachment = await storeOriginalBytes(libRoot, smallPptx, 'pptx');
  const copySource = await openDocumentSource(libRoot, { attachment });
  assert.equal(copySource.status, 'ok');
  assert.equal(copySource.mode, 'copy');
  const first4 = await copySource.readRange(0, 4);
  assert.equal(first4.readUInt32LE(0), 0x04034b50);
  await copySource.close();

  await rm(pptxPath);
  const missingSource = await openDocumentSource(dir, version);
  assert.equal(missingSource.status, 'unavailable');
  assert.equal(missingSource.reason, 'missing');
});

test('zip-stream rejects ZIP bombs, ZIP64, path traversal, encrypted entries, and truncated EOCD', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vision-zip-security-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const writeZip = async (name, buf) => {
    const p = join(dir, name);
    await writeFile(p, buf);
    return p;
  };
  const isCode = (expected) => (err) => err instanceof OfficeFileError && err.code === expected;

  // 1. High-ratio & oversized ZIP bomb.
  const bombPath = await writeZip('bomb.pptx', zipFiles([{ name: 'ppt/slides/slide1.xml', data: Buffer.alloc(2 * MB) }]));
  {
    const z1 = await openZipStream(bombPath, { maxEntryBytes: 64 * 1024 });
    await assert.rejects(() => z1.read('ppt/slides/slide1.xml'), isCode('bomb'));
    await z1.close();

    const z2 = await openZipStream(bombPath, { maxRatio: 100 });
    await assert.rejects(() => z2.read('ppt/slides/slide1.xml'), isCode('bomb'));
    await z2.close();

    await assert.rejects(() => openZipStream(bombPath, { maxTotalBytes: 512 * 1024 }), isCode('bomb'));
  }

  // 2. Lying header that understates uncompressed size (streaming inflater aborts early).
  const liarPath = await writeZip('liar.pptx', zipFiles([{ name: 'lie.xml', data: Buffer.alloc(1024 * 1024), declaredSize: 16 }]));
  {
    const z = await openZipStream(liarPath, { maxEntryBytes: 64 * 1024 });
    await assert.rejects(() => z.read('lie.xml'), isCode('corrupt'));
    await z.close();
  }

  // 3. ZIP64 archive rejected on open.
  const zip64Path = await writeZip('zip64.pptx', zipFiles([{ name: 'a.xml', data: 'ok' }], { zip64: true }));
  await assert.rejects(() => openZipStream(zip64Path), isCode('zip64'));

  // 4. Traversal / absolute entry path rejected on open.
  const traversalPath = await writeZip('traversal.pptx', zipFiles([{ name: '../escape.png', data: PNG_1X1 }]));
  await assert.rejects(() => openZipStream(traversalPath), isCode('corrupt'));

  // 5. Encrypted entry & truncated EOCD rejected.
  const encryptedPath = await writeZip('enc.pptx', zipFiles([{ name: 'a.xml', data: 'secret', flags: 1 }]));
  await assert.rejects(() => openZipStream(encryptedPath), isCode('encrypted'));

  const validBuf = zipFiles([{ name: 'a.xml', data: 'hello'.repeat(100) }]);
  const truncPath = await writeZip('trunc.pptx', validBuf.subarray(0, validBuf.length - 30));
  await assert.rejects(() => openZipStream(truncPath), isCode('corrupt'));
});
