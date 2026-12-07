import { datedSources, snapshotSources } from "../../source-query.js";
import { isWeakForLearner, latestDirectAttempts } from "../../mastery.js";
import { coachDailyLedger, coachDailyJobs } from "../../coach-daily.js";
import { jobArchive } from "../../job-archive.js";
import { isOwnRow } from "../../job-status.js";
import { fingerprintJob, jobRow } from "../../job-structure.js";
import { studyMap } from "../../insights.js";
import { focusView, courseOf, currentCourse } from "../../focus.js";
import { courseRoute } from "../../course-route.js";
import { focusProgress } from "../../focus-progress.js";
import { learnerFacts } from "../../learner-facts.js";
import { methodProgress } from "../../course-method-progress.js";
import { stageGate } from "../../course-method-gate.js";
import { methodStageSchedule } from "../../course-method-schedule.js";
import { bookCoursesOf, hasLegacyBookNotes } from "../../course-book.js";
import { noteBadges, coalescedNotesState } from "../../blog-notes.js";
import { dailyNoteView, isRunning as isNoteGenerationRunning } from "../notes/contracts.js";
import { sourcesWithCourses, libraryCourses, materialsView } from "../../source-courses.js";
import { courseList } from "../../courses.js";
import { courseActivityRules, inactiveSummary } from "../../course-active.js";
import { reviewedCardStatus } from "../../review-integrity.js";
import { INDEPENDENT_SOURCE, resolveSourceProvenance, selfCitedCardCount } from "../../source-provenance.js";
import { runTitle, runTitleInfo } from "../../run-title.js";
import { oralQuestionsOf, oralReport } from "../../oral-exam.js";
import { skeletonTopics, topicGroupsView, skeletonSummary } from "../../skeleton.js";
import { inboxView } from "../../inbox.js";
import { missingQuestions, canContinueDraft } from "../../draft-continuation.js";
import { cleanDeckTitle } from "../../deck-title.js";
import { segmentationViews, stampSegmentations } from "../../document-outline.js";
import { readExperimental } from "../../experimental.js";
import { materialMasteryOf } from "../../material-mastery.js";
import { plainExcerpt } from "./plain-excerpt.js";
import { MINUTE_AT, minuteOf, sameDayLater, timedChanges, rememberTimed, revisionSnapshot, clearRevisionSnapshot } from "../../snapshot-time.js";
import { materialCoverageOf } from "../../coverage-state.js";
import { partsSummary } from "../../deck-parts.js";
import { examReport, submittedExam, currentRun, runOpen, runKey, openRunCounts } from "../../study-state.js";
import { ingestView } from "../../recording-state.js";
import { caseDeckSummary } from "../../case-study.js";
import { roundListing } from "../../round-position.js";
import { examPointListSummary, isExamPointListSource } from "../../exam-point-list.js";
import { stampSourceVersions } from "../../material-source-versions.js";
import { readLibraryMeta, writeRefreshSignal } from "../../runtime/library-watch.js";
import { libraryPaceForecast, todayPaceSummary } from "../../pace/forecast.js";
import { isExamKind } from "../../card-kinds.js";

function resolveWorkflowSessionCourse(s, session) {
  if (!session) return "";
  if (typeof session.course === "string" && session.course.trim()) return session.course.trim();
  if (typeof session.course?.name === "string" && session.course.name.trim()) return session.course.name.trim();
  if (session.scope && !Array.isArray(session.scope) && typeof session.scope === "object") {
    if (typeof session.scope.course === "string" && session.scope.course.trim()) return session.scope.course.trim();
  }
  const deckIds = new Set();
  if (typeof session.deckId === "string" && session.deckId) deckIds.add(session.deckId);
  if (Array.isArray(session.scope)) {
    for (const item of session.scope) {
      if (item && typeof item === "object" && typeof item.deckId === "string" && item.deckId) deckIds.add(item.deckId);
      else if (typeof item === "string" && item) {
        const owner = (s.decks || []).find((deck) => (deck.cards || []).some((card) => card.id === item));
        if (owner?.id) deckIds.add(owner.id);
      }
    }
  } else if (Array.isArray(session.scope?.deckIds)) {
    for (const id of session.scope.deckIds) if (typeof id === "string" && id) deckIds.add(id);
  }
  const courses = new Set();
  for (const id of deckIds) {
    const deck = (s.decks || []).find((entry) => entry.id === id);
    if (!deck) continue;
    const name = courseOf(deck, s);
    if (name) courses.add(name);
  }
  return courses.size === 1 ? [...courses][0] : "";
}

