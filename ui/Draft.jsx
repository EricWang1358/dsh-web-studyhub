import { ui, uiFormat } from "./i18n.js";
import { uiRich } from "./i18n-rich.jsx";
import React from "react";
import { flushSync } from "react-dom";
import { Banner, Button, ChunkedRows, Disclosure, Field, Hint, InlineMessage, LoadingState, PageHeader, Panel, Select, TextInput, useToast } from "./components/index.js";
import { formatNumber } from "./format.js";
import { isActiveJob, isCancellable } from "./job-visibility.js";
import { JOB_STATUS, JOB_TYPES } from "../lib/contracts/job-contract.js";
import { kinds } from "./shared.js";
import { cardMatchesReview, reviewedCardStatus } from "../lib/contracts/coverage-resume.js";
import { draftCourseRulesChanged } from "../lib/courses.js";
import { cardIssueDetail, readableQualityIssue } from "./quality.js";
import { JevCardBadge, JevCardSignals, JevDecidedBadge, JevDecidedNote } from "./JevBadge.jsx";
import { experimentalShown } from "./experimental-flag.js";
import { aiDraftedCitedCardCount, selfCitedCardCount } from "../lib/contracts/materials/document-groups.js";
import { repairSourcesForCard } from "../lib/repair-evidence.js";
import { CaseDraftHeader, CriteriaEditor } from "./CaseWorkspace.jsx";
import { renderRubric } from "../lib/case-study.js";
import { OmittedQuestions, ShortfallReasons } from "./DraftShortfall.jsx";
import { draftWork, generationRecordLines, missingQuestions } from "./draft-shortfall.js";
import DraftCoverage from "./coverage/DraftCoverage.jsx";
import { planLine } from "./coverage/copy.js";
import { useCoverage } from "./coverage/use-coverage.js";
import { modelReadiness } from "./generation-status.js";
import { coverageGroups, coverageUnit } from "./coverage-groups.js";
import LocalImagePicker from './LocalImagePicker.jsx';
import { useStudy } from "./study-context.jsx";
import { useSciencePreferences } from './SciencePreferences.jsx';
import { DraftPartLine, NEW_DECK, PartTargetChoice, defaultPartTarget, partTargets } from './DraftPart.jsx';
import { isCaseDeckRow } from './deck-destinations.js';
import { publishAndPractice } from './app/use-drafts.js';
import { canStopWork, holdLine, stopLabel } from './draft-publish.js';
import { topUpArgs, topUpNotice } from './coverage/top-up.js';
import DeleteDraftDialog from './DeleteDraftDialog.jsx';
import DraftBar from './DraftBar.jsx';
import DraftCheckDialog from './DraftCheckDialog.jsx';
import { fixedOptionsOf, hasOptions, kindOf, oneAnswer } from "../lib/contracts/question-presentation.js";
import { fixedOptionLabel } from "./option-label.js";
import { SimilarDetail, SimilarTag, plainStem } from "./DraftSimilar.jsx";
import { useSimilarQuestions } from "./draft-similar.js";
import { visionBannerCopy, visionEnrichedSummary } from "./vision-copy.js";

/* 草稿审阅视图：逐题表单 / JSON 文本两种编辑模式。保存走 draft.save，
   发布需先保存再 draft.publish（draftVersion 乐观锁）。blankCard /
   patchCard / parseDraft 由 App 传入：blankCard 依赖当前资料列表，
   parseDraft 同时被恢复暂存的 JSON 校验使用。 */
/** A draft of more questions than this draws its questions in chunks of this many (ChunkedRows); a question is a fold with its whole editor inside, so a chunk is smaller than a list's. */
const DRAFT_CHUNK = 80;
const DIRTY_RECONCILE_MS = 250;

/**
 * Tracks whether a draft has unsaved changes without running synchronous full-object `JSON.stringify` on every keystroke.
 * - On initial load or baseline change (`draftLoaded` / `draft.id`), runs one exact comparison.
 * - On form edits (`draft` reference changes), sets an immediate optimistic dirty flag and debounces exact reconciliation
 *   so reverting an edit back to the saved state clears the dirty flag without blocking typing.
 * - In JSON mode, memoizes the formatted baseline once per `draft` reference so typing in the textarea never re-stringifies.
 */
