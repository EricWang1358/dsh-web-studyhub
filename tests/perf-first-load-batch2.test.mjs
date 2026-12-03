import test from "node:test";
import assert from "node:assert/strict";
import { courseExamByName } from "../lib/card-schedule.js";
import { dailyPlan, roundOptions } from "../lib/daily-path.js";
import { latestOutcomes, planPath } from "../lib/mastery.js";
import { playableSkeletonView, skeletonSummary } from "../lib/skeleton.js";
import { courseActivityRules } from "../lib/course-active.js";
import { learningScope } from "../lib/learning-scope.js";
import { stateFocusPredicate } from "../lib/focus-points.js";
import { emptyState } from "../lib/store.js";

function deepFreeze(value) {
  if (!value || typeof value !== "object") return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function measureScaling(fn1, fn4, runs = 5) {
  fn1(); // warm-up
  fn4();
  // Use high-resolution performance.now() rather than process.cpuUsage()
  // (Windows GetProcessTimes ticks in 15.625ms quanta, quantizing fast runs to 0ms).
  const probeStart = performance.now();
  fn1();
  const probeMs = performance.now() - probeStart;
  const iters = probeMs > 0 ? Math.min(20, Math.max(1, Math.ceil(8 / probeMs))) : 10;

  let best1 = Infinity;
  let best4 = Infinity;
  for (let i = 0; i < runs; i++) {
    const runOne = (fn) => {
      const t0 = performance.now();
      for (let k = 0; k < iters; k++) fn();
      return performance.now() - t0;
    };
    if (i % 2 === 0) {
      best1 = Math.min(best1, runOne(fn1));
      best4 = Math.min(best4, runOne(fn4));
    } else {
      best4 = Math.min(best4, runOne(fn4));
      best1 = Math.min(best1, runOne(fn1));
    }
  }
  return { t1: best1, t4: best4, ratio: best4 / Math.max(best1, 0.5) };
}

// ---------------------------------------------------------------------------
// 1. courseExamByName behavioral parity
// ---------------------------------------------------------------------------

test("courseExamByName resolves direct, alias, ancestor, first-wins, invalid-date, and no-space-slash cases", () => {
  const state = {
    courses: [
      { id: "c-root", name: "Systems", aliases: ["SysLegacy"], exam: { date: "2026-12-20" } },
      { id: "c-mid", name: "Systems / Distributed", exam: { date: "2026-12-10" } },
      { id: "c-leaf-nodate", name: "Systems / Distributed / Consensus" },
      { id: "c-invalid", name: "BadDate", exam: { date: "2026-02-30" } },
      { id: "c-dup-1", name: "DupCourse", exam: { date: "2026-11-01" } },
      { id: "c-dup-2", name: "DupCourse  ", exam: { date: "2026-11-15" } },
      { id: "c-bad-then-good-1", name: "MixedDup", exam: { date: "not-a-date" } },
      { id: "c-bad-then-good-2", name: "MixedDup ", exam: { date: "2026-11-22" } },
      { id: "c-tcp", name: "TCP/IP", exam: { date: "2026-12-05" } },
      { id: "c-cloud", name: "Cloud", exam: { date: "2026-12-18" } },
      { name: "NoIdCourse", exam: { date: "2026-12-25" } },
    ],
    decks: [{ id: "d1", title: "D", course: "Cloud/01 Intro", cards: [] }],
    drafts: [],
    sources: [{ id: "s1", title: "S", courses: ["TCP/IP"] }],
  };

  assert.deepEqual(courseExamByName(state, "Systems"), { date: "2026-12-20", course: "Systems" });
  assert.deepEqual(courseExamByName(state, "SysLegacy"), { date: "2026-12-20", course: "Systems" });
  assert.deepEqual(courseExamByName(state, "Systems / Distributed / Consensus"), {
    date: "2026-12-10",
    course: "Systems / Distributed",
  });
  assert.deepEqual(courseExamByName(state, "Systems / Storage"), { date: "2026-12-20", course: "Systems" });
  assert.equal(courseExamByName(state, "BadDate"), null);
  assert.equal(courseExamByName(state, "Unrelated"), null);
  assert.equal(courseExamByName(state, "   "), null);
  assert.equal(courseExamByName(state, null), null);
  assert.deepEqual(courseExamByName(state, "DupCourse"), { date: "2026-11-01", course: "DupCourse" });
  assert.deepEqual(courseExamByName(state, "MixedDup"), { date: "2026-11-22", course: "MixedDup " });
  // No-space slash: "Cloud" is known so "Cloud/01 Intro" inherits from "Cloud"; "TCP" is not known so "TCP/IP" is atomic.
  assert.deepEqual(courseExamByName(state, "Cloud/01 Intro"), { date: "2026-12-18", course: "Cloud" });
  assert.deepEqual(courseExamByName(state, "TCP/IP"), { date: "2026-12-05", course: "TCP/IP" });
  assert.equal(courseExamByName(state, "TCP"), null);
  // Course record lacking id still resolves via path fallback.
  assert.deepEqual(courseExamByName(state, "NoIdCourse / Ch 1"), { date: "2026-12-25", course: "NoIdCourse" });
});

test("courseExamByName never returns stale cache on unfrozen or shallow-frozen mutations and caches safely when deep-frozen", () => {
  const unfrozen = {
    courses: [{ id: "c1", name: "Math", exam: { date: "2026-11-01" } }],
    decks: [],
    drafts: [],
    sources: [],
  };
  assert.deepEqual(courseExamByName(unfrozen, "Math / Ch1"), { date: "2026-11-01", course: "Math" });
  unfrozen.courses[0].exam.date = "2026-12-01";
  assert.deepEqual(courseExamByName(unfrozen, "Math / Ch1"), { date: "2026-12-01", course: "Math" });
  unfrozen.courses.push({ id: "c2", name: "Math / Ch1", exam: { date: "2026-11-10" } });
  assert.deepEqual(courseExamByName(unfrozen, "Math / Ch1"), { date: "2026-11-10", course: "Math / Ch1" });

  // Shallow-frozen courses array with mutable course record must not cache stale exam date.
  const mutableCourse = { id: "c3", name: "Bio", exam: { date: "2026-10-15" } };
  const shallowState = { courses: Object.freeze([mutableCourse]), decks: Object.freeze([]), drafts: Object.freeze([]), sources: Object.freeze([]) };
  assert.deepEqual(courseExamByName(shallowState, "Bio / Cell"), { date: "2026-10-15", course: "Bio" });
  mutableCourse.exam.date = "2026-10-25";
  assert.deepEqual(courseExamByName(shallowState, "Bio / Cell"), { date: "2026-10-25", course: "Bio" });

  // Deep-frozen courses shared across states with different decks (affecting no-space slash knownCourseNames).
  const frozenCourses = deepFreeze([{ id: "c4", name: "X/Y", exam: { date: "2026-12-09" } }]);
  const sWithoutDeck = { courses: frozenCourses, decks: deepFreeze([]), drafts: deepFreeze([]), sources: deepFreeze([]) };
  assert.equal(courseExamByName(sWithoutDeck, "X / Y"), null);
  const sWithMutableDeck = { courses: frozenCourses, decks: [{ id: "dn", course: "X", cards: [] }], drafts: [], sources: [] };
  assert.deepEqual(courseExamByName(sWithMutableDeck, "X / Y"), { date: "2026-12-09", course: "X/Y" });
  const sWithFrozenDeck = { courses: frozenCourses, decks: deepFreeze([{ id: "dn", course: "X", cards: [] }]), drafts: deepFreeze([]), sources: deepFreeze([]) };
  assert.deepEqual(courseExamByName(sWithFrozenDeck, "X / Y"), { date: "2026-12-09", course: "X/Y" });

  // Mutating the object returned by courseExamByName must never poison cached lookup entries.
  const firstHit = courseExamByName(sWithFrozenDeck, "X / Y");
  firstHit.date = "1999-01-01";
  firstHit.course = "POISONED";
  assert.deepEqual(courseExamByName(sWithFrozenDeck, "X / Y"), { date: "2026-12-09", course: "X/Y" });
});

// ---------------------------------------------------------------------------
// 2. dailyPlan elsewhere parity
// ---------------------------------------------------------------------------

test("dailyPlan matches planPath(otherDecks).counts.due + weak across archived, system, parked, weak, fresh, self-report, and prerequisite-covered cards", () => {
  const NOW = Date.parse("2026-11-01T10:00:00Z");
  const PAST = "2026-10-20T08:00:00Z";
  const FUTURE = "2026-11-10T08:00:00Z";

  const makeCard = (id, opts = {}) => ({
    id,
    kind: "quiz",
    topic: opts.topic || "T1",
    prompt: `${id}?`,
    answer: "A",
    options: [{ id: "a", text: "A", correct: true }, { id: "b", text: "B", correct: false }],
    ...opts,
  });

  const state = emptyState();
  state.focus = { mode: "class", course: "ActiveCourse" };
  state.courses = [
    { id: "c-act", name: "ActiveCourse" },
    { id: "c-other", name: "OtherCourse" },
    { id: "c-parked", name: "ParkedCourse", active: false },
    { id: "c-parked-ch", name: "ParkedCourse / LiveChapter", active: true },
  ];
  state.sources = [
    { id: "src-1", title: "Source 1", text: "alpha beta gamma", courses: ["OtherCourse"] },
  ];
  state.decks = [
    {
      id: "d-cur",
      title: "Current",
      course: "ActiveCourse",
      cards: [
        makeCard("cur-1", { review: { repetitions: 1, interval_days: 2, ease_factor: 2.5, due_at: PAST } }),
        makeCard("cur-2"),
      ],
    },
    {
      id: "d-other-1",
      title: "Other 1",
      course: "OtherCourse",
      cards: [
        // Due card covered by d-other-1:requiring-due (must NOT count in elsewhere)
        makeCard("cov-target", { review: { repetitions: 2, interval_days: 4, ease_factor: 2.5, due_at: PAST } }),
        // Due card that covers cov-target (counts as 1 due)
        makeCard("requiring-due", {
          requires: [{ deckId: "d-other-1", cardId: "cov-target" }],
          review: { repetitions: 2, interval_days: 5, ease_factor: 2.5, due_at: PAST },
        }),
        // Due card NOT covered because requiring card is not due yet
        makeCard("uncov-target", { review: { repetitions: 2, interval_days: 4, ease_factor: 2.5, due_at: PAST } }),
        makeCard("requiring-future", {
          requires: [{ deckId: "d-other-1", cardId: "uncov-target" }],
          review: { repetitions: 2, interval_days: 5, ease_factor: 2.5, due_at: FUTURE },
        }),
        // Weak card (not due, still counts in weak; does NOT cover prerequisites)
        makeCard("weak-not-due", {
          requires: [{ deckId: "d-other-1", cardId: "uncov-from-weak" }],
          review: { repetitions: 1, interval_days: 1, ease_factor: 2.5, due_at: FUTURE },
        }),
        makeCard("uncov-from-weak", { review: { repetitions: 2, interval_days: 4, ease_factor: 2.5, due_at: PAST } }),
        // Fresh card even with due_at in past (level=new, repetitions=0 -> excluded)
        makeCard("fresh-with-due", { review: { repetitions: 0, interval_days: 0, ease_factor: 2.5, due_at: PAST } }),
        // Unverified self-reported card (level=new, repetitions=1, due_at in past -> counted in due even if in covered!)
        makeCard("self-rep-due", { review: { repetitions: 1, interval_days: 1, ease_factor: 2.5, due_at: PAST } }),
        makeCard("requiring-self-rep", {
          requires: [{ deckId: "d-other-1", cardId: "self-rep-due" }],
          review: { repetitions: 2, interval_days: 4, ease_factor: 2.5, due_at: PAST },
        }),
        // Suspended card (excluded even if weak/due)
        makeCard("susp-due", { suspended: true, review: { repetitions: 2, interval_days: 4, ease_factor: 2.5, due_at: PAST } }),
        // Covered only by a suspended card -> NOT covered
        makeCard("cov-by-susp-only", { review: { repetitions: 2, interval_days: 4, ease_factor: 2.5, due_at: PAST } }),
        makeCard("susp-req", {
          suspended: true,
          requires: [{ deckId: "d-other-1", cardId: "cov-by-susp-only" }],
          review: { repetitions: 2, interval_days: 4, ease_factor: 2.5, due_at: PAST },
        }),
      ],
    },
    {
      id: "d-other-archived",
      title: "Archived",
      course: "OtherCourse",
      archived: true,
      cards: [makeCard("arch-due", { review: { repetitions: 2, interval_days: 3, ease_factor: 2.5, due_at: PAST } })],
    },
    {
      id: "d-system",
      title: "Custom",
      course: "OtherCourse",
      systemKind: "daily",
      cards: [makeCard("sys-due", { review: { repetitions: 2, interval_days: 3, ease_factor: 2.5, due_at: PAST } })],
    },
    {
      id: "d-slain",
      title: "Slain",
      systemKind: "slain",
      cards: [makeCard("slain-due", { review: { repetitions: 2, interval_days: 3, ease_factor: 2.5, due_at: PAST } })],
    },
    {
      id: "d-parked",
      title: "Parked",
      course: "ParkedCourse",
      cards: [makeCard("parked-due", { review: { repetitions: 2, interval_days: 3, ease_factor: 2.5, due_at: PAST } })],
    },
    {
      id: "d-parked-ch-live",
      title: "Live Chapter",
      course: "ParkedCourse / LiveChapter",
      cards: [makeCard("live-ch-weak")],
    },
  ];
  state.attempts = [
    { deckId: "d-cur", quiz_id: "cur-1", grade: 4, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "cov-target", grade: 4, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "requiring-due", grade: 4, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "uncov-target", grade: 4, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "requiring-future", grade: 4, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "weak-not-due", grade: 1, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "uncov-from-weak", grade: 4, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "self-rep-due", grade: 4, selfReported: true, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "requiring-self-rep", grade: 4, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "susp-due", grade: 1, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "cov-by-susp-only", grade: 4, timestamp: PAST },
    { deckId: "d-other-1", quiz_id: "susp-req", grade: 4, timestamp: PAST },
    { deckId: "d-other-archived", quiz_id: "arch-due", grade: 4, timestamp: PAST },
    { deckId: "d-system", quiz_id: "sys-due", grade: 4, timestamp: PAST },
    { deckId: "d-slain", quiz_id: "slain-due", grade: 4, timestamp: PAST },
    { deckId: "d-parked", quiz_id: "parked-due", grade: 4, timestamp: PAST },
    { deckId: "d-parked-ch-live", quiz_id: "live-ch-weak", grade: 0, timestamp: PAST },
  ];

  // Reference oracle via full planPath
  const outcome = latestOutcomes(state.attempts);
  const rules = courseActivityRules(state);
  const active = state.decks.filter((deck) => rules.deckActive(deck));
  const inside = new Set(learningScope(state, { course: "ActiveCourse" }).scope.map((r) => r.deckId));
  const otherDecks = active.filter((deck) => !inside.has(deck.id) && !deck.systemKind);
  const oracle = planPath(otherDecks, outcome, { now: NOW, isFocus: stateFocusPredicate(state), ...roundOptions(state) });
  const expectedElsewhere = oracle.counts.due + oracle.counts.weak;

  const actual = dailyPlan(state, { now: NOW });
  assert.equal(actual.elsewhere, expectedElsewhere);
  // Explicit sanity check of expected count:
  // d-other-1: requiring-due(1) + uncov-target(1) + weak-not-due(1) + uncov-from-weak(1) + self-rep-due(1) + requiring-self-rep(1) + cov-by-susp-only(1) = 7
  // d-parked-ch-live: live-ch-weak(1) => total = 8
  assert.equal(actual.elsewhere, 8);

  // All-courses / empty-library null focus -> elsewhere is 0
  const allState = { ...state, focus: { mode: "class", course: "*" } };
  assert.equal(dailyPlan(allState, { now: NOW }).elsewhere, 0);
  const emptyLibState = { ...emptyState(), focus: { mode: "class" } };
  assert.equal(dailyPlan(emptyLibState, { now: NOW }).elsewhere, 0);

  // Omitting `now` uses Date.now() without throwing
  const defaultNowPlan = dailyPlan(state);
  assert.equal(typeof defaultNowPlan.elsewhere, "number");
  assert.ok(defaultNowPlan.elsewhere >= 8);
});

// ---------------------------------------------------------------------------
// 3. playableSkeletonView & skeletonSummary parity
// ---------------------------------------------------------------------------

test("playableSkeletonView and skeletonSummary preserve exact archived, slain, suspended, legacy, and ambiguity semantics", () => {
  const mkState = () => ({
    decks: [
      {
        id: "d1",
        title: "D1",
        cards: [
          { id: "c1", topic: "T", prompt: "p1", answer: "a1" },
          { id: "c2-susp", topic: "T", prompt: "p2", answer: "a2", suspended: true },
          { id: "shared", topic: "T", prompt: "s1", answer: "a" },
          { id: "arch-dup", topic: "T", prompt: "ad", answer: "a" },
          { id: "slain-same", topic: "T", prompt: "ss", answer: "a" },
          { id: "slain-diff", topic: "T", prompt: "sd", answer: "a" },
        ],
      },
      {
        id: "d2",
        title: "D2",
        cards: [
          { id: "shared", topic: "T", prompt: "s2", answer: "a" },
          { id: "d2-only", topic: "T", prompt: "d2o", answer: "a" },
        ],
      },
      {
        id: "d-arch",
        title: "Archived",
        archived: true,
        cards: [
          { id: "arch-only", topic: "T", prompt: "ao", answer: "a" },
          { id: "arch-dup", topic: "T", prompt: "ad2", answer: "a" },
        ],
      },
      {
        id: "d-slain",
        title: "Slain",
        systemKind: "slain",
        cards: [
          { id: "slain-only", slain: { deckId: "d1" }, topic: "T", prompt: "so", answer: "a" },
          { id: "slain-same", slain: { deckId: "d1" }, topic: "T", prompt: "ss2", answer: "a" },
          { id: "slain-diff", slain: { deckId: "d2" }, topic: "T", prompt: "sd2", answer: "a" },
        ],
      },
    ],
  });

  const skeleton = {
    id: "sk1",
    title: "Skel",
    scope: [{ deckId: "d1" }, { deckId: "d-arch" }, { deckId: "d-slain" }, { deckId: "d-missing" }],
    nodes: [
      {
        id: "n1",
        term: "Term 1",
        meaning: "Meaning 1",
        cards: [
          { deckId: "d1", cardId: "c1" },
          { deckId: "d1", cardId: "c1" }, // duplicate canonical
          "c1", // bare legacy pointing to same card as above (deduplicated)
          { cardId: "d2-only" }, // object bare legacy
          { deckId: "", cardId: "d2-only" }, // empty deckId -> bare legacy (deduplicated)
          { deckId: "d1", cardId: "c2-susp" }, // suspended
          { deckId: "d-arch", cardId: "arch-only" }, // archived deck
          { deckId: "d1", cardId: "slain-only" }, // slain only, not live in d1
          "slain-only", // bare slain only
          "shared", // ambiguous across d1 and d2
          "arch-dup", // ambiguous across live d1 and archived d-arch
          "slain-same", // same slain.deckId (d1) as live d1 -> NOT ambiguous
          "slain-diff", // different slain.deckId (d2) vs live d1 -> ambiguous
          { deckId: "d1", cardId: "slain-diff" }, // canonical ref to d1:slain-diff -> NOT ambiguous
          "nonexistent",
        ],
      },
      { id: "n2", term: "Term 2", meaning: "Meaning 2", cards: [{ deckId: "d2", cardId: "shared" }] },
    ],
    relations: [],
    sequences: [],
    updatedAt: "2026-11-01T00:00:00Z",
  };

  const unfrozenState = mkState();
  const view = playableSkeletonView(unfrozenState, skeleton);
  assert.deepEqual(view.nodes[0].cards, [
    { deckId: "d1", cardId: "c1" },
    { deckId: "d2", cardId: "d2-only" },
    { deckId: "d1", cardId: "slain-same" },
    { deckId: "d1", cardId: "slain-diff" },
  ]);
  assert.deepEqual(view.nodes[1].cards, [{ deckId: "d2", cardId: "shared" }]);

  const summary = skeletonSummary(skeleton, unfrozenState);
  assert.deepEqual(summary.deckIds, ["d1"]);
  assert.equal(summary.decks, 1);
  assert.deepEqual(summary.cardRefs, [
    { deckId: "d1", cardId: "c1" },
    { deckId: "d2", cardId: "d2-only" },
    { deckId: "d1", cardId: "slain-same" },
    { deckId: "d1", cardId: "slain-diff" },
    { deckId: "d2", cardId: "shared" },
  ]);

  // Frozen state gives identical results
  const frozenState = { decks: deepFreeze(mkState().decks) };
  assert.deepEqual(playableSkeletonView(frozenState, skeleton), view);
  assert.deepEqual(skeletonSummary(skeleton, frozenState), summary);

  // s = null keeps stored cards and scope deckIds
  const nullSummary = skeletonSummary({
    ...skeleton,
    nodes: [{ id: "n", cards: [{ deckId: "d1", cardId: "c1" }, { deckId: "d-arch", cardId: "arch-only" }] }],
  });
  assert.deepEqual(nullSummary.deckIds, ["d1", "d-arch", "d-slain", "d-missing"]);
  assert.equal(nullSummary.cardRefs.length, 2);

  // Mutating unfrozen / shallow-frozen fixtures must never return stale cached deck index
  unfrozenState.decks[0].cards[0].suspended = true;
  assert.deepEqual(
    playableSkeletonView(unfrozenState, { ...skeleton, nodes: [{ id: "n", cards: [{ deckId: "d1", cardId: "c1" }] }] }).nodes[0].cards,
    [],
  );

  // Shallow-frozen decks array + shallow-frozen deck + unfrozen card
  const mutCard = { id: "mc1", topic: "T", prompt: "p", answer: "a", suspended: false };
  const shallowDeck = Object.freeze({ id: "sd1", title: "SD", cards: Object.freeze([mutCard]) });
  const shallowDecksState = { decks: Object.freeze([shallowDeck]) };
  const skShallow = { id: "sks", title: "S", scope: [{ deckId: "sd1" }], nodes: [{ id: "n", cards: [{ deckId: "sd1", cardId: "mc1" }] }], relations: [] };
  assert.equal(skeletonSummary(skShallow, shallowDecksState).cardRefs.length, 1);
  mutCard.suspended = true;
  assert.equal(skeletonSummary(skShallow, shallowDecksState).cardRefs.length, 0);

  // Shallow-frozen slain card with mutable card.slain must not cache stale bare-ref resolution.
  const mutSlain = { deckId: "d1" };
  const slainCard = Object.freeze({ id: "c1", slain: mutSlain, topic: "T", prompt: "p", answer: "a" });
  const slainState = {
    decks: Object.freeze([
      deepFreeze({ id: "d1", title: "D1", cards: [{ id: "c1", topic: "T", prompt: "p", answer: "a" }] }),
      deepFreeze({ id: "d2", title: "D2", cards: [] }),
      Object.freeze({ id: "d-slain", title: "Slain", systemKind: "slain", cards: Object.freeze([slainCard]) }),
    ]),
  };
  const bareSkel = { id: "skb", title: "B", scope: [{ deckId: "d1" }], nodes: [{ id: "n", cards: ["c1"] }], relations: [] };
  assert.deepEqual(playableSkeletonView(slainState, bareSkel).nodes[0].cards, [{ deckId: "d1", cardId: "c1" }]);
  mutSlain.deckId = "d2";
  assert.deepEqual(playableSkeletonView(slainState, bareSkel).nodes[0].cards, []);

  // Mutating returned bare-resolved refs from playableSkeletonView / skeletonSummary must not poison deckIndexCache.
  const frozenBareState = {
    decks: deepFreeze([
      { id: "d1", title: "D1", cards: [{ id: "c1", topic: "T", prompt: "p", answer: "a" }] },
    ]),
  };
  const v1 = playableSkeletonView(frozenBareState, bareSkel);
  v1.nodes[0].cards[0].deckId = "POISONED";
  assert.deepEqual(playableSkeletonView(frozenBareState, bareSkel).nodes[0].cards, [{ deckId: "d1", cardId: "c1" }]);
  const s1 = skeletonSummary(bareSkel, frozenBareState);
  s1.cardRefs[0].deckId = "POISONED";
  assert.deepEqual(skeletonSummary(bareSkel, frozenBareState).cardRefs, [{ deckId: "d1", cardId: "c1" }]);

  // A null element inside a frozen decks array must not throw.
  const nullDeckState = {
    decks: Object.freeze([
      null,
      deepFreeze({ id: "d1", title: "D1", cards: [{ id: "c1", topic: "T", prompt: "p", answer: "a" }] }),
    ]),
  };
  assert.deepEqual(skeletonSummary(bareSkel, nullDeckState).cardRefs, [{ deckId: "d1", cardId: "c1" }]);
});

// ---------------------------------------------------------------------------
// 4. Asymptotic scaling regression assertions (1x vs 4x)
// ---------------------------------------------------------------------------

test("courseExamByName scales sub-quadratically across 1x vs 4x course hierarchies", () => {
  const makeCoursesState = (count) => {
    const parents = Math.max(4, Math.floor(count / 4));
    const courses = [];
    for (let p = 0; p < parents; p++) {
      courses.push({ id: `p-${p}`, name: `Parent ${p}`, exam: { date: "2026-12-20" } });
    }
    const queryNames = [];
    for (let i = 0; i < count; i++) {
      const p = i % parents;
      const name = `Parent ${p} / Chapter ${i}`;
      courses.push({ id: `c-${i}`, name });
      queryNames.push(name);
    }
    const state = {
      courses: deepFreeze(courses),
      decks: deepFreeze(queryNames.map((name, i) => ({ id: `d-${i}`, course: name, cards: [] }))),
      drafts: deepFreeze([]),
      sources: deepFreeze([]),
    };
    return { state, queryNames };
  };

  const w1 = makeCoursesState(30);
  const w4 = makeCoursesState(120);

  const run = (w) => {
    let found = 0;
    for (const name of w.queryNames) {
      if (courseExamByName(w.state, name)?.date === "2026-12-20") found++;
    }
    return found;
  };
  assert.equal(run(w1), 30);
  assert.equal(run(w4), 120);

  const { t1, t4, ratio } = measureScaling(() => run(w1), () => run(w4));
  assert.ok(ratio < 14, `expected sub-quadratic scaling for 4x courseExamByName, got ${ratio.toFixed(2)}x (1x=${t1.toFixed(2)}ms, 4x=${t4.toFixed(2)}ms)`);
});

test("dailyPlan scales linearly across 1x vs 4x non-current course workloads", () => {
  const NOW = Date.parse("2026-11-01T10:00:00Z");
  const PAST = "2026-10-20T08:00:00Z";
  const makeDailyState = (otherCount) => {
    const state = emptyState();
    state.focus = { mode: "class", course: "CurrentCourse" };
    state.courses = [{ id: "cur", name: "CurrentCourse" }];
    state.sources = [];
    state.decks = [
      {
        id: "d-cur",
        title: "Current",
        course: "CurrentCourse",
        cards: [{ id: "cur-c0", kind: "quiz", topic: "T0", prompt: "p?", answer: "a", options: [{ id: "a", text: "a", correct: true }] }],
      },
    ];
    state.attempts = [];
    for (let i = 0; i < otherCount; i++) {
      const courseName = `OtherCourse ${i}`;
      const srcId = `src-${i}`;
      state.courses.push({
        id: `c-${i}`,
        name: courseName,
        focusTopics: [`FocusTopic_${i}_A`, `FocusTopic_${i}_B`, `FocusTopic_${i}_C`],
      });
      state.sources.push({
        id: srcId,
        title: `Source ${i}`,
        courses: [courseName],
        text: "word ".repeat(600) + `anchor_${i}`,
      });
      const cards = [];
      for (let k = 0; k < 25; k++) {
        const cid = `o-${i}-${k}`;
        const isDueCard = k % 3 === 0;
        const isWeakCard = k % 3 === 1;
        cards.push({
          id: cid,
          kind: "quiz",
          topic: k % 2 === 0 ? `FocusTopic_${i}_A` : `Topic_${k}`,
          prompt: `Q ${i} ${k}`,
          answer: "a",
          options: [{ id: "a", text: "a", correct: true }],
          citations: [{ sourceId: srcId, quote: `anchor_${i}` }],
          ...(isDueCard ? { review: { repetitions: 2, interval_days: 3, ease_factor: 2.5, due_at: PAST } } : {}),
        });
        if (isDueCard) state.attempts.push({ deckId: `d-other-${i}`, quiz_id: cid, grade: 4, timestamp: PAST });
        if (isWeakCard) state.attempts.push({ deckId: `d-other-${i}`, quiz_id: cid, grade: 1, timestamp: PAST });
      }
      state.decks.push({ id: `d-other-${i}`, title: `Other ${i}`, course: courseName, cards });
    }
    return state;
  };

  const s1 = makeDailyState(15);
  const s4 = makeDailyState(60);
  const p1 = dailyPlan(s1, { now: NOW });
  const p4 = dailyPlan(s4, { now: NOW });
  assert.equal(p1.elsewhere, 15 * 17);
  assert.equal(p4.elsewhere, 60 * 17);

  const { t1, t4, ratio } = measureScaling(() => dailyPlan(s1, { now: NOW }), () => dailyPlan(s4, { now: NOW }));
  assert.ok(ratio < 10, `expected linear scaling for 4x dailyPlan, got ${ratio.toFixed(2)}x (1x=${t1.toFixed(2)}ms, 4x=${t4.toFixed(2)}ms)`);
});

test("dailyPlan does not read citations on non-current course cards", () => {
  const NOW = Date.parse("2026-11-01T10:00:00Z");
  const state = emptyState();
  state.focus = { mode: "class", course: "Cur" };
  let otherCitationReads = 0;
  const otherCard = { id: "o1", kind: "quiz", topic: "T", prompt: "p?", answer: "a", options: [{ id: "a", text: "a", correct: true }] };
  Object.defineProperty(otherCard, "citations", {
    enumerable: true,
    get() {
      otherCitationReads++;
      return [{ sourceId: "s1", quote: "alpha" }];
    },
  });
  state.sources = deepFreeze([{ id: "s1", title: "S", courses: ["Other"], text: "alpha beta" }]);
  state.decks = Object.freeze([
    deepFreeze({ id: "d-cur", title: "Cur", course: "Cur", cards: [{ id: "c1", kind: "quiz", topic: "T", prompt: "p?", answer: "a", options: [{ id: "a", text: "a", correct: true }] }] }),
    Object.freeze({ id: "d-other", title: "Other", course: "Other", cards: Object.freeze([Object.freeze(otherCard)]) }),
  ]);
  state.drafts = deepFreeze([]);
  state.attempts = deepFreeze([{ deckId: "d-other", quiz_id: "o1", grade: 1, timestamp: "2026-10-20T08:00:00Z" }]);
  // Warm sourceRelations memo once, then assert dailyPlan itself never reads other-course citations.
  assert.equal(dailyPlan(state, { now: NOW }).elsewhere, 1);
  otherCitationReads = 0;
  assert.equal(dailyPlan(state, { now: NOW }).elsewhere, 1);
  assert.equal(otherCitationReads, 0);
});

test("skeletonSummary scales linearly across 1x vs 4x skeletons and decks on both frozen and unfrozen states", () => {
  const makeSkeletonWorkload = (scale, frozen) => {
    const numDecks = 20 * scale;
    const cardsPerDeck = 80;
    const numSkeletons = 10 * scale;
    const decks = [];
    for (let d = 0; d < numDecks; d++) {
      const cards = [];
      for (let c = 0; c < cardsPerDeck; c++) {
        cards.push({ id: `d${d}-c${c}`, topic: `T${c % 4}`, prompt: `p${c}`, answer: "a", suspended: c % 10 === 0 });
      }
      decks.push({ id: `d${d}`, title: `Deck ${d}`, cards });
    }
    const skeletons = [];
    for (let k = 0; k < numSkeletons; k++) {
      const d1 = k % numDecks;
      const d2 = (k + 1) % numDecks;
      skeletons.push({
        id: `sk-${k}`,
        title: `Skeleton ${k}`,
        scope: [{ deckId: `d${d1}` }, { deckId: `d${d2}` }],
        nodes: [
          {
            id: "n1",
            term: "Term 1",
            meaning: "Meaning 1",
            cards: [
              { deckId: `d${d1}`, cardId: `d${d1}-c1` },
              { deckId: `d${d1}`, cardId: `d${d1}-c0` }, // suspended
              { deckId: `d${d2}`, cardId: `d${d2}-c2` },
            ],
          },
        ],
        relations: [],
        sequences: [],
        updatedAt: "2026-11-01T00:00:00Z",
      });
    }
    return {
      state: { decks: frozen ? deepFreeze(decks) : decks },
      skeletons,
    };
  };

  for (const frozen of [false, true]) {
    const w1 = makeSkeletonWorkload(1, frozen);
    const w4 = makeSkeletonWorkload(4, frozen);
    const run = (w) => w.skeletons.map((k) => skeletonSummary(k, w.state));
    assert.equal(run(w1)[0].cardRefs.length, 2);
    assert.equal(run(w4)[0].cardRefs.length, 2);

    const repeats = frozen ? 50 : 10;
    const { t1, t4, ratio } = measureScaling(
      () => { for (let r = 0; r < repeats; r++) run(w1); },
      () => { for (let r = 0; r < repeats; r++) run(w4); },
    );
    assert.ok(
      ratio < 9,
      `expected sub-quadratic scaling for 4x skeletonSummary (frozen=${frozen}), got ${ratio.toFixed(2)}x (1x=${t1.toFixed(2)}ms, 4x=${t4.toFixed(2)}ms)`,
    );
  }
});

test("skeletonSummary does not scan cards in unreferenced decks when using canonical refs", () => {
  let unreferencedReads = 0;
  const unrefCard = { id: "u1", topic: "T", prompt: "p", answer: "a" };
  Object.defineProperty(unrefCard, "suspended", {
    enumerable: true,
    get() {
      unreferencedReads++;
      return false;
    },
  });
  const state = {
    decks: [
      { id: "d1", title: "Referenced", cards: [{ id: "c1", topic: "T", prompt: "p", answer: "a" }] },
      { id: "d-unref", title: "Unreferenced", cards: [unrefCard] },
    ],
  };
  const skeleton = {
    id: "sk1",
    title: "Skel",
    scope: [{ deckId: "d1" }],
    nodes: [{ id: "n1", term: "Term", meaning: "Meaning", cards: [{ deckId: "d1", cardId: "c1" }] }],
    relations: [],
  };
  assert.deepEqual(skeletonSummary(skeleton, state).cardRefs, [{ deckId: "d1", cardId: "c1" }]);
  assert.equal(unreferencedReads, 0);
});
