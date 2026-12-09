// Keep the existing lesson entry point while each operation stays with its implementation.
export { detokenizeLesson, isHandsOnDrillBlock, primaryInteractiveSlide } from './lesson-data.js';
export { extractEmbeddedLesson, extractWorkshopLesson } from './lesson-import.js';
export { compileLessonCards, projectLessonSource } from './lesson-compile.js';
export {
  applyFirstPassCredit, highConfidenceTermsOf, matchHighConfidenceCards, resolveCompanionTargets,
  saveCompanionCatchupCard, syncLessonIntoState,
} from './lesson-state.js';
export { normalizeSandboxMathExpr, preRepairLessonSpec, preRepairLessonWithReport } from './lesson-repair.js';
