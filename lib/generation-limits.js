// Real assessment workers can exceed three minutes while checking evidence.
export const GENERATION_TIMEOUT_MS = 10 * 60 * 1000;

// One light call (陪学, 追问, picking outline nodes, a live correction) of a host: DSH's (lib/runtime/host-model.js) and the desktop's (its complete port).
/** What a model function declares about itself, which every wrapper of it must pass on: `streamsOutput: false`, a channel that writes nothing until
    its answer is whole (the desktop's Codex), so a call on it is never cut for silence. A wrapper that dropped it put the 3-minute cut back. */
export const modelDeclarations = model => (model?.streamsOutput === false ? { streamsOutput: false } : {});

export const LIGHT_TIMEOUT_MS = 90 * 1000;

/**
 * Whether a host sends a call's output cap (`maxTokens`) to the provider. A model that thinks first spends a small cap on thinking and is cut before its
 * first word (MAX_TOKENS, which is not asked again), so a light call keeps its cap only when the host turned thinking fully off; a correction, an assist
 * answer and a direct call that sized its own cap (gateway, audio) keep it. One rule for DSH (lib/runtime/host-model.js) and the desktop (its complete port).
 */
export const sendsOutputCap = ({ maxTokens, thinkingOff = false, correction = false, task, direct = false }) =>
  Boolean(maxTokens) && (thinkingOff || correction || task === 'assist' || direct);

// The one call that weighs the importance of a coverage run's sections (lib/section-weights.js); it falls back to length weights when it fails.
export const SECTION_WEIGHT_TIMEOUT_MS = 45 * 1000;

// How long a generation run that nobody continued stays on disk (generation-runs/): after that it is forgotten, not restored.
export const RUN_RECORD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// Execution time only: queue wait does not consume this budget.
export const GENERATION_JOB_TIMEOUT_MS = 20 * 60 * 1000;
