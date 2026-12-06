import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { expandHomePath } from './local-path.js';

export { expandHomePath };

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
  const expanded = expandHomePath(override, resolve(baseHome));
  return isAbsolute(expanded) ? resolve(expanded) : resolve(baseHome, expanded);
}
