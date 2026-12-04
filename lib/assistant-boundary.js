/* What the assistant's study_workspace tool may not do (lib/index.js runStudyTool). These actions belong to the learner's own clicks in the
   panel: the panel's door (lib/host.js) still carries them, with the confirmations it already asks for. Status, plan and history reads stay
   with the assistant, and so do the imports, which only use what the learner configured here. */

// Choosing the program StudyHub runs, installing or removing software and models, and stopping the local service are Settings-only.
const SETTINGS_ONLY = Object.freeze({
  'marker.install.start': 'it installs or removes software',
  'marker.install.uninstall': 'it installs or removes software',
  'marker.settings.set': 'it chooses the program StudyHub runs to convert PDFs',
  'mineru.settings.set': 'it configures the PDF conversion mode, cloud endpoint, API key and upload consent',
  'mineru.install.start': 'it installs or removes software',
  'mineru.install.uninstall': 'it installs or removes software',
  'mineru.local.stop': 'it stops the local MinerU service the learner may be using',
  'live.local.install': 'it installs or removes software',
  'live.local.uninstall': 'it installs or removes software',
  'live.local.select': 'it chooses the local transcription model',
  'live.loopback.install': 'it installs or removes software',
  'live.loopback.uninstall': 'it installs or removes software',
  'companion.roots.set': 'it authorizes external companion folders outside the workspace',
});

/* What a learner changed in a converted book, and the press that lets it into the library, are their own clicks; the text itself can be many megabytes and has no use in a chat. */
const LEARNER_EDITS = Object.freeze(['mineru.edit.read', 'mineru.edit.save', 'mineru.edit.import']);

/* course.save {plan} (备考计划) is not Settings-only: the plan is drafted WITH the learner in the chat and the assistant saves it when they agree, on request
   (the consent rule is in the contract the assistant reads, lib/study-contracts.js area plan, and in the hand-off message that starts it). It cannot repoint
   anything: it is bounded dates and text on the course record (lib/courses.js checkedPlan), and the schedule built from it never changes a card or a result. */

/** The one read whose argument names a program: marker.local.status {command} starts that path with --help (the path box of 检测并保存). The assistant only asks about what the learner configured. */
export function assistantArgsRefusal(action, args, { liveProvider, mineruMode, retryUpload } = {}) {
  if (action === 'audio.settings.set' && args && typeof args === 'object' && Object.hasOwn(args, 'liveLocalModel'))
    return 'audio.settings.set with liveLocalModel is not available to the assistant: the learner chooses the local transcription model in Settings';
  // Which engine hears the live class (local: the sound stays on this computer) is the learner's: the assistant can neither change the saved choice nor
  // start a class on another engine. `liveProvider` is the learner's saved choice, read by the caller for live.start.
  if (action === 'audio.settings.set' && args && typeof args === 'object' && Object.hasOwn(args, 'liveProvider'))
    return 'audio.settings.set with liveProvider is not available to the assistant: which engine hears a live class is the learner\'s choice, and the learner does that in Settings';
  if (action === 'live.start' && args && typeof args === 'object' && args.provider !== undefined && args.provider !== (liveProvider || 'auto'))
    return 'live.start with a provider other than the learner\'s saved choice is not available to the assistant: which engine hears a live class is the learner\'s choice, and the learner does that in Settings';
  if (action === 'live.start' && args && typeof args === 'object' && Object.hasOwn(args, 'audioSource') && args.audioSource !== undefined)
    return 'live.start with audioSource is not available to the assistant: capturing this computer\'s system audio belongs exclusively to the learner\'s own click in the Live class panel';
  if (action === 'marker.local.status' && args && typeof args === 'object' && Object.hasOwn(args, 'command'))
    return 'marker.local.status with a command is not available to the assistant: it chooses the program StudyHub runs to convert PDFs, and the learner does that in Settings';
  // Starting StudyHub's service stays the assistant's (a conversion does it anyway); stopping another MinerU on the way is the learner's, like mineru.local.stop.
  if (action === 'mineru.local.start' && args && typeof args === 'object' && args.stopExternal === true)
    return 'mineru.local.start with stopExternal is not available to the assistant: it stops another MinerU service the learner may be using, and the learner does that in Settings';
  // Cloud PDF conversion uploads files to an external endpoint: the assistant cannot override the learner's local default with route: 'cloud'.
  if (action === 'mineru.import' && args && typeof args === 'object' && args.route === 'cloud' && (mineruMode || 'local') !== 'cloud')
    return 'mineru.import with route: "cloud" is not available to the assistant while MinerU mode is local: uploading PDFs to the cloud is the learner\'s choice, and the learner does that in Settings';
  // The same rule for going on with a cloud conversion: `retryUpload` (read by the caller) says the job's manifest would upload. The learner's own 接着做 is
  // not held to the mode, as the learner's import may pick the cloud for one PDF; 改用本机 (route: 'local') never uploads and stays the assistant's.
  const retry = (action === 'mineru.retry' && args?.route !== 'local') || (action === 'job.control' && args?.action === 'retry');
  if (retry && retryUpload === true && (mineruMode || 'local') !== 'cloud')
    return `${action === 'job.control' ? 'job.control retry' : 'mineru.retry'} of a cloud PDF conversion is not available to the assistant while MinerU mode is local: it would upload the PDF again, and uploading to the cloud is the learner's choice. To convert it on this computer use mineru.retry { jobId, route: "local" } (改用本机)`;
  return null;
}

