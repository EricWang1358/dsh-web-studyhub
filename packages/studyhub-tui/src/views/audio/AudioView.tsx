import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { KeyScope, useKeyScope } from '../../input/hooks.js';
import type { KeyHint, StudySnapshot, ViewProps } from '../../types/contracts.js';
import { t, useTuiStore } from '../../state/store.js';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { useInputCapture } from '../../components/focus.js';
import { useFooterHints } from '../../components/hooks.js';
import { useTheme } from '../../theme/tokens.js';
import { currentCourse } from '../../shell/data.js';
import { useShellActions } from '../../shell/actions.js';
import { truncateDisplay } from '../../render/cjk.js';
import { atomicWriteExportText, defaultBackupFilePath } from '../../host/atomic-write.js';
import { cleanPathInput, tryAction } from '../../host/sample-actions.js';
import { completeFsPath, expandHomePath } from '../sources/path-complete.js';
import { AudioDialogs } from './AudioDialogs.js';
import { AudioScreen } from './AudioScreen.js';
import {
  AUDIO_EXTS, AUDIO_JOB_TYPES, COMPLETED_JOB_STATUSES, MAX_SUBTITLE_BYTES, PROVIDERS, RETRYABLE_JOB_STATUSES, SUBTITLE_EXTS,
  countPendingCorrections, fetchAudioSourceDetail, formatAudioTranscriptMarkdown, formatPreflightToast,
  isAudioSourceRecord, mapAudioSourceRecord, readTextField, resultMatchesFilter,
} from './audio-model.js';
import type {
  AudioJobItem, AudioOverlay, AudioPreflightInfo, AudioRecordLike, AudioResultItem, AudioSettingsInfo, AudioUsageInfo,
  ImportField, LeftListItem, PendingCorrectionsSummary, SubtitleField,
} from './audio-model.js';

export { countPendingCorrections, fetchAudioSourceDetail, formatAudioTranscriptMarkdown, isAudioSourceRecord, mapAudioSourceRecord } from './audio-model.js';
export type { AudioResultItem, AudioTranscriptSegment, FormatAudioTranscriptMarkdownParams, PendingCorrectionSample, PendingCorrectionsSummary } from './audio-model.js';

const CLAIMED_KEYS: readonly string[] = Object.freeze(['i', 'u', 'p', 'R', 's', 't', 'g', 'c', '/', 'x']);

