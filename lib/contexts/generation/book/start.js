import { id } from '../../../util.js';
import { readAudioSettings } from '../../../audio-settings.js';
import { planBook } from './plan.js';
import { SAMPLE_SIZE } from './constants.js';
import { COURSE_BOOK_KIND } from './jobs/course-book-build.js';
import { COURSE_OUTLINE_KIND } from '../outline/jobs/course-outline-build.js';
import { REFUSALS as OUTLINE_REFUSALS } from '../outline/jobs/messages.js';
import { REFUSALS, jobTitle } from './jobs/messages.js';
import { learnerTextPoints } from '../../../course-book-files.js';
import { currentCourseOutline } from '../../../course-outline-book.js';
import { bookWork } from './work.js';
import { workArgs } from './jobs/stages.js';
import { cardPassOf, cardPassSize } from './jobs/card-stage.js';
import { bookScale, partScale } from './scale.js';
import { estimateOutline } from '../outline/estimate.js';

const refuse = (code, language) => Object.assign(new Error(REFUSALS[code](language)), { code });

/**
 * `generation.courseBook.build`: check the request (stage 0: no model, nothing started when it refuses) and hand it to the unified runtime as one Job.
 * No estimate before it starts: a big build writes a sample first and shows the scale of the rest from what that really used (book/sample.js, #710); the
 * task page shows what it used, as every task does. One build per course at a time: a second start answers with the
 * running one; while the course's outline is being organised by its own task, the book waits for it (refused). `ports.read()` is the library as this
 * context reads it; `ports.materials(action, payload)` is the materials context; `ports.runtime` is `{ jobs, sharedQuota }`.
 */
export function createCourseBookJobs(ports) {
  const { runtime, read, materials, work, activeJob } = ports;
  async function build(args = {}, request = {}) {
    const requestedLanguage = ['en', 'zh'].includes(args.language) ? args.language : request.language;
    const language = requestedLanguage === 'en' ? 'en' : 'zh';
    if (!runtime?.jobs) throw refuse('executor-unavailable', language);
    // The parallel calls run at the learner's text concurrency (the setting the audio pipeline's text steps use).
    const concurrency = (await readAudioSettings().catch(() => null))?.textConcurrency;
    const state = await read();
    const plan = planBook(state, { ...args, language, concurrency });
    // The points as a build on the outline as it is would plan them (no call): what the card pass and the scale of a build are sized by.
    const planned = only => bookWork({ ...workArgs(plan, plan.inventory.previous?.courseInventory ?? null, only), outline: plan.outline });
    // 补术语卡 (`cards: true`, #710 S6): its size is known before any call (`estimate: true` asks only that); with nothing to card no task starts.
    if (plan.cardsOnly) {
      const items = planned().items, size = cardPassSize(cardPassOf(items, plan), items, plan);
      if (args.estimate === true || !size.calls) return { status: args.estimate === true ? 'estimate' : 'nothing', ...size };
    }
    // The scale of a build (of the picked chapters, #708) before it starts; none while the outline is still to organise (its points are not known yet); a build
    // by chapters that adds some (深度定制 S2) is scaled from their pages: their inventory exactly, their points roughly.
    if (args.estimate === true && plan.sample?.preview) {
      const answer = { status: 'estimate', previewKey: plan.planKey, maxPoints: SAMPLE_SIZE };
      if (plan.mode === 'full' || plan.mode === 'papers') {
        return { ...answer, outline: { estimate: estimateOutline({ ...plan.outlinePlan, inventory: plan.inventory }), steps: plan.steps } };
      }
      if (plan.mode === 'part') return { ...answer, outline: { estimate: { calls: plan.inventory.calls.length }, steps: plan.steps } };
      const pick = plan.sample.pick;
      return { ...answer, scale: bookScale(plan, pick ? planned(new Set([pick.typical, pick.heavy])) : planned()) };
    }
    if (args.estimate === true) {
      return { status: 'estimate', ...(plan.mode === 'full' ? {} : { scale: plan.mode === 'part' ? partScale(plan) : bookScale(plan, planned()) }) };
    }
    if (plan.sample?.preview && args.previewKey !== plan.planKey) throw refuse('course-book-preview-changed', language);
    if (runtime.sharedQuota) throw refuse('capability-unverified', language);
    const active = kind => [...work.jobs.values()].find(job => job.type === kind && activeJob(job) && job.contract?.detail?.course === plan.course);
    const running = active(COURSE_BOOK_KIND);
    if (running) return { jobId: running.id, status: running.status, alreadyRunning: true };
    if (active(COURSE_OUTLINE_KIND)) throw refuse('course-book-outline-running', language);
    // Asked to organise the outline again (`rebuildOutline`) over the learner's own text: the same question as the outline build's (#461). The rebuild this
    // task makes by itself (the materials changed, or the outline is the quick one from the names) is not asked: the text follows its pages
    // (lib/course-book-remap.js), and a note no new point holds enough of waits in 未归位; a material cut into parts follows into its biggest part, whatever it is called.
    const own = args.rebuildOutline === true && args.confirm !== true && plan.mode === 'full' ? learnerTextPoints(state, plan.course) : [];
    if (own.length) throw Object.assign(new Error(OUTLINE_REFUSALS['course-outline-book-confirm'](language, own)), { code: 'course-outline-book-confirm' });
    const input = { runId: id(), title: jobTitle(language, plan.course), language, scopeHash: plan.scopeHash, course: plan.course,
      ...(plan.previous ? { supersedes: plan.previous.id } : {}) };
    const bindings = { courseBook: { plan, kept: { results: new Map(), planKey: null },
      // This Job's own model calls, as the 任务 console holds them: a sample scales the rest from what it really used (book/estimate.js).
      calls: () => work.jobs.get(`course-book-${input.runId}`)?.contract?.calls ?? [],
      // What the plan rests on: a stop, a pause or a retry can outlive it (放弃这次整理, #461), and saving then would leave notes on an outline that is not current.
      outlineMoved: async () => (currentCourseOutline((await read()).sources, plan.course)?.id ?? null) !== (plan.outline?.id ?? null),
      // The creation time is written here (the records themselves are deterministic); what they replace is archived in the same write, and only then.
      ingest: async (records, archive) => {
        const createdAt = new Date().toISOString();
        await materials('materials.sources.ingest', { sources: records.map(record => ({ ...record, createdAt })), ...(archive.length ? { archive } : {}) }, request);
      },
      // The inventory is written as soon as it is read (the one it replaces is removed: it is a cache).
      saveInventory: async (record, replaces) => {
        await materials('materials.sources.ingest', { sources: [{ ...record, createdAt: new Date().toISOString() }], ...(replaces ? { archive: [replaces] } : {}) }, request);
      } } };
    try {
      const started = await runtime.jobs.submit(COURSE_BOOK_KIND, input, {}, bindings);
      return { jobId: started.runtime.legacyId, status: 'running', steps: plan.steps };
    } catch (error) {
      if (REFUSALS[error?.code]) throw refuse(error.code, language);
      throw OUTLINE_REFUSALS[error?.code] ? Object.assign(new Error(OUTLINE_REFUSALS[error.code](language)), { code: error.code }) : error;
    }
  }
  return { 'generation.courseBook.build': build };
}
