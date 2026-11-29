import { loadAudio, CHUNK_SECONDS, MIN_PART_SECONDS } from "./audio-file.js";
import { GROQ_FILE_LIMIT } from "./groq.js";
import { SILICONFLOW_FILE_LIMIT } from "./siliconflow.js";
import { AUDIO_TIERS } from "./audio-providers.js";
import { hasTextModel, partSecondsOf, textModelProblem } from "./audio-settings.js";
import { resolveLiveProvider } from "./live-local.js";

/* The check before any effort (P44/P46): is a transcription provider configured, and can every chosen file be
   imported, in how many requests? It reads the files the way the import will (same format detection, same limits,
   same lossless split plan) but sends nothing anywhere and keeps no copy. */

export const TRANSCRIPTION_TIERS = AUDIO_TIERS;

/**
 * Which providers are configured and what that allows. `settings` are the effective audio settings (textProvider
 * already resolved from "auto"); `hostModel` says whether the DSH model can do the text steps; `liveLocal` ({ supported, ready }) is the
 * local live engine (lib/live-local-install.js), when the caller knows it.
 */
export function providerStatus(settings, { paidOnly = false, hostModel = false, liveLocal = null, liveLoopback = null } = {}) {
  const providers = Object.fromEntries(TRANSCRIPTION_TIERS.map((tier) => [tier, !!settings[`${tier}Key`]]));
  const usable = TRANSCRIPTION_TIERS.filter((tier) => providers[tier] && (!paidOnly || tier === "paid"));
  const reason = usable.length ? null : paidOnly && Object.values(providers).some(Boolean) ? "paid-missing" : "no-provider";
  const text = hasTextModel(settings, { paidOnly, hostModel });
  const textProblem = textModelProblem(settings, { paidOnly, hostModel });
  return { providers, transcription: usable.length > 0, first: usable[0] ?? null, reason, text, ...(textProblem ? { textProblem } : {}), textProvider: settings.textProvider,
    // 课堂实录 runs on Gemini Live or on the local engine (lib/live-local.js): which one, by the learner's choice (resolveLiveProvider).
    ...liveStatus(settings, liveLocal, liveLoopback) };
}

function liveStatus(settings, liveLocal, liveLoopback) {
  const { provider, reason } = resolveLiveProvider(settings, { localReady: !!liveLocal?.ready });
  return { live: !!provider, liveProvider: provider, ...(reason ? { liveReason: reason } : {}),
    liveChoice: settings.liveProvider || "auto",
    ...(liveLocal ? { liveLocal: { supported: !!liveLocal.supported, ready: !!liveLocal.ready } } : {}),
    ...(liveLoopback ? { liveLoopback: { supported: !!liveLoopback.supported, ready: !!liveLoopback.ready } } : {}) };
}

/** Requests one file is likely to take on the first provider: the one-hour parts, and the free services' size limits. */
function requestsFor(probe, first) {
  if (first !== "siliconflow" && first !== "groq") return probe.parts;
  const limit = (first === "siliconflow" ? SILICONFLOW_FILE_LIMIT : GROQ_FILE_LIMIT) * 0.95;
  // WAV is sent as 16 kHz mono (32 kB a second); other formats as they are.
  const bytes = probe.format === "wav" && probe.seconds ? probe.seconds * 32_000 : probe.bytes;
  return Math.max(probe.parts, Math.ceil(bytes / limit));
}

/**
 * One file's pre-flight: { name, format, bytes, seconds, parts, requests, warnings, blocked, issue }. `issue` is null,
 * { code: 'long-split', minutes, parts, requests } (it will be split losslessly: the learner confirms), or a blocking
 * { code, message } from the loader (AUDIO_CORRUPT, AUDIO_UNSPLITTABLE, AUDIO_TOO_LARGE, AUDIO_TOO_LONG, …).
 */
export async function probeAudioFile(path, { partSeconds, first = null, name } = {}) {
  try {
    const audio = await loadAudio({ path, partSeconds, measureOnly: true });
    const probe = { name: name || audio.filename, format: audio.ext.replace(/^\./, ""), bytes: audio.bytes, seconds: audio.seconds,
      parts: audio.parts, warnings: audio.warnings, blocked: false, issue: null };
    probe.requests = requestsFor(probe, first);
    if (probe.parts > 1) probe.issue = { code: "long-split", minutes: Math.round(probe.seconds / 60), parts: probe.parts, requests: probe.requests,
      partMinutes: Math.min(CHUNK_SECONDS, Math.max(MIN_PART_SECONDS, Number(partSeconds) || CHUNK_SECONDS)) / 60 };
    return probe;
  } catch (error) {
    return { name: name || String(path).replace(/^.*[\\/]/, ""), blocked: true, issue: { code: error.code || "AUDIO_UNREADABLE", message: String(error.message || error).slice(0, 400) } };
  }
}

/** The whole check: provider status plus every file, and the index of the first file that cannot be imported. */
export async function preflightAudio({ settings, files = [], paidOnly = false, hostModel = false, liveLocal = null, liveLoopback = null }) {
  const status = providerStatus(settings, { paidOnly, hostModel, liveLocal, liveLoopback });
  const partSeconds = partSecondsOf(settings), checked = [];
  for (const [index, file] of files.entries()) {
    checked.push({ index, ...(file.failure ? { name: file.name || "", blocked: true, issue: { code: "AUDIO_UNREADABLE", message: file.failure } }
      : await probeAudioFile(file.path, { partSeconds, first: status.first, name: file.name })) });
  }
  const blocked = checked.find((file) => file.blocked);
  return { ...status, files: checked, blockedBy: blocked ? blocked.index : null };
}
