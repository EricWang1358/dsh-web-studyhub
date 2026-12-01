#!/usr/bin/env node
/* Ensure regular and bold Simplified Chinese glyphs are available on Linux CI runners (#2001).
   StudyHub disables synthesized bold, so a regular-only CJK fallback renders answer labels at the wrong weight.
   Checks already-installed system fonts first, then a cached font directory restored by actions/cache, and falls
   back to a timeout-bounded, retried `apt-get install fonts-noto-cjk` with `dpkg --configure -a` recovery. */

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { constants as osConstants, homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHINESE_FONT_PATTERN = 'sans-serif:lang=zh-cn:charset=5b66';
const APT_OPTIONS = Object.freeze([
  '-o', 'Acquire::Retries=2',
  '-o', 'Acquire::http::Timeout=20',
  '-o', 'Acquire::https::Timeout=20',
  '-o', 'Acquire::ForceIPv4=true',
]);
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_UPDATE_TIMEOUT_SECONDS = 90;
const DEFAULT_INSTALL_TIMEOUT_SECONDS = 120;
const DEFAULT_DPKG_TIMEOUT_SECONDS = 60;
const DEFAULT_RETRY_DELAY_MS = 3000;

export function resolveDefaultCacheDir(home = homedir()) {
  return join(home, '.local', 'share', 'fonts', 'studyhub-cjk');
}

export const DEFAULT_CACHE_DIR = resolveDefaultCacheDir();

const defaultSleep = (ms) => new Promise((done) => setTimeout(done, ms));
const sanitizeAnnotation = (text) => String(text ?? '').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
const defaultLog = (message) => process.stdout.write(`${message}\n`);
const defaultWarn = (message) => process.stdout.write(`::warning::${sanitizeAnnotation(message)}\n`);
const defaultError = (message) => process.stdout.write(`::error::${sanitizeAnnotation(message)}\n`);

/** Extract a concise diagnostic tail from command output for CI logs and annotations. */
function tailOutput(text, maxLines = 6, maxChars = 400) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return '';
  const joined = lines.slice(-maxLines).join(' | ');
  return joined.length > maxChars ? `...${joined.slice(-(maxChars - 3))}` : joined;
}

/** Parse `fc-list --format=%{file}\n` output into deduplicated font file paths. */
export function parseFontFiles(stdout) {
  const seen = new Set();
  const files = [];
  for (const rawLine of String(stdout ?? '').split(/\r?\n/)) {
    const file = rawLine.trim();
    if (!file || seen.has(file)) continue;
    seen.add(file);
    files.push(file);
  }
  return files;
}

/** Normalize spawnSync result so signal-killed or errored children never collapse to exit 0. */
function normalizeSpawnResult(result) {
  let status;
  if (typeof result.status === 'number') {
    status = result.status;
  } else if (result.signal) {
    const signalNumber = osConstants.signals?.[result.signal] ?? 0;
    status = signalNumber > 0 ? 128 + signalNumber : 1;
  } else {
    status = 1;
  }

  const rawStderr = result.stderr ?? '';
  let stderr = rawStderr;
  if (result.signal) {
    const signalNote = `terminated by signal ${result.signal}`;
    stderr = rawStderr ? `${rawStderr}\n${signalNote}` : signalNote;
  } else if (!stderr && result.error) {
    stderr = result.error.message;
  }

  return {
    status,
    stdout: result.stdout ?? '',
    stderr,
    error: result.error ?? null,
    signal: result.signal ?? null,
  };
}

/** Default synchronous command runner (no shell) returning normalized status/stdout/stderr. */
function defaultRun(command, args, { env = process.env } = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return normalizeSpawnResult(result);
}

