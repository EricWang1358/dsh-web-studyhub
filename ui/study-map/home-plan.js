import { ui, uiFormat } from '../i18n.js';
import { hasChatHost } from '../host-copy.js';
import { addSourceAction } from '../components/add-source.js';
import { documentCount } from '../generation-status.js';
import { TERMS } from '../mastery-terms.js';
import { joinMeta, formatDateTime } from '../format.js';
import { JOB_TYPES, isActiveJob, isDeckJob } from '../../lib/contracts/job-contract.js';
import { practiceArgs } from '../learning-navigation.js';
import { freshRoundCount, resolvePracticeSettings } from '../../lib/contracts/store-contract.js';
import { courseMatcher } from '../PageScope.jsx';
import { isVerifiableMaterialSource, roundEndAlternative } from '../method-alternatives.js';
import { readableMaterialItems } from '../document-preview/practice/open-reader-pages.js';

/** The ids of the sample course's records (设置 › 学习画像与引导): its decks, its draft and its first material; the records themselves carry `sample` too. */
export const sampleIdsOf = (data) => new Set([data?.sample?.deckId, data?.sample?.caseDeckId, data?.sample?.draftId, data?.sample?.sourceId].filter(Boolean));

/**
 * Has the learner published a deck of their own? The sample course's decks, a draft and material do not count, and neither does a deck the app made itself
 * (为你定制). The home hides 课程准备 and 今天先做什么 until it is true, so the first screen has one next step.
 */
export const hasOwnDeck = (data) => { const sample = sampleIdsOf(data); return (data?.decks || []).some((deck) => !deck.sample && !deck.systemKind && !sample.has(deck.id)); };

/** Whether a draft is an unpublished new question set (or deck part), not an edit or post-publish leftover repair of an already-published deck. */
export const isFreshDraft = (draft) => Boolean(draft && !draft.editingDeckId && !draft.editorial?.repairOfDeckId && !draft.editorial?.partialEdit);

/** Shared priority truth across next-step guidance (`next-step.js`) and TodayCard (`home-plan.js`): an open practice round (`resume`) outranks `due` reviews and `draft` checks. */
export const HOME_PRIMARY_ORDER = Object.freeze(['resume', 'due', 'draft', 'learn', 'ahead', 'done']);

export function resolveHomePrimary({ resumeOpen = false, due = 0, drafts = 0, ahead = false, size = 0 } = {}) {
  if (resumeOpen) return 'resume';
  if (due > 0) return 'due';
  if (drafts > 0) return 'draft';
  if (!ahead && size > 0) return 'learn';
  if (ahead && size > 0) return 'ahead';
  return 'done';
}

/**
 * What `start` is given for today's path: the current course's round (due, weak, then new, at most the round size), which is the number the home card
 * counts (lib/daily-path.js); every active course's path in 笔试 / 面试 mode and when no course is current. `today` is the snapshot's `data.today`.
 */
export const dailyPathArgs = (today) => practiceArgs(undefined, { fresh: false, ...(today?.course != null ? { course: today.course, daily: true } : {}) });

/**
 * What the home card offers. The card offers exactly one action: a newcomer's
 * next step, else an open run, else today's path of the current course (due,
 * weak, then new: one number, the breakdown counted over the same cards); every
 * other start (the course's next batch, new questions only, the work waiting in
 * other courses) stays reachable as a quiet link beside it. Pure: `actions` are
 * the handlers a click calls and `revealActivity` scrolls the progress card into view.
 *
 * Returns { interview, route, starter, headline, plan, todayAction, alternatives, shownRun,
 * otherRuns, otherCourse, todayLabel }. `todayAction` is { label, run, disabled }: start (or continue) today's own round, even when `plan` resumes another. `plan` is { kind, eyebrow, count, unit,
 * detail, action: { label, run, disabled }, also: [[label, run] | an addSourceAction], more?: [{ handOff: { id, input, lead, what, copyLabel } }], depth }.
 * `more` (the empty card's) waits under 其他开始方式: the home keeps one hand-off to the main chat on its surface (#1696). A handOff entry is drawn by the
 * shared 「发给主会话」 unit (ui/hand-off/), never as a link of its own; `copyLabel` is what its button says where there is no main chat and it copies.
 */
