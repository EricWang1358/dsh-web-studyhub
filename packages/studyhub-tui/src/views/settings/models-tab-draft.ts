import type { ModelProviderInfo, UiLanguage } from '../../types/contracts.js';
import type { SelectOption } from '../../components/SelectList.js';
import { t } from '../../state/store.js';
import {
  TUI_OPENAI_PRESETS,
  findPreset,
  matchPresetByBaseUrl,
  normalizeBaseUrlText,
  type TuiOpenAiPreset,
} from '../../host/presets.js';
import type { TuiConfigSnapshot } from '../../host/tui-host.js';
import { effortLabel } from './types.js';

export type CliProviderKind = 'agy' | 'codex';

export type RouteSelection =
  | { kind: 'agy' }
  | { kind: 'codex' }
  | { kind: 'preset'; presetId: string };

export interface ModelRouteEntry {
  key: string;
  route: RouteSelection;
}

export interface TestStatus {
  ok: boolean;
  message: string;
  latencyMs?: number;
}

export interface SyncedConfigSnapshot {
  mode: string;
  configProblemCode: string;
  agyModel: string;
  agyEffort: string;
  codexModel: string;
  codexEffort: string;
  openaiProviderId: string;
  openaiBaseUrl: string;
  openaiModel: string;
  reasoningEffort: string;
}

export interface ConfigSyncPatch {
  nextSynced: SyncedConfigSnapshot;
  isInitialHydration: boolean;
  isRecovered: boolean;
  agyModel?: string;
  agyEffort?: string;
  codexModel?: string;
  codexEffort?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
  openaiEffort?: string;
}

export interface OpenAiFormField {
  label: string;
  value: string;
  field?: 'baseUrl' | 'apiKey' | 'model';
}

export type OpenAiKeyClearAction =
  | { kind: 'clear-staged' }
  | { kind: 'clear-saved' }
  | { kind: 'env-managed'; envKey: string }
  | { kind: 'noop' };

export type OpenAiKeyClearOutcome = 'cleared-staged' | 'cleared-saved' | 'env-managed' | 'save-failed';

/**
 * Derive the persisted OpenAI `providerId` from the live Base URL (matching Desktop
 * `DesktopOpenAiForm.jsx` + `config-policy.js`), falling back to the selected preset only
 * when Base URL is empty.
 */
export function resolveOpenAiProviderId(baseUrl: string, fallbackPresetId: string): string {
  const normalized = normalizeBaseUrlText(baseUrl);
  if (normalized) return matchPresetByBaseUrl(normalized)?.id ?? 'custom';
  return fallbackPresetId || 'custom';
}

/**
 * Resolve what pressing `[x]` on the OpenAI form does:
 * 1) Discard an unsaved staged draft first without touching `desktop.json` ([C18]).
 * 2) Clear a persisted key for the matching endpoint when not coming from an env var.
 * 3) Refuse to clear an env-managed key and identify its env var name.
 * 4) No-op when no key applies to the current endpoint.
 */
export function resolveOpenAiKeyClearAction(params: {
  config: TuiConfigSnapshot | null;
  envDetection: TuiConfigSnapshot['envDetection'];
  openaiBaseUrl: string;
  openaiApiKey: string;
}): OpenAiKeyClearAction {
  const { config, envDetection, openaiBaseUrl, openaiApiKey } = params;
  if (openaiApiKey.trim().length > 0) return { kind: 'clear-staged' };
  const draftUrl = normalizeBaseUrlText(openaiBaseUrl);
  const savedSameEndpoint = Boolean(draftUrl && draftUrl === normalizeBaseUrlText(config?.openai?.baseUrl));
  if (savedSameEndpoint && Boolean(config?.openai?.hasKey) && !config?.keyFromEnv) {
    return { kind: 'clear-saved' };
  }
  const envMatched = Boolean(draftUrl && draftUrl === normalizeBaseUrlText(envDetection?.baseUrl));
  if (envMatched && envDetection?.envKey) {
    return { kind: 'env-managed', envKey: envDetection.envKey };
  }
  if (savedSameEndpoint && Boolean(config?.keyFromEnv)) {
    return { kind: 'env-managed', envKey: envDetection?.envKey || 'API_KEY' };
  }
  return { kind: 'noop' };
}

