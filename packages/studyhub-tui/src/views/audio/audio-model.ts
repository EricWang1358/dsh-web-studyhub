import type { HostCallResult, HostClient, UiLanguage } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import type { PillStatus } from '../../components/Badge.js';
import { todayLocalYmd } from '../../host/atomic-write.js';
import { tryAction } from '../../host/sample-actions.js';

export interface AudioKeyState {
  set?: boolean;
  hint?: string;
}

export interface AudioSettingsInfo {
  freeKey?: AudioKeyState;
  paidKey?: AudioKeyState;
  groqKey?: AudioKeyState;
  siliconflowKey?: AudioKeyState;
  textProvider?: string;
  transcribeModel?: string;
  groqTranscribeModel?: string;
  siliconflowTranscribeModel?: string;
  [k: string]: unknown;
}

export interface AudioPreflightInfo {
  providers?: {
    free?: boolean;
    paid?: boolean;
    groq?: boolean;
    siliconflow?: boolean;
    [k: string]: boolean | undefined;
  };
  transcription?: boolean;
  first?: string | null;
  reason?: string | null;
  text?: boolean;
  textProvider?: string;
  live?: boolean;
  liveProvider?: string | null;
  liveReason?: string;
  liveLocal?: { supported?: boolean; ready?: boolean };
  liveLoopback?: { supported?: boolean; ready?: boolean };
  [k: string]: unknown;
}

interface AudioUsageModel {
  model: string;
  used?: number;
  limit?: number | null;
  remaining?: number | null;
  source?: string;
}

interface AudioUsageProvider {
  tier: string;
  configured?: boolean;
  today?: {
    requests?: number;
    success?: number;
    failures?: number;
    limited?: number;
    inputTokens?: number;
    outputTokens?: number;
    cachedInputTokens?: number;
    outputUnknown?: number;
    audioSeconds?: number;
  };
  total?: { requests?: number };
  models?: AudioUsageModel[];
}

export interface AudioUsageInfo {
  updatedAt?: number;
  since?: number | null;
  timeZone?: string;
  providers?: AudioUsageProvider[];
  other?: { today?: { requests?: number }; total?: { requests?: number } };
  [k: string]: unknown;
}

export interface AudioTranscriptSegment {
  start?: number;
  startSec?: number;
  end?: number;
  endSec?: number;
  timestamp?: string;
  speaker?: string;
  text?: string;
  en?: string;
  zh?: string;
}

export interface AudioResultItem {
  id: string;
  title?: string;
  text?: string;
  transcript?: string;
  course?: string;
  courses?: string[];
  fileName?: string;
  filename?: string;
  sourceId?: string;
  durationSec?: number;
  duration?: number;
  provider?: string;
  language?: string;
  createdAt?: string;
  segments?: ReadonlyArray<AudioTranscriptSegment>;
  audio?: AudioRecordLike['audio'] & {
    provider?: string;
    language?: string;
    fileName?: string;
    filename?: string;
    durationSec?: number;
  };
  corrections?: AudioCorrectionsData | ReadonlyArray<PendingCorrectionSample>;
  [k: string]: unknown;
}

export interface AudioJobItem {
  id: string;
  retryJobId: string;
  title: string;
  status: string;
  phase?: string;
  error?: string;
  retryable: boolean;
}

export type LeftListItem =
  | { kind: 'job'; id: string; job: AudioJobItem }
  | { kind: 'result'; id: string; result: AudioResultItem };

export type AudioOverlay = 'none' | 'import' | 'subtitle' | 'settings';
export type ImportField = 'path' | 'title' | 'course';
export type SubtitleField = 'path' | 'course';
type ProviderKeyField = 'siliconflowKey' | 'groqKey' | 'freeKey' | 'paidKey';

export const AUDIO_EXTS = ['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac', '.webm'];
export const SUBTITLE_EXTS = ['.srt', '.vtt', '.txt', '.json'];
export const MAX_SUBTITLE_BYTES = 8 * 1024 * 1024;

export function isAudioSourceRecord(src: Record<string, unknown>): boolean {
  if (src.archived === true) return false;
  if (src.audio && typeof src.audio === 'object') return true;
  if (typeof src.id === 'string' && /^(audio|subtitle|live)-/.test(src.id)) return true;
  const prov = typeof src.provenance === 'string' ? src.provenance : '';
  const fmt = typeof src.format === 'string' ? src.format : '';
  return prov === 'audio' || prov === 'audio-transcript' || fmt === 'audio' || fmt === 'srt' || fmt === 'vtt';
}

