/* 「校对与翻译的并行数」: the limits of the setting, and how a host's cap on parallel model calls narrows them. It imports nothing: the settings
   page loads it in the browser, and lib/audio-pool.js (which the browser cannot load) asks it for the job controls. */

export const TEXT_CONCURRENCY = Object.freeze({ min: 1, max: 6, default: 3 });

/** Whether the proofreading and translation of these audio settings are written by the host's own model; Gemini text goes to Google and starts nothing here. */
export const textOnHostModel = settings => settings?.textProvider !== 'gemini';

/** The text concurrency these settings can really run at on a host that runs at most `hostMax` model calls together (no positive whole number: no cap). */
export const textLimitsUnder = (settings, hostMax) => textOnHostModel(settings) && Number.isInteger(hostMax) && hostMax >= TEXT_CONCURRENCY.min
  ? { ...TEXT_CONCURRENCY, max: Math.min(TEXT_CONCURRENCY.max, hostMax) } : TEXT_CONCURRENCY;
