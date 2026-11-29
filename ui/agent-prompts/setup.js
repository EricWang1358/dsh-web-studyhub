import { getUiLanguage } from '../i18n.js';
import { say } from './say.js';
import { partsOf } from './message.js';
import { situationMessage } from './situation.js';
import { SETUP_REPAIRS, SETUP_REPAIRS_DESKTOP, needsWrite, repairIdsFor } from './setup-repairs.js';
import { hostWords } from '../host-copy.js';
import { VC_REDIST_URL, fixFor } from '../mineru-install-flow.js';
import { localFix } from '../live-local-flow.js';
import { loopbackFix } from '../live-loopback-flow.js';

/* The hand-off ('setup.failed') of a local tool or companion service (MinerU, Marker, live-local speech engine, live-loopback
   system-audio helper, or the search extension) that did not install, start or pass its check. Built on situation.js: one table
   maps each tool to its area, goal, place and the names of its own buttons, so every setup card shares the same structure with zero per-page prompt logic.
   The chat may repair this computer's environment for the tool, step by step (#939, option A): what it may do for the failure's code is the
   table of ui/agent-prompts/setup-repairs.js; installing and uninstalling stay the learner's buttons (lib/assistant-boundary.js refuses them), and the chat
   never starts or stops the tool's service (StudyHub starts it with its own environment), so the last line names the card's control to press back:
   its check first, and its fix button only if the card still shows the error (after a repair done in place the fix button is the wrong one: for
   MinerU's not-writable it is 换位置, a reinstall). The fix button comes from the card's own pure rules (fixFor / localFix / loopbackFix). */

const PDF_TAIL = '如果我急着导入 PDF，也可以先帮我把转换结果写到工作区的 studyhub-work/ 下再用 study_materials 的 document.import 导入。';
const AUDIO_TAIL = '如果我急着处理已有录音，也可以先问我是否改用云端转写，再用 study_audio 的 audio.import 导入。';
const PDF_TAIL_DESKTOP = '如果我急着导入 PDF，也可以先帮我把转换结果写到学习库文件夹里的 studyhub-work/ 下再用 study_materials 的 document.import 导入。';
const EXCEPTION = '（读 library.context 和「做法」里导入的备选是仅有的例外）';
const UNSUPPORTED_PRESS = Object.freeze({
  'live-local': '这台电脑跑不了它，没有按钮可点：课堂实录请用 Gemini，或课后在「音频转写」里导入录音',
  'live-loopback': '这台电脑跑不了它，没有按钮可点：请在独立浏览器窗口里选「标签页共享」，或改用「麦克风」',
});

/* The names of each card's own controls: install (the primary one of a tool that is not there), repair, uninstall, move (the location), where the download
   source is chosen (none: the tool has no other source). */
// The desktop's own: a restart of the companion is the card's 重试启动, and there is no separate browser window to share a tab from.
const DESKTOP_UNSUPPORTED_PRESS = Object.freeze({ ...UNSUPPORTED_PRESS, 'live-loopback': '这台电脑跑不了它，没有按钮可点：请改用「麦克风」' });

const SETUP_TOOLS = Object.freeze({
  mineru: {
    label: 'MinerU', area: 'PDF 转换设置', goal: '排查本机 MinerU 的报错并解决', tail: PDF_TAIL, place: '「设置 › PDF 转换」',
    install: '一键安装', repair: '修复', uninstall: '卸载', move: '换位置', source: '在「更多」里',
  },
  marker: {
    label: 'Marker', area: 'PDF 转换设置', goal: '排查本机 Marker 的报错并解决', tail: PDF_TAIL, place: '「设置 › PDF 转换」',
    install: '一键安装 Marker', repair: '重试', uninstall: '卸载', move: '更改位置', source: '在「下载源」里',
  },
  'live-local': {
    label: 'live-local', area: '音频转写设置', goal: '排查本地语音识别引擎的报错并解决', tail: AUDIO_TAIL, place: '「课堂实录」或「设置 › 音频转写」',
    install: '安装本地转写引擎', repair: '修复', uninstall: '删除本地转写引擎', move: '换位置', source: '',
  },
  'live-loopback': {
    label: 'live-loopback', area: '音频转写设置', goal: '排查电脑声音直采组件的报错并解决', tail: '', place: '「课堂实录」或「设置 › 音频转写」',
    install: '安装电脑声音组件', repair: '修复', uninstall: '卸载电脑声音组件', move: '换位置', source: '',
  },
  'retrieval-extension': {
    label: 'retrieval-extension', area: '检索扩展设置', goal: '排查检索扩展或检索索引的报错并解决', tail: '', place: '「设置 › 检索扩展」',
    install: '', repair: '修复', uninstall: '卸载检索扩展', move: '', source: '',
  },
});

