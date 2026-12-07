import { atomicUpdateJson, backupThenRecover, inspectJsonFile, parseJsonObject, retryDenied } from "./atomic-json.js";
import { studyHomePath } from "./runtime/dsh-home.js";
import { GROQ_TEXT_MODEL, GROQ_TRANSCRIBE_MODEL } from "./groq.js";
import { SILICONFLOW_TRANSCRIBE_MODEL } from "./siliconflow.js";
import { LIVE_TRANSLATE_MODEL, TEXT_MODEL, TRANSCRIBE_MODEL } from "./gemini.js";
import { LIVE_MODEL } from "./live-protocol.js";
import { AUDIO_PROVIDERS, KEY_FIELDS } from "./audio-providers.js";
import { TEXT_CONCURRENCY, TRANSCRIBE_CONCURRENCY, clampCount } from "./audio-pool.js";
import { EFFORT_PREFERENCES } from "./model-effort.js";
import { REQUEST_LIMIT_MINUTES } from "./audio-formats.js";
import { DEFAULT_LOCAL_MODEL, localModelOf } from './live-local-models.js';
import { NO_GEMINI_KEY, NO_HOST_MODEL, NO_TEXT_KEY } from "./contexts/audio/text-problems.js";
import { preserveUnknownKeys } from './contexts/system/preserve-unknown-keys.js';

/* Audio settings live in the user's DSH home, next to the shared board, not in
   the study library: the library is exported, backed up and shown to the
   panel, and an API key must appear in none of those. Environment variables
   (the provider's `envVar` in audio-providers.js) fill in a key the file lacks. */

/** Where the keys really live: the DSH user directory (DSH_HOME when it is set). */
export const audioSettingsPath = () => studyHomePath("audio.json");
const settingsPath = audioSettingsPath;
/** The keys, one per transcription provider, in the order requests try them. */
export { KEY_FIELDS };

export const AUDIO_DEFAULTS = Object.freeze({
  ...Object.fromEntries(KEY_FIELDS.map((field) => [field, ""])),
  groqTranscribeModel: GROQ_TRANSCRIBE_MODEL, groqTextModel: GROQ_TEXT_MODEL, siliconflowTranscribeModel: SILICONFLOW_TRANSCRIBE_MODEL,
  transcribeModel: TRANSCRIBE_MODEL, textModel: TEXT_MODEL, liveModel: LIVE_MODEL, liveTranslateModel: LIVE_TRANSLATE_MODEL,
  // "auto": the conversation model when there is one, Gemini otherwise. Only transcription needs Gemini.
  textProvider: "auto", mode: "SMART", languageCodes: [], partMinutes: REQUEST_LIMIT_MINUTES,
  // 课堂实录's engine (lib/live-local.js resolveLiveProvider): "auto" keeps Gemini when a key is set and uses the local engine only without one;
  // "local" and "gemini" are kept as chosen and never swapped for the other.
  liveProvider: "auto",
  liveLocalModel: DEFAULT_LOCAL_MODEL,
  // 断句停顿: how long a pause ends a sentence in 课堂实录 (LIVE_PAUSE below); read when a class starts or is resumed.
  liveSentencePause: "standard",
  liveCorrectionReasoning: 'low',
  // How many transcription requests run at once (the provider's rate limit and free quota decide how many make sense),
  // and how many proofread/translate windows run at once on the text model (they are limited separately).
  transcribeConcurrency: TRANSCRIBE_CONCURRENCY.default, textConcurrency: TEXT_CONCURRENCY.default,
  proofreadReasoning: 'low', translateReasoning: 'low', dailyLimits: {},
  // The add-recording form starts with 「只用付费密钥」 ticked or not (the form still sends its own choice with every import).
  paidOnlyByDefault: false,
});
export { TEXT_CONCURRENCY, TRANSCRIBE_CONCURRENCY };
/** 断句停顿, one decision for both live engines: idleFlushMs is how long without new text ends a sentence on Gemini (LiveSession, lib/live.js), minSilenceSec
    how long a silence ends an utterance on the local engine (the VAD in lib/live-local-worker.mjs). 'standard' is what both did before the setting existed. */
