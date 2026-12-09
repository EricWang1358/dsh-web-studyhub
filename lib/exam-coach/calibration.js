import { cleanStr, computeFamilySubstantiveDigest, detectCalibrationDefects, normalizeCoachSpec, normalizeTaskFamily } from "./spec.js";
import { nearDuplicateCardScopes } from "./generation-request.js";
import { recordSolutionExposure } from "../solution-exposure.js";
import { NEAR_DUPLICATE_SIMILARITY, stemSimilarity } from "../stem-similarity.js";

/**
 * Save / mutate a CoachSpec with task-family operations (`add`, `rename`, `delete`, `merge`, `split`),
 * crunch-time compression, and automatic invalidation of stale confirmations when substantive rules change (#853).
 */
export function saveCoachSpec(prevSpec, patch = {}, { now = new Date().toISOString() } = {}) {
  const prev = normalizeCoachSpec(prevSpec, patch.course || prevSpec?.course || "");
  const prevById = new Map(prev.taskFamilies.map((f) => [f.id, f]));
  let families = prev.taskFamilies.map((f) => ({ ...f }));

  // Apply explicit structural operations first if provided
  for (const op of Array.isArray(patch.operations) ? patch.operations : []) {
    if (!op || typeof op !== "object") continue;
    if (op.type === "add") {
      families.push(normalizeTaskFamily({ ...op.family, origin: op.family?.origin || "user-defined" }, families.length));
    } else if (op.type === "rename" && op.familyId && cleanStr(op.title, 120)) {
      families = families.map((f) => (f.id === op.familyId ? { ...f, title: cleanStr(op.title, 120) } : f));
    } else if (op.type === "delete" && op.familyId) {
      families = families.filter((f) => f.id !== op.familyId);
    } else if (op.type === "merge" && Array.isArray(op.sourceIds) && op.sourceIds.length >= 2) {
      const srcSet = new Set(op.sourceIds);
      const picked = families.filter((f) => srcSet.has(f.id));
      if (picked.length >= 2) {
        const merged = normalizeTaskFamily({
          id: cleanStr(op.targetId, 60) || `merged-${picked[0].id}`,
          title: cleanStr(op.title, 120) || picked.map((p) => p.title).join(" + "),
          origin: "user-defined",
          knowledgePoints: picked.flatMap((p) => p.knowledgePoints),
          keyConditions: picked.flatMap((p) => p.keyConditions),
          reasoningSteps: picked.flatMap((p) => p.reasoningSteps),
          primaryFormat: picked[0].primaryFormat,
          allowedFormats: picked.flatMap((p) => p.allowedFormats),
          allowFormSubstitute: picked.every((p) => p.allowFormSubstitute),
          quota: picked.reduce((sum, p) => sum + p.quota, 0),
          priority: picked.some((p) => p.priority === "high") ? "high" : "medium",
          marksPerItem: Math.max(...picked.map((p) => p.marksPerItem)),
          timeBudgetSec: Math.max(...picked.map((p) => p.timeBudgetSec)),
          distractorRules: picked.flatMap((p) => p.distractorRules),
          rubricPoints: picked.flatMap((p) => p.rubricPoints),
          sample: picked[0].sample,
          confirmations: { appearanceApproved: false, intentApproved: false, answerVerified: false, confirmedSpecVersion: null, staleReason: "merged-family" },
        }, families.length);
        families = [...families.filter((f) => !srcSet.has(f.id)), merged];
      }
    } else if (op.type === "split" && op.sourceId && Array.isArray(op.parts) && op.parts.length >= 2) {
      const originFamily = families.find((f) => f.id === op.sourceId);
      if (originFamily) {
        const splitItems = op.parts.map((part, idx) => normalizeTaskFamily({
          ...originFamily,
          ...part,
          id: cleanStr(part?.id, 60) || `${originFamily.id}-part-${idx + 1}`,
          title: cleanStr(part?.title, 120) || `${originFamily.title}（子项 ${idx + 1}）`,
          origin: "user-defined",
          quota: Number.isInteger(part?.quota) ? part.quota : Math.max(1, Math.ceil(originFamily.quota / op.parts.length)),
          confirmations: { appearanceApproved: false, intentApproved: false, answerVerified: false, confirmedSpecVersion: null, staleReason: "split-family" },
        }, idx));
        families = families.flatMap((f) => (f.id === op.sourceId ? splitItems : [f]));
      }
    }
  }

  if (Array.isArray(patch.taskFamilies)) {
    families = patch.taskFamilies.map((f, idx) => normalizeTaskFamily(f, idx));
  }

  // Reconcile confirmations: if substantive rules changed vs previous family, invalidate intentApproved & answerVerified!
  families = families.map((f, idx) => {
    const norm = normalizeTaskFamily(f, idx);
    const old = prevById.get(norm.id);
    if (!old) return norm;
    const oldDigest = computeFamilySubstantiveDigest(old);
    const newDigest = computeFamilySubstantiveDigest(norm);
    // Preserve prior solutionRevealedAt on the same sample stem so exposure can never be wiped out by saving
    if (old.sample?.solutionRevealedAt && stemSimilarity(old.sample.stem, norm.sample.stem) >= NEAR_DUPLICATE_SIMILARITY) {
      norm.sample.solutionRevealedAt = old.sample.solutionRevealedAt;
    }
    if (oldDigest !== newDigest) {
      norm.confirmations = {
        appearanceApproved: norm.confirmations.appearanceApproved && old.sample.stem === norm.sample.stem && old.primaryFormat === norm.primaryFormat,
        intentApproved: false,
        answerVerified: false,
        confirmedSpecVersion: null,
        staleReason: "rules-updated",
      };
    }
    return norm;
  });

  // Apply crunch-mode compression if enabled: keep high-priority families, defer medium/low when over remainingMinutes budget, NEVER lower pass standard
  const crunchPatch = patch.crunchMode && typeof patch.crunchMode === "object"
    ? { ...prev.crunchMode, ...patch.crunchMode }
    : prev.crunchMode;
  const deferredFamilyIds = [];
  if (crunchPatch.enabled) {
    const budgetSec = Math.max(15, Number(crunchPatch.remainingMinutes || 120)) * 60;
    let usedSec = 0;
    const ordered = [...families].sort((a, b) => {
      const rank = { high: 0, medium: 1, deferred: 2 };
      return (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1);
    });
    const keepMap = new Map();
    for (const f of ordered) {
      const totalItems = f.quota * f.questionsPerUnit;
      const neededSec = totalItems * f.timeBudgetSec;
      if (f.priority === "deferred" || (usedSec > 0 && usedSec + neededSec > budgetSec && f.priority !== "high")) {
        deferredFamilyIds.push(f.id);
        keepMap.set(f.id, { ...f, priority: "deferred" });
      } else {
        usedSec += neededSec;
        keepMap.set(f.id, f);
      }
    }
    families = families.map((f) => keepMap.get(f.id) || f);
  }

  const mergedExposedStems = [...prev.exposedSampleStems];
  const pushStem = (entry) => {
    if (!entry || !cleanStr(entry.stem, 500)) return;
    const stem = cleanStr(entry.stem, 500);
    const familyId = cleanStr(entry.familyId, 60);
    if (!mergedExposedStems.some((e) => e.familyId === familyId && e.stem === stem)) {
      mergedExposedStems.push({
        familyId,
        stem,
        at: cleanStr(entry.at, 40) || now,
        specVersion: cleanStr(entry.specVersion, 40) || prev.specVersion || "coach-v1-init",
      });
    }
  };
  for (const item of Array.isArray(patch.exposedSampleStems) ? patch.exposedSampleStems : []) pushStem(item);
  for (const f of families) {
    if (f.sample?.solutionRevealedAt && f.sample?.stem) {
      pushStem({ familyId: f.id, stem: f.sample.stem, at: f.sample.solutionRevealedAt, specVersion: prev.specVersion });
    }
  }

  const next = normalizeCoachSpec({
    ...prev,
    ...(patch.stage ? { stage: patch.stage } : {}),
    ...(patch.templateName !== undefined ? { templateName: patch.templateName } : {}),
    ...(patch.scopeBoundary ? { scopeBoundary: { ...prev.scopeBoundary, ...patch.scopeBoundary } } : {}),
    crunchMode: { ...crunchPatch, deferredFamilyIds },
    exposedSampleStems: mergedExposedStems,
    specHistory: prev.specVersion && prev.taskFamilies.length
      ? [
          ...prev.specHistory.filter((h) => h.specVersion !== prev.specVersion),
          { specVersion: prev.specVersion, savedAt: prev.updatedAt || now, familyCount: prev.taskFamilies.length },
        ]
      : prev.specHistory,
    taskFamilies: families,
    updatedAt: now,
  }, prev.course);

  // Keep valid confirmations bound to their confirmed version if substantive digest did not change
  next.taskFamilies = next.taskFamilies.map((f) => {
    const old = prevById.get(f.id);
    if (
      old
      && computeFamilySubstantiveDigest(old) === computeFamilySubstantiveDigest(f)
      && f.confirmations.appearanceApproved
      && f.confirmations.intentApproved
      && f.confirmations.answerVerified
      && !f.confirmations.staleReason
    ) {
      return {
        ...f,
        confirmations: {
          ...f.confirmations,
          confirmedSpecVersion: next.specVersion,
        },
      };
    }
    return f;
  });

  return next;
}

