import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import {
  EXCLUSIVE_PHASE_CONCURRENCY,
  EXCLUSIVE_TIMING_FILES,
  effectiveShardWeight,
  isExclusiveTimingFile,
  listTestFiles,
  readWeights,
  repoRoot,
  selectExclusiveTimingFiles,
  shardKeys,
} from '../scripts/qa/test-schedule.mjs';
import { planBatches } from '../scripts/qa/test-batch.mjs';
import { DEFAULT_SHARD_COUNTS, parseShardCounts } from '../scripts/qa/test-weights.mjs';

const keyOfRepo = file => relative(repoRoot, file).split(sep).join('/');

function simulateShardWallMs(shard, weights, workers = 4) {
  let phase1 = 0;
  const parallel = [];
  for (const key of shard) {
    const posixKey = key.replaceAll('\\', '/');
    const ms = weights[key] ?? weights[posixKey] ?? 0;
    if (isExclusiveTimingFile(posixKey)) phase1 += ms;
    else parallel.push(ms);
  }
  parallel.sort((a, b) => b - a);
  const workerLoads = Array.from({ length: workers }, () => 0);
  for (const ms of parallel) {
    const at = workerLoads.indexOf(Math.min(...workerLoads));
    workerLoads[at] += ms;
  }
  return phase1 + Math.max(...workerLoads);
}

test('shardKeys weights exclusive concurrency=1 timing files at 4x to equalize 4-worker wall-clock', () => {
  assert.equal(EXCLUSIVE_PHASE_CONCURRENCY, 4);
  assert.ok(Array.isArray(EXCLUSIVE_TIMING_FILES));
  assert.ok(Object.isFrozen(EXCLUSIVE_TIMING_FILES));
  assert.ok(EXCLUSIVE_TIMING_FILES.includes('tests/reader-formula-scroll-browser.test.mjs'));

  const timingKey = 'tests/reader-formula-scroll-browser.test.mjs';
  const parallelKeys = Array.from({ length: 80 }, (_, i) => `tests/parallel-${String(i + 1).padStart(2, '0')}.test.mjs`);
  const keys = [timingKey, ...parallelKeys];
  const weights = Object.fromEntries([
    [timingKey, 50_000],
    ...parallelKeys.map(key => [key, 10_000]),
  ]);

  const shards = [1, 2, 3, 4].map(index => shardKeys(keys, weights, { index, count: 4 }));
  assert.deepEqual(shards.flat().sort(), [...keys].sort());

  const timingShard = shards.find(shard => shard.includes(timingKey));
  const otherShards = shards.filter(shard => !shard.includes(timingKey));
  assert.ok(timingShard, 'one shard must contain the exclusive timing file');
  assert.equal(otherShards.length, 3);

  const rawTotal = shard => shard.reduce((sum, key) => sum + weights[key], 0);
  const parallelTotal = shard => shard.filter(key => key !== timingKey).reduce((sum, key) => sum + weights[key], 0);

  for (const other of otherShards) {
    assert.equal(rawTotal(other) - rawTotal(timingShard), 150_000, 'timing shard carries 150s less raw total weight (3x idle slots)');
    assert.equal(parallelTotal(other) - parallelTotal(timingShard), 200_000, 'timing shard carries 200s less parallel weight (4x exclusive load)');
  }

  const walls = shards.map(shard => simulateShardWallMs(shard, weights, 4));
  assert.ok(Math.max(...walls) - Math.min(...walls) <= 10_000, `4-worker wall-clock should equalize across shards, got ${walls.join(', ')}`);

  // Windows backslash normalization produces the same 4x effective weighting.
  const winTimingKey = timingKey.replaceAll('/', '\\');
  assert.equal(isExclusiveTimingFile(winTimingKey), true);
  const winKeys = [winTimingKey, ...parallelKeys];
  const winShards = [1, 2, 3, 4].map(index => shardKeys(winKeys, weights, { index, count: 4 }));
  const winTimingShard = winShards.find(shard => shard.includes(winTimingKey));
  const winOtherShard = winShards.find(shard => !shard.includes(winTimingKey));
  assert.ok(winTimingShard && winOtherShard);
  const winParallel = shard => shard.filter(key => key !== winTimingKey).reduce((sum, key) => sum + weights[key], 0);
  assert.equal(winParallel(winOtherShard) - winParallel(winTimingShard), 200_000);
});