export const LIVE_PAUSE = Object.freeze({
  short: Object.freeze({ idleFlushMs: 700, minSilenceSec: 0.25 }),
  standard: Object.freeze({ idleFlushMs: 1500, minSilenceSec: 0.5 }),
  long: Object.freeze({ idleFlushMs: 2500, minSilenceSec: 0.8 }),
});
/** The row of LIVE_PAUSE for these settings; a value that is missing or unknown means standard. */
export const livePauseOf = (settings) => LIVE_PAUSE[settings?.liveSentencePause] || LIVE_PAUSE.standard;
const validPartMinutes = (value) =>
  typeof value === "number" && Number.isInteger(value) && value >= 5 && value <= REQUEST_LIMIT_MINUTES
    ? value
    : AUDIO_DEFAULTS.partMinutes;

/** Seconds of audio one transcription request covers: the learner's part length, or the default. A value saved before
    the limit came down to 45 minutes (#408), such as 59, is lowered to the request limit. */
export const partSecondsOf = (settings) => validPartMinutes(settings?.partMinutes) * 60;

// AI Studio auth keys can contain dots and exceed the legacy key length.
// Check only token-shaped input here; Google determines whether a key is valid.
const KEY = /^[\w.+/=-]{20,4096}$/, MODEL = /^[\w.-]{2,80}$/, GROQ_MODEL = /^[\w./-]{2,80}$/, LANGUAGE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const SUPPORTED_AUDIO_VERSION = 1;
// The old `audioConcurrency` (forced to 1) is intentionally dropped; unknown future keys survive safely.
const AUDIO_DROPPED_KEYS = new Set(["audioConcurrency"]);

async function inspectSettingsFile(file, supported) {
  try {
    return await retryDenied(async () => {
      const found = await inspectJsonFile(file, { supported });
      if (found.status === "unreadable" && found.error) throw found.error;
      return found;
    });
  } catch (error) {
    return { status: "unreadable", error };
  }
}

function resolveAudioSettings(file = {}) {
  const safeFile = file && typeof file === "object" && !Array.isArray(file) ? file : {};
  const merged = { ...AUDIO_DEFAULTS, ...preserveUnknownKeys(safeFile, {}, AUDIO_DROPPED_KEYS) };
  merged.transcribeConcurrency = clampCount(safeFile.transcribeConcurrency, TRANSCRIBE_CONCURRENCY);
  merged.textConcurrency = clampCount(safeFile.textConcurrency, TEXT_CONCURRENCY);
  merged.partMinutes = validPartMinutes(safeFile.partMinutes);
  for (const { keyField, envVar } of AUDIO_PROVIDERS) {
    const fromFile = typeof safeFile[keyField] === "string" ? safeFile[keyField].trim() : "";
    const fromEnv = typeof process.env[envVar] === "string" ? process.env[envVar].trim() : "";
    merged[keyField] = fromFile || fromEnv;
  }
  return merged;
}

/**
 * Inspect `audio.json` with explicit status (#1354 D11):
 * distinguishes `ok`, `missing`, `corrupt`, `unreadable`, and `unsupported-version` ([C38])
 * so callers never mistake a read/parse error for a fresh install.
 */
export async function readAudioSettingsSafe() {
  const found = await inspectSettingsFile(settingsPath(), SUPPORTED_AUDIO_VERSION);
  if (found.status === "ok") return { status: "ok", settings: resolveAudioSettings(found.value) };
  return {
    status: found.status,
    settings: resolveAudioSettings({}),
    ...(found.error ? { error: found.error instanceof Error ? found.error.message : String(found.error) } : {}),
  };
}

/** Effective settings, keys included. Never send this object to a panel or a model. */
export async function readAudioSettings() {
  return (await readAudioSettingsSafe()).settings;
}
const hint = (key) => (key ? `••••${key.slice(-4)}` : "");
/** What the panel may see: whether each key is set and its last four characters, and where the file is. */
export function publicAudioSettings(settings) {
  const shown = (key) => ({ set: !!key, hint: hint(key) }), rest = { ...settings };
  for (const field of KEY_FIELDS) delete rest[field];
  return { ...rest, ...Object.fromEntries(KEY_FIELDS.map((field) => [field, shown(settings[field])])), settingsFile: settingsPath() };
}
/* Learner-facing reasons, in plain words: no environment variables, no field names. */
export const NO_TRANSCRIPTION_KEY = "还没有配置转写服务：请在「设置 › 资料解析与检索扩展 › 音频转写」里填一个密钥（推荐硅基流动：免费、国内直连）。不要把密钥贴到对话里";
export { NO_GEMINI_KEY, NO_HOST_MODEL, NO_TEXT_KEY };
export const NO_PAID_KEY = "选择了只用付费密钥，但还没有配置付费密钥";
/** Whether a request skips free-tier keys: an explicit boolean wins, otherwise live settings.paidOnlyByDefault. */
export const effectivePaidOnly = (requested, settings) => typeof requested === 'boolean' ? requested : settings?.paidOnlyByDefault === true;
/** Why a request limited to paid keys cannot run its text step (NO_PAID_KEY), or null. The DSH model is not a Gemini key: with it chosen no paid key is needed. */
export const paidKeyProblem = (settings, { paidOnly = false } = {}) => paidOnly === true && settings.textProvider !== 'host' && !settings.paidKey ? NO_PAID_KEY : null;
/** Whether any transcription provider has a key (respecting "paid only"). */
export const hasTranscriptionKey = (settings, { paidOnly = false } = {}) =>
  paidOnly ? !!settings.paidKey : KEY_FIELDS.some((field) => !!settings[field]);
