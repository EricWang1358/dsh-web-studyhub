// Owned records and the named read/transaction ports consumed by each lasting domain.
export const fields = {
  system: ['settings', 'focus'], notifications: ['inbox'], learner: ['learner', 'coach', 'feedback', 'prepared'],
  'workflow-data': ['workflowTemplates', 'workflowSessions'], 'skeleton-data': ['skeletons', 'topicGroups'],
  materials: ['sources', 'documents', 'visualIr'], bank: ['decks', 'drafts'], courses: ['courses'], study: ['runs', 'attempts', 'oralRuns', 'teaching', 'studySessions'],
  generation: ['selectionJobs'], audio: ['audioResults'], notes: ['notes', 'csdnHome'], recording: ['ingest'],
  coach: [], workflows: [], skeleton: [], jobs: [], library: [], authoring: [],
};
export const reads = {
  system: ['system'], notifications: ['notifications'], learner: ['learner'], 'workflow-data': ['workflow-data'], 'skeleton-data': ['skeleton-data'],
  materials: ['materials', 'system'], bank: ['bank', 'materials', 'system', 'notifications'],
  // Low in the graph on purpose: generation, case practice or audio may read course profiles.
  courses: ['courses', 'materials', 'bank', 'system'],
  // The queue and the exam pool read which courses are parked (lib/course-active.js).
  // Permanent deck removal prunes that deck's references from stored skeletons in the same transaction.
  study: ['study', 'bank', 'materials', 'system', 'notifications', 'learner', 'workflow-data', 'courses', 'skeleton-data'],
  // `courses`: a draft is checked at publication against its course's 出题守则 as they are now (#889, lib/contexts/authoring/publication.js).
  authoring: ['bank', 'materials', 'system', 'study', 'notifications', 'learner', 'workflow-data', 'skeleton-data', 'notes', 'recording', 'courses'],
  generation: ['generation', 'bank', 'materials', 'system', 'study', 'notifications', 'courses'],
  // `courses`: a 定制方案's switch for variants decides whether a course's misses are prepared by themselves (lib/custom-variants.js).
  coach: ['learner', 'study', 'bank', 'materials', 'system', 'notifications', 'workflow-data', 'courses'],
  // `materials`: a note written from a question says the page its citation is on (来源：第 N 页, lib/contexts/notes/question-note.js).
  notes: ['notes', 'bank', 'study', 'system', 'notifications', 'courses', 'materials'], recording: ['recording', 'bank', 'materials', 'study', 'system', 'notifications'],
  skeleton: ['skeleton-data', 'bank', 'materials', 'study', 'system'],
  workflows: ['workflow-data', 'skeleton-data', 'study', 'bank', 'materials', 'system', 'learner', 'notifications'],
  audio: ['audio', 'materials', 'bank', 'system', 'notifications'],
  // The session, deck and sources of a guided question (#547) are read by jobs before it starts the supplement job; `learner` records solution exposure when advanced request traces are revealed/exported (#852).
  jobs: ['bank', 'notifications', 'study', 'materials', 'learner'],
  library: ['system', 'notifications', 'learner', 'workflow-data', 'skeleton-data', 'materials', 'bank', 'study', 'generation', 'audio', 'notes', 'recording', 'courses'],
};
export const actionGrants = {
  bank: {}, materials: {},
  study: { bank: ['draft.save', 'card.link', 'card.followup.add'], courses: ['course.profile', 'course.terms.attach'] },
  generation: { authoring: ['draft.publish', 'draft.publish.plan', 'draft.publish.quick'], bank: ['get', 'append', 'deck.ensure', 'draft.save', 'card.answerCard.set'], materials: ['book.aiWrite', 'selection.resolve', 'document.get', 'document.bytes', 'document.applyVisualSlides', 'source.add', 'translation.translate', 'translation.plan', 'sources.ingest'],
    study: ['card.grade'], courses: ['course.profile'] },
  coach: { study: ['review.start'] },
  notes: { bank: ['card.followup.add'] },
  audio: { materials: ['sources.ingest', 'document.import', 'original.attach'], generation: ['generate'] },
  workflows: {},
  // 接着做 of an interrupted coverage run is `generate { coverage: { run: true } }`; the snapshot and the jobs context bring such runs back first (`coverage.recover`).
  // 带学现场出题 (#547): jobs starts the supplement job, reads and cancels it, opens its question, and records the session's wait in study.
  jobs: { audio: ['recover', 'audio.retry', 'mineru.retry'], generation: ['generate', 'coverage.recover', 'supplement'],
    study: ['review.start', 'study.question.wait', 'study.question.settle', 'study.question.release'] },
  // 深度定制: apply and 补齐 (course.custom.fill) start the book build, generate, the coach's variants and course.save: existing ops, asked as the app asks them.
  library: { materials: ['attachments.export', 'attachments.import', 'attachments.prune'], coach: ['coach.status', 'coach.activity', 'coach.practice', 'coach.variants'],
    study: ['review.start', 'review.move'], audio: ['recover'], generation: ['coverage.recover', 'generate', 'courseBook.build'], courses: ['course.save'] },
};
const actions = {
  settings: ['settings'],
  // 置顶 on the 资料 page: the pinned keys are one optional field of the library settings.
  'source.pin': ['settings'], 'source.pin.move': ['settings'],
  // 文件夹 on the 资料 page: lightweight material folders in library settings (lib/contexts/materials/material-folders.js).
  'source.folder.create': ['settings'], 'source.folder.set': ['settings'], 'source.folder.rename': ['settings'], 'source.folder.delete': ['settings'],
  'source.folder.apply': ['settings'], 'source.folder.suggest': [],
  'source.folder.classify': ['settings'], 'source.folder.dismiss': ['settings'],
  'source.organize.start': ['settings'], 'source.organize.dismiss': ['settings'],
  // 备考补习 personal defaults: one optional key of the library settings.
  'settings.examPrep.set': ['settings'], 'settings.examPrep.reset': ['settings'],
  // 练习 personal defaults: the same.
  'settings.practice.set': ['settings'], 'settings.practice.reset': ['settings'], 'settings.book.set': ['settings'],
  // A new, changed or cleared exam date also moves the stored due dates of that course's questions (lib/exam-alignment.js, #882).
  'course.save': ['courses', 'decks'],
  // 考前对齐 on / off: the library switch and the stored due dates it moves, in one transaction (#882).
  'course.examAlignment.set': ['settings', 'decks'], 'course.examAlignment.preview': [],
  // 恢复原来的日期 after the exam: only the stored due dates (#882 review).
  'course.examAlignment.restore': ['decks'],
  // 学法 (#775): read stage progress/gate with no write, or save/reset just the course's method field.
  'course.method.get': [], 'course.method.save': ['courses'],
  // 课程生词表 (#1203): remember marked terms and their linked check cards per course.
  'course.terms.get': [], 'course.terms.mark': ['courses'], 'course.terms.unmark': ['courses'],
  'course.terms.attach': ['courses'], 'course.terms.clear': ['courses'],
  // 有效课程: one flag on the course record (and, for "keep the chapters", on those chapters' records); no card, run or attempt is touched.
  'course.setActive': ['courses'], 'course.activate': ['courses'], 'course.deactivate': ['courses'],
  // One transaction across every record that carries a course name (WP13, #1323-4, #1325).
  'course.rename': ['courses', 'sources', 'audioResults', 'decks', 'drafts', 'runs', 'focus', 'workflowSessions', 'learner', 'studySessions'],
  'course.merge': ['courses', 'sources', 'audioResults', 'decks', 'drafts', 'runs', 'focus', 'workflowSessions', 'attempts', 'teaching', 'coach', 'feedback', 'prepared', 'inbox', 'skeletons', 'topicGroups', 'notes', 'ingest', 'learner', 'oralRuns', 'studySessions'],
  'source.add': ['sources'], 'source.import': ['sources'], 'source.courses.set': ['sources', 'settings'], 'course.book.open': ['sources'], 'course.book.save': ['sources'], 'course.book.suggestion': ['sources'], 'course.book.revert': ['sources'], 'book.qa.add': ['sources'], 'book.qa.remove': ['sources'], 'course.book.block': ['sources'], 'book.crunch.mark': ['sources'], 'book.retell': ['sources'], 'book.toc': ['sources'], 'book.write': ['sources'], 'source.archive': ['sources', 'documents'], 'source.remove': ['sources', 'documents', 'courses', 'visualIr'],
  // The book's structure (lib/course-book-structure.js): the book's own record, like course.book.save.
  'course.book.rename': ['sources'], 'course.book.move': ['sources'], 'course.book.delete': ['sources'], 'course.book.place': ['sources'], 'course.book.rebuild': ['sources'],
  'legacy.import': ['sources', 'decks'],
  'job.dismiss': ['inbox'], 'job.control': ['inbox'],
  // 任务 归档 (lib/job-archive.js): the record lives in its own file beside the library; deleting a pre-manifest job also prunes its inbox letter.
  'job.archive': [], 'job.unarchive': [], 'job.delete': ['inbox'],
  'job.trace': ['learner'], 'job.trace.export': ['learner'], 'job.trace.delete': [],
  // A passage supplementation job leaves its record and, when it saved questions, one inbox letter that opens at the first of them.
  'selection.start': ['selectionJobs', 'inbox'],
  // A page / chapter translation job writes only its inbox letter here; the translations themselves go through the materials context.
  'translation.start': ['inbox'],
  // The exam blueprint build reads the library and writes nothing of its own: the blueprint is a material, saved through the materials context (sources.ingest).
  'blueprint.build': [],
  // The course outline build reads the library and writes nothing of its own: the outline is a material, saved through the materials context (sources.ingest).
  'courseOutline.build': [],
  // The 复习全书 build likewise: its notes (and an outline it organises first) are materials, saved through the materials context (sources.ingest).
  'courseBook.build': [],
  // 弄懂 / 加一段 of the 复习全书 likewise: its block is written through the materials context (book.aiWrite).
  'courseBook.explain': [], 'courseBook.explanation': [],
  // 分析题答案卡 (M5) likewise: the card is saved beside its question by the bank context (card.answerCard.set: decks, and an open edit of the deck).
  'answerCard.build': [], 'card.answerCard.set': ['decks', 'drafts'],
  // Interactive Companions (`generation.companion.build` & `companion.*`): starting the job writes nothing; saving commits course record + projected source + linked cards.
  'companion.build': [], 'companion.commit': ['courses', 'sources', 'decks', 'inbox'],
  // Course batch organize (`course.organize.start`): starting the job writes nothing; committing writes extracted card.terms onto decks;
  // `course.organize.undo` removes only the links the job marked with origin "course-organize" (#1293).
  'course.organize.start': [], 'course.organize.commit': ['decks'], 'course.organize.undo': ['decks'],
  'companion.list': [], 'companion.get': [], 'companion.ask': [], 'companion.feedback.sync': [], 'companion.roots.get': [], 'companion.roots.set': [],
  'companion.attach': ['courses', 'sources', 'decks'], 'companion.sync': ['courses', 'sources', 'decks'], 'companion.compile': ['courses', 'sources', 'decks'], 'companion.registerGenerated': ['courses', 'sources', 'decks'],
  'companion.progress': ['courses', 'decks'], 'companion.catchup.save': ['decks'], 'companion.catchup.remove': ['decks'], 'companion.remove': ['courses', 'decks', 'drafts', 'sources'],
  'note.generate': ['notes', 'inbox'],
  'note.daily.letter': ['inbox'], 'note.daily.generate': ['notes', 'inbox'], 'note.daily.advance': ['notes', 'inbox'],
  'assist.commit': ['decks', 'drafts', 'runs', 'inbox', 'sources', 'attempts', 'courses'],
  // Rubric grading and case papers (WP12).
  'card.grade': ['runs', 'decks', 'attempts', 'inbox'], 'review.highlights': ['runs'], 'case.drills': ['decks'],
  'coach.queue': ['learner', 'prepared', 'coach', 'inbox'], 'coach.flush': ['learner', 'prepared', 'coach', 'inbox'],
  'draft.import': ['sources', 'drafts'], 'draft.save': ['drafts'], 'draft.delete': ['drafts'],
  // Publishing into a deck pins the members of saved workflow scopes before merging (deck-organization.js).
  // A question that goes into another deck takes its answer-exposure receipts with it (lib/solution-exposure.js followExposedQuestions): learner.
  'draft.publish': ['decks', 'drafts', 'sources', 'runs', 'workflowSessions', 'skeletons', 'learner'], 'draft.publish.plan': [], 'draft.publish.quick': ['decks', 'drafts', 'sources', 'runs', 'workflowSessions', 'skeletons', 'learner'],
  // Which questions of a draft resemble another one (#890): reads the draft and the course's decks, writes nothing.
  'draft.similar': [], 'draft.check': [],
  'deck.import': ['sources', 'decks', 'drafts', 'runs', 'workflowSessions', 'learner'],
  'deck.course': ['decks', 'drafts'], 'deck.reorder': ['decks'], 'deck.merge': ['decks', 'drafts', 'runs', 'attempts', 'teaching', 'coach', 'feedback', 'prepared', 'inbox', 'skeletons', 'topicGroups', 'notes', 'ingest', 'workflowSessions', 'sources', 'oralRuns', 'studySessions', 'learner', 'courses'], 'deck.split': ['decks', 'drafts', 'runs', 'attempts', 'teaching', 'coach', 'feedback', 'prepared', 'inbox', 'skeletons', 'topicGroups', 'notes', 'ingest', 'workflowSessions', 'sources', 'oralRuns', 'studySessions', 'learner', 'courses'],
  'deck.move': ['decks'], 'deck.edit': ['drafts'], 'deck.archive': ['decks', 'runs'], 'deck.remove': ['decks', 'skeletons'],
  'card.slay': ['decks', 'drafts', 'runs'], 'card.restore': ['decks', 'drafts'],
  'card.review.batch': ['decks', 'drafts', 'runs', 'attempts', 'inbox'], 'study.voicePack': [],
  'card.update': ['decks', 'drafts', 'runs', 'inbox'], 'card.convert': ['decks', 'drafts', 'runs', 'inbox'], 'card.update.batch': ['decks', 'drafts', 'runs', 'inbox'],
  'card.revert': ['decks', 'drafts', 'runs'], 'card.translate': ['decks'], 'card.terms': ['decks'], 'card.flag': ['decks'], 'card.focus': ['decks'], 'card.suspend': ['decks'],
  'card.link': ['decks', 'inbox'], 'card.link.batch': ['decks', 'inbox'], 'card.followup.add': ['decks', 'inbox'],
  // Atomic composite Q&A save (#1354 D7): upserts card follow-up and appends into the study note in one transaction.
  'note.qa.save': ['decks', 'inbox', 'notes', 'csdnHome'],
  'card.followup.suggest': ['decks'], 'card.followup': ['decks', 'inbox', 'prepared', 'coach', 'learner'],
  // The 创建题组 assist reads the library and asks the light model; it writes nothing.
  'focus.extract': [], 'generation.courseRules.extract': [], 'generate.preview': [], 'generate.suggest': [], 'generate.path.suggest': [], 'generate.weakTopics': [],
  // Bringing back a coverage run a stopped host left running reads the drafts and writes nothing: the job record lives in memory.
  'coverage.recover': [],
  // Retrieval providers for large textbooks (WP28): read the library and a host port, write nothing in the library.
  'retrieval.status': [], 'retrieval.set': [], 'retrieval.test': [], 'retrieval.preview': [],
  'retrieval.index.plan': [], 'retrieval.index.coverage': [], 'retrieval.index.start': [], 'retrieval.index.status': [], 'retrieval.index.cancel': [], 'retrieval.index.repair': [], 'retrieval.endpoint.set': [],
  'review.get': ['runs'], 'review.weak.start': ['runs'], 'review.start': ['runs'], 'review.end': ['runs'],
  // 期末一周's mock paper (M7): an exam run over some points of the review book (review.start mode exam); the plan itself is read only.
  'book.mock': ['runs'], 'book.mock.plan': [], 'book.crunch': [],
  // 备考计划: the whole-period schedule over the same points, read only; its strategy is written by course.save.
  'course.plan': [],
  // 深度定制: the course's chapters before any model call, the defaults, the rough cost of a 定制方案; its strategy is saved by course.save {custom}.
  'course.custom.preview': [],
  // 章节准备度: how ready each chapter of the 定制方案 is (lib/custom-readiness.js); reads, writes nothing.
  'course.custom.readiness': [],
  // Unified hid evidence spine (lib/evidence/course-evidence.js): per-point non-compensatory evidence; reads, writes nothing.
  'course.evidence.summary': [],
  // 补齐 writes nothing itself: it starts the book build, generate and coach.variants, which write their own records.
  'course.custom.fill': [],
  // 深度定制 apply starts jobs and saves the plan through the contexts that own them (generation, courses): it writes nothing of its own in the library.
  'course.custom.apply': [],
  // 重点 × 掌握度 (lib/focus-progress.js): the saved focus topics read against the learner's answers; reads, writes nothing.
  'course.focusProgress': [],
  // 题目出处 (lib/contexts/library/card-place.js): where one question sits in its course outline and review book (reads, writes nothing).
  'card.place': [],
  // The book page's light check when it comes back into view (lib/course-book-files.js bookRevision): reads one number, writes nothing.
  'course.book.revision': [],
  // The main chat's book reads (docs/review-book-agent.md): no library field; source.pages records what it showed in a file beside the book history.
  'book.read': [], 'book.coverage': [], 'source.pages': [], 'search.content': [],
  // Plans and consent use the global board's atomic transaction; only starting practice writes a library run.
  'daily.plan.get': [], 'daily.plan.suggest': [], 'daily.plan.accept': [], 'daily.plan.profile': [], 'daily.plan.complete': [],
  'daily.plan.start': ['runs'],
  'review.reveal': ['runs'], 'review.answer': ['runs', 'decks', 'attempts'], 'review.move': ['runs'], 'review.skip': ['runs'], 'review.queue.edit': ['runs'], 'review.draft.save': ['runs'],
  // The background grade of a practice answer (#1031): its marker, the correction gate, and the one manual change of an AI grade.
  'review.grading': ['runs'], 'review.correction.ack': ['runs'], 'review.grade.adjust': ['runs', 'decks', 'attempts'],
  // Persist `#1156` mistake-reason tags & optional 1-sentence thinkingNote on attempts only (5.0.0 Evolution 4: narrow write lock).
  'attempt.errorReason.set': ['attempts'],
  'study.session.start': ['studySessions'], 'study.session.get': [], 'study.session.list': [],
  'study.session.update': ['studySessions'], 'study.session.artifact.save': ['studySessions'],
  'study.session.pause': ['studySessions'], 'study.session.end': ['studySessions'],
  'study.session.resume': ['studySessions'],
  'study.scene.get': [],
  'study.branch.open': ['runs', 'studySessions'], 'study.branch.return': ['runs', 'studySessions'],
  'study.qa.organize': ['decks', 'inbox', 'studySessions'],
  // The question itself is written by the supplement job it starts (its own writes); these write the session's wait and the round of the new question.
  'study.question.prepare': [], 'study.question.result': [], 'study.question.cancel': [],
  'study.question.wait': ['studySessions'], 'study.question.settle': ['studySessions'], 'study.question.release': ['studySessions'],
  'exam.submit': ['runs', 'decks', 'attempts'], 'focus.set': ['focus'],
  'teach.start': ['teaching'], 'teach.answer': ['teaching'], 'teach.skip': ['teaching'],
  // 用自己的话讲一遍 (#1016) & 题目旁内联苏格拉底带学 (#1316): card-bound learner state; a step, and reopening saved help, record what the drawer showed on the run's unanswered question.
  'teach.retell': ['decks'], 'review.similar': [],
  'socratic.get': ['runs'], 'socratic.step': ['decks', 'runs'],
  'oral.start': ['oralRuns'], 'oral.answer': ['oralRuns'], 'oral.next': ['oralRuns'], 'oral.followup': ['oralRuns'],
  'oral.submit': ['oralRuns', 'decks', 'attempts'],
  'oral.assess': ['oralRuns', 'decks', 'attempts'],
  'coach.profile': ['learner'], 'coach.nudge': ['learner', 'coach', 'inbox'], 'coach.reply': ['learner', 'coach', 'inbox'],
  'coach.feedback': ['feedback', 'learner', 'coach', 'inbox', 'decks', 'drafts', 'runs', 'prepared'],
  'coach.consent': ['learner', 'prepared', 'coach', 'inbox'], 'coach.variants': ['learner', 'prepared', 'coach', 'inbox'], 'coach.rewrite.retry': ['learner', 'coach', 'inbox', 'decks', 'drafts', 'runs'],
  'coach.prepare': ['learner', 'prepared', 'coach', 'inbox'], 'coach.debrief': ['learner', 'runs', 'prepared', 'coach', 'inbox'],
  'coach.forget': ['learner', 'prepared'], 'coach.goal': ['learner'], 'coach.preferences': ['learner'], 'coach.practice': ['learner', 'prepared', 'decks', 'sources', 'runs'],
  'coach.revert': ['coach', 'decks', 'drafts', 'runs'],
  'coach.calibration.get': [], 'coach.calibration.analyze': ['learner'], 'coach.calibration.save': ['learner'],
  'coach.calibration.confirm': ['learner'], 'coach.calibration.buildRequest': [], 'coach.mockPaper.compose': [],
  'capture': ['decks', 'drafts', 'sources', 'inbox'], 'ingest': ['decks', 'drafts', 'sources', 'ingest', 'attempts'], 'ingest.start': ['ingest'], 'ingest.stop': ['ingest'],
  'capture.confirmed': ['decks', 'drafts', 'sources', 'inbox'],
  'workflow.save': ['workflowTemplates'], 'workflow.delete': ['workflowTemplates'],
  'workflow.session.start': ['workflowSessions'], 'workflow.session.record': ['workflowSessions'],
  'workflow.session.material': ['workflowSessions'], 'workflow.session.material.restore': ['workflowSessions'],
  'workflow.session.advance': ['workflowSessions', 'runs'], 'workflow.session.goto': ['workflowSessions'],
  'workflow.session.status': ['workflowSessions'], 'workflow.session.delete': ['workflowSessions', 'runs'],
  'workflow.practice.start': ['workflowSessions', 'runs'], 'workflow.quickstart': ['workflowSessions', 'skeletons'],
  'workflow.feedback': ['workflowSessions'], 'workflow.rescope': ['workflowSessions', 'runs'], 'workflow.guide': ['workflowSessions'], 'workflow.skeleton.generate': ['workflowSessions', 'skeletons'],
  // A lesson's token estimate reads the session and writes nothing (WP27).
  'workflow.teaching.estimate': [],
  'inbox.read': ['inbox'], 'inbox.unread': ['inbox'], 'inbox.open': ['inbox', 'runs', 'prepared', 'decks', 'sources', 'learner'],
  'audio.import': ['inbox', 'audioResults', 'sources'], 'audio.retry': ['inbox', 'audioResults', 'sources'],
  'live.generate': ['audioResults', 'sources'], 'live.save': ['audioResults', 'sources', 'inbox'],
  'audio.subtitles.import': ['inbox', 'audioResults', 'sources'], 'audio.corrections.review': ['inbox', 'audioResults', 'sources'],
  // PDF conversion (MinerU, Marker): the job only writes its inbox letter here; the document itself goes through the materials context.
  'marker.import': ['inbox'], 'marker.settings.get': [], 'marker.settings.set': [], 'marker.local.status': [],
  // One-click Marker setup: a Python environment and the program path in DSH home; nothing in the library.
  'marker.install.plan': [], 'marker.install.start': [], 'marker.install.status': [], 'marker.install.cancel': [], 'marker.install.uninstall': [],
  // One-click local MinerU and optional cloud settings: stored in DSH home; nothing in the library.
  'mineru.settings.get': [], 'mineru.settings.set': [], 'mineru.test': [],
  'mineru.install.plan': [], 'mineru.install.start': [], 'mineru.install.status': [], 'mineru.install.cancel': [], 'mineru.install.uninstall': [],
  'mineru.local.status': [], 'mineru.local.start': [], 'mineru.local.stop': [],
  // The local engine of the live class: a program folder and the install state in DSH home; nothing in the library.
  'live.local.status': [], 'live.local.plan': [], 'live.local.install': [], 'live.local.cancel': [], 'live.local.uninstall': [], 'live.local.select': [],
  // The on-demand system-audio loopback helper of the live class: a program folder and install state in DSH home; nothing in the library.
  'live.loopback.status': [], 'live.loopback.plan': [], 'live.loopback.install': [], 'live.loopback.cancel': [], 'live.loopback.uninstall': [],
  'mineru.import': ['inbox'], 'mineru.retry': ['inbox'],
  // 导入前先让我改: the text of a conversion that waits, in its job folder in DSH home; only the press of 导入 goes on to the import's letter.
  'mineru.edit.read': [], 'mineru.edit.save': [], 'mineru.edit.import': ['inbox'],
  // The conversion history is a folder of job records beside the library's shards (lib/mineru-history.js); no library field is written.
  'mineru.history.list': [], 'mineru.history.remove': [], 'mineru.history.clear': [],
  // Automatic daily/weekly sharded-manifest restore points (#892): stored in `restore-points/`, restored through the store's backup port.
  'sync.export': ['decks'], 'sync.preview': [], 'sync.apply': ['decks', 'attempts'], 'sync.undo': ['decks', 'attempts'],
  'library.restorePoints.list': [], 'library.restorePoints.restore': [],
  // Chunked portable backup upload for >64 MiB backups (#1367-10): temp files outside library state until `restore { uploadId }`.
  'backup.upload.start': [], 'backup.upload.chunk': [], 'backup.upload.finish': [], 'backup.upload.cancel': [],
  // Bounded byte-range read of a verified PDF original: read-only, touches no library state.
  'materials.document.range': [],
  'materials.document.bytes': [],
  'materials.document.applyVisualSlides': ['sources', 'documents'],
  // Cross-process sync metadata and explicit UI refresh signal (no store mutation).
  'library.revision': [], 'library.notifyChanged': [], 'ui.refresh': [],
};
export function writesFor(domain, action) {
  if (actions[action]) return actions[action];
  if (action.startsWith('note.')) return ['notes', 'csdnHome'];
  if (action.startsWith('skeleton.') || action === 'topic.groups.save') return ['skeletons', 'topicGroups'];
  if (action.startsWith('workflow.teaching.') || action.startsWith('workflow.retell.')) return ['workflowSessions'];
  return fields[domain];
}