const HOW = '做法：先根据下面的「情况」和「错误原文」查清真正的原因，用大白话告诉我；卡片上的说法只是从报错原文猜的，不要照单全收，要自己检查。查清后可以直接动手修这台电脑上与它有关的环境，一步一步来：每一步先说明做什么、会改哪里，再去做；要结束进程、删除文件或改权限的步骤先问我，我说好再动手；验证只用只读的办法（看版本、读日志、查端口、看文件权限），不要启动或停止这个工具的服务。';
const REPAIRS = '修复：按「情况」里 code 的这个原因，你可以做：{0}。';
const REPAIRS_UNKNOWN = '修复：「情况」里的 code 不在已知清单里：先查清原因，只做和它直接有关、能撤回的修复，拿不准的先问我。';
const PERMISSION = '权限：命令被文件权限拒绝时，不要放弃，也不要把命令丢给我自己敲；告诉我在主会话输入框左下角的权限菜单里选「完全权限」（每个会话单独设置，StudyHub 替我切不了），再重试同一步。';
const BOUNDARY = '边界：修复时不要读取或修改学习库{1}和 DSH 自己的设置，不要动与这次修复无关的文件，不要保存或打印任何密钥，不要改这个工具自己的设置（例如它的配置文件或 config 命令），不要改系统设置（PATH、注册表、防火墙、代理、执行策略、杀毒软件），不要提权；要管理员权限、或在「完全权限」下还是被拒绝时，停下来告诉我。不要自己安装、卸载这个工具，也不要启动或停止它的服务；这些只能由我在{0}里点按钮完成。';
// The desktop edition has no main chat and no DSH: its prompt is pasted into an outside AI (host: 'desktop', set by ui/install/DiagnosticActions.jsx).
const PERMISSION_DESKTOP = '权限：命令被文件权限拒绝时，不要放弃，也不要把命令丢给我自己敲；告诉我被拒绝的是哪一步、哪个路径，以及在你这个工具里怎么放开这一步的权限（不要提权），我放开后再重试同一步。';
const BOUNDARY_DESKTOP = '边界：修复时不要读取或修改学习库{1}和 StudyHub 自己的设置，不要动与这次修复无关的文件，不要保存或打印任何密钥，不要改这个工具自己的设置（例如它的配置文件或 config 命令），不要改系统设置（PATH、注册表、防火墙、代理、执行策略、杀毒软件），不要提权；要管理员权限、或放开权限后还是被拒绝时，停下来告诉我。不要自己安装、卸载这个工具，也不要启动或停止它的服务；这些只能由我在{0}里点按钮完成。';
const DONE_PERMISSION_DESKTOP = '；如果这次放开过权限，最后提醒我改回去';
const NEVER = '不要：没问过我就装软件；删除或覆盖我的原文件；改 StudyHub 设置（需要时让我去设置页）。';
const DONE = '做完：用几句话告诉我：原来哪里不对、你改了什么、回 StudyHub 点哪个按钮（{0}）、点完会看到什么，以及再出同样的错时要把什么发回来{1}。';
const DONE_PERMISSION = '；最后提醒我把权限换回原来的选项';
const PRESS_FIX = '这次点「{0}」';
const PRESS_CHECK = '先点「{0}」，卡片还显示出错的话再点「{1}」';
const PRESS_CHECK_ONLY = '先点「{0}」';

