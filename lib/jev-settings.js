import { atomicUpdateJson, backupThenRecover, inspectJsonFile, parseJsonObject, retryDenied } from './atomic-json.js';
import { studyHomePath } from './runtime/dsh-home.js';
import { JEV_PROVIDER_IDS, JEV_PROVIDERS, isCustomEndpoint, isCustomModel, isJevProvider, isKeyEnvName, jevProvider, keyFromEnvironment } from './jev-providers.js';
import { JEV_REPLACE_SITES } from './jev-sites.js';
import { preserveUnknownKeys } from './contexts/system/preserve-unknown-keys.js';

/* EXPERIMENTAL. The learner's Jev provider, key and the switches of the experimental decision layer.

   Same rules as the audio keys (lib/audio-settings.js): the file lives in the DSH
   home (DSH_HOME when it is set), next to the shared board, never in the study library, which is exported, backed up and shown
   to the panel. The panel only ever gets whether a key is set and its last four characters (nothing at all of a key that comes
   from an environment variable).

   PROVIDERS (lib/jev-providers.js). `provider` is a preset id: TypeSafe's own API (the default, and what a file from before the
   presets means), or one of OpenCode Zen's two Jev models. The key is resolved in this order: a key pasted here (kept per service:
   `key` is TypeSafe's, as it always was, `opencodeKey` is OpenCode's) > the environment variable named by `keyEnv` (default per
   preset: JEV_API_KEY, or OPENCODE_GO_API_KEY_2 for the OpenCode ones) > JEV_API_KEY, for TypeSafe only (a TypeSafe key is never
   sent to OpenCode, and the other way round). A key that comes from a variable is read each time and NEVER written anywhere; only
   the variable's name is stored.

   Nothing is ever sent to Jev unless ALL of these hold (jevGate): the master switch is on, the feature's own switch is on, a key
   is set, and the learner has confirmed the privacy note for the CHOSEN provider (a confirmation belongs to one provider and one
   version of the note: TypeSafe's lives in `confirmedAt`/`noticeVersion` as before, the OpenCode presets' in `confirmations`).
   Everything is off until the learner turns it on. */

export const jevSettingsPath = () => studyHomePath('jev.json');

/** The experiments, in the order the settings list them. Each has its own switch. */
export const JEV_FEATURES = Object.freeze(['courseSuggest', 'preReview', 'outlineNoise', 'levelCheck']);
/** Raised whenever the text of the privacy note changes in substance, so an old confirmation stops counting. */
export const JEV_NOTICE_VERSION = 1;
export const JEV_THRESHOLD = Object.freeze({ default: 0.8, min: 0.5, max: 0.99 });

const KEY = /^[\w.+/=-]{16,4096}$/;
const SUPPORTED_JEV_VERSION = 1;
/** Where a pasted key is kept, by the service it belongs to. TypeSafe's stays in the field the previous version wrote. */
const KEY_FIELD = { typesafe: 'key', opencode: 'opencodeKey', custom: 'customKey' };
const keyField = provider => KEY_FIELD[provider.family];
const plainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

function safeUrlHost(value) {
  if (typeof value !== 'string' || !value) return '';
  try { return new URL(value).host; } catch { return ''; }
}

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

/** The stored confirmation of one provider's note: { at, version }. The custom endpoint's belongs to one ADDRESS (a new address is a new recipient). */
function confirmationOf(file, provider) {
  if (provider.id === 'typesafe') return { at: file.confirmedAt, version: file.noticeVersion };
  const entry = plainObject(file.confirmations) ? file.confirmations[provider.id] : undefined;
  if (!plainObject(entry)) return { at: undefined, version: undefined };
  if (provider.id === 'custom' && entry.endpoint !== (isCustomEndpoint(file.customEndpoint) ?? '')) return { at: undefined, version: undefined };
  return { at: entry.confirmedAt, version: entry.noticeVersion };
}
const confirmationValid = ({ at, version }) => typeof at === 'string' && !!at && version === JEV_NOTICE_VERSION;

