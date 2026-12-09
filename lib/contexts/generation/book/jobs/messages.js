/* The wording of a 复习全书 build, in the language the learner asked it in. Chinese is the source text; English sits beside it, so no entry is needed in
   lib/application-messages-en.js. This is the only file of the folder that holds such text. */
import { say } from '../../shared.js';
import { inventoryStageText } from '../../inventory/messages.js';

export const BOOK_JOB_TITLE = '生成复习全书';
export const PRACTICE_LABELS = { zh: '试一试 / 核对', en: 'Try it / Check' };

/** The name of the notes record of a course. */
export const notesTitle = (language, course) => say(language, `复习全书 · ${course || '未分类课程'}`, `Review book · ${course || 'Uncategorised'}`);
/** The name of the task in the console. */
export const jobTitle = (language, course) => say(language, `生成复习全书 · ${course || '未分类课程'}`, `Write the review book · ${course || 'Uncategorised'}`);

const OUTLINE_STAGE = {
  cluster: ['整理总纲：把清点出的概念归成知识点', 'Organising the outline: grouping the inventory into knowledge points'],
  order: ['整理总纲：排章节', 'Organising the outline: arranging the chapters'],
  map: ['整理总纲：把资料归成知识点', 'Organising the outline: grouping the materials'],
  reduce: ['整理总纲：排章节', 'Organising the outline: arranging the chapters'],
  paper: ['整理总纲：对照样卷', 'Organising the outline: reading the sample papers'],
  saving: ['整理总纲：检查', 'Organising the outline: checking'],
};

/** What the model writes after anything that is not in the materials (the writing brief asks for exactly this mark). */
export const outsideMark = language => say(language, '（资料以外）', '(beyond the materials)');
/** How the writer names a must item at its first explanation, so the program finds it: the material's own name verbatim, a bilingual one as 中文（English）. */
export const namingRule = language => say(language,
  'Where a must item is first explained, write its name exactly as the checklist gives it; when the material names it in English, write it once as '
    + '中文（English）, e.g. 威胁建模（threat modelling）.',
  'Where a must item is first explained, write its name exactly as the checklist gives it (a name in another language once with its gloss in brackets).');

