import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, posix, win32 } from 'node:path';

import {
  DEFAULT_STAT_CONCURRENCY,
  listCandidatePaths,
} from '../packages/studyhub-desktop/adapters/cli/candidate-paths.mjs';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 4) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

test('listCandidatePaths preserves priority order and deduplicates POSIX and win32 candidates to one stat per unique path', async () => {
  // 1. POSIX priority order + deduplication
  const posixCalls = [];
  const posixHome = '/home/learner';
  const posixCustom = '/opt/custom/agy';
  const posixPrefix = '/opt/npm-global';
  const posixEnv = {
    PATH: [
      '/home/learner/.gemini/bin', // duplicates explicitHomeCandidates[0]
      '/opt/custom',               // duplicates customPath
      '/usr/local/sbin',
      '/usr/local/sbin',           // duplicate PATH entry
      '/usr/local/bin',            // duplicates extraInstallDirs
    ].join(':'),
    npm_config_prefix: posixPrefix,
  };
  const posixHits = new Set([
    posixCustom,
    posix.join(posixHome, '.gemini', 'bin', 'agy'),
    '/usr/local/sbin/agy',
    posix.join(posixPrefix, 'bin', 'agy'),
    '/usr/local/bin/agy',
  ]);
  const posixFound = await listCandidatePaths('agy', {
    platform: 'linux',
    home: posixHome,
    customPath: `  ${posixCustom}  `,
    env: posixEnv,
    checkFile: async (candidate) => {
      posixCalls.push(candidate);
      return posixHits.has(candidate);
    },
  });

  assert.deepEqual(posixFound, [
    posixCustom,
    posix.join(posixHome, '.gemini', 'bin', 'agy'),
    '/usr/local/sbin/agy',
    '/usr/local/bin/agy',
    posix.join(posixPrefix, 'bin', 'agy'),
  ]);
  assert.equal(new Set(posixCalls).size, posixCalls.length, 'every unique POSIX candidate must be stat-checked at most once');

  // 2. Win32 .exe/.cmd/.bat expansion order + case-insensitive deduplication preserving first casing
  const winCalls = [];
  const winHome = 'C:\\Users\\Learner';
  const winCustom = 'D:\\Custom\\AGY.EXE';
  const winEnv = {
    PATH: [
      'd:\\custom',                      // case-insensitive dup for D:\Custom\AGY.EXE
      'c:\\users\\learner\\.gemini\\bin', // case-insensitive dup for explicit home agy.exe
      'D:\\Tools\\Bin',
      'd:\\tools\\bin',                  // duplicate dir with different casing
    ].join(';'),
    npm_config_prefix: 'D:\\NpmPrefix',
    APPDATA: 'C:\\Users\\Learner\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Users\\Learner\\AppData\\Local',
  };
  const winHits = new Set([
    winCustom.toLowerCase(),
    win32.join(winHome, '.gemini', 'bin', 'agy.exe').toLowerCase(),
    'd:\\tools\\bin\\agy.cmd',
    'd:\\tools\\bin\\agy.bat',
    'd:\\npmprefix\\agy.exe',
  ]);
  const winFound = await listCandidatePaths('agy', {
    platform: 'win32',
    home: winHome,
    customPath: winCustom,
    env: winEnv,
    checkFile: async (candidate) => {
      winCalls.push(candidate);
      return winHits.has(candidate.toLowerCase());
    },
  });

  assert.deepEqual(winFound, [
    winCustom,
    win32.join(winHome, '.gemini', 'bin', 'agy.exe'),
    'D:\\Tools\\Bin\\agy.cmd',
    'D:\\Tools\\Bin\\agy.bat',
    'D:\\NpmPrefix\\agy.exe',
  ]);
  const lowerCalls = winCalls.map((p) => p.toLowerCase());
  assert.equal(new Set(lowerCalls).size, lowerCalls.length, 'win32 case-insensitive duplicates must only be stat-checked once');
});

