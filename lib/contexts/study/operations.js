import { currentCourse, freshCardsForDecks, setFocus } from "../../focus.js";
import { parseJson } from "../../generation.js";
import { get, id, required } from "../../util.js";
import { findCard, prerequisiteView } from "../../prereq.js";
import { notify } from "../../inbox.js";
import { latestOutcomes, latestDirectAttempts, isWeakForLearner, scopeKey, planPath, cardLevel, cardLevelFromOutcome, isFreshCard, isDue } from "../../mastery.js";
import { wrongBookEvidence, wrongBookRecheck } from "./wrong-book-evidence.js";
import { translateSource, translateCard } from "../../translation.js";
import { extractCardTerms } from "./card-terms.js";
import { coursePromptTerms } from "../courses/contracts.js";

import { slayCard, restoreSlainCard, isSlayDeck } from "../../slay.js";
import { pruneSkeletonRefs } from "../../skeleton.js";
import { initialReview, optionOrder, shuffled, gradeCloze, schedule } from "../../domain.js";
import { hasOptions, isExamKind, isGraded, oneAnswer } from "../../card-kinds.js";
import { learningScope, learningState } from "../../learning-scope.js";
import { checkedLimitMinutes, examExpired, leaveQuestion, questionSpentMs } from "../../exam-timing.js";
import { answerElapsedMs } from "../../answer-time.js";
import { getTeaching, startTeaching, answerTeaching, skipTeaching, checkRetell, retellRecord } from "../../teaching.js";
import { getCardSocraticView, evaluateCardSocraticStep, commitCardSocraticStep, socraticViewRecordsHelp, recordSocraticViewHelp } from "./socratic-inline.js";
import { recommendSimilar } from "../../recommend.js";
import { evidenceWindows } from "../../coach.js";
import { cardScope, letterScope } from '../../runtime/write-scope.js';
import { substance, applyCardContent, patchContent, convertContent, revertShape, syncReviewEntry, CASE_KIND_LOCKED } from '../../card-content.js';
import { roleExamQuestions, examReport, submittedExam, startCourseRun, staleReviewEntries, currentCard, runOpen, runKey, runTouches, solution } from '../../study-state.js';
import { roundLookBack } from './round-look-back.js';
import { cardScheduleSettings } from '../../card-schedule.js';
import { stateFocusPredicate } from '../../focus-points.js';
import { rubricInput, gradeCase, gradeTaskStatic, commitRubricGrade, checkedAnswer, normalizeRunId, entryOf, settlePrerequisiteCredit } from '../../rubric-grading.js';
import { resolveCourseProfile, isCaseDeck, casePaperSettings, cleanHighlights, cleanTimings, scenarioParagraphs, CASE_LIMITS, normalizeTaskStaticCheck, taskCheckSatisfied, isEnglish } from '../../case-study.js';
import { courseOf } from '../../focus.js';
import { normalizeReading } from '../../reading-return.js';
import { masteryAtStart } from '../../run-mastery.js';
import { EXAM_QUESTION_COUNT, isExamQuestionCount } from '../../limits.js';
import { dailyPlanOperations } from '../../daily-plan.js';
import { boardPracticeSelection, boardRunAvailable } from './board-practice.js';
import { courseDailyPlan, roundOptions } from '../../daily-path.js';
import { NEW_CARD_ORDERS, checkedNewCount, checkedRoundOnly, checkedRoundSize, freshRoundCount, resolvePracticeSettings } from '../../practice-settings.js';
import { sortCardsByReadingOrder } from '../../reading-order/card-reading-order.js';
import { createStudySession, updateStudySession, upsertTeachingArtifact, recordGenerationUsage, recordPredictionChange } from '../../study-session.js';
import { buildCompactScene, requestedDisclosureEscalation } from '../../study-scene.js';
import { pointEvidenceForCard } from '../../evidence/course-evidence.js';
import { projectTrapLedger } from './trap-projection.js';
import { openBranchCard, returnFromBranch } from '../../study-branch.js';
import { saveGuidedQA } from '../../guided-qa.js';
import { checkQuestionRequest, markPreparing, settlePreparing, cancelQuestionPreparation } from '../../guided-question-prep.js';
import { courseInterviewContext } from '../../oral-exam.js';
import { resumeStudySession, studySessionReadout } from '../../study-resume.js';
import { assistanceEvidence, autoGradeOf } from '../../study-progress.js';
import { applyExposureToAssistance } from '../../solution-exposure.js';
import { parseDraft } from '../../review-draft.js';
import { withActiveAttempts } from './active-attempts.js';
import { assertNotGrading, gradingPending, landOnWaiting } from './grading-marker.js';
import { gradingMutations, queueTailRetry } from './grading-ops.js';
import { creditPrerequisitesActive, projectRun, undoMutations } from './undo-ops.js';
import { buildVoicePack, applyCardReviewBatch } from './voice-handoff.js';
import { errorReasonMutations, normalizeThinkingNote } from './error-reason.js';


/** study operations close over only the ports declared by this context. */
// A model result is written to the card it started on, even if the original has been removed.
function textCardInDeck(state, deckId, cardId) {
  const card = state.decks.find((deck) => deck.id === deckId)?.cards.find((item) => item.id === cardId);
  if (!card) throw new Error("这道题已不在题组里");
  return card;
}