function resolveJevSettings(file = {}) {
  const safeFile = plainObject(file) ? file : {};
  const provider = jevProvider(safeFile.provider), keyEnv = isKeyEnvName(safeFile.keyEnv) ? safeFile.keyEnv : '';
  const field = keyField(provider);
  const fromFile = typeof safeFile[field] === 'string' ? safeFile[field].trim() : '';
  const variable = keyFromEnvironment(provider.id, keyEnv);
  const fallback = !variable.key && provider.family === 'typesafe' ? String(process.env.JEV_API_KEY || '').trim() : '';
  const fromEnv = variable.key || fallback;
  const features = Object.fromEntries(JEV_FEATURES.map(feature => [feature, plainObject(safeFile.features) && safeFile.features[feature] === true]));
  const replace = Object.fromEntries(JEV_REPLACE_SITES.map(site => [site, plainObject(safeFile.replace) && safeFile.replace[site] === true]));
  const threshold = typeof safeFile.threshold === 'number' && Number.isFinite(safeFile.threshold) && safeFile.threshold >= JEV_THRESHOLD.min && safeFile.threshold <= JEV_THRESHOLD.max
    ? safeFile.threshold
    : JEV_THRESHOLD.default;
  const confirmation = confirmationOf(safeFile, provider), confirmed = confirmationValid(confirmation);
  const customEndpoint = isCustomEndpoint(safeFile.customEndpoint) ?? '', customModel = isCustomModel(safeFile.customModel) ? safeFile.customModel : '';
  return { provider: provider.id, keyEnv, keyEnvName: variable.name, keyEnvFound: variable.found, customEndpoint, customModel,
    key: fromFile || fromEnv, keySource: fromFile ? 'file' : fromEnv ? 'env' : '', keyFromVariable: !fromFile && fromEnv ? (variable.key ? variable.name : 'JEV_API_KEY') : '',
    enabled: safeFile.enabled === true, features, replace, threshold, confirmedAt: confirmed ? confirmation.at : '' };
}

/**
 * Inspect `jev.json` with explicit status (#1354 D11):
 * distinguishes `ok`, `missing`, `corrupt`, `unreadable`, and `unsupported-version` ([C38])
 * so callers never mistake a read/parse error for a fresh install.
 */
export async function readJevSettingsSafe() {
  const found = await inspectSettingsFile(jevSettingsPath(), SUPPORTED_JEV_VERSION);
  if (found.status === 'ok') return { status: 'ok', settings: resolveJevSettings(found.value) };
  return {
    status: found.status,
    settings: resolveJevSettings({}),
    ...(found.error ? { error: found.error instanceof Error ? found.error.message : String(found.error) } : {}),
  };
}

/** Effective settings, the key included. Never send this object to a panel, a model or a log. */
export async function readJevSettings() {
  return (await readJevSettingsSafe()).settings;
}

const hint = key => (key ? `••••${key.slice(-4)}` : '');

/** What the panel may see: the provider, whether a key is set and (for a pasted one) its last four characters, where an environment key
    comes from (the variable's NAME and whether it was found, never a character of its value), the confirmation, the switches. */
export function publicJevSettings(settings) {
  const provider = jevProvider(settings.provider), fromEnv = settings.keySource === 'env';
  return { provider: provider.id,
    providers: JEV_PROVIDER_IDS.map(id => ({ id, family: JEV_PROVIDERS[id].family, model: JEV_PROVIDERS[id].model, host: JEV_PROVIDERS[id].host, defaultKeyEnv: JEV_PROVIDERS[id].defaultKeyEnv })),
    key: { set: !!settings.key, hint: fromEnv ? '' : hint(settings.key), source: settings.keySource || '',
      envName: settings.keyFromVariable || settings.keyEnvName || provider.defaultKeyEnv, envFound: fromEnv || !!settings.keyEnvFound },
    keyEnv: settings.keyEnv || '', keyEnvDefault: provider.defaultKeyEnv,
    custom: { endpoint: settings.customEndpoint || '', model: settings.customModel || '', host: safeUrlHost(settings.customEndpoint) },
    confirmed: !!settings.confirmedAt, confirmedAt: settings.confirmedAt || '', noticeVersion: JEV_NOTICE_VERSION,
    enabled: settings.enabled, features: { ...settings.features }, replace: { ...settings.replace }, threshold: settings.threshold,
    docsUrl: provider.docsUrl, privacyUrl: provider.privacyUrl, settingsFile: jevSettingsPath() };
}

