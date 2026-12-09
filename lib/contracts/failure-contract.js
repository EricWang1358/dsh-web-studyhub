// @ts-check
/* Read-only diagnostics shared by task status, action errors and copied reports. */
export { classifyFailure, shortCauseOf, THIN_CHARS } from '../generation-failure.js';
export { AGY_INVALID_MODEL_SELECTION, modelFailureDiagnostic } from '../model-retry.js';
export { plainReason, redactSecrets } from '../plain-reason.js';

/** @typedef {import('../model-retry.js').ModelFailureDiagnostic} ModelFailureDiagnostic */