export function stageText(language, stage, state) {
  const { leaves } = state, exam = `${Math.min(state.exam.done + 1, state.exam.total)}/${state.exam.total}`;
  const kit = state.kit ? `${Math.min(state.kit.done + 1, state.kit.total)}/${state.kit.total}` : '';
  const outline = OUTLINE_STAGE[state.outline?.stage];
  const kept = state.kept ? say(language, `，沿用 ${state.kept} 个没变的`, `, ${state.kept} unchanged kept`) : '';
  const short = state.short ? say(language, `；${state.short} 个未达标（缺的概念已标出，「补漏」只补这些）`,
    `; ${state.short} short (the missing concepts are marked; Fill the gaps does only those)`) : '';
  const dropped = state.dropped ? say(language, `；${state.dropped} 处引文在原文里找不到，已去掉`, `; ${state.dropped} quote(s) not found in the original were left out`) : '';
  const cards = state.cards?.made ? say(language, `；补了 ${state.cards.made} 张术语卡`, `; ${state.cards.made} term cards added`) : '';
  const pairs = state.confusables?.made ? say(language, `；写了 ${state.confusables.made} 组易混概念对照`, `; ${state.confusables.made} confusable pairs compared`) : '';
  const missed = state.missed ? say(language, `；${state.missed} 处没写成，下次「更新全书」只补这些`, `; ${state.missed} part(s) not written; Update the book does only those`) : '';
  // The sample (#710): its two points, then the book waits for the learner (the Job ends; the next build writes the rest).
  if (state.sample && stage === 'write') return say(language, `正在写样例：${leaves.done}/${leaves.total} 个知识点（写、审阅、修复）`,
    `Writing the sample: ${leaves.done}/${leaves.total} knowledge points (write, review, repair)`);
  if (state.sample?.ready && stage === 'complete') return state.sample.written
    ? say(language, `样例已写好，等你看过再生成其余 ${state.sample.rest} 个（样例 ${state.sample.points} 个知识点）`,
      `Sample written, waiting for you to build the other ${state.sample.rest} (the sample: ${state.sample.points} knowledge points)`)
    : say(language, '样例没写成：模型没有给出可用的讲解；可以重做样例', 'The sample was not written: the model gave no usable explanation. You can make it again');
  return {
    queued: say(language, '等待开始', 'Waiting to start'),
    checking: say(language, '正在查看这门课的总纲和资料', 'Looking over the course outline and materials'),
    inventory: inventoryStageText(language, state.inventory ?? { done: 0, total: 0, failed: 0 }),
    outline: outline ? say(language, outline[0], outline[1]) : say(language, '正在整理总纲', 'Organising the outline'),
    place: say(language, '正在把没归位的概念放进知识点', 'Placing the concepts no knowledge point holds'),
    write: say(language, `正在写、审阅、修复讲解：${leaves.done}/${leaves.total} 个知识点（达标 ${leaves.ok}，未达标 ${leaves.short}）`,
      `Writing, reviewing and repairing: ${leaves.done}/${leaves.total} knowledge points (${leaves.ok} complete, ${leaves.short} short)`),
    cards: say(language, `正在补术语卡（只读已写好的讲解）${Math.min(state.cards.done + 1, state.cards.total)}/${state.cards.total}`,
      `Adding term cards from the written explanations ${Math.min(state.cards.done + 1, state.cards.total)}/${state.cards.total}`),
    confusables: say(language, `正在写易混概念对照 ${Math.min(state.confusables.done + 1, state.confusables.total)}/${state.confusables.total}`,
      `Comparing confusable concepts ${Math.min(state.confusables.done + 1, state.confusables.total)}/${state.confusables.total}`),
    exam: say(language, `正在写考情 ${exam}`, `Writing what the sample papers test ${exam}`),
    kit: say(language, `正在按样卷题型写答题模板 ${kit}`, `Writing the answer templates by question type ${kit}`),
    saving: say(language, '正在检查并保存', 'Checking and saving'),
    complete: state.unchanged ? say(language, '复习全书已是最新，没有改动', 'The review book is up to date; nothing changed')
      : `${say(language, `复习全书已保存：${state.saved} 个知识点${kept}`, `Review book saved: ${state.saved} knowledge points${kept}`)}${cards}${pairs}${short}${dropped}${missed}`,
    cancelled: say(language, '已取消，没有保存复习全书（已读的资料清点会沿用）', 'Cancelled; no review book was saved (the inventory read so far is kept)'),
    paused: say(language, '已暂停，点「继续」接着做', 'Paused; resume to go on'),
  }[stage] ?? '';
}
export const FAILURES = Object.freeze({
  previewEmpty: language => say(language, '这次没能写出可读的样例。请检查课程资料后重试。', 'The build did not produce a readable sample. Check the course materials and try again.'),
  outlineChanged: language => say(language, '总纲在这个任务开始之后变过了，这个任务不能接着做，没有保存讲解。要更新，请重新点「更新全书」',
    'The outline changed after this task began, so it cannot go on and saved no explanation. To update, press Update the book again'),
  unreadable: (language, where) => say(language,
    `${where}时模型两次都没有给出可用的答案，没有保存复习全书；可以重试，已完成的部分会沿用`,
    `The model gave no usable answer twice while ${where}; no review book was saved. You can retry; what was done is kept`),
  saveInvalid: language => say(language, '复习全书没能保存：写出的内容没有通过检查。没有保存任何内容；可以重试，已完成的部分会沿用',
    'The review book could not be saved: what was written did not pass the checks. Nothing was saved. You can retry; what was done is kept'),
  saveFailed: language => say(language, '复习全书没能保存到资料库。没有保存任何内容；可以重试，已完成的部分会沿用',
    'The review book could not be saved to the library. Nothing was saved. You can retry; what was done is kept'),
});

