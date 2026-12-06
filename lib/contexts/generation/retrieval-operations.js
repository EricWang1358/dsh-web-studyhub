import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { readRetrievalSettings, readRetrievalSettingsSafe, retrievalRootId, saveRetrievalSettings } from '../../retrieval-settings.js';
import { RetrievalError, describeProviders, narrowSources, retrieveFromPort } from '../../retrieval.js';
import { MAX_SELECTED_CHARS } from '../../batch.js';
import { RETRIEVE_ABOVE_CHARS } from '../../large-documents.js';
import { INDEX_KEY_VERSION, INDEX_TOOLS, MODEL_DOWNLOAD_MB, canIngest, contentHash, entryKeyVersion, manifestPath, pageDocument, readManifest, readResetMarker } from '../../retrieval-index.js';
import { sourcesWithCourses } from '../../source-courses.js';
import { createIndexPlanner, describeScope } from './retrieval/index-plan.js';
import { stampSourceVersions } from '../../material-source-versions.js';
import { createIndexRuns } from './retrieval/index-runs.js';
import { repairIndex } from './retrieval/repair-index.js';
import { notExamPointList } from '../../exam-point-list.js';

/** Only pages that still have a current v1 entry may use the shared legacy namespace. */
async function legacyRetrieval(root, settings, sources, libraryId, wholeLibrary = false) {
  if (!root || !settings.provider?.startsWith('mcp:')) return undefined;
  const manifest = await readManifest(root), entries = new Map();
  if (manifest.libraryId !== libraryId || !manifest.legacyMigration) return { include: false, entries };
  for (const source of sources) {
    const entry = Object.hasOwn(manifest.sources, source.id) ? manifest.sources[source.id] : null;
    if (entry && !entry.skipped && entryKeyVersion(entry, manifest.keyVersion) < INDEX_KEY_VERSION && entry.hash === contentHash(source.text))
      entries.set(source.id, pageDocument(source));
  }
  return { include: wholeLibrary || entries.size > 0, entries };
}

/* Retrieval for generation (WP28). The provider choice and the host port
   (ports.retrieval, from the host that serves this library) are the only inputs;
   without a port or without a choice everything stays as it was. */

export { RETRIEVE_ABOVE_CHARS };
/** The text sent after narrowing (two author chunks). */
export const RETRIEVAL_BUDGET_CHARS = 120_000;
const RETRIEVE_TIMEOUT_MS = 30_000;
/* Which run of the host this is: it changes when DSH restarts, which is how the page knows a restart that an update asked for has happened. */
const BOOT = randomUUID();
const START_KEY = Symbol.for('studyhub.processStartedAt');
globalThis[START_KEY] ??= Date.now() - process.uptime() * 1000;
const PROCESS_STARTED_AT = globalThis[START_KEY];
/* Which libraries ran `retrieval.index.repair` in this process (`root -> marker.at`), so tab switches or close-to-tray still know a restart has not happened yet. */
const repairedInProcess = new Map();

const STORAGE_ERROR_CODES = new Set(['json-corrupt', 'json-unreadable', 'json-unsupported-version']);
const charsOf = sources => sources.reduce((sum, source) => sum + String(source.text ?? '').length, 0);
const clip = (value, length) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > length ? `${text.slice(0, length)}…` : text; };
const tooLarge = (chars, limit = MAX_SELECTED_CHARS) => Object.assign(new Error(`Selected sources total ${chars} characters; the limit is ${limit}. Select fewer sources.`), { code: 'selection-too-large' });

/**
 * Decide what a generation request sends. Returns { sources, retrieval? }.
 * - small selection, or `request.retrieval === false`: unchanged;
 * - large selection and a chosen provider and a topic (`request.focus`):
 *   the best pages for the topic, in reading order; `retrieval` says which;
 * - over the limit and no way to narrow it: rejects with a code the page turns into advice
 *   (selection-too-large, retrieval-needs-topic, retrieval-empty, or the provider's own failure).
 * A provider that fails on a selection that still fits is not fatal: the selection is sent
 * unchanged and `retrieval.error` records why.
 */
