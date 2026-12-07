/**
 * Pure pruning rules for staging StudyHub Desktop's production node_modules.
 * Excludes unused native canvas bindings, non-runtime build artifacts, browser/UMD
 * bundles, and uncompiled package source trees while keeping all Node CJS/ESM runtimes.
 */

export const EXCLUDED_RUNTIME_PACKAGES = new Set(['@napi-rs/canvas']);

const DEAD_ARTIFACT_RE = /\.(?:map|d\.ts|d\.mts|d\.cts|tsbuildinfo)$/i;

const PACKAGE_PRUNE_RULES = new Map([
  [
    'pdfjs-dist',
    {
      prefixes: ['build', 'web', 'types', 'image_decoders', 'legacy/web', 'legacy/image_decoders'],
      exact: new Set([
        'webpack.mjs',
        'legacy/webpack.mjs',
        'legacy/build/pdf.min.mjs',
        'legacy/build/pdf.worker.min.mjs',
        'legacy/build/pdf.sandbox.mjs',
        'legacy/build/pdf.sandbox.min.mjs',
      ]),
    },
  ],
  [
    'pdf-lib',
    {
      prefixes: ['dist', 'es', 'ts3.4', 'src'],
      exact: new Set(['yarn.lock']),
    },
  ],
  [
    'temml',
    {
      prefixes: ['src', 'contrib'],
      exact: new Set(['dist/temml.js', 'dist/temml.min.js', 'dist/temmlPostProcess.js']),
      patterns: [/^dist\/Temml-[^/]+\.css$/, /^dist\/[^/]+\.woff2?$/],
    },
  ],
  [
    '@pdf-lib/standard-fonts',
    {
      prefixes: ['dist', 'es'],
      exact: new Set(['yarn.lock']),
    },
  ],
  [
    '@pdf-lib/upng',
    {
      prefixes: ['dist'],
      exact: new Set(['yarn.lock', 'UPNG.js']),
    },
  ],
  [
    'pako',
    {
      prefixes: ['dist'],
    },
  ],
  [
    'minisearch',
    {
      prefixes: ['dist/umd', 'src'],
    },
  ],
  [
    'yaml',
    {
      prefixes: ['browser'],
    },
  ],
  [
    'markdown-it',
    {
      prefixes: ['dist/browser'],
    },
  ],
  [
    'entities',
    {
      prefixes: ['src'],
    },
  ],
  [
    '@deepseek-ai/cordis',
    {
      prefixes: ['src'],
    },
  ],
  [
    'ts-fsrs',
    {
      exact: new Set(['dist/index.umd.js']),
    },
  ],
  [
    'jsonrepair',
    {
      prefixes: ['lib/umd'],
    },
  ],
  [
    'schemastery',
    {
      prefixes: ['src'],
    },
  ],
  [
    '@deepseek-ai/cosmokit',
    {
      prefixes: ['src'],
    },
  ],
  [
    'cosmokit',
    {
      prefixes: ['src'],
    },
  ],
]);

function matchesPrunedPrefix(normalizedPath, prefixes) {
  return prefixes.some((prefix) => normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`));
}

/**
 * Decide whether a file or directory inside a staged production package should be copied.
 * `relPath` is relative to the package root (supports both POSIX `/` and Windows `\` separators).
 */
export function shouldStagePackageFile(pkgName, relPath) {
  const normalized = String(relPath ?? '')
    .replaceAll('\\', '/')
    .replace(/^\/+|\/+$/g, '');
  if (!normalized) return true;
  if (DEAD_ARTIFACT_RE.test(normalized)) return false;

  const rule = PACKAGE_PRUNE_RULES.get(pkgName);
  if (!rule) return true;
  if (rule.exact?.has(normalized)) return false;
  if (rule.patterns?.some((pattern) => pattern.test(normalized))) return false;
  return !(rule.prefixes && matchesPrunedPrefix(normalized, rule.prefixes));
}