/**
 * Build the `desktop.config.save` patch that clears only the saved OpenAI API key.
 * Intentionally omits `mode` so `applyConfigPatch` preserves active `agy` / `codex` / `openai` mode.
 */
export function buildClearOpenAiKeyPatch(): { openai: { apiKey: '' } } {
  return { openai: { apiKey: '' } };
}

export function openAiKeyClearMessage(
  outcome: OpenAiKeyClearOutcome,
  lang: UiLanguage,
  detail?: string,
): string {
  if (outcome === 'cleared-staged') {
    return t(lang, '已清空未保存的新密钥草稿', 'Cleared staged API key draft');
  }
  if (outcome === 'cleared-saved') {
    return t(lang, '已清除保存的 OpenAI API Key', 'Cleared saved OpenAI API key');
  }
  if (outcome === 'env-managed') {
    const envKey = detail || 'API_KEY';
    return t(
      lang,
      `当前密钥来自环境变量 ${envKey}，无法在此清除；请修改系统环境变量`,
      `Key is managed by env var ${envKey} and cannot be cleared here; update your environment instead`,
    );
  }
  return detail || t(lang, '清除 OpenAI API Key 失败', 'Failed to clear OpenAI API key');
}

export function extractSyncedConfig(config: TuiConfigSnapshot | null): SyncedConfigSnapshot | null {
  if (!config) return null;
  return {
    mode: config.mode || 'openai',
    configProblemCode: config.configProblem?.code || '',
    agyModel: config.agy?.model || '',
    agyEffort: config.agy?.effort || '',
    codexModel: config.codex?.model || '',
    codexEffort: config.codex?.effort || '',
    openaiProviderId: config.openai?.providerId || '',
    openaiBaseUrl: config.openai?.baseUrl || '',
    openaiModel: config.openai?.model || '',
    reasoningEffort: config.reasoningEffort || '',
  };
}

/**
 * Reconcile incoming `config` against the last synced config snapshot.
 * Only fields that initialized (`null -> loaded`), recovered (`configProblem -> null`), or genuinely
 * changed in `config` (e.g. post-save refresh or external edit) are emitted so local empty drafts
 * (`''` = auto effort / CLI default model) never snap back to saved values.
 */
export function reconcileConfigDraftSync(
  prevSynced: SyncedConfigSnapshot | null,
  config: TuiConfigSnapshot,
  envDetection: TuiConfigSnapshot['envDetection'] = config.envDetection,
): ConfigSyncPatch {
  const nextSynced = extractSyncedConfig(config)!;
  const isInitialHydration = prevSynced === null;
  const isRecovered = Boolean(prevSynced?.configProblemCode && !nextSynced.configProblemCode);
  const forceResync = isInitialHydration || isRecovered;
  const patch: ConfigSyncPatch = { nextSynced, isInitialHydration, isRecovered };

  if (forceResync || nextSynced.agyModel !== prevSynced.agyModel) {
    patch.agyModel = nextSynced.agyModel;
  }
  if (forceResync || nextSynced.agyEffort !== prevSynced.agyEffort) {
    patch.agyEffort = nextSynced.agyEffort;
  }
  if (forceResync || nextSynced.codexModel !== prevSynced.codexModel) {
    patch.codexModel = nextSynced.codexModel;
  }
  if (forceResync || nextSynced.codexEffort !== prevSynced.codexEffort) {
    patch.codexEffort = nextSynced.codexEffort;
  }

  const openaiChanged =
    forceResync ||
    nextSynced.openaiProviderId !== prevSynced.openaiProviderId ||
    nextSynced.openaiBaseUrl !== prevSynced.openaiBaseUrl ||
    nextSynced.openaiModel !== prevSynced.openaiModel;
  if (openaiChanged) {
    const resolved = resolveInitialOpenAiDraft(config, undefined, envDetection);
    patch.openaiBaseUrl = resolved.baseUrl;
    patch.openaiModel = resolved.model;
  }

  if (forceResync || nextSynced.reasoningEffort !== prevSynced.reasoningEffort) {
    patch.openaiEffort = nextSynced.reasoningEffort;
  }

  return patch;
}

