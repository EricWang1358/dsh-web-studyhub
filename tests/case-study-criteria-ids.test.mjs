import test from "node:test";
import assert from "node:assert/strict";
import { rubricCriteriaIssues } from "../lib/domain.js";
import { criteriaMarks, normalizeTaskCriteria, normalizeTaskStaticCheck } from "../lib/case-study.js";

function assertValidUniqueCriteria(criteria) {
  const ids = criteria.map((criterion) => criterion.id);
  assert.equal(new Set(ids).size, criteria.length, `expected unique criterion ids, got ${JSON.stringify(ids)}`);
  const card = { kind: "task", marks: criteriaMarks(criteria), rubricCriteria: criteria };
  assert.deepEqual(rubricCriteriaIssues(card), []);
  return card;
}

test("normalizeTaskCriteria resolves duplicate explicit IDs colliding with positional fallback", () => {
  const criteria = normalizeTaskCriteria([
    { id: "c2", label: "Atomicity", descriptor: "Checks stock and decrements atomically", marks: 2 },
    { id: "c2", label: "Validation", descriptor: "Rejects non-positive quantities", marks: 2 },
  ], "", "en");

  assert.equal(criteria.length, 2);
  const card = assertValidUniqueCriteria(criteria);

  const staticCheck = normalizeTaskStaticCheck({
    summary: "Checked two criteria independently.",
    checks: [
      { id: criteria[0].id, status: "satisfied" },
      { id: criteria[1].id, status: "issue", line: 12, detail: "Missing qty <= 0 guard" },
    ],
  }, card, { language: "en" });

  assert.equal(staticCheck.taskCheck.counts.satisfied, 1);
  assert.equal(staticCheck.taskCheck.counts.issue, 1);
  assert.equal(staticCheck.taskCheck.checks[0].status, "satisfied");
  assert.equal(staticCheck.taskCheck.checks[1].status, "issue");
  assert.equal(staticCheck.taskCheck.issues[0].criterionId, criteria[1].id);
});

test("normalizeTaskCriteria resolves omitted ID colliding with earlier explicit c2 ID", () => {
  const criteria = normalizeTaskCriteria([
    { id: "c2", label: "First", descriptor: "First criterion", marks: 2 },
    { label: "Second", descriptor: "Second criterion without id", marks: 2 },
  ], "", "en");

  assert.equal(criteria.length, 2);
  assert.equal(criteria[0].id, "c2");
  const card = assertValidUniqueCriteria(criteria);

  const staticCheck = normalizeTaskStaticCheck({
    summary: "Mapped independently.",
    checks: [
      { id: criteria[0].id, status: "missing" },
      { id: criteria[1].id, status: "satisfied" },
    ],
  }, card, { language: "en" });

  assert.equal(staticCheck.taskCheck.checks[0].status, "missing");
  assert.equal(staticCheck.taskCheck.checks[1].status, "satisfied");
});

test("normalizeTaskCriteria resolves chained ID collisions across c2, c3, and duplicate c2", () => {
  const criteria = normalizeTaskCriteria([
    { id: "c2", label: "First", descriptor: "First criterion", marks: 1 },
    { id: "c3", label: "Second", descriptor: "Second criterion", marks: 1 },
    { id: "c2", label: "Third", descriptor: "Third criterion colliding with c2 and c3", marks: 1 },
  ], "", "en");

  assert.equal(criteria.length, 3);
  const card = assertValidUniqueCriteria(criteria);

  const staticCheck = normalizeTaskStaticCheck({
    summary: "All three mapped independently.",
    checks: [
      { id: criteria[0].id, status: "satisfied" },
      { id: criteria[1].id, status: "missing" },
      { id: criteria[2].id, status: "issue", line: 5, detail: "Needs edge-case check" },
    ],
  }, card, { language: "en" });

  assert.deepEqual(
    staticCheck.taskCheck.checks.map((item) => item.status),
    ["satisfied", "missing", "issue"],
  );
});

