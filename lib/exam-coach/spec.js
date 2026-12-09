import { BUILT_IN_ORIGIN, currentScopeNote, originOf } from "../contexts/coach/family-origin.js";
import { canonical } from "../review-integrity.js";

export const COACH_SPEC_SCHEMA = "coach-spec-v1";
export const DELAYED_RETENTION_MS = 12 * 3600 * 1000;

export const ANSWER_FORMATS = Object.freeze([
  { id: "quiz", label: "单选题", isChoice: true, isOpenOrTask: false },
  { id: "multi", label: "多选题", isChoice: true, isOpenOrTask: false },
  { id: "truefalse", label: "判断题", isChoice: true, isOpenOrTask: false },
  { id: "cloze", label: "填空题", isChoice: false, isOpenOrTask: false },
  { id: "open", label: "开放简答/计算", isChoice: false, isOpenOrTask: true },
  { id: "task", label: "实操/综合任务", isChoice: false, isOpenOrTask: true },
  { id: "case", label: "材料案例大题", isChoice: false, isOpenOrTask: true },
]);

const VALID_FORMATS = new Set(ANSWER_FORMATS.map((f) => f.id));
const VALID_ORIGINS = new Set(["source-fact", "reference-observed", "model-suggested", "user-defined", BUILT_IN_ORIGIN]);
const VALID_PRIORITIES = new Set(["high", "medium", "deferred"]);
const VALID_UNITS = new Set(["question", "shared-material-group", "subquestion"]);
const VAGUE_RUBRIC_RE = /酌情(给分|扣分)?|言之有理(即可)?|视情况(而定|给分)?|意思对即可|合理即可|适当给分/i;

export const cleanStr = (v, max = 240) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export const cleanList = (arr, maxItems = 12, maxLen = 180) =>
  [...new Set((Array.isArray(arr) ? arr : []).map((x) => cleanStr(x, maxLen)).filter(Boolean))].slice(0, maxItems);
export const timeOf = (value) => (typeof value === "number" && Number.isFinite(value) ? value : value ? Date.parse(value) || 0 : 0);