test('listCandidatePaths probes candidates with bounded concurrency in <= ceil(N / C) waves', async () => {
  assert.equal(DEFAULT_STAT_CONCURRENCY, 12);

  const dirs = Array.from({ length: 57 }, (_, i) => `/opt/path-${String(i).padStart(2, '0')}`);
  const pending = [];
  const started = [];
  let inFlight = 0;
  let peakInFlight = 0;

  const resultPromise = listCandidatePaths('codex', {
    platform: 'linux',
    home: '/home/tester',
    env: { PATH: dirs.join(':') },
    checkFile: (candidate) => {
      started.push(candidate);
      inFlight += 1;
      if (inFlight > peakInFlight) peakInFlight = inFlight;
      const gate = deferred();
      pending.push({ candidate, gate });
      return gate.promise;
    },
  });

  let waves = 0;
  while (pending.length > 0) {
    waves += 1;
    await flushMicrotasks();
    assert.ok(inFlight <= DEFAULT_STAT_CONCURRENCY, `wave ${waves} exceeded bound: inFlight=${inFlight}`);
    const batch = pending.splice(0, pending.length);
    for (const item of batch) {
      inFlight -= 1;
      item.gate.resolve(item.candidate.endsWith('path-03/codex') || item.candidate.endsWith('path-55/codex'));
    }
    await flushMicrotasks();
  }

  const found = await resultPromise;
  const totalCandidates = started.length;
  assert.equal(totalCandidates, 60); // 57 PATH entries + 3 extraInstallDirs
  assert.equal(peakInFlight, DEFAULT_STAT_CONCURRENCY, 'peak in-flight stat count must reach bounded concurrency (> 1 and <= C)');
  assert.equal(waves, Math.ceil(totalCandidates / DEFAULT_STAT_CONCURRENCY), 'must finish in ceil(N / C) waves rather than N serial waves');
  assert.deepEqual(found, ['/opt/path-03/codex', '/opt/path-55/codex']);
});

test('listCandidatePaths respects custom concurrency bounds and clamps invalid values safely', async () => {
  const dirs = Array.from({ length: 17 }, (_, i) => `/opt/custom-c-${i}`);

  const measurePeak = async (concurrency) => {
    const pending = [];
    let inFlight = 0;
    let peak = 0;
    const p = listCandidatePaths('claude', {
      platform: 'linux',
      home: '/home/tester',
      env: { PATH: dirs.join(':') },
      concurrency,
      checkFile: () => {
        inFlight += 1;
        if (inFlight > peak) peak = inFlight;
        const gate = deferred();
        pending.push(gate);
        return gate.promise;
      },
    });
    while (pending.length > 0) {
      await flushMicrotasks();
      for (const gate of pending.splice(0, pending.length)) {
        inFlight -= 1;
        gate.resolve(false);
      }
      await flushMicrotasks();
    }
    await p;
    return peak;
  };

  assert.equal(await measurePeak(4), 4);
  assert.equal(await measurePeak(0), 1);
  assert.equal(await measurePeak(Number.POSITIVE_INFINITY), DEFAULT_STAT_CONCURRENCY, 'non-finite concurrency must fall back to bounded default');
});

test('listCandidatePaths preserves strict priority order even when earlier candidates finish last', async (t) => {
  const custom = '/opt/first/agy';
  const dirs = ['/opt/p1', '/opt/p2', '/opt/p3'];
  const expectedCandidates = 9; // 1 custom + 2 explicitHome + 3 PATH + 3 extraInstallDirs
  const gates = new Map();
  const order = [];
  t.after(() => {
    for (const gate of gates.values()) gate.resolve(false);
  });

  const resultPromise = listCandidatePaths('agy', {
    platform: 'linux',
    home: '/home/tester',
    customPath: custom,
    env: { PATH: dirs.join(':') },
    checkFile: (candidate) => {
      order.push(candidate);
      const gate = deferred();
      gates.set(candidate, gate);
      return gate.promise;
    },
  });

  await flushMicrotasks();
  assert.equal(gates.size, expectedCandidates, 'all 9 candidates (< DEFAULT_STAT_CONCURRENCY) must launch concurrently');

  // Resolve in strict reverse order so last candidate finishes first and customPath finishes last.
  for (const candidate of [...order].reverse()) {
    const shouldHit = candidate === custom
      || candidate === '/home/tester/.gemini/antigravity/bin/agy'
      || candidate === '/opt/p1/agy'
      || candidate === '/usr/local/bin/agy';
    gates.get(candidate).resolve(shouldHit);
    await flushMicrotasks(2);
  }

  const found = await resultPromise;
  assert.deepEqual(found, [
    custom,
    '/home/tester/.gemini/antigravity/bin/agy',
    '/opt/p1/agy',
    '/usr/local/bin/agy',
  ]);
});