/** Inspect resolved Simplified Chinese sans-serif family and its regular + bold glyph files. */
export function inspectChineseWeights(run = defaultRun) {
  const match = run('fc-match', ['-f', '%{family[0]}', CHINESE_FONT_PATTERN]);
  const family = match.status === 0 ? String(match.stdout ?? '').trim() : '';
  if (!family) {
    return {
      ok: false,
      family: '',
      regularFiles: [],
      boldFiles: [],
      detail: match.status !== 0
        ? `fc-match exited ${match.status}${tailOutput(match.stderr) ? ` (${tailOutput(match.stderr)})` : ''}`
        : `fc-match returned no font family for ${CHINESE_FONT_PATTERN}`,
    };
  }

  const regular = run('fc-list', ['--format=%{file}\\n', `${family}:lang=zh-cn:weight=regular`]);
  const bold = run('fc-list', ['--format=%{file}\\n', `${family}:lang=zh-cn:weight=bold`]);
  const regularFiles = regular.status === 0 ? parseFontFiles(regular.stdout) : [];
  const boldFiles = bold.status === 0 ? parseFontFiles(bold.stdout) : [];
  const ok = regularFiles.length > 0 && boldFiles.length > 0;
  const detail = ok
    ? `family="${family}" (regular=${regularFiles.length}, bold=${boldFiles.length})`
    : `family="${family}" missing required zh-cn weights (regular=${regularFiles.length}, bold=${boldFiles.length})`;

  return { ok, family, regularFiles, boldFiles, detail };
}

/** Return true only when BOTH regular and bold Simplified Chinese glyph files resolve cleanly. */
export function hasChineseWeights(run = defaultRun) {
  return inspectChineseWeights(run).ok;
}

function listCacheEntries(cacheDir) {
  if (!existsSync(cacheDir)) return [];
  try {
    return readdirSync(cacheDir, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('.'))
      .map((entry) => join(cacheDir, entry.name));
  } catch {
    return [];
  }
}