/**
 * Whether a call may be made now. `feature` is one of JEV_FEATURES (an extra-signal experiment), one of JEV_REPLACE_SITES (a model
 * decision the learner chose to have Jev answer instead; its switch is `settings.replace[site]`), or null for the key test (which needs
 * only a key and the confirmation). Resolves { ok: true } or { ok: false, reason } with a code from lib/jev-messages.js, checked in
 * this order: off (master switch), feature-off, no-key, not-confirmed.
 */
export function jevGate(settings, feature) {
  const site = JEV_REPLACE_SITES.includes(feature);
  if (feature !== null && !site && !JEV_FEATURES.includes(feature)) throw new Error('Unknown Jev feature');
  if (feature !== null) {
    if (!settings.enabled) return { ok: false, reason: 'off' };
    if (!(site ? settings.replace?.[feature] : settings.features[feature])) return { ok: false, reason: 'feature-off' };
  }
  if (settings.provider === 'custom' && !(settings.customEndpoint && settings.customModel)) return { ok: false, reason: 'no-endpoint' };
  if (!settings.key) return { ok: false, reason: 'no-key' };
  if (!settings.confirmedAt) return { ok: false, reason: 'not-confirmed' };
  return { ok: true };
}

const bool = (value, name) => { if (typeof value !== 'boolean') throw new Error(`${name} 必须是 true 或 false`); return value; };

/**
 * Change settings. `provider` is a preset id of lib/jev-providers.js; `keyEnv` the NAME of the environment variable that holds the key
 * ('' goes back to the preset's default). A key left out stays as it is, an empty string clears the pasted one, anything else
 * replaces it (for the service the chosen provider belongs to). `confirm: true` records (once) that the learner accepted the privacy
 * note of the chosen provider, `false` withdraws it. `enabled` is the master (kill) switch, `features` a partial map of the
 * individual switches, `threshold` the confidence needed to fill a suggestion in.
 */
