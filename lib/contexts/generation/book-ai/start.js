import { id } from '../../../util.js';
import { planAi } from './plan.js';
import { COURSE_BOOK_AI_KIND } from './jobs/course-book-ai.js';
import { REFUSALS } from './jobs/messages.js';

// Keep the checked answer with its live job without adding the text to job snapshots or archives.
const previews = new WeakMap();

const refuse = (code, language) => Object.assign(new Error(REFUSALS[code](language)), { code });

/**
 * `generation.courseBook.explain`: check the request (no model, nothing started when it refuses) and hand it to the unified runtime as one Job, visible in the
 * task console. Preview jobs expose their checked answer through `generation.courseBook.explanation`. An explicit save sends that block to the same
 * materials writer as a writing job. The language is the request's.
 */
export function createCourseBookAiJobs(ports) {
  const { runtime, read, materials, jobs } = ports;
  async function explanation({ jobId, save } = {}, request = {}) {
    const language = request.language === 'en' ? 'en' : 'zh';
    if (!runtime?.jobs) throw refuse('executor-unavailable', language);
    const job = jobs.get(jobId), result = job && previews.get(job);
    if (!result) throw refuse('course-book-ai-answer-unavailable', language);
    // The scoped status check authorizes this live job and reads its official outcome.
    const { status, error } = runtime.jobs.status(jobId);
    if (status !== 'complete') return { status, ...(error?.message ? { error: error.message } : {}) };
    if (!result.block) throw refuse('course-book-ai-answer-unavailable', language);
    if (save !== true) return { status, body: result.block.body };
    if (!result.saved) {
      await materials('materials.book.aiWrite', { ...result.block, keep: true }, request);
      result.saved = true;
    }
    return { status: 'saved' };
  }
  async function explain(args = {}, request = {}) {
    const language = args.language === 'en' || request.language === 'en' ? 'en' : 'zh';
    if (!runtime?.jobs) throw refuse('executor-unavailable', language);
    const plan = planAi(await read(), { ...args, language });
    if (runtime.sharedQuota) throw refuse('capability-unverified', language);
    const blockId = args.replace || `ai${id().replace(/[^0-9a-z]/gi, '').slice(0, 12)}`;
    const input = { runId: id(), blockId, title: plan.title, language, course: plan.course, heading: plan.leaf.hid, mode: plan.mode, scopeHash: plan.key };
    const result = { block: null };
    const bindings = { courseBookAi: { plan, kept: { results: new Map() },
      keepPreview: block => { result.block = block; },
      write: block => materials('materials.book.aiWrite', block, request) } };
    try {
      const started = await runtime.jobs.submit(COURSE_BOOK_AI_KIND, input, {}, bindings);
      const jobId = started.runtime.legacyId;
      if (plan.preview) previews.set(jobs.get(jobId), result);
      return { jobId, status: 'running', blockId };
    } catch (error) {
      if (REFUSALS[error?.code]) throw refuse(error.code, language);
      throw error;
    }
  }
  return { 'generation.courseBook.explain': explain, 'generation.courseBook.explanation': explanation };
}
