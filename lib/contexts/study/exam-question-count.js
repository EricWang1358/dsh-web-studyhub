/** How many questions one mock exam (the written exam, a review book's mock paper) holds: enough for a whole paper of 100 or more. */
export const EXAM_QUESTION_COUNT = Object.freeze({ min: 1, max: 200 });
export const isExamQuestionCount = (value) => Number.isInteger(value) && value >= EXAM_QUESTION_COUNT.min && value <= EXAM_QUESTION_COUNT.max;