function clearCacheDir(cacheDir, warn) {
  if (!existsSync(cacheDir)) return;
  try {
    for (const entry of readdirSync(cacheDir)) {
      rmSync(join(cacheDir, entry), { recursive: true, force: true });
    }
  } catch (err) {
    warn(`Failed to clean invalid CJK font cache directory ${cacheDir}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function uniqueDestName(sourcePath, usedNames) {
  const base = basename(sourcePath);
  if (!usedNames.has(base)) {
    usedNames.add(base);
    return base;
  }
  const ext = extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  let suffix = 2;
  while (usedNames.has(`${stem}-${suffix}${ext}`)) suffix += 1;
  const candidate = `${stem}-${suffix}${ext}`;
  usedNames.add(candidate);
  return candidate;
}

/** Copy deduplicated regular + bold font files into cacheDir as regular files (best-effort). */
function populateCache(fontFiles, cacheDir, warn) {
  const uniqueSources = [];
  const seenSources = new Set();
  for (const file of fontFiles) {
    const abs = resolve(file);
    if (seenSources.has(abs)) continue;
    seenSources.add(abs);
    uniqueSources.push(abs);
  }
  if (!uniqueSources.length) return { copied: [] };

  const absCacheDir = resolve(cacheDir);
  const copied = [];

  try {
    mkdirSync(absCacheDir, { recursive: true });
  } catch (err) {
    warn(`Failed to create CJK font cache directory ${absCacheDir}: ${err instanceof Error ? err.message : String(err)}`);
    return { copied };
  }

  const cachedBasenames = new Set(
    uniqueSources
      .filter((sourcePath) => dirname(sourcePath) === absCacheDir)
      .map((sourcePath) => basename(sourcePath)),
  );
  const usedNames = new Set(cachedBasenames);
  for (const sourcePath of uniqueSources) {
    if (dirname(sourcePath) === absCacheDir || cachedBasenames.has(basename(sourcePath))) {
      continue;
    }
    const destName = uniqueDestName(sourcePath, usedNames);
    const destPath = join(absCacheDir, destName);
    const tempPath = join(absCacheDir, `.${destName}.${process.pid}.${Date.now()}.tmp`);
    try {
      copyFileSync(sourcePath, tempPath);
      renameSync(tempPath, destPath);
      copied.push(destPath);
    } catch (err) {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // Best-effort cleanup; cacheDir itself may be unwritable (e.g. EACCES).
      }
      warn(`Failed to cache CJK font ${sourcePath} into ${absCacheDir}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { copied };
}

function isTimeoutExit(status) {
  return status === 124 || status === 137;
}

/** Refresh apt lists; third-party repo errors (e.g. 403, #1600) warn and still allow install attempts. */
function runAptUpdate(run, updateTimeoutSeconds, warn) {
  const updateRes = run('sudo', [
    'timeout', '--kill-after=10s', `${updateTimeoutSeconds}s`,
    'apt-get', ...APT_OPTIONS, 'update', '-qq',
  ]);
  if (updateRes.status !== 0) {
    const detail = tailOutput(updateRes.stderr || updateRes.stdout);
    warn(`apt-get update exited ${updateRes.status}${detail ? ` (${detail})` : ''}; trying fonts-noto-cjk install anyway.`);
    return false;
  }
  return true;
}

function resolveCliRetryDelayMs(env = process.env) {
  const raw = env.STUDYHUB_CJK_FONT_RETRY_DELAY_MS;
  if (raw == null || raw === '') return DEFAULT_RETRY_DELAY_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : DEFAULT_RETRY_DELAY_MS;
}

/**
 * Ensure regular and bold Simplified Chinese glyphs are available on Linux.
 * 1) Check system fonts -> populate cache if needed and return.
 * 2) If cacheDir has restored font files -> refresh fontconfig and re-check; clear corrupt cache on failure.
 * 3) Run timeout-bounded `apt-get update` (warning and continuing on non-zero, #1600).
 * 4) Run bounded retries of `apt-get install fonts-noto-cjk` with `dpkg --configure -a` recovery
 *    (and retrying `apt-get update` before the next attempt if the prior `update` failed),
 *    strictly re-verify both regular and bold weights, and populate cacheDir.
 */
export async function ensureCjkFonts({
  run = defaultRun,
  cacheDir = resolveDefaultCacheDir(),
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  updateTimeoutSeconds = DEFAULT_UPDATE_TIMEOUT_SECONDS,
  installTimeoutSeconds = DEFAULT_INSTALL_TIMEOUT_SECONDS,
  dpkgTimeoutSeconds = DEFAULT_DPKG_TIMEOUT_SECONDS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  sleep = defaultSleep,
  log = defaultLog,
  warn = defaultWarn,
  error = defaultError,
} = {}) {
  const attemptsLimit = Math.max(1, Math.trunc(maxAttempts));
  const absCacheDir = resolve(cacheDir);

  // Step A: Already available (either pre-installed on runner or auto-discovered from restored cacheDir).
  const initial = inspectChineseWeights(run);
  if (initial.ok) {
    const allFiles = [...initial.regularFiles, ...initial.boldFiles];
    const allFromCache = allFiles.every((file) => dirname(resolve(file)) === absCacheDir);
    if (allFromCache) {
      log(`CJK fonts already available from cache (${cacheDir}): ${initial.detail}`);
      return {
        ok: true,
        source: 'cache',
        family: initial.family,
        regularFiles: initial.regularFiles,
        boldFiles: initial.boldFiles,
        aptUpdateAttempted: false,
        installAttempts: 0,
        cachePopulated: false,
      };
    }
    const cacheResult = populateCache(allFiles, cacheDir, warn);
    log(`CJK fonts already available on system: ${initial.detail}`);
    return {
      ok: true,
      source: 'system',
      family: initial.family,
      regularFiles: initial.regularFiles,
      boldFiles: initial.boldFiles,
      aptUpdateAttempted: false,
      installAttempts: 0,
      cachePopulated: cacheResult.copied.length > 0,
    };
  }

  // Step B: Warm cache restored by actions/cache@v4.
  const cachedEntries = listCacheEntries(cacheDir);
  if (cachedEntries.length > 0) {
    const fcCacheRes = run('fc-cache', ['-f', cacheDir]);
    if (fcCacheRes.status !== 0) {
      const detail = tailOutput(fcCacheRes.stderr || fcCacheRes.stdout);
      warn(`fc-cache failed for cached CJK fonts in ${cacheDir} (exit ${fcCacheRes.status}${detail ? `: ${detail}` : ''})`);
    }
    const cached = inspectChineseWeights(run);
    if (cached.ok) {
      log(`CJK fonts verified from cache (${cacheDir}): ${cached.detail}`);
      return {
        ok: true,
        source: 'cache',
        family: cached.family,
        regularFiles: cached.regularFiles,
        boldFiles: cached.boldFiles,
        aptUpdateAttempted: false,
        installAttempts: 0,
        cachePopulated: false,
      };
    }
    warn(`Cached CJK fonts in ${cacheDir} are incomplete or invalid (${cached.detail}); cleaning cache and falling back to apt-get.`);
    clearCacheDir(cacheDir, warn);
    run('fc-cache', ['-f', cacheDir]);
  }

  // Step C: Refresh apt lists; third-party repo errors (e.g. 403, #1600) warn and still continue to install.
  let aptUpdateOk = runAptUpdate(run, updateTimeoutSeconds, warn);

  // Step D: Bounded retry loop for fonts-noto-cjk installation with dpkg cleanup between attempts.
  let installAttempts = 0;
  let installSucceeded = false;
  let lastFailure = null;

  for (let attempt = 1; attempt <= attemptsLimit; attempt += 1) {
    installAttempts = attempt;
    const installRes = run('sudo', [
      'timeout', '--kill-after=10s', `${installTimeoutSeconds}s`,
      'apt-get', ...APT_OPTIONS, 'install', '-y', '--no-install-recommends', 'fonts-noto-cjk',
    ]);
    if (installRes.status === 0) {
      installSucceeded = true;
      break;
    }

    const stderrTail = tailOutput(installRes.stderr || installRes.stdout);
    const kind = isTimeoutExit(installRes.status) ? 'timed out' : 'failed';
    lastFailure = { attempt, status: installRes.status, stderrTail };
    warn(
      `apt-get install fonts-noto-cjk ${kind} on attempt ${attempt}/${attemptsLimit} (exit ${installRes.status}`
      + `${stderrTail ? `: ${stderrTail}` : ''}).`,
    );

    if (attempt < attemptsLimit) {
      const dpkgRes = run('sudo', [
        'timeout', '--kill-after=10s', `${dpkgTimeoutSeconds}s`,
        'dpkg', '--configure', '-a',
      ]);
      if (dpkgRes.status !== 0) {
        const dpkgDetail = tailOutput(dpkgRes.stderr || dpkgRes.stdout);
        warn(`dpkg --configure -a exited ${dpkgRes.status}${dpkgDetail ? ` (${dpkgDetail})` : ''}; continuing retry.`);
      }
      if (retryDelayMs > 0) await sleep(retryDelayMs);
      if (!aptUpdateOk) {
        aptUpdateOk = runAptUpdate(run, updateTimeoutSeconds, warn);
      }
    }
  }

  if (!installSucceeded) {
    const message = `Failed to install fonts-noto-cjk after ${installAttempts} attempts `
      + `(last exit ${lastFailure?.status ?? 'unknown'}${lastFailure?.stderrTail ? `: ${lastFailure.stderrTail}` : ''}).`;
    error(message);
    throw new Error(message);
  }

  const verified = inspectChineseWeights(run);
  if (!verified.ok) {
    const message = `fonts-noto-cjk installed, but Simplified Chinese regular+bold verification still failed: ${verified.detail}.`;
    error(message);
    throw new Error(message);
  }

  const cacheResult = populateCache([...verified.regularFiles, ...verified.boldFiles], cacheDir, warn);
  log(`CJK fonts installed and verified: ${verified.detail} (cached ${cacheResult.copied.length} file(s) in ${cacheDir})`);
  return {
    ok: true,
    source: 'apt',
    family: verified.family,
    regularFiles: verified.regularFiles,
    boldFiles: verified.boldFiles,
    aptUpdateAttempted: true,
    installAttempts,
    cachePopulated: cacheResult.copied.length > 0,
  };
}

const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && samePath(resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  try {
    await ensureCjkFonts({ retryDelayMs: resolveCliRetryDelayMs() });
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
