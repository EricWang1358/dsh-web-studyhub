/**
 * Shared esbuild options for production browser bundles (#2005):
 * strips debug-only console calls and `debugger` statements while preserving
 * `console.error` and `console.warn` diagnostic output.
 *
 * Uses `drop: ['debugger']` + `pure: [...]` (never `drop: ['console']`, which
 * would also remove `console.error` and `console.warn`) with `minifySyntax: true`
 * so dead pure calls are removed even in `readable` (`minify: false`) builds.
 */
export const PRODUCTION_STRIPPED_CONSOLE_CALLS = Object.freeze([
  'console.debug',
  'console.log',
  'console.trace',
  'console.info',
]);

export function productionLogStripOptions(production = true) {
  if (!production) return {};
  return {
    drop: ['debugger'],
    pure: [...PRODUCTION_STRIPPED_CONSOLE_CALLS],
    minifySyntax: true,
  };
}