export function cycleOption(current: string, options: readonly string[], dir: 1 | -1 = 1): string {
  if (options.length === 0) return current;
  const idx = options.indexOf(current);
  if (idx < 0) return options[0];
  return options[(idx + dir + options.length) % options.length];
}

export function shouldShowCodexRoute(
  codexProvider: ModelProviderInfo | undefined,
  config: TuiConfigSnapshot | null,
): boolean {
  return Boolean(
    codexProvider &&
      (codexProvider.ready ||
        codexProvider.executablePath ||
        codexProvider.unauthenticated ||
        config?.mode === 'codex'),
  );
}

export function buildModelRoutes(showCodex: boolean): ModelRouteEntry[] {
  const list: ModelRouteEntry[] = [{ key: 'agy', route: { kind: 'agy' } }];
  for (const preset of TUI_OPENAI_PRESETS) {
    list.push({ key: `openai:${preset.id}`, route: { kind: 'preset', presetId: preset.id } });
  }
  if (showCodex) list.push({ key: 'codex', route: { kind: 'codex' } });
  return list;
}

export function resolveInitialRouteIndex(
  config: TuiConfigSnapshot | null,
  lastPresetPref: string | undefined,
  routes: readonly ModelRouteEntry[],
  showCodex: boolean,
): number {
  if (config?.mode === 'codex' && showCodex) return routes.length - 1;
  if (config?.mode === 'openai') {
    const pid = config.openai?.providerId || lastPresetPref || 'deepseek';
    const idx = routes.findIndex((r) => r.route.kind === 'preset' && r.route.presetId === pid);
    if (idx >= 0) return idx;
  }
  return 0;
}

export function resolveCurrentRouteValue(config: TuiConfigSnapshot | null): string {
  if (!config) return '';
  if (config.mode === 'agy') return 'agy';
  if (config.mode === 'codex') return 'codex';
  return `openai:${config.openai?.providerId || 'custom'}`;
}

export function buildRouteSelectOptions(params: {
  agyProvider?: ModelProviderInfo;
  codexProvider?: ModelProviderInfo;
  showCodex: boolean;
  envDetection: TuiConfigSnapshot['envDetection'];
  lang: UiLanguage;
  asciiMode: boolean;
}): SelectOption<string>[] {
  const { agyProvider, codexProvider, showCodex, envDetection, lang, asciiMode } = params;
  const out: SelectOption<string>[] = [];
  const agyVer = agyProvider?.version
    ? `v${agyProvider.version}`
    : agyProvider?.ready
      ? 'ready'
      : t(lang, '未就绪', 'off');
  out.push({
    value: 'agy',
    label: t(lang, 'agy CLI (主模型)', 'agy CLI (Primary)'),
    icon: asciiMode ? '*' : '⚡',
    badge: agyVer,
    badgeTone: agyProvider?.ready ? 'success' : agyProvider?.unauthenticated ? 'warning' : 'muted',
  });
  for (const preset of TUI_OPENAI_PRESETS) {
    const hasEnv = envDetection?.presetId === preset.id;
    out.push({
      value: `openai:${preset.id}`,
      label: lang === 'en' ? preset.nameEn : preset.name,
      icon: asciiMode ? '@' : '☁',
      badge: hasEnv ? 'ENV' : undefined,
      badgeTone: 'accent',
    });
  }
  if (showCodex) {
    out.push({
      value: 'codex',
      label: 'codex CLI',
      icon: asciiMode ? '>' : '◇',
      badge: codexProvider?.version ? `v${codexProvider.version}` : codexProvider?.ready ? 'ready' : 'off',
      badgeTone: codexProvider?.ready ? 'success' : 'warning',
    });
  }
  return out;
}

/**
 * Build CLI model options matching Desktop `DesktopCliCard.jsx` (`modelOptionsFor`):
 * prepends explicit `''` ("Use CLI default model") whenever discovered models, a saved model,
 * or a staged custom model exist, and preserves deduplicated unlisted `[savedModel, currentModel]`
 * entries so navigating onto `''` or a discovered model never collapses the list or drops the saved `✓` row.
 */
