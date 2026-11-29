/* WP15 · update check and upgrade. One shared store per page: each opening of
   StudyHub asks `update.check` (<UpdateWatch>; cached on the host for 6 h); the
   sidebar chip, the 关于与更新 settings section and the upgrade dialog read it.
   An automatic check that fails is silent; a manual one says so, with a retry. The dialog upgrades in one click when the host
   reports DSH's plugin manager (`update.install`), otherwise it guides a
   reinstall from the exact package address. */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ui, uiFormat, errorMessage, useUiLanguage } from './i18n.js';
import { useInjectCss } from './shared.js';
import { Badge, Banner, Button, Checkbox, CopyDiagnosticsButton, Dialog, Hint, Icon, InlineMessage, Tooltip, useToast } from './components/index.js';
import Markdown from './Markdown.jsx';
import { formatDateTime } from './format.js';
import { useCopyFeedback } from './use-copy-feedback.js';
import { ExtensionUpdateNotice } from './ExtensionPanel.jsx';
import { isNewerVersion } from '../lib/semver.js';
import { selectReleaseNotes } from '../lib/release-notes.js';
import css from './update.css';
import { setRetrievalStatus, useRetrievalStatus } from './retrieval-status.js';
import { useStudy } from './study-context.jsx';
import { ANY_PAGE } from './ActionFeedback.jsx';
import { useDiagnostics } from './diagnostics.js';
import { hostPart } from './host-parts.js';
import { version as builtVersion } from '../package.json';

let snapshot = { update: null, checking: false };
const listeners = new Set();
const setStore = patch => { snapshot = { ...snapshot, ...patch }; listeners.forEach(listener => listener()); };
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
const read = () => snapshot;
export const useUpdateStore = () => useSyncExternalStore(subscribe, read, read);
/** StudyHub's running version as the last check reported it (undefined before the first one), read when asked, with no subscription. */
export const currentStudyHubVersion = () => snapshot.update?.current;
/** The upgrade version a check saw (the install marker, or a newer package found on disk) and whether the restart since then failed, for the diagnostic text; nothing when none is waiting or failed. */
export function upgradeMarkerOf(update) {
  const version = update?.restartFailed?.pending || update?.pendingRestart;
  return version ? { version, restartFailed: !!update.restartFailed } : undefined;
}
export const currentUpgradeMarker = () => upgradeMarkerOf(snapshot.update);

/**
 * Ask the host. A failure leaves the last answer in place. An automatic check stays silent about it (null); a forced one (the
 * learner pressed 检查更新) answers `{ error }` so the page can say so. The host's own answer may also carry `error` (GitHub
 * could not be reached), which is the same thing to the learner.
 */
export async function refreshUpdate(call, { force = false } = {}) {
  setStore({ checking: true });
  try {
    const update = await call('update.check', force ? { force: true } : {});
    if (update && typeof update === 'object') setStore({ update });
    return update;
  } catch (error) {
    return force ? { error: errorMessage(error) } : null;
  } finally { setStore({ checking: false }); }
}
async function savePreferences(call, preferences) {
  const update = await call('update.preferences', preferences);
  if (update && typeof update === 'object') setStore({ update: { ...snapshot.update, ...update } });
  return update;
}

/* 「已升级到 X」. DSH may close StudyHub's page while it installs, so the page that asked cannot say how it ended: the first page of the new code does.
   The host names the version (update.check's `upgraded`); this says it once and tells the host, so no later start repeats it. */
const UPGRADE_NOTICE_MS = 12000;
const announced = new Set();
const UI_BUILD_MARKER_PREFIX = 'studyhub-ui@';
/** Dedicated StudyHub UI build marker (`studyhub-ui@<version>`). Injected at build time via esbuild `define` (`__STUDYHUB_UI_BUILD__`) so `release:check` verifies StudyHub's own compiled UI bundle rather than incidental dependency version literals (#1782). */
export const UI_BUILD_MARKER = typeof __STUDYHUB_UI_BUILD__ === 'string'
  ? __STUDYHUB_UI_BUILD__
  : `${UI_BUILD_MARKER_PREFIX}${builtVersion}`;
