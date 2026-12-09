// @ts-check
import { AGY_INVALID_MODEL_SELECTION, modelFailureDiagnostic } from '../lib/contracts/failure-contract.js';

const ACTION_OPERATIONS = ['tutor', 'model-connection', 'model-discovery'];
const ACTION_PROVIDERS = ['agy', 'codex', 'openai'];
const ACTION_STATUSES = ['failed', 'error', 'unavailable', 'ready', 'unauthenticated', 'not-installed', 'broken-shim', 'coming-soon', 'probe-timeout'];
const MODEL_CATALOGS = ['unavailable', 'missing', 'listed'];
const PLATFORMS = ['Windows', 'macOS', 'Linux', 'Android', 'iOS', 'Chrome OS'];
const LEGACY_PLATFORMS = new Map([
  ['Win32', 'Windows'], ['Win64', 'Windows'], ['MacIntel', 'macOS'],
  ['Linux x86_64', 'Linux'], ['Linux aarch64', 'Linux'],
  ['iPhone', 'iOS'], ['iPad', 'iOS'], ['iPod', 'iOS'],
]);
const SAFE_VERSION = /^v?\d{1,6}\.\d{1,6}\.\d{1,6}(?:-(?:alpha|beta|rc)(?:\.\d{1,6})?)?$/;

const listed = (choices, value) => (choices.includes(value) ? value : '');
export const safeDiagnosticVersion = value => (typeof value === 'string' && SAFE_VERSION.test(value) ? value : '');
export const diagnosticPlatform = navigator => listed(PLATFORMS, navigator?.userAgentData?.platform) || LEGACY_PLATFORMS.get(navigator?.platform);

/**
 * Build the handoff from approved facts. Provider text can contain paths, keys, URLs or questions.
 * @param {unknown} error
 * @param {{operation?: string, provider?: string, status?: string, cliVersion?: string, modelCatalog?: string}} [context]
 * @param {{language?: string, platform?: string, summary?: string, effort?: string}} [options]
 */
export function actionDiagnosticText(error, context, { language, platform, summary, effort } = {}) {
  const { operation, provider, status, cliVersion, modelCatalog } = context ?? {};
  const english = language === 'en';
  const failure = modelFailureDiagnostic(error);
  const code = failure?.code;
  const catalog = listed(MODEL_CATALOGS, modelCatalog) || listed(MODEL_CATALOGS, failure?.modelCatalog);
  const cause = code === AGY_INVALID_MODEL_SELECTION
    ? (english ? 'Antigravity CLI refused the selected model.' : 'Antigravity CLI 拒绝了所选模型。')
    : !code && (english ? 'The action failed without a recognised error code.' : '操作失败，未取得可识别的错误码。');
  const fields = [
    ['Operation', listed(ACTION_OPERATIONS, operation) || 'unknown'],
    ['Provider', listed(ACTION_PROVIDERS, provider)],
    ['Status', listed(ACTION_STATUSES, status)],
    ['CLI version', safeDiagnosticVersion(cliVersion)],
    ['Platform', listed(PLATFORMS, platform)],
    ['Model catalogue', catalog],
    ['Reasoning effort', effort],
    ['Error code', code],
    ['Error summary', cause],
  ];
  const request = english
    ? 'I ran into a problem in StudyHub. Please start with a read-only diagnosis and suggest the next checks. Ask me before changing any files, settings, or account information.'
    : '我在 StudyHub 遇到了问题。请先做只读诊断，并给出下一步检查建议。更改文件、设置或账号信息前请先问我。';
  const appInfo = summary ?? `StudyHub diagnostic info\nInterface language: ${english ? 'en' : 'zh'}`;
  return [request, '', appInfo, ...fields.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`)].join('\n');
}