export function buildCliModelOptions(
  provider: ModelProviderInfo | undefined,
  currentModel: string,
  lang: UiLanguage,
  savedModel = '',
): SelectOption<string>[] {
  const listed = provider?.models ?? [];
  const listedIds = new Set(listed.map((m) => m.id));
  const extraIds: string[] = [];
  for (const raw of [savedModel, currentModel]) {
    const id = raw.trim();
    if (id && !listedIds.has(id) && !extraIds.includes(id)) {
      extraIds.push(id);
    }
  }
  if (listed.length === 0 && extraIds.length === 0) return [];

  return [
    { value: '', label: t(lang, '使用 CLI 默认模型', 'Use CLI default model') },
    ...listed.map((m) => ({
      value: m.id,
      label: m.label || m.name || m.id,
      hint: m.name && m.name !== m.id ? m.id : undefined,
    })),
    ...extraIds.map((id) => ({ value: id, label: id })),
  ];
}

/**
 * Build the `desktop.config.save` / `desktop.config.test` CLI payload matching Desktop `cli-draft.js` (`cliDraftState`).
 * Explicitly preserves empty `model: ''` and `effort: ''` without falling back to saved config or `provider.models[0]`.
 */
export function buildCliConfigPatch(
  kind: CliProviderKind,
  draft: { model: string; effort: string },
  provider: ModelProviderInfo | undefined,
  config: TuiConfigSnapshot | null,
): Record<string, unknown> {
  const savedSection = kind === 'agy' ? config?.agy : config?.codex;
  const executablePath = provider?.executablePath || savedSection?.executablePath || '';
  return {
    mode: kind,
    [kind]: {
      executablePath,
      model: draft.model.trim(),
      effort: draft.effort,
    },
  };
}

export function resolveInitialOpenAiDraft(
  config: TuiConfigSnapshot | null,
  lastPresetPref: string | undefined,
  envDetection: TuiConfigSnapshot['envDetection'],
): { initialPresetId: string; baseUrl: string; model: string } {
  const initialPresetId = config?.openai?.providerId || lastPresetPref || 'deepseek';
  const initialPreset = findPreset(initialPresetId);
  const envMatches = envDetection?.presetId === initialPresetId;
  return {
    initialPresetId,
    baseUrl: config?.openai?.baseUrl || initialPreset?.baseUrl || (envMatches ? envDetection.baseUrl : ''),
    model: config?.openai?.model || (envMatches ? envDetection.model : '') || initialPreset?.defaultModel || '',
  };
}

export function buildTestConnectionDraft(params: {
  routeKind: RouteSelection['kind'];
  agyModel: string;
  agyEffort: string;
  codexModel: string;
  codexEffort: string;
  agyProvider?: ModelProviderInfo;
  codexProvider?: ModelProviderInfo;
  config: TuiConfigSnapshot | null;
  openaiPresetId: string;
  openaiBaseUrl: string;
  openaiModel: string;
  openaiApiKey: string;
  openaiEffort: string;
}): Record<string, unknown> {
  const {
    routeKind, agyModel, agyEffort, codexModel, codexEffort, agyProvider, codexProvider,
    config, openaiPresetId, openaiBaseUrl, openaiModel, openaiApiKey, openaiEffort,
  } = params;
  if (routeKind === 'agy') {
    return buildCliConfigPatch('agy', { model: agyModel, effort: agyEffort }, agyProvider, config);
  }
  if (routeKind === 'codex') {
    return buildCliConfigPatch('codex', { model: codexModel, effort: codexEffort }, codexProvider, config);
  }
  return {
    mode: 'openai',
    reasoningEffort: openaiEffort,
    openai: {
      providerId: resolveOpenAiProviderId(openaiBaseUrl, openaiPresetId),
      baseUrl: openaiBaseUrl.trim(),
      model: openaiModel.trim(),
      ...(openaiApiKey.trim() ? { apiKey: openaiApiKey.trim() } : {}),
    },
  };
}