/** The version this page's own code was built from, derived directly from `UI_BUILD_MARKER` (backed by package.json, the same file the host reads for the version it runs in lib/update-check.js). */
export const UI_BUILD_VERSION = UI_BUILD_MARKER.startsWith(UI_BUILD_MARKER_PREFIX)
  ? UI_BUILD_MARKER.slice(UI_BUILD_MARKER_PREFIX.length)
  : builtVersion;
/* Only the code of X says it. On a host that loads the new code at once (DSH 0.2.2) old code still hears update.check say `upgraded`: the page that asked
   for the install (DSH closes it around the time the install answers, before or just after), another StudyHub window or tab, an <UpdateWatch> mounted again
   in the old module. A notice there would be the old code's, and reporting it would leave nothing for the new code when it is on screen. `running`: for tests. */
export async function announceUpgrade(update, { call, toast, said = announced, running = UI_BUILD_VERSION }) {
  const version = update?.upgraded;
  if (!version || version !== running || said.has(version)) return;
  said.add(version);
  toast.success(uiFormat('已升级到 {0}', [version]), { scope: ANY_PAGE, timeout: UPGRADE_NOTICE_MS });
  try { await savePreferences(call, { upgradeTold: version }); } catch { /* all that is lost: the next start says it once more */ }
}

/** Mounted once by App, outside the sidebar: a narrow panel mounts that (and its chip) only while its drawer is open. Every opening asks again, because DSH
    can open StudyHub anew in a browser page that kept this module, and its answer, from before an upgrade. */
export function UpdateWatch() {
  const { call } = useStudy();
  const toast = useToast();
  const { update } = useUpdateStore();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    refreshUpdate(call);
  }, [call]);
  useEffect(() => { announceUpgrade(update, { call, toast }); }, [update, call, toast]);
  return null;
}

// Accept older hosts' views too, while avoiding reinstalling a pending release.
const canUpgrade = update => !!update && (update.upgradeAvailable ??
  (update.newer && isNewerVersion(update.latest, update.pendingRestart || update.installed || update.current)));

/** null | 'new' | 'restart' | 'stuck': what the sidebar chip should say. 'stuck' (a restart that did not take effect) outranks a new-version nudge and is not silenced by 稍后提醒 or by switching checks off. */
export function chipState(update) {
  if (!update) return null;
  if (update.restartFailed) return 'stuck';
  if (canUpgrade(update) && update.autoCheck !== false && !update.snoozed) return 'new';
  if (update.pendingRestart) return 'restart';
  return null;
}

const CHECK_ERROR_CODE = /^(network|rate-limited|invalid|http-\d+)$/;
const checkErrorCode = error => (CHECK_ERROR_CODE.test(error) ? error : 'network');

/**
 * What a failed check says, by the host's error code (only reached when GitHub's API and the plain release-page
 * route both failed). A rate limit is not a network problem and an HTTP status is not either; only 'network' blames
 * the connection. `manual` (the learner pressed 检查更新) adds "check your network and retry" for that one.
 */
export function updateErrorText(update, { manual = false } = {}) {
  const code = update?.error;
  if (!code) return '';
  if (code === 'rate-limited') {
    const when = formatDateTime(update.retryAt, 'time');
    return when ? uiFormat('GitHub 对你所在网络的匿名查询次数用完了（每小时 60 次，很多人共用同一个出口地址时会这样），约 {0} 恢复。', [when])
      : ui('你所在网络已用完 GitHub 每小时 60 次的匿名查询额度，可以在下一小时重试。');
  }
  if (code.startsWith('http-')) return uiFormat('GitHub 回复了 HTTP {0}，没能取得新版本信息。可以点「重试」。', [code.slice(5)]);
  if (code === 'invalid') return ui('没能读懂 GitHub 返回的版本信息，可以点「重试」。');
  return manual ? ui('没能连接 GitHub 检查更新。检查网络后可以重试。') : ui('没能连接 GitHub 检查更新。可以点「重试」，或等下次自动检查。');
}

