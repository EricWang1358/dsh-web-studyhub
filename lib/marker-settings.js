import path from 'node:path';
import { atomicUpdateJson, backupThenRecover, inspectJsonFile, parseJsonObject, retryDenied } from './atomic-json.js';
import { studyHomePath } from './runtime/dsh-home.js';
import { preserveUnknownKeys } from './contexts/system/preserve-unknown-keys.js';

export const markerSettingsPath = () => studyHomePath('marker.json');
const SUPPORTED_MARKER_VERSION = 1;
const MARKER_ENVELOPE_KEYS = new Set(['version']);

async function inspectSettingsFile(file, supported) {
  try {
    return await retryDenied(async () => {
      const found = await inspectJsonFile(file, { supported });
      if (found.status === 'unreadable' && found.error) throw found.error;
      return found;
    });
  } catch (error) {
    return { status: 'unreadable', error };
  }
}

function resolveMarkerSettings(file = {}) {
  const safeFile = file && typeof file === 'object' && !Array.isArray(file) ? file : {};
  return preserveUnknownKeys(
    safeFile,
    { command: typeof safeFile.command === 'string' ? safeFile.command : '' },
    MARKER_ENVELOPE_KEYS,
  );
}

/**
 * Inspect `marker.json` with explicit status (#1354 D11):
 * distinguishes `ok`, `missing`, `corrupt`, `unreadable`, and `unsupported-version` ([C38])
 * so callers never mistake a read/parse error for a fresh install.
 */
export async function readMarkerSettingsSafe() {
  const found = await inspectSettingsFile(markerSettingsPath(), SUPPORTED_MARKER_VERSION);
  if (found.status === 'ok') return { status: 'ok', settings: resolveMarkerSettings(found.value) };
  return {
    status: found.status,
    settings: { command: '' },
    ...(found.error ? { error: found.error instanceof Error ? found.error.message : String(found.error) } : {}),
  };
}

export async function readMarkerSettings() {
  return (await readMarkerSettingsSafe()).settings;
}

/** A program path, never a shell command or a list of arguments. Empty restores automatic discovery. */
export async function saveMarkerSettings(patch = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Marker 设置必须是对象');
  const target = markerSettingsPath();
  const { value } = await atomicUpdateJson(target, (prev) => {
    const next = { command: typeof prev?.command === 'string' ? prev.command : '' };
    if (patch.command !== undefined) {
      if (typeof patch.command !== 'string') throw new Error('Marker 程序路径必须是字符串');
      const command = patch.command.trim();
      if (command && (!path.isAbsolute(command) || /[\u0000\r\n]/.test(command))) throw new Error('请选择 Marker 程序的完整路径，或留空自动查找');
      next.command = command;
    }
    return preserveUnknownKeys(prev, { version: SUPPORTED_MARKER_VERSION, ...next });
  }, {
    parse: parseJsonObject,
    supported: SUPPORTED_MARKER_VERSION,
    onCorrupt: backupThenRecover(target, {}, { mode: 0o600 }),
    space: 2,
    trailingNewline: true,
    mode: 0o600,
    sync: true,
  });
  return resolveMarkerSettings(value);
}