/** Why `action` is not the assistant's to call, as the error it should see; null when it is. Decided by the name alone, before any argument is read. */
export function assistantRefusal(action) {
  if (action === 'capture.confirmed')
    return "capture.confirmed is reserved for the learner's confirmation in the terminal; use capture to author a question";
  // 带学: the session's side of a new question is recorded by study.question.prepare / result / cancel themselves (#547), never set by hand.
  if (['study.question.wait', 'study.question.settle', 'study.question.release'].includes(action))
    return `${action} is internal to guided study: use study.question.prepare, study.question.result and study.question.cancel`;
  // HB-1: Answers and submissions belong exclusively to the learner's own panel interactions
  if (['review.answer', 'exam.submit', 'oral.answer', 'oral.submit', 'oral.assess'].includes(action))
    return `${action} is not available to the assistant: answers and submission belong exclusively to the learner's own panel interactions (HB-1)`;
  if (action === 'review.undo')
    return "review.undo is not available to the assistant: undoing a practice answer or grade belongs exclusively to the learner's own panel interactions (HB-1)";
  // The background grade of a practice answer (#1031): its marker belongs to the grade job, reading a correction and changing an AI grade to the learner.
  if (['review.grading', 'review.correction.ack', 'review.grade.adjust'].includes(action))
    return `${action} is not available to the assistant: a practice answer's grade, its correction and any change to it belong exclusively to the learner's own panel interactions (HB-1)`;
  // A voice clip is the learner's own recording, sent from the practice panel's microphone; it is never the assistant's to transcribe.
  if (action === 'audio.clip.transcribe')
    return "audio.clip.transcribe is not available to the assistant: it transcribes the learner's own voice answer recorded in the practice panel; use audio.import for recordings";
  if (action.startsWith('usage.frequency.'))
    return "usage.frequency.* is not available to the assistant: it is the learner's own usage record, used by the panel only";
  // The panel's read of the running jobs between snapshots (#886): whole rows (contract, calls, log, output previews) of every running job, many times what a chat answer holds.
  // The result page's look-back (#1009): every question of a finished round with its answer and Q&A, a few KB each; the main chat reads the run with review.get.
  if (action === 'review.lookBack')
    return "review.lookBack is not available to the assistant: it is the result page's read of a finished round's questions; use review.get for the round";
  if (action === 'materials.marks.reread')
    return "materials.marks.reread is not available to the assistant: it is the home page's read of marked passages to re-read; use materials.marks.list for a material's marks";
  // The learning loop under a question (#1015, #1016) is the learner's own: the similar question is a read of the panel's round, and a retell check writes
  // the learner's own result (讲清楚过) from text the caller supplies, which the main chat must never supply in the learner's place.
  if (action === 'review.similar')
    return "review.similar is not available to the assistant: it is the practice panel's read for 试一道同类题; use wrongbook.recommend to find similar questions";
  if (action === 'teach.retell' || action === 'book.retell')
    return `${action} is not available to the assistant: it records the learner's own result of explaining in their own words (讲清楚过), and the assistant never fabricates grades or mastery; let the learner use 用自己的话讲一遍 in the panel`;
  if (action === 'socratic.get' || action === 'socratic.step')
    return `${action} is not available to the assistant: inline Socratic tutoring belongs exclusively to the learner's own practice panel interactions (HB-1)`;
  if (action === 'job.live.list')
    return "job.live.list is not available to the assistant: it is the panel's read of the running jobs; use job.status for a job";
  if (action === 'companion.progress' || action === 'companion.registerGenerated' || action === 'companion.catchup.remove')
    return `${action} is internal to the companion viewer and background build; use companion.list, companion.get, companion.attach, companion.compile or generation.companion.build`;
  if (action === 'library.restorePoints.list' || action === 'library.restorePoints.restore')
    return `${action} is not available to the assistant: restoring a library snapshot belongs exclusively to the learner in Settings › Backup & restore`;
  if (LEARNER_EDITS.includes(action))
    return `${action} is not available to the assistant: the learner edits and imports a converted PDF's text in the panel (修改并导入); a retry of that job only stops again`;
  if (Object.hasOwn(SETTINGS_ONLY, action))
    return `${action} is not available to the assistant: ${SETTINGS_ONLY[action]}, and the learner does that in Settings`;
  return null;
}