/** Which text provider an import will actually use: "auto" picks the conversation model when available, Gemini otherwise. */
export function effectiveTextProvider(settings, { hostModel = false } = {}) {
  const chosen = settings?.textProvider || "auto";
  return chosen === "auto" ? (hostModel ? "host" : "gemini") : chosen;
}
/** Whether proofreading and translation have a usable model or key (single source of truth for preflight and import admission). */
export function hasTextModel(settings, { paidOnly = false, hostModel = false } = {}) {
  const provider = effectiveTextProvider(settings, { hostModel });
  if (provider === "host") return !!hostModel;
  return paidOnly ? !!settings?.paidKey : !!(settings?.freeKey || settings?.paidKey || settings?.groqKey);
}
/** Plain-language reason why proofreading and translation cannot run, or null when ready. */
export function textModelProblem(settings, { paidOnly = false, hostModel = false } = {}) {
  if (hasTextModel(settings, { paidOnly, hostModel })) return null;
  const provider = effectiveTextProvider(settings, { hostModel });
  if (provider === "host") return NO_HOST_MODEL;
  if (paidOnly && !settings?.paidKey) return NO_PAID_KEY;
  return settings?.siliconflowKey ? NO_TEXT_KEY : NO_GEMINI_KEY;
}
/** Refuse, in the learner's words, settings an import cannot run with. Every import path checks here. */
export function assertImportSettings(settings, { paidOnly = false, hostModel = false } = {}) {
  if (!hasTranscriptionKey(settings)) throw new Error(NO_TRANSCRIPTION_KEY);
  if (paidOnly && !settings.paidKey) throw new Error(NO_PAID_KEY);
  const problem = textModelProblem(settings, { paidOnly, hostModel });
  if (problem) throw new Error(problem);
  return settings;
}
/**
 * Change settings. A key left out (or undefined) stays as it is, an empty
 * string clears it, anything else replaces it.
 */
