// @ts-check
/* Shared passage offsets and text identity used in the document reader. */
export { createLocator } from '../quote-locate.js';
export { passageKey } from '../selection-evidence.js';
export { needsTranslation, paragraphKey } from '../passage-translation.js';
export { ANNOTATION_LIMITS, passageKey as annotationPassageKey } from '../annotation.js';
export { joinPages, PAGE_EVIDENCE_MAX, PAGE_RANGE_EVIDENCE_MAX, PAGE_RANGE_MAX } from '../ask-prompt.js';

/** @typedef {import('../quote-locate.js').QuoteLocation} QuoteLocation */
/** @typedef {import('../selection-evidence.js').PassageIdentity} PassageIdentity */
