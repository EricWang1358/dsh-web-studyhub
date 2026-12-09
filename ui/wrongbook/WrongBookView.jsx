import { ui, uiFormat, errorMessage, getUiLanguage } from "../i18n.js";
import React, { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import css from "../views.css";
import wrongCss from "../wrongbook.css";
import overlayCss from "../components/overlays.css";
import { useInjectCss } from "../shared.js";
import EmptyStudyActions from "../EmptyStudyActions.jsx";
import { RubricSkills, rubricSkills } from "../CaseResult.jsx";
import PageScope, { decksInCourse, scopedAttemptsOf } from '../PageScope.jsx';
import { Banner, Button, ChunkedRows, DisclosureToggle, foldLabel, EmptyState, ErrorState, Icon, InlineMessage, LoadingState, PageHeader, SegmentedControl, Tooltip } from '../components/index.js';
import { scrollToAnchor } from '../tour/anchor.js';
import { hasChatHost } from '../hand-off/use-hand-off.js';
import { leechLimits } from '../../lib/contracts/store-contract.js';
import ModelSetupGate from '../ModelSetupGate.jsx';
import { modelReadiness } from '../generation-status.js';
import { buildWrongbookClinic } from '../wrongbook-clinic.js';
import { FILTER_MIN, NO_FILTER, PRACTICE_SCOPE_CAP, RECS_PREVIEW, VARIANT_BATCH_CAP, capPracticeScope, deckChoices, filterActive, filterRows, groupRows, groupSummaryText, leechCount, practiceCappedText, readGroupBy, readOpenGroups, readSortBy, retrainOptions, saveGroupBy, saveSortBy, sortGroupRows, rescueGate, rowsAwaitingDetail, saveOpenGroups, scopedFilter, shortDeckNames, statusCounts, variantState } from '../wrongbook-model.js';
import { useStudy } from '../study-context.jsx';
import { formatDateTime, joinMeta } from "../format.js";
import { openCompanionTarget, resolveCompanionTarget } from "../companions/companion-ref.js";
import LazyWrongBookClearStamp from "../seal-press/LazyWrongBookClearStamp.jsx";
import { FoldButton, generateTip, tip } from './WrongBookControls.jsx';
import { RecRow, RecommendationStatus, WeaknessBar, WrongBookClinic, wrongBookHeadline } from './WrongBookDiagnostics.jsx';
import { Row, resolveCardSourceTarget } from './WrongBookRow.jsx';
import WrongBookToolbar from './WrongBookToolbar.jsx';
import { PAGE_SIZE } from './wrongbook-data.js';
import { onRowsKeyDown } from './wrongbook-keys.js';

const refOf = ({ deckId, cardId }) => ({ deckId, cardId });
/* 错题与待巩固。数据来自 call("wrongbook")；默认按题组看（每组先折叠，只露出标题行），也可按主题合并跨题组的同类错题；
   筛选栏按题组、状态、文字缩小列表，生成变式只处理筛选后看得见的题。「为你推荐」是题库里已有的相似题（不调用模型）；「生成变式」
   通过陪学的备题队列为错题写新题（需要同意和可用模型）。练习都交给主会话：
   onPractice(scope) 用 review.start {mode:"path", scope}，变式用 coach.practice。
   WrongBookView 只负责展示，便于单独渲染测试。 */

export function WrongBookView({
  data, course, onCourse, showInactive, onShowInactive, items, counts, skills, view = "weak", onView, viewCounts, loading, err, page = 0, pageSize = PAGE_SIZE, hasMore, onReload, onPage,
  recs, recsLoading = false, coach, details = {}, onLoadDetail, onPractice, onPracticePrepared, onPracticeRecheck, onGenerate, onOpenSettings, onSettings,
  onLibrary, onCreate, onSources, onOpenBook, onRescue, onStartExperiment, onStartClusterExperiment, onOpenConfusable, experimentJobs = null, onNotify, onToggleClinic = null, arrival, openKey, initial = {}, filterMin = FILTER_MIN,
}) {
  const { busy, call, openModal, host } = useStudy();
  const canChat = hasChatHost(host);
  useInjectCss(css, "study-views");
  useInjectCss(wrongCss, "study-wrongbook");
  // The distribution's tooltip is the shared point tooltip surface (.sh-tooltip--point, ui/components/overlays.css).
  useInjectCss(overlayCss, "study-overlays");
  // 待巩固 is the page; 已订正 is its history. The switch shows both counts and is only offered once there is a history; while the history is open it
  // stays (even at 0) so the learner can always come back.
  const isRecheck = view === "recheck";
  const isHistory = view !== "weak";
  const historyCount = viewCounts?.history ?? 0;
  const recheckCount = viewCounts?.recheck ?? 0;
  const recheckReady = viewCounts?.recheckReady ?? 0;
  const weakCount = viewCounts?.weak ?? counts.total;
  const showViews = typeof onView === "function" && (historyCount > 0 || isHistory);
  const [groupBy, setGroupBy] = useState(() => initial.groupBy || readGroupBy());
  const chooseGroupBy = (value) => { setGroupBy(value); saveGroupBy(value); };
  const [sortBy, setSortBy] = useState(() => initial.sortBy || readSortBy());
  const chooseSortBy = (value) => { setSortBy(value); saveSortBy(value); };
  const [expanded, setExpanded] = useState(() => new Set(initial.expanded || []));
  // A row that stays open across a reload (刷新 drops what was read) asks for its detail again; the page asks each card once per list load, so this never loops.
  useEffect(() => {
    for (const ref of rowsAwaitingDetail(items || [], expanded, details)) onLoadDetail?.(ref);
  }, [items, details, expanded, onLoadDetail]);
  // The filter is part of the page: refreshes keep it, another course scope starts clean (scopedFilter).
  const scopeKey = JSON.stringify([course, !!showInactive]);
  const [filterState, setFilterState] = useState(() => ({ scope: scopeKey, filter: { ...NO_FILTER, ...initial.filter } }));
  const filter = scopedFilter(filterState, scopeKey);
  const applied = useDeferredValue(filter);
  const patchFilter = (patch) => setFilterState({ scope: scopeKey, filter: { ...filter, ...patch } });
  const clearFilter = () => setFilterState({ scope: scopeKey, filter: NO_FILTER });
  // Folded groups are keyed by their id (deck or topic), so a refresh or a switch of grouping never closes what the learner opened; the set lasts for the tab.
  const [openGroups, setOpenGroups] = useState(() => (initial.groups === 'all'
    ? new Set(groupRows(filterRows(items || [], { ...NO_FILTER, ...initial.filter }), groupBy, data?.decks).map((group) => group.key))
    : Array.isArray(initial.groups) ? new Set(initial.groups) : readOpenGroups(openKey)));
  useEffect(() => { saveOpenGroups(openKey, openGroups); }, [openKey, openGroups]);
  const [recsAll, setRecsAll] = useState(!!initial.recsAll);
  const [recsOpen, setRecsOpen] = useState(!!initial.recsOpen || !!initial.recsAll);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(Boolean(initial.diagnosticsOpen || initial.recsOpen || initial.recsAll));
  const [recOpen, setRecOpen] = useState(() => new Set());
  const [choice, setChoice] = useState(initial.retrain || null);
  const [ask, setAsk] = useState(initial.askConsent ? { cards: [] } : null);
  const [rescuePrompt, setRescuePrompt] = useState(initial.rescuePrompt || null);
  const [rescuingCard, setRescuingCard] = useState(null);
  const [pending, setPending] = useState(() => new Set());
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState(null);
  const consentRef = useRef(null);

  const rows = useMemo(() => items || [], [items]);
  const total = rows.length;
  const recItems = useMemo(() => recs?.items || [], [recs]);
  const localDecks = useMemo(() => decksInCourse(data, course, showInactive), [data, course, showInactive]);
  const scopedAttempts = useMemo(() => scopedAttemptsOf(data, course, localDecks), [data, course, localDecks]);
  const scopedCaseDecks = useMemo(() => localDecks.filter((deck) => deck.format === "case-study" && deck.available !== 0), [localDecks]);
  const shortName = useMemo(() => shortDeckNames(rows, data?.decks), [rows, data?.decks]);
  const shown = useMemo(() => filterRows(rows, applied), [rows, applied]);
  const wrongCounts = useMemo(() => {
    if (!Array.isArray(data?.attempts) || !data.attempts.length) return null;
    const map = new Map();
    for (const attempt of data.attempts) {
      if (!attempt || attempt.retry || !(attempt.grade < 3)) continue;
      const key = `${attempt.deckId}\0${attempt.quiz_id}`;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [data?.attempts]);
  const groups = useMemo(
    () => sortGroupRows(groupRows(shown, groupBy, data?.decks), sortBy, { decks: data?.decks, wrongCounts }),
    [shown, groupBy, data?.decks, sortBy, wrongCounts]
  );
  const deckById = useMemo(() => new Map((data?.decks || []).map((deck) => [deck.id, deck])), [data?.decks]);
  const cardByRef = useMemo(() => {
    const map = new Map();
    for (const deck of data?.decks || []) {
      if (!deck?.id || !Array.isArray(deck.cards)) continue;
      for (const card of deck.cards) {
        if (card?.id) map.set(`${deck.id}\0${card.id}`, card);
      }
    }
    return map;
  }, [data?.decks]);
  const sourceById = useMemo(() => new Map((data?.sources || []).map((src) => [src.id, src])), [data?.sources]);
  const rowByCardId = useMemo(() => new Map(rows.map((row) => [row.cardId, row])), [rows]);
  const courseOfDeck = useMemo(() => new Map((data?.decks || []).map((deck) => [deck.id, deck.course ?? deck.folder ?? ''])), [data?.decks]);
  const resolveSourceForRow = useCallback(
    (item) => resolveCardSourceTarget(item, { deckById, cardByRef, sourceById, sources: data?.sources }),
    [deckById, cardByRef, sourceById, data?.sources],
  );
  const resolveCompanionForRow = useCallback((item) => {
    if (!item) return null;
    const card = cardByRef.get(`${item.deckId}\0${item.cardId}`) || item;
    return resolveCompanionTarget({
      card,
      courses: data?.courses,
      sources: data?.sources,
      fallbackCourse: courseOfDeck.get(item.deckId) || '',
    });
  }, [cardByRef, data?.courses, data?.sources, courseOfDeck]);
  const expandedTargets = useMemo(() => {
    const sourcesMap = new Map();
    const companionsMap = new Map();
    if (!expanded.size) return { sources: sourcesMap, companions: companionsMap };
    for (const cardId of expanded) {
      const item = rowByCardId.get(cardId);
      if (!item) continue;
      const src = resolveSourceForRow(item);
      if (src) sourcesMap.set(cardId, src);
      const comp = resolveCompanionForRow(item);
      if (comp) companionsMap.set(cardId, comp);
    }
    return { sources: sourcesMap, companions: companionsMap };
  }, [expanded, rowByCardId, resolveSourceForRow, resolveCompanionForRow]);
  const choices = useMemo(() => deckChoices(rows, data?.decks), [rows, data?.decks]);
  const filtering = filterActive(applied);
  const kindsHere = useMemo(() => statusCounts(rows), [rows]);
  const kindsShown = useMemo(() => statusCounts(filterRows(rows, { ...applied, status: 'all' })), [rows, applied]);
  // 顽固题 (lib/leech.js): the thresholds are the learner's own (设置 › 练习与复习节奏); how many of the rows the other filters leave are one.
  const limits = useMemo(() => leechLimits(data?.settings?.practice), [data?.settings?.practice]);
  const leechShown = useMemo(() => leechCount(filterRows(rows, { ...applied, leech: false, only: null })), [rows, applied]);
  const onlyShown = useMemo(() => (Array.isArray(applied.only) ? filterRows(rows, { ...NO_FILTER, only: applied.only }).length : 0), [rows, applied]);
  // The result page of a round asked to open on exactly its 顽固题 (ui/Review.jsx; the container read the request once): applied when the list of that scope has come, with
  // the groups holding them open, so the rows shown are the ones the line counted. The chip below widens it to every 顽固题.
  const appliedArrival = useRef(null);
  useEffect(() => {
    if (!arrival?.refs || !items || appliedArrival.current === arrival) return;
    appliedArrival.current = arrival;
    const filterNow = { ...NO_FILTER, only: arrival.refs };
    setFilterState({ scope: scopeKey, filter: filterNow });
    setOpenGroups((previous) => new Set([...previous, ...groupRows(filterRows(items, filterNow), groupBy, data?.decks).map((group) => group.key)]));
  }, [arrival, items, scopeKey, groupBy, data?.decks]);
  const hasCoach = !!coach;
  const hasModelField = data?.model !== undefined || data?.modelReady !== undefined;
  const generationModelReady = hasModelField ? modelReadiness(data).ready : true;
  const modelReady = generationModelReady && (!hasCoach || !!coach.enabled);
  const openModel = onOpenSettings || (onSettings ? () => onSettings("settings-model") : undefined);
  const openProfileSettings = onSettings ? () => onSettings("settings-profile") : undefined;
  const activeRescuePrompt = rescuePrompt
    && !(rescuePrompt.type === "rescue-handoff" && generationModelReady)
    && !(rescuePrompt.type === "no-model" && (rescuePrompt.kind === "experiment" ? generationModelReady : modelReady))
    && !(rescuePrompt.type === "consent" && coach?.consent === true)
    ? rescuePrompt
    : null;
  const activeExperimentJobs = experimentJobs || initial.experimentJobs || {};
  const gated = hasCoach && !coach.enabled;
  const canGenerate = hasCoach && coach.enabled && !!onGenerate;
  const rowIds = new Set(rows.map((row) => row.cardId));
  const readyHere = (coach?.readyCards || []).filter((variant) => rowIds.has(variant.originCardId));
  const focusedOnly = Array.isArray(applied.only) && applied.only.length > 0 && shown.length > 0;
  const clinicLanes = useMemo(() => {
    if (isHistory || focusedOnly || rows.length < 2) return [];
    const sourceTargetByCard = new Map();
    const companionTargetByCard = new Map();
    const hidTargetByCard = new Map();
    for (const item of rows) {
      const src = resolveSourceForRow(item);
      if (src) sourceTargetByCard.set(item.cardId, src);
      const comp = resolveCompanionForRow(item);
      if (comp) companionTargetByCard.set(item.cardId, comp);
      const card = cardByRef.get(`${item.deckId}\0${item.cardId}`) || null;
      const hid = String(card?.hid || item?.hid || '').trim();
      if (hid) hidTargetByCard.set(item.cardId, { hid, title: String(card?.pointTitle || item?.pointTitle || item?.topic || '').trim() });
    }
    return buildWrongbookClinic({ rows, sourceTargetByCard, companionTargetByCard, hidTargetByCard, wrongCounts });
  }, [isHistory, focusedOnly, rows, resolveSourceForRow, resolveCompanionForRow, cardByRef, wrongCounts]);
  const stateOf = (cardId) => variantState(coach, cardId, pending);
  const eligible = (list) => list.filter((row) => stateOf(row.cardId).kind === "none" || stateOf(row.cardId).kind === "failed");
  const toggle = (set, setter, key) => setter((previous) => {
    const next = new Set(previous);
    next.has(key) ? next.delete(key) : next.add(key);
    return next;
  });

  const { options, fallback } = retrainOptions({ mistakes: total, similar: recItems.length, variants: readyHere.length, paged: !!hasMore });
  // The default practice mode is decided once, from what the learner could see when the area first appeared (#206): recommendations that are found
  // later update the counts and add a note, but never switch the mode under the learner or change the number on the start button.
  const firstDefault = useRef(null);
  if (!total) firstDefault.current = null;
  else if (firstDefault.current === null) firstDefault.current = fallback;
  const wanted = choice ?? firstDefault.current;
  const picked = options.find((option) => option.value === wanted && !option.disabled) ? wanted : fallback;
  const current = options.find((option) => option.value === picked);
  // Why a 重练 choice is disabled, one line each, and what to do about missing variants (#577).
  const unavailable = options.filter((option) => option.disabled).map((option) => uiFormat("「{0}」暂不能选：{1}。",
    [option.label, option.value === "variants" && coach?.preparing ? ui("变式正在生成") : option.reason]));
  if (options.some((option) => option.value === "variants" && option.disabled) && canGenerate && !coach?.preparing) unavailable.push(ui("先为错题生成变式，写好后就能选。"));
  const unavailableTip = unavailable.length ? unavailable.map((line, index) => <React.Fragment key={index}>{index > 0 && <br />}{line}</React.Fragment>) : null;
  const notifyCapped = (count, { group = false } = {}) => {
    const note = practiceCappedText(count, { group });
    if (onNotify) onNotify(note);
    else setMessage({ tone: "info", text: note });
  };
  const afterPracticeStart = (result, count, options) => {
    if (result && typeof result.then === "function") {
      result.then((started) => { if (started) notifyCapped(count, options); }, () => {});
      return;
    }
    if (result !== false) notifyCapped(count, options);
  };
  const practiceScope = (refs, { group = false } = {}) => {
    const { scope, total: count, capped } = capPracticeScope(refs);
    const result = onPractice(scope);
    if (capped) afterPracticeStart(result, count, { group });
  };
  const startRetrain = () => {
    const mistakes = rows.map(refOf);
    if (picked === "similar") practiceScope([...mistakes, ...recItems.map(refOf)]);
    else if (picked === "variants" && onPracticePrepared) {
      const { scope, total: count, capped } = capPracticeScope(mistakes);
      const result = onPracticePrepared({ scope, originCardIds: [...new Set(readyHere.map((variant) => variant.originCardId))] });
      if (capped) afterPracticeStart(result, count, { group: false });
    } else practiceScope(mistakes);
  };

  async function run(cards, consent) {
    const chosen = cards.slice(0, VARIANT_BATCH_CAP).map(refOf);
    if (!chosen.length) return;
    setWorking(true);
    setAsk(null);
    setMessage(null);
    setPending(new Set(chosen.map((card) => card.cardId)));
    try {
      const result = await onGenerate(chosen, { consent });
      setPending(new Set());
      // No answer: the app was already writing something else (one write at a time), or the library changed; nothing was started.
      if (!result) return;
      if (result?.needsConsent) { setAsk({ cards }); return; }
      const queued = result?.queued || 0;
      setMessage(queued
        ? { tone: "success", text: uiFormat("已开始为 {0} 道题生成变式，通常一两分钟；写好后这里会出现「去练」。", [queued])
          + (result.deferred || cards.length > chosen.length ? " " + uiFormat("一次最多 {0} 题，另有 {1} 题等这批写好后再点一次。", [VARIANT_BATCH_CAP, (result.deferred || 0) + Math.max(0, cards.length - chosen.length)]) : "") }
        : { tone: "info", text: ui("这些题已经有变式，或正在生成。") });
    } catch (e) {
      setPending(new Set());
      setMessage({ tone: "error", text: errorMessage(e) });
    } finally {
      setWorking(false);
    }
  }
  const generate = (cards) => {
    if (!cards.length || working) return;
    if (coach?.consent !== true) {
      setAsk({ cards });
      requestAnimationFrame?.(() => consentRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }));
      return;
    }
    run(cards, false);
  };

  const openRow = (item) => {
    toggle(expanded, setExpanded, item.cardId);
    if (!expanded.has(item.cardId)) onLoadDetail?.(refOf(item));
  };
  const batch = eligible(shown);
  // A short list is read as it stands: the filter bar, the grouping switch and fold-all come with FILTER_MIN mistakes (or while a filter is on, so it can be cleared).
  const showBar = total >= filterMin || filtering;
  const oneGroup = groups.length === 1;
  // One question has its own generate button; the batch is for a page with more than one that could use it.
  const showBatch = !isHistory && canGenerate && batch.length > 1;
  const toggleGroup = (key) => toggle(openGroups, setOpenGroups, key);
  const allOpen = groups.length > 0 && groups.every((group) => openGroups.has(group.key));
  const anyOpen = groups.some((group) => openGroups.has(group.key));
  const onlyThisDeck = (group) => {
    patchFilter({ deck: group.deckIds[0] });
    setOpenGroups((previous) => new Set(previous).add(group.key));
  };
  const recsShown = recsAll ? recItems : recItems.slice(0, RECS_PREVIEW);
  const canFoldRecs = recItems.length > 0;
  // One folded line from the first paint, so the answer never inserts a block above the list (#206).
  const showRecs = !isHistory && total > 0 && (!!recs || recsLoading);
  const caseSkills = useMemo(() => isHistory ? [] : skills ?? rubricSkills(scopedAttempts), [isHistory, skills, scopedAttempts]);
  const canToggleClinic = !isHistory && rows.length >= 2 && typeof onToggleClinic === "function";
  const filteredEmpty = total > 0 && shown.length === 0;
  const showWeaknessBar = !isHistory && total >= filterMin;
  const hasDiagnostics = !isHistory && (caseSkills.length > 0 || clinicLanes.length > 0 || canToggleClinic || showRecs || showWeaknessBar);
  const diagnosticsMeta = joinMeta([
    clinicLanes.length > 0 && uiFormat("{0} 条清零建议", [clinicLanes.length]),
    recItems.length > 0 && uiFormat("同类题 {0} 道", [recItems.length]),
    showWeaknessBar && groups.length > 0 && uiFormat("分布 {0} 组", [groups.length]),
  ]);
  const practiceRec = (rec) => onPractice([refOf(rec)]);
  const groupsId = useId();
  // A group draws its rows in chunks (ChunkedRows); another filter, grouping, view, scope or page starts every group from its first chunk again.
  const chunkKey = useMemo(() => JSON.stringify([scopeKey, applied, groupBy, sortBy, view, page]), [scopeKey, applied, groupBy, sortBy, view, page]);
  // A segment of 薄弱点分布 takes the learner to its group: the row's own 只看这个题组 when the group is one deck, otherwise open it and go there.
  const pickGroup = (group) => {
    if (group.deckIds.length === 1) { onlyThisDeck(group); return; }
    setOpenGroups((previous) => new Set(previous).add(group.key));
    // In one scroll, not an animation, and re-checked once frames settle in case an open chunked group right above appended a batch (#900, #930).
    requestAnimationFrame?.(() => {
      const target = document.getElementById(`${groupsId}-${group.key}`)?.closest(".wb-group");
      if (target) scrollToAnchor(target, { block: "start" });
    });
  };
  const batchButton = (
    <div className="wb-batch">
      <Tooltip layer content={generateTip()}>
        <Button size="sm" icon="sparkle" data-tour="wrongbook-batch" busy={working} disabled={busy || !batch.length} onClick={() => generate(batch)}>
          {filtering ? uiFormat("为当前筛选的 {0} 题生成变式", [shown.length]) : ui("为全部错题生成变式")}
        </Button>
      </Tooltip>
    </div>
  );
  const triggerRescue = async (kind, item, options) => {
    if (!options?.consent) {
      const gate = rescueGate(kind, { modelReady, consent: !hasCoach || coach?.consent === true, canChat });
      if (gate.type !== "run") {
        setRescuePrompt({ cardId: item.cardId, ...gate });
        return;
      }
    }
    setRescuePrompt(null);
    if (!onRescue) return;
    setRescuingCard(item.cardId);
    try {
      await onRescue(kind, item, options);
    } finally {
      setRescuingCard(null);
    }
  };
  const triggerExperiment = async (item, detail) => {
    const gate = rescueGate('experiment', { modelReady: generationModelReady, canChat });
    if (gate.type !== 'run') {
      setRescuePrompt({ cardId: item.cardId, ...gate });
      return;
    }
    setRescuePrompt(null);
    if (!onStartExperiment) return;
    await onStartExperiment(item, detail, courseOfDeck.get(item.deckId) || (course && course !== '*' ? course : ''));
  };
  const triggerClusterExperiment = async (lane, jobKey) => {
    const clusterCourse = (lane.deckIds?.length ? courseOfDeck.get(lane.deckIds[0]) : '') || (course && course !== '*' ? course : '');
    const gate = rescueGate('experiment', { modelReady: generationModelReady, canChat });
    if (gate.type !== 'run') {
      setRescuePrompt({ cardId: jobKey, course: clusterCourse, ...gate });
      return;
    }
    setRescuePrompt(null);
    if (onStartClusterExperiment) {
      await onStartClusterExperiment(lane, jobKey, clusterCourse);
      return;
    }
    if (onStartExperiment && lane.refs?.[0]) {
      await onStartExperiment(
        { deckId: lane.refs[0].deckId, cardId: lane.refs[0].cardId, hid: lane.hid || '', topic: lane.pointTitle || lane.sourceTitle || '' },
        null,
        clusterCourse,
      );
    }
  };
  const dismissRescue = () => setRescuePrompt(null);
  const openCardSource = (target) => {
    if (!target?.source || !openModal) return;
    openModal({
      type: "source",
      source: target.source,
      ...(target.quote ? { quote: target.quote } : {}),
      ...(target.peekPage != null ? { peekPage: target.peekPage } : {}),
      back: true,
    });
  };
  const openCardCompanion = (target) => {
    if (!target || !openModal) return;
    openCompanionTarget(openModal, target, { returnLabel: ui("返回错题"), from: "wrongbook" });
  };
  const openConfusable = async (triage, item, itemCourse) => {
    if (onOpenConfusable) { await onOpenConfusable(triage, item, itemCourse); return; }
    const pair = triage?.confusable;
    const targetCourse = itemCourse || courseOfDeck.get(item?.deckId) || (course && course !== '*' ? course : '');
    const hid = triage?.hid || pair?.hids?.find(Boolean) || item?.hid || '';
    if (pair?.rows?.length && call && openModal) {
      try {
        const res = await call('companion.compile', {
          confusables: [pair],
          course: targetCourse || undefined,
          ...(hid ? { hid } : {}),
          language: getUiLanguage(),
          mountMode: 'companion-only',
        });
        if (res?.companion?.id) {
          openCompanionTarget(openModal, {
            companionId: res.companion.id,
            course: res.companion.course || targetCourse || '',
            companionTitle: res.companion.title || '',
            returnLabel: ui("返回错题"),
            from: "wrongbook",
          });
          return;
        }
      } catch (failure) {
        if (!onOpenBook) { setMessage({ tone: "error", text: errorMessage(failure) }); return; }
      }
    }
    onOpenBook?.({ course: targetCourse, hid, view: 'lookup' });
  };
  const practicePrereq = (refs) => {
    if (!Array.isArray(refs) || !refs.length || !onPractice) return;
    practiceScope(refs);
  };
  const toggleGroupDetails = (capRows, allExpanded) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (allExpanded) {
        for (const row of capRows) next.delete(row.cardId);
      } else {
        for (const row of capRows) next.add(row.cardId);
      }
      return next;
    });
  };
  // The handlers every row shares; the row itself is memoised, so these must keep their identity from render to render.
  const latest = useRef(null);
  latest.current = { openRow, generate, onPractice, onPracticePrepared, practiceRec, triggerRescue, triggerExperiment, openConfusable, onOpenBook, practicePrereq, dismissRescue, openModel, openProfileSettings, openCardSource, openCardCompanion };
  const handlers = useMemo(() => ({
    open: (item) => latest.current.openRow(item),
    generate: (item) => latest.current.generate([item]),
    practice: (item) => latest.current.onPractice([refOf(item)]),
    practicePrepared: (item) => latest.current.onPracticePrepared({ originCardIds: [item.cardId] }),
    practiceRec: (rec) => latest.current.practiceRec(rec),
    rescue: (kind, item, options) => latest.current.triggerRescue(kind, item, options),
    startExperiment: (item, detail) => latest.current.triggerExperiment(item, detail),
    openConfusable: (triage, item, itemCourse) => latest.current.openConfusable(triage, item, itemCourse),
    openBook: (target) => latest.current.onOpenBook?.(target),
    practicePrereq: (refs) => latest.current.practicePrereq(refs),
    dismissRescue: () => latest.current.dismissRescue(),
    openModel: () => latest.current.openModel?.(),
    openProfileSettings: () => latest.current.openProfileSettings?.(),
    openSource: (target) => latest.current.openCardSource(target),
    openCompanion: (target) => latest.current.openCardCompanion(target),
  }), []);

  return (
    <section className="page wb">
      <PageHeader title={ui("错题与待巩固")}
        scope={<PageScope courses={data?.focus?.courses} value={course} onChange={onCourse} showInactive={showInactive} onShowInactive={onShowInactive} />} />

      {err && <ErrorState error={items ? uiFormat("没能刷新，下面仍是上次读到的内容：{0}", [err]) : err} onRetry={busy || loading ? undefined : () => onReload(page)} />}
      {loading && !items && <LoadingState label={ui(isHistory ? "正在读取已订正的错题…" : "正在读取待巩固题…")} />}

      {/* 待巩固 / 已订正 first: a cleared 待巩固 page must not read as "no mistakes ever" (the field report). */}
      {showViews && (
        <div className="wb-views">
          <SegmentedControl className="wb-views__seg" itemClassName="wb-views__seg-item" label={ui("错题视图")} value={view} size="sm" onChange={onView}
            options={[
              { value: "weak", label: uiFormat("待巩固 {0}", [weakCount]) },
              { value: "history", label: uiFormat("已订正 {0}", [historyCount]) },
              ...(recheckCount || isRecheck ? [{ value: "recheck", label: uiFormat("待复验 {0}", [recheckCount]) }] : []),
            ]} />
        </div>
      )}
      {isRecheck ? (
        <div className="wb-headline">
          <p>{ui("隔日独立答对后完成复验。当天用过提示或看过答案，请等到下一天再试。")}</p>
          {recheckReady > 0 && onPracticeRecheck && <Button size="sm" iconEnd="arrow-right" lock={busy || loading} onClick={onPracticeRecheck}>
            {uiFormat("复验今天可练的 {0} 道题", [recheckReady])}
          </Button>}
        </div>
      ) : !(Boolean(items) && !counts.total && (isHistory || historyCount === 0)) && (
        <p className="wb-headline">{wrongBookHeadline({ isHistory, counts, historyCount, status: filter.status,
          onToggle: (kind) => patchFilter({ status: filter.status === kind ? "all" : kind }) })}</p>
      )}

      {!isHistory && hasCoach && onPracticePrepared && coach.ready > 0 && (
        <Banner tone="success" icon="sparkle" title={uiFormat("已为你备好 {0} 道变式题", [coach.ready])}
          action={{ label: ui("去练"), iconEnd: "arrow-right", onClick: () => onPracticePrepared({}), disabled: busy }}>
          {ui("它们由你的错题改写而来，开练后会放进「为你定制」。")}
        </Banner>
      )}

      {!isHistory && total > 0 && !filteredEmpty && (() => {
        const filteredSubset = filtering && shown.length > 0 && shown.length < rows.length;
        return (
          <div className="wb-retrain" data-tour="wrongbook-retrain">
            <div className="wb-retrain-copy">
              <strong>{ui("重练")}</strong>
              <small className="muted">{ui("选择这一轮练什么。")}</small>
            </div>
            {/* A disabled choice cannot take focus or a hover of its own, so the group says why on hover and on focus (an empty tip draws nothing). */}
            <Tooltip layer anchorClassName="wb-retrain-pick" content={unavailableTip}>
              <SegmentedControl className="wb-retrain__seg" itemClassName="wb-retrain__seg-item" label={ui("重练范围")} value={picked} options={options} onChange={setChoice} disabled={busy || loading} />
            </Tooltip>
            {/* When arriving on a focused subset (e.g., from a round's result page), promote that subset to the page's sole primary CTA. */}
            {focusedOnly && filteredSubset ? (
              <>
                <Tooltip layer content={shown.length > PRACTICE_SCOPE_CAP ? practiceCappedText(shown.length, { group: false }) : ui("只练下面筛选出来的错题")}>
                  <Button className="wb-retrain__btn" variant="primary" iconEnd="arrow-right" lock={busy || loading} onClick={() => practiceScope(shown.map(refOf))}>
                    {uiFormat("练筛选的 {0} 道", [shown.length])}
                  </Button>
                </Tooltip>
                <Button className="wb-retrain__btn" variant="secondary" iconEnd="arrow-right" disabled={!total} lock={busy || loading} onClick={startRetrain}>
                  {uiFormat("开始重练 · {0} 题", [current.count])}
                </Button>
              </>
            ) : (
              <>
                {/* The one start of the page: the scope above decides what it takes (the mistakes, with the similar questions, with the prepared variants). */}
                <Button className="wb-retrain__btn" variant="primary" iconEnd="arrow-right" disabled={!total} lock={busy || loading} onClick={startRetrain}>
                  {uiFormat("开始重练 · {0} 题", [current.count])}
                </Button>
                {/* The start takes the whole page, whatever the filter shows; with a filter on, what is shown has its own, quieter button. */}
                {filteredSubset && (
                  <Tooltip layer content={shown.length > PRACTICE_SCOPE_CAP ? practiceCappedText(shown.length, { group: false }) : ui("只练下面筛选出来的错题")}>
                    <Button className="wb-retrain__btn" variant="secondary" iconEnd="arrow-right" lock={busy || loading} onClick={() => practiceScope(shown.map(refOf))}>
                      {uiFormat("练筛选的 {0} 道", [shown.length])}
                    </Button>
                  </Tooltip>
                )}
              </>
            )}
          </div>
        );
      })()}

      {/* Secondary diagnostic blocks fold into one disclosure so wrong questions sit immediately above the fold while preserving all tour anchors. */}
      {hasDiagnostics && (
        <details
          className="wb-diagnostics-fold"
          open={diagnosticsOpen}
          onToggle={(event) => setDiagnosticsOpen(event.currentTarget.open)}
        >
          <summary className="wb-diagnostics-fold__summary">
            <span className="wb-diagnostics-fold__title">{ui("错题诊断与推荐")}</span>
            {diagnosticsMeta && <span className="muted wb-diagnostics-fold__meta">{diagnosticsMeta}</span>}
          </summary>
          <div className="wb-diagnostics-fold__body">
            {/* Weak rubric criteria as skills (WP12): case linkage, assumptions, justification… */}
            <RubricSkills skills={caseSkills} practiceLabel={ui("练案例题")}
              onPractice={scopedCaseDecks.length
                ? () => onPractice(scopedCaseDecks.map((deck) => ({ deckId: deck.id }))) : undefined} />

            {clinicLanes.length > 0 && (
              <WrongBookClinic lanes={clinicLanes} filterLeech={!!filter.leech} loading={loading}
                course={course && course !== '*' ? course : ''} canChat={canChat} canOpenModel={!!openModel}
                canOpenSource={!!openModal} canPractice={!!onPractice}
                experimentJobs={activeExperimentJobs} rescuePrompt={activeRescuePrompt}
                onOpenSource={openCardSource} onOpenCompanion={openCardCompanion}
                onPracticeScope={(refs) => practiceScope(refs)}
                onToggleLeech={() => patchFilter({ leech: !filter.leech })}
                onRescueCluster={(onStartClusterExperiment || onStartExperiment) ? triggerClusterExperiment : undefined}
                onDismissRescue={dismissRescue} onOpenModel={openModel} />
            )}

            {showRecs && (
              <section className={"wb-recs" + (recsOpen && canFoldRecs ? " is-open" : "")} aria-labelledby="wb-recs-title" data-tour="wrongbook-recs">
                <div className="wb-recs-bar">
                  {/* Reserve the disclosure button's real size, including its larger touch target in narrow layouts. */}
                  <DisclosureToggle open={canFoldRecs && recsOpen} onToggle={setRecsOpen} controls={canFoldRecs ? "wb-recs-body" : undefined}
                    label={foldLabel(recsOpen, ui("为你推荐"))} disabled={!canFoldRecs} aria-hidden={!canFoldRecs || undefined}
                    className={canFoldRecs ? undefined : "wb-recs-toggle-placeholder"} />
                  <h2 id="wb-recs-title">{ui("为你推荐")}<span className="wb-free">{ui("不消耗模型")}</span></h2>
                  {/* What was found and how it is practised: the page's one start takes it when 「错题 + 同类题」 is the scope. */}
                  <RecommendationStatus count={recItems.length} loading={recsLoading} included={picked === "similar"} />
                </div>
                {recsOpen && canFoldRecs && (
                  <div id="wb-recs-body" className="wb-recs-body">
                    <p className="muted">{ui("题库里已有的相似题：同主题、引用同一页，或关键词相近；已排除你刚答对的。")}</p>
                    <ul className="wb-rec-list">
                      {recsShown.map((rec) => (
                        <RecRow key={rec.deckId + rec.cardId} rec={rec} shortName={shortName} disabled={busy}
                          open={recOpen.has(rec.cardId)} onToggle={() => toggle(recOpen, setRecOpen, rec.cardId)} onPractice={() => practiceRec(rec)} />
                      ))}
                    </ul>
                    {recItems.length > RECS_PREVIEW && (
                      <Button className="wb-recs-body__more" variant="link" size="sm" onClick={() => setRecsAll(!recsAll)}>
                        {recsAll ? ui("收起") : uiFormat("再显示 {0} 道", [recItems.length - RECS_PREVIEW])}
                      </Button>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Where the mistakes are, before a learner opens groups one by one (#748). */}
            {showWeaknessBar && <WeaknessBar groups={groups} onPick={pickGroup} />}
          </div>
        </details>
      )}

      {items && !counts.total && (isHistory ? (
        <EmptyState data-tour="wrongbook-list" icon="success" title={isRecheck ? ui("没有待复验的错题") : ui("还没有已订正的错题")}
          description={isRecheck ? undefined : ui("答对一次后，错题会移到这里，作为历史保留，随时可以再练。")} />
      ) : (
        <EmptyState data-tour="wrongbook-list" icon="success"
          data-tone={historyCount > 0 ? "success" : undefined}
          className={historyCount > 0 ? "wb-cleared-milestone" : undefined}
          title={historyCount > 0 ? ui("待巩固已清零 · 目前没有待巩固的题") : (data?.attempts?.length ? ui("目前没有待巩固的题") : ui("还没有练习记录"))}
          description={historyCount > 0
            ? uiFormat("已累计攻克并订正 {0} 道错题；新的错题或低自评题会继续收在这里。", [historyCount])
            : (data?.attempts?.length
              ? ui("客观答错或自评未掌握的题会出现在这里，方便集中重练。")
              : ui("完成一次学习后，答错或自评未掌握的题会收在这里。"))}>
          {historyCount > 0 && <LazyWrongBookClearStamp clearedCount={historyCount} course={course} />}
          <EmptyStudyActions data={{ ...data, decks: localDecks }} onStart={() => onPractice(localDecks.map(deck => ({ deckId: deck.id })))} onLibrary={onLibrary}
            onCreate={onCreate} onSources={onSources} />
          {historyCount > 0 && onView && (
            <div className="wb-cleared-history">
              <Button variant="quiet" size="sm" iconEnd="arrow-right" onClick={() => onView('history')}>
                {uiFormat("查看已订正记录 ({0})", [historyCount])}
              </Button>
            </div>
          )}
        </EmptyState>
      ))}

      {/* One toolbar under a hairline, no box (#577): how the list is grouped and folded, what it shows, and the one batch action on the right.
          Only from FILTER_MIN mistakes on (or while a filter is on): a short list has nothing to narrow down (#675). */}
      {total > 0 && showBar && (
        <WrongBookToolbar groupBy={groupBy} chooseGroupBy={chooseGroupBy} sortBy={sortBy} chooseSortBy={chooseSortBy}
          allOpen={allOpen} anyOpen={anyOpen} groups={groups} setOpenGroups={setOpenGroups} filter={filter} patchFilter={patchFilter}
          choices={choices} shortName={shortName} deckById={deckById} isHistory={isHistory} kindsShown={kindsShown} kindsHere={kindsHere}
          onlyShown={onlyShown} leechShown={leechShown} limits={limits} canGenerate={canGenerate} batch={batch} shown={shown} total={total}
          filtering={filtering} clearFilter={clearFilter} showBatch={showBatch} batchButton={batchButton} />
      )}
      {total > 0 && !showBar && showBatch && batchButton}

      {!isHistory && gated && total > 0 && (
        <ModelSetupGate feature="variants" model={{ ready: false }} onOpenSettings={onOpenSettings} />
      )}

      {ask && canGenerate && (
        <div className="wb-consent" ref={consentRef} role="group" aria-label={ui("先确认是否备变式题")}>
          <strong>{ui("要让 AI 为错题备变式题吗？")}</strong>
          <p>{ui("生成变式会在后台少量调用模型：每道题约 1 次轻量调用，只用你的原题和原文引用改写，写好的题会放进「为你定制」。可以随时在设置里关闭「陪学」。")}
            {onSettings && <>{" "}<Button iconEnd="arrow-right" variant="link" size="sm" onClick={() => onSettings("settings-profile")}>{ui("前往设置")}</Button></>}</p>
          <div className="wb-consent-actions">
            <Button variant="secondary" icon="sparkle" busy={working} disabled={busy || !ask.cards.length}
              onClick={() => run(ask.cards, true)}>{ui("同意并生成")}</Button>
            <Button variant="quiet" lock={working} onClick={() => setAsk(null)}>{ui("暂不")}</Button>
          </div>
        </div>
      )}
      {message && <InlineMessage tone={message.tone} boxed onDismiss={() => setMessage(null)}>{message.text}</InlineMessage>}

      {total > 0 && !shown.length && (
        <div className="wb-filter-empty" role="status">
          <p>{ui("没有符合筛选的错题")}</p>
          <Button variant="secondary" size="sm" onClick={clearFilter}>{ui("清除筛选")}</Button>
        </div>
      )}
      {groups.map((group, index) => {
        const todo = eligible(group.rows);
        // The one group of a short list is just the list: open, with its title and no fold (#675).
        const flat = oneGroup && group.rows.length < filterMin;
        const isOpen = flat || openGroups.has(group.key);
        const rowsId = `${groupsId}-${group.key}`;
        const title = (
          <span className="wb-group-title">
            <strong>{group.title}</strong>
            <small className="muted wb-num">{uiFormat("{0} 题", [group.rows.length])}</small>
            <small className="wb-summary">{groupSummaryText(group.rows)}</small>
            {group.mode === "topic" && <small className="muted wb-from">{uiFormat("来自 {0}", [group.deckTitles.join("、")])}</small>}
          </span>
        );
        const capRows = group.rows.slice(0, 20);
        const canExpandDetails = isOpen && group.rows.length >= 2;
        const allGroupRowsExpanded = canExpandDetails && capRows.every((row) => expanded.has(row.cardId));
        return (
          <div key={group.key} className={"wb-group" + (isOpen ? " is-open" : "")} {...(index === 0 ? { "data-tour": "wrongbook-list" } : {})}>
            <div className={"wb-group-head" + (flat ? " is-flat" : "")}>
              {flat ? title : (
                <FoldButton className="wb-group-toggle" open={isOpen} controls={rowsId} onClick={() => toggleGroup(group.key)}>
                  <Icon name="chevron" size={16} className="wb-chevron" />
                  {title}
                </FoldButton>
              )}
              {/* With one group these would say what the page's own buttons already say: the start, the filter and the batch. */}
              {(!oneGroup || canExpandDetails) && (
                <div className="wb-group-actions">
                  {canExpandDetails && (
                    <Button size="sm" variant="quiet" onClick={() => toggleGroupDetails(capRows, allGroupRowsExpanded)}>
                      {allGroupRowsExpanded ? ui("收起各题解析") : ui("展开各题解析")}
                    </Button>
                  )}
                  {!oneGroup && group.rows.length > PRACTICE_SCOPE_CAP ? (
                    <Tooltip layer content={practiceCappedText(group.rows.length, { group: true })}>
                      <Button variant="quiet" size="sm" iconEnd="arrow-right" lock={busy} aria-label={uiFormat("练这一组：{0}", [group.title])}
                        onClick={() => practiceScope(group.rows.map(refOf), { group: true })}>{ui("练这一组")}</Button>
                    </Tooltip>
                  ) : !oneGroup && (
                    <Button variant="quiet" size="sm" iconEnd="arrow-right" lock={busy} aria-label={uiFormat("练这一组：{0}", [group.title])}
                      onClick={() => practiceScope(group.rows.map(refOf), { group: true })}>{ui("练这一组")}</Button>
                  )}
                  {!oneGroup && showBar && group.deckIds.length === 1 && applied.deck !== group.deckIds[0] && (
                    <Tooltip layer content={tip(ui('只显示这个题组里的错题。'), ui('点「清除筛选」可以回到全部。'))}>
                      <Button variant="quiet" size="sm" icon="filter" onClick={() => onlyThisDeck(group)}>{ui("只看这个题组")}</Button>
                    </Tooltip>
                  )}
                  {!oneGroup && !isHistory && canGenerate && todo.length > 0 && (
                    <Tooltip layer content={generateTip()}>
                      <Button variant="quiet" size="sm" icon="sparkle" lock={busy || working} onClick={() => generate(todo)}>
                        {uiFormat("为本组生成变式 ({0})", [todo.length])}
                      </Button>
                    </Tooltip>
                  )}
                </div>
              )}
            </div>
            {isOpen && (
              <ul className="wb-rows" id={rowsId} onKeyDown={(event) => onRowsKeyDown(event, group.rows, { expanded, busy, onPractice, rowByCardId, resolveSourceForRow, openModal, handlers })}>
                <ChunkedRows as="li" items={group.rows} resetKey={chunkKey} render={(it) => (
                  <Row key={it.cardId} it={it} metaText={group.mode === "topic" ? shortName(it.deckTitle) : it.topic || ui("未分类")}
                    query={applied.query.trim()}
                    isOpen={expanded.has(it.cardId)} state={stateOf(it.cardId)} detail={details[it.cardId]}
                    sourceTarget={expanded.has(it.cardId) ? (expandedTargets.sources.get(it.cardId) || null) : null}
                    companionTarget={expanded.has(it.cardId) ? (expandedTargets.companions.get(it.cardId) || null) : null}
                    experimentState={activeExperimentJobs[it.cardId] || null}
                    initialOtherOpen={Array.isArray(initial.rescueOtherOpen) ? initial.rescueOtherOpen.includes(it.cardId) : Boolean(initial.rescueOtherOpen)}
                    recItems={recItems} shortName={shortName}
                    canGenerate={!isHistory && canGenerate} canPracticePrepared={!!onPracticePrepared} disabled={busy} variantDisabled={busy || working} handlers={handlers} limits={limits} course={courseOfDeck.get(it.deckId) || ''} showPractice={isHistory || total !== 1}
                    rescuePrompt={activeRescuePrompt?.cardId === it.cardId ? activeRescuePrompt : null} rescuing={rescuingCard === it.cardId}
                    canOpenModel={!!openModel} canOpenSettings={!!openProfileSettings}
                    canOpenBook={!!onOpenBook} canOpenConfusable={Boolean(onOpenConfusable || (call && openModal) || onOpenBook)} canPracticePrereq={!!onPractice}
                    history={isHistory} mistake={isHistory ? joinMeta([uiFormat("答错 {0} 次", [it.wrongCount ?? 0]), uiFormat("最近答错 {0}", [formatDateTime(it.lastWrongAt, "stamp")])]) : ""} />
                )} />
              </ul>
            )}
          </div>
        );
      })}
      {items && hasMore && <nav className="wb-pages" aria-label={ui(isHistory ? "已订正题分页" : "待巩固题分页")}>
        <span>{uiFormat("第 {0}–{1} 题 / 共 {2} 题", [page * pageSize + 1, page * pageSize + total, counts.total])}</span>
        <Button size="sm" icon="arrow-left" disabled={page === 0} lock={busy || loading} onClick={() => onPage(page - 1)}>{ui("上一页")}</Button>
        <Button size="sm" iconEnd="arrow-right" disabled={(page + 1) * pageSize >= counts.total} lock={busy || loading}
          onClick={() => onPage(page + 1)}>{ui("下一页")}</Button>
      </nav>}
    </section>
  );
}