export function createOperations(ports) {
  const { state: storagePort, call: providedCall, light: providedLight, complete: providedComplete, language: providedLanguage } = ports;
  const { translateInflight, termsInflight = new Map() } = ports.work || {};
const handlers = {
"card.update.batch": async function (a) {
      const updates = Array.isArray(a.updates) ? a.updates : [];
      if (!updates.length || updates.length > 100) throw new Error("updates 需要 1–100 项 {cardId, deckId?, patch, reason}");
      const results = [];
      for (const [index, item] of updates.entries()) {
        try {
          if (!item || typeof item !== "object") throw new Error("每一项必须是对象");
          const updated = await providedCall("card.update", { ...item, quiet: true });
          results.push({ index, cardId: updated.cardId, deckId: updated.deckId, ok: true, scheduleReset: !!updated.scheduleReset });
        } catch (error) {
          results.push({ index, cardId: item?.cardId, ok: false, error: error.message });
        }
      }
      const done = results.filter((r) => r.ok);
      if (done.length) await storagePort.update((s) => {
        const { deck, card } = findCard(s, updates[done[0].index]);
        notify(s, { kind: "improve", deckId: deck.id, cardId: card.id,
          detail: done.length > 1 ? `对话批量改进了 ${done.length} 道题` : String(updates[done[0].index].reason || "对话改进了题目").slice(0, 500) });
      }, letterScope());
      return { updated: done.length, failed: results.length - done.length, results };
    },
"card.get": async function (a) {
      const s = await storagePort.read(),
        { deck, card } = findCard(s, a),
        outcome = latestOutcomes(s.attempts),
        cited = new Set(card.citations?.map((c) => c.sourceId));
      return {
        deckId: deck.id,
        deckTitle: deck.title,
        folder: deck.folder || "",
        card: (({ review, revisions, ...content }) => content)(card),
        revisions: (card.revisions || []).map(({ at, reason }) => ({ at, reason })),
        prerequisites: prerequisiteView(s, deck.id, card, outcome),
        requiredBy: s.decks.flatMap((d) =>
          d.cards
            .filter((c) => c.requires?.some((r) => r.deckId === deck.id && r.cardId === card.id))
            .map((c) => ({ deckId: d.id, cardId: c.id, prompt: c.prompt })),
        ),
        sources: s.sources.filter((x) => cited.has(x.id)).map((x) => ({ id: x.id, title: x.title, chars: x.text.length })),
      };
    },
"card.current": async function () {

      return providedCall("card.get", currentCard(await storagePort.read()));
    },
"card.translate": async function (a) {
      const s = await storagePort.read();
      const { deck, card } = findCard(s, a);
      const { digest } = translateSource(card);
      if (card.translation && card.translation.digest === digest)
        return { deckId: deck.id, cardId: card.id, cached: true, translation: card.translation };
      if (!providedLight) throw new Error("翻译这道题需要可用的模型");
      const key = JSON.stringify([storagePort.root, deck.id, card.id, digest]);
      const readTarget = (state) => textCardInDeck(state, deck.id, card.id);
      if (!translateInflight.has(key))
        translateInflight.set(
          key,
          translateCard(providedLight, card)
            .then(({ translation }) =>
              storagePort.update((st) => {
                const live = readTarget(st);
                if (translateSource(live).digest !== digest) throw new Error("题目已更新，请重新翻译");
                // Re-check under the lock: a parallel call may have saved it already.
                if (!live.translation || live.translation.digest !== digest)
                  live.translation = { lang: "en", at: new Date().toISOString(), digest, ...translation };
                return true;
              }, cardScope(a)),
            )
            .finally(() => translateInflight.delete(key)),
        );
      await translateInflight.get(key);
      const latest = readTarget(await storagePort.read());
      return { deckId: deck.id, cardId: card.id, cached: false, translation: latest.translation || null };
    },
    "card.terms": async function (a) {
      const s = await storagePort.read();
      const { deck, card } = findCard(s, a);
      const { digest } = translateSource(card);
      const courseName = courseOf(deck, s);
      const known = courseName ? coursePromptTerms(s, courseName).known : [];
      const knownSet = new Set(known.map((item) => String(item).replace(/\s+/g, " ").trim().toLowerCase()).filter(Boolean));
      const filterKnown = (items) => items.filter((item) => !knownSet.has(String(item).replace(/\s+/g, " ").trim().toLowerCase()));
      if (card.terms && card.terms.digest === digest && Array.isArray(card.terms.items)) {
        return { deckId: deck.id, cardId: card.id, cached: true, terms: filterKnown(card.terms.items) };
      }
      if (!providedLight) throw new Error("列出生词需要可用的模型");
      const key = JSON.stringify([storagePort.root, deck.id, card.id, digest]);
      const readTarget = (state) => textCardInDeck(state, deck.id, card.id);
      if (!termsInflight.has(key))
        termsInflight.set(
          key,
          extractCardTerms(providedLight, card, known)
            .then(({ terms }) =>
              storagePort.update((st) => {
                const live = readTarget(st);
                if (translateSource(live).digest !== digest) throw new Error("题目已更新，请重新获取生词");
                // Re-check under the lock: a parallel call may have saved it already.
                if (!live.terms || live.terms.digest !== digest)
                  live.terms = { at: new Date().toISOString(), digest, items: terms };
                return true;
              }, cardScope(a)),
            )
            .finally(() => termsInflight.delete(key)),
        );
      await termsInflight.get(key);
      const latest = readTarget(await storagePort.read());
      const items = latest.terms?.digest === digest && Array.isArray(latest.terms.items)
        ? filterKnown(latest.terms.items)
        : [];
      return { deckId: deck.id, cardId: card.id, cached: false, terms: items };
    },
"card.locate": async function (a) {
      const { deck, card } = findCard(await storagePort.read(), a);
      return { deck: { id: deck.id, title: deck.title, folder: deck.folder || "" }, card };
    },
// The result page's 「本轮题目」 (#1009): the panel's read of a finished round's questions, never the main chat's (lib/assistant-boundary.js, lib/runtime/tools.js).
"review.lookBack": async function (a) {
      const s = await storagePort.view();
      const run = get(s.runs, a.runId, "Review");
      return { runId: run.id, rows: roundLookBack(s, run, solution, { pendingOnly: a.pending === true }) };
    },
"review.get": async function (a) {
      // The review page asks every 4 s: read the committed values without copying the library (only a stale card writes, below).
      const s = await storagePort.view();
      const run = get(s.runs, a.runId, "Review");
      if (!staleReviewEntries(s, run).length) return projectRun(s, run);
      return storagePort.update((latest) => {
        const current = get(latest.runs, a.runId, "Review");
        let reset = false;
        for (const { entry, live } of staleReviewEntries(latest, current))
          if (entry.keepSnapshot && entry.feedback) {
            // Same answer key: show the improved card, keep the learner's result.
            entry.card = structuredClone(live);
            delete entry.keepSnapshot;
          } else reset = syncReviewEntry(entry, live) || reset;
        if (reset) current.queueVersion = (current.queueVersion || 0) + 1;
        return projectRun(latest, current);
      });
    },
/* Rubric grading (WP12), the runtime twin of background help's `grade` mode:
   agents and imported cases grade an open answer here, criterion by criterion. */
"card.grade": async function (a) {
      if (Array.isArray(a.checks) || Array.isArray(a.criteria)) {
        const state = await storagePort.read();
        const { deck, card: live } = findCard(state, a);
        if (live.kind !== "task" && live.kind !== "open")
          throw new Error(providedLanguage === "en" ? "Static criterion grading only applies to hands-on task or open questions" : "逐条静态验收仅适用于动手任务或开放问答题");
        let runId = normalizeRunId(a.runId);
        if (runId === undefined && live.kind === "task") {
          const activeRun = state.runs.findLast((r) => runOpen(r) && r.mode !== "exam" && r.entries[r.index]?.card?.id === live.id
            && (r.entries[r.index]?.deckId ?? r.deckId) === deck.id);
          if (activeRun) runId = activeRun.id;
        }
        const targetRun = runId ? get(state.runs, runId, "Review") : null;
        const activeEntry = targetRun ? entryOf(targetRun, deck.id, live.id) : null;
        const basisCard = activeEntry?.card ?? live;
        const effectiveLang = a.language || deck.case?.language || providedLanguage;
        const grading = normalizeTaskStaticCheck(a, basisCard, { language: effectiveLang });
        const englishFallback = isEnglish(effectiveLang);
        const answer = typeof a.answer === "string" && a.answer.trim()
          ? a.answer.slice(0, CASE_LIMITS.answerChars)
          : grading.taskCheck.files.length
            ? `${englishFallback ? "[Static check files]" : "[静态检查文件]"} ${grading.taskCheck.files.join(", ")}`
            : englishFallback ? "[Main-chat static check]" : "[主会话静态检查]";
        return storagePort.update((latest) => commitRubricGrade(latest, {
          ref: { deckId: deck.id, cardId: live.id }, runId, answer, grading, language: effectiveLang,
        }));
      }
      if (!providedComplete) throw new Error(providedLanguage === "en" ? "Rubric grading needs a working AI model; configure one first" : "按评分标准批改需要先配置一个可用的 AI 模型");
      const answer = checkedAnswer(a.answer);
      const state = await storagePort.read();
      const { deck } = findCard(state, a);
      const profile = await resolveCourseProfile(providedCall, courseOf(deck));
      const runId = normalizeRunId(a.runId);
      const input = rubricInput(state, a, { guidanceSourceIds: profile.guidanceSourceIds, runId, answer });
      const effectiveLang = a.language || input.language || providedLanguage;
      const askRubricModel = (system, prompt) => providedComplete(system, prompt);
      if (input.card.kind === "task") {
        const grading = await gradeTaskStatic(askRubricModel, {
          card: input.card, title: deck.title, answer, files: Array.isArray(a.files) ? a.files : [], language: effectiveLang,
        });
        return storagePort.update((latest) => commitRubricGrade(latest, { ref: { deckId: input.deck.id, cardId: input.card.id },
          runId, answer, grading, expectedDigest: input.digest, entryIndex: input.entryIndex, language: effectiveLang }));
      }
      const grading = await gradeCase(askRubricModel, { paper: input.paper,
        answers: { [input.card.id]: answer }, scenario: input.scenario, guidance: input.guidance, language: effectiveLang });
      return storagePort.update((latest) => commitRubricGrade(latest, { ref: { deckId: input.deck.id, cardId: input.card.id },
        runId, answer, grading, expectedDigest: input.digest, entryIndex: input.entryIndex, language: effectiveLang }));
    },
"exam.report": async function (a) {
      const s = await storagePort.read(), run = get(s.runs, a.runId, "Exam");
      if (!submittedExam(run)) throw new Error("这场考试尚未交卷，无法查看报告");
      return examReport(s, run);
    },
"focus.suggest": async function (a) {
      const state = await storagePort.read();
      const role = required(a.role || state.focus?.role, "岗位方向").slice(0, 200);
      const jd = typeof a.jd === "string" ? a.jd.slice(0, 20000) : state.focus?.jd || "";
      const topics = [...new Set(state.decks.flatMap((deck) => deck.cards.map((card) => card.topic)).filter(Boolean))].slice(0, 250);
      const model = providedLight || providedComplete;
      if (!model) return { role, jd, targetTopics: [], method: "rules" };
      try {
        const response = parseJson(await model("Given a target job and optional job description, choose up to 20 relevant knowledge topic names from the provided existing list. Return JSON {role:string,targetTopics:string[]}. Do not invent topic names or alter study cards.",
          JSON.stringify({ role, jd, availableTopics: topics })));
        const selected = Array.isArray(response.targetTopics) ? response.targetTopics
          .filter((topic) => topics.includes(topic)).slice(0, 20) : [];
        return { role: typeof response.role === "string" ? response.role.slice(0, 200) : role,
          jd, targetTopics: selected, method: "ai" };
      } catch { return { role, jd, targetTopics: [], method: "rules" }; }
    },
"teach.get": async function (a) {
      return getTeaching(await storagePort.read(), a);
    },
"teach.start": async function (a) {
      return startTeaching(storagePort, providedComplete, { ...a, language: a.language ?? providedLanguage });
    },
"teach.answer": async function (a) {
      return answerTeaching(storagePort, providedComplete, a);
    },
"teach.skip": async function (a) {
      return skipTeaching(storagePort, a);
    },
// 用自己的话讲一遍 on a question (#1016): one model call through the teaching verdict path; the card keeps only the aggregate (card.retell), never the words.
"teach.retell": async function (a) {
      const ref = { deckId: a.deckId, cardId: a.cardId }, state = await storagePort.read(), { card } = findCard(state, ref);
      // The citations the learner can open (去原文看这段), by index, so the verdict's `cite` names one the model has seen.
      const citations = (card.citations || []).map((citation, index) => ({ index, quote: citation.quote }));
      const material = { question: card.prompt, answer: card.answer, explanation: card.explanation, misconception: card.misconception, citations,
        sources: evidenceWindows(state.sources, [card], { radius: 1400, budget: 8000 }) };
      const verdict = await checkRetell(providedComplete, {
        material,
        citations: (card.citations || []).length,
        text: a.text,
        language: a.language ?? providedLanguage,
        ...(Array.isArray(a.conversationHistory) ? { conversationHistory: a.conversationHistory } : {}),
      });
      const at = new Date().toISOString();
      const record = await storagePort.update((s) => { const live = findCard(s, ref).card; live.retell = retellRecord(live.retell, verdict, at); return live.retell; });
      return { ...verdict, record };
    },
// Inline Socratic tutoring beside a review question (#1316): read-only open (0 model calls) and card-bound step persistence.
"socratic.get": async function (a = {}) {
      const ref = { deckId: a.deckId, cardId: a.cardId, runId: a.runId }, options = { language: a.language ?? providedLanguage };
      const state = typeof storagePort.view === "function" ? await storagePort.view() : await storagePort.read();
      // Zero model calls. Reopening shows the saved help again: before the run's question is answered, that is recorded on it (#1322 review).
      if (!socraticViewRecordsHelp(state, ref)) return getCardSocraticView(state, ref, options);
      return storagePort.update((s) => { recordSocraticViewHelp(s, ref); return getCardSocraticView(s, ref, options); });
    },
"socratic.step": async function (a = {}) {
      const state = typeof storagePort.view === "function" ? await storagePort.view() : await storagePort.read();
      const evaluation = await evaluateCardSocraticStep(state, a, {
        // A turn of a conversation the learner is waiting on: the light lane (low reasoning effort, one retry of a passing failure), like 追问.
        complete: a.offline === true ? null : (providedLight || providedComplete || null),
        language: a.language ?? providedLanguage,
      });
      return storagePort.update((s) => commitCardSocraticStep(s, a, evaluation));
    },
// 试一道同类题 (#1015): the wrong book's finder (lib/recommend.js, no model) for the question of a round, never a question of the same round. -> { item | null }
"review.similar": async function (a) {
      const s = await storagePort.view(), run = get(s.runs, a.runId, "Review");
      const entry = entryOf(run, a.deckId, a.cardId, { index: a.entryIndex, prefer: 'current' });
      if (!entry) throw new Error("This question is not in this round");
      const deckId = entry.deckId ?? run.deckId, deck = s.decks.find((item) => item.id === deckId), course = deck ? courseOf(deck) : "";
      const originRun = run.returnTo ? s.runs.find((item) => item.id === run.returnTo) : null;
      const exclude = [
        ...run.entries.map((item) => ({ deckId: item.deckId ?? run.deckId, cardId: item.card.id })),
        ...(originRun ? originRun.entries.map((item) => ({ deckId: item.deckId ?? originRun.deckId, cardId: item.card.id })) : []),
      ];
      const limit = Number.isInteger(a.limit) && a.limit >= 1 ? Math.min(a.limit, 12) : 6;
      const items = recommendSimilar(s, { mistakes: [{ deckId, cardId: entry.card.id }], exclude, course: course || undefined, limit }).items;
      return { item: items[0] ?? null, items };
    },
"study.session.get": async function (a) {
      const s = typeof storagePort.view === "function" ? await storagePort.view() : await storagePort.read();
      const sessions = s.studySessions || [];
      if (a?.sessionId || a?.id) {
        const targetId = a.sessionId || a.id;
        const session = sessions.find((item) => item.id === targetId);
        if (!session) throw new Error(`StudySession not found: ${targetId}`);
        return { ...session, ...studySessionReadout(s, session) };
      }
      const latest = sessions.at(-1);
      return latest ? { ...latest, ...studySessionReadout(s, latest) } : null;
    },
"study.session.list": async function (a) {
      const s = typeof storagePort.view === "function" ? await storagePort.view() : await storagePort.read();
      let list = s.studySessions || [];
      if (a?.courseId) list = list.filter((item) => item.courseId === a.courseId);
      return { sessions: list, total: list.length };
    },
"study.scene.get": async function (a = {}) {
      const readView = () => (typeof storagePort.view === "function" ? storagePort.view() : storagePort.read());
      let viewState = await readView();
      const sessions = viewState.studySessions || [];
      const session = a?.sessionId ? sessions.find((s) => s.id === a.sessionId) : sessions.at(-1) || null;
      const runs = viewState.runs || [];
      let activeRun = session?.focus?.runId ? runs.find((r) => r.id === session.focus.runId) || null : null;
      if (!activeRun && runs.length > 0) activeRun = runs.filter((r) => !r.closedAt).at(-1) || runs.at(-1);
      const currentEntry = activeRun?.entries ? activeRun.entries[activeRun.index] : null;
      const currentCard = currentEntry?.card || null;
      const escalation = requestedDisclosureEscalation(a);
      let assistanceReceipt = null;
      let escalationDenied = false;
      if (escalation && activeRun && currentEntry && currentCard
        && !currentEntry.revealed && !currentEntry.feedback
        && !(activeRun.mode === "exam" && !activeRun.submittedAt)) {
        const patch = escalation === "hint"
          ? { askedTutorBeforeAnswer: true, hintUsed: true }
          : { askedTutorBeforeAnswer: true };
        let saved = null;
        let saveError = null;
        try {
          saved = await providedCall("review.draft.save", {
            runId: activeRun.id,
            cardId: currentCard.id,
            index: activeRun.index,
            assistance: patch,
          });
        } catch (err) {
          saveError = err;
        }
        if (saved?.ok) {
          assistanceReceipt = {
            recorded: true,
            runId: activeRun.id,
            cardId: currentCard.id,
            disclosureTier: escalation,
            assistance: saved.assistance,
          };
          viewState = await readView();
        } else {
          escalationDenied = true;
          assistanceReceipt = {
            recorded: false,
            required: true,
            denied: true,
            runId: activeRun.id,
            cardId: currentCard.id,
            requestedDisclosureTier: escalation,
            disclosureTier: "cue_only",
            reason: saved?.stale || (saveError ? "persistence-error" : "persistence-failed"),
          };
        }
      }
      const focusDeckId = currentEntry?.deckId ?? activeRun?.deckId ?? session?.focus?.deckId ?? null;
      const focusCardId = currentCard?.id ?? session?.focus?.id ?? null;
      const liveDeck = focusDeckId ? (viewState.decks || []).find((d) => d?.id === focusDeckId) : null;
      const liveCard = focusCardId && liveDeck ? (liveDeck.cards || []).find((c) => c?.id === focusCardId) : null;
      const cardForTrap = liveCard ?? currentCard;
      const cardEvidence = focusDeckId && focusCardId
        ? pointEvidenceForCard(viewState, { deckId: focusDeckId, cardId: focusCardId, outlineOnly: true })
        : null;
      const course = session?.courseId || liveDeck?.course || liveDeck?.folder || "";
      const trapData = cardForTrap
        ? projectTrapLedger(viewState, { card: cardForTrap, cardId: focusCardId, deckId: focusDeckId, hid: cardEvidence?.hid || null, course })
        : null;
      const sceneOpts = escalationDenied
        ? {
            ...a,
            releaseAnswer: false,
            explicitRelease: false,
            disclosureTier: "cue_only",
            hintTier: 0,
            cardEvidence,
            trapData,
            assistanceReceipt,
          }
        : { ...a, cardEvidence, trapData, assistanceReceipt };
      return buildCompactScene(viewState, sceneOpts);
    },
"study.voicePack": async function (a = {}) {
      const viewState = typeof storagePort.view === "function" ? await storagePort.view() : await storagePort.read();
      const language = a?.language || (providedLanguage === "en" ? "en" : "zh");
      return buildVoicePack(withActiveAttempts(viewState), { ...a, language });
    }
};
const mutations = {
"card.review.batch": (s, a) => applyCardReviewBatch(s, a),
"card.slay": (s, a) => {
      const result = slayCard(s, a);
      return a.runId ? projectRun(s, get(s.runs, a.runId, "Review")) : result;
    },
"card.restore": (s, a) => restoreSlainCard(s, a),
"deck.remove": (s, a) => {
      const deck = get(s.decks, a.id, "Deck");
      if (deck.systemKind) throw new Error("系统题组不能永久删除");
      if (deck.archived !== true) throw new Error("请先归档题组，再永久删除");
      if (a.confirm !== true) throw new Error("永久删除题组需要再次确认");
      if (s.drafts.some(d => d.editingDeckId === deck.id || d.mergeTargetId === deck.id || d.editorial?.repairOfDeckId === deck.id))
        throw new Error("这个题组仍有关联草稿，请先处理或删除草稿");
      const cardIds = new Set(deck.cards.map(c => c.id));
      for (const other of s.decks) {
        if (other.id === deck.id) continue;
        if (other.cards.some(c => c.slain?.deckId === deck.id))
          throw new Error("斩题组中还有属于这个题组的题目，请先恢复这些题目");
        if (other.cards.some(c => c.requires?.some(ref => ref.deckId ? ref.deckId === deck.id : cardIds.has(ref.cardId))))
          throw new Error("其他题目仍将这个题组的题目作为前置题，请先移除关联");
      }
      s.decks = s.decks.filter(d => d.id !== deck.id);
      pruneSkeletonRefs(s, { deckId: deck.id, removedDeck: true, removedCardIds: cardIds });
      return { ok: true };
    },
"deck.archive": (s, a) => {
      const deck = get(s.decks, a.id, "Deck");
      if (isSlayDeck(deck)) throw new Error("斩题组不参与复习，请逐题恢复到原题组");
      deck.archived = a.archived === true;
      // Archiving ends the open practice runs on the deck; how many is said back (`closedRuns`), so the notice can name them (restoring the deck does not reopen them).
      let closedRuns = 0;
      if (deck.archived)
        for (const run of s.runs.filter(
          (r) => runTouches(r, deck.id) && !r.closedAt,
        )) {
          run.closedAt = new Date().toISOString();
          closedRuns++;
        }
      return { ok: true, closedRuns };

    },
"card.update": (s, a) => {
      const { card } = findCard(s, a);
      const content = patchContent(card, a.patch);
      const reason = typeof a.reason === "string" && a.reason.trim() ? a.reason.trim().slice(0, 500) : "Improved in conversation";
      const result = applyCardContent(s, a, content, reason);
      // Only the conversation calls card.update; the learner may have moved on.
      const { deck: updatedDeck, card: updated } = findCard(s, a);
      // A batch sends one letter for the whole set instead of one per card.
      if (!a.quiet) notify(s, { kind: "improve", deckId: updatedDeck.id, cardId: updated.id, detail: reason });
      return result;

    },
/* 改题型 (#550): the same question as another kind. Its history stays (attempts, prerequisite links, follow-ups, notes point at the same id); the
   schedule starts again because what is asked changed; the deck check of card.update decides whether the new kind's structure is complete. */
"card.convert": (s, a) => {
      const { deck, card } = findCard(s, a);
      // Said before the questions about the new kind's options: a case question is not converted at all.
      if (isCaseDeck(deck)) throw new Error(CASE_KIND_LOCKED);
      const { content, kind, drop } = convertContent(card, a.kind, a.patch);
      const reason = typeof a.reason === "string" && a.reason.trim() ? a.reason.trim().slice(0, 500) : `Converted from ${card.kind} to ${kind} in conversation`;
      const from = card.kind;
      const result = applyCardContent(s, a, content, reason, { kind, drop });
      const { deck: updatedDeck, card: updated } = findCard(s, a);
      notify(s, { kind: "improve", deckId: updatedDeck.id, cardId: updated.id, detail: reason });
      return { ...result, from, kind };
    },
"card.revert": (s, a) => {
      const { card } = findCard(s, a);
      const last = card.revisions?.at(-1);
      if (!last) throw new Error("This question has no earlier version");
      // A conversion (#550) is undone with its kind: the earlier version comes back as the kind it was.
      return { ...applyCardContent(s, a, last.content, null, { keepAnswered: true, ...revertShape(last.content) }), reverted: last.reason };

    },
"review.weak.start": (s, a, ports) => {
      const previous = get(s.runs, a.runId, "Review");
      const seen = new Set();
      const scope = previous.entries.flatMap((entry) => {
        if (entry.retry || !entry.feedback || entry.feedback.grade >= 3) return [];
        const deckId = entry.deckId ?? previous.deckId;
        const deck = s.decks.find((item) => item.id === deckId);
        const card = deck?.cards.find((item) => item.id === entry.card.id);
        const key = JSON.stringify([deckId, entry.card.id]);
        if (!deck || deck.archived || !card || card.suspended || seen.has(key)) return [];
        seen.add(key);
        return [{ deckId, cardId: card.id }];
      }).slice(0, 200);
      if (!scope.length) throw new Error("这一轮没有可重练的薄弱题");
      return ports.mutate("review.start", s, { mode: "path", scope, fresh: true });
    },
"review.start": (s, a, ports) => {
      const activeState = withActiveAttempts(s);
      const fromBoard = a.boardStudyRef !== undefined;
      if (fromBoard && a.mode !== "path") throw new Error("待办关联练习需要路径练习模式");
      const board = fromBoard ? boardPracticeSelection(activeState, storagePort.root, a.boardStudyRef) : null;
      if (a.mode === "course") return startCourseRun(activeState, a, ports);
      if (
        !["quiz", "flashcard", "due", "wrong", "new", "path", "exam"].includes(
          a.mode,
        )
      )
        throw new Error("Unknown review mode");
      // 本轮设置 (#1010): one round's size and kind (到期 / 新题 / 错题), validated by the bounds of 设置 › 练习与复习节奏 (lib/practice-settings.js); only a path round takes them.
      const size = a.size === undefined ? undefined : checkedRoundSize(a.size), only = checkedRoundOnly(a.only), kind = only === "wrong" ? "weak" : only;
      const recheck = a.recheck === true;
      const classWarmup = a.classWarmup === true;
      if (recheck && (board || a.mode !== "path" || only !== undefined)) throw new Error("隔日复验需要单独开启一轮练习");
      if (classWarmup && (board || a.mode !== "path" || recheck || only !== undefined)) throw new Error("课后热身需要单独开启一轮练习");
      if ((size !== undefined || only !== undefined) && a.mode !== "path") throw new Error("本轮设置（size、only）只用于今日路径练习（mode: path）");
      const scopedMode = ['new', 'path', 'exam'].includes(a.mode);
      const scopeArgs = board ? { scope: board.scope }
        : scopedMode && (a.scope !== undefined || a.course !== undefined || !a.deckId)
        ? { ...a, ...(a.currentCourse === true && a.scope === undefined && a.course === undefined ? { course: currentCourse(s) } : {}) }
        : { scope: [{ deckId: get(s.decks, a.deckId, 'Deck').id }] };
      const selection = learningScope(s, scopeArgs), scope = selection.scope;
      if (!selection.all && !scope.length) throw new Error('当前范围没有可用题目');
      const focusOnly = a.focusOnly === true;
      const isFocus = stateFocusPredicate(s);
      // A round with a size or a range is always a new round with a key of its own: it neither closes the day's open round nor is resumed as it.
      const roundSetup = size !== undefined || only !== undefined || recheck || classWarmup;
      const baseKey = scopeKey(a.mode, scope),
        key = (focusOnly ? `${baseKey}:focus` : baseKey) + (board ? ":board" : "") + (recheck ? ":recheck" : classWarmup ? ":class-warmup" : roundSetup ? ":round" : ""),
        // A 试一道同类题 detour (similarFor, #1015) and an ordinary round of the same questions are different rounds: neither resumes nor closes the other,
        // or the reader panel's take-up (#1013) would answer into the detour and its similar-question record.
        similarStart = !!a.similarFor,
        open = s.runs.filter((r) => !r.workflowSessionId && runOpen(r) && runKey(r) === key && !!r.similarFor === similarStart);
      const resumed = open.at(-1);
      if (resumed && a.fresh !== true && !roundSetup && a.mode !== "exam" && (!board || boardRunAvailable(board, resumed))) {
        const closedAt = new Date().toISOString();
        for (const r of open.slice(0, -1)) r.closedAt = closedAt;
        // Taken up from another place in the reader (#1013): the way back goes to where the learner is reading now.
        const readingNow = normalizeReading(a.reading);
        if (readingNow) resumed.reading = readingNow;
        return projectRun(s, resumed);
      }
      let picked, examKinds, paper, limitMs;
      // 试一道同类题 (#1015): a detour (returnTo) for one question of that round; lib/recommend.js similarWins reads it from the run.
      const returnTo = typeof a.returnTo === "string" && s.runs.some((r) => r.id === a.returnTo) ? a.returnTo : null;
      const similarFor = returnTo && typeof a.similarFor?.deckId === "string" && typeof a.similarFor?.cardId === "string"
        ? { deckId: a.similarFor.deckId, cardId: a.similarFor.cardId } : null;
      const practiceOrder = NEW_CARD_ORDERS.includes(a.newCardOrder)
        ? a.newCardOrder
        : resolvePracticeSettings(s.settings?.practice).newCardOrder;
      const effectiveOrder = a.reading || a.ordered ? "reading" : practiceOrder;
      // A course's daily round: `daily` on a course (never on a scope the caller listed, which is studied whole).
      const dailyCourse = !board && a.mode === "path" && a.daily === true && !focusOnly && !recheck && !classWarmup && a.course !== undefined && a.scope === undefined && !selection.all;
      if (recheck) {
        const now = Date.now();
        const scoped = learningState(activeState, scopeArgs);
        const history = wrongBookEvidence(scoped.attempts);
        picked = scoped.decks.filter((deck) => !deck.archived && !deck.systemKind).flatMap((deck) => deck.cards
          .filter((card) => !card.suspended && !card.publicationUngrable && (!focusOnly || isFocus(deck, card))
            && wrongBookRecheck(history, deck.id, card.id, now) === "ready")
          .map((card) => ({ deckId: deck.id, card })));
        if (!picked.length) throw new Error("这个范围今天没有可独立复验的题");
      } else if (classWarmup) {
        const now = Date.now(), due = [], weak = [];
        const scoped = learningState(activeState, scopeArgs), outcome = latestOutcomes(scoped.attempts);
        for (const deck of scoped.decks) {
          if (deck.archived || deck.systemKind) continue;
          for (const card of deck.cards) {
            if (card.suspended || card.publicationUngrable || (focusOnly && !isFocus(deck, card))) continue;
            const ref = { deckId: deck.id, card };
            if (isDue(card, now)) due.push(ref);
            else if (cardLevelFromOutcome(card, outcome, deck.id) === "weak") weak.push(ref);
          }
        }
        picked = [...due, ...weak].slice(0, Math.min(size ?? 5, 5));
        if (!picked.length) throw new Error("这门课目前没有到期或薄弱题可用于热身");
      } else if (a.mode === "new" && (a.currentCourse === true || a.scope !== undefined || a.course !== undefined || !a.deckId)) {
        const count = checkedNewCount(a.count ?? freshRoundCount(s.settings?.practice));
        const scopedDecks = learningState(activeState, scopeArgs).decks.filter(deck => !deck.archived && !deck.systemKind);
        const refs = freshCardsForDecks(activeState, scopedDecks, count, { focusOnly, newCardOrder: effectiveOrder, shuffle: shuffled });
        picked = refs.map((ref) => ({ deckId: ref.deckId,
          card: get(get(s.decks, ref.deckId, "Deck").cards, ref.cardId, "Question") }));
      } else if (a.mode === "path") {
        if (scope.some((x) => get(s.decks, x.deckId, "Deck").archived))
          throw new Error("Restore this archived deck before studying");
        // "All" is every active course: the decks of parked courses (lib/course-active.js) are not queued.
        // `daily` on a course is that course's round (due, weak, then new, at most the round size: lib/daily-path.js), the one the home card counts;
        // without it a named scope is studied whole.

        picked = (dailyCourse
          ? courseDailyPlan(activeState, selection.course, latestOutcomes(activeState.attempts), { ...roundOptions(s, size), isFocus, newCardOrder: effectiveOrder, shuffle: shuffled, only: kind }).plan
          : planPath(board?.decks ?? (selection.all ? s.decks.filter((deck) => !selection.excluded.has(deck.id)) : s.decks), latestOutcomes(activeState.attempts),
            selection.all
              ? { ...roundOptions(s, size), scope, isFocus, focusOnly, newCardOrder: effectiveOrder, shuffle: shuffled, only: kind }
              : { scope, isFocus, focusOnly, sources: s.sources, newCardOrder: effectiveOrder, shuffle: shuffled, only: kind })
        ).entries.map((x) => ({ deckId: x.deckId, card: x.card }));
        // A similar question is asked alone: no unlearned prerequisite is pulled in front of it (one of them could be the question it is for).
        // So is the one question picked from the prerequisite list (「只练这一道」, scopeOnly).
        if (similarFor || a.scopeOnly === true) picked = picked.filter((x) => scope.some((ref) => ref.deckId === x.deckId && ref.cardId === x.card.id));
      } else if (a.mode === "exam" && a.examKinds === "case") {
        // A case paper (WP12): one case set's questions in paper order, timed by the paper's own model.
        examKinds = "case";
        const deck = get(s.decks, scope[0]?.deckId ?? a.deckId, "Deck");
        if (!isCaseDeck(deck)) throw new Error("案例分析卷需要选择一个案例题组");
        if (deck.archived) throw new Error("Restore this archived deck before the exam");
        picked = deck.cards.filter((card) => !card.suspended && card.kind === "open" && card.rubricCriteria?.length)
          .map((card) => ({ deckId: deck.id, card }));
        paper = casePaperSettings(a.paper, picked.map(({ card }) => card), deck.id);
      } else if (a.mode === "exam") {
        const count = Number(a.count ?? 10);
        if (!isExamQuestionCount(count))
          throw new Error(`Choose ${EXAM_QUESTION_COUNT.min}–${EXAM_QUESTION_COUNT.max} exam questions`);
        examKinds = a.examKinds || "all";
        if (!["all", "quiz", "multi", "balanced"].includes(examKinds))
          throw new Error("Choose all, quiz, multi or balanced exam questions");
        // The time limit is chosen before the start and kept on the run: the server, the page clock and the report read the same number.
        const minutes = checkedLimitMinutes(a.limitMinutes);
        if (minutes !== undefined) limitMs = minutes * 60000;
        const pool = [];
        for (const deck of s.decks) {
          if (deck.archived || selection.excluded.has(deck.id)) continue;
          for (const card of deck.cards) {
            if (card.suspended || (focusOnly && !isFocus(deck, card))) continue;
            if (!isExamKind(card.kind)) continue;
            if (["quiz", "multi"].includes(examKinds) && card.kind !== examKinds) continue;
            if (
              scope.length &&
              !scope.some(
                (x) =>
                  x.deckId === deck.id &&
                  (x.cardId ? x.cardId === card.id : !x.topic || x.topic === (card.topic || "未分类")),
              )
            )
              continue;
            pool.push({ deckId: deck.id, card });
          }
        }
        if (scope.some((x) => get(s.decks, x.deckId, "Deck").archived))
          throw new Error("Restore this archived deck before the exam");
        if (!pool.length) throw new Error("所选范围没有符合题型的选择题，请调整题组或题型");
        picked = roleExamQuestions(activeState, pool, Math.min(count, pool.length), examKinds === "balanced", courseInterviewContext(activeState, a).targetTopics);
      } else {
        const deck = get(s.decks, a.deckId, "Deck");
        if (deck.archived)
          throw new Error("Restore this archived deck before studying");
        let cards = deck.cards.filter((q) => !q.suspended && (!focusOnly || isFocus(deck, q)));
        if (a.mode === "new") {
          const outcome = latestOutcomes(activeState.attempts);
          cards = cards.filter((q) => isFreshCard(q, cardLevelFromOutcome(q, outcome, deck.id)));
        }
        if (a.mode === "wrong") {
          // The round the deck row's 待巩固 count offers: the same questions (isWeakForLearner).
          const latestDirect = latestDirectAttempts(activeState.attempts);
          cards = cards.filter((q) => isWeakForLearner(latestDirect, deck.id, q.id));
        }
        if (a.mode === "quiz")
          cards = cards.filter((q) => q.kind !== "flashcard");
        if (a.mode === "due")
          cards = cards.filter(
            (q) =>
              !q.review?.due_at ||
              Date.parse(q.review.due_at) <= Date.now(),
          );
        const baseCards = a.mode === "new"
          ? (a.ordered
              ? cards
              : (() => {
                  const readingOrdered = sortCardsByReadingOrder(cards, s.sources);
                  return effectiveOrder === "shuffle" ? shuffled(readingOrdered) : readingOrdered;
                })())
          : shuffled(cards);
        const prioritizeFocus = a.mode !== "new" || (!a.ordered && effectiveOrder === "focus");
        picked = [...baseCards]
          .sort((x, y) => Number(!!y.flag) - Number(!!x.flag) || (prioritizeFocus ? Number(isFocus(deck, y)) - Number(isFocus(deck, x)) : 0))
          .map((card) => ({ deckId: deck.id, card }));
        if (a.mode === "new" && a.count !== undefined) {
          picked = picked.slice(0, checkedNewCount(a.count));
        }
      }
      if (size !== undefined) picked = picked.slice(0, size);
      if (!picked.length && only !== undefined)
        throw new Error({ due: "这个范围里现在没有到期的题", new: "这个范围里没有还没学的新题", wrong: "这个范围里没有错题" }[only]);
      if (!picked.length)
        throw new Error(focusOnly ? "当前范围还没有标记为重点或命中重点知识点的题目" : selection.excluded.size ? "没有可复习的题：未激活的课程不进入复习，可以先激活课程，或在页面上选择那门课程" : "No questions available for this mode");
      for (const r of open) r.closedAt = new Date().toISOString();
      // Started from the reader ("做这几页的题"): where the learner was reading is kept with the run.
      const reading = normalizeReading(a.reading);
      const run = {
        id: id(),
        deckId: new Set(picked.map((x) => x.deckId)).size === 1
          ? picked[0].deckId
          : null,
        mode: a.mode,
        ...(paper ? { paper } : {}),
        ...(limitMs ? { limitMs } : {}),
        ...(a.mode === "exam" ? (() => { const interview = courseInterviewContext(s, a); return { examKinds, examRole: interview.role, examTargetTopics: interview.targetTopics }; })() : {}),


        scope,
        key,
        ...(reading ? { reading } : {}),
        ...(dailyCourse ? { dailyCourse: typeof selection.course === "string" ? selection.course : "" } : {}),
        ...(focusOnly ? { focusOnly: true } : {}),
        ...(returnTo ? { returnTo, ...(similarFor ? { similarFor } : {}) } : {}),
        ...(a.purpose === "inbox" ? { purpose: "inbox" } : {}),
        index: 0,
        startedAt: new Date().toISOString(),
        entries: picked.map(({ deckId, card }) => ({
          deckId,
          card: structuredClone(card),
          order: optionOrder(card),
          startedAt: Date.now(),
          feedback: null,
          revealed: false,
          selected: null,
        })),
      };
      // Every round keeps the mastery of its own questions before the first answer; its result page shows the change (lib/run-mastery.js).
      run.mastery = masteryAtStart(activeState, run);
      s.runs.push(run);
      return projectRun(s, run);

    },
/* 本轮增删题 (#551): add or remove questions of an open round without restarting it. The question on screen and every answered one stay where they
   are (answers, drafts and returnTo untouched); added questions go after the current one or at the end; removed ones leave this round only, never
   the library, and no question's schedule changes. queueVersion is compare-and-set, so an edit made on an older view of the round is refused. */
"review.queue.edit": (s, a) => {
      const run = get(s.runs, a.runId, "Review");
      if (run.closedAt) throw new Error("This round has ended; start a new one with review.start");
      if (run.mode === "exam") throw new Error("An exam's questions are fixed once it starts");
      if (a.queueVersion !== undefined && a.queueVersion !== (run.queueVersion || 0))
        throw Object.assign(new Error("The round changed since you read it; read it again with review.get and retry"), { code: "queue-version" });
      const refOf = (item) => typeof item === "string" ? { cardId: item } : item && typeof item === "object" ? item : null;
      const add = Array.isArray(a.add) ? a.add.map(refOf) : [], remove = Array.isArray(a.remove) ? a.remove.map(refOf) : [];
      if (!add.length && !remove.length) throw new Error("Give add:[{deckId,cardId}] and/or remove:[{deckId?,cardId}]");
      if (add.some((ref) => !ref?.cardId) || remove.some((ref) => !ref?.cardId)) throw new Error("Each question is {deckId?, cardId}");
      if (a.position !== undefined && !["next", "end"].includes(a.position)) throw new Error("position is next or end");
      const deckOf = (entry) => entry.deckId ?? run.deckId;
      const same = (entry, ref) => entry.card.id === ref.cardId && (!ref.deckId || deckOf(entry) === ref.deckId);
      const removed = [], kept = [];
      const previousEntry = run.entries[run.index];
      const minRemovableIndex = a.allowCurrent === true ? run.index : run.index + 1;
      for (const ref of remove) {
        // A question whose answer is being graded (#1031) is answered, pending: it stays, so its grade has somewhere to land.
        const at = run.entries.findIndex((entry, index) => index >= minRemovableIndex && !entry.feedback && !entry.retry && !gradingPending(entry) && same(entry, ref));
        if (at < 0) {
          const reason = run.entries.some((entry) => same(entry, ref) && gradingPending(entry)) ? "being graded" : run.entries.some((entry) => same(entry, ref)) ? "on screen or already answered" : "not in this round";
          kept.push({ cardId: ref.cardId, reason });
          continue;
        }
        removed.push({ deckId: deckOf(run.entries[at]), cardId: run.entries[at].card.id });
        run.entries.splice(at, 1);
      }
      const pending = (ref) => run.entries.some((entry, index) => index >= run.index && !entry.feedback && same(entry, ref));
      const fresh = [];
      for (const ref of add) {
        const { deck, card } = findCard(s, ref);
        if (deck.archived) throw new Error(`Restore the archived deck “${deck.title}” before adding its questions`);
        if (card.suspended) throw new Error("A suspended question cannot be added to a round");
        if (pending({ deckId: deck.id, cardId: card.id }) || fresh.some((entry) => entry.card.id === card.id && entry.deckId === deck.id)) continue;
        fresh.push({ deckId: deck.id, card: structuredClone(card), order: optionOrder(card),
          startedAt: Date.now(), feedback: null, revealed: false, selected: null });
      }
      if (run.entries.length + fresh.length > 200) throw new Error("A round holds at most 200 questions");
      const at = a.position === "next" ? run.index + 1 : run.entries.length;
      run.entries.splice(at, 0, ...fresh);
      if (new Set(run.entries.map(deckOf)).size > 1) {
        for (const entry of run.entries) entry.deckId ??= run.deckId;
        run.deckId = null;
      }
      // If removing the current/trailing entries pushed run.index past the end (or replaced the current card with an already-answered one),
      // roll to the next waiting question (or wrap to an earlier skipped unanswered question) just like review.move; only end naturally if none remain.
      const waiting = (e) => !e.feedback && !gradingPending(e);
      if (run.index >= run.entries.length || (run.entries[run.index] !== previousEntry && !waiting(run.entries[run.index]))) {
        const after = run.entries.findIndex((e, idx) => idx >= run.index && waiting(e));
        const first = run.entries.findIndex(waiting);
        run.index = after !== -1 ? after : first !== -1 ? first : run.entries.length;
      }
      if (run.entries[run.index] && run.entries[run.index] !== previousEntry && waiting(run.entries[run.index])) {
        run.entries[run.index].startedAt = Date.now();
      }
      run.queueVersion = (run.queueVersion || 0) + 1;
      return { ...projectRun(s, run), added: fresh.map((entry) => ({ deckId: entry.deckId, cardId: entry.card.id })), removed, kept };
    },
"review.end": (s, a) => {
      const run = get(s.runs, a.runId, "Review");
      run.closedAt = run.closedAt || new Date().toISOString();
      return projectRun(s, run);

    },
"review.reveal": (s, a) => {
      const run = get(s.runs, a.runId, "Review"),
        entry = run.entries[run.index];
      if (run.closedAt) throw new Error("Review has ended");
      if (a.queueVersion !== undefined && a.queueVersion !== (run.queueVersion || 0))
        throw new Error("Question changed; refresh review before revealing");
      if (run.mode === "exam")
        throw new Error("Submit the exam before reviewing answers");
      if (!entry || entry.card.id !== a.cardId || (a.deckId && (entry.deckId ?? run.deckId) !== a.deckId))
        throw new Error("Question changed; refresh review");
      // Its answer is being graded in the background: the answer is not shown before the grade is in (#1031).
      assertNotGrading(entry);
      if (
        run.mode !== "flashcard" &&
        isGraded(entry.card.kind) &&
        !entry.feedback
      )
        throw new Error("Submit an answer first");
      const taskAllSatisfied = taskCheckSatisfied(entry.feedback?.taskCheck);
      if (run.mode !== "flashcard" && entry.card.kind === "task" && (!entry.feedback || entry.feedback.selfReported || !taskAllSatisfied)) {
        entry.assistance = assistanceEvidence(entry.assistance, { revealedBeforeAnswer: true });
        if (entry.feedback) entry.feedback.revealedBeforeAnswer = true;
      }
      entry.revealed = true;
      return projectRun(s, run);

    },
"review.answer": (s, a) => {
      const run = get(s.runs, a.runId, "Review"),
        entry = run.entries[run.index];
      if (run.closedAt) throw new Error("Review has ended");
      // A case paper shows every question at once: a typed answer is recorded for its own question, ungraded until submission.
      if (run.mode === "exam" && run.examKinds === "case") {
        if (examExpired(run)) throw new Error("考试时间已到，请交卷");
        const target = (a.cardId || a.deckId || Number.isInteger(a.entryIndex))
          ? entryOf(run, a.deckId, a.cardId, { index: a.entryIndex, prefer: 'first' })
          : null;
        if (!target || target.card.kind !== "open") throw new Error("Question changed; refresh review");
        if (typeof a.response !== "string" || a.response.length > CASE_LIMITS.answerChars) throw new Error(`答案请控制在 ${CASE_LIMITS.answerChars} 字以内`);
        target.response = a.response.trim() ? a.response : null;
        return projectRun(s, run);
      }
      if (a.queueVersion !== undefined && a.queueVersion !== (run.queueVersion || 0))
        throw new Error("Question changed; refresh review before answering");
      if (!entry || entry.card.id !== a.cardId || (a.deckId && (entry.deckId ?? run.deckId) !== a.deckId))
        throw new Error("Question changed; refresh review");
      // One grade per answer: a background grade of this question is still running (#1031).
      assertNotGrading(entry);
      if (entry.card.publicationUngrable)
        throw new Error("这道题缺少可判分内容，请跳过或点问题标记修题");
      if (run.mode === "exam") {
        if (examExpired(run)) throw new Error("考试时间已到，请交卷");
        // An exam answer is only recorded; grading happens on submit.
        // Clearing every option withdraws the recorded answer.
        if (!isExamKind(entry.card.kind))
          throw new Error("Exam questions are single or multiple choice");
        const selected = Array.isArray(a.selected)
          ? [...new Set(a.selected)].sort()
          : [];
        if (
          selected.some((x) => !entry.card.options.some((o) => o.id === x)) ||
          (oneAnswer(entry.card.kind) && selected.length > 1)
        )
          throw new Error("Choose valid options");
        entry.selected = selected.length ? selected : null;
        return projectRun(s, run);
      }
      const choice =
        run.mode !== "flashcard" &&
        hasOptions(entry.card.kind);
      const cloze = run.mode !== "flashcard" && entry.card.kind === "cloze";
      const taskSelfReport = run.mode !== "flashcard" && entry.card.kind === "task" && a.selfReport === true;
      const selfReportNote = taskSelfReport && typeof a.note === "string" && a.note.trim() ? a.note.trim().slice(0, 500) : "";
      const selected = Array.isArray(a.selected)
        ? [...new Set(a.selected)].sort()
        : [];
      const signature = JSON.stringify(
        choice ? selected : cloze ? a.answers : taskSelfReport ? { selfReport: true } : a.grade,
      );
      if (entry.feedback) {
        if (entry.signature !== signature)
          throw new Error(
            "Question already answered with different response",
          );
        return projectRun(s, run);
      }
      if (a.assistance && typeof a.assistance === "object") {
        entry.assistance = assistanceEvidence(entry.assistance, a.assistance);
      }
      let correct, grade, details;
      if (choice) {
        if (
          !selected.length ||
          selected.some(
            (x) => !entry.card.options.some((o) => o.id === x),
          ) ||
          (oneAnswer(entry.card.kind) && selected.length !== 1)
        )
          throw new Error("Choose valid options");
        correct =
          JSON.stringify(
            entry.card.options
              .filter((o) => o.correct)
              .map((o) => o.id)
              .sort(),
          ) === JSON.stringify(selected);
        grade = autoGradeOf(correct, entry.assistance);
      } else if (cloze) {
        const verdict = gradeCloze(entry.card, a.answers || {});
        correct = verdict.correct;
        grade = autoGradeOf(correct, entry.assistance);
        details = verdict.details;
      } else {
        if (taskSelfReport) {
          grade = 3;
          correct = false;
        } else {
        // A task is passed by the check (task.check, then card.grade) or reported as it is (selfReport): a bare grade would write a claim nobody checked as a result.
        if (run.mode !== "flashcard" && entry.card.kind === "task")
          throw new Error("A hands-on task is checked in the main chat or reported with selfReport: true, not graded with a number");
        if (!entry.revealed)
          throw new Error("Reveal the answer before grading");
        grade = a.grade;
        if (!Number.isInteger(grade) || grade < 0 || grade > 5)
          throw new Error("Grade must be an integer from 0 to 5");
          correct = grade >= 3;
        }
      }
      const entryIndex = run.index;
      const deckId = entry.deckId ?? run.deckId;
      const deck = get(s.decks, deckId, "Deck");
      const live = get(deck.cards, entry.card.id, "Question");
      const sched = cardScheduleSettings(s, deck, live);
      const staleSnapshot = !!(entry.keepSnapshot && substance(entry.card) !== substance(live));
      if (!entry.retry && !staleSnapshot && !("reviewBefore" in entry)) {
        entry.reviewBefore = structuredClone(live.review ?? null);
      }
      const reviewSnapshot = !entry.retry && !staleSnapshot
        ? structuredClone(entry.reviewBefore ?? null)
        : structuredClone(live.review ?? null);
      const before = structuredClone(reviewSnapshot) ?? initialReview(s.settings),
        timestamp = new Date().toISOString(),
        after = entry.retry || staleSnapshot ? before : schedule(before, grade, timestamp, sched.settings);
      if (!entry.retry && !staleSnapshot) live.review = after;
      // Whether the question was turned over before this answer, so 撤销 gives back that state and no other (lib/contexts/study/undo-ops.js).
      entry.revealedBefore = !!entry.revealed;
      if (!taskSelfReport) entry.revealed = true;
      if (a.draft && typeof a.draft === "object") {
        const parsedDraft = parseDraft(a.draft);
        if (parsedDraft) entry.draft = { ...parsedDraft.draft, updatedAt: Date.now() };
      }
      if (entry.draft) entry.draftBeforeAnswer = structuredClone(entry.draft);
      delete entry.draft;
      const thinkingNote = entry.thinkingNote;
      delete entry.thinkingNote;
      const attemptId = id();
      entry.signature = signature;
      entry.lastAttemptId = attemptId;
      entry.answeredAt = timestamp;
      entry.contentUpdated = false;
      entry.feedback = {
        correct,
        grade,
        selected,
        nextDue: after.due_at,
        // Said under the answer: it was right, and the hint is why it is graded 3 and comes back sooner (the line reads this, not the grade). A retry or an edited question is not rescheduled, so it does not say so.
        ...((choice || cloze) && correct && grade === 3 && !entry.retry && !staleSnapshot ? { hintGraded: true } : {}),
        ...(sched.isFocus && !entry.retry && !staleSnapshot ? { focusScheduled: true } : {}),
        // The level the question has NOW (the mastery views' own function): the line under the answer says what the library will say.
        level: cardLevel({ ...live, review: after }, grade),
        ...(staleSnapshot ? { updatedAfterOpening: true } : {}),
        ...(details ? { details } : {}),
        ...(cloze ? { answers: Object.fromEntries(entry.card.cloze.answers.map(({ id }) =>
          [id, typeof a.answers?.[id] === "string" ? a.answers[id] : ""])) } : {}),
        ...(taskSelfReport ? {
          assessment: "self-report",
          selfReported: true,
          unverified: true,
          ...(selfReportNote ? { note: selfReportNote } : {}),
          ...(assistanceEvidence(entry.assistance).revealedBeforeAnswer ? { revealedBeforeAnswer: true } : {}),
        } : {}),
      };
      // One extra recall attempt per card, at the tail of this run (lib/contexts/study/grading-ops.js).
      if (grade <= 1 && !staleSnapshot) queueTailRetry(run, entry, live, deckId);
      const recordedAssistance = assistanceEvidence(applyExposureToAssistance(entry.assistance, s.learner?.solutionExposures, {
        cardId: live.id,
        deckId,
        draftId: deck.id,
        jobId: deck.editorial?.generation?.runId,
        beforeAt: timestamp,
      }));
      s.attempts.push({
        id: attemptId,
        runId: run.id,
        entryIndex,
        quiz_id: live.id,
        deckId,
        topic: live.topic,
        timestamp,
        grade,
        assessment: taskSelfReport ? "self-report" : choice || cloze ? "graded" : "self",
        ...(choice ? { selected, correct } : {}),
        ...(thinkingNote ? { thinkingNote } : {}),
        ...(taskSelfReport ? { correct: false, selfReported: true, unverified: true, ...(selfReportNote ? { learnerAnswer: selfReportNote } : {}) } : {}),
        elapsed_ms: answerElapsedMs(entry.startedAt, Date.now(), a.hiddenMs),
        retry: !!entry.retry,
        reviewSnapshot,
        before,
        after,
        ...(staleSnapshot ? { updatedAfterOpening: true } : {}),
        assistance: recordedAssistance,
      });
      if (taskSelfReport) entry.feedback.level = cardLevelFromOutcome(live, latestOutcomes(s.attempts), deckId);
      // A similar question (#1015) credits no prerequisite: one of them could be the question it was for, which it must never answer in the learner's place.
      const credited = correct && !taskSelfReport && !entry.retry && !staleSnapshot && !recordedAssistance.used && recordedAssistance.unseenStatus !== "unknown" && !run.similarFor
        ? creditPrerequisitesActive(s, { deckId, cardId: live.id }, run.id, timestamp)
        : 0;
      entry.feedback.credited = credited;
      if (credited > 0) Object.assign(entry, { prerequisitesCredited: true, creditedAt: timestamp });
      let selfGradeAdvanced = false;
      if (!choice && !cloze && !taskSelfReport && a.advanceOnSelfGrade === true && grade >= 3 && run.mode !== "exam") {
        const waiting = (e) => !e.feedback && !gradingPending(e);
        const afterIdx = run.entries.findIndex((e, at) => at > run.index && waiting(e));
        const firstIdx = run.entries.findIndex(waiting);
        run.index = afterIdx !== -1 ? afterIdx : firstIdx !== -1 ? firstIdx : run.entries.length;
        if (run.entries[run.index] && waiting(run.entries[run.index])) {
          run.entries[run.index].startedAt = Date.now();
        }
        selfGradeAdvanced = true;
      }
      const projected = projectRun(s, run);
      return selfGradeAdvanced ? { ...projected, selfGradeAdvanced: true, gradedFeedback: structuredClone(entry.feedback) } : projected;

    },
"review.move": (s, a) => {
      const run = get(s.runs, a.runId, "Review");
      if (run.closedAt) throw new Error("Review has ended");
      if (run.mode === "exam" && examExpired(run)) throw new Error("考试时间已到，请交卷");
      if (a.index !== undefined) {
        if (!Number.isInteger(a.index) || a.index < 0 || a.index >= run.entries.length)
          throw new Error("Invalid question index");
        if (run.mode === "exam") leaveQuestion(run, run.entries[run.index]);
        run.index = a.index;
        if (!run.entries[run.index].feedback) run.entries[run.index].startedAt = Date.now();
        return projectRun(s, run);
      }
      if (![-1, 1].includes(a.direction))
        throw new Error("Invalid direction");
      if (run.mode === "exam") leaveQuestion(run, run.entries[run.index]);
      // A question being graded in the background (#1031) counts as answered, pending: 下一题 goes on from it and never back to it.
      const waiting = (e) => !e.feedback && !gradingPending(e);
      if (
        a.direction === 1 &&
        run.mode !== "exam" &&
        waiting(run.entries[run.index] || {})
      )
        throw new Error("Answer this question before continuing");
      if (a.direction === 1 && run.mode !== "exam") {
        // 下一题 in practice goes to the next question still waiting (#1008): after the one on screen, else round to the first one left (a question set aside
        // with 先跳过), else the end of the round. ← (direction -1) still steps back one question, so an answered one can be read again.
        const after = run.entries.findIndex((e, at) => at > run.index && waiting(e));
        const first = run.entries.findIndex(waiting);
        run.index = after !== -1 ? after : first !== -1 ? first : run.entries.length;
      } else {
        run.index = Math.max(0, Math.min(run.entries.length, run.index + a.direction));
      }
      if (run.entries[run.index] && waiting(run.entries[run.index]))
        run.entries[run.index].startedAt = Date.now();
      return projectRun(s, run);

    },
"review.skip": (s, a) => {
      const run = get(s.runs, a.runId, "Review");
      const entry = run.entries[run.index];
      if (run.closedAt || run.mode === "exam") throw new Error("当前练习不能跳过此题");
      if (a.queueVersion !== undefined && a.queueVersion !== (run.queueVersion || 0))
        throw new Error("Question changed; refresh review");
      if (!entry || entry.card.id !== a.cardId || !entry.card.publicationUngrable)
        throw new Error("这道题无需跳过");
      run.entries.splice(run.index, 1);
      run.queueVersion = (run.queueVersion || 0) + 1;
      // The next question, or one set aside with 先跳过: the round ends only when none is left (#1449).
      landOnWaiting(run);
      return projectRun(s, run);
    },
"exam.submit": (s, a) => {
      const run = get(s.runs, a.runId, "Review");
      if (run.mode !== "exam") throw new Error("Not an exam run");
      if (run.submittedAt) return examReport(withActiveAttempts(s), run);
      if (run.closedAt) throw new Error("Exam has ended without submission");
      const submittedAt = Date.now();
      const timestamp = new Date(submittedAt).toISOString();
      if (run.examKinds === "case") {
        // Atomically persist any final typed answers on submit so a timeout never deadlocks on review.answer's examExpired check.
        if (a.responses && typeof a.responses === "object" && !Array.isArray(a.responses)) {
          for (const entry of run.entries) {
            if (entry.card.kind !== "open") continue;
            if (!Object.hasOwn(a.responses, entry.card.id)) continue;
            const raw = a.responses[entry.card.id];
            if (typeof raw !== "string") continue;
            if (raw.length > CASE_LIMITS.answerChars) throw new Error(`答案请控制在 ${CASE_LIMITS.answerChars} 字以内`);
            entry.response = raw.trim() ? raw : null;
          }
        }
        run.timings = cleanTimings(a.timings, run.entries.map((entry) => entry.card.id));
      }
      for (const entry of run.entries) {
        const deckId = entry.deckId ?? run.deckId,
          deck = get(s.decks, deckId, "Deck");
        if (entry.selected == null) continue;
        const selected = [...new Set(entry.selected)].sort();
        const ok =
          JSON.stringify(
            entry.card.options
              .filter((o) => o.correct)
              .map((o) => o.id)
              .sort(),
          ) === JSON.stringify(selected);
        const grade = ok ? 4 : 1,
          live = get(deck.cards, entry.card.id, "Question"),
          sched = cardScheduleSettings(s, deck, live),
          before = live.review ?? initialReview(sched.settings),
          after = schedule(before, grade, timestamp, sched.settings);
        const examAssistance = assistanceEvidence(applyExposureToAssistance(entry.assistance, s.learner?.solutionExposures, {
          cardId: live.id,
          deckId,
          draftId: deck.id,
          jobId: deck.editorial?.generation?.runId,
          beforeAt: timestamp,
        }));
        live.review = after;
        entry.revealed = true;
        entry.feedback = {
          correct: ok,
          grade,
          selected,
          nextDue: after.due_at,
          ...(sched.isFocus ? { focusScheduled: true } : {}),
          level: cardLevel({ ...live, review: after }, grade),
        };
        const elapsedMs = questionSpentMs(run, entry, submittedAt);
        s.attempts.push({
          id: id(),
          runId: run.id,
          quiz_id: live.id,
          deckId,
          topic: live.topic,
          timestamp,
          grade,
          assessment: "graded",
          selected,
          correct: ok,
          ...(elapsedMs > 0 ? { elapsed_ms: elapsedMs } : {}),
          before,
          after,
          ...(examAssistance.used || examAssistance.unseenStatus ? { assistance: examAssistance } : {}),
        });
      }
      run.closedAt = timestamp;
      run.submittedAt = timestamp;
      return examReport(withActiveAttempts(s), run);

    },
/* Highlights of a case scenario belong to the run they were made in (WP12). */
"review.highlights": (s, a) => {
      const run = get(s.runs, a.runId, "Review");
      const deck = s.decks.find((item) => item.id === (run.paper?.deckId ?? run.deckId ?? run.entries[0]?.deckId));
      if (!isCaseDeck(deck)) throw new Error("只有案例题可以标注原文");
      const source = s.sources.find((item) => item.id === deck.case.sourceId);
      run.highlights = cleanHighlights(a.highlights, scenarioParagraphs(source?.text));
      return { runId: run.id, highlights: run.highlights };
    },
"focus.set": (s, a) => setFocus(s, a),
"study.session.start": (s, a) => {
      s.studySessions ||= [];
      const session = createStudySession(s, a);
      s.studySessions.push(session);
      return session;
    },
"study.session.update": (s, a) => {
      s.studySessions ||= [];
      const targetId = a.sessionId || a.id;
      const session = s.studySessions.find((item) => item.id === targetId);
      if (!session) throw new Error(`StudySession not found: ${targetId}`);
      const updated = updateStudySession(session, a, s);
      const idx = s.studySessions.findIndex((item) => item.id === targetId);
      s.studySessions[idx] = updated;
      if (a.goal) recordPredictionChange(s, updated, '目标范围调整');
      return updated;
    },
"study.session.artifact.save": (s, a) => {
      s.studySessions ||= [];
      const targetId = a.sessionId || a.id;
      const session = s.studySessions.find((item) => item.id === targetId);
      if (!session) throw new Error(`StudySession not found: ${targetId}`);
      return upsertTeachingArtifact(session, a);
    },
"study.session.pause": (s, a) => {
      s.studySessions ||= [];
      const targetId = a.sessionId || a.id;
      const session = s.studySessions.find((item) => item.id === targetId);
      if (!session) throw new Error(`StudySession not found: ${targetId}`);
      session.status = "paused";
      session.version = (session.version || 1) + 1;
      session.updatedAt = Date.now();
      return session;
    },
"study.session.resume": (s, a) => {
      const result = resumeStudySession(s, a);
      if (result?.found && result.session && result.session.status === "paused") {
        result.session.status = "active";
        result.session.version = (result.session.version || 1) + 1;
        result.session.updatedAt = Date.now();
      }
      return result;
    },
"study.session.end": (s, a) => {
      s.studySessions ||= [];
      const targetId = a.sessionId || a.id;
      const session = s.studySessions.find((item) => item.id === targetId);
      if (!session) throw new Error(`StudySession not found: ${targetId}`);
      session.status = "ended";
      session.version = (session.version || 1) + 1;
      session.updatedAt = Date.now();
      return session;
    },
"review.draft.save": (s, a) => {
      /* A save that lost its question (the round ended or went away, the queue was rebuilt, it was answered) is dropped and says so, not an error: the panel waits for
         this write before a step, and a question that is gone must not hold the learner up. Nothing changed, so nothing is committed (lib/runtime/builtins.js ends the transaction on noWrite). */
      const stale = (reason) => { throw Object.assign(new Error(`Draft not saved: ${reason}`), { noWrite: { ok: false, stale: reason, runId: a.runId, cardId: a.cardId } }); };
      const run = (s.runs || []).find((item) => item.id === a.runId);
      if (!run || run.closedAt) return stale("run");
      const cardId = a.cardId;
      let entry;
      // The panel names the place: a tail retry has the card id of an earlier, answered entry. The same card at the same place is the same question, whatever the
      // queue did around it (review.queue.edit never moves the question on screen), so only a save that names no place goes by the version.
      if (Number.isInteger(a.index)) {
        entry = cardId === undefined ? null : entryOf(run, a.deckId, cardId, { index: a.index });
        if (!entry) return stale("question");
      } else {
        if (a.queueVersion !== undefined && a.queueVersion !== (run.queueVersion || 0)) return stale("queue");
        entry = entryOf(run, a.deckId, cardId, { prefer: 'current' });
      }
      if (!entry) throw new Error("Question entry not found in run");
      if (entry.feedback) return stale("answered");
      const parsed = a.draft ? parseDraft(a.draft) : null;
      if (a.thinkingNote !== undefined) {
        const note = normalizeThinkingNote(a.thinkingNote);
        if (note) entry.thinkingNote = note;
        else delete entry.thinkingNote;
      }
      if (parsed) entry.draft = { ...parsed.draft, updatedAt: Date.now() };
      // Evidence only ever adds up: a later save cannot take back help already recorded.
      if (a.assistance) entry.assistance = assistanceEvidence(entry.assistance, a.assistance);
      return { ok: true, runId: run.id, cardId: entry.card?.id, draft: entry.draft || null, assistance: entry.assistance || null, ...(parsed?.truncated ? { truncated: true } : {}) };
    },
"study.branch.open": (s, a) => {
      const opened = openBranchCard(s, a);
      recordPredictionChange(s, opened.session, '新增前置支线');
      return opened;
    },
"study.branch.return": (s, a) => {
      const returned = returnFromBranch(s, a);
      recordPredictionChange(s, returned.session, '前置支线已回到原题');
      return returned;
    },
"study.qa.organize": (s, a) => saveGuidedQA(s, a),
/* 带学「现场出一道新题」(#547), the session's side only: the library context starts the supplement job (lib/contexts/library: study.question.prepare /
   result / cancel) and these record what the session waits for and what it got. They are not the assistant's (lib/assistant-boundary.js). */
"study.question.wait": (s, a) => {
      const asked = checkQuestionRequest(s, a);
      if (typeof a.jobId !== "string" || !a.jobId) throw new Error("jobId is required");
      return markPreparing(asked.session, { jobId: a.jobId, deckId: asked.deck.id, knownCardIds: asked.knownCardIds });
    },
"study.question.settle": (s, a) => {
      const session = get(s.studySessions || [], a.sessionId, "StudySession");
      const preparing = session.focus?.kind === "preparing-card" ? session.focus : null;
      if (!preparing || preparing.jobId !== a.jobId) return { settled: false };
      // What the wait cost: the tokens the job used, spent whether or not the question passed.
      const keepCost = (cardId) => recordGenerationUsage(session, { jobId: a.jobId, deckId: preparing.deckId, cardId, tokenUsage: a.tokenUsage });
      if (a.cardId === undefined) { keepCost(); return { settled: true, focus: settlePreparing(session, { status: "failed" }) }; }
      // Only the question that job added to that deck: a card that was there before it started is never shown as the new one.
      const deck = get(s.decks, preparing.deckId, "Deck");
      if (!deck.cards.some((card) => card.id === a.cardId) || (preparing.knownCardIds || []).includes(a.cardId)) throw new Error("This question was not added by the session's job");
      keepCost(a.cardId);
      return { settled: true, focus: settlePreparing(session, { status: "ready", deckId: deck.id, card: { id: a.cardId } }, { runId: a.runId }) };
    },
"study.question.release": (s, a) => cancelQuestionPreparation((s.studySessions || []).find((item) => item.id === (a.sessionId || a.id))),
  // The background grade of a practice answer: its marker, the correction gate and the one manual grade change (#1031).
  ...gradingMutations,
  "review.grade.adjust": (s, a) => {
    if (!a?.clozeEquivalent) return gradingMutations["review.grade.adjust"](s, a);
    const run = get(s.runs, a.runId, "Review");
    if (run.mode === "exam") throw new Error("模拟考成绩不能手动改判");
    if (run.closedAt) throw new Error("这一轮已经结束，不能再改判");
    const idx = Number.isInteger(a.entryIndex) ? a.entryIndex : run.index;
    const entry = run.entries[idx];
    if (!entry || (a.cardId && entry.card.id !== a.cardId) || (a.deckId && (entry.deckId ?? run.deckId) !== a.deckId))
      throw new Error("Question changed; refresh review");
    if (entry.retry || entry.card.kind !== "cloze" || !entry.feedback) throw new Error("只有已作答的填空题可以等价改判");
    if (entry.feedback.correct) return projectRun(s, run);
    const deckId = entry.deckId ?? run.deckId;
    const deck = get(s.decks, deckId, "Deck");
    const live = get(deck.cards, entry.card.id, "Question");
    const timestamp = new Date().toISOString();
    const stale = !!entry.feedback.updatedAfterOpening;
    const attempt = (s.attempts || []).findLast((item) => !item.voidedAt && item.runId === run.id && item.quiz_id === live.id
      && (!item.deckId || item.deckId === deckId)
      && !item.retry && (entry.lastAttemptId ? item.id === entry.lastAttemptId : item.entryIndex === idx));
    if (!stale && (!attempt || JSON.stringify(live.review) !== JSON.stringify(attempt.after)))
      throw new Error("这道题之后又复习过，这次的结果不能再改判");
    const targetGrade = autoGradeOf(true, entry.assistance);
    const sched = cardScheduleSettings(s, deck, live);
    const before = structuredClone((stale ? live.review : entry.reviewBefore) ?? null) ?? initialReview(s.settings);
    const after = stale ? before : schedule(before, targetGrade, timestamp, sched.settings);
    if (!stale) live.review = after;
    if (a.saveAccept === true && Array.isArray(live.cloze?.answers) && entry.feedback.answers) {
      for (const ans of live.cloze.answers) {
        const typed = typeof entry.feedback.answers[ans.id] === "string" ? entry.feedback.answers[ans.id].trim() : "";
        if (!typed) continue;
        const existing = Array.isArray(ans.accept) ? ans.accept : [];
        if (typed !== ans.value && !existing.includes(typed)) ans.accept = [...existing, typed];
      }
    }
    const fb = entry.feedback;
    if (!("gradeOriginal" in fb)) fb.gradeOriginal = fb.grade;
    Object.assign(fb, {
      grade: targetGrade,
      correct: true,
      clozeEquivalent: true,
      retryQueued: false,
      nextDue: after.due_at,
      adjustedAt: timestamp,
      level: cardLevel({ ...live, review: after }, targetGrade),
      ...(targetGrade === 3 && !stale ? { hintGraded: true } : {}),
    });
    if (Array.isArray(fb.details)) {
      fb.details = fb.details.map((d) => (d && !d.correct ? { ...d, correct: true, equivalent: true } : d));
    }
    const retryAt = run.entries.findIndex((item, i) => i > idx && item.retry && !item.feedback && !gradingPending(item)
      && item.card?.id === live.id && (item.deckId ?? run.deckId) === deckId);
    if (retryAt !== -1) {
      run.entries.splice(retryAt, 1);
      run.queueVersion = (run.queueVersion || 0) + 1;
    }
    if (attempt) {
      if (!("gradeOriginal" in attempt)) attempt.gradeOriginal = attempt.grade;
      Object.assign(attempt, { grade: targetGrade, correct: true, after, adjustedAt: timestamp, clozeEquivalent: true });
    }
    const assistance = attempt?.assistance || {};
    settlePrerequisiteCredit(s, {
      run, entry, deckId, cardId: live.id, timestamp,
      eligible: !assistance.used && assistance.unseenStatus !== "unknown" && !stale && !run.similarFor,
    });
    return projectRun(s, run);
  },
  ...undoMutations,
  ...errorReasonMutations,
};
  Object.assign(handlers, dailyPlanOperations(ports));
  return { handlers, mutations };
}
