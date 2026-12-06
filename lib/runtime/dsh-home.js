import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** Trimmed `DSH_HOME` override when configured, or empty string. */
export const dshHomeOverride = (env = process.env) =>
  (typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : '');

/**
 * Expand a leading `~`, `~/...`, or `~\...` against `home` without mangling `~otheruser/...`.
 * Extra slashes after `~` (e.g. `~///sub`) collapse under `home` so they never escape to `/sub`.
 */
export function expandHomePath(rawPath, home = homedir()) {
  const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!trimmed) return '';
  const baseHome = typeof home === 'string' && home.trim() ? home : homedir();
  if (trimmed === '~') return resolve(baseHome);
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    const rest = trimmed.slice(2).replace(/^[\\/]+/, '').replace(/\\/g, '/');
    return rest ? resolve(baseHome, rest) : resolve(baseHome);
  }
  return trimmed;
}

/**
 * Resolve the DSH user home directory (`DSH_HOME` when set, otherwise `<home>/.dsh`).
 * - Unset / empty / whitespace -> `join(home, '.dsh')`
 * - `~`, `~/...`, `~\...` -> `resolve(home)` / `resolve(home, rest)` (never mangles `~otheruser/...`)
 * - Absolute path -> `resolve(override)`
 * - Relative path -> `resolve(home, override)`
 */
export function resolveDshHome({ env = process.env, home = homedir() } = {}) {
  const baseHome = typeof home === 'string' && home.trim() ? home : homedir();
  const override = dshHomeOverride(env);
  if (!override) return join(baseHome, '.dsh');
  const expanded = expandHomePath(override, baseHome);
  return isAbsolute(expanded) ? resolve(expanded) : resolve(baseHome, expanded);
}

/** The DSH user home directory (`DSH_HOME` when set, otherwise `~/.dsh`). */
export const dshHome = () => resolveDshHome();

/** A path under `<DSH home>/study/`. */
export const studyHomePath = (...segments) => join(dshHome(), 'study', ...segments);