export function mapAudioSourceRecord(raw: Record<string, unknown>): AudioResultItem {
  const audio = raw.audio && typeof raw.audio === 'object' ? (raw.audio as Record<string, unknown>) : undefined;
  const courses = Array.isArray(raw.courses) ? raw.courses.filter((c): c is string => typeof c === 'string') : [];
  const course = typeof raw.course === 'string' ? raw.course : courses[0];
  const fileName =
    (typeof raw.fileName === 'string' && raw.fileName) ||
    (typeof raw.filename === 'string' && raw.filename) ||
    (typeof audio?.fileName === 'string' && audio.fileName) ||
    (typeof audio?.filename === 'string' && audio.filename) ||
    undefined;
  const durationSec =
    typeof raw.durationSec === 'number'
      ? raw.durationSec
      : typeof raw.duration === 'number'
        ? raw.duration
        : typeof audio?.durationSec === 'number'
          ? audio.durationSec
          : typeof audio?.seconds === 'number'
            ? audio.seconds
            : undefined;
  const provider =
    (typeof raw.provider === 'string' && raw.provider) ||
    (typeof audio?.provider === 'string' && audio.provider) ||
    (typeof audio?.textProvider === 'string' && audio.textProvider) ||
    undefined;
  const createdAt =
    (typeof raw.createdAt === 'string' && raw.createdAt) ||
    (typeof audio?.importedAt === 'string' && audio.importedAt) ||
    undefined;
  const text = typeof raw.text === 'string' ? raw.text : undefined;
  const transcript = typeof raw.transcript === 'string' ? raw.transcript : text;
  const id = String(raw.id ?? '');
  return {
    ...raw,
    id,
    sourceId: typeof raw.sourceId === 'string' ? raw.sourceId : id,
    ...(courses.length > 0 ? { courses } : {}),
    ...(course ? { course } : {}),
    ...(fileName ? { fileName, filename: fileName } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(provider ? { provider } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(transcript !== undefined ? { transcript } : {}),
  } as AudioResultItem;
}

export async function fetchAudioSourceDetail(
  host: HostClient,
  sourceId: string,
): Promise<HostCallResult<AudioResultItem>> {
  const targetId = sourceId.trim();
  if (!targetId) {
    return { ok: false, error: { message: 'Audio source ID is required', code: 'INVALID_ARGS' } };
  }
  const srcRes = await tryAction<Record<string, unknown>>(host, 'source.get', {
    id: targetId,
    offset: 0,
    limit: 60000,
  });
  if (!srcRes.ok || !srcRes.value || typeof srcRes.value !== 'object') {
    return srcRes as HostCallResult<AudioResultItem>;
  }
  let fullText = typeof srcRes.value.text === 'string' ? srcRes.value.text : '';
  const totalChars = typeof srcRes.value.chars === 'number' ? srcRes.value.chars : fullText.length;
  const maxChars = Math.min(totalChars, 300_000);
  let offset = fullText.length;
  for (let chunk = 0; chunk < 4 && offset > 0 && offset < maxChars; chunk += 1) {
    const nextRes = await tryAction<Record<string, unknown>>(host, 'source.get', {
      id: targetId,
      offset,
      limit: 60000,
    });
    const part = nextRes.ok && typeof nextRes.value?.text === 'string' ? nextRes.value.text : '';
    if (!part) break;
    fullText += part;
    offset += part.length;
  }
  return {
    ok: true,
    value: mapAudioSourceRecord({ ...srcRes.value, text: fullText, transcript: fullText }),
  };
}

function formatGeneratedDate(generatedAt?: Date | string): string {
  if (typeof generatedAt === 'string' && generatedAt.trim()) {
    return generatedAt.trim();
  }
  const d = generatedAt instanceof Date && !Number.isNaN(generatedAt.getTime()) ? generatedAt : new Date();
  const ymd = todayLocalYmd(d);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${ymd} ${hh}:${mm}`;
}

function formatMmSs(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function resultMatchesFilter(r: AudioResultItem, query: string): boolean {
  if (!query) return true;
  const parts: string[] = [];
  if (typeof r.id === 'string') parts.push(r.id);
  if (typeof r.sourceId === 'string') parts.push(r.sourceId);
  if (typeof r.title === 'string') parts.push(r.title);
  if (typeof r.course === 'string') parts.push(r.course);
  if (Array.isArray(r.courses)) {
    for (const c of r.courses) {
      if (typeof c === 'string') parts.push(c);
    }
  }
  if (typeof r.fileName === 'string') parts.push(r.fileName);
  if (typeof r.filename === 'string') parts.push(r.filename);
  const audioMeta = r.audio && typeof r.audio === 'object' ? (r.audio as Record<string, unknown>) : undefined;
  if (typeof audioMeta?.fileName === 'string') parts.push(audioMeta.fileName);
  if (typeof audioMeta?.filename === 'string') parts.push(audioMeta.filename);
  if (typeof r.transcript === 'string') parts.push(r.transcript);
  if (typeof r.text === 'string') parts.push(r.text);
  if (Array.isArray(r.segments)) {
    for (const seg of r.segments) {
      if (seg && typeof seg === 'object') {
        const segText = typeof seg.text === 'string' ? seg.text : [seg.en, seg.zh].filter(Boolean).join(' ');
        if (segText) parts.push(segText);
      }
    }
  }
  return parts.join('\n').toLowerCase().includes(query);
}

export const AUDIO_JOB_TYPES = new Set([
  'audio-import',
  'audio-batch',
  'audio-subtitles',
  'audio-review',
  'audio-live-save',
  'audio-live-correction',
]);
export const RETRYABLE_JOB_STATUSES = new Set(['failed', 'cancelled', 'canceled', 'interrupted', 'error']);
export const COMPLETED_JOB_STATUSES = new Set(['complete', 'completed', 'done', 'ok', 'succeeded']);

export const PROVIDERS: ReadonlyArray<{ field: ProviderKeyField; tier: string; label: string }> = [
  { field: 'siliconflowKey', tier: 'siliconflow', label: '硅基流动 SenseVoice (推荐/国内直连)' },
  { field: 'groqKey', tier: 'groq', label: 'Groq Whisper' },
  { field: 'freeKey', tier: 'free', label: 'Google Gemini (免费额度)' },
  { field: 'paidKey', tier: 'paid', label: 'Google Gemini (付费密钥)' },
];

export interface PendingCorrectionSample {
  wrong?: string;
  right?: string;
  reason?: string;
  context?: string;
}

export interface PendingCorrectionsSummary {
  pending: number;
  applied: number;
  items: PendingCorrectionSample[];
}

interface CorrectionSkippedEntry {
  wrong?: unknown;
  right?: unknown;
  reason?: unknown;
  context?: unknown;
  skipped?: unknown;
  review?: unknown;
  [k: string]: unknown;
}

interface AudioCorrectionsData {
  applied?: unknown[];
  appliedCount?: number;
  skipped?: CorrectionSkippedEntry[];
  skippedCount?: number;
}

export interface AudioRecordLike {
  id?: string;
  sourceId?: string;
  audio?: {
    sourceIds?: unknown[];
    batch?: { sourceIds?: unknown[] };
    corrections?: AudioCorrectionsData;
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

function safeNum(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function readCorrectionsContainer(
  item: AudioRecordLike | null | undefined,
  sources?: ReadonlyArray<AudioRecordLike> | null,
): AudioCorrectionsData | undefined {
  if (!item || typeof item !== 'object') return undefined;
  if (item.audio?.corrections && typeof item.audio.corrections === 'object') {
    return item.audio.corrections;
  }
  if (!Array.isArray(sources) || sources.length === 0) return undefined;
  const lookupId = String(item.sourceId || item.id || '');
  const matched = lookupId
    ? sources.find((s) => s && typeof s === 'object' && (s.id === lookupId || s.sourceId === lookupId))
    : undefined;
  if (matched?.audio?.corrections && typeof matched.audio.corrections === 'object') {
    return matched.audio.corrections;
  }
  const familyIdsRaw =
    matched?.audio?.sourceIds ??
    matched?.audio?.batch?.sourceIds ??
    item.audio?.sourceIds ??
    item.audio?.batch?.sourceIds;
  if (Array.isArray(familyIdsRaw)) {
    const familyIds = new Set(familyIdsRaw.map((v) => String(v || '')).filter(Boolean));
    const owner = sources.find(
      (s) =>
        s &&
        typeof s === 'object' &&
        s.id &&
        familyIds.has(s.id) &&
        s.audio?.corrections &&
        typeof s.audio.corrections === 'object',
    );
    if (owner?.audio?.corrections) return owner.audio.corrections;
  }
  return undefined;
}

/** Inspect `audio.corrections` (directly or via snapshot source lookup) and count pending low-confidence items. */
export function countPendingCorrections(
  item: AudioRecordLike | null | undefined,
  sources?: ReadonlyArray<AudioRecordLike> | null,
): PendingCorrectionsSummary {
  const corrections = readCorrectionsContainer(item, sources);
  if (!corrections) {
    return { pending: 0, applied: 0, items: [] };
  }
  const appliedArr = Array.isArray(corrections.applied) ? corrections.applied : [];
  const applied = appliedArr.length > 0 ? appliedArr.length : safeNum(corrections.appliedCount);
  const skippedArr = Array.isArray(corrections.skipped) ? corrections.skipped : [];
  const items: PendingCorrectionSample[] = [];
  for (const entry of skippedArr) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.skipped === 'low-confidence' && !entry.review) {
      items.push({
        ...(typeof entry.wrong === 'string' ? { wrong: entry.wrong } : {}),
        ...(typeof entry.right === 'string' ? { right: entry.right } : {}),
        ...(typeof entry.reason === 'string' ? { reason: entry.reason } : {}),
        ...(typeof entry.context === 'string' ? { context: entry.context } : {}),
      });
    }
  }
  return {
    pending: items.length,
    applied,
    items,
  };
}

export interface FormatAudioTranscriptMarkdownParams {
  result: AudioResultItem;
  detail?: AudioResultItem | null;
  lang: UiLanguage;
  generatedAt?: Date | string;
}

function extractPendingCorrections(
  detail: AudioResultItem | null | undefined,
  result: AudioResultItem,
): PendingCorrectionsSummary {
  const fromDetail = detail ? countPendingCorrections(detail as AudioRecordLike, [result as AudioRecordLike]) : null;
  if (fromDetail && (fromDetail.pending > 0 || fromDetail.applied > 0)) return fromDetail;

  const fromResult = countPendingCorrections(result as AudioRecordLike);
  if (fromResult.pending > 0 || fromResult.applied > 0) return fromResult;

  const rawDirect = detail?.corrections ?? result.corrections;
  if (Array.isArray(rawDirect)) {
    const items: PendingCorrectionSample[] = [];
    for (const entry of rawDirect) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      if (obj.review) continue;
      items.push({
        ...(typeof obj.wrong === 'string' ? { wrong: obj.wrong } : {}),
        ...(typeof obj.right === 'string' ? { right: obj.right } : {}),
        ...(typeof obj.reason === 'string' ? { reason: obj.reason } : {}),
        ...(typeof obj.context === 'string' ? { context: obj.context } : {}),
      });
    }
    return { pending: items.length, applied: 0, items };
  }
  if (rawDirect && typeof rawDirect === 'object') {
    return countPendingCorrections({ audio: { corrections: rawDirect as AudioCorrectionsData } });
  }
  return { pending: 0, applied: 0, items: [] };
}

/** Pure formatter producing a clean Markdown transcript document for an audio result (0 LLM tokens). */
export function formatAudioTranscriptMarkdown({
  result,
  detail,
  lang,
  generatedAt,
}: FormatAudioTranscriptMarkdownParams): string {
  const title = String(detail?.title || result.title || result.id || t(lang, '音频转写文稿', 'Audio Transcript')).trim();
  const exportedAt = formatGeneratedDate(generatedAt);
  const createdAt = String(detail?.createdAt || result.createdAt || '').trim();

  const coursesList =
    Array.isArray(detail?.courses) && detail.courses.length > 0
      ? detail.courses
      : Array.isArray(result.courses) && result.courses.length > 0
        ? result.courses
        : [];
  const fallbackCourse = String(detail?.course || result.course || '').trim();
  const courses = coursesList.length > 0 ? coursesList.filter(Boolean) : fallbackCourse ? [fallbackCourse] : [];

  const fileName = String(
    detail?.fileName ||
      detail?.filename ||
      detail?.audio?.fileName ||
      detail?.audio?.filename ||
      result.fileName ||
      result.filename ||
      result.audio?.fileName ||
      result.audio?.filename ||
      '',
  ).trim();

  const rawDuration =
    detail?.durationSec ??
    detail?.duration ??
    detail?.audio?.durationSec ??
    result.durationSec ??
    result.duration ??
    result.audio?.durationSec;
  const durationNum = typeof rawDuration === 'number' ? rawDuration : Number(rawDuration);

  const provider = String(
    detail?.provider || detail?.audio?.provider || result.provider || result.audio?.provider || '',
  ).trim();
  const audioLanguage = String(
    detail?.language || detail?.audio?.language || result.language || result.audio?.language || '',
  ).trim();

  const lines: string[] = [`# ${title}`, ''];
  lines.push(`- ${t(lang, '导出时间', 'Exported')}: ${exportedAt}`);
  if (createdAt) {
    lines.push(`- ${t(lang, '创建时间', 'Created')}: ${createdAt}`);
  }
  if (courses.length > 0) {
    lines.push(`- ${t(lang, '课程', 'Course')}: ${courses.join(', ')}`);
  }
  if (fileName) {
    lines.push(`- ${t(lang, '文件', 'File')}: ${fileName}`);
  }
  if (Number.isFinite(durationNum) && durationNum > 0) {
    lines.push(`- ${t(lang, '时长', 'Duration')}: ${formatMmSs(durationNum)}`);
  }
  if (provider) {
    lines.push(`- ${t(lang, '转写服务', 'Provider')}: ${provider}`);
  }
  if (audioLanguage) {
    lines.push(`- ${t(lang, '语言', 'Language')}: ${audioLanguage}`);
  }
  if (result.id) {
    lines.push(`- ID: \`${result.id}\``);
  }

  lines.push('', `## ${t(lang, '转写正文', 'Transcript')}`, '');

  const segments =
    Array.isArray(detail?.segments) && detail.segments.length > 0
      ? detail.segments
      : Array.isArray(result.segments) && result.segments.length > 0
        ? result.segments
        : [];
  const segmentLines: string[] = [];
  for (const seg of segments) {
    if (!seg || typeof seg !== 'object') continue;
    const body = String(seg.text ?? [seg.en, seg.zh].filter(Boolean).join(' / ') ?? '').trim();
    if (!body) continue;
    const rawStart = seg.start ?? seg.startSec;
    const stamp =
      typeof seg.timestamp === 'string' && seg.timestamp.trim()
        ? seg.timestamp.trim().replace(/^\[|\]$/g, '')
        : typeof rawStart === 'number' && Number.isFinite(rawStart) && rawStart >= 0
          ? formatMmSs(rawStart)
          : '00:00';
    const speaker = typeof seg.speaker === 'string' && seg.speaker.trim() ? `${seg.speaker.trim()}: ` : '';
    segmentLines.push(`[${stamp}] ${speaker}${body}`);
  }

  if (segmentLines.length > 0) {
    lines.push(...segmentLines);
  } else {
    const plainBody = String(detail?.transcript || detail?.text || result.transcript || result.text || '').trim();
    lines.push(plainBody || t(lang, '（暂无转写正文）', '(Empty transcript)'));
  }

  const corrections = extractPendingCorrections(detail, result);
  if (corrections.items.length > 0) {
    lines.push(
      '',
      `## ${t(lang, `待复核存疑处 (${corrections.items.length})`, `Pending Uncertain Corrections (${corrections.items.length})`)}`,
      '',
    );
    for (const item of corrections.items) {
      const wrong = item.wrong || '?';
      const right = item.right || '?';
      const reason = item.reason ? ` (${item.reason})` : '';
      const ctx = item.context ? ` -- "${item.context}"` : '';
      lines.push(`- **${wrong}** -> **${right}**${reason}${ctx}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function readTextField(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.message === 'string') return obj.message;
    if (typeof obj.text === 'string') return obj.text;
    if (typeof obj.code === 'string') return obj.code;
  }
  return '';
}

export function jobPillStatus(status: string): PillStatus {
  if (status === 'failed' || status === 'error' || status === 'interrupted') return 'error';
  if (status === 'cancelled' || status === 'canceled') return 'warn';
  if (status === 'running' || status === 'queued' || status === 'pausing' || status === 'cancelling') return 'busy';
  return 'idle';
}

export function formatPreflightLine(pf: AudioPreflightInfo | null, lang: 'zh' | 'en', asciiMode: boolean): string {
  if (!pf) {
    return t(lang, '预检: 正在检测或待按 [p] 运行', 'Preflight: pending (press [p] to run)');
  }
  const ok = asciiMode ? 'OK' : '✓';
  const no = asciiMode ? '--' : '✕';
  const prov = pf.providers ?? {};
  const localReady = Boolean(pf.liveLocal?.ready);
  const loopReady = Boolean(pf.liveLoopback?.ready);
  if (lang === 'zh') {
    return `预检: 免费:${prov.free ? ok : no} 付费:${prov.paid ? ok : no} 硅基:${prov.siliconflow ? ok : no} Groq:${prov.groq ? ok : no} 本地:${localReady ? ok : no} 内录:${loopReady ? ok : no}`;
  }
  return `Preflight: Free:${prov.free ? ok : no} Paid:${prov.paid ? ok : no} SF:${prov.siliconflow ? ok : no} Groq:${prov.groq ? ok : no} Local:${localReady ? ok : no} Loop:${loopReady ? ok : no}`;
}

export function formatPreflightToast(pf: AudioPreflightInfo, lang: 'zh' | 'en', asciiMode: boolean): string {
  const sep = asciiMode ? ' | ' : ' · ';
  const prov = pf.providers ?? {};
  const activeTiers = ['siliconflow', 'groq', 'free', 'paid'].filter((tier) => Boolean(prov[tier]));
  const tierSummary = activeTiers.length > 0 ? activeTiers.join(',') : t(lang, '无可用转写密钥', 'none');
  const localText = pf.liveLocal?.ready ? t(lang, '就绪', 'ready') : t(lang, '未就绪', 'off');
  const loopText = pf.liveLoopback?.ready ? t(lang, '就绪', 'ready') : t(lang, '未就绪', 'off');
  const textOk = pf.text ? t(lang, '可用', 'OK') : t(lang, '未就绪', 'off');
  if (lang === 'zh') {
    return `预检完成: 转写[${tierSummary}]${sep}文本[${textOk}]${sep}本地[${localText}]${sep}内录[${loopText}]`;
  }
  return `Preflight: transcribe[${tierSummary}]${sep}text[${textOk}]${sep}local[${localText}]${sep}loopback[${loopText}]`;
}

export function formatUsageLine(usage: AudioUsageInfo | null, lang: 'zh' | 'en', asciiMode: boolean): string {
  const sep = asciiMode ? ' | ' : ' · ';
  if (!usage || !Array.isArray(usage.providers)) {
    return t(lang, '用量: 暂无统计数据', 'Usage: no data yet');
  }
  let req = safeNum(usage.other?.today?.requests);
  let audioSec = 0;
  let inTok = 0;
  let outTok = 0;
  let failures = 0;
  let limited = 0;
  let quotaLabel = '--';

  for (const p of usage.providers) {
    const td = p.today;
    if (td) {
      req += safeNum(td.requests);
      audioSec += safeNum(td.audioSeconds);
      inTok += safeNum(td.inputTokens);
      outTok += safeNum(td.outputTokens);
      failures += safeNum(td.failures);
      limited += safeNum(td.limited);
    }
    if (quotaLabel === '--' && p.tier !== 'paid' && p.configured && Array.isArray(p.models)) {
      const m = p.models.find((item) => typeof item.limit === 'number' && item.limit > 0);
      if (m && typeof m.limit === 'number') {
        const rem = typeof m.remaining === 'number' ? m.remaining : Math.max(0, m.limit - safeNum(m.used));
        quotaLabel = `${rem}/${m.limit}`;
      }
    }
  }

  const minStr = (audioSec / 60).toFixed(1);
  if (lang === 'zh') {
    return `今日: ${req}次${sep}${minStr}分${sep}${inTok}/${outTok} tok${sep}失败${failures}(限流${limited})${sep}余量:${quotaLabel}`;
  }
  return `Today: ${req} req${sep}${minStr}m${sep}${inTok}/${outTok} tok${sep}err:${failures}(429:${limited})${sep}quota:${quotaLabel}`;
}
