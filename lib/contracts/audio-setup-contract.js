// @ts-check
/* Browser settings and preflight for audio import and Live Class. */
export {
  AUDIO_EXTENSIONS, AUDIO_MIME, MAX_AUDIO_BYTES, MAX_SUBTITLE_BYTES, REQUEST_LIMIT_MINUTES, SUBTITLE_EXTENSIONS, SUBTITLE_TIMED_EXTENSIONS,
} from '../audio-formats.js';
export { AUDIO_PROVIDERS, AUDIO_TIERS, KEY_FIELDS, providerOf, providersFor } from '../audio-providers.js';
export { TEXT_CONCURRENCY, textLimitsUnder } from '../contexts/audio/text-concurrency.js';
export { NO_GEMINI_KEY, NO_HOST_MODEL, NO_TEXT_KEY } from '../contexts/audio/text-problems.js';
export { DEFAULT_LOCAL_MODEL, LOCAL_MODELS } from '../live-local-models.js';
