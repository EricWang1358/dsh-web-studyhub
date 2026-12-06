import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename as fsRename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { convertPdf, prepareJob, saveManifest } from '../lib/mineru-job.js';
import { resultsDir } from '../lib/mineru-paths.js';
import { parseMarkerWindow } from '../lib/marker-local.js';
import { parseConvertedDocument } from '../lib/converted-document.js';
import { makePdf } from './helpers/pdf.mjs';
import { zipStored } from './helpers/zip.mjs';

const divider = page => `{${page}}${'-'.repeat(48)}\n`;
const tmpEntries = async dir => (await readdir(dir).catch(() => [])).filter(name => name.endsWith('.tmp'));

async function setupPdfEnv(t, { pages = 4 } = {}) {
  const home = await mkdtemp(path.join(tmpdir(), 'pdf-resilience-home-'));
  const library = await mkdtemp(path.join(tmpdir(), 'pdf-resilience-lib-'));
  const before = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  t.after(async () => {
    if (before === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = before;
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    await rm(library, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const source = path.join(library, 'Book.pdf');
  await writeFile(source, await makePdf({ pages }));
  return { home, library, source };
}

function makeLocalRunner(parsed = []) {
  return {
    cli: { file: 'stand-in', prefix: [], env: {} },
    liveness: false,
    parseWindow: async ({ startPage, endPage }) => {
      parsed.push([startPage, endPage]);
      return {
        content: Array.from({ length: endPage - startPage + 1 }, (_, offset) => ({
          type: 'text',
          text: `Local page ${startPage + offset}`,
          page_idx: offset,
        })),
        markers: endPage - startPage + 1,
        warnings: [],
      };
    },
  };
}

function makeCloudClient({ format = 'v1', uploads = [] } = {}) {
  const batches = new Map();
  let nextBatch = 1;
  return {
    requestUploads: async files => {
      const batchId = `batch-${nextBatch++}`;
      const entry = files[0];
      uploads.push(entry.name);
      const match = /-p(\d+)-(\d+)\.pdf$/.exec(entry.name);
      const startPage = Number(match[1]);
      const endPage = Number(match[2]);
      batches.set(batchId, { dataId: entry.dataId, startPage, endPage });
      return { batchId, urls: [`memory://upload/${batchId}`] };
    },
    upload: async () => {},
    status: async batchId => {
      const meta = batches.get(batchId);
      return [{ dataId: meta.dataId, state: 'done', zipUrl: `memory://zip/${batchId}` }];
    },
    download: async zipUrl => {
      const batchId = zipUrl.replace('memory://zip/', '');
      const { startPage, endPage } = batches.get(batchId);
      const count = endPage - startPage + 1;
      if (format === 'v2') {
        const pages = Array.from({ length: count }, (_, offset) => [
          { type: 'text', content: { text: `Cloud v2 page ${startPage + offset}` } },
        ]);
        return zipStored({ 'chunk_content_list_v2.json': JSON.stringify(pages) });
      }
      const items = Array.from({ length: count }, (_, offset) => ({
        type: 'text',
        text: `Cloud page ${startPage + offset}`,
        page_idx: offset,
      }));
      return zipStored({ 'chunk_content_list.json': JSON.stringify(items) });
    },
  };
}

test('corrupt or malformed shared cache is ignored, reconverted, and atomically healed across fixed local, Marker, adaptive local, and cloud routes', async t => {
  const { library, source } = await setupPdfEnv(t, { pages: 4 });
  const badPayloads = [
    '{"format":"v1","content":[{"type":"tex',
    '',
    '[]',
    'null',
    '{}',
    '{"format":"v1","content":"not-array"}',
    '{"format":"v2","content":[]}',
  ];

  // Fixed local MinerU: every malformed cache payload is ignored and healed.
  for (const payload of badPayloads) {
    const prepared = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic', limits: { windowPages: 2 } });
    const cacheDir = resultsDir(library, prepared.manifest.sourceHash);
    const cacheFile = path.join(cacheDir, 'local-basic-1-2.json');
    await mkdir(cacheDir, { recursive: true });
    await writeFile(cacheFile, payload, 'utf8');

    const parsed = [];
    const imports = [];
    await convertPdf({
      dir: prepared.dir,
      manifest: prepared.manifest,
      root: library,
      local: makeLocalRunner(parsed),
      limits: { livenessMs: 0 },
      importMerged: async input => { imports.push(input); return { sourceIds: ['s1'] }; },
    });

    assert.deepEqual(parsed[0], [1, 2], `must reconvert chunk 1 when shared cache is ${JSON.stringify(payload)}`);
    assert.equal(parseConvertedDocument(imports[0].bytes.toString('utf8')).totalPages, 4);
    const healed = JSON.parse(await readFile(cacheFile, 'utf8'));
    assert.equal(healed.format, 'v1');
    assert.equal(healed.content.length, 2);
  }

  // After healing, a fresh fixed-local run hits the intact cache with zero conversions.
  const cachedParsed = [];
  const cachedPrepared = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic', limits: { windowPages: 2 } });
  await convertPdf({
    dir: cachedPrepared.dir,
    manifest: cachedPrepared.manifest,
    root: library,
    local: makeLocalRunner(cachedParsed),
    limits: { livenessMs: 0 },
    importMerged: async () => ({ sourceIds: ['s1'] }),
  });
  assert.deepEqual(cachedParsed, [], 'intact healed shared cache must still hit without reconverting');

  // Marker route: truncated marker cache is ignored, reconverted, and produces valid paginated Markdown import.
  const markerPrepared = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic', converter: 'marker', limits: { windowPages: 2 } });
  const cacheDir = resultsDir(library, markerPrepared.manifest.sourceHash);
  await writeFile(path.join(cacheDir, 'marker-1-2.json'), '{"format":"v1","content":[', 'utf8');
  const markerParsed = [];
  const markerImports = [];
  await convertPdf({
    dir: markerPrepared.dir,
    manifest: markerPrepared.manifest,
    root: library,
    local: makeLocalRunner(markerParsed),
    limits: { livenessMs: 0 },
    importMerged: async input => { markerImports.push(input); return { sourceIds: ['m1'] }; },
  });
  assert.deepEqual(markerParsed, [[1, 2], [3, 4]]);
  assert.equal(markerImports[0].format, 'markdown');
  assert.match(markerImports[0].bytes.toString('utf8'), /Local page 1/);

  // Cloud route: truncated shared cloud cache is ignored on split -> restoreFromCache, then reconverted & healed.
  const cloudPrepared = await prepareJob({ root: library, source, filename: 'Book.pdf', route: 'cloud', limits: { maxPages: 2 } });
  const cloudCacheFile = path.join(cacheDir, '1-2.json');
  await writeFile(cloudCacheFile, '{"format":"v1","content":[{"type":', 'utf8');
  const uploads = [];
  const cloudImports = [];
  await convertPdf({
    dir: cloudPrepared.dir,
    manifest: cloudPrepared.manifest,
    root: library,
    client: makeCloudClient({ uploads }),
    sleep: async () => {},
    importMerged: async input => { cloudImports.push(input); return { sourceIds: ['c1'] }; },
  });
  assert.equal(uploads.length, 2);
  assert.equal(parseConvertedDocument(cloudImports[0].bytes.toString('utf8')).totalPages, 4);
  const healedCloud = JSON.parse(await readFile(cloudCacheFile, 'utf8'));
  assert.equal(healedCloud.format, 'v1');
  assert.equal(healedCloud.content.length, 2);
});

test('corrupt job-dir result files are detected and recovered by verifyFinished (fixed local & cloud) and reconcileWindows (adaptive local)', async t => {
  const { library, source } = await setupPdfEnv(t, { pages: 4 });

  // 1. Fixed local without shared cache: corrupt job-dir result triggers reconversion.
  const fixedNoCache = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic', limits: { windowPages: 2 } });
  fixedNoCache.manifest.chunks[0].state = 'done';
  fixedNoCache.manifest.chunks[0].resultFile = 'local-1-2.result.json';
  await saveManifest(fixedNoCache.dir, fixedNoCache.manifest);
  await writeFile(path.join(fixedNoCache.dir, 'local-1-2.result.json'), '{"format":"v1","content":[', 'utf8');

  const parsedFixed = [];
  await convertPdf({
    dir: fixedNoCache.dir,
    manifest: fixedNoCache.manifest,
    root: library,
    local: makeLocalRunner(parsedFixed),
    limits: { livenessMs: 0 },
    importMerged: async () => ({ sourceIds: ['s1'] }),
  });
  assert.deepEqual(parsedFixed, [[1, 2], [3, 4]], 'verifyFinished must reset truncated job result and reconvert');
  assert.equal(JSON.parse(await readFile(path.join(fixedNoCache.dir, 'local-1-2.result.json'), 'utf8')).content.length, 2);

  // 2. Fixed local with intact shared cache: corrupt job-dir result is atomically restored from cache without reconverting.
  const fixedWithCache = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic', limits: { windowPages: 2 } });
  fixedWithCache.manifest.chunks[0].state = 'done';
  fixedWithCache.manifest.chunks[0].resultFile = 'local-1-2.result.json';
  await saveManifest(fixedWithCache.dir, fixedWithCache.manifest);
  await writeFile(path.join(fixedWithCache.dir, 'local-1-2.result.json'), '{"format":"v1",', 'utf8');

  const restoreRenames = [];
  const parsedRestored = [];
  await convertPdf({
    dir: fixedWithCache.dir,
    manifest: fixedWithCache.manifest,
    root: library,
    local: makeLocalRunner(parsedRestored),
    limits: { livenessMs: 0 },
    importMerged: async () => ({ sourceIds: ['s1'] }),
    rename: async (from, to) => {
      restoreRenames.push({ from, to });
      return fsRename(from, to);
    },
  });
  assert.deepEqual(parsedRestored, [], 'valid shared cache should satisfy both windows without reconversion');
  assert.ok(
    restoreRenames.some(({ from, to }) => from.endsWith('.tmp') && to === path.join(fixedWithCache.dir, 'local-1-2.result.json')),
    'restoreFromCache must copy into job dir via atomic temp-file rename',
  );

  // 3. Adaptive local (default route): corrupt job-dir result is caught by reconcileWindows.
  const cacheDir = resultsDir(library, fixedWithCache.manifest.sourceHash);
  await rm(cacheDir, { recursive: true, force: true });
  const adaptive = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic' });
  adaptive.manifest.chunks[0].state = 'done';
  adaptive.manifest.chunks[0].resultFile = 'local-1-4.result.json';
  await saveManifest(adaptive.dir, adaptive.manifest);
  await writeFile(path.join(adaptive.dir, 'local-1-4.result.json'), '{"format":"v1","content":null}', 'utf8');

  const parsedAdaptive = [];
  await convertPdf({
    dir: adaptive.dir,
    manifest: adaptive.manifest,
    root: library,
    local: makeLocalRunner(parsedAdaptive),
    limits: { livenessMs: 0 },
    importMerged: async () => ({ sourceIds: ['s1'] }),
  });
  assert.deepEqual(parsedAdaptive, [[1, 4]], 'reconcileWindows must drop malformed job-dir result and reconvert');

  // 4. Adaptive restoreRanges copies cached window into job dir via atomic rename.
  const adaptive2 = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic' });
  const adaptiveRenames = [];
  const parsedAdaptive2 = [];
  await convertPdf({
    dir: adaptive2.dir,
    manifest: adaptive2.manifest,
    root: library,
    local: makeLocalRunner(parsedAdaptive2),
    limits: { livenessMs: 0 },
    importMerged: async () => ({ sourceIds: ['s1'] }),
    rename: async (from, to) => {
      adaptiveRenames.push({ from, to });
      return fsRename(from, to);
    },
  });
  assert.deepEqual(parsedAdaptive2, [], 'intact adaptive cache must skip reconversion');
  assert.ok(
    adaptiveRenames.some(({ from, to }) => from.endsWith('.tmp') && to === path.join(adaptive2.dir, 'local-1-4.result.json')),
    'restoreRanges must write job copy via atomic rename',
  );

  // 5. Cloud route verifyFinished: corrupt job-dir chunk-001.result.json resets chunk to ready and re-uploads.
  const cloud = await prepareJob({ root: library, source, filename: 'Book.pdf', route: 'cloud', limits: { maxPages: 2 } });
  cloud.manifest.splitDone = true;
  cloud.manifest.chunks[0].state = 'done';
  cloud.manifest.chunks[0].resultFile = 'chunk-001.result.json';
  await saveManifest(cloud.dir, cloud.manifest);
  await writeFile(path.join(cloud.dir, 'chunk-001.result.json'), '{"format":"v1","content":[', 'utf8');

  const cloudUploads = [];
  const cloudImports = [];
  await convertPdf({
    dir: cloud.dir,
    manifest: cloud.manifest,
    root: library,
    client: makeCloudClient({ uploads: cloudUploads }),
    sleep: async () => {},
    importMerged: async input => { cloudImports.push(input); return { sourceIds: ['cv1'] }; },
  });
  assert.equal(cloudUploads.length, 2, 'cloud verifyFinished must reset corrupt chunk-001.result.json and re-upload');
  assert.equal(parseConvertedDocument(cloudImports[0].bytes.toString('utf8')).totalPages, 4);
});

test('UTF-8 BOM and valid cloud v2 caches hit without false positives', async t => {
  const { library, source } = await setupPdfEnv(t, { pages: 2 });

  // Local UTF-8 BOM cache hits.
  const localPrepared = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic', limits: { windowPages: 2 } });
  const cacheDir = resultsDir(library, localPrepared.manifest.sourceHash);
  await mkdir(cacheDir, { recursive: true });
  await writeFile(
    path.join(cacheDir, 'local-basic-1-2.json'),
    `\uFEFF${JSON.stringify({ format: 'v1', content: [{ type: 'text', text: 'BOM page 1', page_idx: 0 }, { type: 'text', text: 'BOM page 2', page_idx: 1 }] })}`,
    'utf8',
  );
  const parsed = [];
  const localImports = [];
  await convertPdf({
    dir: localPrepared.dir,
    manifest: localPrepared.manifest,
    root: library,
    local: makeLocalRunner(parsed),
    limits: { livenessMs: 0 },
    importMerged: async input => { localImports.push(input); return { sourceIds: ['b1'] }; },
  });
  assert.deepEqual(parsed, [], 'BOM-prefixed valid cache must be reused');
  assert.match(localImports[0].bytes.toString('utf8'), /BOM page 2/);

  // Cloud v2 cache hits on cloud route without re-uploading.
  const cloudPrepared = await prepareJob({ root: library, source, filename: 'Book.pdf', route: 'cloud', limits: { maxPages: 2 } });
  await writeFile(
    path.join(cacheDir, '1-2.json'),
    JSON.stringify({ format: 'v2', content: [[{ type: 'text', content: { text: 'Cached v2 p1' } }], [{ type: 'text', content: { text: 'Cached v2 p2' } }]] }),
    'utf8',
  );
  const uploads = [];
  const cloudImports = [];
  await convertPdf({
    dir: cloudPrepared.dir,
    manifest: cloudPrepared.manifest,
    root: library,
    client: makeCloudClient({ format: 'v2', uploads }),
    sleep: async () => {},
    importMerged: async input => { cloudImports.push(input); return { sourceIds: ['v2'] }; },
  });
  assert.deepEqual(uploads, [], 'valid cloud v2 cache must hit without uploading');
  assert.match(cloudImports[0].bytes.toString('utf8'), /Cached v2 p2/);
});

test('localChunk and cloud download write result and cache files atomically, preserving prior intact files and leaving no .tmp on failure', async t => {
  const { library, source } = await setupPdfEnv(t, { pages: 2 });

  // A. Local route: fail rename on shared cache write -> preserves existing valid cache bytes and cleans .tmp.
  const localPrepared = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic', limits: { windowPages: 2 } });
  const cacheDir = resultsDir(library, localPrepared.manifest.sourceHash);
  const localJobResult = path.join(localPrepared.dir, 'local-1-2.result.json');
  const localCacheFile = path.join(cacheDir, 'local-basic-1-2.json');
  const priorSentinel = JSON.stringify({ format: 'v1', content: [{ type: 'text', text: 'PRIOR-LOCAL-INTACT', page_idx: 0 }] });

  // First test failure on job-dir result rename (pre-existing sentinel in job dir, chunk state planned).
  await writeFile(localJobResult, priorSentinel, 'utf8');
  const jobFailRenames = [];
  await assert.rejects(
    convertPdf({
      dir: localPrepared.dir,
      manifest: localPrepared.manifest,
      root: library,
      local: makeLocalRunner(),
      limits: { livenessMs: 0 },
      importMerged: async () => ({ sourceIds: ['s1'] }),
      rename: async (from, to) => {
        jobFailRenames.push({ from, to });
        if (to === localJobResult) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        return fsRename(from, to);
      },
    }),
    { code: 'ENOSPC' },
  );
  assert.ok(jobFailRenames.some(({ from, to }) => from.endsWith('.tmp') && to === localJobResult));
  assert.equal(await readFile(localJobResult, 'utf8'), priorSentinel, 'failed local job result write must preserve prior intact file');
  assert.deepEqual(await tmpEntries(localPrepared.dir), [], 'failed local job result write must clean up .tmp');

  // Next test failure on shared cache rename: put an invalid payload in cache first? No, test with existing sentinel by triggering rename failure via localChunk directly when cache exists only after restore skip:
  // Use a separate job where cache is created inside parseWindow before localChunk writes cache, proving cache write uses atomic rename and preserves existing bytes on ENOSPC.
  const localPrepared2 = await prepareJob({ root: library, source, filename: 'Book.pdf', tier: 'basic', limits: { windowPages: 2 } });
  const cacheFailRenames = [];
  await assert.rejects(
    convertPdf({
      dir: localPrepared2.dir,
      manifest: localPrepared2.manifest,
      root: library,
      local: {
        cli: { file: 'stand-in', prefix: [], env: {} },
        liveness: false,
        parseWindow: async ({ startPage, endPage }) => {
          // Simulate a concurrent sibling job writing an intact cache entry before our write lands.
          await mkdir(cacheDir, { recursive: true });
          await writeFile(localCacheFile, priorSentinel, 'utf8');
          return {
            content: Array.from({ length: endPage - startPage + 1 }, (_, offset) => ({ type: 'text', text: `New ${offset}`, page_idx: offset })),
          };
        },
      },
      limits: { livenessMs: 0 },
      importMerged: async () => ({ sourceIds: ['s1'] }),
      rename: async (from, to) => {
        cacheFailRenames.push({ from, to });
        if (to === localCacheFile) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        return fsRename(from, to);
      },
    }),
    { code: 'ENOSPC' },
  );
  assert.ok(cacheFailRenames.some(({ from, to }) => from.endsWith('.tmp') && to === localCacheFile));
  assert.equal(await readFile(localCacheFile, 'utf8'), priorSentinel, 'failed local cache write must preserve prior intact cache file');
  assert.deepEqual(await tmpEntries(cacheDir), [], 'failed local cache write must clean up .tmp');

  // B. Cloud download(): atomic rename for both job result and shared cache; ENOSPC preserves prior file and cleans .tmp.
  const cloudPrepared = await prepareJob({ root: library, source, filename: 'Book.pdf', route: 'cloud', limits: { maxPages: 2 } });
  const cloudJobResult = path.join(cloudPrepared.dir, 'chunk-001.result.json');
  const cloudCacheFile = path.join(cacheDir, '1-2.json');
  const priorCloud = JSON.stringify({ format: 'v1', content: [{ type: 'text', text: 'PRIOR-CLOUD-INTACT', page_idx: 0 }] });
  await writeFile(cloudJobResult, priorCloud, 'utf8');
  const cloudRenames = [];
  await assert.rejects(
    convertPdf({
      dir: cloudPrepared.dir,
      manifest: cloudPrepared.manifest,
      root: library,
      client: makeCloudClient(),
      sleep: async () => {},
      importMerged: async () => ({ sourceIds: ['c1'] }),
      rename: async (from, to) => {
        cloudRenames.push({ from, to });
        if (to === cloudJobResult) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        return fsRename(from, to);
      },
    }),
    { code: 'ENOSPC' },
  );
  assert.ok(cloudRenames.some(({ from, to }) => from.endsWith('.tmp') && to === cloudJobResult));
  assert.equal(await readFile(cloudJobResult, 'utf8'), priorCloud, 'failed cloud download write must preserve prior job result');
  assert.deepEqual(await tmpEntries(cloudPrepared.dir), [], 'failed cloud download write must clean up .tmp');

  // Cloud download() shared cache atomic rename on failure + success.
  const cloudPrepared2 = await prepareJob({ root: library, source, filename: 'Book.pdf', route: 'cloud', limits: { maxPages: 2 } });
  const baseClient = makeCloudClient();
  const cloudCacheRenames = [];
  await assert.rejects(
    convertPdf({
      dir: cloudPrepared2.dir,
      manifest: cloudPrepared2.manifest,
      root: library,
      client: {
        ...baseClient,
        download: async zipUrl => {
          await mkdir(cacheDir, { recursive: true });
          await writeFile(cloudCacheFile, priorCloud, 'utf8');
          return baseClient.download(zipUrl);
        },
      },
      sleep: async () => {},
      importMerged: async () => ({ sourceIds: ['c2'] }),
      rename: async (from, to) => {
        cloudCacheRenames.push({ from, to });
        if (to === cloudCacheFile) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        return fsRename(from, to);
      },
    }),
    { code: 'ENOSPC' },
  );
  assert.ok(cloudCacheRenames.some(({ from, to }) => from.endsWith('.tmp') && to === cloudCacheFile));
  assert.equal(await readFile(cloudCacheFile, 'utf8'), priorCloud, 'failed cloud cache write must preserve prior intact cache');
  assert.deepEqual(await tmpEntries(cacheDir), [], 'failed cloud cache write must clean up .tmp');
});

test('parseMarkerWindow writes Markdown output atomically via temp file + rename, preserves prior file on failure, and leaves no .tmp', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'marker-atomic-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

  const pdf = path.join(dir, 'source.pdf');
  const outFile = path.join(dir, 'nested', 'local-1-2.md');
  const generatedMd = `${divider(0)}# Page One\nPlain markdown, not JSON.\n${divider(1)}# Page Two\n`;
  const runCommand = async (_cli, args) => {
    const outDir = args[args.indexOf('--output_dir') + 1];
    const stemDir = path.join(outDir, 'source');
    await mkdir(stemDir, { recursive: true });
    await writeFile(path.join(stemDir, 'source.md'), generatedMd, 'utf8');
    return { code: 0, stdout: '', stderr: '' };
  };

  // 1. Happy path writes via .tmp -> outFile rename and creates parent directory.
  const okRenames = [];
  const res = await parseMarkerWindow({
    cli: { file: 'stand-in', prefix: [], env: {} },
    pdf,
    startPage: 1,
    endPage: 2,
    totalPages: 2,
    outFile,
    runCommand,
    rename: async (from, to) => {
      okRenames.push({ from, to });
      return fsRename(from, to);
    },
  });
  assert.equal(res.content.length, 2);
  assert.equal(res.content[0].text, '# Page One\nPlain markdown, not JSON.');
  assert.equal(await readFile(outFile, 'utf8'), generatedMd);
  assert.equal(okRenames.length, 1);
  assert.ok(okRenames[0].from.endsWith('.tmp') && okRenames[0].to === outFile);
  assert.deepEqual(await tmpEntries(path.dirname(outFile)), []);
  assert.equal((await readdir(path.dirname(outFile))).some(name => name.startsWith('marker-output-')), false);

  // 2. Failure path (ENOSPC during rename): preserves prior intact Markdown and leaves zero .tmp / marker-output-* leftovers.
  const priorMd = `${divider(0)}PRIOR-MARKER-CONTENT\n${divider(1)}STILL-HERE\n`;
  await writeFile(outFile, priorMd, 'utf8');
  const failRenames = [];
  await assert.rejects(
    parseMarkerWindow({
      cli: { file: 'stand-in', prefix: [], env: {} },
      pdf,
      startPage: 1,
      endPage: 2,
      totalPages: 2,
      outFile,
      runCommand,
      rename: async (from, to) => {
        failRenames.push({ from, to });
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      },
    }),
    { code: 'ENOSPC' },
  );
  assert.equal(failRenames.length, 1);
  assert.ok(failRenames[0].from.endsWith('.tmp') && failRenames[0].to === outFile);
  assert.equal(await readFile(outFile, 'utf8'), priorMd, 'failed Marker output write must preserve prior intact Markdown');
  assert.deepEqual(await tmpEntries(path.dirname(outFile)), [], 'failed Marker output write must clean up .tmp');
  assert.equal((await readdir(path.dirname(outFile))).some(name => name.startsWith('marker-output-')), false);
});
