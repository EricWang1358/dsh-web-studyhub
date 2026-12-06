import { homedir } from 'node:os';
import * as path from 'node:path';
import { cleanPathInput } from '../../host/sample-actions.js';
import type { UiLanguage } from '../../types/contracts.js';
import { expandHomePath } from './path-complete.js';

const WIN_DRIVE_RE = /^[a-zA-Z]:/;
const WIN_DRIVE_ABS_RE = /^[a-zA-Z]:[\\/]/;
const WIN_UNC_RE = /^(?:\\\\|\/\/)/;

export interface ResolveCompanionAttachPathOptions {
  cwd?: string;
  home?: string;
  platform?: NodeJS.Platform;
}

export interface BuildCompanionAttachArgsInput extends ResolveCompanionAttachPathOptions {
  rawPath: string;
  course?: string;
}

export type CompanionAttachArgs = {
  path: string;
  course?: string;
  allowRememberTrusted: true;
};

/**
 * Clean quotes/shell escapes, expand leading `~`, and resolve relative paths
 * against `cwd` (`process.cwd()` by default) for both POSIX and Windows paths.
 */
export function resolveCompanionAttachPath(
  rawPath: string,
  opts: ResolveCompanionAttachPathOptions = {},
): string {
  const cleaned = cleanPathInput(rawPath);
  if (!cleaned) return '';
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? homedir();
  const expanded = expandHomePath(cleaned, home, platform);
  if (!expanded) return '';
  const cwd = opts.cwd ?? process.cwd();
  const useWin =
    platform === 'win32' ||
    WIN_DRIVE_RE.test(expanded) ||
    expanded.startsWith('\\\\') ||
    WIN_DRIVE_RE.test(cwd) ||
    cwd.startsWith('\\\\');
  const pathImpl = useWin ? path.win32 : path.posix;
  const isFullyQualified = useWin
    ? pathImpl.isAbsolute(expanded) && (WIN_DRIVE_ABS_RE.test(expanded) || WIN_UNC_RE.test(expanded))
    : pathImpl.isAbsolute(expanded);
  return isFullyQualified ? expanded : pathImpl.resolve(cwd, expanded);
}

/**
 * Build the `companion.attach` RPC payload matching Desktop/Web panel parity
 * (`ui/companions/CompanionBuildDialog.jsx`), including `allowRememberTrusted: true`.
 */
export function buildCompanionAttachArgs(
  input: BuildCompanionAttachArgsInput,
): CompanionAttachArgs | null {
  const resolved = resolveCompanionAttachPath(input.rawPath, input);
  if (!resolved) return null;
  const course = String(input.course ?? '').trim();
  return {
    path: resolved,
    ...(course ? { course } : {}),
    allowRememberTrusted: true,
  };
}

/** Format user-facing toast text and optional created companion id from `companion.attach` result. */
export function describeCompanionAttachSuccess(
  val: Record<string, unknown>,
  fallbackPath: string,
  lang: UiLanguage,
): { createdId?: string; notice: string } {
  if (val.kind === 'directory') {
    const added = Number(val.attached ?? 0);
    const updated = Number(val.updated ?? 0);
    return {
      notice:
        lang === 'en'
          ? `Attached pack: ${added} added, ${updated} updated`
          : `已挂载目录：新增 ${added} 页，更新 ${updated} 页`,
    };
  }
  const comp = val.companion as { id?: string; title?: string } | undefined;
  const label = comp?.title || fallbackPath;
  return {
    createdId: comp?.id,
    notice: lang === 'en' ? `Attached companion: ${label}` : `已挂载伴学页：${label}`,
  };
}