/** Plain-language reasons for the refusals update.install answers with. */
export function failureMessage(code, extra = {}) {
  switch (code) {
    case 'UPDATE_STALE': return ui('版本信息已经变化，请关闭窗口后重新打开。');
    case 'UPDATE_NO_INSTALLER': return ui('这个 DSH 不支持在应用内安装插件。');
    case 'UPDATE_UNAVAILABLE': return ui('这个版本没有可一键安装的安装包。');
    case 'UPDATE_DOWNLOAD':
      if (extra?.detail === 'http' && Number.isInteger(extra.httpStatus))
        return uiFormat('GitHub 下载安装包时返回了 HTTP {0}，可以点「重试升级」，或改用手动升级。', [extra.httpStatus]);
      if (extra?.savedBytes > 0)
        return extra.detail === 'timeout'
          ? ui('从 GitHub 下载安装包超时了；已收到的部分会保留，点「重试升级」会接着下载。')
          : ui('从 GitHub 下载安装包时连接中断了；已收到的部分会保留，点「重试升级」会接着下载。');
      if (extra?.detail === 'timeout')
        return ui('连接 GitHub 下载安装包超时了，可以点「重试升级」，或改用手动升级。');
      return ui('没能从 GitHub 下载安装包，可以检查网络后点「重试升级」。');
    case 'UPDATE_CHECKSUM': return ui('下载的安装包没有通过 SHA-256 校验，已停止升级，没有做任何改动。');
    case 'UPDATE_INSTALL': return ui('DSH 没能安装新版本，原来的版本保持不变。');
    default: return ui('升级没有完成。');
  }
}

/** One upgrade attempt through the host; answers the dialog phase to show next. */
export async function startUpgrade(call, update, { confirmJobs = false } = {}) {
  try {
    const result = await call('update.install', { version: update.latest, ...(confirmJobs ? { confirmJobs: true } : {}) });
    if (result?.status === 'jobs-running') return { phase: 'jobs', jobs: result.jobs };
    if (result?.status === 'failed') {
      return {
        phase: 'error',
        code: result.code,
        ...(result.detail ? { detail: result.detail } : {}),
        ...(Number.isInteger(result.httpStatus) ? { httpStatus: result.httpStatus } : {}),
        ...(result.savedBytes > 0 ? { savedBytes: result.savedBytes } : {}),
        message: failureMessage(result.code, result),
      };
    }
    return { phase: 'installed', version: result.version, restartRequired: result.restartRequired !== false, desktop: !!result.desktop };
  } catch (error) { return { phase: 'error', message: errorMessage(error) }; }
}


/** What restarting means, in the one wording the chip's explanation and the "installed" page share: the desktop app is quit completely, a service is restarted. */
const restartInstruction = desktop => (desktop
  ? ui('请完全退出 DSH 桌面版（包括托盘图标）后重新打开，新版本才会生效。')
  : ui('请重启 DSH 服务（停止后用原来的方式重新启动），再刷新页面，新版本才会生效。'));

/** The sidebar chip: quiet, only when there is something to do. Hover and focus explain what to do (restart) or what happened (stuck). */
export function UpdateChip({ update, onOpen, compact = false }) {
  useInjectCss(css, 'study-update');
  const state = chipState(update);
  if (!state) return null;
  const label = state === 'restart' ? ui('重启 DSH 完成升级') : state === 'stuck' ? ui('升级没有生效') : uiFormat('有新版本 {0}', [update.latest]);
  // The new-version label is the whole message; a compact chip hides its text, so it is named by the explanation too.
  const tip = state === 'restart' ? restartInstruction(!!update.install?.desktop)
    : state === 'stuck' ? uiFormat('DSH 重启过，运行的仍是 {0}。点开看原因和办法。', [update.restartFailed.running])
      : compact ? label : '';
  const icon = state === 'restart' ? 'info' : state === 'stuck' ? 'warning' : 'sparkle';
  return (
    <Tooltip layer content={tip} placement="top-start" anchorClassName="update-chip-anchor">
      <Button variant="surface" className={`update-chip update-chip--${state}${compact ? ' is-compact' : ''}`} onClick={onOpen} aria-label={compact ? label : undefined}>
        <Badge className="update-chip__badge" tone={state === 'stuck' ? 'warning' : 'info'} icon={icon}>{!compact && <span className="update-chip__label">{label}</span>}</Badge>
      </Button>
    </Tooltip>
  );
}

