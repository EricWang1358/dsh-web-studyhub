// @ts-check
import { AGY_EFFORT_LEVELS } from './agy-protocol.js';
import { DEFAULT_AGY_PREWARM, patchAgyPrewarm, withAgyPrewarm } from './agy-warm-policy.js';
import { CODEX_EFFORT_LEVELS } from './codex-protocol.js';
import { isOpenCodeGoBaseUrl, OPENCODE_GO_PRESET } from './opencode-policy.js';
import { preserveUnknownDesktopKeys } from './preserve-unknown-keys.js';
import { keyLast4 } from './redact.js';

/** @typedef {import('./contracts.js').AgyConfig} AgyConfig */
/** @typedef {import('./contracts.js').AgyEffort} AgyEffort */
/** @typedef {import('./contracts.js').CodexConfig} CodexConfig */
/** @typedef {import('./contracts.js').CodexEffort} CodexEffort */
/** @typedef {import('./contracts.js').DesktopConfig} DesktopConfig */
/** @typedef {import('./contracts.js').DesktopMode} DesktopMode */
/** @typedef {import('./contracts.js').EffectiveModelState} EffectiveModelState */
/** @typedef {import('./contracts.js').OpenAiConfig} OpenAiConfig */
/** @typedef {import('./contracts.js').OpenAiConfigView} OpenAiConfigView */
/** @typedef {import('./contracts.js').OpenAiPreset} OpenAiPreset */
/** @typedef {import('./contracts.js').ModelVia} ModelVia */
/** @typedef {import('./contracts.js').ProbeResult} ProbeResult */