export async function narrowSelection({ port, sources, request = {}, root, libraryId, limit = MAX_SELECTED_CHARS, above = RETRIEVE_ABOVE_CHARS, documents, state, completeLight }) {
  const chars = charsOf(sources), over = chars > limit;
  const wanted = request.retrieval === true || request.localHybrid === true || chars > above;
  if (request.retrieval === false || !wanted) { if (over) throw tooLarge(chars, limit); return { sources }; }
  const settings = await readRetrievalSettings().catch(() => ({ provider: 'builtin' }));
  const query = String(request.focus ?? '').trim();
  const useBuiltinHybrid = settings.provider === 'builtin'
    && request.localHybrid !== false
    && (request.localHybrid === true || settings.localHybrid === true || (over && Boolean(query)));
  if (!useBuiltinHybrid && (!port || settings.provider === 'builtin')) { if (over) throw tooLarge(chars, limit); return { sources }; }
  if (!query) {
    if (over) throw new RetrievalError('retrieval-needs-topic', `所选资料有 ${chars.toLocaleString('en-US')} 个字符，超过一次能处理的上限。请在「这次想练什么？」写下主题，StudyHub 会用检索挑出相关页面；也可以按章节缩小选择。`);
    return { sources };
  }
  const resolvedLibraryId = libraryId || (root ? retrievalRootId(root) : undefined);
  try {
    const effectiveSettings = useBuiltinHybrid
      ? { ...settings, provider: 'builtin', localHybrid: true, ...(request.builtinMode ? { builtinMode: request.builtinMode } : {}) }
      : settings;
    const result = await retrieveFromPort(port, effectiveSettings, {
      query,
      sources,
      course: request.course,
      ...(resolvedLibraryId ? { libraryId: resolvedLibraryId } : {}),
      legacy: await legacyRetrieval(root, effectiveSettings, sources, resolvedLibraryId),
      ...(documents ? { documents } : {}),
      ...(state ? { state } : {}),
      ...(completeLight ? { completeLight } : {}),
      limit: 40,
      signal: AbortSignal.timeout(RETRIEVE_TIMEOUT_MS),
    });
    if (!result) { if (over) throw tooLarge(chars, limit); return { sources }; }
    if (!result.passages.length) {
      if (over) throw new RetrievalError('retrieval-empty', '检索没有找到与这个主题相关的页面。换个说法再试，或按章节缩小选择。');
      return {
        sources,
        retrieval: {
          provider: result.provider,
          query,
          selected: sources.length,
          used: [],
          error: '没有检索到相关页面',
          ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
        },
      };
    }
    const narrowed = narrowSources(sources, result.passages, { budgetChars: RETRIEVAL_BUDGET_CHARS });
    return {
      sources: narrowed.sources,
      retrieval: {
        provider: result.provider,
        query,
        selected: sources.length,
        used: narrowed.pages,
        truncated: narrowed.truncated,
        unresolved: result.unresolved,
        chars: narrowed.chars,
        ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
      },
    };
  } catch (error) {
    if (over || error?.code === 'selection-too-large' || error?.code === 'retrieval-needs-topic' || error?.code === 'retrieval-empty') throw error;
    return { sources, retrieval: { provider: settings.provider, query, selected: sources.length, used: [], error: String(error?.message || error).slice(0, 300) } };
  }
}