function CopyAddress({ address }) {
  const { copied, copy: write } = useCopyFeedback(address);
  // Without clipboard access the address is selected, ready for the learner's own copy.
  async function copy() { if (!await write()) document.getElementById('study-update-address')?.select?.(); }
  return (
    <div className="update-address">
      <input className="update-address__input" id="study-update-address" readOnly value={address} aria-label={ui('安装地址')} onFocus={event => event.target.select()} />
      <Button size="sm" variant={copied ? 'secondary' : 'primary'} icon={copied ? 'check' : undefined} onClick={copy}>
        {copied ? ui('已复制') : ui('复制安装地址')}
      </Button>
    </div>
  );
}

function GuidedUpgrade({ update, host, address = update.assetUrl || update.url, onBusyChange }) {
  // A host that is not DSH upgrades its own way (ui/host-parts.js).
  const Own = hostPart('UpgradeGuide');
  if (Own) return <Own update={update} host={host} onBusyChange={onBusyChange} />;
  return (
    <section className="update-guided" aria-label={ui('手动升级')}>
      <p className="update-lead">{ui('DSH 插件不会自动更新。按下面 4 步换成新版本，学习库和设置都会保留：')}</p>
      <CopyAddress address={address} />
      <ol className="update-steps">
        <li><strong>{ui('卸载旧版')}</strong><span>{ui('打开 DSH 的「插件」管理，找到 StudyHub，点「卸载」。')}</span></li>
        <li><strong>{ui('添加插件')}</strong><span>{ui('在同一页点「添加插件」。')}</span></li>
        <li><strong>{ui('粘贴地址')}</strong><span>{ui('粘贴上面复制的安装地址，安装后点「启用」。')}</span></li>
        <li><strong>{ui('重启 DSH')}</strong><span>{ui('桌面版完全退出后重新打开；网页版重启 DSH 服务后刷新页面。')}</span></li>
      </ol>
      {host?.openPluginManager && <Button variant="secondary" size="sm" icon="external" onClick={() => host.openPluginManager()}>{ui('打开插件管理')}</Button>}
      <p className="update-note">{ui('桌面版提示：在插件管理里操作无需退出；若改用命令行安装，请先完全退出桌面版（包括托盘图标）。')}</p>
    </section>
  );
}

/** The install answered and DSH loaded the new code at once (restartRequired false). Only an answer that says so is "no restart": the page that asked is the old code, so opening StudyHub again is what shows the new version. */
const appliedAtOnce = phase => phase.restartRequired === false;

function Installed({ phase, host, onGuided }) {
  if (appliedAtOnce(phase)) return (
    <div className="update-done">
      <InlineMessage tone="success" boxed title={uiFormat('已升级到 {0}', [phase.version])}>
        {ui('新版本已经在运行，不用重启 DSH。')}
      </InlineMessage>
      <p className="update-note">{ui('这个页面可能还是旧版本的画面：重新打开 StudyHub，看到的就是新版本。学习库和设置不受影响。')}</p>
      {host?.openPluginManager && <Button variant="quiet" size="sm" icon="external" onClick={() => host.openPluginManager()}>{ui('在插件管理中查看')}</Button>}
    </div>
  );
  return (
    <div className="update-done">
      <InlineMessage tone="success" boxed title={uiFormat('已安装 {0}', [phase.version])}>
        {restartInstruction(phase.desktop)}
      </InlineMessage>
      <p className="update-note">{ui('重启前，当前页面仍在运行旧版本；学习库和设置不受影响。')}</p>
      {/* A restart that left the old process running cannot be seen from here; this is the way out for a learner who restarted and still sees this page. */}
      <p className="update-note">
        {phase.desktop ? ui('重启后还看到这个提示？先确认已经从托盘退出 DSH；还是不行，可以改用手动升级。')
          : ui('重启后还看到这个提示？先确认 DSH 服务已经停止、重新启动过，并刷新了页面；还是不行，可以改用手动升级。')}
        {onGuided && <> <Button variant="link" size="sm" onClick={onGuided}>{ui('查看手动升级步骤')}</Button></>}
      </p>
      {host?.openPluginManager && <Button variant="quiet" size="sm" icon="external" onClick={() => host.openPluginManager()}>{ui('在插件管理中查看')}</Button>}
    </div>
  );
}