test("normalizeTaskCriteria matches rubricCriteriaIssues trimmed case-sensitive uniqueness", () => {
  const caseVariant = normalizeTaskCriteria([
    { id: "C1", label: "Upper", descriptor: "Uppercase id", marks: 1 },
    { id: "c1", label: "Lower", descriptor: "Lowercase id", marks: 1 },
  ], "", "en");
  assert.deepEqual(caseVariant.map((item) => item.id), ["C1", "c1"]);
  assertValidUniqueCriteria(caseVariant);

  const paddedDuplicate = normalizeTaskCriteria([
    { id: " c2 ", label: "Padded", descriptor: "Padded id", marks: 1 },
    { id: "c2", label: "Exact", descriptor: "Exact duplicate after trim", marks: 1 },
  ], "", "en");
  assert.equal(paddedDuplicate[0].id, "c2");
  assertValidUniqueCriteria(paddedDuplicate);

  const syntheticCollision = normalizeTaskCriteria([
    { id: "c1", label: "First", descriptor: "First", marks: 1 },
    { id: "c1", label: "Second", descriptor: "Gets c2", marks: 1 },
    { id: "c2", label: "Third", descriptor: "Collides with synthesized c2", marks: 1 },
  ], "", "en");
  assert.deepEqual(syntheticCollision.map((item) => item.id), ["c1", "c2", "c3"]);
  assertValidUniqueCriteria(syntheticCollision);
});

test("normalizeTaskCriteria does not pollute used IDs with dropped invalid entries", () => {
  const criteria = normalizeTaskCriteria([
    null,
    ["not", "an", "object"],
    { id: "c1", label: "", descriptor: "" },
    { id: "c1", label: "   ", descriptor: "   " },
    { id: "c1", label: "Real", descriptor: "Real descriptor", marks: 2 },
  ], "", "en");

  assert.equal(criteria.length, 1);
  assert.equal(criteria[0].id, "c1");
  assert.equal(criteria[0].label, "Real");
  assertValidUniqueCriteria(criteria);
});

test("normalizeTaskCriteria falls back to fallbackRubric when all rawCriteria entries are invalid", () => {
  const criteria = normalizeTaskCriteria(
    [null, { label: "", descriptor: "" }, { id: "c1", label: "   ", descriptor: "   " }],
    "1. Input guard: Reject negative values\n2. Output format: Return valid JSON",
    "en",
  );

  assert.equal(criteria.length, 2);
  assert.deepEqual(criteria.map((item) => item.id), ["c1", "c2"]);
  assert.equal(criteria[0].label, "Input guard");
  assert.equal(criteria[0].descriptor, "Reject negative values");
  assertValidUniqueCriteria(criteria);
});

test("normalizeTaskCriteria guards marks to be finite and positive after half rounding", () => {
  const criteria = normalizeTaskCriteria([
    { id: "c1", label: "Infinity", descriptor: "Infinity marks", marks: Infinity },
    { id: "c2", label: "MaxValue", descriptor: "Overflow on half()", marks: Number.MAX_VALUE },
    { id: "c3", label: "NaN", descriptor: "NaN marks", marks: NaN },
    { id: "c4", label: "Negative", descriptor: "Negative marks", marks: -2 },
    { id: "c5", label: "Zero", descriptor: "Zero marks", marks: 0 },
    { id: "c6", label: "Tiny", descriptor: "Rounds down to 0 under half()", marks: 0.1 },
    { id: "c7", label: "Quarter", descriptor: "Rounds up to 0.5 under half()", marks: 0.25 },
    { id: "c8", label: "Fraction", descriptor: "Rounds to nearest half", marks: 2.3 },
  ], "", "en");

  assert.equal(criteria.length, 8);
  for (const criterion of criteria) {
    assert.ok(Number.isFinite(criterion.marks) && criterion.marks > 0, `invalid marks for ${criterion.id}: ${criterion.marks}`);
  }
  assert.equal(criteria[0].marks, 1);
  assert.equal(criteria[1].marks, 1);
  assert.equal(criteria[2].marks, 1);
  assert.equal(criteria[3].marks, 1);
  assert.equal(criteria[4].marks, 1);
  assert.equal(criteria[5].marks, 1);
  assert.equal(criteria[6].marks, 0.5);
  assert.equal(criteria[7].marks, 2.5);
  assertValidUniqueCriteria(criteria);
});
