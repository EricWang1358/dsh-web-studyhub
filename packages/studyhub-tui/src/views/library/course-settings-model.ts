import { type HostClient } from '../../types/contracts.js';
import { t } from '../../state/store.js';

export interface CourseMethodStage {
  name: string;
  activity: 'publish' | 'practice' | 'review' | 'explain' | 'check' | 'project' | string;
  alternatives?: string[];
  level: 'loose' | 'medium' | 'strict' | string;
}

export interface CourseMethodData {
  version?: number;
  name: string;
  targetDate?: string | null;
  stageIndex?: number;
  skippedStages?: number[];
  selfReportedStages?: number[];
  stages: CourseMethodStage[];
}

export interface CourseMethodResponse {
  course: string;
  courseId?: string;
  own: boolean;
  method: CourseMethodData;
  progress?: {
    index: number;
    total: number;
    counts?: { materials?: number; cards?: number; answered?: number; right?: number };
  };
  gate?: {
    level?: string;
    counts?: 'answered' | 'right' | string;
    total: number;
    passed: number;
    selfReported?: number;
    checkPassed: boolean;
    ready: boolean;
    toReady: number;
    last: boolean;
    status: string;
    stages?: Array<{ index: number; total: number; passed: number; status: string }>;
  };
}

export interface CourseDetailResponse {
  id: string;
  name: string;
  aliases?: string[];
  decks?: number;
  drafts?: number;
  sources?: number;
  active?: boolean;
  explicit?: boolean;
  inactiveBy?: string;
  focusTopics?: string[];
  exam?: {
    format?: string;
    date?: string;
    sections?: Array<Record<string, unknown>>;
    [k: string]: unknown;
  };
  plan?: {
    notes?: string;
    [k: string]: unknown;
  };
}

export interface MergeCandidate {
  id: string;
  name: string;
  decks?: number;
  sources?: number;
  active?: boolean;
}

export interface CourseTermItem {
  term: string;
  alt?: string;
  at?: string;
  from?: { deckId: string; cardId: string };
  card?: { deckId: string; cardId: string };
  state: 'known' | 'learned' | 'unknown' | string;
  fromPrompt?: string;
}

export interface CourseTermsResponse {
  course: string;
  items: CourseTermItem[];
}

export interface DisplayTermItem extends CourseTermItem {
  unmarked?: boolean;
}

export interface AttachCardHit {
  deckId: string;
  deckTitle?: string;
  course?: string;
  cardId: string;
  kind?: string;
  topic?: string;
  prompt: string;
}

export interface ExamAlignmentCourseItem {
  name: string;
  date: string;
  pending: number;
}

export interface ExamAlignmentPreviewResponse {
  enabled: boolean;
  courses: ExamAlignmentCourseItem[];
  pending: number;
  restorable: number;
}

export interface FocusTopicProgress {
  topic: string;
  cards: number;
  counts: Record<string, number | undefined>;
  mastery: number;
  status: 'none' | 'weak' | 'todo' | 'active' | 'done' | string;
  weakCards: Array<{ deckId: string; cardId: string }>;
}

export interface FocusProgressResponse {
  course: string | null;
  topics: FocusTopicProgress[];
  total: number;
  done: number;
  weak: number;
  none: number;
  weakScope: Array<{ deckId: string; cardId: string }>;
}

export interface CourseSettingsModalProps {
  host: HostClient;
  course: string | null;
  isActive: boolean;
  width: number;
  height: number;
  onClose: () => void;
  onUpdated?: () => void;
}

export type SettingsTab = 'method' | 'info' | 'terms' | 'align';
export type SubMode =
  | 'none'
  | 'pickCourse'
  | 'presets'
  | 'editNote'
  | 'editTargetDate'
  | 'rename'
  | 'confirmRename'
  | 'editExamDate'
  | 'searchTerms'
  | 'attachCard'
  | 'pickMergeCourse'
  | 'confirmMerge'
  | 'confirmClearTerms';

export const TABS: readonly SettingsTab[] = ['method', 'info', 'terms', 'align'];