/** Deep-freeze cached snapshot subtrees so ownsResult returns stay immutable in-process. */
function freezeTree(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) freezeTree(value[i]);
  } else {
    for (const key in value) {
      if (Object.hasOwn(value, key)) freezeTree(value[key]);
    }
  }
  return value;
}

const leanEstimate = ({ stageTotals, shownStageTotals, ...estimate }) => estimate;
const makeLeanJob = (publicJob) => (job) => {
  const { runStartedAt, planTargets, ...rest } = publicJob(job);
  const lean = rest.estimate && typeof rest.estimate === "object" ? { ...rest, estimate: leanEstimate(rest.estimate) } : rest;
  return Array.isArray(lean.steps) ? { ...lean, steps: lean.steps.map(({ counts, ...step }) => step) } : lean;
};

/**
 * Lean cold-boot fast-path operations (`snapshot`, `library.revision`, `library.notifyChanged`, `ui.refresh`).
 * Keeps heavy action-only library modules out of the cold-start static closure while preserving 100% response parity.
 */
export function createSnapshotOperations(ports) {
  const {
    state: storagePort, complete: providedComplete, coach: providedCoach, light: providedLight, language: providedLanguage,
    coachActivity: providedCoachActivity, coachStatus: providedCoachStatus, materialFoldersView, readLibraryJobs, ensureJobServices,
  } = ports;
  const jobs = ports.work?.jobs;
  let resolvedJobServices = ports.jobServices?.snapshotJob ? ports.jobServices : null;
  const getJobServices = async () => resolvedJobServices || (typeof ensureJobServices === "function" ? (resolvedJobServices = await ensureJobServices()) : ports.jobServices);

  return {
    "snapshot": async function (a = {}) {
      const started = performance.now();
      const root = storagePort.root;
      const [loadedEntry, experimental, coachActivity] = await Promise.all([
        storagePort.load ? storagePort.load() : storagePort.stamp().then((stamp) => ({ stamp })),
        readExperimental(),
        providedCoachActivity(),
      ]);
      const entry = storagePort.load ? loadedEntry : null;
      const storageIssues = entry?.storageIssues?.length ? freezeTree(structuredClone(entry.storageIssues)) : [];
      // Read once: the fingerprint and the rows of `jobs` describe the same moment.
      const libraryJobs = typeof readLibraryJobs === "function" ? await readLibraryJobs() : [...jobs.values()].filter((j) => j.root === root);
      const stamp = loadedEntry?.stamp ?? await storagePort.stamp();
      let jobSvcs = libraryJobs.length > 0 ? await getJobServices() : resolvedJobServices;
      const parts = [
        stamp, root, !!providedComplete, providedCoach && !!providedLight, providedLanguage, experimental,
        Math.floor(Date.now() / 60000), coachActivity, a.hostState || null, storageIssues,
        // A running job's structure only (lib/job-structure.js): its progress, usage, calls and output reach the panel through job.live.list, not a whole snapshot per tick.
        libraryJobs.map((job) => fingerprintJob(jobSvcs.snapshotJob(job))),
        coachDailyLedger(root).revision(),
        jobArchive(root).revision(),
      ];
      const minute = parts[MINUTE_AT], at = (when) => JSON.stringify(parts.with(MINUTE_AT, when)), fingerprint = at(minute);
      if (!a.compact && a.since === fingerprint) return { unchanged: true, fingerprint };
      // Only the clock moved since the panel's fingerprint (nothing written, the same day), and it can take a partial answer: the parts that read the clock and came out different (#567).
      const before = !a.compact && a.partial === true ? minuteOf(a.since) : null;
      const timeOnly = sameDayLater(before, minute) && at(before) === a.since;
      const s = entry?.state ?? await storagePort.read();
      const loaded = performance.now();

      // Overlap independent disk/coach reads with synchronous snapshot projection.
      const archivedJobsPromise = a.compact ? Promise.resolve(undefined) : jobArchive(storagePort.root).jobs();
      const ioPromise = timeOnly
        ? archivedJobsPromise.then((archivedJobs) => [archivedJobs, null, null])
        : Promise.all([archivedJobsPromise, providedCoachStatus(s), coachDailyLedger(storagePort.root).read()]);
      ioPromise.catch(() => {});

      const latestDirect = latestDirectAttempts(s.attempts), map = studyMap(s), rules = courseActivityRules(s), openRuns = openRunCounts(s.runs);
      const deckRow = (d) => ({
        id: d.id, title: cleanDeckTitle(d.title), folder: d.folder || "", course: courseOf(d),
        createdAt: d.createdAt || null, publishedAt: d.publishedAt || null, count: d.cards.length, systemKind: d.systemKind,
        ...(d.sample ? { sample: true } : {}), archived: !!d.archived, openRuns: openRuns.get(d.id) || 0,
        ...(rules.deckActive(d) ? {} : { inactive: true }),
        available: d.cards.filter((q) => !q.suspended).length,
        oralCount: oralQuestionsOf(d).length,
        quizCount: d.cards.filter((q) => !q.suspended && q.kind !== "flashcard").length,
        examCount: d.cards.filter((q) => !q.suspended && isExamKind(q.kind)).length,
        examQuizCount: d.cards.filter((q) => !q.suspended && q.kind === "quiz").length,
        examMultiCount: d.cards.filter((q) => !q.suspended && q.kind === "multi").length,
        examTrueFalseCount: d.cards.filter((q) => !q.suspended && q.kind === "truefalse").length,
        suspended: d.cards.filter((q) => q.suspended).length,
        wrong: d.cards.filter((q) => !q.suspended && isWeakForLearner(latestDirect, d.id, q.id)).length,
        topics: [...new Set(d.cards.map((q) => q.topic))],
        due: d.cards.filter((q) => !q.suspended && (!q.review?.due_at || Date.parse(q.review.due_at) <= Date.now())).length,
        flagged: d.cards.filter((q) => q.flag).length,
        uncheckedAtPublish: reviewedCardStatus(d)?.changed ?? d.editorial?.uncheckedAtPublish ?? 0,
        selfCited: selfCitedCardCount(d.cards, s.sources),
        ...caseDeckSummary(d, s.attempts),
        ...partsSummary(d),
      });
      const focusWithReadouts = (state) => {
        const view = focusView(state), progress = focusProgress(state, view.course);
        const method = view.course ? methodProgress(state, view.course) : null;
        const gate = method ? stageGate(state, view.course, method) : null;
        const schedule = method?.own ? methodStageSchedule(state, view.course, { progress: method, gate }) : null;
        return {
          ...view,
          route: courseRoute(state, { language: providedLanguage }),
          ...(progress.total ? { progress } : {}),
          ...(method ? { method: { ...method, gate, ...(schedule ? { schedule } : {}) } } : {}),
        };
      };
      const [archivedJobs, coach, coachDailyData] = await ioPromise;
      const timed = {
        today: map.today,
        next: map.next,
        progress: Object.fromEntries(map.decks.map((d) => [d.id, d])),
        focus: focusWithReadouts(s),
        inactive: inactiveSummary(s),
        ...(a.compact ? {} : { materialMastery: freezeTree(materialMasteryOf(s, { root: storagePort.root })) }),
        decks: s.decks.map(deckRow),
        ...(a.compact ? {} : { archivedJobs }),
      };
      if (timeOnly) return { partial: true, fingerprint, ...timedChanges(root, a.since, fingerprint, timed) };
      if (!a.compact) rememberTimed(root, fingerprint, timed);
      const buildRevisionBase = () => {
        const parkedRun = (run) => {
          const ids = new Set([run.deckId, ...(run.entries || []).map((entry) => entry.deckId), ...(run.scope || []).map((ref) => ref.deckId)].filter(Boolean));
          return !rules.none && ids.size > 0 && [...ids].every((id) => { const deck = s.decks.find((d) => d.id === id); return deck && !rules.deckActive(deck); });
        };
        const latestRuns = new Map();
        for (const r of s.runs.filter((r) => !r.workflowSessionId && runOpen(r))) latestRuns.set(runKey(r), r);
        const learner = learnerFacts(s, currentCourse(s));
        const notesState = coalescedNotesState(s, { isRunning: isNoteGenerationRunning });
        const bookCourses = bookCoursesOf(s.sources);
        return {
          courses: courseList(materialsView(s), libraryCourses(s)),
          bookCourses,
          needsBookBackup: bookCourses.length > 0 && hasLegacyBookNotes(s.sources),
          notes: (notesState.notes || []).map((item) => {
            const { markdown, cards, ...note } = dailyNoteView(notesState, item);
            const excerpt = plainExcerpt(markdown ?? item.body ?? item.text ?? "", 160);
            return { ...note, excerpt, cardCount: cards.length };
          }),
          noteBadges: noteBadges(notesState),
          ...(a.compact ? {} : { materialCoverage: freezeTree(materialCoverageOf(s, { root: storagePort.root })) }),
          csdnHome: s.csdnHome || "",
          examPointLists: (() => {
            const lists = s.sources.filter(isExamPointListSource);
            if (!lists.length) return [];
            const active = stampSourceVersions(s.sources, s.documents).filter((source) => !source.historical);
            const texts = new Map(active.map((source) => [source.id, source.text]));
            return lists.map((source) => examPointListSummary(source, (id) => texts.get(id)));
          })(),
          // State projection intentionally omits `s.visualIr` (never spread `...s` into buildRevisionBase/snapshot).
          sources: snapshotSources(
            datedSources({ decks: s.decks, drafts: s.drafts, sources: stampSegmentations(sourcesWithCourses(s), segmentationViews(s)) }),
            new Set([...s.decks, ...s.drafts].map((deck) => deck.case?.sourceId).filter(Boolean)),
            s.documents,
          ),
          drafts: s.drafts.map((d) => (typeof d.title === "string" && cleanDeckTitle(d.title) !== d.title ? { ...d, title: cleanDeckTitle(d.title) } : d)),
          attempts: s.attempts.slice(-100),
          runs: [...latestRuns.values()]
            .filter((r) => {
              const ids = new Set((r.entries || []).map((e) => e.deckId).filter(Boolean));
              for (const x of r.scope || []) if (x.deckId) ids.add(x.deckId);
              if (!ids.size && r.deckId) ids.add(r.deckId);
              return [...ids].some((id) => s.decks.some((d) => d.id === id));
            })
            .map((r) => ({
              id: r.id,
              deckId: r.deckId,
              deckIds: [...new Set([r.deckId, ...r.entries.map((entry) => entry.deckId)].filter(Boolean))],
              title: runTitle(s, r),
              titleInfo: runTitleInfo(s, r),
              scope: r.scope ?? [{ deckId: r.deckId }],
              ...roundListing(r),
              mode: r.mode,
              ...(r.purpose ? { purpose: r.purpose, course: r.course } : {}),
              ...(parkedRun(r) ? { inactive: true } : {}),
              startedAt: r.startedAt,
            })),
          exams: s.runs.filter(submittedExam).slice(-8).reverse().map((run) => {
            const report = examReport(s, run);
            return {
              runId: run.id, submittedAt: report.submittedAt, total: report.total,
              answered: report.answered, correct: report.correct, scorePct: report.scorePct,
              examKinds: report.examKinds, comparison: report.comparison, decks: report.byDeck.map((row) => row.title),
            };
          }),
          oralExams: (s.oralRuns || []).filter((run) => run.submittedAt).slice(-8).reverse().map((run) => {
            const report = oralReport(run);
            return {
              runId: run.id, submittedAt: report.submittedAt, role: report.role,
              total: report.total, assessed: report.assessed, strong: report.strong,
              developing: report.developing, weak: report.weak,
            };
          }),
          topicGrouping: (() => {
            const topics = skeletonTopics(s), view = topicGroupsView(s, topics);
            return { topics: topics.length, groups: view.groups.length, ungrouped: view.ungrouped.length };
          })(),
          ...(learner ? { learner } : {}),
          ingest: ingestView(s),
          inbox: inboxView(s),
          skeletons: (s.skeletons || []).map((skeleton) => skeletonSummary(skeleton, s)).reverse(),
          ...(a.compact ? {} : {
            workflowSessionTotal: (s.workflowSessions || []).length,
            workflowSessions: (s.workflowSessions || []).slice(-20).reverse().map((session) => ({
              id: session.id,
              topic: session.topic || "",
              title: session.template?.title || "",
              course: resolveWorkflowSessionCourse(s, session),
              status: session.status || "completed",
              stepCount: session.template?.steps?.length || 0,
              updatedAt: session.updatedAt || session.createdAt || null,
            })),
          }),
          ...(a.compact ? {} : { paceForecast: libraryPaceForecast(s), todayPace: todayPaceSummary(s.attempts) }),
          lastRun: (() => {
            const best = currentRun(s);
            const run = best?.run;
            if (!run || !runOpen(run) || !s.decks.some((d) => d.id === (best.entry.deckId ?? run.deckId))) return null;
            return { id: run.id, title: runTitle(s, run), titleInfo: runTitleInfo(s, run), ...roundListing(run), mode: run.mode, ...(parkedRun(run) ? { inactive: true } : {}) };
          })(),
        };
      };
      if (storageIssues.length) clearRevisionSnapshot(root);
      const base = a.compact || storageIssues.length
        ? buildRevisionBase()
        : revisionSnapshot(root, `${s.revision}:${stamp ?? ""}:${providedLanguage || ""}:${new Date().toDateString()}`, () => freezeTree(buildRevisionBase()));
      const rawJobs = [...libraryJobs.filter(isOwnRow), ...coachDailyJobs({ data: coachDailyData, preparing: !!coach.preparing, state: s })];
      let formattedJobs = [];
      if (rawJobs.length > 0) {
        jobSvcs ||= await getJobServices();
        const leanJob = makeLeanJob(jobSvcs.publicJob);
        formattedJobs = rawJobs.map(a.compact ? leanJob : (job) => jobRow(jobSvcs.snapshotJob, job, libraryJobs));
      }
      const snapshot = {
        ...base,
        today: timed.today,
        next: timed.next,
        progress: timed.progress,
        root: storagePort.root,
        storageIssues,
        revision: s.revision,
        settings: s.settings,
        materialFolders: materialFoldersView(s.settings),
        experimental,
        focus: timed.focus,
        inactive: timed.inactive,
        ...(a.compact ? {} : { materialMastery: timed.materialMastery }),
        decks: timed.decks,
        jobs: formattedJobs,
        ...(a.compact ? {} : { archivedJobs: timed.archivedJobs }),
        modelReady: !!providedComplete,
        coach,
        ...(a.compact ? {} : { fingerprint }),
      };
      if (a.compact) {
        Object.assign(snapshot, {
          sources: snapshot.sources.map((x) => {
            const resolved = resolveSourceProvenance(x), provenance = x.provenance || (resolved !== INDEPENDENT_SOURCE ? resolved : undefined);
            return {
              id: x.id, title: x.title, chars: x.chars, courses: x.courses, coursesInferred: x.coursesInferred, usedBy: x.usedBy,
              ...(provenance ? { provenance } : {}), ...(x.provenance === undefined && resolved !== INDEPENDENT_SOURCE ? { provenanceInferred: true } : {}),
            };
          }),
          drafts: s.drafts.map((d) => ({
            id: d.id,
            title: d.title,
            cards: d.cards.length,
            requested: d.editorial?.requested,
            missing: missingQuestions(d),
            canContinue: canContinueDraft(d),
            draftVersion: d.draftVersion,
            editingDeckId: d.editingDeckId,
          })),
          attempts: s.attempts.length,
        });
      }
      const ended = performance.now();
      if (ended - started >= 1000) {
        console.warn(`[study-snapshot] read ${Math.round(loaded - started)}ms, build ${Math.round(ended - loaded)}ms`);
      }
      return snapshot;
    },
    "library.revision": async function () {
      const root = storagePort.root;
      const meta = await readLibraryMeta(root, { includeRevision: true });
      return { root: meta.root, revision: meta.revision, stamp: meta.stamp };
    },
    "library.notifyChanged": async function (a = {}) {
      return writeRefreshSignal(storagePort.root, {
        source: typeof a?.source === "string" && a.source.trim() ? a.source.trim() : "service",
        reason: typeof a?.reason === "string" && a.reason.trim() ? a.reason.trim() : "explicit",
      });
    },
    "ui.refresh": async function (a = {}) {
      return writeRefreshSignal(storagePort.root, {
        source: typeof a?.source === "string" && a.source.trim() ? a.source.trim() : "service",
        reason: typeof a?.reason === "string" && a.reason.trim() ? a.reason.trim() : "explicit",
      });
    },
  };
}
