import { makeAsk } from '../../blueprint/jobs/ask.js';
import { OUTLINE_FIELDS, freshState, presentOutline } from './outline-view.js';
import { OUTLINE_JOB_TITLE } from './messages.js';
import { mapStage, paperStage, reduceStage, refuseMovedOutline, saveStage } from './stages.js';
import { inventoryOutlineStage } from './inventory-stages.js';
import { createParallel } from '../../inventory/parallel.js';
import { inventoryStage } from '../../inventory/stage.js';
import { createVisionControl } from '../../jobs/gateway-model.js';

export const COURSE_OUTLINE_KIND = 'course-outline-build';
/* What a retry and a stop keep, said to the console (see lib/job-contract.js): a retry goes on from the model calls that finished (kept for this Job while the
   plan is the same), a stop saves nothing. */
const CAPABILITIES = Object.freeze({ cancel: true, set: true, retry: true, pauseMode: 'checkpoint', recoveryMode: 'none', executionModes: ['direct'],
  retryKeeps: 'completed', stopKeeps: 'completed' });

/**
 * The stages of one outline build on a stage context `{ context, input, env: { ingest }, plan, state, show, boundary, ask }`: this Job's own, or the review book build's
 * when it organises the outline first (lib/contexts/generation/book). A papers-only plan (outline/plan.js planPapersOnly) starts from the current outline's nodes:
 * no map and no reduce call, the paper calls only. Returns the save stage's result; `env.ingest(record, replaces)` receives the record.
 */
export async function organiseOutline(ctx) {
  // From the inventory when it found anything (knowledge points of items); the descriptors of the materials are the quick fallback.
  const outline = ctx.plan.base ? structuredClone(ctx.plan.base) : ctx.inventory?.courseInventory.items.length ? await inventoryOutlineStage(ctx)
    : { ...await reduceStage(ctx, await mapStage(ctx)), from: 'descriptors', ...(ctx.inventory ? { inventoryPrint: ctx.inventory.courseInventory.fingerprint } : {}) };
  await paperStage(ctx, outline);
  return saveStage(ctx, outline);
}

/**
 * One course outline build: the course's materials, described compactly, are grouped into knowledge points a batch at a time (map), the points are arranged into
 * chapters and sections in learning order (reduce), the chosen sample papers mark the leaves they test (papers), and ONE record is saved through the materials
 * context (lib/course-outline-book.js). The queue, lifecycle, control, metering and the task console are the runtime's; the plan, the library and the model
 * are the domain's (outline/plan.js, outline/tree.js, the bindings of the submit), and every model call is a Step of the gateway. Not durable: a stop or a
 * failure saves nothing; the answers of the calls that finished are kept for a retry or a resume of this same Job.
 */
export const courseOutlineDefinition = {
  kind: COURSE_OUTLINE_KIND, version: 1, title: OUTLINE_JOB_TITLE, legacyFields: OUTLINE_FIELDS, capabilities: CAPABILITIES,
  legacyId: input => `course-outline-${input.runId}`,
  // Whole the moment submit returns: a second start, the page and the console find it at once.
  initialPresentation: (input, { courseOutline }) => presentOutline(input, freshState(courseOutline.plan)),

  async run(context, input, { courseOutline: env }) {
    const { plan, kept } = env, state = freshState(plan);
    if (kept.planKey !== plan.planKey) { kept.results.clear(); kept.planKey = plan.planKey; }
    const vision = createVisionControl({ onChange: () => show() });
    const reader = vision.wrapReader(presentOutline(input, state));
    const show = () => { try { context.present(reader); } catch { /* the Attempt is over: nothing is left to show */ } };
    context.controls(vision.adapter);
    const ctx = { context, input, env, plan, state, show, kept, vision, boundary: ref => context.checkpoint(ref),
      ask: makeAsk(context, kept, state, { feature: 'book', callTimeoutSeconds: plan.callTimeoutSeconds }) };
    state.stage = 'checking'; show();
    await refuseMovedOutline(ctx);
    // The 清点 first (kept as soon as it is read, even if a later stage fails): what the outline's knowledge points are made of.
    if (plan.inventory) ctx.inventory = (await inventoryStage(ctx, ctx.parallel = createParallel(ctx, { limit: plan.concurrency }))).record;
    else if (plan.previousInventory) ctx.inventory = plan.previousInventory;
    return organiseOutline(ctx);
  },
};