interface MethodPreset {
  id: string;
  labelZh: string;
  labelEn: string;
  hintZh: string;
  hintEn: string;
  build: (targetDate: string | null) => CourseMethodData | null;
}

export const METHOD_PRESETS: readonly MethodPreset[] = [
  {
    id: 'default',
    labelZh: '课堂跟学 (默认)',
    labelEn: 'Classroom Follow-along (Default)',
    hintZh: '导入资料 -> 出题按批练 -> 到期复习',
    hintEn: 'Publish -> Practice in batches -> Review due',
    build: () => null,
  },
  {
    id: 'sprint',
    labelZh: '考前冲刺 (高频刷题)',
    labelEn: 'Exam Sprint (Intensive)',
    hintZh: '梳理考点 -> 严格刷题 -> 考前模拟复盘',
    hintEn: 'Focus points -> Strict practice -> Review',
    build: (targetDate) => ({
      version: 1,
      name: '考前冲刺',
      targetDate,
      stages: [
        { name: '梳理考点资料', activity: 'publish', alternatives: ['explain'], level: 'loose' },
        { name: '高频刷题巩固', activity: 'practice', alternatives: ['check'], level: 'strict' },
        { name: '考前模拟复盘', activity: 'review', alternatives: ['check'], level: 'strict' },
      ],
    }),
  },
  {
    id: 'feynman',
    labelZh: '深度理解 (费曼精学)',
    labelEn: 'Deep Mastery (Feynman)',
    hintZh: '资料精读 -> 概念复述 -> 练习检验 -> 复习',
    hintEn: 'Read -> Explain -> Practice -> Review',
    build: (targetDate) => ({
      version: 1,
      name: '深度理解',
      targetDate,
      stages: [
        { name: '资料精读拆解', activity: 'publish', alternatives: ['explain'], level: 'loose' },
        { name: '概念复述讲解', activity: 'explain', alternatives: ['practice'], level: 'medium' },
        { name: '综合练习检验', activity: 'practice', alternatives: ['check'], level: 'medium' },
        { name: '查漏间隔复习', activity: 'review', alternatives: ['check'], level: 'strict' },
      ],
    }),
  },
  {
    id: 'balanced',
    labelZh: '均衡稳步 (循序渐进)',
    labelEn: 'Steady Balanced',
    hintZh: '导入资料 -> 分批练习 -> 定期间隔复习',
    hintEn: 'Publish -> Steady practice -> Spaced review',
    build: (targetDate) => ({
      version: 1,
      name: '均衡稳步',
      targetDate,
      stages: [
        { name: '导入课程资料', activity: 'publish', alternatives: ['explain'], level: 'loose' },
        { name: '分批练习巩固', activity: 'practice', alternatives: ['explain', 'check'], level: 'medium' },
        { name: '定期间隔复习', activity: 'review', alternatives: ['check'], level: 'medium' },
      ],
    }),
  },
];

export function activityLabel(activity: string, lang: 'zh' | 'en'): string {
  switch (activity) {
    case 'publish':
      return t(lang, '导入资料', 'Publish');
    case 'practice':
      return t(lang, '刷题练习', 'Practice');
    case 'review':
      return t(lang, '到期复习', 'Review');
    case 'explain':
      return t(lang, '讲解复述', 'Explain');
    case 'check':
      return t(lang, '过关检测', 'Check');
    case 'project':
      return t(lang, '综合实操', 'Project');
    default:
      return activity;
  }
}

export function levelLabel(level: string, lang: 'zh' | 'en'): string {
  switch (level) {
    case 'loose':
      return t(lang, '宽松', 'Loose');
    case 'strict':
      return t(lang, '严格', 'Strict');
    default:
      return t(lang, '适中', 'Medium');
  }
}

export function termStateBadge(state: string, lang: 'zh' | 'en'): { label: string; tone: 'success' | 'info' | 'warning' } {
  if (state === 'known') return { label: t(lang, '已掌握', 'Known'), tone: 'success' };
  if (state === 'learned') return { label: t(lang, '学习中', 'Learning'), tone: 'info' };
  return { label: t(lang, '待巩固', 'Unknown'), tone: 'warning' };
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
