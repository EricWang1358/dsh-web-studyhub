import { ui, uiFormat } from './i18n.js';
import { JOB_STATUS, JOB_TYPES } from '../lib/contracts/job-contract.js';
import { draftWorkLabel } from './draft-shortfall.js';

export { canPublishAtOnce } from './draft-can-publish.js';

/* From a finished run to practising (the owner's short flow): which draft may be published from the card of its run in one press (发布并练习), and what the draft page
   says while a job works on the draft, so that 发布并开始练 being off has a reason and a way out. Pure; the publication itself is ui/app/use-drafts.js publishAndPractice. */

/** The sentence under the draft's buttons while something works on the draft: what works, why saving and publishing wait, and how to get past it. */
export function holdLine(work, draft, percent) {
  const { kind, job } = work;
  if (kind === 'publish') return job.stage || ui('发布检查正在进行，完成后可继续保存或发布。');
  if (job.status === JOB_STATUS.CANCELLING) return ui('正在停止；停下后就可以保存或发布。');
  // This sentence is the draft page's, which says the coverage once in its summary: the label leaves the figure out.
  const label = draftWorkLabel(work, draft, percent, { cover: false });
  return kind === 'repair' ? uiFormat('{0}。修题期间不能保存或发布；想现在发布，先停止修题（已修好的题保留）。', [label])
    : uiFormat('{0}。这期间不能保存或发布；想现在发布，先停止它（已通过检查的题都保留在草稿里）。', [label]);
}

/** Can the draft page stop this work? A publication check is not stopped from here; a job the contract says cannot be stopped, or that is already stopping, is not offered. */
export const canStopWork = (work) => !!work && work.kind !== 'publish' && work.job.type !== JOB_TYPES.DRAFT_PUBLISH && work.job.status !== JOB_STATUS.CANCELLING
  && work.job.contract?.actions?.cancel?.available !== false;

/** What the stop action is called: a repair is stopped like it always was, a run keeps what it made. */
export const stopLabel = (work) => (work.kind === 'repair' ? ui('停止修题，保留草稿') : ui('停止并保留已出的题'));
