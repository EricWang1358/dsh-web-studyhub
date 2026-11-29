/* How many proofreading and translation windows of an audio import go out together: the range, and what the host allows of it. Its own module
   because 音频设置 draws the choices in the browser, where the pool itself (lib/audio-pool.js) cannot be loaded. */

import { capToHostConcurrency } from './generation-settings.js';

export const TEXT_CONCURRENCY = Object.freeze({ min: 1, max: 6, default: 3 });
/** Whether the proofreading and translation of these audio settings are written by the host's own model; Gemini text goes to Google and starts nothing here. */
export const textOnHostModel = settings => settings?.textProvider !== 'gemini';
/** The text concurrency these settings can really run at: what 音频设置 and the task console offer. `capOptions` is a cap the caller already holds
 * (the panel's `host.maxConcurrency`); without it, the one the host registered. */
export const textConcurrencyLimits = (settings, capOptions) => textOnHostModel(settings)
  ? { ...TEXT_CONCURRENCY, max: capToHostConcurrency(TEXT_CONCURRENCY.max, capOptions) } : TEXT_CONCURRENCY;
