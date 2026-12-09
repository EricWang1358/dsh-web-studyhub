import { cleanList, cleanStr, normalizeCoachSpec, normalizeTaskFamily } from "./spec.js";
import { BUILT_IN_ORIGIN, builtInRules, scopeNote } from "../contexts/coach/family-origin.js";
import { courseScope } from "../course-tree.js";
import { knownCourseNames, sourceMatchesCourse, sourcesWithCourses } from "../source-courses.js";
import { stampSourceVersions } from "../material-source-versions.js";

export function extractHeadingsFromSources(sources = []) {
  const headings = [];
  for (const src of sources) {
    const title = cleanStr(src?.title, 100);
    const lines = String(src?.text || "").split(/\r?\n/);
    let foundInSrc = 0;
    for (const line of lines) {
      const m = /^(?:#{1,3}\s+|第[一二三四五六七八九十0-9]+[章节部分]\s*|[0-9]+(?:\.[0-9]+)?\s+)(.{2,60})$/.exec(line.trim());
      if (m) {
        headings.push({ sourceId: src.id, sourceTitle: title, heading: cleanStr(m[1], 90) });
        foundInSrc += 1;
        if (foundInSrc >= 8) break;
      }
    }
    if (foundInSrc === 0 && title) {
      headings.push({ sourceId: src.id, sourceTitle: title, heading: title });
    }
  }
  return headings;
}

function isReferenceLikeSource(src, explicitRefIds) {
  if (explicitRefIds.has(src.id)) return true;
  const hay = `${src?.title || ""} ${src?.kind || ""}`;
  return /真题|样卷|往年|模拟卷|试卷|past\s*paper|sample\s*exam/i.test(hay);
}

function coachScopeMatcher(state, course) {
  const trimmed = typeof course === "string" ? course.trim() : "";
  return !trimmed || trimmed === "*" ? courseScope("*", []) : courseScope(trimmed, knownCourseNames(state || {}));
}

export function coachCourseSources(state, course) {
  const within = coachScopeMatcher(state, course);
  return stampSourceVersions(sourcesWithCourses(state || {}), state?.documents)
    .filter((s) => s && !s.archived && !s.historical && !s.companionId && sourceMatchesCourse(s, within));
}

export function coachCourseDecks(list, state, course) {
  const within = coachScopeMatcher(state, course);
  return (list || []).filter((d) => d && !d.archived && !d.systemKind && within(d.course ?? d.folder ?? ""));
}

/**
 * Stage 1: Analyze assessment ways from course materials + optional past papers (#853).
 * Its own families are built-in templates (only a family the model adds is a model suggestion; no rule is read out of a paper, #1642),
 * and reports material sections absent from sample papers.
 */
export async function analyzeAssessmentModes(state, { course = "", sourceIds, referenceSourceIds, completeLight } = {}) {
  const allSources = coachCourseSources(state, course);
  const chosenIds = Array.isArray(sourceIds) && sourceIds.length ? new Set(sourceIds) : null;
  const explicitRefIds = new Set(Array.isArray(referenceSourceIds) ? referenceSourceIds : []);
  const scoped = chosenIds ? allSources.filter((s) => chosenIds.has(s.id) || explicitRefIds.has(s.id)) : allSources;

  const sampleSources = scoped.filter((s) => isReferenceLikeSource(s, explicitRefIds));
  const materialSources = scoped.filter((s) => !isReferenceLikeSource(s, explicitRefIds));
  const effectiveMaterials = materialSources.length ? materialSources : scoped;

  const materialHeadings = extractHeadingsFromSources(effectiveMaterials);
  const sampleTextAll = sampleSources.map((s) => String(s.text || "")).join("\n");
  const uncoveredMaterialSections = sampleSources.length
    ? materialHeadings
        .map((h) => h.heading)
        .filter((h) => h && !sampleTextAll.includes(h.slice(0, Math.min(6, h.length))))
        .slice(0, 15)
    : [];

  const families = [];
  const primaryTopic = materialHeadings[0]?.heading || effectiveMaterials[0]?.title || course || "核心概念";
  const secondaryTopic = materialHeadings[1]?.heading || materialHeadings[0]?.heading || primaryTopic;
  const combinedText = scoped.map((s) => String(s.text || "")).join("\n");
  const hasCalcOrDerive = /公式|计算|推导|证明|复杂度|边界|方程|速率|概率|求|derive|calculate|proof|complexity/i.test(combinedText);
  const hasCaseOrDesign = /案例|方案|设计|架构|排查|权衡|材料分析|综合|实操|代码|实现|scenario|design|trade-?off/i.test(combinedText);

  families.push(normalizeTaskFamily({
    id: "concept-discrimination",
    title: `${primaryTopic}：边界条件与概念辨析`,
    origin: BUILT_IN_ORIGIN,
    ...builtInRules("concept-discrimination"),
    knowledgePoints: [primaryTopic],
    reasoningSteps: ["识别题干限定条件", "排除表面相似但前提不符的干扰项"],
    expectedArtifact: "唯一成立的判断及排除依据",
    primaryFormat: "quiz",
    allowedFormats: ["quiz", "multi", "truefalse"],
    allowFormSubstitute: true,
    quota: 4,
    priority: "high",
    marksPerItem: 2,
    timeBudgetSec: 90,
    sample: {
      id: "sample-concept-discrimination",
      format: "quiz",
      stem: `围绕「${primaryTopic}」，当约束条件发生变化时，下列哪一项判断严格成立？`,
      options: [
        { id: "opt-correct", text: `满足「${primaryTopic}」核心前提与边界约束的判断`, correct: true, explanation: "同时核对了前提条件与作用边界。" },
        { id: "opt-ignore-cond", text: "忽略前置约束、直接套用默认结论的判断", correct: false, misconceptionId: "mis-boundary", misconceptionReason: "忽略了结论成立所依赖的边界前提" },
        { id: "opt-swap-role", text: `将「${secondaryTopic}」的机制误归入「${primaryTopic}」的判断`, correct: false, misconceptionId: "mis-swap", misconceptionReason: "混淆了相邻机制的职责边界" },
      ],
      answer: `选择 opt-correct：必须先核对「${primaryTopic}」成立的前提约束。`,
      explanation: "考察在具体限定条件下辨析概念边界，而非背诵定义原文。",
    },
  }, 0));

  if (hasCalcOrDerive || sampleSources.length > 0) {
    families.push(normalizeTaskFamily({
      id: "multi-step-derivation",
      title: `${secondaryTopic}：多步推导与条件演算`,
      origin: BUILT_IN_ORIGIN,
      ...builtInRules("multi-step-derivation"),
      knowledgePoints: [secondaryTopic],
      reasoningSteps: ["列出已知量与守恒/约束关系", "逐步代入并验证边界情况", "得出可核验结论并说明单位或量级"],
      expectedArtifact: "完整分步推导过程与最终结果",
      primaryFormat: "open",
      allowedFormats: ["open", "quiz"],
      allowFormSubstitute: false,
      quota: 2,
      priority: "high",
      marksPerItem: 10,
      timeBudgetSec: 420,
      sample: {
        id: "sample-multi-step-derivation",
        format: "open",
        stem: `已知「${secondaryTopic}」的初始约束条件发生调整，请分步推导调整后的关键指标并检验边界条件是否仍然满足。`,
        answer: "第1步列出约束方程；第2步代入调整参数逐步求解；第3步验证边界条件并给出结论。",
        rubric: "1. 写出适用关系式与前提变量（4分）；2. 中间推导无跳步并检验边界（4分）；3. 最终结果准确且与推导一致（2分）。",
        explanation: "必须保留开放分步作答，不能默认退化为单选识别题。",
      },
    }, 1));
  }

  if (hasCaseOrDesign || materialHeadings.length >= 2) {
    families.push(normalizeTaskFamily({
      id: "scenario-tradeoff-task",
      title: `${secondaryTopic}：综合方案权衡与故障诊断`,
      origin: BUILT_IN_ORIGIN,
      ...builtInRules("scenario-tradeoff-task"),
      knowledgePoints: cleanList([primaryTopic, secondaryTopic], 4, 90),
      reasoningSteps: ["定位材料中的瓶颈或冲突条件", "对比候选方案在当前约束下的代价", "给出可执行方案与风险兜底措施"],
      expectedArtifact: "诊断依据 + 方案对比 + 落地验证指标",
      primaryFormat: "task",
      allowedFormats: ["task", "open"],
      allowFormSubstitute: false,
      quota: 1,
      quotaUnit: "question",
      questionsPerUnit: 1,
      priority: "medium",
      marksPerItem: 15,
      timeBudgetSec: 600,
      sample: {
        id: "sample-scenario-tradeoff",
        format: "task",
        stem: `综合「${primaryTopic}」与「${secondaryTopic}」的约束条件，分析给定瓶颈的根因，提出改进方案并说明权衡代价与验证方法。`,
        answer: "定位约束冲突根因；对比备选方案代价并给出选型依据；列出上线后的关键验证指标。",
        rubric: "1. 结合题干约束定位根因（5分）；2. 对比候选方案收益与代价（6分）；3. 给出可量化验证或兜底指标（4分）。",
        explanation: "考察多约束综合权衡，不在定义题前拼“某公司”充数。",
      },
    }, 2));
  }

  if (typeof completeLight === "function" && scoped.length > 0) {
    try {
      const snippet = scoped.slice(0, 3).map((s) => `【${clipText(s.title, 50)}】\n${clipText(s.text, 600)}`).join("\n\n");
      const rawReply = await completeLight(
        "你是严谨的考试测量与教学设计专家。只输出 JSON，不输出多余解释。",
        JSON.stringify({
          task: "根据资料片段补充至多 1 个模型建议的考察任务族（origin 固定为 model-suggested），包含 title, primaryFormat(quiz/multi/open/task), keyConditions, reasoningSteps, distractorRules 或 rubricPoints。",
          snippet,
        }),
        { maxTokens: 500, task: "coach.calibration.analyze" },
      );
      const parsed = safeJson(rawReply);
      const extra = parsed?.taskFamily || (Array.isArray(parsed?.taskFamilies) ? parsed.taskFamilies[0] : null);
      if (extra && typeof extra === "object" && cleanStr(extra.title, 100)) {
        families.push(normalizeTaskFamily({ ...extra, id: extra.id || "model-suggested-family", origin: "model-suggested", priority: "medium", quota: 2 }, families.length));
      }
    } catch {
      // Deterministic analysis stands on its own when light model is unavailable or returns malformed JSON.
    }
  }

  return normalizeCoachSpec({
    course,
    stage: "confirm",
    templateName: course ? `${course} 校准训练方案` : "课程校准训练方案",
    scopeBoundary: {
      samplePaperIds: sampleSources.map((s) => s.id),
      materialSourceIds: effectiveMaterials.map((s) => s.id),
      sampleFrequencyNote: scopeNote(sampleSources.length, effectiveMaterials.length),
      uncoveredMaterialSections,
    },
    taskFamilies: families,
    updatedAt: new Date().toISOString(),
  }, course);
}

export const clipText = (s, max) => String(s || "").slice(0, max);
function safeJson(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}