export function resolvePresetOpenAiDraft(
  presetId: string,
  config: TuiConfigSnapshot | null,
  envDetection: TuiConfigSnapshot['envDetection'],
): { baseUrl: string; model: string } | null {
  const preset = findPreset(presetId);
  if (!preset) return null;
  const isSavedSamePreset = config?.openai?.providerId === preset.id;
  const isEnvSamePreset = envDetection?.presetId === preset.id;
  return {
    baseUrl:
      (isSavedSamePreset && config?.openai?.baseUrl) ||
      preset.baseUrl ||
      (isEnvSamePreset ? envDetection.baseUrl : ''),
    model:
      (isSavedSamePreset && config?.openai?.model) ||
      (isEnvSamePreset && envDetection.model) ||
      preset.defaultModel ||
      '',
  };
}

export function buildOpenAiFormModel(params: {
  config: TuiConfigSnapshot | null;
  envDetection: TuiConfigSnapshot['envDetection'];
  openaiPresetId: string;
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
  openaiEffort: string;
  saving: boolean;
  selectedPreset?: TuiOpenAiPreset;
  lang: UiLanguage;
  asciiMode: boolean;
}): {
  savedSamePreset: boolean;
  canClearKey: boolean;
  ell: string;
  sepDash: string;
  fields: OpenAiFormField[];
} {
  const {
    config,
    envDetection,
    openaiPresetId,
    openaiBaseUrl,
    openaiApiKey,
    openaiModel,
    openaiEffort,
    saving,
    selectedPreset,
    lang,
    asciiMode,
  } = params;
  const savedSamePreset = config?.openai?.providerId === openaiPresetId;
  const draftUrl = normalizeBaseUrlText(openaiBaseUrl);
  const savedSameEndpoint = draftUrl && draftUrl === normalizeBaseUrlText(config?.openai?.baseUrl);
  const envMatched = draftUrl && draftUrl === normalizeBaseUrlText(envDetection?.baseUrl);
  const clearAction = resolveOpenAiKeyClearAction({ config, envDetection, openaiBaseUrl, openaiApiKey });
  const canClearKey = clearAction.kind === 'clear-staged' || clearAction.kind === 'clear-saved';
  const maskDot = asciiMode ? '*' : '•';
  const ell = asciiMode ? '...' : '…';
  const sepDash = asciiMode ? '-' : '—';

  const keyBadge = openaiApiKey.trim()
    ? `${maskDot.repeat(8)} (${t(lang, '新密钥已填写', 'new key staged')})`
    : savedSameEndpoint && config?.openai?.hasKey && !config.keyFromEnv
      ? `${maskDot.repeat(8)}${config.openai.keyLast4 || ''} (${t(lang, '已保存', 'saved')})`
      : envMatched
        ? `ENV: ${envDetection?.envKey} (${asciiMode ? '...' : '···'}${envDetection?.keyLast4})`
        : t(lang, `(未填写 ${sepDash} 回车输入)`, `(empty ${sepDash} Enter to input)`);

  const fields: OpenAiFormField[] = [
    {
      label: 'Base URL',
      value:
        openaiBaseUrl ||
        (selectedPreset?.baseUrl
          ? t(lang, `默认: ${selectedPreset.baseUrl}`, `Default: ${selectedPreset.baseUrl}`)
          : t(lang, `(未填写 ${sepDash} 回车输入)`, `(empty ${sepDash} Enter to input)`)),
      field: 'baseUrl',
    },
    { label: 'API Key', value: keyBadge, field: 'apiKey' },
    {
      label: 'Model ID',
      value:
        openaiModel ||
        (selectedPreset?.defaultModel
          ? t(lang, `默认: ${selectedPreset.defaultModel}`, `Default: ${selectedPreset.defaultModel}`)
          : t(lang, `(未填写 ${sepDash} 回车输入)`, `(empty ${sepDash} Enter to input)`)),
      field: 'model',
    },
    { label: t(lang, 'Reasoning Effort', 'Reasoning Effort'), value: effortLabel(openaiEffort, lang) },
    {
      label: t(lang, '操作', 'Action'),
      value: saving
        ? t(lang, `保存中${ell}`, `Saving${ell}`)
        : t(
            lang,
            `${asciiMode ? '>' : '▶'} 保存并切换到 OpenAI 兼容接口 [Enter / s]`,
            `${asciiMode ? '>' : '▶'} Save & Switch to OpenAI [Enter / s]`,
          ),
    },
  ];

  return { savedSamePreset, canClearKey, ell, sepDash, fields };
}
