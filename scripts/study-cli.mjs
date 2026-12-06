#!/usr/bin/env node
/**
 * Universal StudyHub CLI bridge for Codex CLI, Antigravity (agy) CLI, Claude Code,
 * OpenCode, or any local agent / shell. Uses StudyService directly so every read
 * and write goes through StudyHub's real file lock, sharded manifest, and FSRS-6 engine.
 */
import { realpathSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { StudyService } from '../lib/service.js';
import { assistantRefusal, checkAssistantBoundary, scopeAssistantArgs } from '../lib/assistant-boundary.js';
import { VOICE_PACK_BANTER, VOICE_PACK_MAX_LIMIT, VOICE_PACK_MODES } from '../lib/contexts/study/voice-handoff.js';
import { writeRefreshSignal } from '../lib/runtime/library-watch.js';
import { formatRuntimeError, installProcessErrorGuards } from '../lib/runtime/process-errors.js';
import { libraryHeldBy, workspaceLibrary } from '../lib/runtime/workspace-library.js';
import { parseStoredJson } from '../lib/util.js';

const BINDING_FILE = '.dsh-study-binding.json';

/** CLI flags supported by `study-cli.mjs pack`, shared between usage output and payload assembly. */
export const PACK_FLAG_SPECS = Object.freeze([
  Object.freeze({ flag: 'course', payloadKey: 'course', kind: 'string', synopsis: '[--course <name>]' }),
  Object.freeze({ flag: 'deck', payloadKey: 'deckId', kind: 'string', synopsis: '[--deck <id>]' }),
  Object.freeze({ flag: 'topic', payloadKey: 'topic', kind: 'string', synopsis: '[--topic <name>]' }),
  Object.freeze({ flag: 'only', payloadKey: 'only', kind: 'string', synopsis: `[--only ${VOICE_PACK_MODES.join('|')}]` }),
  Object.freeze({ flag: 'banter', payloadKey: 'banter', kind: 'string', synopsis: `[--banter ${VOICE_PACK_BANTER.join('|')}]` }),
  Object.freeze({ flag: 'limit', payloadKey: 'limit', kind: 'number', synopsis: `[--limit <1-${VOICE_PACK_MAX_LIMIT}>]` }),
  Object.freeze({ flag: 'minutes', payloadKey: 'minutes', kind: 'number', synopsis: '[--minutes <n>]' }),
  Object.freeze({ flag: 'goal', payloadKey: 'goal', kind: 'string', synopsis: '[--goal <text>]' }),
  Object.freeze({ flag: 'lang', payloadKey: 'language', kind: 'string', synopsis: '[--lang zh|en]' }),
  Object.freeze({ flag: 'include-mastered', payloadKey: 'includeMastered', kind: 'boolean', synopsis: '[--include-mastered]' }),
]);

const PACK_OUTPUT_FLAGS = Object.freeze(['[--out <file.md>]', '[--raw <field>]', '[--root <dir>]', '[--cwd <dir>]']);

/**
 * Format the CLI usage and root-discovery synopsis printed by `--help`.
 * @returns {string}
 */
export function usage() {
  const packLine = ['  node scripts/study-cli.mjs pack', ...PACK_FLAG_SPECS.map((spec) => spec.synopsis), ...PACK_OUTPUT_FLAGS].join(' ');
  return [
    'Usage:',
    '  node scripts/study-cli.mjs root [--cwd <dir>] [--root <dir>]',
    '  node scripts/study-cli.mjs refresh [--cwd <dir>] [--root <dir>]',
    packLine,
    '  node scripts/study-cli.mjs call <action> [json] [--file <payload.json> | --stdin] [--out <file>] [--raw <field>] [--lang zh|en] [--root <dir>] [--cwd <dir>]',
    '',
    'Root resolution order: --root -> STUDYHUB_ROOT -> STUDYHUB_LIBRARY -> <cwd>/.dsh-study-binding.json -> <cwd> (if direct library) or <cwd>/.dsh-study',
    '  (Explicit roots unwrap an existing <dir>/.dsh-study workspace library and expand leading ~)',
  ].join('\n');
}

/**
 * Map parsed `pack` CLI flags into a `study.voicePack` payload.
 * @param {Record<string, unknown>} [flags]
 * @returns {Record<string, unknown>}
 */
export function packPayloadFromFlags(flags = {}) {
  const payload = {};
  for (const { flag, payloadKey, kind } of PACK_FLAG_SPECS) {
    const value = flags[flag];
    if (kind === 'boolean') {
      if (value) payload[payloadKey] = true;
    } else if (value !== undefined) {
      payload[payloadKey] = kind === 'number' ? Number(value) : String(value);
    }
  }
  return payload;
}

export function parseArgv(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      flags.help = true;
      continue;
    }
    if (token === '--stdin' || token === '--include-mastered') {
      flags[token.slice(2)] = true;
      continue;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i++;
        }
      }
      continue;
    }
    positionals.push(token);
  }
  return { positionals, flags };
}

