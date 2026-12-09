import { cleanStr } from "./spec.js";
import { clipText, coachCourseDecks } from "./assessment-analysis.js";
import { activeSourceIdSet, caseDeckHasValidMaterial } from "./evidence.js";
import { cardRef } from "../mastery.js";
import { isCaseDeck } from "../case-study.js";

function cardSubpartsCount(card) {
  if (Array.isArray(card?.subquestions) && card.subquestions.length > 0) return card.subquestions.length;
  if (Array.isArray(card?.parts) && card.parts.length > 0) return card.parts.length;
  if (Array.isArray(card?.caseQuestions) && card.caseQuestions.length > 0) return card.caseQuestions.length;
  return 0;
}

function cardHasSharedMaterial(card) {
  return Boolean(cleanStr(card?.sharedMaterial, 50) || cleanStr(card?.caseText, 50) || cleanStr(card?.passage, 50));
}

function cardHasValidFigure(card) {
  if (card?.missingFigure === true) return false;
  return Boolean(
    (card?.figure && typeof card.figure === "object" && (card.figure.src || card.figure.svg || card.figure.assetId))
    || cleanStr(card?.imageUrl, 200)
    || cleanStr(card?.diagramSvg, 200),
  );
}

/**
 * Strict 同型模拟 (homomorphic mock-paper) composer (#853):
 * - Preserves subquestion trees (`subpartsCount > 1` never filled by scattered flat single questions)
 * - Enforces shared-material presence when `requiresSharedMaterial === true`
 * - Never silently converts missing required figures (`requiresFigure === true` or `card.requiresFigure === true`) into plain text
 * - Computes optional-section (`optionalChoose: { choose: K, total: N }`) marks & time over `K` only, never double-counting all `N`
 * - Never pads shortfalls with unrelated question kinds; emits machine-checkable `shortfalls`
 */