const NON_RETRYABLE_INSTALL_CODES = new Set(['UPDATE_STALE', 'UPDATE_NO_INSTALLER', 'UPDATE_UNAVAILABLE']);

/** The upgrade dialog: version, release notes, and one-click or guided upgrade. */
export function UpdateDialog({ update, onClose, initialPhase = null }) {
  const { call, host } = useStudy();
  const language = useUiLanguage();
  useInjectCss(css, 'study-update');
  const toast = useToast();
  const available = canUpgrade(update);
  // A pending install is complete only for that version; a later release stays actionable.
  const [savedPhase, setPhase] = useState(initialPhase || (update.pendingRestart && !available
    ? { phase: 'installed', version: update.pendingRestart, restartRequired: true, desktop: !!update.install?.desktop } : { phase: 'idle' }));
  let phase = savedPhase.phase === 'installed' && available && isNewerVersion(update.latest, savedPhase.version)
    ? { phase: 'idle' } : savedPhase;
  if (update.pendingRestart && !available && phase.phase !== 'working' &&
      (phase.phase !== 'installed' || isNewerVersion(update.pendingRestart, phase.version))) {
    phase = { phase: 'installed', version: update.pendingRestart, restartRequired: true, desktop: !!update.install?.desktop };
  }
  const [guided, setGuided] = useState(false), [checking, setChecking] = useState(false), [checkError, setCheckError] = useState('');
  const [hostWorking, setHostWorking] = useState(false);
  // A restart that did not take effect: the install can be done again only when a release newer than this copy is known.
  const stuck = update.restartFailed || null;
  const inApp = update.install?.available === true && !guided && !!update.assetUrl && (!stuck || available);
  const working = phase.phase === 'working';
  const busy = working || hostWorking;
  const notes = selectReleaseNotes(update.notes, language);
  async function upgrade(confirmJobs = false) {
    setPhase({ phase: 'working' });
    const next = await startUpgrade(call, update, { confirmJobs });
    setPhase(next);
    if (next.phase === 'installed') refreshUpdate(call);
  }
  async function recheck() {
    setChecking(true); setCheckError('');
    const result = await refreshUpdate(call, { force: true });
    setChecking(false);
    if (result?.error) setCheckError(checkErrorCode(String(result.error)));
  }
  async function later() {
    try { await savePreferences(call, { snooze: update.latest }); toast.info(uiFormat('{0} 先不提醒了，可在「设置 › 备份导入与更新 › 关于与更新」里随时升级。', [update.latest])); }
    catch { toast.error(ui('没能保存「稍后提醒」，请再试一次。')); return; }
    onClose('later');
  }
  const published = formatDateTime(update.publishedAt, 'day');
  const description = uiFormat('当前版本 {0}', [update.current]) + (published ? ` · ${uiFormat('发布于 {0}', [published])}` : '');
  let primary = null;
  if (phase.phase === 'installed') primary = <Button variant="primary" onClick={() => onClose('done')}>{ui('知道了')}</Button>;
  else if (phase.phase === 'error' && phase.code === 'UPDATE_STALE') primary = <Button variant="primary" onClick={() => onClose('stale')}>{ui('知道了')}</Button>;
  else if (inApp && phase.phase === 'error' && !NON_RETRYABLE_INSTALL_CODES.has(phase.code)) primary = <Button variant="primary" onClick={() => upgrade(false)}>{ui('重试升级')}</Button>;
  else if (inApp && phase.phase === 'confirm') primary = <Button variant="primary" onClick={() => upgrade(false)}>{ui('确认升级')}</Button>;
  else if (inApp && phase.phase === 'jobs') primary = <Button variant="primary" onClick={() => upgrade(true)}>{ui('停止任务并升级')}</Button>;
  else if (inApp && phase.phase !== 'error') primary = <Button variant="primary" icon="sparkle" busy={working} onClick={() => setPhase({ phase: 'confirm' })}>{stuck ? uiFormat('重新安装 {0}', [update.latest]) : uiFormat('一键升级到 {0}', [update.latest])}</Button>;
  else if (stuck && !available) primary = <Button variant="primary" busy={checking} onClick={recheck}>{ui('检查更新')}</Button>;
  const footer = (
    <div className="update-footer">
      <a className="update-release-link" href={update.url} target="_blank" rel="noreferrer">{ui('查看发布页')}<Icon className="sh-icon--inline" name="external" /></a>
      <span className="update-footer__actions">
        {phase.phase !== 'installed' && !stuck && <Button variant="quiet" lock={busy} onClick={later}>{ui('稍后提醒')}</Button>}
        {primary}
      </span>
    </div>
  );
  return (
    <Dialog title={phase.phase === 'installed' ? (appliedAtOnce(phase) ? uiFormat('StudyHub {0} 已升级', [phase.version]) : uiFormat('StudyHub {0} 等待重启', [phase.version])) : stuck ? uiFormat('StudyHub {0} 没有生效', [stuck.pending]) : uiFormat('StudyHub {0} 可以升级了', [update.latest])} description={description} size="md" busy={busy} onClose={onClose} footer={footer}
      className="update-dialog" bodyLabel={ui('升级说明')}>
      {phase.phase === 'installed' ? <><Installed phase={phase} host={host} onGuided={guided ? undefined : () => setGuided(true)} />{guided && <GuidedUpgrade update={update} host={host} onBusyChange={setHostWorking} />}</> : <>
        {stuck && <InlineMessage tone="warning" boxed actionsBelow className="update-stuck" action={inApp ? { label: ui('改用手动升级'), onClick: () => { setGuided(true); setPhase({ phase: 'idle' }); } } : undefined}>
          <p>{uiFormat('现在运行的是 {0}。{1} 安装过 {2}，之后 DSH 重新启动过，运行的仍是 {0}。', [stuck.running, formatDateTime(stuck.installedAt), stuck.pending])}</p>
          <p>{ui('可能的原因：升级装进了这台电脑上的另一份 StudyHub（另一个配置），这一份还是旧的；或者新版本的文件没有真正换上。')}</p>
        </InlineMessage>}
        {stuck && !available && <p className="update-lead">{uiFormat('{0} 的安装包地址在下面，可以按步骤手动安装；也可以点「检查更新」看有没有更新的版本。', [stuck.pending])}</p>}
        {checkError && <InlineMessage tone="warning" className="update-dialog__inline">{updateErrorText({ ...update, error: checkError }, { manual: true })}</InlineMessage>}
        {update.pendingRestart && available && <p className="update-lead">{uiFormat('已安装 {0}，尚未重启。可以直接安装 {1}，然后重启一次 DSH。', [update.pendingRestart, update.latest])}</p>}
        {notes && (!stuck || available) ? <section className="update-notes-wrap" aria-label={ui('更新内容')}>
          <h3>{ui('更新内容')}</h3>
          <div className="update-notes"><Markdown links={false} text={notes} /></div>
        </section> : update.source === 'fallback' && (!stuck || available) && <p className="update-note">{ui('这次没能取得更新内容，请点「查看发布页」阅读。')}</p>}
        {inApp && phase.phase === 'idle' && <p className="update-lead">{ui('StudyHub 会从 GitHub 发布页下载安装包，核对 SHA256 校验值后交给 DSH 插件管理安装。')}</p>}
        {/* Whether this DSH loads the new code at once (and closes this page) or waits for a restart is known only afterwards, so both are covered. */}
        {inApp && phase.phase === 'confirm' && <InlineMessage tone="info" boxed title={ui('确认升级？')}>
          {uiFormat('升级需要几十秒。DSH 可能在安装时关掉本页：过一会儿重新打开 StudyHub，装好了会提示「已升级到 {0}」；需要重启 DSH 的话也会告诉你。', [update.latest])}
        </InlineMessage>}
        {inApp && phase.phase === 'working' && <p className="update-lead" role="status">{ui('正在下载并校验安装包，然后交给 DSH 安装…')}<br />{ui('本页被关掉也不影响安装，过一会儿重新打开 StudyHub 即可。')}</p>}
        {inApp && phase.phase === 'jobs' && <InlineMessage tone="warning" boxed title={uiFormat('有 {0} 个后台任务正在运行', [phase.jobs])}>
          {ui('升级会先停止这些任务；已完成的部分会保留。也可以等任务结束后再升级。')}
        </InlineMessage>}
        {phase.phase === 'error' && <InlineMessage tone="error" boxed title={ui('这次没有升级成功')}
          action={{ label: ui('改用手动升级'), onClick: () => { setGuided(true); setPhase({ phase: 'idle' }); } }}>{phase.message || failureMessage(phase.code, phase)}</InlineMessage>}
        {!inApp && <GuidedUpgrade update={update} host={host} address={stuck && !available ? stuck.assetUrl || update.url : undefined} onBusyChange={setHostWorking} />}
      </>}
    </Dialog>
  );
}

