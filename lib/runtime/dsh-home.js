import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** Trimmed `DSH_HOME` override when configured, or empty string. */
export const dshHomeOverride = (env = process.env) =>
  (typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : '');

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
  if (override === '~') return resolve(baseHome);
  if (override.startsWith('~/') || override.startsWith('~\\')) {
    const rest = override.slice(2).replace(/^[\\/]+/, '').replace(/\\/g, '/');
    return rest ? resolve(baseHome, rest) : resolve(baseHome);
  }
  return isAbsolute(override) ? resolve(override) : resolve(baseHome, override);
}

/** The DSH user home directory (`DSH_HOME` when set, otherwise `~/.dsh`). */
export const dshHome = () => resolveDshHome();

/** A path under `<DSH home>/study/`. */
export const studyHomePath = (...segments) => join(dshHome(), 'study', ...segments);
