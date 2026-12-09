import { objectSchema as object } from '../shared.js';
import { AI_DESCRIPTION } from './jobs/messages.js';

const text = { type: 'string' }, boolean = { type: 'boolean' };

/** Contract of the 复习全书's 弄懂 / 加一段 task (generation.courseBook.explain). */
export const courseBookAiJobSchemas = {
  'courseBook.explain': { description: AI_DESCRIPTION,
    input: object({
      course: text, heading: text, words: text, instruction: text,
      mode: { type: 'string', enum: ['explain', 'write', 'here', 'follow'] },
      after: text, replace: text, preview: boolean, language: { type: 'string', enum: ['zh', 'en'] },
    }),
    output: object({ jobId: text, status: text, blockId: text }) },
  'courseBook.explanation': {
    description: 'Read a temporary review-book explanation or explicitly save it by job ID, using the existing answer without calling a model.',
    input: object({ jobId: text, save: boolean }, { required: ['jobId'] }),
    output: object({ status: text, body: text, error: text }),
  },
};