export function composeStrictMockPaper(state = {}, { course = "", examShape = {} } = {}) {
  const sectionsSpec = Array.isArray(examShape.sections) ? examShape.sections : [];
  const validSourceIds = activeSourceIdSet(state);
  const decks = coachCourseDecks(state?.decks, state, course);
  const candidatePool = decks.flatMap((d) => (d.cards || []).map((c) => ({ card: c, deckId: d.id, deck: d })));
  const usedCards = new Map();

  const composedSections = [];
  const shortfalls = [];
  let totalMarks = 0;
  let targetMarks = 0;
  let totalTimeSec = 0;

  for (let sIdx = 0; sIdx < sectionsSpec.length; sIdx += 1) {
    const sec = sectionsSpec[sIdx] || {};
    const sectionId = cleanStr(sec.id, 60) || `sec-${sIdx + 1}`;
    const title = cleanStr(sec.title, 120) || `第 ${sIdx + 1} 大题`;
    const allowedKinds = Array.isArray(sec.allowedKinds) && sec.allowedKinds.length
      ? sec.allowedKinds
      : [sec.kind || "quiz"];
    const optionalChoose = sec.optionalChoose && Number.isInteger(sec.optionalChoose.choose) && Number.isInteger(sec.optionalChoose.total)
      && sec.optionalChoose.choose > 0 && sec.optionalChoose.total >= sec.optionalChoose.choose
      ? { choose: sec.optionalChoose.choose, total: sec.optionalChoose.total }
      : null;

    const requiredPoolCount = optionalChoose ? optionalChoose.total : (Number.isInteger(sec.count) && sec.count > 0 ? sec.count : 1);
    const scoredItemCount = optionalChoose ? optionalChoose.choose : requiredPoolCount;
    const marksPerItem = Number.isFinite(Number(sec.marksPerItem)) && Number(sec.marksPerItem) > 0 ? Number(sec.marksPerItem) : 5;
    const timePerItemSec = Number.isInteger(sec.timePerItemSec) && sec.timePerItemSec > 0 ? sec.timePerItemSec : 180;
    const subpartsCount = Number.isInteger(sec.subpartsCount) && sec.subpartsCount > 1 ? sec.subpartsCount : 0;
    const requiresSharedMaterial = sec.requiresSharedMaterial === true;
    const requiresFigure = sec.requiresFigure === true;
    const acceptsCaseDeck = (requiresSharedMaterial || subpartsCount > 1 || allowedKinds.includes("case"))
      && (allowedKinds.includes("case") || allowedKinds.includes("open"));

    targetMarks += scoredItemCount * marksPerItem;

    const picked = [];
    const seenCaseDeckIds = new Set();
    let rejectedFlatSubparts = 0;
    let rejectedMissingMaterial = 0;
    let rejectedMissingFigure = 0;

    for (const item of candidatePool) {
      if (picked.length >= requiredPoolCount) break;
      const { card, deck } = item;
      if (!card?.id || usedCards.has(cardRef(item.deckId, card.id))) continue;

      if (acceptsCaseDeck && isCaseDeck(deck)) {
        if (seenCaseDeckIds.has(item.deckId)) continue;
        seenCaseDeckIds.add(item.deckId);

        const eligibleCards = (deck.cards || []).filter((c) => {
          if (!c?.id || usedCards.has(cardRef(item.deckId, c.id))) return false;
          if (c.suspended) return false;
          if (c.kind !== "open") return false;
          if (c.variantMeta?.countsForOriginalTask === false || c.origin?.reason === "too-hard") return false;
          if (sec.taskFamilyId && c.taskFamilyId !== sec.taskFamilyId) return false;
          return true;
        });
        if (eligibleCards.length === 0) continue;

        if (!caseDeckHasValidMaterial(deck, validSourceIds)) {
          if (requiresSharedMaterial || allowedKinds.includes("case")) rejectedMissingMaterial += 1;
          else if (subpartsCount > 1) rejectedFlatSubparts += 1;
          continue;
        }
        if (subpartsCount > 1 && eligibleCards.length < subpartsCount) {
          rejectedFlatSubparts += 1;
          continue;
        }
        const deckHasFigure = eligibleCards.some((c) => cardHasValidFigure(c));
        const deckMissingRequiredFigure = eligibleCards.some((c) => c.requiresFigure === true && !cardHasValidFigure(c));
        if ((requiresFigure && !deckHasFigure) || deckMissingRequiredFigure) {
          rejectedMissingFigure += 1;
          continue;
        }

        for (const c of eligibleCards) usedCards.set(cardRef(item.deckId, c.id), c.id);
        picked.push({
          cardId: eligibleCards[0].id,
          cardIds: eligibleCards.map((c) => c.id),
          deckId: item.deckId,
          kind: allowedKinds.includes("case") ? "case" : "open",
          prompt: clipText(deck.case?.title || deck.title || eligibleCards[0].prompt, 160),
          marks: marksPerItem,
          subpartsCount: eligibleCards.length,
          hasSharedMaterial: true,
          hasFigure: deckHasFigure,
        });
        continue;
      }

      if (!allowedKinds.includes(card.kind)) continue;
      if (card.variantMeta?.countsForOriginalTask === false || card.origin?.reason === "too-hard") continue;
      if (sec.taskFamilyId && card.taskFamilyId !== sec.taskFamilyId) continue;

      if (subpartsCount > 1 && cardSubpartsCount(card) < subpartsCount) {
        rejectedFlatSubparts += 1;
        continue;
      }
      if (requiresSharedMaterial && !cardHasSharedMaterial(card)) {
        rejectedMissingMaterial += 1;
        continue;
      }
      if ((requiresFigure || card.requiresFigure === true) && !cardHasValidFigure(card)) {
        rejectedMissingFigure += 1;
        continue;
      }

      usedCards.set(cardRef(item.deckId, card.id), card.id);
      picked.push({
        cardId: card.id,
        deckId: item.deckId,
        kind: card.kind,
        prompt: clipText(card.prompt, 160),
        marks: marksPerItem,
        subpartsCount: cardSubpartsCount(card),
        hasSharedMaterial: cardHasSharedMaterial(card),
        hasFigure: cardHasValidFigure(card),
      });
    }

    const effectiveScoredCount = optionalChoose ? Math.min(optionalChoose.choose, picked.length) : picked.length;
    const sectionMarks = effectiveScoredCount * marksPerItem;
    const sectionTimeSec = effectiveScoredCount * timePerItemSec;
    totalMarks += sectionMarks;
    totalTimeSec += sectionTimeSec;

    if (picked.length < requiredPoolCount) {
      const missingCount = requiredPoolCount - picked.length;
      const reasons = [];
      if (rejectedFlatSubparts > 0) reasons.push("缺少保留小题层级结构的大题或案例分析卷，拒绝用零散单题平铺替代");
      if (rejectedMissingMaterial > 0) reasons.push("缺少带共用材料的案例分析卷或材料题组");
      if (rejectedMissingFigure > 0) reasons.push("缺少必需配图资产，拒绝静默改写为纯文字题");
      if (reasons.length === 0) reasons.push(`题库中符合题型（${allowedKinds.join("/")}）的可用题数量不足，拒绝拿无关题型凑数`);
      shortfalls.push({
        sectionId,
        title,
        requested: requiredPoolCount,
        fulfilled: picked.length,
        missing: missingCount,
        rejectedFlatSubparts,
        rejectedMissingMaterial,
        rejectedMissingFigure,
        reason: reasons.join("；"),
      });
    }

    composedSections.push({
      sectionId,
      title,
      allowedKinds,
      requestedCount: requiredPoolCount,
      fulfilledCount: picked.length,
      ...(optionalChoose ? { optionalChoose, ruleNote: `选做规则：提供 ${optionalChoose.total} 题，任选 ${optionalChoose.choose} 题计分（按 ${optionalChoose.choose} 题计入总分与限时）` } : {}),
      marksPerItem,
      sectionMarks,
      targetSectionMarks: scoredItemCount * marksPerItem,
      sectionTimeSec,
      items: picked,
    });
  }

  return {
    ok: shortfalls.length === 0,
    complete: shortfalls.length === 0,
    noUnrelatedPadding: true,
    totalMarks,
    targetMarks,
    totalTimeSec,
    selectedCardIds: [...new Set(usedCards.values())],
    sections: composedSections,
    shortfalls,
  };
}