export const AudioView: React.FC<ViewProps> = memo(function AudioView({
  host,
  width,
  height,
  isActive,
}) {
  const theme = useTheme();
  const lang = useTuiStore((s) => s.preferences.language);
  const asciiMode = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const snapshot = useTuiStore((s) => s.snapshot);
  const bindingRoot = useTuiStore((s) => s.binding?.root);
  const snapshotRoot = useTuiStore((s) => s.snapshot?.root);
  const navigate = useTuiStore((s) => s.navigate);
  const notify = useTuiStore((s) => s.notify);
  const { refresh } = useShellActions();

  const focusCourse = currentCourse(snapshot);

  const [audioSettings, setAudioSettings] = useState<AudioSettingsInfo | null>(null);
  const [preflight, setPreflight] = useState<AudioPreflightInfo | null>(null);
  const [usage, setUsage] = useState<AudioUsageInfo | null>(null);
  const [results, setResults] = useState<AudioResultItem[]>([]);
  const [resultsError, setResultsError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [filterEditing, setFilterEditing] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [activePane, setActivePane] = useState<'left' | 'right'>('left');
  const [activeTranscript, setActiveTranscript] = useState<{ id: string; text: string; detail?: AudioResultItem | null }>({
    id: '',
    text: '',
    detail: null,
  });
  const [detailError, setDetailError] = useState<{ id: string; message: string } | null>(null);
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);

  const [overlay, setOverlay] = useState<AudioOverlay>('none');
  const [confirmReview, setConfirmReview] = useState<{ sourceId: string; title: string; pending: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const exportBusyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      busyRef.current = false;
    };
  }, []);

  // Import modal state
  const [importField, setImportField] = useState<ImportField>('path');
  const [audioPath, setAudioPath] = useState('');
  const [audioTitle, setAudioTitle] = useState('');
  const [audioCourse, setAudioCourse] = useState(focusCourse || '');
  const [pathMatches, setPathMatches] = useState<string[]>([]);
  const cachedCompletionRef = useRef<{ input: string; completed: string } | null>(null);

  // Subtitle modal state
  const [subtitleField, setSubtitleField] = useState<SubtitleField>('path');
  const [subtitlePath, setSubtitlePath] = useState('');
  const [subtitleCourse, setSubtitleCourse] = useState(focusCourse || '');
  const [subtitleMatches, setSubtitleMatches] = useState<string[]>([]);
  const cachedSubCompletionRef = useRef<{ input: string; completed: string } | null>(null);

  // Settings modal state
  const [providerIdx, setProviderIdx] = useState(0);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [testReport, setTestReport] = useState<Record<string, { ok?: boolean; message?: string }> | null>(null);

  const loadAudioData = useCallback(async () => {
    setLoadingList(true);
    let timeZone: string | undefined;
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    } catch {
      timeZone = undefined;
    }
    const [settingsRes, snapRes, preflightRes, usageRes] = await Promise.all([
      tryAction<AudioSettingsInfo>(host, 'audio.settings.get', {}),
      tryAction<StudySnapshot>(host, 'snapshot', {}),
      tryAction<AudioPreflightInfo>(host, 'audio.preflight', {}),
      tryAction<AudioUsageInfo>(host, 'audio.usage', timeZone ? { timeZone } : {}),
    ]);
    if (!mountedRef.current) return;
    setLoadingList(false);
    if (settingsRes.ok && settingsRes.value) setAudioSettings(settingsRes.value);
    if (snapRes.ok && snapRes.value) {
      const sources = Array.isArray(snapRes.value.sources) ? snapRes.value.sources : [];
      const mapped: AudioResultItem[] = [];
      for (const src of sources) {
        if (src && typeof src === 'object' && isAudioSourceRecord(src as Record<string, unknown>)) {
          const item = mapAudioSourceRecord(src as Record<string, unknown>);
          if (item.id) mapped.push(item);
        }
      }
      setResultsError(null);
      setResults(mapped);
    } else if (!snapRes.ok) {
      setResultsError(snapRes.error?.message || t(lang, '加载音频转写结果失败', 'Failed to load audio transcripts'));
    } else {
      setResultsError(null);
      setResults([]);
    }
    if (preflightRes.ok && preflightRes.value) setPreflight(preflightRes.value);
    if (usageRes.ok && usageRes.value) setUsage(usageRes.value);
  }, [host, lang]);

  useEffect(() => {
    if (!isActive) return;
    void loadAudioData();
  }, [isActive, loadAudioData]);

  const audioJobs = useMemo<AudioJobItem[]>(() => {
    const rawJobs = Array.isArray(snapshot?.jobs) ? snapshot.jobs : [];
    const items: AudioJobItem[] = [];
    for (const raw of rawJobs) {
      if (!raw || typeof raw !== 'object') continue;
      const contract = (raw.contract && typeof raw.contract === 'object' ? raw.contract : undefined) as
        | Record<string, unknown>
        | undefined;
      const type = String(raw.type ?? raw.kind ?? '');
      const contractKind = String(contract?.kind ?? '');
      const isAudio = AUDIO_JOB_TYPES.has(type) || contractKind === 'audio-import';
      if (!isAudio) continue;
      const status = String(contract?.status ?? raw.status ?? 'unknown').toLowerCase();
      if (COMPLETED_JOB_STATUSES.has(status)) continue;
      const id = String(raw.id ?? contract?.jobId ?? '');
      if (!id) continue;
      const retryJobId = String(contract?.attemptId ?? raw.id ?? contract?.jobId ?? id);
      const title =
        readTextField(raw.filename) ||
        readTextField(raw.title) ||
        readTextField(contract?.title) ||
        id;
      const phase = readTextField(raw.phase) || readTextField(contract?.stage) || readTextField(raw.stage);
      const error = readTextField(raw.error) || readTextField(contract?.error) || readTextField(raw.message);
      const retryable = RETRYABLE_JOB_STATUSES.has(status);
      items.push({ id, retryJobId, title, status, phase: phase || undefined, error: error || undefined, retryable });
    }
    return items;
  }, [snapshot?.jobs]);

  const normalizedFilter = filterQuery.trim().toLowerCase();
  const filteredResults = useMemo(
    () => (normalizedFilter ? results.filter((r) => resultMatchesFilter(r, normalizedFilter)) : results),
    [results, normalizedFilter],
  );

  const leftItems = useMemo<LeftListItem[]>(() => {
    const out: LeftListItem[] = audioJobs.map((job) => ({ kind: 'job', id: `job:${job.id}`, job }));
    for (const r of filteredResults) {
      out.push({ kind: 'result', id: `res:${r.id}`, result: r });
    }
    return out;
  }, [audioJobs, filteredResults]);

  useEffect(() => {
    if (selectedIndex >= leftItems.length) {
      setSelectedIndex(Math.max(0, leftItems.length - 1));
    }
  }, [leftItems.length, selectedIndex]);

  const selectedItem = leftItems[selectedIndex];
  const selectedJob = selectedItem?.kind === 'job' ? selectedItem.job : undefined;
  const selectedResult = selectedItem?.kind === 'result' ? selectedItem.result : undefined;

  const correctionsSummary = useMemo<PendingCorrectionsSummary>(() => {
    if (!selectedResult) return { pending: 0, applied: 0, items: [] };
    const lookupPool = [
      ...(Array.isArray(snapshot?.sources) ? (snapshot.sources as AudioRecordLike[]) : []),
      ...(results as AudioRecordLike[]),
    ];
    return countPendingCorrections(selectedResult as AudioRecordLike, lookupPool);
  }, [selectedResult, snapshot?.sources, results]);

  // Load selected transcript detail on demand (bounded to 1 active transcript — memory NFR)
  useEffect(() => {
    if (!isActive || !selectedResult) {
      setActiveTranscript({ id: '', text: '', detail: null });
      setDetailError(null);
      setLoadingDetailId(null);
      return;
    }
    const inlineText = selectedResult.transcript || selectedResult.text;
    if (typeof inlineText === 'string' && inlineText) {
      setDetailError(null);
      setLoadingDetailId(null);
      setActiveTranscript({ id: selectedResult.id, text: inlineText, detail: selectedResult });
      return;
    }
    if (activeTranscript.id === selectedResult.id && (!detailError || detailError.id !== selectedResult.id)) return;
    let cancelled = false;
    setLoadingDetailId(selectedResult.id);
    setDetailError(null);
    void fetchAudioSourceDetail(host, selectedResult.id).then((res) => {
      if (cancelled) return;
      setLoadingDetailId(null);
      if (res.ok && res.value) {
        setDetailError(null);
        setActiveTranscript({
          id: selectedResult.id,
          text: String(res.value.transcript || res.value.text || ''),
          detail: res.value,
        });
      } else {
        setDetailError({
          id: selectedResult.id,
          message: res.error?.message || t(lang, '加载转写正文失败', 'Failed to load transcript detail'),
        });
        setActiveTranscript({ id: '', text: '', detail: null });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [host, isActive, selectedResult, activeTranscript.id, detailError, lang]);

  // Pre-fetch path completions while typing audio path
  useEffect(() => {
    if (!isActive || overlay !== 'import' || importField !== 'path') return;
    let cancelled = false;
    void completeFsPath(cleanPathInput(audioPath), { extensions: AUDIO_EXTS }).then((res) => {
      if (cancelled) return;
      cachedCompletionRef.current = { input: audioPath, completed: res.completed };
      setPathMatches(res.matches.slice(0, 6));
    });
    return () => {
      cancelled = true;
    };
  }, [isActive, overlay, importField, audioPath]);

  // Pre-fetch path completions while typing subtitle path
  useEffect(() => {
    if (!isActive || overlay !== 'subtitle' || subtitleField !== 'path') return;
    let cancelled = false;
    void completeFsPath(cleanPathInput(subtitlePath), { extensions: SUBTITLE_EXTS }).then((res) => {
      if (cancelled) return;
      cachedSubCompletionRef.current = { input: subtitlePath, completed: res.completed };
      setSubtitleMatches(res.matches.slice(0, 6));
    });
    return () => {
      cancelled = true;
    };
  }, [isActive, overlay, subtitleField, subtitlePath]);

  const handleTabComplete = useCallback((val: string) => {
    const cached = cachedCompletionRef.current;
    if (cached && cached.input === val && cached.completed && cached.completed !== val) {
      return cached.completed;
    }
    void completeFsPath(cleanPathInput(val), { extensions: AUDIO_EXTS }).then((res) => {
      cachedCompletionRef.current = { input: res.completed, completed: res.completed };
      setPathMatches(res.matches.slice(0, 6));
      if (res.completed && res.completed !== val) setAudioPath(res.completed);
    });
    return undefined;
  }, []);

  const handleSubtitleTabComplete = useCallback((val: string) => {
    const cached = cachedSubCompletionRef.current;
    if (cached && cached.input === val && cached.completed && cached.completed !== val) {
      return cached.completed;
    }
    void completeFsPath(cleanPathInput(val), { extensions: SUBTITLE_EXTS }).then((res) => {
      cachedSubCompletionRef.current = { input: res.completed, completed: res.completed };
      setSubtitleMatches(res.matches.slice(0, 6));
      if (res.completed && res.completed !== val) setSubtitlePath(res.completed);
    });
    return undefined;
  }, []);

  const handleImportSubmit = useCallback(async () => {
    if (busy) return;
    const expanded = expandHomePath(cleanPathInput(audioPath));
    if (!expanded) {
      notify(t(lang, '请输入音频文件路径', 'Please enter an audio file path'), 'warning');
      return;
    }
    const absPath = isAbsolute(expanded) ? expanded : resolve(process.cwd(), expanded);
    setBusy(true);
    const res = await tryAction<{ jobId?: string; id?: string }>(host, 'audio.import', {
      path: absPath,
      ...(audioTitle.trim() ? { title: audioTitle.trim() } : {}),
      ...(audioCourse.trim() ? { courses: [audioCourse.trim()] } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      notify(res.error?.message || t(lang, '音频导入失败', 'Audio import failed'), 'error');
      return;
    }
    setOverlay('none');
    setAudioPath('');
    setAudioTitle('');
    await refresh();
    const jobId = res.value?.jobId || res.value?.id;
    notify(t(lang, '音频转写任务已启动', 'Audio transcription job started'), 'success');
    if (jobId) navigate('tasks', { jobId });
  }, [busy, audioPath, audioTitle, audioCourse, host, lang, notify, refresh, navigate]);

  const handleSubtitleSubmit = useCallback(async () => {
    if (busy) return;
    const expanded = expandHomePath(cleanPathInput(subtitlePath));
    if (!expanded) {
      notify(t(lang, '请输入字幕文件路径', 'Please enter a subtitle file path'), 'warning');
      return;
    }
    const absPath = isAbsolute(expanded) ? expanded : resolve(process.cwd(), expanded);
    const ext = extname(absPath).toLowerCase();
    if (!SUBTITLE_EXTS.includes(ext)) {
      notify(
        t(lang, '不支持的字幕格式；支持 .srt / .vtt / .txt / .json', 'Unsupported subtitle format; supported: .srt, .vtt, .txt, .json'),
        'warning',
      );
      return;
    }
    setBusy(true);
    let text = '';
    try {
      const info = await stat(absPath);
      if (info.size > MAX_SUBTITLE_BYTES) {
        setBusy(false);
        notify(t(lang, '字幕文件超过 8MB 上限', 'Subtitle file exceeds 8MB limit'), 'warning');
        return;
      }
      text = await readFile(absPath, 'utf8');
    } catch (err) {
      setBusy(false);
      notify(
        t(
          lang,
          `读取字幕文件失败: ${err instanceof Error ? err.message : String(err)}`,
          `Failed to read subtitle file: ${err instanceof Error ? err.message : String(err)}`,
        ),
        'error',
      );
      return;
    }

    const res = await tryAction<{ jobId?: string; id?: string }>(host, 'audio.subtitles.import', {
      filename: basename(absPath),
      text,
      ...(subtitleCourse.trim() ? { course: subtitleCourse.trim() } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      notify(res.error?.message || t(lang, '字幕导入失败', 'Subtitle import failed'), 'error');
      return;
    }
    setOverlay('none');
    setSubtitlePath('');
    await Promise.all([refresh(), loadAudioData()]);
    const jobId = res.value?.jobId || res.value?.id;
    notify(t(lang, '字幕校对任务已启动', 'Subtitle import job started'), 'success');
    if (jobId) navigate('tasks', { jobId });
  }, [busy, subtitlePath, subtitleCourse, host, lang, notify, refresh, loadAudioData, navigate]);

  const handlePreflight = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    const res = await tryAction<AudioPreflightInfo>(host, 'audio.preflight', {});
    setBusy(false);
    if (!res.ok || !res.value) {
      notify(res.error?.message || t(lang, '音频预检失败', 'Audio preflight failed'), 'error');
      return;
    }
    setPreflight(res.value);
    const tone = res.value.transcription || res.value.live ? 'success' : 'warning';
    notify(formatPreflightToast(res.value, lang, asciiMode), tone);
  }, [busy, host, lang, asciiMode, notify]);

  const handleRetryJob = useCallback(async () => {
    if (busy) return;
    if (!selectedJob || !selectedJob.retryable) {
      notify(
        t(lang, '请先选择一条失败或已取消的音频任务', 'No failed or canceled audio job selected'),
        'warning',
      );
      return;
    }
    setBusy(true);
    const res = await tryAction<{ jobId?: string; id?: string }>(host, 'audio.retry', {
      jobId: selectedJob.retryJobId,
    });
    setBusy(false);
    if (!res.ok) {
      notify(res.error?.message || t(lang, '重试音频任务失败', 'Failed to retry audio job'), 'error');
      return;
    }
    await Promise.all([refresh(), loadAudioData()]);
    notify(t(lang, '已重新启动音频任务', 'Audio job retry started'), 'success');
  }, [busy, selectedJob, host, lang, notify, refresh, loadAudioData]);

  const handleSaveKey = useCallback(async () => {
    if (busy) return;
    const chosen = PROVIDERS[providerIdx] ?? PROVIDERS[0];
    setBusy(true);
    const res = await tryAction<AudioSettingsInfo>(host, 'audio.settings.set', {
      [chosen.field]: apiKeyInput.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      notify(res.error?.message || t(lang, '保存音频设置失败', 'Failed to save audio settings'), 'error');
      return;
    }
    if (res.value) setAudioSettings(res.value);
    setApiKeyInput('');
    notify(t(lang, '已保存转写服务密钥', 'Transcription key saved'), 'success');
    void loadAudioData();
  }, [busy, providerIdx, host, apiKeyInput, notify, lang, loadAudioData]);

  const handleTestProviders = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    const res = await tryAction<Record<string, { ok?: boolean; message?: string }>>(host, 'audio.test', {});
    setBusy(false);
    if (!res.ok) {
      notify(res.error?.message || t(lang, '连通性测试失败', 'Connectivity test failed'), 'error');
      return;
    }
    setTestReport(res.value ?? {});
    notify(t(lang, '转写服务检测完成', 'Provider test complete'), 'info');
  }, [busy, host, lang, notify]);

  const handleReviewTrigger = useCallback(() => {
    if (busyRef.current || busy) return;
    if (!selectedResult) {
      notify(t(lang, '请先选择一条转写记录', 'Please select a transcript first'), 'info');
      return;
    }
    if (correctionsSummary.pending === 0) {
      notify(
        t(lang, '当前逐字稿没有待复核的存疑处', 'No pending uncertain corrections for this transcript'),
        'info',
      );
      return;
    }
    setConfirmReview({
      sourceId: String(selectedResult.sourceId || selectedResult.id),
      title: String(selectedResult.title || selectedResult.id),
      pending: correctionsSummary.pending,
    });
  }, [busy, selectedResult, correctionsSummary.pending, lang, notify]);

  const handleStartReview = useCallback(
    async (sourceId: string) => {
      if (busyRef.current || busy) return;
      busyRef.current = true;
      setBusy(true);
      try {
        const res = await tryAction<{ id?: string; jobId?: string }>(host, 'audio.corrections.review', { sourceId });
        if (!mountedRef.current) return;
        if (!res.ok) {
          notify(res.error?.message || t(lang, '启动存疑复核任务失败', 'Failed to start corrections review job'), 'error');
          return;
        }
        await Promise.all([loadAudioData(), refresh()]);
        if (!mountedRef.current) return;
        notify(t(lang, '已启动存疑复核任务', 'Started corrections review job'), 'success');
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    },
    [busy, host, lang, notify, loadAudioData, refresh],
  );

  const handleExportMarkdown = useCallback(async () => {
    if (exportBusyRef.current) return;
    if (!selectedResult) {
      notify(
        t(lang, '请先选择一条音频转写记录', 'Select an audio transcript first'),
        'info',
      );
      return;
    }
    exportBusyRef.current = true;
    const ell = asciiMode ? '...' : '…';
    try {
      let detail: AudioResultItem | null = null;
      if (activeTranscript.id === selectedResult.id && activeTranscript.detail) {
        detail = activeTranscript.detail;
      } else if (
        (typeof selectedResult.text === 'string' && selectedResult.text.length > 0) ||
        (typeof selectedResult.transcript === 'string' && selectedResult.transcript.length > 0) ||
        (Array.isArray(selectedResult.segments) && selectedResult.segments.length > 0)
      ) {
        detail = selectedResult;
      } else {
        const detailRes = await fetchAudioSourceDetail(host, selectedResult.id);
        if (!mountedRef.current) return;
        if (!detailRes.ok || !detailRes.value) {
          const msg = detailRes.error?.message || t(lang, '加载转写正文失败', 'Failed to load transcript detail');
          setDetailError({ id: selectedResult.id, message: msg });
          notify(t(lang, `导出转写失败: ${msg}`, `Failed to export transcript: ${msg}`), 'error');
          return;
        }
        detail = detailRes.value;
        setDetailError(null);
        setActiveTranscript({
          id: selectedResult.id,
          text: String(detailRes.value.transcript || detailRes.value.text || ''),
          detail: detailRes.value,
        });
      }

      const markdown = formatAudioTranscriptMarkdown({
        result: selectedResult,
        detail,
        lang,
        generatedAt: new Date(),
      });

      const rawRoot =
        bindingRoot?.trim() ||
        host.getLibraryRoot?.()?.trim() ||
        host.getConfig?.()?.libraryRoot?.trim() ||
        snapshotRoot?.trim() ||
        '';
      const baseDir = rawRoot ? resolve(rawRoot) : process.cwd();
      const exportSlugLabel = String(
        detail?.title ||
          selectedResult.title ||
          selectedResult.courses?.[0] ||
          selectedResult.course ||
          selectedResult.id ||
          '',
      ).trim();
      const rawTargetPath = defaultBackupFilePath(baseDir, 'studyhub-audio', 'md', exportSlugLabel || undefined);

      const { path: targetPath } = await atomicWriteExportText(rawTargetPath, markdown);
      if (!mountedRef.current) return;
      const arrow = asciiMode ? '->' : '→';
      const label = truncateDisplay(String(detail?.title || selectedResult.title || selectedResult.id), 28, ell);
      notify(
        t(
          lang,
          `已导出逐字稿「${label}」 ${arrow} ${targetPath}`,
          `Exported transcript "${label}" ${arrow} ${targetPath}`,
        ),
        'success',
      );
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      notify(t(lang, `导出转写失败: ${msg}`, `Failed to export transcript: ${msg}`), 'error');
    } finally {
      exportBusyRef.current = false;
    }
  }, [activeTranscript, asciiMode, bindingRoot, host, lang, notify, selectedResult, snapshotRoot]);

  const configuredProviders = useMemo(() => {
    if (!audioSettings) return [];
    const list: string[] = [];
    if (audioSettings.siliconflowKey?.set) list.push('硅基流动 SenseVoice');
    if (audioSettings.groqKey?.set) list.push('Groq Whisper');
    if (audioSettings.freeKey?.set) list.push('Gemini Free');
    if (audioSettings.paidKey?.set) list.push('Gemini Paid');
    return list;
  }, [audioSettings]);

  useInputCapture(isActive && (overlay !== 'none' || confirmReview !== null || filterEditing));

  const hints: KeyHint[] = useMemo(
    () => [
      ...(selectedItem ? [activePane === 'right'
        ? { key: 'Esc', label: t(lang, '返回列表', 'Back to list') }
        : { key: 'Enter', label: t(lang, '查看详情', 'Detail') }] : []),
      { key: 'i', label: t(lang, '导入音频', 'Import Audio') },
      { key: 'u', label: t(lang, '导入字幕', 'Subtitles') },
      { key: 'p', label: t(lang, '预检', 'Preflight') },
      { key: 'c', label: t(lang, '复核存疑', 'Review') },
      { key: 'R', label: t(lang, '重试任务', 'Retry Job') },
      { key: 's', label: t(lang, '转写设置', 'Providers') },
      { key: 't', label: t(lang, '测试连通', 'Test Keys') },
      { key: 'g', label: t(lang, '据此出题', 'Generate') },
      { key: 'Ctrl+R', label: t(lang, '刷新', 'Refresh') },
      { key: '/', label: t(lang, '筛选', 'Filter') },
      { key: 'x', label: t(lang, '导出MD', 'Export') },
      ...(activePane === 'left' && filterQuery ? [{ key: 'Esc', label: t(lang, '清筛选', 'Clear') }] : []),
    ],
    [lang, filterQuery, activePane, selectedItem],
  );
  useFooterHints(hints, isActive);

  const pageActive = useKeyScope({
    id: 'AudioView:main',
    active: isActive,
    keys: CLAIMED_KEYS,
    onKey: (input, key) => {
      if (activePane === 'right' && (key.escape || key.leftArrow || key.tab)) {
        setActivePane('left');
        return true;
      }
      if (activePane === 'left' && selectedItem && (key.rightArrow || key.tab)) {
        setActivePane('right');
        return true;
      }
      if (key.escape && filterQuery) {
        setFilterQuery('');
        setSelectedIndex(0);
        return true;
      }
      if (input === '/' && !key.ctrl && !key.meta) {
        setActivePane('left');
        setFilterEditing(true);
        return true;
      }
      if (input === 'x' && !key.ctrl && !key.meta) {
        void handleExportMarkdown();
        return true;
      }
      if (input === 'i') {
        setImportField('path');
        setOverlay('import');
        return true;
      }
      if (input === 'u' && !key.ctrl && !key.meta) {
        setSubtitleField('path');
        setOverlay('subtitle');
        return true;
      }
      if (input === 'p') {
        void handlePreflight();
        return true;
      }
      if (input === 'c') {
        handleReviewTrigger();
        return true;
      }
      if (input === 'R') {
        void handleRetryJob();
        return true;
      }
      if (input === 's') {
        setOverlay('settings');
        return true;
      }
      if (input === 't') {
        void handleTestProviders();
        return true;
      }
      if (key.ctrl && input === 'r') {
        setDetailError(null);
        setActiveTranscript({ id: '', text: '', detail: null });
        void Promise.all([loadAudioData(), refresh()]);
        return true;
      }
      if (input === 'g' && selectedResult) {
        const targetId = selectedResult.sourceId || selectedResult.id;
        navigate('generate', {
          sourceIds: [targetId],
          ...(selectedResult.courses?.[0] ? { course: selectedResult.courses[0] } : focusCourse ? { course: focusCourse } : {}),
        });
        return true;
      }
      return false;
    },
  });

  const ell = asciiMode ? '...' : '…';
  return (
    <AudioScreen
      width={width} height={height} isActive={isActive} theme={theme} lang={lang} asciiMode={asciiMode}
      preflight={preflight} usage={usage} results={results} resultsError={resultsError}
      filterQuery={filterQuery} setFilterQuery={setFilterQuery} filterEditing={filterEditing}
      setFilterEditing={setFilterEditing} setSelectedIndex={setSelectedIndex} selectedIndex={selectedIndex}
      activePane={activePane} setActivePane={setActivePane} activeTranscript={activeTranscript}
      detailError={detailError} loadingDetailId={loadingDetailId} loadingList={loadingList}
      audioJobs={audioJobs} normalizedFilter={normalizedFilter} filteredResults={filteredResults}
      leftItems={leftItems} selectedJob={selectedJob} selectedResult={selectedResult}
      correctionsSummary={correctionsSummary} configuredProviders={configuredProviders}
      pageActive={pageActive}
    >
      <AudioDialogs
        isActive={isActive} theme={theme} lang={lang} asciiMode={asciiMode} audioSettings={audioSettings}
        overlay={overlay} setOverlay={setOverlay} busy={busy} importField={importField}
        setImportField={setImportField} audioPath={audioPath} setAudioPath={setAudioPath}
        audioTitle={audioTitle} setAudioTitle={setAudioTitle} audioCourse={audioCourse}
        setAudioCourse={setAudioCourse} pathMatches={pathMatches} subtitleField={subtitleField}
        setSubtitleField={setSubtitleField} subtitlePath={subtitlePath} setSubtitlePath={setSubtitlePath}
        subtitleCourse={subtitleCourse} setSubtitleCourse={setSubtitleCourse} subtitleMatches={subtitleMatches}
        setProviderIdx={setProviderIdx} providerIdx={providerIdx} apiKeyInput={apiKeyInput}
        setApiKeyInput={setApiKeyInput} testReport={testReport} handleTabComplete={handleTabComplete}
        handleSubtitleTabComplete={handleSubtitleTabComplete} handleImportSubmit={handleImportSubmit}
        handleSubtitleSubmit={handleSubtitleSubmit} handleSaveKey={handleSaveKey}
        handleTestProviders={handleTestProviders}
      />
      {confirmReview ? (
        <KeyScope id="audio:confirm-review" opaque>
          <ConfirmDialog
            title={t(lang, 'AI 复核转写存疑处', 'AI Review Uncertain Corrections')}
            message={t(
              lang,
              `将为「${truncateDisplay(confirmReview.title, 36, ell)}」调用已配置的文本模型，在后台任务中复核 ${confirmReview.pending} 处存疑项。确认继续吗？`,
              `Will invoke the configured text model in a background job to review ${confirmReview.pending} uncertain item(s) for "${truncateDisplay(confirmReview.title, 36, ell)}". Continue?`,
            )}
            confirmLabel={t(lang, '开始复核', 'Start Review')}
            cancelLabel={t(lang, '取消', 'Cancel')}
            width={60}
            isActive={isActive && overlay === 'none'}
            onConfirm={() => {
              const target = confirmReview;
              setConfirmReview(null);
              void handleStartReview(target.sourceId);
            }}
            onCancel={() => setConfirmReview(null)}
          />
        </KeyScope>
      ) : null}
    </AudioScreen>
  );
});