export async function saveAudioSettings(patch = {}) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("设置必须是对象");
  const target = settingsPath();
  const { value } = await atomicUpdateJson(target, (prev) => {
    const next = preserveUnknownKeys(prev, {}, AUDIO_DROPPED_KEYS);
    if (patch.textConcurrency !== undefined) {
      if (clampCount(patch.textConcurrency, { ...TEXT_CONCURRENCY, default: NaN }) !== patch.textConcurrency) throw new Error(`校对与翻译的并发数应是 ${TEXT_CONCURRENCY.min} 到 ${TEXT_CONCURRENCY.max} 的整数`);
      next.textConcurrency = patch.textConcurrency;
    }
    if (patch.transcribeConcurrency !== undefined) {
      if (clampCount(patch.transcribeConcurrency, { ...TRANSCRIBE_CONCURRENCY, default: NaN }) !== patch.transcribeConcurrency) throw new Error(`转写的并发数应是 ${TRANSCRIBE_CONCURRENCY.min} 到 ${TRANSCRIBE_CONCURRENCY.max} 的整数`);
      next.transcribeConcurrency = patch.transcribeConcurrency;
    }
    if (patch.paidOnlyByDefault !== undefined) {
      if (typeof patch.paidOnlyByDefault !== 'boolean') throw new Error('默认只用付费密钥应为 true 或 false');
      next.paidOnlyByDefault = patch.paidOnlyByDefault;
    }
    for (const field of ['proofreadReasoning', 'translateReasoning']) {
      if (patch[field] === undefined) continue;
      if (!EFFORT_PREFERENCES.includes(patch[field])) throw new Error('推理强度应为 default、lowest、low、medium、high 或 highest');
      next[field] = patch[field];
    }
    if (patch.dailyLimits !== undefined) {
      if (!patch.dailyLimits || typeof patch.dailyLimits !== 'object' || Array.isArray(patch.dailyLimits)) throw new Error('每日额度应为模型与请求数的对应表');
      const limits = {};
      for (const [model, limit] of Object.entries(patch.dailyLimits)) {
        if (!MODEL.test(model) || !Number.isInteger(limit) || limit < 0 || limit > 1000000000) throw new Error('每日额度应为有效模型及非负整数');
        if (limit) limits[model] = limit;
      }
      next.dailyLimits = limits;
    }
    for (const field of KEY_FIELDS) {
      if (patch[field] === undefined) continue;
      if (typeof patch[field] !== "string") throw new Error("API 密钥格式不对，请重新复制服务商页面里的完整密钥");
      const value = patch[field].trim();
      if (value && !KEY.test(value)) throw new Error("API 密钥格式不对，请重新复制服务商页面里的完整密钥");
      if (value) next[field] = value; else delete next[field];
    }
    for (const field of ["transcribeModel", "textModel", "liveModel", "liveTranslateModel"]) {
      if (patch[field] === undefined) continue;
      const value = String(patch[field]).trim();
      if (value && !MODEL.test(value)) throw new Error("模型名称只能包含字母、数字、点、下划线和连字符");
      if (value) next[field] = value; else delete next[field];
    }
    for (const field of ["groqTranscribeModel", "groqTextModel", "siliconflowTranscribeModel"]) {
      if (patch[field] === undefined) continue;
      const value = String(patch[field]).trim();
      if (value && !GROQ_MODEL.test(value)) throw new Error(field.startsWith("groq") ? "Groq 模型名称只能包含字母、数字、点、下划线、连字符和斜杠" : "模型名称只能包含字母、数字、点、下划线、连字符和斜杠");
      if (value) next[field] = value; else delete next[field];
    }
    if (patch.textProvider !== undefined) {
      if (!["auto", "gemini", "host"].includes(patch.textProvider)) throw new Error("textProvider 只能是 auto、gemini 或 host");
      next.textProvider = patch.textProvider;
    }
    if (patch.liveProvider !== undefined) {
      if (!["auto", "local", "gemini"].includes(patch.liveProvider)) throw new Error("liveProvider 只能是 auto、local 或 gemini");
      next.liveProvider = patch.liveProvider;
    }
    if (patch.liveSentencePause !== undefined) {
      if (!Object.keys(LIVE_PAUSE).includes(patch.liveSentencePause)) throw new Error("liveSentencePause 只能是 short、standard 或 long");
      next.liveSentencePause = patch.liveSentencePause;
    }
    if (patch.liveLocalModel !== undefined) {
      next.liveLocalModel = localModelOf(patch.liveLocalModel).id;
    }
    if (patch.liveCorrectionReasoning !== undefined) {
      if (!EFFORT_PREFERENCES.includes(patch.liveCorrectionReasoning)) throw new Error('推理强度应为 default、lowest、low、medium、high 或 highest');
      next.liveCorrectionReasoning = patch.liveCorrectionReasoning;
    }
    if (patch.mode !== undefined) {
      if (!["SMART", "VERBATIM"].includes(patch.mode)) throw new Error("mode 只能是 SMART 或 VERBATIM");
      next.mode = patch.mode;
    }
    if (patch.partMinutes !== undefined) {
      const minutes = Number(patch.partMinutes);
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > REQUEST_LIMIT_MINUTES) throw new Error(`每次请求最长的分钟数应是 5 到 ${REQUEST_LIMIT_MINUTES} 的整数`);
      next.partMinutes = minutes;
    }
    if (patch.languageCodes !== undefined) {
      const codes = Array.isArray(patch.languageCodes) ? patch.languageCodes.map((c) => String(c).trim()).filter(Boolean) : null;
      if (!codes || codes.length > 5 || codes.some((c) => !LANGUAGE.test(c))) throw new Error("languageCodes 应是至多 5 个语言代码，例如 [\"en-US\"]");
      next.languageCodes = codes;
    }
    return { version: SUPPORTED_AUDIO_VERSION, ...next };
  }, {
    parse: parseJsonObject,
    supported: SUPPORTED_AUDIO_VERSION,
    onCorrupt: backupThenRecover(target, {}, { mode: 0o600 }),
    space: 2,
    trailingNewline: true,
    mode: 0o600,
    sync: true,
  });
  return resolveAudioSettings(value);
}
