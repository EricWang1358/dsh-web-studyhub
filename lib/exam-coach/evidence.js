import { DELAYED_RETENTION_MS, cleanStr, diagnoseChoiceAttempt, isFamilyCalibrated, normalizeCoachSpec, timeOf } from "./spec.js";
import { coachCourseDecks, coachCourseSources, extractHeadingsFromSources } from "./assessment-analysis.js";
import { isNearDuplicateOfExposedSample } from "./generation-request.js";
import { assistanceEvidence } from "../study-progress.js";
import { cardExposureStatus, exposureStampReader } from "../solution-exposure.js";
import { cardRef, isActiveAttempt, isPrerequisiteCredit, uniqueCardDecks } from "../mastery.js";
import { cardStemText } from "../cloze-text.js";
import { isCaseDeck } from "../case-study.js";
import { isSelfReportedAttempt, rubricAttemptPassed } from "../course-method-progress.js";
import { isSurfaceApplicationOnly } from "../coach.js";
import { validateDeck } from "../domain.js";

export function activeSourceIdSet(state) {
  if (!Array.isArray(state?.sources)) return null;
  return new Set(state.sources.filter((s) => s && !s.archived && s.id).map((s) => s.id));
}

export function caseDeckHasValidMaterial(deck, validSourceIds) {
  if (!isCaseDeck(deck)) return false;
  const sourceId = cleanStr(deck.case?.sourceId, 160);
  if (!sourceId) return false;
  return validSourceIds ? validSourceIds.has(sourceId) : true;
}

function matchCardToFamily(card, families) {
  if (!card || !families.length) return null;
  if (card.taskFamilyId) {
    const direct = families.find((f) => f.id === card.taskFamilyId);
    if (direct) return direct;
  }
  const hay = `${card.topic || ""} ${card.objective || ""} ${card.prompt || ""}`.toLowerCase();
  for (const f of families) {
    const keys = [...f.knowledgePoints, f.title].map((k) => k.toLowerCase()).filter(Boolean);
    if (keys.some((k) => k.length >= 2 && hay.includes(k))) return f;
  }
  return null;
}

function cardCountsForTaskFamily(card, family, deck = null, validSourceIds = null) {
  if (!card || !family) return false;
  if (card.variantMeta?.countsForOriginalTask === false) return false;
  if (card.origin?.reason === "too-hard") return false;
  const isRealCaseDeckCard = card.kind === "open" && caseDeckHasValidMaterial(deck, validSourceIds);
  const isComplexFamily = ["open", "task", "case"].includes(family.primaryFormat) || family.reasoningSteps.length >= 2;
  if (isComplexFamily && (card.kind === "flashcard" || (!isRealCaseDeckCard && isSurfaceApplicationOnly(card)))) return false;
  if (!family.allowFormSubstitute && card.kind !== family.primaryFormat) {
    const isRealCaseCard = family.primaryFormat === "case"
      && card.kind === "open"
      && (card.sharedMaterial || card.caseText || isRealCaseDeckCard);
    if (!isRealCaseCard) {
      return false;
    }
  }
  return true;
}

/**
 * When inline Socratic tutoring on `card` actually helped the answer `att`: a hint was used or the reference answer was
 * shown, and it happened in the same round (#1367-1, #1395 review). Opening the drawer, or answering inside it on your
 * own, is not help; help from an earlier round never follows the question into a later, independent attempt.
 * Records written before the round was stamped carry no `helpRunId` and therefore never disqualify anything — no history
 * is re-judged.
 */
function socraticHelpAt(card, att) {
  const socratic = card?.socratic;
  if (!socratic || typeof socratic !== "object") return 0;
  const gaveHelp = Boolean(socratic.revealed || (Number(socratic.maxHintLevelUsed) || 0) > 0 || (Number(socratic.hintLevel) || 0) > 0);
  if (!gaveHelp || !socratic.helpRunId || !att?.runId || socratic.helpRunId !== att.runId) return 0;
  return timeOf(socratic.helpAt);
}