/** Settings › 关于与更新. */
export function UpdateSettings({ update, onOpen, checking = false, extension, retrievalStatus = null, onExtension, onCheck, diagnostic, initialCheckError = '', initialSaveError = '' }) {
  const { call, host } = useStudy();
  useInjectCss(css, 'study-update');
  const [saving, setSaving] = useState(false), [checkError, setCheckError] = useState(initialCheckError), [saveError, setSaveError] = useState(initialSaveError);
  const resolvedRetrieval = retrievalStatus || (extension ? { extension } : null);
  const resolvedExtension = resolvedRetrieval?.extension || extension;
  // The check compares StudyHub only; the search extension is installed once and is not updated with it.
  const staleExtension = resolvedExtension?.installed && (resolvedExtension.outdated || resolvedExtension.pendingRestart || resolvedExtension.restartFailed)
    ? resolvedExtension
    : null;
  async function checkUpdates() {
    setCheckError('');
    const result = await refreshUpdate(call, { force: true });
    onCheck?.();
    if (result?.error) setCheckError(String(result.error));
  }
  const available = canUpgrade(update), stuck = update?.restartFailed || null;
  // How the check stands: tone and words differ for "up to date", "restart needed", "never checked". An extension behind is said once, by its update notice below.
  const status = !update ? null
    : stuck ? { tone: 'warning', text: uiFormat('StudyHub {0} 没有生效：DSH 重启过，运行的仍是 {1}。', [stuck.pending, stuck.running]), action: { label: ui('查看处理办法'), onClick: onOpen } }
    : update.pendingRestart ? { tone: 'info', text: uiFormat('已安装 {0}，重启 DSH 后生效。', [update.pendingRestart]) }
      : available || update.error || staleExtension ? null
        : update.checkedAt ? { tone: 'success', text: ui('已是最新版本。') } : { tone: 'hint', text: ui('还没有检查过更新。') };
  const retry = { label: ui('重试'), onClick: checkUpdates };
  // The sentence for one failure, with a way to the release page whenever GitHub itself answered (not for "cannot connect").
  const failure = (code, manual) => <>
    {updateErrorText({ ...update, error: code }, { manual })}
    {code !== 'network' && <> <a href={update?.url} target="_blank" rel="noreferrer">{ui('查看发布页')}</a></>}
  </>;
  async function toggle(autoCheck) {
    setSaving(true); setSaveError('');
    try { await savePreferences(call, { autoCheck }); } catch (error) { setSaveError(errorMessage(error)); }
    finally { setSaving(false); }
  }
  return (
    <fieldset className="settings-section update-settings" data-tour="settings-update">
      <legend className="settings-section__title">{ui('关于与更新')}</legend>
      <dl className="update-facts">
        <div><dt>{ui('当前版本')}</dt><dd>{update?.current || '—'}</dd></div>
        {host?.capabilities?.edition !== 'desktop' && (
          <div><dt>{ui('已安装版本')}</dt><dd>{update?.installed || update?.pendingRestart || update?.current || '—'}</dd></div>
        )}
        <div><dt>{ui('最新已知版本')}</dt><dd>{update?.latest || '—'}</dd></div>
        <div><dt>{ui('上次检查')}</dt><dd>{update?.checkedAt ? formatDateTime(update.checkedAt) : ui('尚未检查')}</dd></div>
      </dl>
      {update?.pendingRestart && <Hint className="update-settings__hint">{ui('当前版本是正在运行的代码；已安装版本在重启 DSH 后生效。')}</Hint>}
      {available && !stuck && <Banner className="update-settings__banner" tone="info" icon="sparkle" title={uiFormat('有新版本 {0}', [update.latest])} action={{ label: ui('查看升级'), variant: 'primary', onClick: onOpen }} />}
      {checkError ? <InlineMessage className="update-settings__inline" tone="error" title={ui('没能检查更新')} action={retry}>{failure(checkErrorCode(checkError), true)}</InlineMessage>
        : update?.error ? <InlineMessage className="update-settings__inline" tone="warning" action={retry}>{failure(update.error, false)}</InlineMessage> : null}
      {!checkError && status && (status.tone === 'hint' ? <Hint className="update-settings__hint">{status.text}</Hint> : <InlineMessage className="update-settings__inline" tone={status.tone} action={status.action}>{status.text}</InlineMessage>)}
      {saveError && <InlineMessage className="update-settings__inline" tone="error" onDismiss={() => setSaveError('')}>{ui('没能保存这个设置，已恢复原来的选择。')}</InlineMessage>}
      {resolvedExtension?.installed && <ExtensionUpdateNotice status={resolvedRetrieval} onStatus={onExtension} />}
      <div className="update-settings__actions">
        <Button size="sm" busy={checking} onClick={checkUpdates}>{ui('检查更新')}</Button>
        <Checkbox checked={update?.autoCheck !== false} disabled={saving || !update} onChange={toggle} label={ui('自动检查更新')} />
      </div>
      <p className="settings-section__lead">{ui('自动检查通常间隔 6 小时，失败后会缩短间隔。手动检查立即查询，不自动安装，也不发送学习数据。')}</p>
      {diagnostic && <div className="update-settings__diagnostic" data-tour="settings-diagnostic">
        <CopyDiagnosticsButton describe={diagnostic} variant="secondary" />
        <Hint className="update-settings__hint">{host?.capabilities?.edition === 'desktop'
          ? ui('报问题时点「复制诊断信息」发给开发者，可先点「看看会复制什么」预览。只含版本、页面、报错摘要与基础计数，不含资料与题目内容。')
          : ui('报问题时点「复制诊断信息」发给开发者，可先点「看看会复制什么」预览。只含版本、页面、报错摘要与基础计数，不含资料与题目内容。DSH 版本请自己补上。')}</Hint>
      </div>}
    </fieldset>
  );
}