export async function saveJevSettings(patch = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('设置必须是对象');
  const target = jevSettingsPath();
  const { value } = await atomicUpdateJson(target, (prev) => {
    const file = prev ?? {}, next = preserveUnknownKeys(prev, {});
    if (patch.provider !== undefined) {
      if (!isJevProvider(patch.provider)) throw new Error('Jev 服务商不认识，请从列表里选择');
      next.provider = patch.provider;
    }
    const provider = jevProvider(next.provider);
    if (patch.customEndpoint !== undefined) {
      const value = patch.customEndpoint === null ? '' : patch.customEndpoint;
      const normalised = value === '' ? '' : isCustomEndpoint(value);
      if (normalised === null) throw new Error('Jev 自定义端点的地址不能用：需要 https 地址（本机可用 http），不含用户名密码、查询参数或锚点');
      // A new address is a new recipient of the learner's text: the confirmation for the old one does not carry over.
      if (normalised !== (isCustomEndpoint(file.customEndpoint) ?? '')) {
        const rest = { ...(plainObject(next.confirmations) ? next.confirmations : {}) };
        delete rest.custom;
        next.confirmations = rest;
      }
      if (normalised) next.customEndpoint = normalised; else delete next.customEndpoint;
    }
    if (patch.customModel !== undefined) {
      const value = patch.customModel === null ? '' : patch.customModel;
      if (value !== '' && !isCustomModel(value)) throw new Error('Jev 自定义端点的模型名只能包含字母、数字和 . _ : / -');
      if (value) next.customModel = value; else delete next.customModel;
    }
    if (patch.keyEnv !== undefined) {
      if (patch.keyEnv === '' || patch.keyEnv === null) delete next.keyEnv;
      else if (isKeyEnvName(patch.keyEnv)) next.keyEnv = patch.keyEnv;
      else throw new Error('环境变量名只能包含字母、数字和下划线，且不能以数字开头');
    }
    if (patch.key !== undefined) {
      const field = keyField(provider);
      if (typeof patch.key !== 'string') throw new Error(provider.family === 'opencode' ? 'OpenCode 密钥格式不对，请重新复制 OpenCode 控制台里的完整密钥'
        : provider.family === 'custom' ? 'Jev 自定义端点的密钥格式不对，请重新复制完整密钥' : 'Jev 密钥格式不对，请重新复制 TypeSafe 控制台里的完整密钥');
      const value = patch.key.trim();
      if (value && !KEY.test(value)) throw new Error(provider.family === 'opencode' ? 'OpenCode 密钥格式不对，请重新复制 OpenCode 控制台里的完整密钥'
        : provider.family === 'custom' ? 'Jev 自定义端点的密钥格式不对，请重新复制完整密钥' : 'Jev 密钥格式不对，请重新复制 TypeSafe 控制台里的完整密钥');
      if (value) next[field] = value; else delete next[field];
    }
    if (patch.confirm !== undefined) {
      if (bool(patch.confirm, 'confirm')) {
        const current = confirmationOf(file, provider), at = (confirmationValid(current) && current.at) || new Date().toISOString();
        if (provider.id === 'typesafe') { next.confirmedAt = at; next.noticeVersion = JEV_NOTICE_VERSION; }
        else next.confirmations = { ...(plainObject(next.confirmations) ? next.confirmations : {}),
          [provider.id]: { confirmedAt: at, noticeVersion: JEV_NOTICE_VERSION, ...(provider.id === 'custom' ? { endpoint: isCustomEndpoint(next.customEndpoint) ?? '' } : {}) } };
      } else if (provider.id === 'typesafe') { delete next.confirmedAt; delete next.noticeVersion; }
      else {
        const rest = { ...(plainObject(next.confirmations) ? next.confirmations : {}) };
        delete rest[provider.id];
        next.confirmations = rest;
      }
    }
    if (patch.enabled !== undefined) next.enabled = bool(patch.enabled, 'enabled');
    if (patch.features !== undefined) {
      if (!patch.features || typeof patch.features !== 'object' || Array.isArray(patch.features)) throw new Error('features 必须是对象');
      const features = { ...(plainObject(file.features) ? file.features : {}) };
      for (const [name, value] of Object.entries(patch.features)) {
        if (!JEV_FEATURES.includes(name)) throw new Error('不认识的 Jev 实验功能');
        features[name] = bool(value, '功能开关');
      }
      next.features = features;
    }
    if (patch.replace !== undefined) {
      if (!patch.replace || typeof patch.replace !== 'object' || Array.isArray(patch.replace)) throw new Error('replace 必须是对象');
      const replace = { ...(plainObject(file.replace) ? file.replace : {}) };
      for (const [name, value] of Object.entries(patch.replace)) {
        if (!JEV_REPLACE_SITES.includes(name)) throw new Error('不认识的 Jev 替换项');
        replace[name] = bool(value, '功能开关');
      }
      next.replace = replace;
    }
    if (patch.threshold !== undefined) {
      if (typeof patch.threshold !== 'number' || !(patch.threshold >= JEV_THRESHOLD.min && patch.threshold <= JEV_THRESHOLD.max)) throw new Error('Jev 置信度阈值应是 0.5 到 0.99 之间的数字');
      next.threshold = patch.threshold;
    }
    if (plainObject(next.confirmations) && !Object.keys(next.confirmations).length) delete next.confirmations;
    return { version: SUPPORTED_JEV_VERSION, ...next };
  }, {
    parse: parseJsonObject,
    supported: SUPPORTED_JEV_VERSION,
    onCorrupt: backupThenRecover(target, {}, { mode: 0o600 }),
    space: 2,
    trailingNewline: true,
    mode: 0o600,
    sync: true,
  });
  return resolveJevSettings(value);
}