/**
 * Three-layer separated evidence readout (#853 / #847):
 * 1. `materialCoverage` (资料覆盖)
 * 2. `trainingCoverage` (训练覆盖: planned / generated / verifiedUsable / practiced + version binding)
 * 3. `capabilityEvidence` (独立能力证据: familiarity vs same-item repeat vs assisted/exposed vs unseen independent vs >=12h delayed vs timed)
 */
export function computeCoachEvidence(state = {}, { course = "", spec: explicitSpec } = {}) {
  const rawSpec = explicitSpec || state?.learner?.examCoach?.[course || "__default__"] || {};
  const spec = normalizeCoachSpec(rawSpec, course);
  const validSourceIds = activeSourceIdSet(state);
  const sources = coachCourseSources(state, course);
  const decks = coachCourseDecks(state?.decks, state, course);
  const drafts = coachCourseDecks(state?.drafts, state, course);
  const allDecksAndDrafts = [...decks, ...drafts];
  const publishedCards = decks.flatMap((d) => (d.cards || []).map((c) => ({ card: c, deck: d, isDraft: false })));
  const allCards = allDecksAndDrafts.flatMap((d) => (d.cards || []).map((c) => ({ card: c, deck: d, isDraft: drafts.includes(d) })));

  // 1. Material Coverage (资料覆盖)
  const headings = extractHeadingsFromSources(sources);
  const sectionUnits = headings.length
    ? headings.map((h) => ({ id: `${h.sourceId}:${h.heading}`, label: h.heading, sourceId: h.sourceId }))
    : sources.map((s) => ({ id: s.id, label: s.title || s.id, sourceId: s.id }));

  let coveredSectionCount = 0;
  const uncoveredSections = [];
  for (const sec of sectionUnits) {
    const covered = publishedCards.some(({ card }) => {
      const cited = (card.citations || []).some((c) => c.sourceId === sec.sourceId);
      const topicHit = `${card.topic || ""} ${cardStemText(card)}`.includes(sec.label.slice(0, Math.min(6, sec.label.length)));
      return cited || topicHit;
    });
    if (covered) coveredSectionCount += 1;
    else uncoveredSections.push(sec.label);
  }
  const recallOnlyCardCount = publishedCards.filter(({ card }) => card.kind === "flashcard" || card.kind === "cloze").length;
  const surfaceApplicationCardCount = publishedCards.filter(
    ({ card, deck }) => !(card.kind === "open" && caseDeckHasValidMaterial(deck, validSourceIds)) && isSurfaceApplicationOnly(card),
  ).length;

  const materialCoverage = {
    totalSources: sources.length,
    totalSections: sectionUnits.length,
    coveredSections: coveredSectionCount,
    ratio: sectionUnits.length > 0 ? Number((coveredSectionCount / sectionUnits.length).toFixed(3)) : 0,
    uncoveredSections: uncoveredSections.slice(0, 15),
    totalPublishedCards: publishedCards.length,
    recallOnlyCardCount,
    surfaceApplicationCardCount,
  };

  // Index feedback & attempts (voided and stale updatedAfterOpening never count as formal answers; a prerequisite credit is no answer at all).
  let owners;
  const legacyDeckOf = (cardId) => (owners ??= uniqueCardDecks(state?.decks)).get(cardId);
  const refOf = (record, cardId) => {
    if (!cardId) return null;
    const deckId = record.deckId || legacyDeckOf(cardId);
    return deckId ? cardRef(deckId, cardId) : null;
  };
  const downFeedbackRefs = new Set(
    (state?.feedback || []).filter((f) => f?.vote === "down" && (f.tags || []).some((t) => t !== "too-easy" && t !== "too-hard"))
      .map((f) => refOf(f, f.cardId)).filter(Boolean),
  );
  const attempts = (state?.attempts || [])
    .filter((att) => isActiveAttempt(att) && !att.updatedAfterOpening && !isPrerequisiteCredit(att))
    .map(att => ({ att, ref: refOf(att, att.quiz_id || att.cardId) })).filter(item => item.ref)
    .sort((a, b) => timeOf(a.att.timestamp) - timeOf(b.att.timestamp));
  const attemptsByCard = new Map();
  for (const { att, ref } of attempts) {
    if (!attemptsByCard.has(ref)) attemptsByCard.set(ref, []);
    attemptsByCard.get(ref).push(att);
  }

  // 2. Training Coverage (训练覆盖)
  let plannedTotal = 0;
  let generatedTotal = 0;
  let verifiedUsableTotal = 0;
  let practicedTotal = 0;
  let outdatedVersionCardCount = 0;
  let excludedScaffoldOrDowngradeCount = 0;

  const familyCoverage = spec.taskFamilies.map((f) => {
    const isDeferred = spec.crunchMode.enabled && (f.priority === "deferred" || spec.crunchMode.deferredFamilyIds.includes(f.id));
    const planned = isDeferred ? 0 : f.quota * f.questionsPerUnit;
    let generated = 0;
    let verifiedUsable = 0;
    let practiced = 0;
    let outdated = 0;
    let excluded = 0;

    for (const { card, deck } of allCards) {
      const matched = matchCardToFamily(card, [f]);
      if (!matched) continue;
      if (card.coachSpecVersion && card.coachSpecVersion !== spec.specVersion) {
        outdated += 1;
        outdatedVersionCardCount += 1;
        continue;
      }
      if (!cardCountsForTaskFamily(card, f, deck, validSourceIds)) {
        excluded += 1;
        excludedScaffoldOrDowngradeCount += 1;
        continue;
      }
      generated += 1;
      const deckErrs = validateDeck({ title: deck.title || "check", cards: [card] }, state?.sources || []).errors;
      const ref = cardRef(deck.id, card.id);
      const usable = deckErrs.length === 0 && !downFeedbackRefs.has(ref);
      if (usable) {
        verifiedUsable += 1;
        const cardAtts = attemptsByCard.get(ref) || [];
        if (cardAtts.some((a) => !isSelfReportedAttempt(a) && a.assessment !== "self")) {
          practiced += 1;
        }
      }
    }

    plannedTotal += planned;
    generatedTotal += generated;
    verifiedUsableTotal += verifiedUsable;
    practicedTotal += practiced;

    return {
      familyId: f.id,
      title: f.title,
      primaryFormat: f.primaryFormat,
      calibrated: isFamilyCalibrated(f, spec.specVersion),
      deferred: isDeferred,
      planned,
      generated,
      verifiedUsable,
      practiced,
      outdatedVersionCount: outdated,
      excludedCount: excluded,
    };
  });

  const trainingCoverage = {
    specVersion: spec.specVersion,
    planned: plannedTotal,
    generated: generatedTotal,
    verifiedUsable: verifiedUsableTotal,
    practiced: practicedTotal,
    outdatedVersionCardCount,
    excludedScaffoldOrDowngradeCount,
    families: familyCoverage,
  };

  // 3. Independent Capability Evidence (独立能力证据, #847)
  const cardLookup = new Map(publishedCards.map(entry => [cardRef(entry.deck.id, entry.card.id), entry]));
  const exposures = state?.learner?.solutionExposures || [];
  // An answer stamped exposed by another deck's receipt before #1849 is told apart from the library (lib/solution-exposure.js).
  const storedAssistance = exposureStampReader(exposures, state);

  const reviewedCards = publishedCards.filter(({ card }) => Number(card.review?.reps || 0) > 0).length;
  const highStabilityCards = publishedCards.filter(({ card }) => Number(card.review?.interval || card.review?.stability || 0) >= 7).length;

  let sameItemRepeatCount = 0;
  let assistedOrExposedCount = 0;
  let selfReportedCount = 0;
  let unknownLegacyCount = 0;
  let unseenIndependentPassCount = 0;
  let timedPassedCount = 0;
  let untimedUnknownCount = 0;
  let overBudgetCount = 0;
  let missingTimestampCount = 0;

  const seenCardAttemptCount = new Map();
  const familyFirstActivityAt = new Map();
  const familyUnseenPassEvents = new Map();
  const misconceptionTallies = new Map();

  for (const { att, ref } of attempts) {
    const entry = cardLookup.get(ref);
    if (!entry) continue;
    const { card, deck } = entry;
    const priorOnSameCard = seenCardAttemptCount.get(ref) || 0;
    seenCardAttemptCount.set(ref, priorOnSameCard + 1);

    const matchedFamily = matchCardToFamily(card, spec.taskFamilies);
    const attMs = timeOf(att.timestamp);
    if (!attMs) missingTimestampCount += 1;
    if (matchedFamily && attMs > 0 && !familyFirstActivityAt.has(matchedFamily.id)) {
      familyFirstActivityAt.set(matchedFamily.id, { atMs: attMs, ref });
    }

    // Choice misconception tracking by stable option.id
    if (Array.isArray(card.options) && Array.isArray(att.selected) && att.selected.length > 0) {
      const currentCounts = Object.fromEntries([...misconceptionTallies.entries()].map(([k, v]) => [k, v.count]));
      const diag = diagnoseChoiceAttempt(card, att.selected, currentCounts);
      for (const m of diag.matchedMisconceptions) {
        const prev = misconceptionTallies.get(m.misconceptionId) || { id: m.misconceptionId, reason: m.reason, count: 0 };
        prev.count += 1;
        misconceptionTallies.set(m.misconceptionId, prev);
      }
    }

    if (isSelfReportedAttempt(att) || att.assessment === "self" || card.kind === "flashcard") {
      selfReportedCount += 1;
      continue;
    }

    const isPass = (att.assessment === "rubric" || att.assessment === "task-static" || att.taskCheck)
      ? rubricAttemptPassed(att)
      : (att.correct === true || (typeof att.grade === "number" && att.grade >= 3));
    if (!isPass) continue;

    // Exclude scaffolds, downgraded forms, and surface-only "某公司" wrappers from complex capability passes
    if (card.variantMeta?.countsForOriginalTask === false || card.origin?.reason === "too-hard") {
      assistedOrExposedCount += 1;
      continue;
    }
    if (matchedFamily && !cardCountsForTaskFamily(card, matchedFamily, deck, validSourceIds)) {
      assistedOrExposedCount += 1;
      continue;
    }
    if (!matchedFamily && !(card.kind === "open" && caseDeckHasValidMaterial(deck, validSourceIds)) && isSurfaceApplicationOnly(card)) {
      // Surface wrapper on a recall card cannot count as complex unseen task transfer when task families exist
      if (spec.taskFamilies.length > 0) {
        sameItemRepeatCount += 0;
        continue;
      }
    }

    if (priorOnSameCard > 0 || att.retry) {
      sameItemRepeatCount += 1;
      continue;
    }

    // The receipts that mark an answer are those of the deck it was given in (`deck`: attempts are looked up by deck and card): card IDs repeat across decks.
    const exposureScope = {
      cardId: card.id,
      deckId: deck.id,
      draftId: deck.id,
      jobId: deck.editorial?.generation?.runId,
      beforeAt: att.timestamp,
    };
    const expStatus = cardExposureStatus(exposures, exposureScope);
    const nearDupExposed = isNearDuplicateOfExposedSample(cardStemText(card), spec, att.timestamp);
    const socraticAt = socraticHelpAt(card, att);
    const socraticExposed = socraticAt > 0 && (!attMs || socraticAt <= attMs);
    const ev = assistanceEvidence(
      storedAssistance(att.assistance, exposureScope),
      expStatus.exposed ? { blueprintExposed: true, unseenStatus: "exposed" } : {},
      expStatus.unseenStatus === "unknown" ? { unseenStatus: "unknown" } : {},
      nearDupExposed ? { sampleExposed: true, unseenStatus: "exposed" } : {},
      socraticExposed ? { askedTutorBeforeAnswer: true, unseenStatus: "exposed" } : {},
    );

    if (ev.used || expStatus.exposed || nearDupExposed || socraticExposed) {
      assistedOrExposedCount += 1;
      continue;
    }
    if (ev.unseenStatus === "unknown") {
      unknownLegacyCount += 1;
      continue;
    }

    unseenIndependentPassCount += 1;

    // Timing check against family or card budget (never fabricate when elapsed_ms is absent!)
    const budgetSec = Number(card.timeBudgetSec || matchedFamily?.timeBudgetSec || 0);
    if (att.assessment !== "oral" && typeof att.elapsed_ms === "number" && att.elapsed_ms > 0 && budgetSec > 0) {
      if (att.elapsed_ms <= budgetSec * 1000) timedPassedCount += 1;
      else overBudgetCount += 1;
    } else {
      untimedUnknownCount += 1;
    }

    if (matchedFamily) {
      if (!familyUnseenPassEvents.has(matchedFamily.id)) familyUnseenPassEvents.set(matchedFamily.id, []);
      familyUnseenPassEvents.get(matchedFamily.id).push({ ref, atMs: attMs });
    }
  }

  // Delayed (>= 12h) transfer verification per active task family
  const activeFamilies = spec.taskFamilies.filter((f) => f.quota > 0 && !(spec.crunchMode.enabled && f.priority === "deferred"));
  let delayedPassedFamilyCount = 0;
  let delayedUnknownFamilyCount = 0;
  for (const f of activeFamilies) {
    const first = familyFirstActivityAt.get(f.id);
    const passes = familyUnseenPassEvents.get(f.id) || [];
    if (!first || passes.length === 0) continue;
    if (passes.some((p) => !p.atMs) || !first.atMs) {
      delayedUnknownFamilyCount += 1;
      continue;
    }
    const hasDelayedDistinctTransfer = passes.some(
      (p) => p.ref !== first.ref && p.atMs - first.atMs >= DELAYED_RETENTION_MS,
    );
    if (hasDelayedDistinctTransfer) delayedPassedFamilyCount += 1;
  }

  const delayedStatus = missingTimestampCount > 0 && delayedPassedFamilyCount === 0 && unseenIndependentPassCount > 0
    ? "unknown"
    : delayedPassedFamilyCount > 0 && delayedPassedFamilyCount >= activeFamilies.length && activeFamilies.length > 0
      ? "verified"
      : delayedPassedFamilyCount > 0
        ? "partial"
        : "not-yet-verified";

  const timedStatus = unseenIndependentPassCount === 0
    ? "not-yet-verified"
    : timedPassedCount === 0 && untimedUnknownCount > 0
      ? "unknown"
      : timedPassedCount > 0 && overBudgetCount === 0 && untimedUnknownCount === 0
        ? "verified"
        : timedPassedCount > 0
          ? "partial"
          : "over-budget";

  const misconceptions = [...misconceptionTallies.values()].map((m) => ({
    misconceptionId: m.id,
    reason: m.reason,
    occurrences: m.count,
    hypothesisType: m.count >= 2 ? "recurring-pattern" : "candidate-hypothesis",
    confirmedMisconception: m.count >= 2,
  }));

  const readyForExam = activeFamilies.length > 0
    && activeFamilies.every((f) => (familyUnseenPassEvents.get(f.id) || []).length > 0)
    && delayedPassedFamilyCount === activeFamilies.length
    && timedStatus === "verified";

  return {
    specVersion: spec.specVersion,
    materialCoverage,
    trainingCoverage,
    capabilityEvidence: {
      reviewFamiliarity: {
        reviewedCards,
        highStabilityCards,
        note: "复习熟练度仅表示见过的卡片间隔稳定，不代表未见变式独立考试能力。",
      },
      sameItemRepeatCount,
      assistedOrExposedCount,
      selfReportedCount,
      unknownLegacyCount,
      unseenIndependentPassCount,
      delayedIndependent: {
        thresholdHours: 12,
        passedFamilyCount: delayedPassedFamilyCount,
        totalActiveFamilyCount: activeFamilies.length,
        unknownFamilyCount: delayedUnknownFamilyCount,
        status: delayedStatus,
      },
      timedIndependent: {
        passedCount: timedPassedCount,
        overBudgetCount,
        untimedUnknownCount,
        status: timedStatus,
      },
      misconceptionHypotheses: misconceptions,
      readyForExam,
      verdict: readyForExam
        ? "已具备当前校准任务族的未见独立、隔日保持与限时通过证据"
        : unseenIndependentPassCount > 0
          ? "已有部分未见题独立通过证据，但尚未补齐全部重点任务族的隔日（≥12h）或限时验证"
          : materialCoverage.ratio >= 0.9 && publishedCards.length > 0
            ? "资料覆盖较高，但尚无复杂任务族的未见题独立通过证据（不能把记忆卡掌握度当考试准备度）"
            : "尚未建立未见题独立作答证据",
    },
  };
}
