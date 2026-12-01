/* Pure failure-fix button descriptors shared by the MinerU / local-live install cards and the
   setup hand-off prompt builder (ui/agent-prompts/setup.js), without pulling ui/format.js into
   the agent-prompts chunk graph. */

import { ui, uiFormat } from './i18n.js';

/** The one fix button of each MinerU failure code (id is what the card does). */
export const FIX_FOR = Object.freeze({
  network: 'retry', checksum: 'retry',
  cancelled: 'continue', interrupted: 'continue',
  'no-space': 'relocate', 'not-writable': 'relocate', 'folder-in-use': 'relocate', 'bad-location': 'relocate', 'path-too-long': 'relocate',
  'tools-failed': 'repair', 'python-failed': 'repair', 'package-failed': 'repair', 'models-failed': 'repair', 'check-failed': 'repair', 'needs-models': 'repair', 'models-missing': 'repair',
  'service-failed': 'restart-service', 'service-timeout': 'restart-service', 'port-in-use': 'stop-external', 'vc-runtime': 'vc-runtime', unreadable: 'recheck',
  'home-permissions': 'repair-permissions',
});

const SOURCE_NAME = { mainland: () => ui('国内镜像'), global: () => ui('海外官方源') };
export const sourceName = (id) => SOURCE_NAME[id]?.() || SOURCE_NAME.mainland();
export const otherSourceId = (id) => (id === 'global' ? 'mainland' : 'global');

/**
 * The fix of a failure: { id, label, icon, tip? } (the icon says the action: a pin for another location, a square for stopping another MinerU). A second
 * network failure in a row on one source offers the other source; a port held by another MinerU stops it only when there is one. origin: 'install': the
 * service failed inside an install that has not finished, so there is no installed program to restart yet: the fix starts the install again (the finished
 * steps are skipped; 启用本机服务 and 检查 run again), after stopping the other MinerU when there is one.
 * Permissions (#936): a file of the settings folder is repaired where it is (修复权限: the install continues, and every install step and every service start
 * repairs the folder's files first; 修复权限并重启: a service restart). A service refused for its folder's permissions repairs first too, with 换位置 as a
 * quiet `secondary`; a location an install cannot write keeps 换位置. `ours` false (a MinerU StudyHub did not install): StudyHub never changes permissions in a
 * folder it did not create and has no location there to move, so a permission failure of its service is a plain restart (the card adds the hand-off).
 */
export function fixFor(code, { attempts = 1, external = false, source = 'mainland', origin = '', ours = true } = {}) {
  let id = FIX_FOR[code] || 'repair';
  if (id === 'retry' && attempts >= 2) id = 'switch-source';
  if (id === 'stop-external' && !external) id = 'restart-service';
  if (id === 'restart-service' && origin === 'install') id = 'repair';
  if (code === 'not-writable' && origin === 'service') id = 'repair-permissions';
  if (!ours && origin === 'service' && (code === 'not-writable' || code === 'home-permissions')) id = 'restart-service';
  switch (id) {
    case 'repair-permissions': return { id, label: origin === 'service' ? ui('修复权限并重启') : ui('修复权限'), icon: 'key',
      tip: code === 'not-writable' ? ui('把配置文件夹和里面文件的权限改回只有你自己能用，再重新启动本机服务；还是不行再换位置。')
        : origin === 'service' ? ui('把配置文件夹里文件的权限改回只有你自己能用，再重新启动本机服务。安装位置没问题，不用换位置。')
          : ui('把配置文件夹里文件的权限改回只有你自己能用，再从停下的那一步接着装。安装位置没问题，不用换位置。'),
      ...(code === 'not-writable' ? { secondary: { id: 'relocate', label: ui('换位置') } } : {}) };
    case 'retry': return { id, label: ui('重试'), icon: 'refresh', tip: ui('从停下的那一步接着装，已下载的部分不会重下。') };
    case 'switch-source': return { id, label: ui('换下载源重试'), icon: 'sync', tip: uiFormat('换成{0}再试；已装好的步骤不会重做。', [sourceName(otherSourceId(source))]), source: otherSourceId(source) };
    case 'continue': return { id, label: ui('继续安装') };
    case 'relocate': return { id, label: ui('换位置'), icon: 'location' };
    case 'restart-service': return { id, label: ui('重新启动服务'), icon: 'refresh' };
    case 'stop-external': return { id, label: ui('停止另一份 MinerU 并重试'), icon: 'stop', tip: ui('先停掉另一份 MinerU 的服务，再启动这一份；那一份的文件不会被改动。') };
    case 'vc-runtime': return { id, label: ui('下载 VC++ 运行库'), icon: 'download', tip: ui('微软官方安装包，装好后点「重试」。') };
    case 'recheck': return { id, label: ui('重新检测'), icon: 'refresh' };
    default: return { id: 'repair', label: ui('修复'), icon: 'refresh', tip: ui('重新检查每一步，只补装缺少的部分。') };
  }
}

export const VC_REDIST_URL = 'https://aka.ms/vs/17/release/vc_redist.x64.exe';

/** The statuses of an install the learner (or a crash) stopped midway; shared with ui/live-local-flow.js. */
export const PAUSED_CODES = ['cancelled', 'interrupted'];
const LOCAL_RELOCATE = ['no-space', 'not-writable', 'folder-in-use', 'bad-location', 'path-too-long'];

/** The one fix of a local-live engine failure: { id, label, icon, tip? }. */
export function localFix(code) {
  if (PAUSED_CODES.includes(code)) return { id: 'continue', label: ui('继续安装') };
  if (code === 'network' || code === 'checksum') return { id: 'retry', label: ui('重试'), icon: 'refresh', tip: ui('从停下的地方接着下载，已校验的文件不会重下。') };
  if (LOCAL_RELOCATE.includes(code)) return { id: 'relocate', label: ui('换位置'), icon: 'location' };
  if (code === 'vc-runtime') return { id: 'vc-runtime', label: ui('下载 VC++ 运行库'), icon: 'download', tip: ui('微软官方安装包，装好后点「重试」。') };
  return { id: 'repair', label: ui('修复'), icon: 'refresh', tip: ui('重新检查每一步，只补装缺少的部分。') };
}

/**
 * The arguments of 安装 / 继续安装 / 修复 / 安装到这个位置: always confirmed; `location` when the card has one; and, when the learner chose a different
 * folder than the one the install uses now, removePrevious, so a broken or unfinished install there is removed once the new one works.
 */
export function installArgs({ location = '', current = '' } = {}) {
  const moving = !!location && !!current && location.toLowerCase() !== current.toLowerCase();
  return { confirm: true, ...(location ? { location } : {}), ...(moving ? { removePrevious: true } : {}) };
}
