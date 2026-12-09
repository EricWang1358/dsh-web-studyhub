import React, { useContext } from 'react';
import { ui, uiFormat } from '../i18n.js';
import CompactJobCard from '../tasks/CompactJobCard.jsx';
import { isActiveJob, isDeckJob } from '../job-visibility.js';
import { shortfall as shortfallReport } from '../draft-shortfall.js';
import { joinMeta } from '../format.js';
import { describeFailure, hitTimeLimit, jobCode, jobHeadline, jobSavedProgress, jobStageLabel } from '../generation-status.js';
import { JOB_TYPES } from '../../lib/contracts/job-contract.js';
import { useStudy } from '../study-context.jsx';
import { AppContext } from '../app/app-context.js';
import { partTargets } from '../DraftPart.jsx';
import { canPublishAtOnce } from '../draft-publish.js';
import { contractOf } from '../tasks/task-model.js';
import { LIMIT_ANCHOR } from '../tasks/time-limit.js';
import { useDraftShortfall } from '../coverage/use-shortfall.js';
import { actionHere, actionLabel, continueLine, reasonWord, shortfallLine } from '../coverage/copy.js';
import { continueArgs, continueNotice } from '../coverage/top-up.js';

/* One question run on the home, as the compact job card: which deck, the percent, one line of where it is, a stop control while it runs, and ONE button for
   what to do next (practise what a passage supplement made, set up the model, open the draft, set the run up again, or look at the detail). The detail
   of a run (its parts, the model calls behind them, the live output, the log and what went wrong in full) is in the 任务 console, which the card's
   button opens with the run selected; the runs a draft folded away are listed there too.
   A run that has left a draft says where it stands the way every screen does (lib/shortfall.js: the same questions, sections and next step as the 待发布 row, the console and the draft
   page), and its button is the shortfall's ONE action: 接着做 (interrupted), 继续 (paused), 去配置模型 (a refused key), 为没覆盖的部分补题 (it stopped with sections left).
   `draftLink`: this card is all the screen has of the draft (the first-run line's third step, where 待发布 is not drawn), so an ended run keeps 检查草稿 as the quiet link beside any other button. */