function expandHome(rawPath, getHome = homedir) {
  const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!trimmed) return '';
  if (trimmed === '~') return resolve(getHome());
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    const home = getHome();
    const rest = trimmed.slice(2).replace(/^[\\/]+/, '').replace(/\\/g, '/');
    return rest ? resolve(home, rest) : resolve(home);
  }
  return trimmed;
}

function resolveUserPath(rawPath, baseCwd, getHome = homedir) {
  const expanded = expandHome(rawPath, getHome);
  return isAbsolute(expanded) ? resolve(expanded) : resolve(baseCwd, expanded);
}

function resolveBaseCwd(cwd, getHome = homedir) {
  return typeof cwd === 'string' && cwd.trim() ? resolveUserPath(cwd, process.cwd(), getHome) : process.cwd();
}

export async function resolveLibraryRoot({ root, cwd, env = process.env, getHome = homedir } = {}) {
  const baseCwd = resolveBaseCwd(cwd, getHome);
  if (typeof root === 'string' && root.trim()) {
    return libraryHeldBy(resolveUserPath(root, baseCwd, getHome));
  }
  if (typeof env.STUDYHUB_ROOT === 'string' && env.STUDYHUB_ROOT.trim()) {
    return libraryHeldBy(resolveUserPath(env.STUDYHUB_ROOT, baseCwd, getHome));
  }
  if (typeof env.STUDYHUB_LIBRARY === 'string' && env.STUDYHUB_LIBRARY.trim()) {
    return libraryHeldBy(resolveUserPath(env.STUDYHUB_LIBRARY, baseCwd, getHome));
  }
  const bindingPath = join(baseCwd, BINDING_FILE);
  try {
    const raw = await readFile(bindingPath, 'utf8');
    let parsed;
    try {
      parsed = parseStoredJson(raw);
    } catch (parseError) {
      throw new Error(`Invalid JSON in ${bindingPath}: ${formatRuntimeError(parseError, { fallback: 'malformed JSON', includeCode: false })}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Invalid binding file ${bindingPath}: expected a JSON object`);
    }
    if (typeof parsed?.root === 'string' && parsed.root.trim()) {
      return libraryHeldBy(resolveUserPath(parsed.root, baseCwd, getHome));
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  return workspaceLibrary(baseCwd);
}

/** Whether this is the study-cli the desktop app ships: staging writes runtime-manifest.json, naming the desktop layers, beside its scripts/ and lib/
    (packages/studyhub-desktop/scripts/stage-runtime.mjs). A source checkout and the plugin have no such file. */
async function shipsWithDesktop() {
  try {
    return Array.isArray(JSON.parse(await readFile(new URL('../runtime-manifest.json', import.meta.url), 'utf8'))?.desktopLayers);
  } catch {
    return false;
  }
}

async function readStdinText() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function readPayload(inlineJson, flags) {
  let raw = '';
  let sourceLabel = 'inline JSON argument';
  if (flags.file) {
    const targetFile = resolve(String(flags.file));
    sourceLabel = targetFile;
    try {
      raw = await readFile(targetFile, 'utf8');
    } catch (error) {
      throw new Error(`Failed to read JSON payload file ${targetFile}: ${formatRuntimeError(error, { fallback: 'read failed' })}`);
    }
  } else if (flags.stdin) {
    sourceLabel = 'stdin';
    raw = await readStdinText();
  } else if (inlineJson !== undefined) {
    raw = inlineJson;
  } else {
    return {};
  }
  const trimmed = raw.trim();
  if (!trimmed) return {};
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    throw new Error(`Invalid JSON payload (${sourceLabel}): ${formatRuntimeError(error, { fallback: 'malformed JSON', includeCode: false })}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`JSON payload (${sourceLabel}) must be an object`);
  }
  return parsed;
}

async function writeTextFile(outPath, content) {
  const target = resolve(String(outPath));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');
  return target;
}

export async function runWithService(service, actionFn, { onDisposeError } = {}) {
  let primaryError = null;
  let hasPrimaryError = false;
  try {
    return await actionFn(service);
  } catch (error) {
    primaryError = error;
    hasPrimaryError = true;
    throw error;
  } finally {
    try {
      await service.dispose();
    } catch (disposeError) {
      const formatted = formatRuntimeError(disposeError, { fallback: 'Service dispose failed' });
      if (hasPrimaryError) {
        if (typeof onDisposeError === 'function') {
          onDisposeError(formatted, primaryError);
        } else {
          console.error(`[study-cli] Cleanup warning: ${formatted}`);
        }
      } else {
        throw disposeError;
      }
    }
  }
}

let activeService = null;
let disposingActive = false;

async function disposeActiveService() {
  if (!activeService || disposingActive) return;
  disposingActive = true;
  const service = activeService;
  activeService = null;
  try {
    await service.dispose();
  } catch {
    /* ignore secondary error during signal/fatal shutdown */
  }
}

async function main() {
  const { positionals, flags } = parseArgv(process.argv.slice(2));
  const command = positionals[0];
  if (flags.help || !command) {
    console.log(usage());
    process.exit(flags.help ? 0 : 1);
  }

  const baseCwd = resolveBaseCwd(flags.cwd);
  const root = await resolveLibraryRoot({ root: flags.root, cwd: baseCwd });
  if (command === 'root') {
    console.log(JSON.stringify({ root }));
    return;
  }
  if (command === 'refresh') {
    const result = await writeRefreshSignal(root, { source: 'study-cli', reason: 'explicit' });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  let action;
  let payload;
  if (command === 'pack') {
    action = 'study.voicePack';
    payload = packPayloadFromFlags(flags);
  } else if (command === 'call') {
    action = positionals[1];
    if (!action) throw new Error('Missing <action> name');
    const actionRefusal = assistantRefusal(action);
    if (actionRefusal) throw new Error(actionRefusal);
    payload = await readPayload(positionals[2], flags);
  } else {
    throw Object.assign(new Error(`Unknown command: ${command}\n\n${usage()}`), { raw: true });
  }

  // The voice study pack says how the recap gets back, which differs on the desktop (no main chat): the shipped CLI asks for that one.
  if (action === 'study.voicePack' && payload.host === undefined && await shipsWithDesktop()) payload = { ...payload, host: 'desktop' };

  const refusal = await checkAssistantBoundary(action, payload, { root });
  if (refusal) throw new Error(refusal);
  const scopedPayload = await scopeAssistantArgs(action, payload, { cwd: baseCwd, startFolder: baseCwd });

  const language = flags.lang === 'en' ? 'en' : 'zh';
  const service = new StudyService(root, { language });
  activeService = service;
  disposingActive = false;
  try {
    await runWithService(service, async () => {
      const result = await service.call(action, scopedPayload);
      const outPath = typeof flags.out === 'string' && flags.out.trim() ? flags.out.trim() : '';
      const rawField = typeof flags.raw === 'string' && flags.raw.trim() ? flags.raw.trim() : '';

      if (command === 'pack' && outPath) {
        const written = await writeTextFile(outPath, `${result.markdown || ''}\n`);
        console.log(JSON.stringify({
          ok: true,
          root,
          written,
          filename: result.filename,
          count: result.count,
          totalAvailable: result.totalAvailable,
          mastery: result.progress?.mastery ?? 0,
        }, null, 2));
        return;
      }

      if (outPath && action === 'study.voicePack' && /\.md$/i.test(outPath) && !rawField) {
        const written = await writeTextFile(outPath, `${result.markdown || ''}\n`);
        console.log(JSON.stringify({
          ok: true,
          root,
          written,
          filename: result.filename,
          count: result.count,
          totalAvailable: result.totalAvailable,
          mastery: result.progress?.mastery ?? 0,
        }, null, 2));
        return;
      }

      if (rawField) {
        const val = result && typeof result === 'object' ? result[rawField] : undefined;
        const text = typeof val === 'string' ? val : JSON.stringify(val ?? null, null, 2);
        if (outPath) {
          const written = await writeTextFile(outPath, text);
          console.log(JSON.stringify({ ok: true, root, written, field: rawField }));
        } else {
          process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
        }
        return;
      }

      const serialized = JSON.stringify(result, null, 2);
      if (outPath) {
        const written = await writeTextFile(outPath, `${serialized}\n`);
        console.log(JSON.stringify({ ok: true, root, written }));
      } else {
        console.log(serialized);
      }
    });
  } finally {
    activeService = null;
  }
}

export function isDirectEntry({
  argv1 = process.argv[1],
  moduleUrl = import.meta.url,
  platform = process.platform,
  realpath = realpathSync.native ?? realpathSync,
} = {}) {
  if (!argv1) return false;
  const norm = (href) => (platform === 'win32' ? href.toLowerCase() : href);
  try {
    return norm(pathToFileURL(realpath(argv1)).href) === norm(pathToFileURL(realpath(fileURLToPath(moduleUrl))).href);
  } catch {
    return norm(moduleUrl) === norm(pathToFileURL(resolve(argv1)).href);
  }
}

if (isDirectEntry()) {
  const disposeGuards = installProcessErrorGuards({
    name: 'study-cli',
    onFatal: disposeActiveService,
  });
  let handlingSignal = false;
  const onSignal = (code) => () => {
    if (handlingSignal) return;
    handlingSignal = true;
    disposeGuards();
    const timer = setTimeout(() => process.exit(code), 2000);
    disposeActiveService().finally(() => {
      clearTimeout(timer);
      process.exit(code);
    });
  };
  const onSigint = onSignal(130);
  const onSigterm = onSignal(143);
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);

  main()
    .then(() => {
      disposeGuards();
      process.off('SIGINT', onSigint);
      process.off('SIGTERM', onSigterm);
    })
    .catch((error) => {
      disposeGuards();
      process.off('SIGINT', onSigint);
      process.off('SIGTERM', onSigterm);
      if (error?.raw && typeof error.message === 'string') {
        console.error(error.message);
      } else {
        console.error(formatRuntimeError(error, { fallback: 'Command failed' }));
      }
      process.exit(1);
    });
}
