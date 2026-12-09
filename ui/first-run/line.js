import { hasOwnDeck, sampleIdsOf } from '../study-map/home-plan.js';
import { modelReadiness } from '../generation-status.js';
import { groupSourcesByDocument } from '../../lib/contracts/materials/document-groups.js';
import { isActiveJob, isGenerationRun, JOB_STATUS } from '../../lib/contracts/job-contract.js';

/* The first-run line (3.6 D2): 配模型 → 加资料 → 做第一组, the one way from an empty library to a first deck of the learner's own. Pure: what the line shows is
   read off the library snapshot, and ui/first-run/FirstRunLine.jsx draws it (the whole first screen, or the compact card after 「以后再说」). The line is there
   until the learner has published a deck of their own (hasOwnDeck); the sample course's material, draft, decks and jobs never count, so a loaded sample
   neither ticks a step nor hides one. */

/** The steps, in order. */
export const FIRST_RUN_STEPS = Object.freeze(['model', 'material', 'deck']);

/** What the third step can be: nothing to make it from yet, ready to start, a run going, a run that ended without a draft, a run that ended before it was done
 * but left a draft (failed, stopped, interrupted, or finished short: the run's card is the story, not 「出好了」), a draft to publish at once, a draft to look at first. */
export const DECK_STATES = Object.freeze(['waiting', 'ready', 'generating', 'failed', 'stopped', 'draft-clean', 'draft-review']);

// The shortfall actions (lib/shortfall.js) that say a draft's run is not done: 接着做, 去配置模型, 继续, 为没覆盖的部分补题.
const STANDING = new Set(['continue', 'model-settings', 'resume', 'topup']);
const ENDED = new Set([JOB_STATUS.FAILED, JOB_STATUS.CANCELLED, JOB_STATUS.INTERRUPTED]);

/** Is this job a question run of the first deck (the card the line's third step carries)? */
export const isFirstRunJob = (job) => isGenerationRun(job) && job.origin !== 'selection';

/** The newest draft of the learner's own (the sample's does not count), or null. The third step publishes or opens this one. */
export function firstRunDraft(data) {
  const sample = sampleIdsOf(data);
  return (data?.drafts || []).filter((draft) => !draft.sample && !sample.has(draft.id)).at(-1) || null;
}

/** The sample course's practice deck while a round of it can be started (loaded, there, not archived), else ''. */
const sampleDeckToPractise = (data) => (data.sample?.loaded && (data.decks || []).find((deck) => deck.id === data.sample.deckId && !deck.archived)?.id) || '';

/**
 * The line for a library snapshot: { show, step, steps, sampleDeckId }. `show` is false once the learner has published a deck of their own (and for no snapshot); then
 * `step` is -1 and `steps` is empty (no `sampleDeckId`). `sampleDeckId` is the sample deck a learner can try a round of while the line is up (#1681), or ''. Otherwise `step` is the index of the one step that is open, and `steps` are, in FIRST_RUN_STEPS order:
 *   model     { status: 'done' | 'todo', ready, reason, label, verified }: the readiness (modelReadiness); `verified` when DSH said the key is there too
 *   material  { status: 'done' | 'todo', count, title, sourceIds, sampleCount }: the learner's own materials (a PDF is one), the newest one's title, their ids
 *             (an archived one left out, as 资料 and 创建题组 leave it out); `sampleCount` the sample's materials, which the step names but never counts (#1087)
 *   deck      { status: one of DECK_STATES, draft, jobIds, sourceIds, modelReady }: `jobIds` are the runs the step carries (the running ones, the one
 *             that ended without a draft, or the draft's run that stands), `draft` the draft it publishes or opens
 * `publishAtOnce` is what canPublishAtOnce (ui/draft-publish.js) says of that draft: 'draft-clean' only then, else 'draft-review'.
 * `shortfallAction` is the draft's shortfall action (lib/shortfall.js, the same one its run's card and 待发布 row offer). The run wins over its draft ('stopped',
 * carrying the run's card) when the newest run of the draft ended before it was done (failed, stopped, interrupted, and not continued by another run) or the
 * shortfall has an action: the draft is not 「出好了」 then, and the card says why and offers the one way on.
 * The open step: the third while something is made or waits there; else the model while there is none; else the material while there is none; else the third.
 * The second step is never locked behind the first: a material can be added before the model is set up.
 */
export function firstRunLine(data, { publishAtOnce = false, shortfallAction = null } = {}) {
  if (!data || hasOwnDeck(data) || data.focus?.method?.own) return { show: false, step: -1, steps: [] };
  const sample = sampleIdsOf(data);
  const own = (item) => !!item && !item.sample && !sample.has(item.id);
  const readiness = modelReadiness(data);
  const model = { id: 'model', status: readiness.ready ? 'done' : 'todo', ready: readiness.ready, reason: readiness.reason, label: readiness.label, verified: readiness.ready && readiness.reason === 'ok' };
  // Materials as the learner counts them (a PDF is one, by its document's title, as 资料 shows it).
  const sources = (data.sources || []).filter(own), documents = groupSourcesByDocument(sources).filter((item) => !item.archived), count = documents.length;
  const sampleCount = groupSourcesByDocument((data.sources || []).filter((item) => !own(item))).filter((item) => !item.archived).length;
  const material = { id: 'material', status: count ? 'done' : 'todo', count, title: documents.at(-1)?.title || '', sourceIds: documents.flatMap((item) => item.sourceIds), sampleCount };
  const draft = firstRunDraft(data);
  const sampleDraft = (job) => !!job.draftId && (sample.has(job.draftId) || (data.drafts || []).some((item) => item.id === job.draftId && item.sample));
  const runs = (data.jobs || []).filter((job) => isFirstRunJob(job) && !sampleDraft(job));
  const running = runs.filter(isActiveJob);
  const last = runs.filter((job) => !isActiveJob(job)).at(-1);
  const failed = !draft && last && ENDED.has(last.status) && !last.continuedBy ? last : null;
  // The draft's own newest run that has ended: when it ended badly, or the draft's shortfall still has a way on, that run (its card) is the step's story.
  const drafted = draft ? runs.filter((job) => job.draftId === draft.id && !isActiveJob(job)).at(-1) || null : null;
  const endedBadly = !!drafted && ENDED.has(drafted.status) && !drafted.continuedBy;
  const stands = !!draft && (endedBadly || STANDING.has(shortfallAction));
  const stood = stands && drafted && !drafted.continuedBy ? drafted : null;
  const status = running.length ? 'generating' : draft ? (stands ? 'stopped' : publishAtOnce ? 'draft-clean' : 'draft-review') : failed ? 'failed' : count ? 'ready' : 'waiting';
  const deck = { id: 'deck', status, draft, jobIds: running.length ? running.map((job) => job.id) : failed ? [failed.id] : stood ? [stood.id] : [],
    sourceIds: material.sourceIds, modelReady: readiness.ready };
  const working = ['generating', 'failed', 'stopped', 'draft-clean', 'draft-review'].includes(status);
  const step = working ? 2 : model.status === 'todo' ? 0 : material.status === 'todo' ? 1 : 2;
  return { show: true, step, steps: [model, material, deck], sampleDeckId: sampleDeckToPractise(data) };
}