test('listCandidatePaths handles empty PATH, customPath-only, all-missing, and checkFile rejection cleanly', async (t) => {
  // 1. Empty PATH + all missing
  const emptyFound = await listCandidatePaths('codex', {
    platform: 'linux',
    home: '/home/nobody',
    env: { PATH: '' },
    checkFile: async () => false,
  });
  assert.deepEqual(emptyFound, []);

  // 2. customPath only
  const customOnly = await listCandidatePaths('codex', {
    platform: 'linux',
    home: '/home/nobody',
    customPath: '/opt/solo/codex',
    env: { PATH: '' },
    checkFile: async (candidate) => candidate === '/opt/solo/codex',
  });
  assert.deepEqual(customOnly, ['/opt/solo/codex']);

  // 3. Rejection stops queueing further candidates and waits for in-flight probes to settle
  const dirs = Array.from({ length: 30 }, (_, i) => `/opt/err-${i}`);
  const started = [];
  const inFlightGates = [];
  let active = 0;
  t.after(() => {
    for (const item of inFlightGates) item.gate.resolve(false);
  });

  const rejectionPromise = listCandidatePaths('codex', {
    platform: 'linux',
    home: '/home/nobody',
    env: { PATH: dirs.join(':') },
    concurrency: 4,
    checkFile: async (candidate) => {
      started.push(candidate);
      active += 1;
      const gate = deferred();
      inFlightGates.push({ candidate, gate });
      try {
        return await gate.promise;
      } finally {
        active -= 1;
      }
    },
  });

  await flushMicrotasks();
  assert.equal(started.length, 4);
  const boom = new Error('EACCES: simulated stat failure');
  inFlightGates[1].gate.reject(boom);

  // Give microtasks a chance to run; remaining 3 in-flight probes are still open so listCandidatePaths must wait for them.
  let settledEarly = false;
  void rejectionPromise.then(() => { settledEarly = true; }, () => { settledEarly = true; });
  await flushMicrotasks();
  assert.equal(settledEarly, false, 'must wait for in-flight checks to settle before rejecting');
  assert.equal(started.length, 4, 'must not start queued candidates after a rejection');

  inFlightGates[0].gate.resolve(false);
  inFlightGates[2].gate.resolve(true);
  inFlightGates[3].gate.resolve(false);

  await assert.rejects(rejectionPromise, (err) => err === boom);
  assert.equal(active, 0, 'all in-flight probes must be settled when listCandidatePaths rejects');
  assert.equal(started.length, 4, 'queued candidates beyond the active wave must never be started');
});

test('listCandidatePaths probes real temp-dir files via fs.stat in strict PATH order and ignores directories', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-candidate-paths-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const hostPlatform = process.platform;
  const isWin32 = hostPlatform === 'win32';
  const exeName = isWin32 ? 'codex.exe' : 'codex';
  const secondName = isWin32 ? 'codex.cmd' : 'codex';

  const dirs = [];
  for (let i = 0; i < 60; i += 1) {
    const dir = join(work, `bin-${String(i).padStart(2, '0')}`);
    if (i % 3 !== 0) await mkdir(dir); // mix real dirs and non-existent dirs
    dirs.push(dir);
  }

  // Put a directory matching the candidate name in bin-05 (must be ignored by isRegularFile -> info.isFile())
  await mkdir(join(work, 'bin-05', exeName));
  // Put real files in bin-04 and bin-59
  const firstHit = join(work, 'bin-04', exeName);
  const secondHit = join(work, 'bin-59', secondName);
  await writeFile(firstHit, isWin32 ? 'fake-exe\n' : '#!/bin/sh\necho first\n', 'utf8');
  await writeFile(secondHit, isWin32 ? '@echo off\r\n' : '#!/bin/sh\necho second\n', 'utf8');

  const found = await listCandidatePaths('codex', {
    platform: hostPlatform,
    home: join(work, 'isolated-home'),
    env: { PATH: dirs.join(delimiter) },
  });

  // Filter to temp workspace hits in case host system happens to have a system codex installed
  const workPrefix = isWin32 ? work.toLowerCase() : work;
  const workspaceHits = found.filter((p) => (isWin32 ? p.toLowerCase() : p).startsWith(workPrefix));
  assert.deepEqual(workspaceHits, [firstHit, secondHit]);
});