export default function JobCard({ job: j, jobs = [], drafts, data, openDraft, cancelJob, dismissJob, retryGeneration, openModelSettings, openDeck, practiceCards, topUpDraft, modelReady = true, draftLink = false }) {
  const { act, notify, openSettings, busy } = useStudy();
  const publishDraft = (useContext(AppContext) || {}).drafts?.publishAndPractice;
  const active = isActiveJob(j);
  const deckJob = isDeckJob(j);
  const draft = deckJob && j.draftId ? drafts.find((d) => d.id === j.draftId) : null;
  const generation = deckJob && !['draft-publish', 'draft-repair'].includes(j.type);
  const failure = j.status === 'failed' && generation ? describeFailure(j.stage, { hasDraft: !!draft }) : null;
  const progress = active && jobSavedProgress(j, drafts);
  // Where the draft stands (ask the coverage once per draft: the 待发布 row below shares the answer). A run that is paused is still a live job, and it stands still: its action is 继续.
  const pausedRun = active && (j.paused === true || j.coverageRun?.state === 'paused');
  // A run that ended before it was done and can be continued (the time limit, a failure, a stop) is the record the shortfall says how it ended by, and 接着做 acts on.
  const ended = !active && ['failed', 'cancelled'].includes(j.status) && !j.continuedBy && (j.contract?.actions?.retry?.available === true || j.retryable === true) ? j : undefined;
  const { view, shortfall } = useDraftShortfall((!active || pausedRun) && generation && j.type !== JOB_TYPES.SUPPLEMENT && j.origin !== 'selection' ? draft : null, data || { jobs }, { job: ended });
  if (!deckJob) {
    return <CompactJobCard job={j} onStop={cancelJob ? () => cancelJob(j.id) : undefined} onDismiss={dismissJob ? () => dismissJob(j.id) : undefined} />;
  }
  // The shortfall says where the draft stands once it knows the sections (the coverage view) or the run (the draft's plan); a draft with neither keeps the words of its job.
  // A plain run that owes questions needs neither: its count and its record are enough to continue it.
  const owes = shortfall?.action === 'continue' && shortfall.continueKind === 'count' && (!!shortfall.ended || !!failure);
  const knows = !!view || !!draft?.editorial?.coverageSpec || owes;
  const stands = !!shortfall && knows && (pausedRun ? shortfall.state === 'paused' : !active && (['interrupted', 'refused', 'paused', 'stopped', 'cancelled'].includes(shortfall.state) || (!shortfall.ready && shortfall.state === 'done')));
  // Where a run is, in the words it has always used: the round of a fill and how many questions are still missing, what the draft holds.
  // A run that ended short says why in one phrase (the first reason of the part report); the whole account is on the draft's page.
  const why = !active && !failure && draft && generation ? shortfallReport(draft).report?.reasons?.[0] : '';
  // After a run ended before it was done: why (the one sentence of describeFailure), then what 接着做 will do, before its button.
  const continuing = stands && shortfall.action === 'continue' && (!!shortfall.ended || (!!failure && shortfall.continueKind === 'count'));
  const standing = continuing ? joinMeta([failure?.title, continueLine(shortfall)])
    : stands ? joinMeta([shortfallLine(shortfall), shortfall.state === 'interrupted' && shortfall.round ? uiFormat('中断于第 {0} 轮', [shortfall.round])
    : shortfall.state === 'paused' ? uiFormat('暂停于第 {0} 轮之后', [shortfall.pausedAfter ?? shortfall.roundsDone ?? 0])
    : shortfall.state === 'refused' ? reasonWord(shortfall.failure || 'credential') : why]) : '';
  const stage = standing || (failure ? failure.title : joinMeta([jobStageLabel(j, drafts, jobs, { includeSaved: !progress, decks: data?.decks }), why]));
  // A finished run of a clean draft is published and practised in one press (发布并开始练: the draft page's quick publication); 检查草稿 stays beside it, so the learner can still look first.
  const atOnce = !active && generation && !!publishDraft && j.type !== JOB_TYPES.SUPPLEMENT && j.origin !== 'selection' && j.status === 'complete' && !j.continuedBy && !j.publication && jobCode(j) === 'done'
    && canPublishAtOnce({ draft, shortfall, jobs, targets: partTargets(draft, data) });
  // A failed run the contract can retry (a run with a draft goes through 接着做 above) is one press, and it carries the whole request: the contract's retry prepares the run again from what the job was asked with.
  const retryAgain = generation && !draft && j.type !== JOB_TYPES.SUPPLEMENT && !active && ['failed', 'cancelled'].includes(j.status) && !j.continuedBy && contractOf(j).actions?.retry?.available === true;
  const published = j.origin === 'selection' && j.status === 'complete' && j.publication?.cardIds?.length > 0 ? j.publication : null;
  const jobId = j.contract?.jobId || j.id;
  // The draft of an ended run: the card's button when there is nothing else to do about the run, else the quiet link beside the button.
  const look = draft && !active && { label: ui('检查草稿'), run: () => openDraft(draft) };
  // The shortfall's action first: the same button as the 待发布 row of this draft.
  const own = !stands ? null : ({
    'model-settings': openModelSettings && { label: actionLabel('model-settings'), run: openModelSettings },
    continue: { label: actionLabel('continue'), here: actionHere('continue'), disabled: !modelReady, run: () => (shortfall.continueKind === 'count' && draft ? act('generate', continueArgs(draft), (started) => notify?.(continueNotice(draft, started)))
      : act('job.control', { jobId, action: 'retry' })) },
    resume: { label: actionLabel('resume'), here: actionHere('resume'), run: () => act('job.control', { jobId, action: 'resume' }) },
    topup: view?.canTopUp && view.round?.sections > 0 && topUpDraft && { label: actionLabel('topup'), here: actionHere('topup'), run: () => topUpDraft(draft, view.round.picks.map((pick) => pick.key), view.round), disabled: !modelReady },
  })[shortfall.action];
  const choices = [
    atOnce && { label: ui('发布并开始练'), run: () => publishDraft(draft) },
    published && practiceCards && { label: published.cardIds.length === 1 ? ui('马上练这 1 张') : uiFormat('马上练这 {0} 张', [published.cardIds.length]),
      run: () => practiceCards(published.deckId, published.cardIds) },
    own,
    failure?.action === 'settings' && openModelSettings && { label: ui('去配置模型'), run: openModelSettings },
    retryAgain && { label: ui('再试一次'), here: true, disabled: !modelReady, run: () => act('job.control', { jobId, action: 'retry' }) },
    !atOnce && look,
    retryGeneration && generation && j.type !== JOB_TYPES.SUPPLEMENT && ['failed', 'cancelled'].includes(j.status) && !draft && !retryAgain && { label: ui('按原资料重新设置'), run: () => retryGeneration(j) },
    published && openDeck && { label: ui('打开题组'), run: () => openDeck(published.deckId) },
  ].filter(Boolean);
  // The quiet other ways, under the card: look at the draft first (beside 发布并开始练, and wherever the card is the only way to the draft); the limit that ended the run is one press from its setting
  // (设置 › 出题与笔记偏好); the form again when the one-press retry is the button.
  const links = [
    (atOnce || draftLink) && look && choices[0] !== look && { ...look, disabled: busy },
    failure && hitTimeLimit(j.stage) && openSettings && { label: ui('调整时限'), run: () => openSettings(LIMIT_ANCHOR) },
    retryAgain && choices[0]?.label === ui('再试一次') && retryGeneration && { label: ui('按原资料重新设置'), run: () => retryGeneration(j) },
  ].filter(Boolean);
  return <CompactJobCard job={j} primary={choices[0] && { ...choices[0], disabled: busy || choices[0].disabled }} links={links.length ? links : undefined} title={jobHeadline(j, drafts, { decks: data?.decks })} line={progress && !standing ? [`${progress.label} ${uiFormat("{0}/{1} 题", [progress.saved, progress.total])}`, stage].filter(Boolean).join(' · ') : stage}
    onStop={cancelJob && j.type !== JOB_TYPES.DRAFT_PUBLISH ? () => cancelJob(j.id) : undefined}
    onDismiss={dismissJob ? () => dismissJob(j.id) : undefined} />;
}