/** retrieval.status / .set / .test / .preview / .index.* over the host port of `ports`. */
export function createRetrievalHandlers(ports) {
  if (ports.clearRepairSessionForTest) repairedInProcess.delete(ports.state.root);
  const startedAt = () => (Number.isFinite(ports.processStartedAt) ? ports.processStartedAt : PROCESS_STARTED_AT);
  const port = () => ports.retrieval;
  const detected = () => describeProviders({ tools: port()?.tools?.() ?? [], service: port()?.service?.() });
  const COMPANION = `mcp:${INDEX_TOOLS.query}`;
  const canIndex = () => canIngest(port());
  // The search-index build is served by the runtime or by the original background run: the one reader of the switch is ../retrieval/index-runs.js.
  const indexRuns = () => createIndexRuns(ports);
  /* Whether the index was reset and this library lost pages it had indexed (or explicitly ran repair itself): { at, reason, pages, pendingRestart?, restartedAfterRepair? } or null.
     A brand-new or unindexed library under a shared DSH_HOME has no manifest for that reset and never inherits another library's alarm. */
  const resetState = async (manifest, companionRunning) => {
    const marker = await readResetMarker();
    if (!marker) return null;
    const pages = manifest.reset?.length ?? 0;
    const hasSources = Object.keys(manifest.sources).length > 0;
    const sameSessionRepair = !hasSources && marker.reason === 'repair' && repairedInProcess.get(ports.state.root) === marker.at;
    let belongsHere = pages > 0 || sameSessionRepair;
    if (!belongsHere && marker.reason === 'repair' && !hasSources) {
      try {
        const info = await stat(manifestPath(ports.state.root));
        belongsHere = info.mtimeMs >= Date.parse(marker.at) - 1000;
      } catch { /* this library has never written an index manifest */ }
    }
    if (!belongsHere) return null;
    const pendingRestart = !companionRunning && sameSessionRepair;
    const restartedAfterRepair = !companionRunning && marker.reason === 'repair' && !sameSessionRepair && startedAt() > Date.parse(marker.at);
    return {
      at: marker.at,
      reason: marker.reason,
      pages,
      ...(pendingRestart ? { pendingRestart: true } : {}),
      ...(restartedAfterRepair ? { restartedAfterRepair: true } : {}),
    };
  };
  const status = async () => {
    const safeSettings = await readRetrievalSettingsSafe();
    const canAutoSave = safeSettings.status === 'ok' || safeSettings.status === 'missing';
    let settings = safeSettings.settings;
    const here = retrievalRootId(ports.state.root);
    const found = detected();
    let manifest = { sources: {} };
    let manifestHealthy = true;
    try {
      manifest = await readManifest(ports.state.root);
    } catch (error) {
      if (!STORAGE_ERROR_CODES.has(error?.code)) throw error;
      manifestHealthy = false;
    }
    const companionRunning = found.providers.some(provider => provider.id === COMPANION) || canIndex();
    let reset = null;
    if (manifestHealthy) {
      try {
        reset = await resetState(manifest, companionRunning);
      } catch (error) {
        if (!STORAGE_ERROR_CODES.has(error?.code)) throw error;
        manifestHealthy = false;
      }
    }
    // The search extension, once it holds an index, is the provider unless the learner chose another one.
    if (canAutoSave && manifestHealthy && !settings.explicit && settings.provider === 'builtin' && found.providers.some(provider => provider.id === COMPANION)
        && Object.keys(manifest.sources).length) settings = await saveRetrievalSettings({ ...settings, provider: COMPANION, roots: [here] });
    const known = settings.provider === 'builtin' || found.providers.some(provider => provider.id === settings.provider)
      || found.otherTools.some(tool => `mcp:${tool.name}` === settings.provider);
    if (canAutoSave && manifestHealthy && known && settings.provider !== 'builtin' && Array.isArray(settings.roots) && !settings.roots.includes(here)) {
      settings = await saveRetrievalSettings({ ...settings, roots: [...settings.roots, here] });
    }
    const foreign = !known && (
      (Array.isArray(settings.roots) && settings.roots.length > 0 && !settings.roots.includes(here))
      || (manifestHealthy && !settings.explicit && !Object.keys(manifest.sources).length && !(manifest.reset?.length))
    );
    return { selected: foreign ? 'builtin' : settings.provider, effective: known ? settings.provider : 'builtin', ...(known || foreign ? {} : { missing: settings.provider }),
      ...(settings.queryArg ? { queryArg: settings.queryArg } : {}), ...(settings.limitArg ? { limitArg: settings.limitArg } : {}),
      ...(settings.hfEndpoint ? { hfEndpoint: settings.hfEndpoint } : {}), explicit: settings.explicit === true,
      companion: { id: COMPANION, running: companionRunning, ...(reset ? { reset } : {}) }, boot: BOOT,
      hostCanSearch: found.providers.length > 0 || found.otherTools.length > 0, providers: found.providers, otherTools: found.otherTools,
      limits: { retrieveAboveChars: RETRIEVE_ABOVE_CHARS, maxSelectedChars: MAX_SELECTED_CHARS } };
  };
  const library = async (storage, ids) => {
    const wanted = Array.isArray(ids) ? new Set(ids.filter(id => typeof id === 'string')) : null;
    return (await storage.read()).sources.filter(source => notExamPointList(source) && (!wanted || wanted.has(source.id)));
  };
  const ask = async (settings, sources, query, { course, limit, state, localHybrid, builtinMode, wholeLibrary }) => {
    const root = ports.state.root, libraryId = retrievalRootId(root);
    const effectiveSettings = localHybrid
      ? { ...settings, provider: 'builtin', localHybrid: true, ...(builtinMode ? { builtinMode } : {}) }
      : settings;
    const result = await retrieveFromPort(port(), effectiveSettings, {
      query,
      sources,
      course,
      libraryId,
      legacy: await legacyRetrieval(root, effectiveSettings, sources, libraryId, wholeLibrary),
      limit,
      ...(state ? { state, documents: state.documents } : {}),
      signal: AbortSignal.timeout(RETRIEVE_TIMEOUT_MS),
    });
    if (!result) return null;
    const narrowed = narrowSources(sources, result.passages, { budgetChars: RETRIEVAL_BUDGET_CHARS });
    const text = new Map(result.passages.map(passage => [passage.sourceId, passage.text]));
    const bySource = new Map(sources.map(source => [source.id, source]));
    return { provider: result.provider, query, hits: result.hits, unresolved: result.unresolved, truncated: narrowed.truncated, chars: narrowed.chars,
      ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
      pages: narrowed.pages.map(page => ({ ...page, snippet: clip(text.get(page.sourceId) || bySource.get(page.sourceId)?.text, 160) })) };
  };
  return {
    'retrieval.status': status,
    'retrieval.set': async a => {
      const found = detected(), choice = a?.provider;
      const ok = choice === 'builtin' || found.providers.some(provider => provider.id === choice) || found.otherTools.some(tool => `mcp:${tool.name}` === choice);
      if (!ok) throw new RetrievalError('retrieval-missing', `${typeof choice === 'string' ? choice.replace(/^mcp:/, '') : '这个检索工具'} 现在找不到。请确认提供它的程序（StudyHub 或 DSH）里已启用它，再选。`);
      const current = await readRetrievalSettings(), here = retrievalRootId(ports.state.root);
      const roots = choice === 'builtin' ? undefined : [...new Set([...(current.provider === choice && Array.isArray(current.roots) ? current.roots : []), here])];
      await saveRetrievalSettings({ provider: choice, queryArg: a.queryArg, limitArg: a.limitArg, explicit: true, hfEndpoint: current.hfEndpoint, ...(roots ? { roots } : {}) });
      return status();
    },
    'retrieval.preview': async a => {
      const settings = await readRetrievalSettings();
      const useLocal = settings.provider === 'builtin' && Boolean(a?.localHybrid || a?.mode);
      if (!useLocal && (settings.provider === 'builtin' || !port())) return { provider: 'builtin', pages: [], unresolved: 0, hits: 0 };
      const query = String(a?.query ?? '').trim();
      if (!query) throw new Error('请先写下要检索的主题');
      const limit = Math.max(1, Math.min(50, Math.trunc(Number(a.limit)) || 20));
      const fullState = useLocal ? await ports.state.read() : null;
      const sources = fullState
        ? stampSourceVersions(fullState.sources, fullState.documents)
            .filter(source => notExamPointList(source) && (!source.historical || Array.isArray(a.sourceIds)) && (!Array.isArray(a.sourceIds) || a.sourceIds.includes(source.id)))
        : await library(ports.state, a.sourceIds);
      return await ask(settings, sources, query, {
        course: typeof a.course === 'string' ? a.course : undefined,
        limit,
        ...(useLocal ? { state: fullState, localHybrid: true, builtinMode: typeof a.mode === 'string' ? a.mode : undefined } : {}),
      })
        ?? { provider: 'builtin', pages: [], unresolved: 0, hits: 0 };
    },
    'retrieval.endpoint.set': async a => {
      // Where the search extension downloads its embedding model from (read when DSH starts it).
      const current = await readRetrievalSettings(), value = typeof a?.endpoint === 'string' ? a.endpoint.trim() : '';
      await saveRetrievalSettings({ ...current, hfEndpoint: value });
      return status();
    },
    'retrieval.index.plan': async a => {
      const { picked, plan, firstRun } = await createIndexPlanner(ports).prepare(a.course);
      const toUpgrade = plan.migrate?.length ?? 0;
      return { course: a.course ?? '*', pages: picked.length, toIndex: plan.add.length, toAdd: plan.add.length - toUpgrade, toUpgrade, unchanged: plan.unchanged, skipped: plan.skipped, toRemove: plan.remove.length,
        chars: plan.add.reduce((sum, source) => sum + String(source.text ?? '').length, 0), firstRun, modelMb: MODEL_DOWNLOAD_MB, canIndex: canIndex(),
        ...describeScope({ picked, add: plan.add }) };
    },
    /* Per source id: is its page in the index (and still the text that was indexed), indexed before but edited since (stale), unchanged text awaiting index key-format upgrade (migrate), or not indexed.
       A page the search server found no text in (recorded as skipped, `skipped` is listed only when there are some) is neither indexed nor missing.
       Every material row says so, and the picker of 创建题组 too. Only pages that have an index entry are hashed, so an unbuilt library costs nothing. */
    'retrieval.index.coverage': async () => {
      const root = ports.state.root, state = await ports.state.read(), manifest = await readManifest(root), entries = manifest.sources || {};
      const result = { indexed: [], stale: [], missing: [], hasIndex: Object.keys(entries).length > 0, canIndex: canIndex(),
        building: await indexRuns().building() };
      // Pages that were indexed before the index was reset are missing too, and say so: they need the index built again.
      const lost = new Set(manifest.reset || []), reset = [], skipped = [], migrate = [];
      const manifestVersion = Number(manifest.keyVersion) || 1;
      for (const source of stampSourceVersions(sourcesWithCourses(state), state?.documents)) {
        if (source.archived || source.historical) continue;
        const entry = entries[source.id];
        if (!entry) { result.missing.push(source.id); if (lost.has(source.id)) reset.push(source.id); }
        else if (entry.hash !== contentHash(source.text)) result.stale.push(source.id);
        else if (entry.skipped) skipped.push(source.id);
        else if (entryKeyVersion(entry, manifestVersion) < INDEX_KEY_VERSION) migrate.push(source.id);
        else result.indexed.push(source.id);
      }
      return { ...result, ...(migrate.length ? { migrate } : {}), ...(skipped.length ? { skipped } : {}), ...(reset.length ? { reset } : {}) };
    },
    'retrieval.index.start': a => indexRuns().start(a),
    'retrieval.index.status': () => indexRuns().status(),
    'retrieval.index.cancel': () => indexRuns().cancel(),
    // 修复: only while the extension is installed and its server is not running (the host's status says companion.notStarted).
    'retrieval.index.repair': async () => {
      const result = await repairIndex({ port: port(), root: ports.state.root });
      repairedInProcess.set(ports.state.root, result.at);
      return result;
    },
    'retrieval.test': async a => {
      const settings = await readRetrievalSettings();
      if (settings.provider === 'builtin' || !port()) return { ok: false, reason: 'builtin' };
      try {
        const sources = (await library(ports.state)).slice(0, 400);
        const query = typeof a?.query === 'string' && a.query.trim() ? a.query.trim() : '概念 定义 原理';
        const result = await ask(settings, sources, query, { limit: 10, wholeLibrary: true });
        return { ok: true, provider: settings.provider, hits: result.hits, matched: result.pages.length, unresolved: result.unresolved, sample: result.pages.slice(0, 3) };
      } catch (error) { return { ok: false, provider: settings.provider, message: String(error?.message || error).slice(0, 300) }; }
    },
  };
}