test('selectExclusiveTimingFiles uses EXCLUSIVE_TIMING_FILES SSOT across POSIX, Windows, and batch paths', () => {
  const posixTiming = join(repoRoot, 'tests', 'reader-formula-scroll-browser.test.mjs');
  const parallelFile = join(repoRoot, 'tests', 'audio-clip.test.mjs');
  const syntheticBatch = join(tmpdir(), 'study-batch-demo', 'batch-1.test.mjs');

  assert.deepEqual(
    selectExclusiveTimingFiles([parallelFile, posixTiming, syntheticBatch], { keyOf: keyOfRepo }),
    [posixTiming],
    'selects only files listed in EXCLUSIVE_TIMING_FILES',
  );
  assert.deepEqual(
    selectExclusiveTimingFiles(['tests\\reader-formula-scroll-browser.test.mjs', 'tests\\other.test.mjs']),
    ['tests\\reader-formula-scroll-browser.test.mjs'],
    'handles Windows backslash-separated keys consistently with shardKeys',
  );
  assert.deepEqual(
    selectExclusiveTimingFiles([parallelFile, posixTiming], { keyOf: keyOfRepo, exclusiveFiles: null }),
    [],
    'treats null exclusiveFiles safely as empty without throwing',
  );
  for (const key of EXCLUSIVE_TIMING_FILES) {
    assert.equal(isExclusiveTimingFile(key), true);
    assert.equal(effectiveShardWeight(key, { [key]: 12_000 }), 12_000 * EXCLUSIVE_PHASE_CONCURRENCY);
    assert.equal(effectiveShardWeight(key, null, 500), 500 * EXCLUSIVE_PHASE_CONCURRENCY);
  }
});

