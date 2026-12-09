import { objectSchema as object } from '../shared.js';
import { BUILD_DESCRIPTION } from './jobs/messages.js';

const text = { type: 'string' };

/** Contract of the 复习全书 build (generation.courseBook.*). */
export const courseBookJobSchemas = {
  'courseBook.build': { description: BUILD_DESCRIPTION,
    input: object({ course: text, language: { type: 'string', enum: ['zh', 'en'] }, papers: { type: 'array', items: text },
      coverage: { type: 'string', enum: ['brief', 'standard', 'full'] }, point: text, rebuildOutline: { type: 'boolean' }, confirm: { type: 'boolean' },
      sample: { type: 'string', enum: ['auto', 'confirm', 'skip', 'preview'] }, previewKey: text,
      cards: { type: 'boolean' }, estimate: { type: 'boolean' }, chapters: { type: 'array', items: text } }),
    output: object({ jobId: text, status: text, steps: { type: 'integer' }, alreadyRunning: { type: 'boolean' },
      points: { type: 'integer' }, pairs: { type: 'integer' }, calls: { type: 'integer' }, scale: object({}),
      previewKey: text, maxPoints: { type: 'integer' }, outline: object({}) }) },
};
