import { useCallback, useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { type HostClient, type UiLanguage, type StudySnapshot, type PageId, type NavigationContext, type ToastItem } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { tryAction } from '../../host/sample-actions.js';
import { type ShellActions } from '../../shell/actions.js';
import type { CourseMethodStage, CourseMethodData, CourseMethodResponse, CourseDetailResponse, MergeCandidate, CourseTermItem, CourseTermsResponse, DisplayTermItem, AttachCardHit, ExamAlignmentPreviewResponse, FocusProgressResponse, SubMode } from './course-settings-model.js';
import { isValidIsoDate } from './course-settings-model.js';

interface CourseSettingsActionsProps {
  host: HostClient;
  onClose: () => void;
  onUpdated: (() => void) | undefined;
  actions: ShellActions;
  lang: UiLanguage;
  snapshot: StudySnapshot | null;
  navigate: (page: PageId, context?: NavigationContext) => void;
  notify: (text: string, tone?: ToastItem["tone"], source?: string) => void;
  selectedCourse: string | null;
  setSelectedCourse: Dispatch<SetStateAction<string | null>>;
  subMode: SubMode;
  setSubMode: Dispatch<SetStateAction<SubMode>>;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string>>;
  methodData: CourseMethodResponse | null;
  setMethodData: Dispatch<SetStateAction<CourseMethodResponse | null>>;
  courseDetail: CourseDetailResponse | null;
  setCourseDetail: Dispatch<SetStateAction<CourseDetailResponse | null>>;
  setTermsData: Dispatch<SetStateAction<CourseTermsResponse | null>>;
  setUnmarkedTerms: Dispatch<SetStateAction<CourseTermItem[]>>;
  alignLoading: boolean;
  alignPreview: ExamAlignmentPreviewResponse | null;
  focusProgress: FocusProgressResponse | null;
  setTermFilter: Dispatch<SetStateAction<string>>;
  setRenameInput: Dispatch<SetStateAction<string>>;
  pendingRename: string;
  setMergeCandidates: Dispatch<SetStateAction<MergeCandidate[]>>;
  pendingMergeCourse: MergeCandidate | null;
  setPendingMergeCourse: Dispatch<SetStateAction<MergeCandidate | null>>;
  attachTargetTerm: DisplayTermItem | null;
  setAttachTargetTerm: Dispatch<SetStateAction<DisplayTermItem | null>>;
  attachQuery: string;
  setAttachQuery: Dispatch<SetStateAction<string>>;
  setAttachHits: Dispatch<SetStateAction<AttachCardHit[]>>;
  setAttachHitIndex: Dispatch<SetStateAction<number>>;
  setAttachSearching: Dispatch<SetStateAction<boolean>>;
  attachSearchFocused: boolean;
  setAttachSearchFocused: Dispatch<SetStateAction<boolean>>;
  mountedRef: RefObject<boolean>;
  busyRef: RefObject<boolean>;
  termOrderRef: RefObject<string[]>;
  attachSearchSeqRef: RefObject<number>;
  lastAttachQueryRef: RefObject<string>;
  resolvedCourseId: string | undefined;
  isCourseActive: boolean;
  stages: CourseMethodStage[];
  loadAlignTab: () => Promise<void>;
}

export function useCourseSettingsActions({
  host, onClose, onUpdated, actions, lang, snapshot, navigate, notify, selectedCourse, setSelectedCourse, subMode,
  setSubMode, busy, setBusy, setError, methodData, setMethodData, courseDetail, setCourseDetail, setTermsData,
  setUnmarkedTerms, alignLoading, alignPreview, focusProgress, setTermFilter, setRenameInput, pendingRename,
  setMergeCandidates, pendingMergeCourse, setPendingMergeCourse, attachTargetTerm, setAttachTargetTerm,
  attachQuery, setAttachQuery, setAttachHits, setAttachHitIndex, setAttachSearching, attachSearchFocused,
  setAttachSearchFocused, mountedRef, busyRef, termOrderRef, attachSearchSeqRef, lastAttachQueryRef,
  resolvedCourseId, isCourseActive, stages, loadAlignTab,
}: CourseSettingsActionsProps) {
  const handleToggleAlignment = useCallback(async () => {
    if (!selectedCourse || busy || alignLoading) return;
    const nextEnabled = !(alignPreview?.enabled ?? false);
    setBusy(true);
    const res = await tryAction<{ enabled?: boolean; pulled?: number; restored?: number }>(
      host,
      'course.examAlignment.set',
      { enabled: nextEnabled },
    );
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.ok) {
      notify(res.error?.message || t(lang, '切换考前对齐失败', 'Failed to toggle exam alignment'), 'error');
      return;
    }
    const pulled = res.value?.pulled ?? 0;
    const restored = res.value?.restored ?? 0;
    notify(
      nextEnabled
        ? t(lang, `已开启考前对齐（提前 ${pulled} 题）`, `Exam alignment enabled (${pulled} pulled)`)
        : t(lang, `已关闭考前对齐（恢复 ${restored} 题）`, `Exam alignment disabled (${restored} restored)`),
      'success',
    );
    onUpdated?.();
    void actions.refresh();
    await loadAlignTab();
  }, [selectedCourse, busy, alignLoading, alignPreview?.enabled, setBusy, host, mountedRef, notify, lang, onUpdated, actions, loadAlignTab]);

  const handleRestoreAlignment = useCallback(async () => {
    if (!selectedCourse || busy || alignLoading) return;
    if ((alignPreview?.restorable ?? 0) <= 0) {
      notify(t(lang, '当前没有需要恢复到期日的题目', 'No moved cards need restoring'), 'info');
      return;
    }
    setBusy(true);
    const res = await tryAction<{ pulled?: number; restored?: number }>(host, 'course.examAlignment.restore', {});
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.ok) {
      notify(res.error?.message || t(lang, '恢复原到期日失败', 'Failed to restore due dates'), 'error');
      return;
    }
    const restored = res.value?.restored ?? 0;
    notify(t(lang, `已恢复 ${restored} 题原到期日`, `Restored ${restored} card due dates`), 'success');
    onUpdated?.();
    void actions.refresh();
    await loadAlignTab();
  }, [selectedCourse, busy, alignLoading, alignPreview?.restorable, setBusy, host, mountedRef, notify, lang, onUpdated, actions, loadAlignTab]);

  const handlePractiseWeakFocus = useCallback(async () => {
    if (!selectedCourse || busy || alignLoading) return;
    const scope = focusProgress?.weakScope ?? [];
    if (scope.length === 0) {
      notify(t(lang, '当前课程暂无薄弱重点题可练', 'No weak focus cards to practise'), 'info');
      return;
    }
    setBusy(true);
    const res = await tryAction<{ id?: string }>(host, 'review.start', {
      mode: 'path',
      scope,
      fresh: true,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.ok || !res.value?.id) {
      notify(res.error?.message || t(lang, '启动薄弱重点练习失败', 'Failed to start weak focus practice'), 'error');
      return;
    }
    onClose();
    navigate('review', { runId: res.value.id, course: selectedCourse });
  }, [selectedCourse, busy, alignLoading, focusProgress?.weakScope, setBusy, host, mountedRef, onClose, navigate, notify, lang]);

  const saveMethod = useCallback(
    async (nextMethod: CourseMethodData | null, successMsg: string) => {
      if (!selectedCourse || busy) return;
      setBusy(true);
      setError('');
      const res = await tryAction<CourseMethodResponse>(host, 'course.method.save', {
        ...(resolvedCourseId ? { id: resolvedCourseId } : {}),
        course: selectedCourse,
        method: nextMethod,
      });
      if (!mountedRef.current) return;
      setBusy(false);
      if (!res.ok || !res.value) {
        const msg = res.error?.message || t(lang, '保存学习方式失败', 'Failed to save learning method');
        setError(msg);
        notify(msg, 'error');
        return;
      }
      setMethodData(res.value);
      setSubMode('none');
      onUpdated?.();
      void actions.refresh();
      notify(successMsg, 'success');
    },
    [selectedCourse, busy, setBusy, setError, host, resolvedCourseId, mountedRef, setMethodData, setSubMode, onUpdated, actions, notify, lang],
  );

  const handleJumpStage = useCallback(
    async (idx: number) => {
      if (!selectedCourse || !methodData?.own || busy || stages.length <= 1) return;
      setBusy(true);
      const res = await tryAction<CourseMethodResponse>(host, 'course.method.save', {
        ...(resolvedCourseId ? { id: resolvedCourseId } : {}),
        course: selectedCourse,
        stageIndex: idx,
      });
      if (!mountedRef.current) return;
      setBusy(false);
      if (!res.ok || !res.value) {
        notify(res.error?.message || t(lang, '切换阶段失败', 'Failed to switch stage'), 'error');
        return;
      }
      setMethodData(res.value);
      onUpdated?.();
      notify(t(lang, `已切换到阶段：${stages[idx]?.name ?? idx + 1}`, `Switched to stage: ${stages[idx]?.name ?? idx + 1}`), 'success');
    },
    [selectedCourse, methodData?.own, busy, stages, setBusy, host, resolvedCourseId, mountedRef, setMethodData, onUpdated, notify, lang],
  );

  const handleRenameConfirmed = useCallback(async () => {
    const nextName = pendingRename.trim();
    const targetId = resolvedCourseId;
    if (!nextName || !targetId || busy) {
      setSubMode('none');
      return;
    }
    setBusy(true);
    setError('');
    const res = await tryAction<{ course?: CourseDetailResponse }>(host, 'course.rename', {
      id: targetId,
      name: nextName,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    setSubMode('none');
    if (!res.ok) {
      const msg = res.error?.message || t(lang, '课程重命名失败', 'Failed to rename course');
      setError(msg);
      notify(msg, 'error');
      return;
    }
    const finalName = res.value?.course?.name || nextName;
    setSelectedCourse(finalName);
    if (res.value?.course) setCourseDetail(res.value.course);
    setRenameInput(finalName);
    await actions.refresh();
    onUpdated?.();
    notify(t(lang, `已将课程重命名为「${finalName}」`, `Renamed course to "${finalName}"`), 'success');
  }, [pendingRename, resolvedCourseId, busy, setBusy, setError, host, mountedRef, setSubMode, setSelectedCourse, setCourseDetail, setRenameInput, actions, onUpdated, notify, lang]);

  const handleSaveExamDate = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      if (trimmed && !isValidIsoDate(trimmed)) {
        notify(t(lang, '日期格式需为 YYYY-MM-DD（留空可清除）', 'Date must be YYYY-MM-DD (or empty to clear)'), 'warning');
        return;
      }
      if (!selectedCourse || busy) {
        setSubMode('none');
        return;
      }
      setBusy(true);
      const prevExam = courseDetail?.exam;
      const nextExam = trimmed
        ? { format: prevExam?.format || 'other', sections: prevExam?.sections || [], ...prevExam, date: trimmed }
        : { format: prevExam?.format || 'other', sections: prevExam?.sections || [] };
      const res = await tryAction<CourseDetailResponse>(host, 'course.save', {
        ...(resolvedCourseId ? { id: resolvedCourseId } : {}),
        name: selectedCourse,
        exam: nextExam,
      });
      if (!mountedRef.current) return;
      setBusy(false);
      setSubMode('none');
      if (!res.ok || !res.value) {
        notify(res.error?.message || t(lang, '保存考试日期失败', 'Failed to save exam date'), 'error');
        return;
      }
      setCourseDetail(res.value);
      await actions.refresh();
      onUpdated?.();
      notify(
        trimmed
          ? t(lang, `已设置考试日期：${trimmed}`, `Exam date set to ${trimmed}`)
          : t(lang, '已清除考试日期', 'Exam date cleared'),
        'success',
      );
    },
    [selectedCourse, busy, setBusy, courseDetail?.exam, host, resolvedCourseId, mountedRef, setSubMode, setCourseDetail, actions, onUpdated, notify, lang],
  );

  const handleToggleActive = useCallback(async () => {
    if (!selectedCourse || busy) return;
    const nextActive = !isCourseActive;
    const action = nextActive ? 'course.activate' : 'course.deactivate';
    const args = resolvedCourseId ? { id: resolvedCourseId } : { name: selectedCourse };
    setBusy(true);
    setError('');
    const res = await tryAction<{
      id?: string;
      name?: string;
      active?: boolean;
      changed?: boolean;
      decks?: number;
      due?: number;
      overdue?: number;
    }>(host, action, args);
    if (!mountedRef.current) return;
    if (!res.ok || !res.value) {
      setBusy(false);
      const msg = res.error?.message || t(lang, '切换课程有效状态失败', 'Failed to toggle course active status');
      setError(msg);
      notify(msg, 'error');
      return;
    }
    const detailRes = await tryAction<CourseDetailResponse>(host, 'course.get', { name: selectedCourse });
    if (!mountedRef.current) return;
    if (detailRes.ok && detailRes.value) {
      setCourseDetail(detailRes.value);
    } else {
      setCourseDetail((prev) => (prev ? { ...prev, active: Boolean(res.value?.active ?? nextActive) } : prev));
    }
    setBusy(false);
    await actions.refresh();
    onUpdated?.();
    const result = res.value;
    const courseLabel = result.name || selectedCourse;
    if (result.active) {
      notify(
        result.due
          ? t(lang, `已激活「${courseLabel}」（到期 ${result.due} 题）`, `Activated "${courseLabel}" (${result.due} due)`)
          : t(lang, `已激活「${courseLabel}」`, `Activated "${courseLabel}"`),
        'success',
      );
    } else {
      notify(
        result.decks
          ? t(
              lang,
              `已停用「${courseLabel}」（${result.decks} 个题组不计入复习与推荐，进度保留）`,
              `Deactivated "${courseLabel}" (${result.decks} decks parked; progress kept)`,
            )
          : t(
              lang,
              `已停用「${courseLabel}」（不计入到期复习与推荐，进度保留）`,
              `Deactivated "${courseLabel}" (excluded from due counts & recommendations; progress kept)`,
            ),
        'success',
      );
    }
  }, [selectedCourse, busy, isCourseActive, resolvedCourseId, setBusy, setError, host, mountedRef, actions, onUpdated, lang, notify, setCourseDetail]);

  const handleOpenMergePicker = useCallback(async () => {
    if (!selectedCourse || busy) return;
    if (!resolvedCourseId) {
      notify(t(lang, '未找到当前课程 ID，请刷新后重试', 'Current course ID missing; refresh and retry'), 'error');
      return;
    }
    setBusy(true);
    const listRes = await tryAction<{
      courses?: Array<{
        id?: string;
        name?: string;
        title?: string;
        decks?: number;
        deckCount?: number;
        sources?: number;
        sourceCount?: number;
        active?: boolean;
      }>;
    }>(host, 'course.list', {});
    if (!mountedRef.current) return;
    setBusy(false);
    const rawList: Array<{
      id?: string;
      name?: string;
      title?: string;
      decks?: unknown;
      deckCount?: unknown;
      sources?: unknown;
      sourceCount?: unknown;
      active?: boolean;
    }> = listRes.ok && Array.isArray(listRes.value?.courses) ? listRes.value.courses : (snapshot?.courses ?? []);
    const candidates: MergeCandidate[] = [];
    const seen = new Set<string>();
    for (const c of rawList) {
      const id = typeof c.id === 'string' ? c.id : '';
      const name = String(c.name ?? c.title ?? id).trim();
      if (!id || !name || id === resolvedCourseId || name === selectedCourse || seen.has(id)) continue;
      seen.add(id);
      candidates.push({
        id,
        name,
        decks: typeof c.decks === 'number' ? c.decks : typeof c.deckCount === 'number' ? Number(c.deckCount) : undefined,
        sources: typeof c.sources === 'number' ? c.sources : typeof c.sourceCount === 'number' ? Number(c.sourceCount) : undefined,
        active: typeof c.active === 'boolean' ? c.active : undefined,
      });
    }
    if (candidates.length === 0) {
      notify(t(lang, '当前没有其他可合并的课程', 'No other courses available to merge'), 'info');
      return;
    }
    setMergeCandidates(candidates);
    setPendingMergeCourse(null);
    setSubMode('pickMergeCourse');
  }, [selectedCourse, busy, resolvedCourseId, setBusy, host, mountedRef, snapshot?.courses, setMergeCandidates, setPendingMergeCourse, setSubMode, notify, lang]);

  const handleMergeConfirmed = useCallback(async () => {
    const source = pendingMergeCourse;
    const targetId = resolvedCourseId;
    if (!source || !targetId || !selectedCourse || busy) {
      setPendingMergeCourse(null);
      setSubMode('none');
      return;
    }
    setBusy(true);
    setError('');
    const res = await tryAction<{ course?: CourseDetailResponse; merged?: string[] }>(host, 'course.merge', {
      from: [source.id],
      into: targetId,
    });
    if (!mountedRef.current) return;
    if (!res.ok) {
      setBusy(false);
      setPendingMergeCourse(null);
      setSubMode('none');
      const msg = res.error?.message || t(lang, '合并课程失败', 'Failed to merge course');
      setError(msg);
      notify(msg, 'error');
      return;
    }
    const targetName = res.value?.course?.name || selectedCourse;
    if (res.value?.course) setCourseDetail(res.value.course);
    const [mRes, cRes, tRes] = await Promise.all([
      tryAction<CourseMethodResponse>(host, 'course.method.get', { course: targetName }),
      tryAction<CourseDetailResponse>(host, 'course.get', { name: targetName }),
      tryAction<CourseTermsResponse>(host, 'course.terms.get', { course: targetName }),
    ]);
    if (!mountedRef.current) return;
    if (mRes.ok && mRes.value) setMethodData(mRes.value);
    if (cRes.ok && cRes.value) setCourseDetail(cRes.value);
    if (tRes.ok && tRes.value) setTermsData(tRes.value);
    setBusy(false);
    setPendingMergeCourse(null);
    setSubMode('none');
    await actions.refresh();
    onUpdated?.();
    notify(t(lang, `已将「${source.name}」合并到「${targetName}」`, `Merged "${source.name}" into "${targetName}"`), 'success');
  }, [pendingMergeCourse, resolvedCourseId, selectedCourse, busy, setBusy, setError, host, mountedRef, setCourseDetail, setMethodData, setTermsData, setPendingMergeCourse, setSubMode, actions, onUpdated, notify, lang]);

  const handleToggleTerm = useCallback(
    async (target: DisplayTermItem | null) => {
      if (!selectedCourse || !target || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setError('');
      try {
        const willMark = Boolean(target.unmarked);
        const action = willMark ? 'course.terms.mark' : 'course.terms.unmark';
        const args = willMark
          ? {
              course: selectedCourse,
              terms: [target.term],
              ...(target.from ? { from: target.from } : {}),
            }
          : {
              course: selectedCourse,
              terms: [target.term],
            };
        const res = await tryAction<{ course?: string; items?: CourseTermItem[]; added?: number; removed?: number }>(
          host,
          action,
          args,
        );
        if (!mountedRef.current) return;
        if (!res.ok) {
          const msg = res.error?.message || t(lang, '更新术语标记失败', 'Failed to update term mark');
          notify(msg, 'error');
          return;
        }
        const key = target.term.toLowerCase();
        if (willMark) {
          setUnmarkedTerms((prev) => prev.filter((it) => it.term.toLowerCase() !== key));
        } else {
          setUnmarkedTerms((prev) => (prev.some((it) => it.term.toLowerCase() === key) ? prev : [...prev, target]));
        }
        const refreshTerms = await tryAction<CourseTermsResponse>(host, 'course.terms.get', { course: selectedCourse });
        if (!mountedRef.current) return;
        if (refreshTerms.ok && refreshTerms.value) {
          setTermsData(refreshTerms.value);
        }
        await actions.refresh();
        if (!mountedRef.current) return;
        onUpdated?.();
        notify(
          willMark
            ? t(lang, `已标记术语「${target.term}」`, `Marked term "${target.term}"`)
            : t(lang, `已取消标记术语「${target.term}」`, `Unmarked term "${target.term}"`),
          'success',
        );
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    },
    [selectedCourse, busyRef, setBusy, setError, host, mountedRef, actions, onUpdated, notify, lang, setUnmarkedTerms, setTermsData],
  );

  const handleClearTermsConfirmed = useCallback(async () => {
    if (!selectedCourse || busyRef.current) {
      setSubMode('none');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const res = await tryAction<{ course?: string; items?: CourseTermItem[]; cleared?: boolean }>(
        host,
        'course.terms.clear',
        { course: selectedCourse },
      );
      if (!mountedRef.current) return;
      setSubMode('none');
      if (!res.ok) {
        const msg = res.error?.message || t(lang, '清空课程术语失败', 'Failed to clear course terms');
        notify(msg, 'error');
        return;
      }
      setUnmarkedTerms([]);
      termOrderRef.current = [];
      setTermFilter('');
      const refreshTerms = await tryAction<CourseTermsResponse>(host, 'course.terms.get', { course: selectedCourse });
      if (!mountedRef.current) return;
      setTermsData(refreshTerms.ok && refreshTerms.value ? refreshTerms.value : { course: selectedCourse, items: [] });
      await actions.refresh();
      if (!mountedRef.current) return;
      onUpdated?.();
      notify(
        res.value?.cleared === false
          ? t(lang, '当前课程暂无已标记术语', 'No marked terms to clear')
          : t(lang, `已清空「${selectedCourse}」所有标记术语`, `Cleared all marked terms for "${selectedCourse}"`),
        res.value?.cleared === false ? 'info' : 'success',
      );
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [selectedCourse, busyRef, setBusy, setError, setSubMode, host, mountedRef, setUnmarkedTerms, termOrderRef, setTermFilter, setTermsData, actions, onUpdated, notify, lang]);

  const performAttachSearch = useCallback(
    async (rawQuery: string, opts?: { focusResultsOnDone?: boolean }) => {
      const trimmed = rawQuery.trim();
      const seq = ++attachSearchSeqRef.current;
      if (!trimmed) {
        setAttachSearching(false);
        setAttachHits([]);
        setAttachHitIndex(0);
        lastAttachQueryRef.current = '';
        return;
      }
      setAttachSearching(true);
      const res = await tryAction<{ results?: AttachCardHit[] }>(host, 'card.search', {
        query: trimmed,
        limit: 10,
      });
      if (!mountedRef.current || seq !== attachSearchSeqRef.current) return;
      setAttachSearching(false);
      if (!res.ok) {
        notify(res.error?.message || t(lang, '搜索题目失败', 'Failed to search cards'), 'error');
        return;
      }
      const list = Array.isArray(res.value?.results)
        ? res.value.results.filter((x) => x && typeof x.deckId === 'string' && typeof x.cardId === 'string')
        : [];
      lastAttachQueryRef.current = trimmed;
      setAttachHits(list);
      setAttachHitIndex(0);
      if (opts?.focusResultsOnDone) {
        setAttachSearchFocused(false);
      }
    },
    [attachSearchSeqRef, host, lang, lastAttachQueryRef, mountedRef, notify, setAttachHitIndex, setAttachHits, setAttachSearchFocused, setAttachSearching],
  );

  useEffect(() => {
    if (subMode !== 'attachCard' || !attachSearchFocused) return;
    const trimmed = attachQuery.trim();
    if (trimmed === lastAttachQueryRef.current) return;
    if (!trimmed) {
      attachSearchSeqRef.current += 1;
      lastAttachQueryRef.current = '';
      setAttachSearching(false);
      setAttachHits([]);
      setAttachHitIndex(0);
      return;
    }
    const timer = setTimeout(() => {
      void performAttachSearch(trimmed);
    }, 180);
    return () => clearTimeout(timer);
  }, [subMode, attachSearchFocused, attachQuery, performAttachSearch, lastAttachQueryRef, attachSearchSeqRef, setAttachSearching, setAttachHits, setAttachHitIndex]);

  const openAttachCard = useCallback(
    (target: DisplayTermItem | null) => {
      if (!selectedCourse || !target) return;
      if (target.unmarked) {
        notify(t(lang, '请先按 Space 标记该术语后再关联检查卡', 'Mark the term with Space before attaching a check card'), 'info');
        return;
      }
      const initialQuery = target.term;
      setAttachTargetTerm(target);
      setAttachQuery(initialQuery);
      setAttachHits([]);
      setAttachHitIndex(0);
      setAttachSearchFocused(false);
      lastAttachQueryRef.current = '';
      setSubMode('attachCard');
      void performAttachSearch(initialQuery);
    },
    [selectedCourse, setAttachTargetTerm, setAttachQuery, setAttachHits, setAttachHitIndex, setAttachSearchFocused, lastAttachQueryRef, setSubMode, performAttachSearch, notify, lang],
  );

  const handleAttachCard = useCallback(
    async (hit: AttachCardHit | undefined) => {
      if (!selectedCourse || !attachTargetTerm || !hit || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setError('');
      try {
        const res = await tryAction<{ course?: string; items?: CourseTermItem[]; attached?: number }>(
          host,
          'course.terms.attach',
          {
            course: selectedCourse,
            links: [
              {
                term: attachTargetTerm.term,
                card: { deckId: hit.deckId, cardId: hit.cardId },
              },
            ],
          },
        );
        if (!mountedRef.current) return;
        if (!res.ok) {
          notify(res.error?.message || t(lang, '关联检查卡失败', 'Failed to attach check card'), 'error');
          return;
        }
        const refreshTerms = await tryAction<CourseTermsResponse>(host, 'course.terms.get', {
          course: selectedCourse,
        });
        if (!mountedRef.current) return;
        if (refreshTerms.ok && refreshTerms.value) {
          setTermsData(refreshTerms.value);
        }
        await actions.refresh();
        if (!mountedRef.current) return;
        onUpdated?.();
        setAttachSearchFocused(false);
        setAttachTargetTerm(null);
        setSubMode('none');
        if ((res.value?.attached ?? 0) > 0) {
          notify(
            t(lang, `已为术语「${attachTargetTerm.term}」关联检查卡`, `Linked check card to "${attachTargetTerm.term}"`),
            'success',
          );
        } else {
          notify(
            t(lang, `术语「${attachTargetTerm.term}」已关联有效检查卡`, `Term "${attachTargetTerm.term}" already has a linked check card`),
            'info',
          );
        }
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    },
    [selectedCourse, attachTargetTerm, busyRef, setBusy, setError, host, mountedRef, actions, onUpdated, setAttachSearchFocused, setAttachTargetTerm, setSubMode, notify, lang, setTermsData],
  );

  return {
    handleToggleAlignment, handleRestoreAlignment, handlePractiseWeakFocus, saveMethod, handleJumpStage,
    handleRenameConfirmed, handleSaveExamDate, handleToggleActive, handleOpenMergePicker, handleMergeConfirmed,
    handleToggleTerm, handleClearTermsConfirmed, performAttachSearch, openAttachCard, handleAttachCard,
  };
}