function fnv1aHex(text) {
  const str = String(text ?? "");
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= BigInt(str.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

export function defaultFormatTradeoff(primaryFormat, allowedFormats = []) {
  const isOpen = ["open", "task", "case"].includes(primaryFormat);
  const hasChoice = allowedFormats.some((f) => ["quiz", "multi", "truefalse"].includes(f));
  if (isOpen && hasChoice) {
    return "将开放推导/实操改为选择题会把“主动构造与分步论证”降为“选项识别”，仅适合作为前置辨析，默认不计入原复杂任务达标。";
  }
  if (isOpen) {
    return "保持开放推导或实操交付物，完整考察条件核对与分步推理，不降级为选择题。";
  }
  return "允许在等价客观题形式间切换，但须保留相同的条件约束与干扰项错因映射。";
}

export function normalizeTaskFamily(raw = {}, index = 0) {
  const id = cleanStr(raw.id, 60) || `family-${index + 1}`;
  const primaryFormat = VALID_FORMATS.has(raw.primaryFormat) ? raw.primaryFormat : "quiz";
  const allowedFormats = [...new Set(
    (Array.isArray(raw.allowedFormats) ? raw.allowedFormats : [primaryFormat]).filter((f) => VALID_FORMATS.has(f)),
  )];
  if (!allowedFormats.includes(primaryFormat)) allowedFormats.unshift(primaryFormat);
  const isOpenPrimary = ["open", "task", "case"].includes(primaryFormat);
  const allowFormSubstitute = typeof raw.allowFormSubstitute === "boolean" ? raw.allowFormSubstitute : !isOpenPrimary;
  const statedOrigin = VALID_ORIGINS.has(raw.origin) ? raw.origin : "user-defined";
  const priority = VALID_PRIORITIES.has(raw.priority) ? raw.priority : "high";
  const quotaUnit = VALID_UNITS.has(raw.quotaUnit) ? raw.quotaUnit : "question";
  const quota = Number.isInteger(raw.quota) && raw.quota >= 0 ? raw.quota : 4;
  const questionsPerUnit = Number.isInteger(raw.questionsPerUnit) && raw.questionsPerUnit >= 1
    ? raw.questionsPerUnit
    : (quotaUnit === "shared-material-group" ? 3 : 1);
  const marksPerItem = Number.isFinite(Number(raw.marksPerItem)) && Number(raw.marksPerItem) > 0
    ? Number(raw.marksPerItem)
    : (isOpenPrimary ? 10 : 2);
  const timeBudgetSec = Number.isInteger(raw.timeBudgetSec) && raw.timeBudgetSec > 0
    ? raw.timeBudgetSec
    : (isOpenPrimary ? 480 : 90);

  const distractorRules = (Array.isArray(raw.distractorRules) ? raw.distractorRules : [])
    .map((d, idx) => ({
      id: cleanStr(d?.id, 50) || `${id}-mis-${idx + 1}`,
      code: cleanStr(d?.code, 40) || `M${idx + 1}`,
      label: cleanStr(d?.label, 120),
      reason: cleanStr(d?.reason, 220),
    }))
    .filter((d) => d.label || d.reason)
    .slice(0, 10);

  const rubricPoints = (Array.isArray(raw.rubricPoints) ? raw.rubricPoints : [])
    .map((r, idx) => ({
      id: cleanStr(r?.id, 50) || `${id}-rub-${idx + 1}`,
      criterion: cleanStr(r?.criterion, 160),
      marks: Number.isFinite(Number(r?.marks)) && Number(r?.marks) >= 0 ? Number(r.marks) : 2,
      condition: cleanStr(r?.condition, 200),
    }))
    .filter((r) => r.criterion)
    .slice(0, 10);

  const sampleRaw = raw.sample && typeof raw.sample === "object" ? raw.sample : {};
  const sampleFormat = VALID_FORMATS.has(sampleRaw.format) ? sampleRaw.format : primaryFormat;
  const sampleOptions = Array.isArray(sampleRaw.options)
    ? sampleRaw.options.map((o, idx) => ({
        id: cleanStr(o?.id, 40) || `opt-${idx + 1}`,
        text: cleanStr(o?.text, 200),
        correct: o?.correct === true,
        ...(cleanStr(o?.misconceptionId, 50) ? { misconceptionId: cleanStr(o.misconceptionId, 50) } : {}),
        ...(cleanStr(o?.misconceptionReason, 200) ? { misconceptionReason: cleanStr(o.misconceptionReason, 200) } : {}),
        ...(cleanStr(o?.explanation, 240) ? { explanation: cleanStr(o.explanation, 240) } : {}),
      })).filter((o) => o.text)
    : [];

  const sample = {
    id: cleanStr(sampleRaw.id, 60) || `${id}-sample`,
    format: sampleFormat,
    stem: cleanStr(sampleRaw.stem, 500),
    ...(sampleOptions.length ? { options: sampleOptions } : {}),
    answer: cleanStr(sampleRaw.answer, 400),
    rubric: cleanStr(sampleRaw.rubric, 500),
    explanation: cleanStr(sampleRaw.explanation, 400),
    ...(typeof sampleRaw.solutionRevealedAt === "string" && sampleRaw.solutionRevealedAt
      ? { solutionRevealedAt: sampleRaw.solutionRevealedAt }
      : {}),
  };

  const confRaw = raw.confirmations && typeof raw.confirmations === "object" ? raw.confirmations : {};
  const confirmations = {
    appearanceApproved: confRaw.appearanceApproved === true,
    intentApproved: confRaw.intentApproved === true,
    answerVerified: confRaw.answerVerified === true,
    confirmedSpecVersion: typeof confRaw.confirmedSpecVersion === "string" && confRaw.confirmedSpecVersion
      ? confRaw.confirmedSpecVersion
      : null,
    staleReason: typeof confRaw.staleReason === "string" && confRaw.staleReason ? confRaw.staleReason : null,
  };

  const keyConditions = cleanList(raw.keyConditions, 8, 160);

  return {
    id,
    title: cleanStr(raw.title, 120) || `考察任务 ${index + 1}`,
    origin: originOf(id, statedOrigin, { keyConditions, distractorRules, rubricPoints }),
    knowledgePoints: cleanList(raw.knowledgePoints, 10, 120),
    keyConditions,
    reasoningSteps: cleanList(raw.reasoningSteps, 8, 180),
    expectedArtifact: cleanStr(raw.expectedArtifact, 160) || (isOpenPrimary ? "分步推导过程与结论" : "唯一有据选项"),
    primaryFormat,
    allowedFormats,
    formatTradeoff: cleanStr(raw.formatTradeoff, 260) || defaultFormatTradeoff(primaryFormat, allowedFormats),
    allowFormSubstitute,
    quota,
    quotaUnit,
    questionsPerUnit,
    priority,
    marksPerItem,
    timeBudgetSec,
    distractorRules,
    rubricPoints,
    sample,
    confirmations,
  };
}

/** Substantive digest of a single task family (ignores pure quota/priority scheduling adjustments). */
export function computeFamilySubstantiveDigest(family) {
  const f = normalizeTaskFamily(family);
  return fnv1aHex(JSON.stringify(canonical({
    id: f.id,
    primaryFormat: f.primaryFormat,
    allowedFormats: f.allowedFormats,
    allowFormSubstitute: f.allowFormSubstitute,
    keyConditions: f.keyConditions,
    reasoningSteps: f.reasoningSteps,
    expectedArtifact: f.expectedArtifact,
    distractorRules: f.distractorRules,
    rubricPoints: f.rubricPoints,
    sample: {
      format: f.sample.format,
      stem: f.sample.stem,
      options: (f.sample.options || []).map((o) => ({
        id: o.id,
        text: o.text,
        correct: o.correct,
        misconceptionId: o.misconceptionId || "",
        misconceptionReason: o.misconceptionReason || "",
      })),
      answer: f.sample.answer,
      rubric: f.sample.rubric,
    },
  })));
}

/** Deterministic version identifier across substantive assessment specifications (#853). */
export function computeCoachSpecVersion(spec = {}) {
  const families = (Array.isArray(spec.taskFamilies) ? spec.taskFamilies : []).map((f, i) => {
    const norm = normalizeTaskFamily(f, i);
    return { id: norm.id, digest: computeFamilySubstantiveDigest(norm) };
  });
  return `coach-v1-${fnv1aHex(JSON.stringify(canonical(families))).slice(0, 12)}`;
}

/** Check whether a task family has all 3 independent confirmations on the active specVersion. */
export function isFamilyCalibrated(family, activeSpecVersion) {
  const c = family?.confirmations;
  if (!c) return false;
  if (!c.appearanceApproved || !c.intentApproved || !c.answerVerified) return false;
  if (c.staleReason) return false;
  if (activeSpecVersion && c.confirmedSpecVersion && c.confirmedSpecVersion !== activeSpecVersion) return false;
  return Boolean(c.confirmedSpecVersion);
}

/** Detect vague open rubrics, missing distractor rationales, or contradictory sample answers before `answerVerified`. */
export function detectCalibrationDefects(family) {
  const f = normalizeTaskFamily(family);
  const defects = [];
  const isOpen = ["open", "task", "case"].includes(f.primaryFormat) || ["open", "task", "case"].includes(f.sample.format);
  const isChoice = ["quiz", "multi", "truefalse"].includes(f.sample.format);

  if (f.reasoningSteps.length === 0) {
    defects.push({ code: "missing-reasoning-steps", message: `「${f.title}」尚未声明关键推理步骤，无法核验题目考察深度。` });
  }

  if (isOpen) {
    if (f.rubricPoints.length === 0 && !f.sample.rubric) {
      defects.push({ code: "missing-rubric", message: `「${f.title}」为开放/实操题，必须提供具体分步评分细则（rubric）。` });
    }
    if (VAGUE_RUBRIC_RE.test(f.sample.rubric)) {
      defects.push({ code: "vague-rubric", message: `「${f.title}」样题评分细则含“酌情/言之有理”等模糊表述，请改为可核对的给分条件。` });
    }
    for (const rp of f.rubricPoints) {
      if (VAGUE_RUBRIC_RE.test(`${rp.criterion} ${rp.condition}`)) {
        defects.push({ code: "vague-rubric", message: `「${f.title}」评分点「${rp.criterion}」含模糊给分表述，请写明具体触发条件。` });
      } else if (!rp.condition && rp.criterion.length < 6) {
        defects.push({ code: "underspecified-rubric", message: `「${f.title}」评分点「${rp.criterion}」过于笼统，请补充判分依据。` });
      }
    }
    if (!f.sample.answer && !f.sample.rubric) {
      defects.push({ code: "missing-sample-answer", message: `「${f.title}」样题缺少参考答案或评分标准，无法完成答案核实。` });
    }
  }

  if (isChoice && f.sample.stem) {
    const opts = f.sample.options || [];
    if (opts.length < 2) {
      defects.push({ code: "insufficient-options", message: `「${f.title}」代表样题至少需要 2 个可对比选项。` });
    } else {
      const correctCount = opts.filter((o) => o.correct).length;
      if (f.sample.format === "quiz" && correctCount !== 1) {
        defects.push({ code: "invalid-correct-count", message: `「${f.title}」单选题样题必须且只能有 1 个正确选项（当前 ${correctCount} 个）。` });
      } else if (correctCount === 0) {
        defects.push({ code: "invalid-correct-count", message: `「${f.title}」代表样题没有标记正确选项。` });
      }
      const wrongWithoutReason = opts.filter((o) => !o.correct && !o.misconceptionId && !o.misconceptionReason);
      if (wrongWithoutReason.length > 0) {
        defects.push({
          code: "unmapped-distractor",
          message: `「${f.title}」有 ${wrongWithoutReason.length} 个干扰项未绑定具体错因，不能靠凑数选项充当诊断题。`,
        });
      }
    }
  }

  return defects;
}

/**
 * Diagnose a choice attempt strictly by stable `option.id` (immune to option order shuffling).
 * A single wrong selection is always reported as a `candidate-hypothesis`, never a confirmed misconception (#853).
 */
export function diagnoseChoiceAttempt(sampleOrCard, selectedOptionIds = [], priorMisconceptionCounts = {}) {
  const options = Array.isArray(sampleOrCard?.options) ? sampleOrCard.options : [];
  const byId = new Map(options.map((o) => [String(o.id), o]));
  const selected = [...new Set((Array.isArray(selectedOptionIds) ? selectedOptionIds : []).map(String))];
  const correctIds = options.filter((o) => o.correct === true).map((o) => String(o.id)).sort();
  const isCorrect = selected.length === correctIds.length && selected.slice().sort().every((id, i) => id === correctIds[i]);

  const matchedMisconceptions = [];
  for (const optId of selected) {
    const opt = byId.get(optId);
    if (!opt || opt.correct === true) continue;
    const misconceptionId = opt.misconceptionId || `opt:${opt.id}`;
    const prior = Number(priorMisconceptionCounts[misconceptionId] || 0);
    const occurrences = prior + 1;
    matchedMisconceptions.push({
      optionId: opt.id,
      misconceptionId,
      reason: opt.misconceptionReason || opt.explanation || sampleOrCard?.misconception || "未命名干扰项假设",
      occurrences,
      hypothesisType: occurrences >= 2 ? "recurring-pattern" : "candidate-hypothesis",
      confirmedMisconception: occurrences >= 2,
    });
  }

  return {
    isCorrect,
    selectedOptionIds: selected,
    correctOptionIds: correctIds,
    matchedMisconceptions,
    hypothesisType: isCorrect
      ? "none"
      : matchedMisconceptions.some((m) => m.confirmedMisconception)
        ? "recurring-pattern"
        : "candidate-hypothesis",
    confirmedMisconception: !isCorrect && matchedMisconceptions.some((m) => m.confirmedMisconception),
  };
}

export function normalizeCoachSpec(raw = {}, course = "") {
  const base = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const taskFamilies = (Array.isArray(base.taskFamilies) ? base.taskFamilies : []).map((f, i) => normalizeTaskFamily(f, i));
  const scopeRaw = base.scopeBoundary && typeof base.scopeBoundary === "object" ? base.scopeBoundary : {};
  const crunchRaw = base.crunchMode && typeof base.crunchMode === "object" ? base.crunchMode : {};
  const spec = {
    schema: COACH_SPEC_SCHEMA,
    course: cleanStr(base.course || course, 120),
    stage: ["analyze", "confirm", "configure", "evidence"].includes(base.stage) ? base.stage : "analyze",
    templateName: cleanStr(base.templateName, 80) || "课程校准训练方案",
    scopeBoundary: {
      samplePaperIds: cleanList(scopeRaw.samplePaperIds, 20, 80),
      materialSourceIds: cleanList(scopeRaw.materialSourceIds, 50, 80),
      sampleFrequencyNote: currentScopeNote(cleanStr(scopeRaw.sampleFrequencyNote, 240)),
      uncoveredMaterialSections: cleanList(scopeRaw.uncoveredMaterialSections, 30, 140),
    },
    crunchMode: {
      enabled: crunchRaw.enabled === true,
      remainingMinutes: Number.isInteger(crunchRaw.remainingMinutes) && crunchRaw.remainingMinutes > 0
        ? crunchRaw.remainingMinutes
        : 120,
      deferredFamilyIds: cleanList(crunchRaw.deferredFamilyIds, 20, 60),
    },
    exposedSampleStems: (Array.isArray(base.exposedSampleStems) ? base.exposedSampleStems : [])
      .filter((e) => e && typeof e === "object" && cleanStr(e.stem, 500))
      .map((e) => ({
        familyId: cleanStr(e.familyId, 60),
        stem: cleanStr(e.stem, 500),
        at: cleanStr(e.at, 40),
        specVersion: cleanStr(e.specVersion, 40),
      })),
    specHistory: (Array.isArray(base.specHistory) ? base.specHistory : [])
      .filter((h) => h && typeof h === "object" && cleanStr(h.specVersion, 40))
      .slice(-25),
    taskFamilies,
    updatedAt: typeof base.updatedAt === "string" && base.updatedAt ? base.updatedAt : null,
  };
  spec.specVersion = computeCoachSpecVersion(spec);
  return spec;
}

/** Redact unrevealed sample answers/explanations/truth flags so inspecting appearance/intent does not leak solutions (#853). */
export function projectCoachSpecForView(spec) {
  const norm = normalizeCoachSpec(spec, spec?.course);
  return {
    ...norm,
    taskFamilies: norm.taskFamilies.map((f) => {
      const revealed = Boolean(f.sample?.solutionRevealedAt);
      const defects = detectCalibrationDefects(f);
      return {
        ...f,
        calibrated: isFamilyCalibrated(f, norm.specVersion),
        defects,
        sample: revealed
          ? f.sample
          : {
              id: f.sample.id,
              format: f.sample.format,
              stem: f.sample.stem,
              ...(Array.isArray(f.sample.options)
                ? {
                    options: f.sample.options.map((o) => ({
                      id: o.id,
                      text: o.text,
                      ...(o.misconceptionId ? { misconceptionId: o.misconceptionId } : {}),
                      ...(o.misconceptionReason ? { misconceptionReason: o.misconceptionReason } : {}),
                    })),
                  }
                : {}),
              redacted: true,
            },
      };
    }),
  };
}