// The fix button of each fix id, in the card's own words; ui/mineru-install-flow.js, live-local-flow.js and live-loopback-flow.js decide which fix a code gets (a test pins
// the words). 'vc-runtime' is the card's download button: once the runtime is installed the learner presses 重试.
const BUTTONS = Object.freeze({
  retry: '重试', 'switch-source': '换下载源重试', continue: '继续安装', relocate: '换位置', 'restart-service': '重新启动服务',
  'stop-external': '停止另一份 MinerU 并重试', 'vc-runtime': '重试', recheck: '重新检测', repair: '修复',
  // MinerU's card (#942): during an install it resets the permissions of the files in the settings folder, for a service start it restarts after doing so (see permissionButton)
  'repair-permissions': '修复权限',
});
const PERMISSION_RESTART = '修复权限并重启';
/** The permission-repair button of the MinerU card: 「修复权限」 during an install, 「修复权限并重启」 for a service start. */
const permissionButton = status => (originOf(status) === 'service' ? PERMISSION_RESTART : BUTTONS['repair-permissions']);
const LOOPBACK_CONTINUE = '重新安装';
const ENDED = ['failed', 'cancelled', 'interrupted'];
const originOf = status => /\((install|service|check)\)/.exec(status)?.[1] || '';
const buttonOf = id => (Object.hasOwn(BUTTONS, id) ? BUTTONS[id] : BUTTONS.repair); // a fix added later: the card's default

// What the extension's card offers: no single fix button, so sentences (the service that did not start clears itself once DSH restarts).
const EXTENSION_PRESS = Object.freeze({
  'companion-not-started': '重启 DSH 后这张卡片会自己消失；还在的话点「修复」',
  'retrieval-index-unavailable': '重启 DSH 后这张卡片会自己消失；还在的话点「修复」',
  'extension-install-failed': '再点一次「安装检索扩展」',
  'extension-update-failed': '再点一次「更新检索扩展」',
});
const EXTENSION_PRESS_INDEX = '再点一次建立索引的按钮';
const DESKTOP_EXTENSION_PRESS = Object.freeze({
  ...EXTENSION_PRESS,
  'companion-not-started': '先点「重试启动」，卡片还显示出错的话再点「修复」',
  'retrieval-index-unavailable': '重新打开 StudyHub 后这张卡片会自己消失；还在的话点「修复」',
});

/** The card's controls for this failure: { fix, check } as Chinese labels ('' when it has none): the check control first, the fix button if the card still shows the error.
 *  `installedBy` 'other': a MinerU StudyHub did not install, whose card offers no permission repair (fixFor with `ours` false, #942). */
function controlsOf(tool, spec, { code, status, external, source, attempts, installedBy }) {
  if (tool === 'marker') {
    if (ENDED.includes(status)) return { fix: '重试', check: '' };
    return { fix: '', check: status === 'blocked' || status === 'needs-docker' ? '重新检测' : '检测并保存' };
  }
  // the speech engine and the system-audio helper have no 重新检测: when their fix would be the move button, their 修复 (it checks every step again) comes first
  if (tool === 'live-local' || tool === 'live-loopback') {
    const id = (tool === 'live-local' ? localFix : loopbackFix)(code).id, fix = tool === 'live-loopback' && id === 'continue' ? LOOPBACK_CONTINUE : buttonOf(id);
    return { fix, check: fix === spec.move ? spec.repair : '' };
  }
  const ours = installedBy !== 'other';
  // Another MinerU's permission failures are always its service's (the card has no install of it to repair or move): never 修复权限 or 换位置 for it.
  const origin = !ours && (code === 'home-permissions' || code === 'not-writable') ? 'service' : originOf(status);
  // home-permissions of StudyHub's own install is named here too, so this fits whether or not fixFor knows the fix id
  const id = code === 'home-permissions' && ours ? 'repair-permissions'
    : fixFor(code, { origin, external: !!external, source, attempts: Number(attempts) || 1, ours }).id;
  return { fix: id === 'repair-permissions' ? permissionButton(status) : buttonOf(id), check: '重新检测' };
}

