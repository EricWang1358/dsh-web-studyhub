/**
 * Single source of truth for Desktop/TUI `configProblem` (`config-corrupt` /
 * `config-unsupported-version`) detection, user-facing copy, and `desktop.config.recover`
 * execution.
 */
import type {
  ConfigProblem,
  ConfigProblemCode,
  DesktopConfigRecoverResult,
  DesktopConfigSnapshot,
  HostClient,
  UiLanguage,
} from '../../types/contracts.js';
import { tryAction } from '../../host/sample-actions.js';
import {
  normalizeConfigProblem,
  resolveConfigProblem,
  shellConfigProblemText,
} from '../../shell/data.js';
import { t } from '../../state/store.js';

export { normalizeConfigProblem, resolveConfigProblem };

/** Only `config-corrupt` can be backed up and reset; newer schema versions must stay untouched ([C38]). */
export function canRecoverConfigProblem(problem: ConfigProblem | null | undefined): boolean {
  return problem?.code === 'config-corrupt';
}

export function configProblemPath(problem: ConfigProblem | null | undefined, fallbackConfigPath?: string): string {
  const fromProblem = typeof problem?.path === 'string' ? problem.path.trim() : '';
  if (fromProblem) return fromProblem;
  const fallback = typeof fallbackConfigPath === 'string' ? fallbackConfigPath.trim() : '';
  return fallback || 'desktop.json';
}

export interface ConfigProblemCopy {
  code: ConfigProblemCode;
  canRecover: boolean;
  path: string;
  reason: string;
  title: string;
  summary: string;
  actionHint: string | null;
  guidance: string;
  topBarLabel: string;
  badgeLabel: string;
  startupNotice: string;
  saveBlockedMessage: string;
  confirmTitle: string;
  confirmMessage: string;
  confirmLabel: string;
  cancelLabel: string;
}

interface ProblemCopyTemplate {
  canRecover: boolean;
  titleZh: string;
  titleEn: string;
  summaryZh: (pathText: string) => string;
  summaryEn: (pathText: string) => string;
  actionHintZh: string | null;
  actionHintEn: string | null;
  guidanceZh: string;
  guidanceEn: string;
  badgeZh: string;
  badgeEn: string;
  saveBlockedZh: string;
  saveBlockedEn: string;
}

const PROBLEM_COPY_TABLE: Readonly<Record<ConfigProblemCode, ProblemCopyTemplate>> = Object.freeze({
  'config-corrupt': {
    canRecover: true,
    titleZh: '配置文件已损坏',
    titleEn: 'Config File Corrupted',
    summaryZh: (p) => `配置文件无法读取（${p}）。请先备份并重置，再保存模型或更改学习库目录。`,
    summaryEn: (p) => `Cannot read config (${p}). Back up and reset before saving settings or changing the library folder.`,
    actionHintZh: '[R] 备份并重置配置',
    actionHintEn: '[R] Back up & reset config',
    guidanceZh: '原文件会先备份为 .corrupt-*.bak，学习库资料不受影响。',
    guidanceEn: 'The original file is backed up as .corrupt-*.bak first; study library files stay untouched.',
    badgeZh: '配置已损坏',
    badgeEn: 'Config corrupt',
    saveBlockedZh: '配置文件 desktop.json 已损坏，为防止覆盖丢失已暂停保存；请先按 [R] 备份并重置配置',
    saveBlockedEn: 'desktop.json is corrupted and saving is paused. Press [R] to back up and reset config first.',
  },
  'config-unsupported-version': {
    canRecover: false,
    titleZh: '配置文件由更新版本写入',
    titleEn: 'Config Written by Newer Version',
    summaryZh: (p) => `配置文件版本高于当前程序支持范围（${p}），已保持原样未修改。`,
    summaryEn: (p) => `Config schema version is newer than supported (${p}) and was left untouched.`,
    actionHintZh: null,
    actionHintEn: null,
    guidanceZh: '请升级 StudyHub 后再保存设置或更改学习库目录。',
    guidanceEn: 'Upgrade StudyHub before saving settings or changing the library folder.',
    badgeZh: '配置版本过高',
    badgeEn: 'Newer config',
    saveBlockedZh: '配置文件 desktop.json 由更新版本写入，已保持原样未修改；请升级 StudyHub 后再修改设置',
    saveBlockedEn: 'desktop.json was written by a newer version and left untouched; upgrade StudyHub before changing settings.',
  },
});