/** @type {readonly OpenAiPreset[]} */
export const OPENAI_PRESETS = Object.freeze([
  Object.freeze({ id: 'zhipu', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', defaultModel: 'glm-4-flash' }),
  Object.freeze({ id: 'siliconflow', name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', defaultModel: 'deepseek-ai/DeepSeek-V3' }),
  Object.freeze({ id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', defaultModel: 'deepseek-chat' }),
  OPENCODE_GO_PRESET,
  Object.freeze({ id: 'custom', name: '自定义', baseUrl: '', defaultModel: '' }),
]);

export const CLI_CONCURRENCY_CAP = Object.freeze({
  defaultConcurrency: 1,
  maxConcurrency: 2,
});

const CLI_DEFAULT_OPTION = Object.freeze({ value: '', tier: 'cliDefault' });
/** @type {Readonly<Record<string, string>>} */
const CLI_EFFORT_TIERS = Object.freeze({ low: 'low', medium: 'medium', high: 'high', xhigh: 'extraHigh', max: 'highest' });
/** @param {readonly string[]} levels */
const cliEffortList = (levels) => Object.freeze([CLI_DEFAULT_OPTION, ...levels.map((value) => Object.freeze({ value, tier: CLI_EFFORT_TIERS[value] || '' }))]);
/** CLI effort options offered in Desktop settings, derived from each protocol's supported levels. */
export const CLI_EFFORT_OPTIONS = Object.freeze({ agy: cliEffortList(AGY_EFFORT_LEVELS), codex: cliEffortList(CODEX_EFFORT_LEVELS) });

/**
 * Return CLI effort options for a provider, preserving any unrecognized persisted effort so the selector never blanks.
 * @param {string} providerId
 * @param {string} [current]
 * @returns {Array<{ value: string, tier: string }>}
 */
export function cliEffortOptionsFor(providerId, current = '') {
  const base = providerId === 'agy' ? CLI_EFFORT_OPTIONS.agy : providerId === 'codex' ? CLI_EFFORT_OPTIONS.codex : [CLI_DEFAULT_OPTION];
  const value = typeof current === 'string' ? current : '';
  return value && !base.some((item) => item.value === value) ? [...base, { value, tier: '' }] : [...base];
}

const VALID_MODES = new Set(['openai', 'agy', 'codex']);
const VALID_AGY_EFFORTS = new Set(['', ...AGY_EFFORT_LEVELS]);
const VALID_CODEX_EFFORTS = new Set(['', ...CODEX_EFFORT_LEVELS]);
const VALID_API_KEY_RE = /^[\x21-\x7e]{1,512}$/;

/**
 * @param {DesktopMode} mode
 * @returns {boolean}
 */
const isCliMode = (mode) => mode === 'agy' || mode === 'codex';

/**
 * @param {unknown} value
 * @returns {string}
 */
function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Normalize a base URL by trimming whitespace and trailing slashes.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeBaseUrl(value) {
  return trimText(value).replace(/\/+$/, '');
}

/**
 * Validate an OpenAI-compatible HTTP(S) base URL without embedded credentials.
 * @param {string} value
 * @returns {boolean}
 */
export function isValidBaseUrl(value) {
  const url = normalizeBaseUrl(value);
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const validProtocol = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    return validProtocol && !parsed.username && !parsed.password && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Extract origin of a URL, or empty string if invalid.
 * @param {string} value
 * @returns {string}
 */
export function originOfUrl(value) {
  try {
    return new URL(normalizeBaseUrl(value)).origin;
  } catch {
    return '';
  }
}

/**
 * Validate printable ASCII API key without whitespace.
 * @param {string} value
 * @returns {boolean}
 */
export function isValidApiKey(value) {
  return VALID_API_KEY_RE.test(value);
}

/**
 * Create a clean default DesktopConfig.
 * @returns {DesktopConfig}
 */
export function defaultDesktopConfig() {
  return {
    mode: 'openai',
    openai: {
      providerId: 'deepseek',
      baseUrl: '',
      model: '',
      apiKey: '',
    },
    agy: {
      executablePath: '',
      model: '',
      effort: '',
      prewarm: DEFAULT_AGY_PREWARM,
    },
    codex: {
      executablePath: '',
      model: '',
      effort: '',
    },
    libraryRoot: '',
    libraryPlaceConfirmed: false,
    reasoningEffort: '',
  };
}

/**
 * Return concurrency policy for the given mode.
 * Local CLI modes (`agy`, `codex`) are capped at default 1 / max 2; OpenAI is uncapped (null).
 * @param {DesktopMode} mode
 * @returns {{ defaultConcurrency: number | null, maxConcurrency: number | null }}
 */
export function concurrencyPolicyForMode(mode) {
  if (isCliMode(mode)) {
    return {
      defaultConcurrency: CLI_CONCURRENCY_CAP.defaultConcurrency,
      maxConcurrency: CLI_CONCURRENCY_CAP.maxConcurrency,
    };
  }
  return { defaultConcurrency: null, maxConcurrency: null };
}

/**
 * Convert mode concurrency policy into `registerHostConcurrencyCap` hook input.
 * @param {DesktopMode} mode
 * @returns {{ max: number, default: number } | null}
 */
export function concurrencyHookForMode(mode) {
  if (isCliMode(mode)) {
    return {
      max: CLI_CONCURRENCY_CAP.maxConcurrency,
      default: CLI_CONCURRENCY_CAP.defaultConcurrency,
    };
  }
  return null;
}

/**
 * @param {unknown} raw
 * @param {Set<string>} validEfforts
 * @returns {{ executablePath: string, model: string, effort: string }}
 */
function normalizeCliSection(raw, validEfforts) {
  const src = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  const effortStr = trimText(src.effort);
  return preserveUnknownDesktopKeys(raw, {
    executablePath: trimText(src.executablePath),
    model: trimText(src.model),
    effort: validEfforts.has(effortStr) ? effortStr : '',
  });
}

/**
 * Forgivingly normalize persisted desktop config JSON.
 * @param {unknown} raw
 * @returns {DesktopConfig}
 */
export function normalizeDesktopConfig(raw) {
  const base = defaultDesktopConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const source = /** @type {Record<string, unknown>} */ (raw);
  const mode = VALID_MODES.has(String(source.mode)) ? /** @type {DesktopMode} */ (source.mode) : base.mode;
  const rawOpenAi = /** @type {Record<string, unknown>} */ (
    source.openai && typeof source.openai === 'object' && !Array.isArray(source.openai) ? source.openai : {});
  const agy = /** @type {AgyConfig} */ (withAgyPrewarm(normalizeCliSection(source.agy, VALID_AGY_EFFORTS), source.agy));
  const codex = /** @type {CodexConfig} */ (normalizeCliSection(source.codex, VALID_CODEX_EFFORTS));

  return preserveUnknownDesktopKeys(raw, {
    mode,
    openai: preserveUnknownDesktopKeys(source.openai, {
      providerId: isOpenCodeGoBaseUrl(rawOpenAi.baseUrl) ? OPENCODE_GO_PRESET.id : trimText(rawOpenAi.providerId) || base.openai.providerId,
      baseUrl: normalizeBaseUrl(rawOpenAi.baseUrl),
      model: trimText(rawOpenAi.model),
      apiKey: trimText(rawOpenAi.apiKey),
    }),
    agy,
    codex,
    libraryRoot: trimText(source.libraryRoot),
    libraryPlaceConfirmed: source.libraryPlaceConfirmed === true,
    reasoningEffort: trimText(source.reasoningEffort),
  });
}

/**
 * Build an error carrying a stable lowercase code for StudyHub responses.
 * @param {string} code
 * @param {string} message
 * @returns {Error & { code: string }}
 */
function configError(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * Validate and normalize an incoming OpenAI base URL.
 * @param {unknown} rawUrl
 * @returns {string}
 */
function parsePatchBaseUrl(rawUrl) {
  const nextUrl = normalizeBaseUrl(rawUrl);
  if (nextUrl && !isValidBaseUrl(nextUrl)) {
    throw configError('model-url-invalid', '接口地址格式不正确，请填写完整的 http:// 或 https:// 地址');
  }
  return nextUrl;
}

/**
 * Validate and normalize an incoming OpenAI API key.
 * @param {unknown} rawKey
 * @returns {string}
 */
function parsePatchApiKey(rawKey) {
  const nextKey = trimText(rawKey);
  if (nextKey && !isValidApiKey(nextKey)) {
    throw configError('model-key-invalid', 'API Key 格式不正确，不能包含空格或控制字符');
  }
  return nextKey;
}

/**
 * Apply an OpenAI patch enforcing credential isolation when `baseUrl` changes.
 * @param {OpenAiConfig} current
 * @param {Record<string, unknown>} patch
 * @returns {{ openai: OpenAiConfig, keyDropped: boolean }}
 */
function mergeOpenAiPatch(current, patch) {
  const next = { ...current };
  let keyDropped = false;
  const hasNewKey = patch.apiKey !== undefined;

  if (patch.providerId !== undefined) next.providerId = trimText(patch.providerId) || 'custom';
  if (patch.baseUrl !== undefined) {
    const nextUrl = parsePatchBaseUrl(patch.baseUrl);
    if (current.apiKey && !hasNewKey && nextUrl !== normalizeBaseUrl(current.baseUrl)) {
      next.apiKey = '';
      keyDropped = true;
    }
    next.baseUrl = nextUrl;
  }
  if (patch.model !== undefined) next.model = trimText(patch.model);
  if (hasNewKey) next.apiKey = parsePatchApiKey(patch.apiKey);
  return { openai: next, keyDropped };
}

/**
 * Apply a CLI provider (`agy` / `codex`) config patch with strict effort validation.
 * @template {{ executablePath: string, model: string, effort: string }} T
 * @param {T} current
 * @param {Record<string, unknown>} patch
 * @param {Set<string>} validEfforts
 * @returns {T}
 */
function mergeCliPatch(current, patch, validEfforts) {
  const next = { ...current };
  if (patch.executablePath !== undefined) next.executablePath = trimText(patch.executablePath);
  if (patch.model !== undefined) next.model = trimText(patch.model);
  if (patch.effort !== undefined) {
    const effort = trimText(patch.effort);
    if (!validEfforts.has(effort)) throw configError('invalid-effort', '思考强度设置无效');
    next.effort = effort;
  }
  return next;
}

/**
 * Pure state transition for `desktop.config.save`.
 * @param {DesktopConfig} current
 * @param {Record<string, unknown>} patch
 * @returns {{ config: DesktopConfig, keyDropped: boolean }}
 */
export function applyConfigPatch(current, patch) {
  if (!patch || typeof patch !== 'object') {
    throw configError('invalid-config', '配置参数必须是对象');
  }
  const base = normalizeDesktopConfig(current);
  let mode = base.mode;
  if (patch.mode !== undefined) {
    const candidate = trimText(patch.mode);
    if (!VALID_MODES.has(candidate)) {
      throw configError('invalid-mode', '不支持的模型接入方式');
    }
    mode = /** @type {DesktopMode} */ (candidate);
  }

  let openai = base.openai;
  let keyDropped = false;
  if (patch.openai && typeof patch.openai === 'object') {
    const merged = mergeOpenAiPatch(base.openai, /** @type {Record<string, unknown>} */ (patch.openai));
    openai = merged.openai;
    keyDropped = merged.keyDropped;
  }

  const agy = patch.agy && typeof patch.agy === 'object'
    ? patchAgyPrewarm(mergeCliPatch(base.agy, /** @type {Record<string, unknown>} */ (patch.agy), VALID_AGY_EFFORTS), patch.agy)
    : base.agy;
  const codex = patch.codex && typeof patch.codex === 'object'
    ? mergeCliPatch(base.codex, /** @type {Record<string, unknown>} */ (patch.codex), VALID_CODEX_EFFORTS)
    : base.codex;
  const reasoningEffort = typeof patch.reasoningEffort === 'string' ? trimText(patch.reasoningEffort) : base.reasoningEffort;

  return { config: { ...base, mode, openai, agy, codex, reasoningEffort }, keyDropped };
}

/**
 * Return the safe UI-visible view of desktop config (never includes raw `apiKey`).
 * @param {DesktopConfig} config
 * @returns {{ mode: DesktopMode, openai: OpenAiConfigView, agy: AgyConfig, codex: CodexConfig, reasoningEffort: string }}
 */
export function redactDesktopConfig(config) {
  const { openai, agy, codex } = config;
  return {
    mode: config.mode,
    openai: {
      providerId: openai.providerId,
      baseUrl: openai.baseUrl,
      model: openai.model,
      hasKey: Boolean(openai.apiKey),
      keyLast4: keyLast4(openai.apiKey),
    },
    agy: { executablePath: agy.executablePath, model: agy.model, effort: agy.effort, prewarm: agy.prewarm },
    codex: { executablePath: codex.executablePath, model: codex.model, effort: codex.effort },
    reasoningEffort: trimText(config.reasoningEffort),
  };
}

const OPENAI_FALLBACK_LABEL = 'OpenAI 兼容接口';

/**
 * Display name of an OpenAI-compatible provider from preset or URL host.
 * @param {OpenAiConfig} openai
 * @returns {string}
 */
export function openAiProviderLabel(openai) {
  const preset = OPENAI_PRESETS.find((item) => item.id === openai.providerId && item.id !== 'custom');
  if (preset && (!openai.baseUrl || (preset === OPENCODE_GO_PRESET ? isOpenCodeGoBaseUrl(openai.baseUrl) : originOfUrl(preset.baseUrl) === originOfUrl(openai.baseUrl)))) {
    return preset.name;
  }
  try {
    return new URL(openai.baseUrl).hostname || OPENAI_FALLBACK_LABEL;
  } catch {
    return OPENAI_FALLBACK_LABEL;
  }
}

const CLI_TITLES = Object.freeze({ agy: 'Antigravity CLI', codex: 'Codex CLI' });

/** What a ready codex costs, from how its login status says it is signed in: an account has a quota, an API key is billed per use. Anything else is not guessed. */
const CODEX_BILLING = Object.freeze({ account: 'account', 'api-key': 'per-use' });

/**
 * How the model in use is reached and what it costs: the learner's API Key (billed per use), or a CLI on this computer (the quota of the account it
 * is signed in to; a codex signed in with an API key is billed per use, and one whose login is not known promises neither).
 * @param {DesktopConfig} config
 * @param {readonly ProbeResult[]} [providers] what discovery found, for how codex is signed in
 * @returns {ModelVia}
 */
export function modelViaOf(config, providers = []) {
  if (config.mode === 'agy') return { kind: 'cli', name: CLI_TITLES.agy, billing: 'account' };
  if (config.mode === 'codex') {
    const probe = providers.find((item) => item.id === 'codex' && item.status === 'ready');
    return { kind: 'cli', name: CLI_TITLES.codex, billing: CODEX_BILLING[probe?.authMethod] ?? 'unknown' };
  }
  return { kind: 'api', name: openAiProviderLabel(config.openai), billing: 'per-use' };
}

/**
 * Return the persisted reasoning effort that belongs to the active mode.
 * CLI modes (`agy`, `codex`) use their own `effort` field; `openai` uses top-level `reasoningEffort`.
 * @param {DesktopConfig | null | undefined} config
 * @returns {string}
 */
export function activeReasoningEffortOf(config) {
  if (!config || typeof config !== 'object') return '';
  if (config.mode === 'agy') return trimText(config.agy?.effort);
  if (config.mode === 'codex') return trimText(config.codex?.effort);
  return trimText(config.reasoningEffort);
}

/**
 * @param {'agy' | 'codex'} id
 * @param {AgyConfig | CodexConfig} cliConfig
 * @param {readonly ProbeResult[]} providers
 * @param {'en' | 'zh'} language
 * @returns {EffectiveModelState}
 */
function resolveEffectiveCli(id, cliConfig, providers, language) {
  const probe = providers.find((item) => item.id === id) || null;
  const ready = probe && probe.status !== 'ready' ? false : Boolean(cliConfig.executablePath) || probe?.status === 'ready';
  const reason = ready ? 'ok' : probe?.status === 'unauthenticated' ? 'no-credential' : 'no-route';
  return {
    ready,
    label: `${CLI_TITLES[id]} · ${cliConfig.model || (language === 'en' ? 'Default model' : '默认模型')}`,
    reason,
    provider: id,
    model: cliConfig.model || 'default',
    ...concurrencyPolicyForMode(id),
  };
}

/**
 * Resolve effective model readiness and concurrency policy (never returns 'unknown').
 * @param {DesktopConfig} config
 * @param {readonly ProbeResult[]} [providers]
 * @param {'en' | 'zh'} [language] Only localizes built-in display names. Route identifiers stay stable.
 * @returns {EffectiveModelState}
 */
export function resolveEffectiveModel(config, providers = [], language = 'zh') {
  if (config.mode === 'agy') return resolveEffectiveCli('agy', config.agy, providers, language);
  if (config.mode === 'codex') return resolveEffectiveCli('codex', config.codex, providers, language);

  const concurrency = concurrencyPolicyForMode('openai');
  const hasEndpoint = Boolean(config.openai.baseUrl && config.openai.model);
  if (!hasEndpoint) {
    return { ready: false, label: '', reason: 'no-route', provider: '', model: '', ...concurrency };
  }
  const provider = openAiProviderLabel(config.openai);
  const displayName = language === 'en' && provider === OPENAI_FALLBACK_LABEL ? 'OpenAI-compatible' : provider;
  const model = config.openai.model;
  const ready = Boolean(config.openai.apiKey);
  return {
    ready,
    label: `${displayName} · ${model}`,
    reason: ready ? 'ok' : 'no-credential',
    provider,
    model,
    ...concurrency,
  };
}