test('planBatches keeps untimed isolated files first, heavy tests ahead of clean fast batches, and exclusive timing files unbatched', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'study-ci-sharding-batch-'));
  let cleanupBatch = async () => {};
  try {
    const heavyFile = resolve(dir, 'heavy-browser.test.mjs');
    const unknownIsolatedFile = resolve(dir, 'unknown-env.test.mjs');
    const exclusiveTimingFile = resolve(dir, 'reader-formula-scroll-browser.test.mjs');
    await writeFile(heavyFile, "import test from 'node:test';\ntest('heavy', () => {});\n", 'utf8');
    await writeFile(unknownIsolatedFile, "import test from 'node:test';\nprocess.env.ISOLATED_FLAG = '1';\ntest('isolated', () => {});\n", 'utf8');
    await writeFile(exclusiveTimingFile, "import test from 'node:test';\ntest('timing', () => {});\n", 'utf8');

    const cleanFiles = [];
    for (let i = 1; i <= 16; i++) {
      const file = resolve(dir, `clean-${String(i).padStart(2, '0')}.test.mjs`);
      await writeFile(file, `import test from 'node:test';\ntest('clean ${i}', () => {});\n`, 'utf8');
      cleanFiles.push(file);
    }

    const keyOf = file => `tests/${relative(dir, file).split(sep).join('/')}`;
    const timings = { [keyOf(heavyFile)]: 250_000, [keyOf(exclusiveTimingFile)]: 1_000 };
    const weights = { [keyOf(heavyFile)]: 250_000, [keyOf(exclusiveTimingFile)]: 1_000 };
    for (let i = 0; i < 8; i++) {
      timings[keyOf(cleanFiles[i])] = 1_200;
      weights[keyOf(cleanFiles[i])] = 1_200;
    }

    const allFiles = [unknownIsolatedFile, heavyFile, exclusiveTimingFile, ...cleanFiles];
    const planned = await planBatches(allFiles, {
      keyOf,
      timings,
      weights,
      slow: new Set(),
      suiteRoot: dir,
      concurrency: 4,
    });
    cleanupBatch = planned.cleanup;

    assert.ok(planned.batchMembers.size >= 1, 'clean fast files should be grouped into synthetic batches');
    const batchFiles = [...planned.batchMembers.keys()];
    const hasUntimedInBatch = batchFiles.some(batchFile =>
      planned.batchMembers.get(batchFile).some(member => !(keyOf(member) in timings)));
    assert.equal(hasUntimedInBatch, true, 'fixture must exercise clean batches that include untimed files');
    assert.equal(planned.memberBatch.has(exclusiveTimingFile), false, 'exclusive timing file must never be swallowed into a batch');

    assert.equal(planned.runFiles[0], unknownIsolatedFile, 'unknown isolated file starts first');
    assert.equal(planned.runFiles[1], heavyFile, 'known 250s heavy test starts immediately after unknown isolated files');
    for (const batchFile of batchFiles) {
      const pos = planned.runFiles.indexOf(batchFile);
      assert.ok(pos > 1, `clean batch ${batchFile} must not preempt heavy test (pos=${pos})`);
    }
  } finally {
    await cleanupBatch();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('tests/test-weights.json has valid schema/weights and shardKeys safely handles stale, unweighted, and null weights', async () => {
  const activeKeys = (await listTestFiles()).map(keyOfRepo);
  const raw = JSON.parse(await readFile(join(repoRoot, 'tests', 'test-weights.json'), 'utf8'));

  for (const [key, ms] of Object.entries(raw)) {
    assert.match(key, /^tests\/[^/]+\.test\.mjs$/, `unexpected weight key format: ${key}`);
    assert.ok(Number.isFinite(ms) && ms >= 10 && ms % 10 === 0, `weight for ${key} must be a finite multiple of 10 >= 10, got ${ms}`);
  }
  for (const key of EXCLUSIVE_TIMING_FILES) {
    assert.ok(Object.hasOwn(raw, key) && Number.isFinite(raw[key]) && raw[key] >= 10, `exclusive timing file ${key} must have a committed weight`);
  }

  const covered = activeKeys.filter(key => Object.hasOwn(raw, key)).length;
  const coverage = covered / activeKeys.length;
  assert.ok(coverage > 0.7, `expected > 70% drift-tolerant weight coverage, got ${(coverage * 100).toFixed(2)}% (${covered}/${activeKeys.length})`);

  // Synthetic check: stale keys in weights are ignored, unweighted active files fall back to the median, and null/undefined weights do not throw.
  const synthKeys = ['tests/a.test.mjs', 'tests/b.test.mjs', 'tests/c.test.mjs', 'tests/d.test.mjs', 'tests/unweighted.test.mjs'];
  const synthWeights = {
    'tests/a.test.mjs': 100,
    'tests/b.test.mjs': 100,
    'tests/c.test.mjs': 100,
    'tests/d.test.mjs': 10,
    'tests/stale-deleted.test.mjs': 999_999,
  };
  const synthShards = [1, 2].map(index => shardKeys(synthKeys, synthWeights, { index, count: 2 }));
  assert.deepEqual(synthShards.flat().sort(), [...synthKeys].sort(), 'stale keys never appear in shard output');
  assert.equal(synthShards.flat().includes('tests/stale-deleted.test.mjs'), false);
  // Median of [10, 100, 100, 100] is 100, so the four 100ms files split 2 vs 2 and d (10ms) makes loads 210 vs 200.
  const synthLoads = synthShards.map(sh => sh.reduce((sum, k) => sum + (synthWeights[k] ?? 100), 0));
  assert.ok(Math.max(...synthLoads) - Math.min(...synthLoads) <= 10, `expected median fallback balance, got ${synthLoads.join(', ')}`);

  assert.deepEqual(
    [1, 2].map(index => shardKeys(synthKeys, null, { index, count: 2 })).flat().sort(),
    [...synthKeys].sort(),
    'null weights map falls back cleanly',
  );
  assert.deepEqual(
    [1, 2].map(index => shardKeys(synthKeys, undefined, { index, count: 2 })).flat().sort(),
    [...synthKeys].sort(),
    'undefined weights map falls back cleanly',
  );
});

test('test-weights.mjs defaults to 12,16 shards with 1..64 bounds and real-suite 1..16 partitions stay balanced', async () => {
  assert.deepEqual(DEFAULT_SHARD_COUNTS, [12, 16]);
  assert.deepEqual(parseShardCounts([]), [12, 16]);
  assert.deepEqual(parseShardCounts(['--shards=4,8']), [4, 8]);
  assert.deepEqual(parseShardCounts(['--shards=100']), [12, 16]);
  assert.deepEqual(parseShardCounts(['--shards=invalid']), [12, 16]);
  assert.deepEqual(parseShardCounts(['--shards=0,4,65,64']), [4, 64]);

  const activeKeys = (await listTestFiles()).map(keyOfRepo);
  const weights = await readWeights();
  const known = activeKeys.map(key => weights[key]).filter(Number.isFinite).sort((a, b) => a - b);
  const fallback = known[Math.floor(known.length / 2)];

  for (let count = 1; count <= 16; count++) {
    const shards = Array.from({ length: count }, (_, at) => shardKeys(activeKeys, weights, { index: at + 1, count }));
    assert.deepEqual(shards.flat().sort(), [...activeKeys].sort(), `${count} shards cover every active file once`);
    assert.ok(shards.every(shard => shard.length > 0), `${count} shards have no empty shard`);
  }

  for (const count of DEFAULT_SHARD_COUNTS) {
    const shards = Array.from({ length: count }, (_, at) => shardKeys(activeKeys, weights, { index: at + 1, count }));
    const effectiveLoads = shards.map(shard => shard.reduce((sum, key) => sum + effectiveShardWeight(key, weights, fallback), 0));
    const avg = effectiveLoads.reduce((a, b) => a + b, 0) / count;
    const maxPctAboveAvg = (Math.max(...effectiveLoads) / avg - 1) * 100;
    assert.ok(maxPctAboveAvg <= 10, `${count}-shard effective load spread too high: ${maxPctAboveAvg.toFixed(2)}% above avg`);
  }
});

test('tests/test-weights.json stays fresh and shard-balanced within concurrent-PR tolerance', async () => {
  const activeKeys = (await listTestFiles()).map(keyOfRepo);
  const raw = JSON.parse(await readFile(join(repoRoot, 'tests', 'test-weights.json'), 'utf8'));

  for (const [key, ms] of Object.entries(raw)) {
    assert.ok(Number.isFinite(ms) && ms > 0, `weight for ${key} must be a positive finite number, got ${ms}`);
  }

  const unweighted = activeKeys.filter(key => !Object.hasOwn(raw, key));
  assert.ok(
    unweighted.length <= 15,
    `too many unweighted test files (${unweighted.length} > 15); refresh tests/test-weights.json via test-weights.mjs --write --sum`,
  );

  const weights = await readWeights();
  const known = activeKeys.map(key => weights[key]).filter(Number.isFinite).sort((a, b) => a - b);
  const fallback = known.length ? known[Math.floor(known.length / 2)] : 1;

  for (const count of DEFAULT_SHARD_COUNTS) {
    const shards = Array.from({ length: count }, (_, at) => shardKeys(activeKeys, weights, { index: at + 1, count }));
    const effectiveLoads = shards.map(shard => shard.reduce((sum, key) => sum + effectiveShardWeight(key, weights, fallback), 0));
    const avg = effectiveLoads.reduce((a, b) => a + b, 0) / count;
    const maxPctAboveAvg = (Math.max(...effectiveLoads) / avg - 1) * 100;
    assert.ok(
      maxPctAboveAvg <= 5,
      `${count}-shard LPT heaviest load ${maxPctAboveAvg.toFixed(2)}% above avg exceeds 5% limit`,
    );
  }
});
