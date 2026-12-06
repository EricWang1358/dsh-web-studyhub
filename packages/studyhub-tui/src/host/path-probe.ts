import { accessSync, constants, statSync } from 'node:fs';
import { join } from 'node:path';

/** Local CLI model providers supported by StudyHub TUI and probed by `--doctor`. */
export const LOCAL_CLI_PROVIDERS = Object.freeze(['agy', 'codex'] as const);
export type LocalCliProviderId = (typeof LOCAL_CLI_PROVIDERS)[number];

/** Platform-aware executable candidate names for a CLI command on `PATH`. */
export function candidateExecutableNames(
  name: string,
  platform: NodeJS.Platform = process.platform,
): readonly string[] {
  const base = name.trim();
  if (!base) return [];
  return platform === 'win32' ? [`${base}.cmd`, `${base}.exe`, `${base}.bat`, base] : [base];
}

/**
 * Find the first executable matching `name` in `rawPath` without spawning subprocesses.
 * Uses `X_OK` checks on POSIX and `.cmd/.exe/.bat` resolution on Windows.
 */
export function findExecutableInPath(
  name: string,
  rawPath = process.env.PATH ?? process.env.Path ?? '',
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (!rawPath) return null;
  const names = candidateExecutableNames(name, platform);
  if (names.length === 0) return null;
  const sep = platform === 'win32' ? ';' : ':';
  for (const entry of rawPath.split(sep)) {
    const dir = entry.trim().replace(/^"|"$/g, '');
    if (!dir) continue;
    for (const candidate of names) {
      const full = join(dir, candidate);
      try {
        if (!statSync(full).isFile()) continue;
        if (platform !== 'win32') accessSync(full, constants.X_OK);
        return full;
      } catch {
        // Not found or not executable
      }
    }
  }
  return null;
}
