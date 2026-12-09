/* WP15 · lightweight update watcher, store and sidebar chip. Kept decoupled from
   ui/UpdateCenter.jsx so initial workspace/desktop load avoids ExtensionPanel,
   Markdown-rendered release notes and the upgrade dialog until the chip is clicked or
   Settings › 关于与更新 opens. */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ui, uiFormat, errorMessage, useUiLanguage } from './i18n.js';
import { useInjectCss } from './shared.js';
import { Badge, Button, Dialog, LoadingState, Tooltip, useToast } from './components/index.js';
import { lazyBoundary } from './lazy-boundary.jsx';
import { isNewerVersion } from '../lib/contracts/update-contract.js';
export { isNewerVersion };
import chipCss from './update-chip.css';
import { useStudy } from './study-context.jsx';
import { ANY_PAGE } from './ActionFeedback.jsx';
import { version as builtVersion } from '../package.json';

let snapshot = { update: null, checking: false };
const listeners = new Set();
const setStore = patch => { snapshot = { ...snapshot, ...patch }; listeners.forEach(listener => listener()); };
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
const read = () => snapshot;
export const useUpdateStore = () => useSyncExternalStore(subscribe, read, read);
/** Read the current update store snapshot without subscribing. */
export const getUpdateSnapshot = () => snapshot;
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

/** Persist update preferences (`autoCheck`, `snooze`, `upgradeTold`) and merge into the shared store. */
export async function savePreferences(call, preferences) {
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
export const canUpgrade = update => !!update && (update.upgradeAvailable ??
  (update.newer && isNewerVersion(update.latest, update.pendingRestart || update.installed || update.current)));

/** null | 'new' | 'restart' | 'stuck': what the sidebar chip should say. 'stuck' (a restart that did not take effect) outranks a new-version nudge and is not silenced by 稍后提醒 or by switching checks off. */
export function chipState(update) {
  if (!update) return null;
  if (update.restartFailed) return 'stuck';
  if (canUpgrade(update) && update.autoCheck !== false && !update.snoozed) return 'new';
  if (update.pendingRestart) return 'restart';
  return null;
}

/** What restarting means, in the one wording the chip's explanation and the "installed" page share: the desktop app is quit completely, a service is restarted. */
export const restartInstruction = desktop => (desktop
  ? ui('请完全退出 DSH 桌面版（包括托盘图标）后重新打开，新版本才会生效。')
  : ui('请重启 DSH 服务（停止后用原来的方式重新启动），再刷新页面，新版本才会生效。'));

function UpdateChipView({ state, update, onOpen, compact }) {
  useUiLanguage();
  useInjectCss(chipCss, 'study-update-chip');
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

/** The sidebar chip: quiet, only when there is something to do. Hover and focus explain what to do (restart) or what happened (stuck). */
export function UpdateChip({ update, onOpen, compact = false }) {
  const state = chipState(update);
  if (!state) return null;
  return <UpdateChipView state={state} update={update} onOpen={onOpen} compact={compact} />;
}

function UpdateDialogLoading({ update, onClose }) {
  const available = canUpgrade(update);
  const stuck = update?.restartFailed || null;
  const title = update?.pendingRestart && !available
    ? uiFormat('StudyHub {0} 等待重启', [update.pendingRestart])
    : stuck
      ? uiFormat('StudyHub {0} 没有生效', [stuck.pending])
      : uiFormat('StudyHub {0} 可以升级了', [update?.latest]);
  return (
    <Dialog title={title} size="md" onClose={onClose} className="update-dialog" bodyLabel={ui('升级说明')}>
      <LoadingState label={ui('正在打开…')} />
    </Dialog>
  );
}

const LazyUpdateDialog = lazyBoundary(() => import('./UpdateCenter.jsx'), {
  pick: mod => mod.UpdateDialog,
  loading: UpdateDialogLoading,
});

/** Sidebar chip and its lazily loaded dialog. */
export default function UpdateCenter({ compact = false }) {
  const { update } = useUpdateStore();
  const [open, setOpen] = useState(false);
  return <>
    <UpdateChip update={update} compact={compact} onOpen={() => setOpen(true)} />
    {open && update && <LazyUpdateDialog update={update} onClose={() => setOpen(false)} />}
  </>;
}