export function describeConfigProblem(
  problem: ConfigProblem,
  options: { fallbackPath?: string; lang: UiLanguage; displayPath?: string },
): ConfigProblemCopy {
  const { fallbackPath, lang, displayPath } = options;
  const tpl = PROBLEM_COPY_TABLE[problem.code];
  const fullPath = configProblemPath(problem, fallbackPath);
  const shownPath = displayPath || fullPath;
  const reason = typeof problem.reason === 'string' ? problem.reason.replace(/\s+/g, ' ').trim() : '';
  const shellText = shellConfigProblemText(problem, lang);

  return {
    code: problem.code,
    canRecover: tpl.canRecover,
    path: fullPath,
    reason,
    title: t(lang, tpl.titleZh, tpl.titleEn),
    summary: lang === 'en' ? tpl.summaryEn(shownPath) : tpl.summaryZh(shownPath),
    actionHint: tpl.actionHintZh && tpl.actionHintEn ? t(lang, tpl.actionHintZh, tpl.actionHintEn) : null,
    guidance: t(lang, tpl.guidanceZh, tpl.guidanceEn),
    topBarLabel: shellText.topBarLabel,
    badgeLabel: t(lang, tpl.badgeZh, tpl.badgeEn),
    startupNotice: shellText.startupNotice,
    saveBlockedMessage: t(lang, tpl.saveBlockedZh, tpl.saveBlockedEn),
    confirmTitle: t(lang, '备份并重置配置', 'Back Up & Reset Config'),
    confirmMessage: t(
      lang,
      `将先备份损坏的配置文件（${shownPath}）为 .corrupt-*.bak，再重置为默认配置。学习库文件不受影响。确定继续吗？`,
      `The corrupted config (${shownPath}) will be backed up to .corrupt-*.bak first, then reset to defaults. Your study library files will not be touched. Continue?`,
    ),
    confirmLabel: t(lang, '备份并重置', 'Back Up & Reset'),
    cancelLabel: t(lang, '取消', 'Cancel'),
  };
}

export function configSaveBlockedMessage(problem: ConfigProblem, lang: UiLanguage): string {
  const tpl = PROBLEM_COPY_TABLE[problem.code];
  return t(lang, tpl.saveBlockedZh, tpl.saveBlockedEn);
}

export interface ConfigRecoveryOutcome {
  ok: boolean;
  recovered: boolean;
  backupPath: string;
  message: string;
  code?: string;
}

export interface ExecuteConfigRecoveryOptions {
  host: Pick<HostClient, 'call'>;
  lang: UiLanguage;
  applyRecoveredConfig?: (config: DesktopConfigSnapshot) => void;
  refreshConfig?: () => Promise<void>;
  refreshBinding?: () => Promise<void>;
  refreshSnapshot?: () => Promise<void>;
}

/**
 * Call `desktop.config.recover` and reload config, binding, and snapshot state on success.
 * Returns a truthful structured outcome without swallowing errors.
 */
export async function executeConfigRecovery({
  host,
  lang,
  applyRecoveredConfig,
  refreshConfig,
  refreshBinding,
  refreshSnapshot,
}: ExecuteConfigRecoveryOptions): Promise<ConfigRecoveryOutcome> {
  const res = await tryAction<DesktopConfigRecoverResult>(host as HostClient, 'desktop.config.recover', {});
  if (!res.ok) {
    return {
      ok: false,
      recovered: false,
      backupPath: '',
      message: res.error?.message || t(lang, '备份并重置配置失败', 'Failed to back up and reset config'),
      ...(res.error?.code ? { code: res.error.code } : {}),
    };
  }

  const backupPath = typeof res.value?.backupPath === 'string' ? res.value.backupPath.trim() : '';
  const recovered = res.value?.recovered !== false;

  if (res.value?.config && applyRecoveredConfig) {
    applyRecoveredConfig(res.value.config);
  }

  await Promise.allSettled([
    refreshConfig?.(),
    refreshBinding?.(),
    refreshSnapshot?.(),
  ]);

  const message = backupPath
    ? t(lang, `已备份损坏配置至 ${backupPath}，并重置为默认配置`, `Backed up corrupt config to ${backupPath} and reset to defaults`)
    : !recovered
      ? t(lang, '配置文件已可正常读取，无需重置', 'Config file is already readable; no reset needed')
      : t(lang, '已重置为默认配置', 'Config reset to defaults');

  return {
    ok: true,
    recovered,
    backupPath,
    message,
  };
}
