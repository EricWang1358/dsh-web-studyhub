import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export interface DshHomeLocation {
  env?: Record<string, string | undefined>;
  home?: string;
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
  if (override === '~') return resolve(baseHome);
  if (override.startsWith('~/') || override.startsWith('~\\')) {
    const rest = override.slice(2).replace(/^[\\/]+/, '').replace(/\\/g, '/');
    return rest ? resolve(baseHome, rest) : resolve(baseHome);
  }
  return isAbsolute(override) ? resolve(override) : resolve(baseHome, override);
}
