/* The browser's document rows, source keys and unread visuals. */
export {
  canonicalSourceItemKey, countDocuments, countMaterials, documentSourceIds, groupSourcesByDocument, isLegacyExtraction,
  sourceFormat, sourceItemKey,
} from '../../contexts/materials/document-groups.js';
export { isFigurePlaceholder, normalizeVisuals } from '../../contexts/materials/unread-visuals.js';
export { checkTitle, displayTitle, MAX_TITLE_CHARS } from '../../document-title.js';
export { isLibraryListSource } from '../../exam-point-list.js';
export { aiDraftedCitedCardCount, isAiDraftedSource, isJsonCardSource, selfCitedCardCount } from '../../source-provenance.js';