/**
 * Stage 2: Update the 3 distinct confirmation flags or reveal a sample solution (recording irreversible exposure).
 */
export function confirmCalibrationFamily(spec, {
  familyId,
  appearanceApproved,
  intentApproved,
  answerVerified,
  revealSampleSolution = false,
  learner = null,
  state = null,
  now = new Date().toISOString(),
} = {}) {
  const norm = normalizeCoachSpec(spec, spec?.course);
  const idx = norm.taskFamilies.findIndex((f) => f.id === familyId);
  if (idx === -1) throw new Error(`未找到考察任务族：${familyId}`);
  const target = structuredClone(norm.taskFamilies[idx]);
  let nextLearner = learner ? { ...learner } : null;
  let exposureReceipt = null;
  const exposedSampleStems = [...norm.exposedSampleStems];

  if (revealSampleSolution) {
    if (!target.sample.solutionRevealedAt) target.sample.solutionRevealedAt = now;
    if (target.sample.stem && !exposedSampleStems.some((e) => e.familyId === target.id && e.stem === target.sample.stem)) {
      exposedSampleStems.push({ familyId: target.id, stem: target.sample.stem, at: now, specVersion: norm.specVersion });
    }
    // One receipt per deck or draft that holds a near-duplicate: card IDs repeat across decks (#1849), the receipt names where each question is.
    const matches = nearDuplicateCardScopes(state, target.sample.stem);
    if (nextLearner) {
      for (const match of matches.length ? matches : [{ cardIds: [] }]) {
        const recorded = recordSolutionExposure(nextLearner, {
          at: now,
          source: "sample-calibration",
          action: "reveal-sample",
          stage: `calibration:${target.id}`,
          requirementsVersion: norm.specVersion,
          ...match,
        });
        nextLearner = recorded.learner;
        exposureReceipt ??= recorded.receipt;
      }
    }
  }

  const nextConf = { ...target.confirmations };
  if (typeof appearanceApproved === "boolean") nextConf.appearanceApproved = appearanceApproved;
  if (typeof intentApproved === "boolean") nextConf.intentApproved = intentApproved;
  if (typeof answerVerified === "boolean") {
    if (answerVerified === true) {
      const defects = detectCalibrationDefects(target);
      if (defects.length > 0) {
        throw new Error(defects[0].message);
      }
    }
    nextConf.answerVerified = answerVerified;
  }

  if (nextConf.appearanceApproved && nextConf.intentApproved && nextConf.answerVerified) {
    nextConf.confirmedSpecVersion = norm.specVersion;
    nextConf.staleReason = null;
  } else {
    nextConf.confirmedSpecVersion = null;
    if (typeof intentApproved === "boolean" || typeof answerVerified === "boolean") {
      nextConf.staleReason = null;
    }
  }

  target.confirmations = nextConf;
  const nextFamilies = norm.taskFamilies.map((f, i) => (i === idx ? target : f));
  const nextSpec = normalizeCoachSpec({
    ...norm,
    exposedSampleStems,
    taskFamilies: nextFamilies,
    updatedAt: now,
  }, norm.course);

  // Re-stamp confirmedSpecVersion across already-calibrated families
  nextSpec.taskFamilies = nextSpec.taskFamilies.map((f) => {
    if (f.confirmations.appearanceApproved && f.confirmations.intentApproved && f.confirmations.answerVerified && !f.confirmations.staleReason) {
      return { ...f, confirmations: { ...f.confirmations, confirmedSpecVersion: nextSpec.specVersion } };
    }
    return f;
  });

  return { spec: nextSpec, learner: nextLearner, exposureReceipt };
}
