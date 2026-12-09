// @ts-check
/* Exam Prep's defaults, exam point lists and sample-paper choices for the course. */
export { PAPER_WORDS, silentPaper, suggestRoles } from '../exam-prep-roles.js';
export { EXAM_PREP_DEFAULTS, EXAM_PREP_LIMITS, checkPaperWord, resolveExamPrepSettings } from '../exam-prep-settings.js';
export { isExamPointListSource, isExamPointPlace, TIER_LABEL } from '../exam-point-list.js';
export { coursePaperDocuments } from '../contexts/generation/paper-selection.js';

/** @typedef {import('../exam-prep-roles.js').ExamPrepMaterial} ExamPrepMaterial */
/** @typedef {import('../exam-prep-roles.js').ExamPrepRoleOptions} ExamPrepRoleOptions */
/** @typedef {import('../exam-prep-roles.js').ExamPrepSuggestion} ExamPrepSuggestion */
