/**
 * Pure cross-platform local input path cleaning, tilde expansion, and cwd resolution.
 * Single owner for TUI local user-entered paths (typed or dragged into a terminal).
 */
import { homedir } from 'node:os';
import * as path from 'node:path';

export interface ResolveLocalInputPathOptions {
  cwd?: string;
  home?: string;
  platform?: NodeJS.Platform;
}

const WIN_DRIVE_PATH_RE = /^[a-zA-Z]:(?:[\\/]|$)/;
const WIN_UNC_PATH_RE = /^(?:\\\\|\/\/)/;

/**
 * Clean a path typed or dropped into a terminal: PowerShell drag & drop gives `& 'C:\\My Files\\a.pdf'`,
 * Explorer "Copy as path" gives `"C:\\My Files\\a.pdf"`, bash gives `'/home/me/a b.pdf'` or `a\\ b.pdf`.
 * Preserves Windows UNC paths (`\\server\share\...`, `//server/share/...`) and drive roots (`C:\`, `D:/`).
 */
export function cleanPathInput(input: string): string {
  const text = String(input ?? '').trim();
  const quoted = text.match(/^(?:&\s*)?(['"])(.*)\1$/s);
  if (quoted) return quoted[2].trim();
  // POSIX / Git-Bash shells escape spaces in dragged paths (`\ `); never touch Windows drive or UNC paths.
  if (!WIN_DRIVE_PATH_RE.test(text) && !WIN_UNC_PATH_RE.test(text)) {
    return text.replace(/\\ /g, ' ');
  }
  return text;
}

/** Expand leading `~` or `~/...` or `~\...` to the user's home directory without mangling `~otheruser/...`. */
export function expandHomePath(
  rawPath: string,
  home = homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!trimmed) return '';
  const baseHome = typeof home === 'string' && home.trim() ? home : homedir();
  if (trimmed === '~') return baseHome;
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    const rest = trimmed.slice(2);
    const trailing = trimmed.endsWith('/') || trimmed.endsWith('\\');
    const segments = rest.split(/[\\/]+/).filter(Boolean);
    const useWin =
      WIN_DRIVE_PATH_RE.test(baseHome) ||
      WIN_UNC_PATH_RE.test(baseHome) ||
      (!baseHome.startsWith('/') && (platform === 'win32' || baseHome.includes('\\')));
    const pathImpl = useWin ? path.win32 : path.posix;
    const joined = segments.length > 0 ? pathImpl.join(baseHome, ...segments) : baseHome;
    if (trailing && !joined.endsWith('/') && !joined.endsWith('\\')) {
      return `${joined}${useWin ? '\\' : '/'}`;
    }
    return joined;
  }
  return trimmed;
}

/**
 * Clean a user-entered local path, expand leading `~`/`~/...`/`~\...`, and resolve relative paths
 * against `opts.cwd` (defaulting to `process.cwd()`). Returns `''` for empty/whitespace inputs.
 */
export function resolveLocalInputPath(
  rawPath: string,
  opts?: ResolveLocalInputPathOptions,
): string {
  const cleaned = cleanPathInput(rawPath);
  if (!cleaned) return '';

  const cwd = opts?.cwd ?? process.cwd();
  const home = opts?.home ?? homedir();
  const platform = opts?.platform ?? process.platform;
  const expanded = expandHomePath(cleaned, home, platform);
  if (!expanded) return '';

  const useWin =
    WIN_DRIVE_PATH_RE.test(expanded) ||
    WIN_UNC_PATH_RE.test(expanded) ||
    WIN_DRIVE_PATH_RE.test(cwd) ||
    WIN_UNC_PATH_RE.test(cwd) ||
    (!expanded.startsWith('/') && !cwd.startsWith('/') && platform === 'win32');
  const pathImpl = useWin ? path.win32 : path.posix;

  return pathImpl.isAbsolute(expanded) ? expanded : pathImpl.resolve(cwd, expanded);
}