export function buildHomePlan({ data, today, runs, runFor, activeJobs, inFocus, actions, revealActivity, revealDrafts, guidedSession, host }) {
  const { start, resume, openDraft, addSource, importLibrary, generateFromSources, onCoachPractice, onWeakPoints, onCourseSettings, onAdvanceStage, onPickPages } = actions;
  const todayRun = runFor(today.scope ?? []);
  const interview = false;
  const methodCourse = !interview ? (today.course ?? data.focus?.course ?? '') : '';
  const focusMethod = !interview && data.focus?.method?.own
    && (!methodCourse || !data.focus.method.course || data.focus.method.course === methodCourse)
    ? data.focus.method
    : null;
  const stageOneStart = Boolean(focusMethod && focusMethod.index === 0 && (focusMethod.counts?.answered ?? 0) === 0);
  /* No decks yet: the card walks a newcomer from materials to a first deck
     (D1): add a material → generate from it → check and publish the draft.
     JSON import stays one link away for people who already have questions.
     A course that already has its own confirmed 学法 (`focusMethod`) renders the stage card instead. */
  const sampleIds = sampleIdsOf(data), own = (item) => !item.sample && !sampleIds.has(item.id);
  const workingDraftIds = new Set((data.jobs || []).filter((job) => isActiveJob(job) && isDeckJob(job)).map((job) => job.draftId).filter(Boolean));
  const hasCourseScope = methodCourse !== '' || Boolean(data.focus?.courses?.length && data.focus?.course !== undefined);
  const withinDraftScope = hasCourseScope ? courseMatcher(data, methodCourse) : () => true;
  const pendingDrafts = (data.drafts || []).filter((draft) => isFreshDraft(draft) && own(draft) && !draft.archived && !workingDraftIds.has(draft.id) && withinDraftScope(draft.course ?? draft.folder ?? ''));
  const pendingDraftCards = pendingDrafts.reduce((sum, draft) => sum + Math.max(0, Number(Array.isArray(draft.cards) ? draft.cards.length : (draft.cardCount ?? draft.count)) || 0), 0);
  const latestPendingDraft = pendingDrafts.at(-1) || null;
  const ownSources = (data.sources || []).filter(own);
  const withinMethodCourse = methodCourse ? courseMatcher(data, methodCourse) : () => true;
  const courseSources = focusMethod ? ownSources.filter((source) => isVerifiableMaterialSource(source)
    && (Array.isArray(source.courses) ? source.courses.some(withinMethodCourse) : withinMethodCourse(source.course ?? ''))) : [];
  const newestDraft = (data.drafts || []).filter(own).at(-1);
  const courseDraft = focusMethod
    ? (data.drafts || []).filter(own).filter((draft) => !methodCourse || withinMethodCourse(draft.course ?? draft.folder ?? '')).at(-1) || (!methodCourse ? newestDraft : null)
    : null;
  const starterSources = focusMethod && methodCourse ? courseSources : ownSources;
  const materials = documentCount(starterSources), starterDraft = focusMethod && methodCourse ? courseDraft : newestDraft;
  const generating = activeJobs.some((job) => job.type !== JOB_TYPES.DRAFT_REPAIR);
  const jsonLink = [ui('已有题目？导入 JSON 题组'), importLibrary];
  const methodNeedsFirstDeck = Boolean(focusMethod && !stageOneStart && !today.ahead && today.size === 0 && (focusMethod.counts?.cards ?? 0) === 0);
  /* The sample course (设置 › 学习画像与引导) can stay after its tour; it is not the learner's library, so its material, its draft and its decks neither hide the way to a first deck of their own nor tick a step of it. */
  const starter = (!hasOwnDeck(data) && !(stageOneStart && !today.ahead)) || methodNeedsFirstDeck
    ? starterDraft ? { kind: 'empty', step: 2, eyebrow: ui('下一步'), headline: ui('检查草稿，就能开始练习'),
      count: Math.max(0, Number(starterDraft.cards?.length ?? starterDraft.cardCount ?? 0)), unit: ui('题草稿'), detail: ui('草稿已生成'),
      title: ui('草稿已生成'), next: ui('草稿里的每道题都能修改。出题时已审阅过，发布时再检查一遍题目的结构。'),
      action: { label: ui('检查草稿'), run: () => openDraft(starterDraft) }, also: [jsonLink] }
      : generating ? { kind: 'empty', step: 1, eyebrow: ui('正在出题'), headline: ui('第一组题正在生成'),
        title: ui('正在出第一组题'), next: ui('出题在后台进行，离开这一页也不会中断；完成后草稿会出现在上方。'),
        action: { label: ui('查看进度'), run: revealActivity }, also: [] }
        : materials ? { kind: 'empty', step: 1, eyebrow: ui('下一步'), headline: ui('用资料出第一组题'),
          title: uiFormat('{0} 份资料已就绪', [materials]), next: ui('选好资料、题型和题数，AI 出题后会逐题检查，再交给你确认。'),
          action: { label: uiFormat('用这 {0} 份资料出题', [materials]), run: () => generateFromSources?.(starterSources.map((source) => source.id)) },
          also: [addSourceAction(addSource, { more: true }), jsonLink] }
          : { kind: 'empty', step: 0, eyebrow: ui('开始'), headline: ui('从一份资料开始'),
            title: ui('还没有资料'), next: ui('添加讲义、笔记或 PDF，AI 会据此出题；发布后这里会给出学习路径。'),
            action: { ...addSourceAction(addSource), run: addSource },
            // A file already in the workspace: the main chat adds it and makes a first set from it (the hand-off plan item 5; offered with or without a
            // chat: without one the message is copied).
            also: [jsonLink], more: [{ handOff: { id: 'import.file', input: { purpose: 'material', goal: 'generate', area: '学习库' }, lead: '用工作区里的文件出题：',
              what: '让主会话把工作区里的文件加为资料，再出 10 道题；文件在输入框里用 @ 选', copyLabel: '复制「用文件出题」的话',
              copyLead: '用这台电脑上的文件出题：', copyWhat: '复制提示词交给能读这台电脑文件的外部 AI：让它把你指定的文件加为资料，再出 10 道题' } }] }
    : null;
  const breakdown = [
    today.due && uiFormat('{0} 题到期', [today.due]),
    today.weak && uiFormat('{0} 题薄弱', [today.weak]),
    today.new && uiFormat('{0} 题未学', [today.new]),
  ].filter(Boolean);
  const later = today.more > 0 ? uiFormat('另有 {0} 题留到下一轮', [today.more]) : '';
  const dailyRoundSize = resolvePracticeSettings(data.settings?.practice).roundSize;
  const catchUp = !today.ahead && Number.isFinite(today.dueTotal) && today.dueTotal >= dailyRoundSize * 3
    ? uiFormat('到期 {0} 题，按每天 {1} 题约 {2} 天清完；先练还记得住的', [today.dueTotal, dailyRoundSize, Math.ceil(today.dueTotal / dailyRoundSize)])
    : '';
  // One round of new questions is the round size of 设置 › 练习与复习节奏 (#1009): the label counts it and the button starts it.
  const roundSize = freshRoundCount(data.settings?.practice);
  const freshCount = Math.min(roundSize, data.focus?.fresh?.length || 0);
  const todayLabel = formatDateTime(new Date(), 'longDay');
  const startFresh = () => start({ mode: 'new', currentCourse: true, count: roundSize, fresh: true });
  const startPath = () => (todayRun ? resume(todayRun.id) : start(dailyPathArgs(today)));
  const startEverywhere = () => start(practiceArgs(undefined, { fresh: false }));
  const startFocusOnly = () => start(practiceArgs(undefined, { ...(today?.course != null ? { course: today.course } : {}), focusOnly: true, fresh: true }));
  // 课程路线 (class mode): an unfinished batch first, else the next batch in chapter order.
  const route = !interview ? data.focus?.route : null;
  const courseRun = route && runs.find((r) => r.purpose === 'course' && r.course === route.course);
  const startCourse = () => (courseRun ? resume(courseRun.id) : start({ mode: 'course' }));
  const flowLink = [];
  const scopeSources = hasCourseScope
    ? ownSources.filter((source) => (Array.isArray(source.courses) ? source.courses.some(withinDraftScope) : withinDraftScope(source.course ?? '')))
    : ownSources;
  const pickPagesItems = readableMaterialItems(scopeSources.length ? scopeSources : ownSources);
  const pickPagesSourceIds = pickPagesItems.map((item) => item.pages[0]?.sourceId ?? item.sourceIds[0]).filter(Boolean);
  const canPickPages = !interview && !starter && (today.new > 0 || freshCount > 0) && pickPagesItems.length > 0 && typeof onPickPages === 'function';
  /* The ways to start that are not the round: the course's next batch (chapter order), new questions only, reader page-picking, and whatever waits in the other courses. */
  const otherStarts = [
    ...(!interview && today.focusTotal > 0 ? [[uiFormat('只练重点 · {0} 题', [today.focusTotal]), startFocusOnly, ui('只练当前课程标记为重点的题目。')]] : []),
    ...(route?.next ? [[uiFormat('课程下一批 · {0} 题', [route.next.fresh + route.next.reviews]), startCourse, ui('按课程路线逐章顺推：从第一个未学完的章顺次推进，并夹带最多 5 道已学章节的巩固题。')]] : []),
    ...(!interview && freshCount ? [[uiFormat('只学当前课程新题 · {0} 题', [freshCount]), startFresh, ui('只抽当前课程的新题：按题组章序与章内资料位置顺序推进，不含到期和薄弱旧题。')]] : []),
    ...(canPickPages ? [[ui('打开资料按页做题'), () => onPickPages(pickPagesSourceIds), ui('按资料页码精准选页做题，避免抽到还没学到的后面章节。')]] : []),
    ...flowLink,
    ...(today.elsewhere > 0 ? [[uiFormat('其他课程另有 {0} 题到期或薄弱 · 一起学', [today.elsewhere]), startEverywhere, ui('把其他活跃课程的到期与薄弱题并入同一轮复习。')]] : []),
  ];
  const openMethodOrImport = onCourseSettings && data.focus?.courseId ? () => onCourseSettings(data.focus.courseId) : addSource;
  const stageOneCard = () => {
    if (today.size > 0) {
      return { kind: 'path', eyebrow: ui('第 ① 阶段'), count: today.size, unit: ui('题待学'),
        detail: joinMeta([breakdown.join(' · '), later, catchUp]),
        action: { label: ui('开始第 ① 阶段'), run: startPath, disabled: false }, also: otherStarts };
    }
    if (courseDraft) {
      return { kind: 'clear', eyebrow: ui('第 ① 阶段'), count: Number(courseDraft.cards?.length ?? courseDraft.cardCount ?? 0), unit: ui('题草稿'),
        detail: ui('第一批题已生成草稿，检查并发布后即可开始练习。'),
        action: { label: ui('开始第 ① 阶段'), run: () => openDraft?.(courseDraft), disabled: !openDraft }, also: otherStarts };
    }
    if (generating) {
      return { kind: 'clear', eyebrow: ui('第 ① 阶段'), count: 0, unit: ui('题待学'),
        detail: ui('第一批题正在生成，完成后检查草稿即可发布。'),
        action: { label: ui('查看进度'), run: revealActivity, disabled: !revealActivity }, also: otherStarts };
    }
    if (courseSources.length > 0 && generateFromSources) {
      return { kind: 'clear', eyebrow: ui('第 ① 阶段'), count: documentCount(courseSources), unit: ui('份资料'),
        detail: focusMethod?.stage?.name ? uiFormat('第 1 阶段：{0}', [focusMethod.stage.name]) : ui('资料已就绪，可以先出第一阶段题组。'),
        action: { label: ui('开始第 ① 阶段'), run: () => generateFromSources(courseSources.map((source) => source.id)), disabled: false }, also: otherStarts };
    }
    return { kind: 'clear', eyebrow: ui('第 ① 阶段'), count: 0, unit: ui('题待学'),
      detail: ui('还没有资料 · 导入，或请主会话起草'), desktop: { detail: ui('还没有资料 · 导入，或复制提示词让外部 AI 起草') },
      action: { label: ui('开始第 ① 阶段'), run: openMethodOrImport || startPath, disabled: !openMethodOrImport }, also: otherStarts };
  };
  const viewPendingDrafts = revealDrafts || (openDraft && latestPendingDraft ? () => openDraft(latestPendingDraft) : undefined);
  const pendingDraftCard = () => ({
    kind: 'clear',
    eyebrow: ui('待发布草稿'),
    count: pendingDraftCards || pendingDrafts.length,
    unit: pendingDraftCards ? ui('题草稿') : ui('份草稿'),
    detail: pendingDrafts.length === 1
      ? (latestPendingDraft?.title ? uiFormat('「{0}」发布后就能开始练习和计入复习。', [latestPendingDraft.title]) : ui('有 1 份草稿待检查发布'))
      : uiFormat('有 {0} 份草稿待检查发布', [pendingDrafts.length]),
    action: pendingDrafts.length === 1
      ? { label: ui('检查并发布'), run: () => openDraft?.(latestPendingDraft), disabled: !openDraft }
      : { label: ui('查看待发布草稿'), run: viewPendingDrafts || startPath, disabled: !viewPendingDrafts },
    also: [...(today.ahead && today.size ? [[ui('提前巩固'), startPath]] : []), ...otherStarts],
  });
  const base = starter
    ? starter
    : courseRun
      ? { kind: 'resume', eyebrow: ui('继续课程'), title: courseRun.title, count: courseRun.total - courseRun.index, unit: ui('题未完成'),
        detail: uiFormat('这一批已做到第 {0} / {1} 题', [courseRun.index + 1, courseRun.total]),
        action: { label: ui('接着学'), run: startCourse }, also: otherStarts.filter(([, run]) => run !== startCourse) }
      : todayRun
        ? { kind: 'resume', eyebrow: ui('继续今日'), title: todayRun.title, count: todayRun.total - todayRun.index, unit: ui('题未完成'),
          detail: uiFormat('已做到第 {0} / {1} 题', [todayRun.index + 1, todayRun.total]),
          action: { label: ui('继续学习'), run: startPath }, also: otherStarts }
        : stageOneStart && !today.ahead
          ? stageOneCard()
          : (!today.size || today.ahead) && pendingDrafts.length
            ? pendingDraftCard()
            : today.ahead
              ? { kind: today.size ? 'path' : 'clear', ahead: true, eyebrow: ui('提前巩固'),
                count: today.size, unit: ui('题可提前练'),
                detail: today.size ? ui('今日已完成，可提前巩固') : ui('今天的任务都完成了'),
                action: { label: ui('提前巩固'), run: startPath, disabled: !today.size },
                also: otherStarts }
              : { kind: today.size ? 'path' : 'clear', eyebrow: ui('今日学习'),
                count: today.size, unit: ui('题待学'),
                detail: today.size ? joinMeta([breakdown.join(' · '), later, catchUp]) : ui('这里还没有可以学的题'),
                action: { label: ui('开始今日学习'), run: startPath, disabled: !today.size },
                also: otherStarts };
  /* The run the learner was last inside (the rail's 回到题目) outranks a new
     batch: a deck, topic or 为你定制 run left half done must not sink into
     the fold below while the big button quietly starts something else. */
  const lastRunFound = data.decks.length ? runs.find((r) => r.id === data.lastRun?.id) : null;
  // A half-done practice in a parked course is not pushed as 接着做; it stays in the list below with its state.
  const lastOpen = lastRunFound && !lastRunFound.inactive ? lastRunFound : null;
  /* A semester holds several courses and any of them may be the one left half
     done, so a run from outside the course in the heading names its course
     instead of being held back. System decks (为你定制) belong to no course. */
  const otherCourse = (r) => {
    const courses = new Set((r.deckIds || [r.deckId]).map((id) => data.decks.find((d) => d.id === id)).filter((d) => d && !d.systemKind).map((d) => d.course));
    const [course] = courses;
    return courses.size === 1 && (interview || !inFocus(course ?? '')) ? course : '';
  };
  const inCurrentCourse = (r) => (r.deckIds || [r.deckId]).map((id) => data.decks.find((d) => d.id === id)).some((d) => d && !d.systemKind && inFocus(d.course ?? ''));
  const baseLink = base.kind === 'path' ? (stageOneStart ? base.action.label : uiFormat(today.ahead ? '提前巩固 · {0} 题' : '今日学习 · {0} 题', [base.count])) : (stageOneStart || methodNeedsFirstDeck) && base.action && !base.action.disabled ? base.action.label : '';
  const resumeLastOpen = Boolean(lastOpen && lastOpen !== courseRun && lastOpen !== todayRun && !((stageOneStart || methodNeedsFirstDeck) && !inCurrentCourse(lastOpen)));
  const plan = resumeLastOpen
    ? { kind: 'resume', eyebrow: ui('接着上次'), title: [otherCourse(lastOpen), lastOpen.title].filter(Boolean).join(' › '),
      count: lastOpen.total - lastOpen.index, unit: ui('题未完成'), detail: uiFormat('已做到第 {0} / {1} 题', [lastOpen.index + 1, lastOpen.total]),
      action: { label: ui('接着做'), run: () => resume(lastOpen.id) },
      also: [...(baseLink ? [[baseLink, base.action.run]] : []), ...base.also.filter(Array.isArray).filter(([label]) => label !== baseLink)] }
    : base;
  const shownRun = plan === base ? courseRun || todayRun : lastOpen;
  const primarySlot = resolveHomePrimary({ resumeOpen: Boolean(shownRun), due: today.due, drafts: pendingDrafts.length, ahead: Boolean(today.ahead), size: today.size });
  const headline = starter ? starter.headline
    : primarySlot === 'resume' ? ui('有一组练习没做完')
      : today.ahead ? (pendingDrafts.length ? ui('检查草稿，就能开始练习') : today.size > 0 ? ui('今天的任务都完成了 · 可提前巩固') : ui('今天的任务都完成了'))
        : breakdown.join(' · ') || (pendingDrafts.length || (stageOneStart && courseDraft) ? ui('检查草稿，就能开始练习') : stageOneStart && generating ? ui('第一组题正在生成') : ui('这个范围里还没有可学习的题'));
  /* The other ways to start (new questions, due review, the flow, personalised questions, weak points) sit under one folded
     line: the card is the one thing to continue, the recommendation the one next step. */
  const alternatives = [
    // (only the plain links of `also` become links of the fold)
    ...plan.also.filter(Array.isArray).map(([label, run, hint]) => (hint ? [label, run, hint] : [label, run])),
    ...(data.coach?.ready > 0 && onCoachPractice ? [[uiFormat('刷 {0} 道为你定制的题', [data.coach.ready]), onCoachPractice,
      ui('从你答错、标记太简单/太难和只练了概念的地方出发，换成具体场景再练一遍。')]] : []),
    ...(today.weak > 0 && onWeakPoints ? [[uiFormat('{0} 题薄弱 · 看错题与待巩固', [today.weak]), onWeakPoints, ui(TERMS.weak.hint)]] : []),
  ];
  // Cards visible behind the top one: the stack is as thick as the day.
  plan.depth = plan.kind === 'empty' ? 0 : Math.min(2, Math.max(0, (plan.count || 0) - 1));
  plan.methodAlt = !starter && !shownRun && Boolean(today.ahead) && methodCourse ? roundEndAlternative(data, methodCourse, { guidedSession, canChat: hasChatHost(host) }) : null;
  plan.pickPages = !starter && !today.ahead && today.new > 0 && pickPagesItems.length > 0 && typeof onPickPages === 'function'
    ? {
      note: ui('还没学完全文？'),
      label: ui('去资料选页做题'),
      detail: ui('打开资料阅读器，翻到正在看的那一章或那几页，点「做这几页的题」，就不会抽到后面的未学页。'),
      run: () => onPickPages(pickPagesSourceIds),
    }
    : null;
  /* 本轮设置 (#1010, ui/review/RoundSetup.jsx): the popover beside the start button, offered only where the button starts a round (a round to resume is resumed as it is).
     The button itself is untouched: `plan.action` stays what it was, and `base` is exactly the arguments it sends. */
  plan.roundSetup = plan.kind === 'path' && !plan.action?.disabled && !todayRun
    ? { data, context: { course: today.course ?? undefined, scope: undefined, base: dailyPathArgs(today) }, chapterRefs: today.course != null ? today.scope ?? [] : [], start }
    : null;
  plan.stageAdvance = !starter && focusMethod?.own && focusMethod.gate?.ready && focusMethod.nextStage
    ? {
      course: methodCourse,
      courseId: data.focus?.courseId || '',
      currentIndex: focusMethod.index,
      targetIndex: focusMethod.index + 1,
      nextStageName: focusMethod.nextStage.name,
      note: ui('这一阶段检验已达八成，可以推进：'),
      label: uiFormat('进入下一阶段：{0}', [focusMethod.nextStage.name]),
      run: onAdvanceStage ? () => onAdvanceStage({ course: methodCourse, courseId: data.focus?.courseId || '', targetIndex: focusMethod.index + 1 }) : null,
    }
    : null;
  /* Today's own round (due, weak, then new), whatever else the card resumes: the 下一步 card's facts are about these questions, so its button starts this. */
  const todayAction = { label: todayRun ? ui('继续学习') : stageOneStart && today.size > 0 && !today.ahead ? ui('开始第 ① 阶段') : today.ahead ? ui('提前巩固') : ui('开始今日学习'), run: startPath, disabled: !today.size };
  return { interview, route, starter, headline, plan, todayAction, alternatives, shownRun, otherRuns: runs.filter((r) => r !== shownRun), otherCourse, todayLabel };
}