/* Each place that opens the dialog owns it, so a second StudyHub seat on the
   same page (conversation tab + right sidebar) never opens a hidden copy. */

/** Connected settings section for the Settings page. */
export function UpdateSettingsPanel() {
  const { call } = useStudy();
  const { update, checking } = useUpdateStore();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!snapshot.update && !snapshot.checking) refreshUpdate(call); }, [call]);
  // Whether the search extension is behind this StudyHub rides along with the retrieval status (the shared store: an install elsewhere shows here).
  const retrieval = useRetrievalStatus({ call });
  const extension = retrieval.data?.extension;
  const describe = useDiagnostics(currentStudyHubVersion, currentUpgradeMarker);
  return <>
    <UpdateSettings update={update} checking={checking} onOpen={() => setOpen(true)} extension={extension} retrievalStatus={retrieval.data} onExtension={value => setRetrievalStatus(value)} onCheck={retrieval.refresh}
      diagnostic={() => describe()} />
    {open && update && <UpdateDialog update={update} onClose={() => setOpen(false)} />}
  </>;
}

/** Sidebar chip and its dialog. */
export default function UpdateCenter({ compact = false }) {
  const { update } = useUpdateStore();
  const [open, setOpen] = useState(false);
  return <>
    <UpdateChip update={update} compact={compact} onOpen={() => setOpen(true)} />
    {open && update && <UpdateDialog update={update} onClose={() => setOpen(false)} />}
  </>;
}
