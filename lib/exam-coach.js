/* Pure Exam Coach calibration, task-family versioning, sample exposure guard,
   three-layer evidence readout, and strict mock-paper composer (#853 / #847 / #852). */

export { COACH_SPEC_SCHEMA, DELAYED_RETENTION_MS, ANSWER_FORMATS, defaultFormatTradeoff, normalizeTaskFamily, computeFamilySubstantiveDigest, computeCoachSpecVersion, isFamilyCalibrated, detectCalibrationDefects, diagnoseChoiceAttempt, normalizeCoachSpec, projectCoachSpecForView } from "./exam-coach/spec.js";
export { analyzeAssessmentModes } from "./exam-coach/assessment-analysis.js";
export { saveCoachSpec, confirmCalibrationFamily } from "./exam-coach/calibration.js";
export { isNearDuplicateOfExposedSample, compileCoachGenerationRequest } from "./exam-coach/generation-request.js";
export { computeCoachEvidence } from "./exam-coach/evidence.js";
export { composeStrictMockPaper } from "./exam-coach/mock-paper.js";
export { NEAR_DUPLICATE_SIMILARITY, normalizeStemForComparison, stemSimilarity } from "./stem-similarity.js";
