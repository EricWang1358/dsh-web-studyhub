// @ts-check
/**
 * Stage 1B image signal provider for `scripts/eval-vision.mjs`.
 * Supports `headless` (null port, verifying Headless degradation) and
 * `playwright` (real Chromium `createImageBitmap` 32x32 + 9x8 canvas signals with JSON cache).
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  computeDhash64,
  computeENormFromRgba32,
  computeHNormFromRgba32,
} from '../../lib/vision/filter-stage1.js';
import { createImageSignalPort } from '../../lib/vision/ports.js';

async function loadPlaywright() {
  for (const mod of ['playwright', '@playwright/test']) {
    try {
      return await import(mod);
    } catch {
      // Try next candidate
    }
  }
  const envPath = process.env.VISION_EVAL_PLAYWRIGHT_PATH;
  if (envPath) {
    return import(pathToFileURL(resolve(envPath)).href);
  }
  const commonGitDir = execFileSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim();
  const sharedPw = resolve(commonGitDir, '..', 'node_modules/playwright/index.mjs');
  return import(pathToFileURL(sharedPw).href);
}

/**
 * Create an evaluation ImageSignalPort (`headless` or `playwright`).
 * @param {{ provider?: 'headless' | 'playwright', cacheDir?: string }} [opts]
 */
export async function createEvalSignalPort({ provider = 'headless', cacheDir = '.local/vision-eval-cache' } = {}) {
  if (provider === 'headless') {
    return {
      provider: 'headless',
      port: null,
      stats: { hits: 0, misses: 0 },
      dispose: async () => {},
    };
  }
  if (provider !== 'playwright') {
    throw new RangeError(`Unsupported --signal-provider "${provider}" (expected headless or playwright)`);
  }

  const cachePath = resolve(cacheDir, 'image-signals.json');
  /** @type {Record<string, { width: number | null, height: number | null, mimeType: string | null, colorEntropy: number | null, edgeDensity: number | null, dhash: string | null }>} */
  let cache = {};
  let dirty = false;
  try {
    const raw = await readFile(cachePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) cache = parsed;
  } catch {
    // Missing or unreadable cache starts fresh
  }

  let browser = null;
  let page = null;
  const stats = { hits: 0, misses: 0 };

  async function ensurePage() {
    if (page) return page;
    const pw = await loadPlaywright();
    const chromium = pw.chromium ?? pw.default?.chromium;
    if (!chromium) throw new Error('Playwright chromium launcher not found');
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
    return page;
  }

  const port = createImageSignalPort({
    async detectSignals({ bytes, mimeType }) {
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? 0);
      if (buf.length === 0) {
        return { width: null, height: null, mimeType: mimeType ?? null, colorEntropy: null, edgeDensity: null, dhash: null };
      }
      const key = createHash('sha256').update(buf).digest('hex');
      if (Object.hasOwn(cache, key)) {
        stats.hits += 1;
        return cache[key];
      }
      stats.misses += 1;

      try {
        const p = await ensurePage();
        const b64 = Buffer.from(buf).toString('base64');
        const mime = mimeType || 'image/png';
        const decoded = await p.evaluate(async ({ base64, type }) => {
          const bin = atob(base64);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
          const blob = new Blob([arr], { type });
          const full = await createImageBitmap(blob);
          const width = full.width;
          const height = full.height;
          full.close();

          const b32 = await createImageBitmap(blob, { resizeWidth: 32, resizeHeight: 32, resizeQuality: 'medium' });
          const c32 = document.createElement('canvas');
          c32.width = 32;
          c32.height = 32;
          const ctx32 = c32.getContext('2d');
          ctx32.drawImage(b32, 0, 0, 32, 32);
          const rgba32 = Array.from(ctx32.getImageData(0, 0, 32, 32).data);
          b32.close();

          const b9 = await createImageBitmap(blob, { resizeWidth: 9, resizeHeight: 8, resizeQuality: 'medium' });
          const c9 = document.createElement('canvas');
          c9.width = 9;
          c9.height = 8;
          const ctx9 = c9.getContext('2d');
          ctx9.drawImage(b9, 0, 0, 9, 8);
          const rgba9x8 = Array.from(ctx9.getImageData(0, 0, 9, 8).data);
          b9.close();

          return { width, height, rgba32, rgba9x8 };
        }, { base64: b64, type: mime });

        const rgba32 = new Uint8Array(decoded.rgba32);
        const rgba9x8 = new Uint8Array(decoded.rgba9x8);
        const entry = {
          width: decoded.width,
          height: decoded.height,
          mimeType: mime,
          colorEntropy: computeHNormFromRgba32(rgba32),
          edgeDensity: computeENormFromRgba32(rgba32),
          dhash: computeDhash64(rgba9x8),
        };
        cache[key] = entry;
        dirty = true;
        return entry;
      } catch {
        const failOpen = { width: null, height: null, mimeType: mimeType ?? null, colorEntropy: null, edgeDensity: null, dhash: null };
        cache[key] = failOpen;
        dirty = true;
        return failOpen;
      }
    },
    async dispose() {
      if (dirty) {
        await mkdir(dirname(cachePath), { recursive: true });
        await writeFile(cachePath, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
      }
      if (browser) {
        await browser.close();
        browser = null;
        page = null;
      }
    },
  });

  return {
    provider: 'playwright',
    port,
    stats,
    dispose: () => port.dispose?.(),
  };
}
