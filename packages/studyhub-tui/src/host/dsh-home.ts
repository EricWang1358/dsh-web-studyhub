import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export interface DshHomeLocation {
  env?: Record<string, string | undefined>;
  home?: string;
}

/**
 * Expand a leading `~`, `~/...`, or `~\...` against `home` without mangling `~otheruser/...`.
 * Mirrors `lib/runtime/dsh-home.js` (`expandHomePath`) 1:1.
 */
export function expandHomePath(rawPath: string, home = homedir()): string {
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
 * Mirrors `lib/runtime/dsh-home.js` (`resolveDshHome`) 1:1 because `packages/studyhub-tui/src/`
 * forbids static `lib/` imports (standalone npm package without `lib/`).
 */
export function resolveDshHome({ env = process.env, home = homedir() }: DshHomeLocation = {}): string {
  const baseHome = typeof home === 'string' && home.trim() ? home : homedir();
  const override = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : '';
  if (!override) return join(baseHome, '.dsh');
  const expanded = expandHomePath(override, baseHome);
  return isAbsolute(expanded) ? resolve(expanded) : resolve(baseHome, expanded);
}