/** What to press back in StudyHub, as one phrase in `language`. */
function pressPhrase(tool, spec, input, language) {
  const extension = input.desktop ? DESKTOP_EXTENSION_PRESS : EXTENSION_PRESS, unsupported = input.desktop ? DESKTOP_UNSUPPORTED_PRESS : UNSUPPORTED_PRESS;
  if (tool === 'retrieval-extension') return say(language, Object.hasOwn(extension, input.code) ? extension[input.code] : EXTENSION_PRESS_INDEX);
  if (input.code === 'unsupported' && Object.hasOwn(unsupported, tool)) return say(language, unsupported[tool]);
  // The card's own fix is the one button for this code: StudyHub's permission repair (it resets the files itself, #942), or for another MinerU a restart
  if (tool === 'mineru' && input.code === 'home-permissions') return say(language, PRESS_FIX, [say(language, controlsOf(tool, spec, input).fix)]);
  const ids = repairIdsFor(tool, input.code, input.installedBy), { fix, check } = controlsOf(tool, spec, input);
  // The location truly cannot be used: the move button is the answer, whatever the card's fix is called.
  if (ids.length === 1 && ids[0] === 'location' && spec.move) return say(language, PRESS_FIX, [say(language, spec.move)]);
  if (check && fix && fix !== check) return say(language, PRESS_CHECK, [say(language, check), say(language, fix)]);
  return say(language, check ? PRESS_CHECK_ONLY : PRESS_FIX, [say(language, check || fix)]);
}

function repairsLine(tool, spec, input, language) {
  const ids = repairIdsFor(tool, input.code, input.installedBy);
  if (!ids.length) return say(language, REPAIRS_UNKNOWN);
  // {6}: the card's own fix for this failure, the same button the closing line names
  const cardFix = tool === 'mineru' ? controlsOf(tool, spec, input).fix : '';
  const values = [VC_REDIST_URL, ...['install', 'repair', 'uninstall', 'move', 'source'].map(key => (spec[key] ? say(language, spec[key]) : '')), cardFix ? say(language, cardFix) : ''];
  return say(language, REPAIRS, [partsOf(language, ids.map(id => say(language, hostWords(!input.desktop, SETUP_REPAIRS[id], SETUP_REPAIRS_DESKTOP[id]), values)))]);
}

/**
 * input: { tool ('mineru' | 'marker' | 'live-local' | 'live-loopback' | 'retrieval-extension'), status, stage, code, summary,
 *   folder, tier, model, source, python, version, command, external, course, attempts, log, installedBy ('studyhub' | 'other': who installed the tool; MinerU only),
 *   host ('desktop': StudyHub Desktop, so the prompt names no main chat and no DSH) }.
 */
export function setupFailedPrompt({
  tool = 'mineru', status = '', stage = '', code = '', summary = '', folder = '', tier = '', model = '',
  source = '', python = '', version = '', command = '', external = '', course = '', attempts = '', log = '', installedBy = '', host = '',
} = {}, language = getUiLanguage()) {
  const desktop = host === 'desktop';
  const key = Object.hasOwn(SETUP_TOOLS, tool) ? tool : 'mineru';
  const spec = SETUP_TOOLS[key];
  const error = [summary, log].filter(Boolean).join('\n\n');
  const writes = needsWrite(key, code, installedBy);
  const failure = { code, status, external, source, attempts, installedBy, desktop };
  const tail = desktop && spec.tail === PDF_TAIL ? PDF_TAIL_DESKTOP : spec.tail;
  // The notes only name things from the tables above; the failure's own fields (code, stage, log…) stay in the data fence.
  return situationMessage({
    area: spec.area,
    goal: spec.goal,
    context: spec.tail ? 'imports' : '', // only the tools with an import fallback read the library's imports area
    how: say(language, HOW) + (tail ? say(language, tail) : ''), // (an English tail starts with its space)
    hints: [
      repairsLine(key, spec, failure, language),
      ...(writes ? [say(language, desktop ? PERMISSION_DESKTOP : PERMISSION)] : []),
      say(language, desktop ? BOUNDARY_DESKTOP : BOUNDARY, [say(language, spec.place), spec.tail ? say(language, EXCEPTION) : '']),
    ],
    never: say(language, NEVER),
    report: say(language, DONE, [pressPhrase(key, spec, failure, language), writes ? say(language, desktop ? DONE_PERMISSION_DESKTOP : DONE_PERMISSION) : '']),
    facts: { tool: spec.label, status, stage, code, folder, tier, model, source, python, version, command, external, course, installedBy },
    error,
  }, language);
}