export function useDraftDirty({ draft, draftLoaded, draftText, jsonMode, debounceMs = DIRTY_RECONCILE_MS }) {
  const draftPretty = React.useMemo(
    () => (jsonMode ? JSON.stringify(draft, null, 2) : null),
    [jsonMode, draft],
  );
  const jsonDirty = Boolean(jsonMode && draftText !== draftPretty);

  const baselineRef = React.useRef({ draftLoaded: undefined, draftId: undefined, draft: undefined, dirty: false });
  const [reconciled, setReconciled] = React.useState(null);

  const baselineChanged = baselineRef.current.draftLoaded !== draftLoaded || baselineRef.current.draftId !== draft?.id;
  let formDirty;
  let needsReconcile = false;
  if (baselineChanged) {
    formDirty = JSON.stringify(draft) !== draftLoaded;
    baselineRef.current = { draftLoaded, draftId: draft?.id, draft, dirty: formDirty };
  } else if (draft === baselineRef.current.draft) {
    formDirty = baselineRef.current.dirty;
  } else if (reconciled && reconciled.draft === draft && reconciled.draftLoaded === draftLoaded) {
    formDirty = reconciled.dirty;
  } else {
    formDirty = true;
    needsReconcile = true;
  }

  React.useEffect(() => {
    if (!needsReconcile) return undefined;
    const timer = setTimeout(() => {
      const dirty = JSON.stringify(draft) !== draftLoaded;
      baselineRef.current = { draftLoaded, draftId: draft?.id, draft, dirty };
      setReconciled({ draft, draftLoaded, dirty });
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [needsReconcile, draft, draftLoaded, debounceMs]);

  return formDirty || jsonDirty;
}

/** What is wrong with each flagged question of a draft (sent back, a quality error, an editorial issue): 0-based index → the readable reasons, "第 n 题：" cut off. A question can be
    flagged with no reason worded (an issue object with no text): its list is empty. */
export function collectCardIssues(draft) {
  const cards = Array.isArray(draft?.cards) ? draft.cards : [];
  const issues = new Map();
  if (!cards.length) return issues;
  const byId = new Map(cards.map((card, index) => [card?.id, index]));
  const rejected = draft.editorial?.rejectedIssues || {};
  const reasonOf = (issue) => {
    const text = typeof issue === "string" ? issue : [issue?.message, issue?.text, issue?.detail].find((value) => typeof value === "string");
    return text ? cardIssueDetail(text) : "";
  };
  const add = (cardIndex, issue) => {
    if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= cards.length) return;
    const reasons = issues.get(cardIndex) || [];
    const reason = issue === undefined ? "" : reasonOf(issue);
    if (reason && !reasons.includes(reason)) reasons.push(reason);
    issues.set(cardIndex, reasons);
  };
  const scanIssue = (issue) => {
    if (!issue) return;
    if (typeof issue === "string") {
      const match = /^Card (\d+):/.exec(issue);
      if (match) add(Number(match[1]) - 1, issue);
      return;
    }
    if (typeof issue === "object") {
      if (issue.cardId && byId.has(issue.cardId)) add(byId.get(issue.cardId), issue);
      else if (Number.isInteger(issue.cardIndex)) add(issue.cardIndex, issue);
      else if (Number.isInteger(issue.index)) add(issue.index, issue);
    }
  };
  const scanDetail = (index, detail) => {
    if (Array.isArray(detail)) { if (detail.length) { add(index); detail.forEach((issue) => add(index, issue)); } }
    else if (detail) add(index, typeof detail === "boolean" ? undefined : detail);
  };
  cards.forEach((card, index) => { if (card) scanDetail(index, rejected[card.id]); });
  for (const issue of Array.isArray(draft.quality?.errors) ? draft.quality.errors : []) scanIssue(issue);
  const editorialIssues = draft.editorial?.quality?.issues;
  if (Array.isArray(editorialIssues)) {
    for (const issue of editorialIssues) scanIssue(issue);
  } else if (editorialIssues && typeof editorialIssues === "object") {
    for (const [cardId, detail] of Object.entries(editorialIssues)) if (byId.has(cardId)) scanDetail(byId.get(cardId), detail);
  }
  return issues;
}

/** Sorted 0-based indices of draft cards with quality issues or rejection notes. */
export function collectFlaggedCardIndices(draft) {
  return [...collectCardIssues(draft).keys()].sort((a, b) => a - b);
}

export default function Draft({
  data,
  draft,
  draftLoaded,
  manageBack,
  setDraft,
  draftText,
  setDraftText,
  jsonMode,
  setJsonMode,
  openDraft,
  topUpDraft,
  openSourceAt,
  onOpenPublished,
  onStartPublished,
  onOpenTask,
  clearRecovery,
  setPage,
  setModal,
  blankCard,
  patchCard,
  parseDraft,
}) {
  const { call, busy, act } = useStudy();
  const toast = useToast();
  // 删除草稿 asks once, in the shared dialog (ui/DeleteDraftDialog.jsx; the 待发布 row opens the same one): the draft's unpublished questions cost tokens.
  const [deletingId, setDeletingId] = React.useState(null);
  const [checking, setChecking] = React.useState(null);
  const pageRef = React.useRef(null);
  const detailsRef = React.useRef(null);
  // A question something goes to is drawn even past the first chunk: the one just added, and every question when 查看详情 goes to the details that follow them (ChunkedRows `reveal`).
  const [drawnTo, setDrawnTo] = React.useState({ id: "", index: -1 });
  const [flaggedState, setFlaggedState] = React.useState({ id: "", pos: -1 });
  const revealCard = drawnTo.id === draft.id ? drawnTo.index : -1;
  // A draft made as the next part of a published deck (lib/deck-parts.js): where it goes is chosen here, when it is published; nothing touches the deck before.
  const targets = partTargets(draft, data), [partTarget, setPartTarget] = React.useState(undefined);
  const priorCaseTarget = !draft.editingDeckId && !draft.editorial?.repairOfDeckId &&
    data.decks?.some((deck) => deck.id === draft.mergeTargetId && isCaseDeckRow(deck));
  const intoDeck = !targets ? null : targets.candidates.some((item) => item.id === partTarget) ? partTarget
    : priorCaseTarget || partTarget === NEW_DECK ? NEW_DECK : defaultPartTarget(targets);
  const science = useSciencePreferences();
  const appendImage = (cardId, key, markdown) => setDraft(current => current.id !== draft.id ? current : ({ ...current, cards: current.cards.map(card =>
    card.id === cardId ? { ...card, [key]: (card[key] || '') + '\n\n' + markdown } : card) }));
  const deleting = deletingId === draft.id;
  const rawAudits = draft.editorial?.audits ?? [draft.editorial?.audit];
  const audits = (Array.isArray(rawAudits) ? rawAudits : []).filter((audit) =>
    audit && Array.isArray(audit.targets) && Array.isArray(audit.changes) && Array.isArray(audit.checks));
  const failureLines = generationRecordLines(draft.editorial?.failures), previousLines = generationRecordLines(draft.editorial?.previousFailures);
  const incomplete = Number.isInteger(draft.editorial?.completedParts) &&
    Number.isInteger(draft.editorial?.parts) && draft.editorial.completedParts < draft.editorial.parts;
  // Whatever is working on this draft right now (a top-up, the run still writing it, a repair, a publication check) owns it:
  // saving or publishing over it would be overwritten or refused.
  const work = draftWork(draft, data.jobs);
  const generating = incomplete && ['topup', 'generating'].includes(work?.kind);
  const missing = missingQuestions(draft);
  const shortBlock = missing > 0 && !draft.editorial?.repairOfDeckId && !draft.editorial?.partialEdit;
  const coverageSources = draft.editorial?.coverage?.sources || [];
  const coveredSources = coverageSources.filter((source) => source.accepted > 0);
  // By document (#201): a book is named once with its pages under it, and the count says 页 or 份 for what it really counts.
  const coverageDocuments = coverageGroups(coverageSources.length ? coverageSources : draft.editorial?.coverage?.uncited || [], data.sources);
  const coverageCount = coverageUnit(coverageDocuments) === "页";
  const uncoveredPages = coverageDocuments.map((group) => ({ ...group, rows: group.rows.filter((row) => !row.accepted) })).filter((group) => group.rows.length);
  const uncoveredCount = uncoveredPages.reduce((sum, group) => sum + group.rows.length, 0);
  const reviewStatus = Object.keys(draft.editorial?.reviewedCards || {}).length
    ? reviewedCardStatus(draft) : null;
  // 出题守则 (#889): the course's rules changed after this draft was reviewed, so publication reviews it again against the rules as they are now, and no
  // question counts as reviewed until then.
  const rulesChanged = draftCourseRulesChanged(data, draft);
  const needsReview = rulesChanged || !reviewStatus ? draft.cards.length : reviewStatus.changed;
  const selfCited = selfCitedCardCount(draft.cards, data.sources);
  const rejectedIssues = draft.editorial?.rejectedIssues || {};
  const rejectedCards = draft.cards.filter((card) => rejectedIssues[card.id]);
  const rejectedCount = rejectedCards.length;
  const qualityErrorCount = draft.quality?.errors?.length || 0;
  const missingRepairEvidence = rejectedCards.filter((card) =>
    !repairSourcesForCard(card, draft, data.sources).length).length;
  const repairableCount = rejectedCount - missingRepairEvidence;
  const retryPublishCount = draft.cards.length - rejectedCount;
  const publishedDeckId = draft.editorial?.repairOfDeckId ||
    (draft.editorial?.partialEdit ? draft.editingDeckId : null);
  const publishedDeck = data.decks.find((deck) => deck.id === publishedDeckId);
  const publicationLabel = draft.editingDeckId
    ? ui("保存并更新题组")
    : draft.editorial?.repairOfDeckId ? ui("保存并补发到原题组") : ui("发布并开始练");
  const repairJob = data.jobs?.find((job) => job.draftId === draft.id &&
    job.type === JOB_TYPES.DRAFT_REPAIR && isActiveJob(job));
  const repairRunning = !!repairJob;
  const publishJob = data.jobs?.find((job) => job.draftId === draft.id &&
    job.type === JOB_TYPES.DRAFT_PUBLISH && isCancellable(job));
  const latestDraft = data.drafts.find((item) => item.id === draft.id);
  const missingDraft = draft.draftVersion > 0 && !latestDraft;
  // Behind the library, not merely different: right after a save the page is AHEAD of the snapshot until it refreshes, and loading that older copy would put the learner's edit back.
  const staleDraft = !!latestDraft && Number(latestDraft.draftVersion) > (Number(draft.draftVersion) || 0);
  const updatingDraft = generating || repairRunning || !!publishJob || !!work;
  const unsavedDraft = useDraftDirty({ draft, draftLoaded, draftText, jsonMode });
  // 覆盖: which sections of the material have a question (the saved draft's own, asked again whenever the library or the draft changes).
  // The draft page alone asks for the knowledge points (知识点查缺: it reads the whole course; the other callers of coverage.get do not show it).
  const covered = useCoverage(draft.draftVersion > 0 && !missingDraft ? { draftId: draft.id, points: true } : null, { version: `${data.revision}:${draft.draftVersion}` });
  // Questions that are near-duplicates of another one of the same kind, in this draft or the course's decks (#890): asked with the draft, again when it changes.
  // Not while a job is still changing the draft (it would ask after every batch): the last answer stays on screen, and the page asks once the job is done.
  const similar = useSimilarQuestions(draft.id, { version: `${data.revision}:${draft.draftVersion}`, enabled: draft.draftVersion > 0 && !missingDraft && !updatingDraft });
  const cardIssues = React.useMemo(() => collectCardIssues(draft), [draft]);
  const flaggedIndices = React.useMemo(() => [...cardIssues.keys()].sort((a, b) => a - b), [cardIssues]);
  const flaggedPos = flaggedState.id === draft.id && flaggedState.pos >= 0 && flaggedState.pos < flaggedIndices.length ? flaggedState.pos : -1;
  // A jump to a flagged question opens it on what is wrong with it (the reasons lead the opened question), so the learner lands on the problem, not on a closed row.
  const jumpToFlagged = (step = 1) => {
    if (!flaggedIndices.length) return;
    const nextPos = step < 0
      ? (flaggedPos <= 0 ? flaggedIndices.length - 1 : flaggedPos - 1)
      : (flaggedPos + 1) % flaggedIndices.length;
    const targetIndex = flaggedIndices[nextPos];
    setFlaggedState({ id: draft.id, pos: nextPos });
    flushSync(() => setDrawnTo({ id: draft.id, index: targetIndex }));
    const cardEl = pageRef.current?.querySelector(`[data-draft-index="${targetIndex}"]`);
    if (cardEl) cardEl.open = true;
    (cardEl?.querySelector(".draft-card__issues") || cardEl)?.scrollIntoView?.({ block: "center" });
    cardEl?.querySelector("summary")?.focus?.({ preventScroll: true });
  };
  // 生成详情 follows the last question: all of them are drawn first, or the next chunk would be drawn between them and the place just scrolled to.
  const openDetails = (selector) => {
    flushSync(() => setDrawnTo({ id: draft.id, index: draft.cards.length - 1 }));
    if (!detailsRef.current) return;
    detailsRef.current.open = true;
    const target = (selector && detailsRef.current.querySelector(selector)) || detailsRef.current;
    target.scrollIntoView?.({ block: selector ? "center" : "nearest" });
  };
  const jumpToNextFlagged = () => jumpToFlagged(1);
  const replaceDraft = React.useCallback((next) => openDraft(next, { skipStash: true }), [openDraft]);
  const saveDraft = () => {
    let d;
    try {
      d = jsonMode ? parseDraft(draftText) : draft;
    } catch (e) {
      toast.error(uiFormat("JSON 格式不正确：{0}", [e.message]));
      return;
    }
    act("draft.save", { deck: d }, replaceDraft);
  };
  const onDraftKeyDown = (event) => {
    if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (event.key === "s" || event.key === "S")) {
      event.preventDefault();
      if (!(updatingDraft || staleDraft || missingDraft) && !busy && unsavedDraft) saveDraft();
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "n" || event.key === "N")) {
      if (!jsonMode && flaggedIndices.length > 0) {
        event.preventDefault();
        jumpToFlagged(event.shiftKey ? -1 : 1);
      }
    }
  };
  // Live (the coverage of the draft now, every run of it), never the snapshot of the last run (`editorial.coverage.selected` counts that run's sources only): pages of a PDF, else materials.
  const liveView = covered.view?.status === "ok" ? covered.view : null;
  const liveCited = !liveView ? null : coverageCount ? (liveView.coverage?.units === "page" ? [liveView.coverage.covered, liveView.coverage.leaves] : null)
      : liveView.materials ? [liveView.materials.covered, liveView.materials.selected] : null;
  React.useEffect(() => {
    if (staleDraft && !updatingDraft && !unsavedDraft) openDraft(latestDraft, { skipStash: true });
  }, [staleDraft, updatingDraft, unsavedDraft, latestDraft, openDraft]);
  // While a job works on this draft 发布并开始练 waits: the reason is said under the buttons (which job, which round) with the way out (stop it; what passed the checks stays).
  // While it works the library's copy moves ahead of the page's (stale): the line says so too, and the page loads the new content by itself when the work is done.
  const hold = work ? [holdLine(work, draft, covered.view?.coverage?.percentLeaves), staleDraft && !unsavedDraft ? ui("完成后本页会自动载入最新内容。") : ""].filter(Boolean).join(" ") : "";
  function stopWork() {
    const { job } = work;
    if (work.kind === "repair") act("job.cancel", { jobId: job.id }, () => toast.success(ui("正在停止后台修题；已修好的题目会保留在草稿中。")));
    else act("job.control", { jobId: job.contract?.jobId || job.id, action: "cancel" }, () => toast.success(ui("正在停止；已通过检查的题会保留在草稿里。")));
  }
  // 补题 with edits on the page saves them first (a top-up asks for the saved version); the page opens the saved draft and the top-up goes on from it.
  function saveThen(next) {
    let d;
    try { d = jsonMode ? parseDraft(draftText) : draft; } catch (error) { toast.error(uiFormat("JSON 格式不正确：{0}", [error.message])); return undefined; }
    return act("draft.save", { deck: d }, async (saved, { isCurrent = () => true } = {}) => { if (isCurrent()) openDraft(saved, { skipStash: true }); await next(saved); }, { afterNavigation: true });
  }
  const topUp = (target, sectionIds, options) => (unsavedDraft
    ? saveThen(async (saved) => toast.success((options?.notice ?? topUpNotice)(saved, await call("generate", topUpArgs(saved, sectionIds, options)))))
    : topUpDraft(target, sectionIds, options));
  const activeReview = draft.editingDeckId && data.runs?.some((run) =>
    run.deckIds?.includes(draft.editingDeckId) || run.deckId === draft.editingDeckId);
  function saveAsNewDraft() {
    let copy;
    try {
      copy = structuredClone(jsonMode ? parseDraft(draftText) : draft);
    } catch (error) {
      toast.error(uiFormat("JSON 格式不正确：{0}", [error.message]));
      return;
    }
    copy.id = crypto.randomUUID();
    delete copy.draftVersion;
    delete copy.editingDeckId;
    delete copy.baseVersion;
    delete copy.quality;
    if (copy.editorial) copy.editorial = { summary: ui("由旧草稿另存；发布前会重新检查") };
    act("draft.save", { deck: copy }, replaceDraft);
  }
  function toggleJsonMode() {
    if (!jsonMode) setDraftText(JSON.stringify(draft, null, 2));
    else {
      try {
        setDraft(parseDraft(draftText));
      } catch (error) {
        toast.error(uiFormat("JSON 格式不正确：{0}", [error.message]));
        return;
      }
    }
    setJsonMode(!jsonMode);
  }
  const headerActions = jsonMode
    ? <Button icon="arrow-left" variant="quiet" onClick={toggleJsonMode}>{ui("返回逐题编辑")}</Button>
    : flaggedIndices.length > 0
      ? <Button size="sm" variant="quiet" className="draft-next-flagged" title="Alt+N / Alt+Shift+N" onClick={jumpToNextFlagged}>
          {uiFormat("下一道待核对 ({0}/{1})", [flaggedPos >= 0 ? flaggedPos + 1 : 0, flaggedIndices.length])}
        </Button>
      : undefined;
  return (
    <section className="page draft-page" ref={pageRef} onKeyDown={onDraftKeyDown}>
      <PageHeader eyebrow={ui("发布草稿")} title={ui("草稿与发布")}
        back={manageBack && { label: ui("返回题组管理"), onClick: manageBack }}
        actions={headerActions} />
      {!jsonMode && <label className="draft-title-field">{ui("题组标题")}<input className="draft-title-field__input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      </label>}
      {!jsonMode && draft.format === "case-study" && <CaseDraftHeader draft={draft} data={data} />}
      <DraftPartLine targets={targets} />
      {priorCaseTarget && <p className="muted">{ui("原目标题组是案例分析题组。这份草稿可以另发为新题组。")}</p>}
      <PartTargetChoice targets={targets} value={intoDeck} onChange={setPartTarget} disabled={busy} />
      {deleting && <DeleteDraftDialog draft={draft} data={data} onClose={() => setDeletingId(null)}
        onDeleted={() => { setDeletingId(null); clearRecovery(); setPage("library"); }} />}
      {hold && <Banner tone="info" role="status" id="draft-hold" className="draft-hold" data-draft-hold
        action={canStopWork(work) ? { label: stopLabel(work), disabled: busy, onClick: stopWork } : undefined}>{hold}</Banner>}
      <div className="draft-notices">
        {staleDraft && unsavedDraft && <Banner tone="warning" role="status" title={ui("草稿已在后台更新")}
          action={{ label: ui("载入最新草稿"), onClick: () => openDraft(latestDraft, { skipStash: true }) }}>
          {ui("载入最新草稿可查看修题结果。本页尚未保存的修改会被替换。")}
        </Banner>}
        {missingDraft && <Banner tone="warning" role="status" title={ui("这份草稿已删除或发布")}
          action={{ label: ui("另存为新草稿"), disabled: busy, onClick: saveAsNewDraft }}>
          {ui("当前页面是旧版本，无法继续保存。可以把页面中的内容另存为独立的新草稿，发布前会重新检查。")}
        </Banner>}
        {staleDraft && !unsavedDraft && !updatingDraft && <LoadingState label={ui("正在载入后台修好的题目…")} />}
        {activeReview && <Banner tone="warning" role="status">{ui("原题组还有进行中的学习。请先从侧栏回到题目，完成或结束练习，再发布编辑。")}</Banner>}
        {rejectedCount > 0 && unsavedDraft && !staleDraft && <Banner tone="warning" role="status">{ui("当前有未保存的编辑。先保存；如果改过题目内容，请重新发布检查，再决定是否交给后台修复。")}</Banner>}
        {shortBlock && <Banner tone="warning" role="status" className="draft-shortfall" bodyClassName="draft-shortfall__body" title={ui("有题没能进入草稿")}>
          <ShortfallReasons draft={draft} />
          <OmittedQuestions draft={draft} />
        </Banner>}
        {(() => {
          const visionNotice = visionBannerCopy(draft.editorial?.vision);
          return visionNotice ? <Banner tone="warning" role="status" data-draft-vision>{visionNotice}</Banner> : null;
        })()}
      </div>
      {!updatingDraft && (rejectedCount > 0 || qualityErrorCount > 0) && (
        <InlineMessage tone="warning" boxed className="draft-blocker-summary"
          action={flaggedIndices.length > 0
            ? { label: ui("定位待处理题"), onClick: jumpToNextFlagged }
            : { label: ui("查看详情"), onClick: () => openDetails() }}>
          {[
            rejectedCount > 0
              ? (retryPublishCount > 0
                ? uiFormat("{0} 道题待处理 · {1} 道待重新检查发布", [rejectedCount, retryPublishCount])
                : uiFormat("{0} 道题待处理", [rejectedCount]))
              : "",
            qualityErrorCount > 0 ? uiFormat("{0} 项题目问题", [qualityErrorCount]) : "",
          ].filter(Boolean).join(" · ")}
        </InlineMessage>
      )}
      <DraftCoverage draft={draft} view={covered.view} jobs={data.jobs} held={staleDraft} unsaved={unsavedDraft} work={work} modelReady={modelReadiness(data).ready}
        saveThen={saveThen} onTopUp={topUp} onOpenSource={openSourceAt} />
      {!jsonMode && <div className="draft-edit-heading">
        <div><h2>{ui("题目")}</h2><span>{uiFormat("{0} 题 · 按需展开编辑", [draft.cards.length])}</span></div>
        <details className="draft-advanced" data-tour="draft-advanced">
          <summary>{ui("高级编辑")}</summary>
          <Button className="draft-advanced__action" onClick={toggleJsonMode}>{ui("JSON 编辑")}</Button>
        </details>
      </div>}
      {jsonMode ? (
        <textarea
          className="json-editor"
          aria-label={ui("题组 JSON")}
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
        />
      ) : (
        <>
          <ChunkedRows items={draft.cards} chunk={DRAFT_CHUNK} resetKey={draft.id} reveal={revealCard} anchors={{ "draft-similar": draft.cards.findIndex((card) => similar.get(card.id)) }} render={(q, i) => (
            <Panel as="details" className="draft-card" data-draft-index={i} key={q.id} {...(i === 0 ? { "data-tour": "draft-question" } : {})}>
              {/* One row layout for every question (#670): the number, the question (two lines at most, whole when the row is open) and, at the end, the kind and what is not as it should be. */}
              <summary className="draft-card__row">
                <span className="draft-card__no">{formatNumber(i + 1, { minimumIntegerDigits: 2 })}</span>
                {/* The near-duplicate notice (#890) leads the question, inside its two lines: however many tags the row has, it adds no height. */}
                <span className="draft-card__prompt">
                  <SimilarTag match={similar.get(q.id)} />
                  {plainStem(q.prompt) || <span className="draft-card__placeholder">{ui("问题尚未填写")}</span>}
                </span>
                <span className="draft-card__tags">
                  {cardIssues.has(i) && <small className="draft-card__flag">{ui("待处理")}</small>}
                  <small>{kinds[q.kind]}</small>
                  {!cardMatchesReview(draft.editorial?.reviewedCards?.[q.id], q) &&
                    <small className="draft-card__meta-muted">{ui("未自动审阅")}</small>}
                  {selfCitedCardCount([q], data.sources) > 0 && <small>{ui("仅有导入题目引用")}</small>}
                  {aiDraftedCitedCardCount([q], data.sources) > 0 && <small>{ui("AI 撰写 · 未核对")}</small>}
                  {experimentalShown(data) && <JevCardBadge signal={draft.editorial?.jev?.signals?.[q.id]} />}
                  {experimentalShown(data) && draft.editorial?.jevDecided?.cards?.[q.id] && <JevDecidedBadge />}
                </span>
              </summary>
              {/* Why this question is flagged, first thing in it; a sent-back one leads to the box with 交给后台修题 in 生成详情 (the one place that starts the repair). */}
              {cardIssues.get(i)?.length > 0 && <InlineMessage tone="warning" className="draft-card__issues"
                action={rejectedIssues[q.id] ? { label: ui("查看修题办法"), onClick: () => openDetails(".draft-rejected") } : undefined}>
                {cardIssues.get(i).join(ui("；"))}
              </InlineMessage>}
              <SimilarDetail match={similar.get(q.id)} />
              {experimentalShown(data) && <JevCardSignals signal={draft.editorial?.jev?.signals?.[q.id]} threshold={draft.editorial?.jev?.threshold} />}
              <label>{q.kind === "task" ? ui("任务说明") : ui("问题")}<textarea
                  rows={3}
                  value={q.prompt}
                  onChange={(e) =>
                    patchCard(i, "prompt", e.target.value)
                  }
                />
              </label>
              {science.localImages && <LocalImagePicker key={JSON.stringify([data.root, draft.id, q.id, 'prompt'])} disabled={busy} onInsert={markdown => appendImage(q.id, 'prompt', markdown)} />}
              {[
                "answer",
                "explanation",
                ...((q.kind === "open" || q.kind === "task") && !q.rubricCriteria ? ["rubric"] : []),
              ].map((key) => (
                <React.Fragment key={key}><label>
                  {
                    {
                      answer: q.kind === "task" ? ui("参考实现") : ui("答案"),
                      explanation: ui("讲解"),
                      rubric: q.kind === "task" ? ui("验收标准") : ui("评分标准"),
                    }[key]
                  }
                  <textarea
                    rows={2}
                    value={q[key] || ""}
                    onChange={(e) =>
                      patchCard(i, key, e.target.value)
                    }
                  />
                </label>
                {science.localImages && ['answer', 'explanation'].includes(key) && <LocalImagePicker key={JSON.stringify([data.root, draft.id, q.id, key])} disabled={busy} onInsert={markdown => appendImage(q.id, key, markdown)} />}
                </React.Fragment>
              ))}
              {q.rubricCriteria && <CriteriaEditor criteria={q.rubricCriteria} variant={q.kind === "task" ? "task" : "rubric"} onChange={(criteria) => {
                // Case questions (WP12): marks follow the criteria; the plain rubric text is rewritten for older readers.
                patchCard(i, "rubricCriteria", criteria);
                patchCard(i, "marks", criteria.reduce((sum, criterion) => sum + (Number(criterion.marks) || 0), 0));
                patchCard(i, "rubric", renderRubric(criteria, draft.case?.language));
              }} />}
              {q.options?.map((o, oi) => (
                <div className="edit-option" key={o.id}>
                  <div className="edit-option__head">
                    <label className="inline">
                      <input
                        className="edit-option__choice"
                        type={oneAnswer(q.kind) ? "radio" : "checkbox"}
                        name={oneAnswer(q.kind) ? `correct-${q.id}` : undefined}
                        checked={o.correct}
                        onChange={(e) =>
                          patchCard(
                            i,
                            "options",
                            q.options.map((x, j) =>
                              ({ ...x, correct: oneAnswer(q.kind)
                                ? j === oi : j === oi ? e.target.checked : x.correct }),
                            ),
                          )
                        }
                      />{fixedOptionLabel(q, o) ? uiFormat("正确答案是「{0}」", [fixedOptionLabel(q, o)]) : ui("正确选项")}</label>
                    {!fixedOptionsOf(q.kind) && <Button variant="quiet" size="sm" className="edit-option__remove"
                      onClick={() => patchCard(i, "options", q.options.filter((_, index) => index !== oi))}>{ui("删除这个选项")}</Button>}
                  </div>
                  {/* A 判断题's two options are fixed (对 / 错): only their explanations are written. */}
                  {!fixedOptionLabel(q, o) && <input
                    className="edit-option__field"
                    aria-label={uiFormat("选项 {0}", [o.id])}
                    placeholder={ui("选项内容")}
                    value={o.text}
                    onChange={(e) =>
                      patchCard(
                        i,
                        "options",
                        q.options.map((x, j) =>
                          j === oi
                            ? { ...x, text: e.target.value }
                            : x,
                        ),
                      )
                    }
                  />}
                  <textarea
                    rows={2}
                    className="edit-option__field"
                    aria-label={uiFormat("选项解析 {0}", [o.id])}
                    placeholder={ui("选项解析（可选）")}
                    value={o.explanation}
                    onChange={(e) =>
                      patchCard(
                        i,
                        "options",
                        q.options.map((x, j) =>
                          j === oi
                            ? { ...x, explanation: e.target.value }
                            : x,
                        ),
                      )
                    }
                  />
                </div>
              ))}
              {hasOptions(q.kind) && !fixedOptionsOf(q.kind) && <Button icon="plus"
                disabled={(q.options?.length || 0) >= kindOf(q.kind).options.max}
                onClick={() => patchCard(i, "options", [...(q.options || []),
                  { id: crypto.randomUUID(), text: "", correct: false, explanation: "" }])}>{uiFormat("添加选项（{0}/6）", [q.options?.length || 0])}
              </Button>}
              <details className="draft-more-fields">
                <summary>{ui("更多字段")}</summary>
                <div className="sh-field-pair">
                  <Field width="full" label={ui("主题")}>
                    <TextInput value={q.topic} onChange={event => patchCard(i, "topic", event.target.value)} />
                  </Field>
                  <Field width="full" label={ui("学习目标")}>
                    <TextInput value={q.objective} onChange={event => patchCard(i, "objective", event.target.value)} />
                  </Field>
                </div>
                {["hint", "misconception"].map((key) => (
                  <label key={key}>
                    {key === "hint" ? ui("提示") : ui("易错点")}
                    <textarea
                      rows={2}
                      value={q[key] || ""}
                      onChange={(e) =>
                        patchCard(i, key, e.target.value)
                      }
                    />
                  </label>
                ))}
                <div className="citations">
                  {q.citations?.map((c, j) => (
                    <div className="draft-citation-item" key={j}>
                      <label>{ui("引用来源")}<Select
                          value={c.sourceId}
                          onChange={(sourceId) =>
                            patchCard(
                              i,
                              "citations",
                              q.citations.map((citation, index) =>
                                index === j
                                  ? {
                                      ...citation,
                                      sourceId,
                                      quote: "",
                                    }
                                  : citation,
                              ),
                            )
                          }
                          options={data.sources.map((source) => ({ value: source.id, label: source.title }))}
                        />
                      </label>
                      <label>{ui("逐字原文引用")}<textarea
                          value={c.quote}
                          onChange={(e) =>
                            patchCard(
                              i,
                              "citations",
                              q.citations.map((citation, index) =>
                                index === j
                                  ? {
                                      ...citation,
                                      quote: e.target.value,
                                    }
                                  : citation,
                              ),
                            )
                          }
                          placeholder={ui("从原文复制能支持答案的段落")}
                        />
                      </label>
                      <div className="draft-citation-item__actions">
                        <Button
                          className="draft-citation-preview sh-btn--lines"
                          iconEnd="arrow-right"
                          onClick={() =>
                            setModal({
                              type: "source",
                              source: data.sources.find(
                                (s) => s.id === c.sourceId,
                              ),
                              quote: c.quote,
                            })
                          }
                        >
                          <span className="draft-citation-text">
                            <span>
                              {data.sources.find((s) => s.id === c.sourceId)
                                ?.title || ui("原文")}
                            </span>
                            {c.quote && <span className="draft-citation-quote">{c.quote}</span>}
                          </span>
                        </Button>
                        <Button variant="quiet" size="sm" className="draft-citation__remove"
                          onClick={() => patchCard(i, "citations", q.citations.filter((_, index) => index !== j))}>{ui("删除这条引用")}</Button>
                      </div>
                    </div>
                  ))}
                  <Button icon="plus" size="sm" disabled={!data.sources.length}
                    onClick={() => patchCard(i, "citations", [...(q.citations || []),
                      { sourceId: data.sources[0].id, quote: "" }])}>{ui("添加原文引用")}</Button>
                </div>
              </details>
              <Button
                variant="quiet"
                size="sm"
                className="draft-remove-card"
                disabled={draft.cards.length <= 1}
                onClick={() =>
                  setDraft({
                    ...draft,
                    cards: draft.cards.filter(
                      (_, index) => index !== i,
                    ),
                  })
                }
              >{ui("从草稿移除此题")}</Button>
            </Panel>
          )} />
          <Button
            icon="plus" disabled={draft.cards.length >= 100}
            onClick={() => {
              setDrawnTo({ id: draft.id, index: draft.cards.length });
              setDraft({
                ...draft,
                cards: [...draft.cards, blankCard()],
              });
            }}
          >{ui("添加闪卡")}</Button>
        </>
      )}
      <details ref={detailsRef} className="draft-generation-details">
        <summary>{draft.editorial?.failures?.length ? uiFormat("生成详情 · {0} 条生成记录", [draft.editorial.failures.length]) : ui("生成详情")}</summary>
      {/* How the rounds were split is a detail of the run, not a second line under the coverage (#663). */}
      {liveView?.coverage?.spec && planLine(liveView.coverage.spec) && <Hint data-coverage-plan>{planLine(liveView.coverage.spec)}</Hint>}
      {draft.editorial && (
        <>
          {draft.editorial.summary && <Disclosure className="editorial-summary" summary={ui("生成审阅摘要 · 点击展开")}>
            <p>{draft.editorial.summary}</p>
          </Disclosure>}
          {(() => {
            const visionSummary = visionEnrichedSummary(draft.editorial.vision);
            return visionSummary ? <Hint data-vision-enriched>{visionSummary}</Hint> : null;
          })()}
          {experimentalShown(data) && <JevDecidedNote decided={draft.editorial.jevDecided} />}
          {draft.editorial.repairTried > 0 && <Hint data-repair-yield>{uiFormat("修复后保留 {0} 题 · 丢弃 {1} 题（其中 {2} 题修复后仍未通过，原因见「没进入草稿的题」）",
            [draft.editorial.repairedInRun || 0, (draft.editorial.omitted || []).length, draft.editorial.repairTried - (draft.editorial.repairedInRun || 0)])}</Hint>}
          {draft.editorial.suggestions?.length > 0 && <Disclosure className="review-suggestions" summary={uiFormat("审阅建议（已记录，不影响通过）· {0}", [draft.editorial.suggestions.length])}>
            <ul>{draft.editorial.suggestions.map((item, index) => <li key={index}>{item.applied ? `${ui("已采纳")} · ` : ""}{item.text}</li>)}</ul>
          </Disclosure>}
          <Hint>
            {[reviewStatus
              ? uiFormat("{0} / {1} 题与上次模型审阅时一致。", [reviewStatus.unchanged, reviewStatus.total])
              : ui("这份草稿没有可核对的逐题审阅版本。"),
            needsReview > 0 ? uiFormat("{0} 题未经过模型审阅。", [needsReview]) : ""].filter(Boolean).join(" ")}
          </Hint>
          {rulesChanged && <Banner tone="info" role="status" data-course-rules-changed="">{ui("这门课的出题守则在这份草稿审阅之后改过，原来的审阅不再算数：「发布并开始练」会把这些题记为未自动审阅；经审阅的发布会按现在的守则重新审阅。")}</Banner>}
        </>
      )}
      {!draft.editorial && <Banner tone="info" role="status">{ui("这份草稿尚未经过模型审阅。直接发布会保留未审阅标记。")}</Banner>}
      {selfCited > 0 && <Banner tone="warning" role="status">
        {uiFormat("{0} 道题只引用了导入的题目自身。模型可以检查题目是否自洽，但无法据此独立核实答案；如需事实依据，请把引用换成原始资料。", [selfCited])}</Banner>}
      {draft.editorial?.requested && !draft.editorial?.repairOfDeckId && !draft.editorial?.partialEdit && (draft.editorial.generated ?? draft.cards.length) <= draft.editorial.requested && <p>{uiFormat("本次生成通过检查 {0} / {1} 题；当前草稿 {2} 题。", [draft.editorial.generated ?? draft.cards.length, draft.editorial.requested, draft.cards.length])}</p>}
      {incomplete && <Banner tone="warning" role="status">
        {uiFormat("{0}：已完成 {1} / {2} 批。当前草稿只包含已保存的题目；其余批次尚未完成检查。", [generating ? ui("仍在生成") : ui("本次生成已中断"), draft.editorial.completedParts, draft.editorial.parts])}</Banner>}
      {audits.map((audit, i) => <Disclosure key={i} summary={uiFormat("质量自查记录 · 第 {0} 批 · 主动改写 {1} 项", [audit.part || i + 1, audit.changes.length])}>
        <p className="muted">{uiFormat("已规划 {0} 个考点；独立验收逐题检查自足性、泄题风险、选项质量、学习价值和证据支持。这是生成时的检查记录。", [audit.targets.length])}</p>
        <ul>{audit.changes.filter((change) => typeof change?.summary === "string").map((change, index) => <li key={index}>{change.summary}</li>)}</ul>
        <ul>{audit.checks.filter((check) => typeof check?.explanation === "string").map((check, index) => <li key={index}>{check.explanation}</li>)}</ul>
      </Disclosure>)}
      {failureLines.length > 0 && <Banner tone="warning" title={ui("部分题目未生成成功，合格题目已保留")}>
        <Disclosure summary={ui("查看记录")}><ul>{failureLines.map((line, i) => <li key={i}>{line}</li>)}</ul></Disclosure>
      </Banner>}
      {!shortBlock && <OmittedQuestions draft={draft} />}
      {rejectedCount > 0 && <Banner tone="warning" role="status" className="draft-rejected"
        title={retryPublishCount > 0 ? uiFormat("{0} 道题待处理 · {1} 道待重新检查发布", [rejectedCount, retryPublishCount]) : uiFormat("{0} 道题待处理", [rejectedCount])}>
        <p>{[draft.editorial?.partialEdit
          ? ui("通过检查的修改已更新到原题组；未通过的修改留在草稿。原有题目仍按旧内容供学习，新加的题尚未发布。")
          : draft.editorial?.repairOfDeckId
            ? ui("先前通过检查的题目已发布；当前草稿中的题目尚未发布。")
            : ui("当前草稿中的题目尚未发布。"),
        retryPublishCount > 0 && uiFormat("可点击「{0}」重新检查其余题目。", [publicationLabel]),
        ui("待处理题目可自行修改，或选择交给后台修题。")].filter(Boolean).join(" ")}</p>
        {publishedDeck && <p>{uiFormat("已发布题组「{0}」现有 {1} 题。", [publishedDeck.title, publishedDeck.count])}{" "}
          <Button iconEnd="arrow-right" variant="link" size="sm" lock={busy} onClick={() => onOpenPublished(publishedDeck.id)}>{ui("查看已发布题组")}</Button>
        </p>}
        <Disclosure summary={ui("查看待处理问题")}>
          <ul>{rejectedCards.map((card) =>
            <li key={card.id}><strong>{card.prompt || ui("问题尚未填写")}</strong>：{rejectedIssues[card.id]
              .map((issue) => readableQualityIssue(issue).replace(/^第 \d+ 题：/, "")).join("；")}</li>)}</ul>
        </Disclosure>
        {missingRepairEvidence > 0 && <p>
          {uiFormat("{0} 题没有可定位的资料。请先在题目中添加引用来源；{1}", [missingRepairEvidence, repairableCount > 0 ? uiFormat("后台仍可先处理其余 {0} 题。", [repairableCount]) : ui("补充后才能启动后台修题。")])}
        </p>}
        <div className="draft-banner__actions">
          <Button size="sm" disabled={repairRunning || staleDraft || unsavedDraft || !data.modelReady || !repairableCount} lock={busy}
            title={unsavedDraft ? ui("先保存草稿") : !data.modelReady ? ui("先在设置中选择模型") : !repairableCount ? ui("先给待处理题目添加引用来源") : ui("后台逐题修复并独立复审")}
            onClick={() => act("draft.repair", { id: draft.id, draftVersion: draft.draftVersion },
              () => toast.success(ui("后台修题已启动；完成后可回来发布通过的题目。")))}>
            {repairRunning ? ui("后台修题中…") : ui("交给后台修题")}
          </Button>
          {repairJob && <Button size="sm" variant="quiet" disabled={repairJob.status === JOB_STATUS.CANCELLING} lock={busy}
            onClick={() => act("job.cancel", { jobId: repairJob.id },
              () => toast.success(ui("正在停止后台修题；已修好的题目会保留在草稿中。")))}>
            {repairJob.status === JOB_STATUS.CANCELLING ? ui("正在停止修题…") : ui("停止修题，保留草稿")}
          </Button>}
        </div>
      </Banner>}
      {previousLines.length > 0 && <Banner tone="warning" title={ui("之前未完成的批次")}>
        <Disclosure summary={ui("查看记录")}><ul>{previousLines.map((line, i) => <li key={i}>{line}</li>)}</ul></Disclosure>
      </Banner>}
      {draft.editorial?.coverage && <Disclosure summary={coverageCount
        ? uiFormat("逐份资料出题记录 · 已引用 {0} / {1} 页", liveCited ?? [draft.editorial.coverage.cited, draft.editorial.coverage.selected])
        : uiFormat("逐份资料出题记录 · 已引用 {0} / {1} 份", liveCited ?? [draft.editorial.coverage.cited, draft.editorial.coverage.selected])}>
        <p className="muted">{ui("“规划”是模型选出的考点次数，“通过”是最终引用该资料的合格题数；即使有题，也不代表整页或全部知识点都已覆盖。")}</p>
        {coveredSources.length > 0 && <ul className="coverage-documents">{coverageDocuments.filter((group) => group.covered > 0).map((group) => <li key={group.key}>
          {group.rows[0].page === null
            ? uiFormat("{0}：规划 {1} 个考点，通过 {2} 题", [group.title, group.planned, group.accepted])
            : <><strong>{group.title}</strong><ul>{group.rows.filter((row) => row.accepted > 0).map((row) => <li key={row.id}>
              {uiFormat("第 {0} 页：规划 {1} 个考点，通过 {2} 题", [row.page, row.planned, row.accepted])}</li>)}</ul></>}
        </li>)}</ul>}
        {uncoveredCount > 0 && <Disclosure summary={coverageCount ? uiFormat("{0} 页本次没有合格题 · 查看清单", [uncoveredCount]) : uiFormat("{0} 份资料本次没有合格题 · 查看清单", [uncoveredCount])}>
          <ul className="coverage-documents">{uncoveredPages.map((group) => <li key={group.key}>
            {group.rows[0].page === null
              ? <>{group.title}{group.planned ? uiFormat("：规划 {0} 个考点", [group.planned]) : ""}</>
              : <><strong>{group.title}</strong>{" · "}{uiFormat("页码：{0}", [group.rows.map((row) => row.page).join(ui("、"))])}</>}
          </li>)}</ul>
        </Disclosure>}
      </Disclosure>}
      {draft.quality?.warnings?.map((w, i) => <Banner tone="warning" key={i}>{w}</Banner>)}
      {draft.quality?.errors?.length > 0 && <Banner tone="warning" title={uiFormat("{0} 项题目问题", [draft.quality.errors.length])}>
        <Disclosure summary={ui("查看详情")}>
          <ul>{draft.quality.errors.map((issue, index) => <li key={index}>{readableQualityIssue(issue)}</li>)}</ul>
        </Disclosure>
      </Banner>}
      </details>
      {checking && checking.id === draft.id && checking.root === data.root &&
        <DraftCheckDialog draft={draft} checked={checking} modelReady={modelReadiness(data).ready}
          stale={staleDraft || missingDraft || updatingDraft || unsavedDraft || draft.draftVersion !== checking.draftVersion ||
            intoDeck !== checking.intoDeck || data.revision !== checking.revision}
          onClose={() => setChecking(null)} onQueued={jobId => { setChecking(null); onOpenTask(jobId); }} />}
      <DraftBar status={<>{uiRich("当前草稿 {0} 题", <strong>{draft.cards.length}</strong>)}{unsavedDraft && <><span aria-hidden="true"> · </span><span>{ui("有未保存修改")}</span></>}{hold && <><span aria-hidden="true"> · </span><span>{ui("后台任务结束后可以保存或发布")}</span></>}</>} unsaved={unsavedDraft || !!hold} publishLabel={publicationLabel} saveDisabled={updatingDraft || staleDraft || missingDraft} deleteDisabled={missingDraft}
        publishDisabled={updatingDraft || staleDraft || missingDraft || activeReview} publishTitle={activeReview ? ui("先完成或结束原题组的学习") : undefined} describedBy={hold ? "draft-hold" : undefined}
        checkDisabled={!draft.draftVersion || unsavedDraft || staleDraft || missingDraft || updatingDraft}
        onCheck={() => setChecking({ root: data.root, revision: data.revision, id: draft.id, draftVersion: draft.draftVersion, intoDeck })}
        onDelete={() => setDeletingId(draft.id)}
        onSave={saveDraft}
        onPublish={async () => {
          let d;
          try {
            d = jsonMode ? parseDraft(draftText) : draft;
          } catch (e) {
            toast.error(uiFormat("JSON 格式不正确：{0}", [e.message]));
            return;
          }
          // The same quick publication as 发布并开始练 on the finished card of a run (ui/app/use-drafts.js).
          await publishAndPractice({ call, act, toast, draft: d, intoDeck, openDraft, clearRecovery, enterRun: onStartPublished, setPage, practice: data?.settings?.practice });
        }} />
    </section>
  );
}
