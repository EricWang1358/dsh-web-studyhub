import { localizeAppMessage } from '../../../lib/application-messages.js';
import { RETRIEVAL_ERROR_MESSAGES, formatRetrievalError } from '../domain/retrieval-policy.js';

const DESKTOP_ERROR_ZH = Object.freeze({
  'config-corrupt': '配置文件 desktop.json 已损坏，为防止覆盖丢失已暂停保存；请先点击「备份并重置配置」后再保存设置或更换目录。',
  'config-unreadable': '暂时读不了配置文件 desktop.json（可能被别的程序占用），没有改动它；请稍后再试。',
  'config-unsupported-version': '配置文件 desktop.json 由更新版本写入，当前版本无法安全覆盖；请升级后再修改设置。',
  'config-backup-failed': '配置文件 desktop.json 备份失败，没有重置它，原文件保持原样；请检查磁盘空间和权限后再试。',
});

const DESKTOP_ERROR_EN = Object.freeze({
  'config-corrupt': 'desktop.json is corrupted and cannot be read. Back up and reset the configuration before saving settings or changing the library folder.',
  'config-unreadable': 'desktop.json cannot be read right now (another program may be using it). It was not changed; try again in a moment.',
  'config-unsupported-version': 'desktop.json was written by a newer version and was left untouched. Upgrade StudyHub before changing settings.',
  'config-backup-failed': 'desktop.json could not be backed up, so it was not reset and the original file is unchanged. Check disk space and permissions, then try again.',
  'invalid-cli': 'This local CLI cannot be opened',
  'cli-not-ready': 'This local CLI is not ready yet; select Rescan first',
  'terminal-unsupported': 'Opening a command-line window is not supported on this system yet',
  'terminal-path-unsafe': 'A path has special characters or is not on a local drive, so the command-line window was not opened. Open a command line yourself, go to the library folder and run the CLI there',
  'terminal-launch-failed': 'Could not open a command-line window',
  BROKEN_SHIM: 'The launch script of this CLI is broken or its target file is missing',
  'invalid-config': 'Configuration payload must be an object',
  'invalid-mode': 'Unsupported model provider mode',
  'invalid-effort': 'Invalid reasoning effort value',
  'invalid-prewarm': 'Invalid pre-warm setting',
  'model-url-invalid': 'Invalid base URL; please provide a full http:// or https:// URL',
  'model-key-invalid': 'Invalid API key format; spaces and control characters are not allowed',
  'invalid-library-root': 'Invalid library folder: choose an absolute path that does not contain the configuration folder',
  'link-refused': 'Only valid http:// or https:// links can be opened',
});

// A forwarded failure can keep its own code even when it supplies no message.
const DESKTOP_FALLBACK_EN = Object.freeze({
  '读取检索状态失败': 'Could not read retrieval status',
  '切换检索工具失败': 'Could not switch retrieval tools',
  '重启检索服务失败': 'Could not restart the retrieval service',
  '保存模型下载地址失败': 'Could not save the model download URL',
  '修复检索索引失败': 'Could not repair the retrieval index',
  '检查更新失败': 'Could not check for updates',
  '刷新通知失败': 'Could not send the refresh notification',
  '无法创建或写入默认学习库目录': 'Could not create or write to the default library folder',
});

export function unwrapForwardError(answer, fallbackMessage) {
  const error = answer?.error;
  return Object.assign(new Error(error?.message || fallbackMessage), { code: error?.code || 'STUDY_ERROR', details: error?.details });
}

function resolveInvalidLibraryRootEn(error) {
  const reasonCode = error?.details?.reasonCode;
  const raw = typeof error?.message === 'string' ? error.message : '';
  if (reasonCode === 'contains-config-dir' || /配置文件/.test(raw)) {
    return 'The library folder cannot contain the configuration folder';
  }
  if (reasonCode === 'relative-path' || /绝对路径/.test(raw)) {
    return 'Choose an absolute path for the library folder';
  }
  return DESKTOP_ERROR_EN['invalid-library-root'];
}

function englishCallError(error, code) {
  if (code === 'link-refused' && error?.allowsLocalHtml) {
    return 'Only valid http://, https:// URLs or local HTML files inside the library / trusted companion directory are allowed';
  }
  if (code === 'invalid-library-root') return resolveInvalidLibraryRootEn(error);
  if (Object.hasOwn(DESKTOP_ERROR_EN, code)) return DESKTOP_ERROR_EN[code];
  if (Object.hasOwn(RETRIEVAL_ERROR_MESSAGES, code)) return formatRetrievalError(code, 'en');
  if (Object.hasOwn(DESKTOP_FALLBACK_EN, error?.message)) return DESKTOP_FALLBACK_EN[error.message];
  return localizeAppMessage(error?.message || String(error), 'en');
}

function resolveCallErrorMessage(error, code, language) {
  if (language === 'en') return englishCallError(error, code);
  if (Object.hasOwn(DESKTOP_ERROR_ZH, code)) return DESKTOP_ERROR_ZH[code];
  return localizeAppMessage(error?.message || String(error), language);
}

export function formatCallError(error, language) {
  const code = typeof error?.code === 'string' && error.code ? error.code : 'STUDY_ERROR';
  const details = error?.details && typeof error.details === 'object' ? error.details : undefined;
  return {
    ok: false,
    error: resolveCallErrorMessage(error, code, language),
    code,
    ...(details ? { details } : {}),
  };
}

export function formatForwardAnswer(answer) {
  if (answer.ok) return { ok: true, value: answer.value };
  const details = answer.error?.details && typeof answer.error.details === 'object' ? answer.error.details : undefined;
  return {
    ok: false,
    error: answer.error?.message || 'Study request failed',
    code: answer.error?.code || 'STUDY_ERROR',
    ...(details ? { details } : {}),
  };
}