export const REFUSALS = Object.freeze({
  'course-book-no-course': language => say(language, '请先选一门课程再生成复习全书', 'Choose a course before writing its review book'),
  'course-book-no-materials': language => say(language, '这门课还没有资料，没有可讲解的', 'This course has no materials to explain yet'),
  'course-book-no-book': language => say(language, '这门课还没有复习全书，没有可补术语卡的', 'This course has no review book yet, so there is nothing to add term cards to'),
  'course-book-needs-newer': (language, { needs, running } = {}) => say(language,
    `这本书是更新版本的 StudyHub 写的：更新它至少要 ${needs}，现在是 ${running}。请升级后再更新；没有写入任何内容`,
    `This book was written by a newer StudyHub: updating it needs at least ${needs}, and this is ${running}. Please upgrade first. Nothing was written`),
  'course-book-outline-running': language => say(language, '总纲正在整理；整理完再生成复习全书', 'The course outline is being organised; write the review book when it is done'),
  'course-book-part-outline': language => say(language, '按章生成要先有最新的总纲：先点「生成总纲」或「重新整理」（只清点资料、排章节，不写讲解），再选章节。没有开始生成',
    'Building by chapter needs a current outline: press Generate outline or Reorganise (they read the materials and arrange the chapters, no explanations), then pick. '
      + 'Nothing was started'),
  'course-book-part-invalid': language => say(language, '选的章节不在现在的总纲里（总纲可能刚整理过）：重新选章节，或者不选、生成整本。没有开始生成',
    'The chapters picked are not in the outline as it is now (it may have just been organised again): pick again, or build the whole book. Nothing was started'),
  'course-book-preview-unavailable': language => say(language, '当前课程已有复习内容，或课程设置不生成讲解。请重新打开复习全书查看。',
    'This course already has review content or its settings exclude explanations. Reopen the review book to check.'),
  'course-book-preview-changed': language => say(language, '这门课的资料或设置有变化。请重新查看本次用量后再确认。',
    'This course’s materials or settings have changed. Check the estimate again before starting.'),
  'course-book-sample-stale': language => say(language, '样例写好以后设置改过了（详尽程度或语言），它不再代表现在的效果：请先重做样例。没有开始生成',
    'The settings (detail level or language) changed after the sample was written, so it no longer shows what you would get: make the sample again first. Nothing was started'),
  'executor-unavailable': language => say(language, '后台执行器暂时不可用，请稍后再试', 'The background task service is not available; try again later'),
  'capability-unverified': language => say(language, '共享的模型额度还没有验证，暂时不能生成复习全书', 'Shared provider quota is not verified for this task yet'),
  'scope-unloaded': language => say(language, '学习插件正在关闭，没有开始', 'The study plugin is shutting down, so this was not started'),
});

/** The description of the build call in the contract (what a tool or a person reads about it). */
export const BUILD_DESCRIPTION = [
  'Write the review book (复习全书) of one course as one background job, a quality workflow: (1) the inventory of every page range of every material (parallel at ',
  'the text concurrency, quotes checked word for word, an unchanged range never read again); (2) the course outline (总纲) built from it when it is missing, out of ',
  'date or not built from it; (3) per knowledge point a must-cover checklist of its items (by the detail level `coverage`); (4) every point written in parallel ',
  'from its own pages (a big one in passes), reviewed by an independent call and repaired at most twice; a point still missing concepts is kept and marked short, ',
  'and the job ends partial; (5) 考情 and an exam answer kit (answer templates by question type, a question-signal matrix) with sample papers ',
  '(recognised by name and used by default; `papers` overrides: each the key, document id ',
  'or a page id of a material of the course, the pages of one material one paper); (6) one write of the notes, their ',
  'coverage and a glossary. A rebuild asks only what changed or is short; `point` fills the gaps of one point. The book is a reference, never course material. ',
  '`cards: true` adds term cards (术语卡) to the points that have none, from their written text: no text, cite or coverage changes, one call per batch of about ',
  'ten points. After the cards, a build compares each pair of cards the book calls opposite or parallel (易混概念: what each is, when to use it, the key difference, the ',
  'common mistake; one call per ten pairs, a comparison already written from the same cards kept) and `cards: true` writes those too; with `estimate: true` it only ',
  'answers { status: "estimate", points, pairs, calls }, and with nothing to card or compare { status: "nothing" } and no task. ',
  'Refusals carry a code (course-book-no-course, course-book-no-materials, course-book-no-book, course-book-outline-running, course-book-needs-newer, ',
  'and the outline\'s own) and cost nothing. ',
  '`rebuildOutline: true` over the learner\'s own text in the book is refused (course-outline-book-confirm) until `confirm: true`: ask the learner first. ',
  'A build with many points to write first writes a SAMPLE of two (a typical and a heavy one) the whole way, saves them in the book with the scale of the rest ',
  '(calls, tokens, time; no prices) and ends partial; `sample: "confirm"` then keeps them and writes the rest in their style (refused with course-book-sample-stale ',
  'when the detail level or language changed since), another build without it makes the sample again, and `sample: "skip"` writes the whole book at once. ',
  'For a course with no book, `sample: "preview"` writes at most two explanations and leaves the rest for a separate build. First ask with `estimate: true`, ',
  'then send the returned `previewKey` to confirm this scope. If the outline needs organising, its work is estimated separately from the explanations. ',
  '`chapters` (ids of top-level nodes of the current outline) builds only those chapters: only their points are written and their materials read, every other ',
  'point is kept as it is; refused with course-book-part-outline without a current outline and course-book-part-invalid for an id it does not have. ',
  'With `estimate: true` (no `cards`) it only answers { status: "estimate", scale: { points, chapters, sample, calls, readTokens, writeTokens, totalTokens } } ',
  '(no scale while the outline ',
  'is still to organise): the points it would write, the calls (low: one write and one review a unit; high: every repair) and the material they read; no prices.',
].join('');
