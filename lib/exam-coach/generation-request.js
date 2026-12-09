import { isFamilyCalibrated, normalizeCoachSpec, timeOf } from "./spec.js";
import { coachCourseSources } from "./assessment-analysis.js";
import { MODULE_INSTRUCTION_MAX, normalizeModuleOverrides } from "../generation-modules.js";
import { cardStemText } from "../cloze-text.js";
import { NEAR_DUPLICATE_SIMILARITY, stemSimilarity } from "../stem-similarity.js";

/** The near-duplicates of a sample stem (its current stem: cardStemText), grouped by the deck (`deckId`) or draft (`draftId`) that holds them. */
export function nearDuplicateCardScopes(state, sampleStem) {
  if (!sampleStem || !state) return [];
  const matches = [];
  for (const [scope, decks] of [["deckId", state.decks], ["draftId", state.drafts]]) {
    for (const deck of decks || []) {
      if (!deck?.id) continue;
      const cardIds = [...new Set((deck.cards || []).filter(card => card?.id && stemSimilarity(cardStemText(card), sampleStem) >= NEAR_DUPLICATE_SIMILARITY).map(card => card.id))];
      if (cardIds.length) matches.push({ [scope]: deck.id, cardIds });
    }
  }
  return matches;
}

export function isNearDuplicateOfExposedSample(cardPrompt, spec, beforeAt) {
  const stems = Array.isArray(spec?.exposedSampleStems) ? spec.exposedSampleStems : [];
  const limitMs = beforeAt ? timeOf(beforeAt) || Infinity : Infinity;
  for (const item of stems) {
    const atMs = timeOf(item.at);
    if (atMs && atMs > limitMs) continue;
    if (stemSimilarity(cardPrompt, item.stem) >= NEAR_DUPLICATE_SIMILARITY) return true;
  }
  return false;
}

/**
 * Stage 3 -> 4: Compile calibrated CoachSpec into a concrete `generate` / `generate.preview` request (#853 / #852).
 */
export function compileCoachGenerationRequest(spec, state = {}, overrides = {}) {
  const norm = normalizeCoachSpec(spec, overrides.course || spec?.course);
  const activeFamilies = [];
  const zeroQuotaFamilies = [];
  const deferredFamilies = [];
  const uncalibratedFamilies = [];
  const unitConversions = [];
  const kindCounts = {};

  const allKindsSet = new Set();
  for (const f of norm.taskFamilies) {
    const genKind = f.primaryFormat === "case" ? "open" : f.primaryFormat;
    allKindsSet.add(genKind);
    if (f.quota === 0) {
      zeroQuotaFamilies.push({ id: f.id, title: f.title, kind: genKind });
      if (kindCounts[genKind] === undefined) kindCounts[genKind] = 0;
      continue;
    }
    if (norm.crunchMode.enabled && (f.priority === "deferred" || norm.crunchMode.deferredFamilyIds.includes(f.id))) {
      deferredFamilies.push({ id: f.id, title: f.title, quota: f.quota, kind: genKind });
      if (kindCounts[genKind] === undefined) kindCounts[genKind] = 0;
      continue;
    }
    if (!isFamilyCalibrated(f, norm.specVersion)) {
      uncalibratedFamilies.push({ id: f.id, title: f.title, confirmations: f.confirmations });
    }
    const questionCount = f.quota * f.questionsPerUnit;
    if (f.quotaUnit !== "question" || f.questionsPerUnit > 1) {
      unitConversions.push({
        familyId: f.id,
        title: f.title,
        quota: f.quota,
        quotaUnit: f.quotaUnit,
        questionsPerUnit: f.questionsPerUnit,
        questionCount,
      });
    }
    kindCounts[genKind] = (kindCounts[genKind] || 0) + questionCount;
    activeFamilies.push({ ...f, questionCount, generationKind: genKind });
  }

  if (overrides.requireConfirmed === true && uncalibratedFamilies.length > 0) {
    throw new Error(`仍有 ${uncalibratedFamilies.length} 个启用中的考察任务族尚未完成三项校准确认（${uncalibratedFamilies.map((u) => u.title).join("、")}）`);
  }

  const activeKinds = Object.keys(kindCounts).filter((k) => kindCounts[k] > 0);
  const allKinds = [...allKindsSet];
  const totalCount = Object.values(kindCounts).reduce((sum, n) => sum + n, 0);

  const reasoningLines = activeFamilies
    .map((f) => `${f.title}：条件[${f.keyConditions.join("；")}] -> 步骤[${f.reasoningSteps.join("→")}]`)
    .join("；")
    .slice(0, MODULE_INSTRUCTION_MAX);
  const distractorLines = activeFamilies
    .flatMap((f) => f.distractorRules.map((d) => `${d.code}(${d.label}): ${d.reason}`))
    .join("；")
    .slice(0, MODULE_INSTRUCTION_MAX);
  const rubricLines = activeFamilies
    .flatMap((f) => f.rubricPoints.map((r) => `${r.criterion}(${r.marks}分, 条件:${r.condition || "按步骤核对"})`))
    .join("；")
    .slice(0, MODULE_INSTRUCTION_MAX);

  const moduleOverrides = normalizeModuleOverrides({
    templateName: norm.templateName,
    ...(reasoningLines ? { reasoning: { enabled: true, instruction: reasoningLines } } : {}),
    ...(distractorLines ? { distractors: { enabled: true, instruction: distractorLines } } : {}),
    ...(rubricLines ? { rubric: { enabled: true, instruction: rubricLines } } : {}),
    taskFamilies: activeFamilies.map((f) => ({
      id: f.id,
      name: f.title,
      forms: f.allowFormSubstitute ? f.allowedFormats : [f.primaryFormat],
      requiredSteps: f.reasoningSteps,
      misconceptions: f.distractorRules.map((d) => `${d.label}: ${d.reason}`),
      rubricPoints: f.rubricPoints.map((r) => `${r.criterion} (${r.marks}分): ${r.condition}`),
      quota: f.questionCount,
    })),
  }, { strict: true });

  const courseSources = coachCourseSources(state, norm.course);
  const sourceIds = Array.isArray(overrides.sourceIds) && overrides.sourceIds.length
    ? overrides.sourceIds
    : norm.scopeBoundary.materialSourceIds.length
      ? norm.scopeBoundary.materialSourceIds.filter((id) => courseSources.some((s) => s.id === id))
      : courseSources.map((s) => s.id);
  const referenceSourceIds = Array.isArray(overrides.referenceSourceIds)
    ? overrides.referenceSourceIds
    : norm.scopeBoundary.samplePaperIds.filter((id) => (state?.sources || []).some((s) => s.id === id));

  const shortfallWarnings = [];
  const needsCasePaper = activeFamilies.some(
    (f) => f.quotaUnit === "shared-material-group" || f.quotaUnit === "subquestion" || f.primaryFormat === "case",
  );
  if (sourceIds.length === 0) {
    shortfallWarnings.push("当前未选中可用课程资料，无法直接发起有据出题。");
  } else if (totalCount > sourceIds.length * 15) {
    shortfallWarnings.push(`请求总题量（${totalCount} 题）相对当前资料篇幅（${sourceIds.length} 份）偏高，若证据不足将按真实可达数量交付并报告缺口。`);
  }
  if (needsCasePaper) {
    shortfallWarnings.push("材料题组/案例大题需通过创建案例分析卷生成，普通出题仅生成独立开放题。");
  }

  const focusTopics = [...new Set(activeFamilies.flatMap((f) => f.knowledgePoints.length ? f.knowledgePoints : [f.title]))]
    .join("；")
    .slice(0, 240);

  const primaryKind = activeKinds[0] || allKinds[0] || "quiz";
  const requestKindsList = allKinds.length >= 2 ? allKinds : [primaryKind];

  const request = {
    ...(norm.course ? { course: norm.course } : {}),
    title: overrides.title || `${norm.templateName}（${norm.specVersion}）`,
    sourceIds,
    ...(referenceSourceIds.length ? { referenceSourceIds } : {}),
    kind: primaryKind,
    kinds: requestKindsList,
    ...(totalCount > 0
      ? (requestKindsList.length >= 2 ? { count: totalCount, kindCounts } : { count: totalCount })
      : { count: 0 }),
    ...(focusTopics ? { focus: focusTopics } : {}),
    difficulty: overrides.difficulty || "application",
    ...(moduleOverrides ? { moduleOverrides } : {}),
  };

  return {
    coachSpecVersion: norm.specVersion,
    request,
    totalCount,
    kindCounts,
    activeFamilyCount: activeFamilies.length,
    zeroQuotaFamilies,
    deferredFamilies,
    uncalibratedFamilies,
    unitConversions,
    shortfallWarnings,
    needsCasePaper,
  };
}
