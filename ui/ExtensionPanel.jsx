import React, { useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { ui, uiFormat } from './i18n.js';
import { useInjectCss } from './shared.js';
import { Button, ConfirmDialog, Hint, Icon, InlineMessage, ProgressBar, Select, Tooltip } from './components/index.js';
import { usePolling } from './use-polling.js';
import { cancelInstall, indexProgress, restartDone, runInstall, runUninstall, startIndex } from './retrieval-extension-flow.js';
import { courseScopeLine, indexAction } from './index-scope.js';
import css from './large-documents.css';
import { refreshRetrievalStatus, setRetrievalStatus, useRetrievalStatus } from './retrieval-status.js';
import { useLiveEffect } from './use-async.js';
import ExtensionNotStarted, { resetLine } from './ExtensionNotStarted.jsx';
import IndexNote from './IndexNote.jsx';
import { useStudy } from './study-context.jsx';
import { AppContext } from './app/app-context.js';
import { HandOff } from './hand-off/HandOff.jsx';
import { hasChatHost } from './hand-off/use-hand-off.js';
import { DiagnosticBar } from './install/DiagnosticActions.jsx';
import { SETUP_FAILED_WHAT, extensionDiagnostic } from './install/install-diagnostics.js';

const diagRow = (resetKey, diagnostic) => (
  <DiagnosticBar row resetKey={resetKey} diagnostic={diagnostic}>
    {input => <HandOff id="setup.failed" input={input} what={SETUP_FAILED_WHAT} />}
  </DiagnosticBar>
);

/* The one-click path to searching a large textbook (WP28b): install the search
   extension, then build the index of a course. No file is edited and no command is
   typed. Shown in Settings and on the 大教材建议 card; both pass the host's retrieval
   status (retrieval.status, with `extension` and `companion`). */

/* What each component of the search extension is, and what its install script does, so the
   approval is an informed one. A package not listed here still gets the general explanation. */
const COMPONENTS = {
  'onnxruntime-node': '运行检索模型的引擎（微软 ONNX Runtime），把每页文字变成可比较的向量。脚本按你的系统准备运行库，部分系统需要另外下载。',
  protobufjs: '读取检索模型文件格式（Protocol Buffers）的工具库。脚本只做版本检查。',
  sharp: '图片处理库：检索用的模型工具包（Transformers.js）附带依赖它，检索文字时用不到。脚本检查适合你系统的图片运行库是否就绪。',
};
const COMPONENT_UNKNOWN = '检索扩展依赖的组件；脚本用来准备适合你电脑的文件。';

/** Installed but not running: ask the learner to restart DSH (or wait for StudyHub Desktop's service), and meanwhile check quietly in case it comes up anyway. */
function StartupWait({ desktop = false, desktopHost = false, refresh }) {
  usePolling(() => refresh(), { intervalMs: 3000 });
  return (
    <p className="extension-panel__lead" role="status">
      {desktopHost
        ? ui('检索扩展已安装，正在启动检索服务…')
        : desktop
          ? ui('检索扩展已安装。请完全退出 DSH 桌面版（包括托盘图标）后重新打开，检索扩展才会启动。')
          : ui('检索扩展已安装。请手动重启 DSH 以应用。')}
    </p>
  );
}

/* Module-level single-flight store for extension install/update: survives tab & page switches so approval dialogs,
   in-flight progress, errors, and uninstall locking are never lost when the learner keeps studying. */
const INITIAL_INSTALL_STATE = Object.freeze({ busy: false, cancelling: false, cancelled: false, error: '', approval: null, restart: false, done: false, boot: undefined });
let installState = INITIAL_INSTALL_STATE;
let installInFlight = null;
const installListeners = new Set();
const notifyInstall = () => { for (const listener of installListeners) listener(); };
const setInstallState = patch => { installState = { ...installState, ...patch }; notifyInstall(); };
const subscribeInstall = listener => { installListeners.add(listener); return () => installListeners.delete(listener); };
const getInstallState = () => installState;

export function resetExtensionInstallStore() {
  installInFlight = null;
  installState = INITIAL_INSTALL_STATE;
  notifyInstall();
}

function startSharedExtensionInstall(call, approved, onStatus) {
  if (installInFlight) return installInFlight;
  setInstallState({ busy: true, cancelling: false, cancelled: false, error: '' });
  installInFlight = (async () => {
    try {
      const result = await runInstall(call, approved);
      if (result.phase === 'approval') {
        setInstallState({ busy: false, cancelling: false, cancelled: false, approval: result.pending });
        return result;
      }
      if (result.phase === 'cancelled') {
        setInstallState({ busy: false, cancelling: false, cancelled: true, approval: null, error: '' });
        return result;
      }
      if (result.phase === 'error') {
        setInstallState({ busy: false, cancelling: false, cancelled: false, approval: null, error: result.message });
        return result;
      }
      setInstallState({ busy: false, cancelling: false, cancelled: false, approval: null, error: '', restart: result.restartRequired, done: true, boot: result.status?.boot });
      if (result.status) {
        setRetrievalStatus(result.status);
        onStatus?.(result.status);
      }
      return result;
    } catch (failure) {
      setInstallState({ busy: false, cancelling: false, cancelled: false, approval: null, error: String(failure?.message || failure || '') });
      return { phase: 'error', message: String(failure?.message || failure || '') };
    } finally {
      installInFlight = null;
    }
  })();
  return installInFlight;
}

async function cancelSharedExtensionInstall(call) {
  if (!installState.busy || installState.cancelling || typeof call !== 'function') return { cancelled: false };
  setInstallState({ cancelling: true });
  const outcome = await cancelInstall(call);
  if (!outcome.cancelled && installState.busy) setInstallState({ cancelling: false });
  return outcome;
}

/** Install (or update) the extension: the approval step, the busy state, the cancel control, the error. Shared across mounts by panel and update notice. */
function useExtensionInstall({ onStatus, initialApproval = null, initialDone = null }) {
  const { call } = useStudy();
  const shared = useSyncExternalStore(subscribeInstall, getInstallState, getInstallState);
  const [localApproval, setLocalApproval] = useState(initialApproval);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  const install = approved => startSharedExtensionInstall(call, approved, next => onStatusRef.current?.(next));
  const cancel = () => cancelSharedExtensionInstall(call);
  const setApproval = next => {
    setLocalApproval(next);
    setInstallState({ approval: next });
  };
  return {
    busy: shared.busy,
    cancelling: shared.cancelling,
    cancelled: shared.cancelled,
    error: shared.error,
    approval: shared.approval ?? localApproval,
    restart: shared.done ? shared.restart : !!initialDone?.restart,
    done: shared.done || !!initialDone,
    boot: shared.done ? shared.boot : initialDone?.boot,
    install,
    cancel,
    setApproval,
  };
}

function ApprovalDialog({ approval, busy, install, close, isDesktopApp = false }) {
  if (!approval) return null;
  // install() reports its own errors and closes the approval; the dialog only keeps the learner from asking twice.
  return <ConfirmDialog tone="primary" title={ui('允许安装组件的脚本？')} confirmLabel={ui('允许并继续')} busy={busy}
    description={isDesktopApp
      ? ui('检索扩展依赖的这些组件，安装时要运行自带的脚本（用来取得适合你电脑的运行文件）。StudyHub 桌面版默认会先征得你确认。')
      : ui('检索扩展依赖的这些组件，安装时要运行自带的脚本（用来取得适合你电脑的运行文件）。DSH 默认会拦下它们，需要你确认。')}
    onConfirm={() => install(approval)} onDone={() => {}} onClose={close}>
    <ul className="extension-panel__pending">{approval.map(name => <li key={name}><code>{name}</code>
      <small className="extension-panel__purpose">{ui(COMPONENTS[name] || COMPONENT_UNKNOWN)}</small></li>)}</ul>
    <Hint>{ui('这些都是常用的开源组件，脚本只在安装时运行一次。取消后不会安装检索扩展，其他功能不受影响。')}</Hint>
  </ConfirmDialog>;
}

/** Single source of truth for ExtensionUpdateNotice's branch and flow ownership, shared with ExtensionPanel so
 *  cancelled notices, error banners, DiagnosticBar, and ApprovalDialog never render twice or diverge. */
export function extensionUpdateNoticeState(status, flow = {}, sharedBoot = undefined) {
  const extension = status?.extension;
  if (!extension?.installed) {
    return { mode: 'none', stuck: null, pendingRestart: null, appliedNow: false, canUpdate: false, ownsFlow: false, showsPrimary: false };
  }
  const canUpdate = extension.canInstall !== false;
  const restarted = restartDone(flow.boot, status?.boot ?? sharedBoot);
  const stuck = (!flow.done || restarted) ? (extension.restartFailed || null) : null;
  const pendingRestart = !flow.done && extension.pendingRestart
    ? extension.pendingRestart
    : (flow.done && flow.restart && !restarted ? (extension.expected || extension.version || true) : null);
  const appliedNow = Boolean(flow.done && !flow.restart);
  const mode = (pendingRestart || appliedNow) ? 'updated' : stuck ? 'stuck' : extension.outdated ? 'outdated' : 'none';
  const ownsFlow = mode === 'stuck' || mode === 'outdated';
  return { mode, stuck, pendingRestart, appliedNow, canUpdate, ownsFlow, showsPrimary: ownsFlow && canUpdate };
}

/** An installed extension older than the one this StudyHub ships (DSH's update of StudyHub does not touch it): say so, and update it in one click.
 *  Pending-restart and failed-restart markers come from the host (`extension.pendingRestart`, `extension.restartFailed`), so switching tabs
 *  or closing the window to the tray never loses the restart notice. */
export function ExtensionUpdateNotice({ status, onStatus, initialApproval = null, initialDone = null }) {
  const { call, host } = useStudy();
  const flow = useExtensionInstall({ onStatus, initialApproval, initialDone });
  const extension = status?.extension;
  const desktop = !!extension?.desktop;
  const isDesktopApp = !!extension?.desktopHost || host?.capabilities?.edition === 'desktop';
  const reusingDsh = isDesktopApp && extension?.source === 'dsh';
  const { data: shared } = useRetrievalStatus({ call, enabled: false });
  const { mode, stuck, pendingRestart, canUpdate } = extensionUpdateNoticeState(status, flow, shared?.boot);
  usePolling(() => refreshRetrievalStatus(call), { intervalMs: 5000, enabled: !!pendingRestart && typeof call === 'function' });
  if (mode === 'none') return null;
  const busyHint = isDesktopApp
    ? ui('正在下载并安装检索扩展，通常需要几分钟。期间可以继续学习，不要关闭 StudyHub。')
    : ui('正在下载并安装检索扩展，通常几分钟。期间可以继续学习，不要关闭 DSH。');
  if (mode === 'updated') return (
    <div className="extension-panel__update">
      <InlineMessage tone={pendingRestart ? 'warning' : 'success'} boxed title={ui('检索扩展已更新')}>
        {pendingRestart ? (isDesktopApp
          ? ui('正在应用更新并重启检索服务…')
          : desktop
            ? <Tooltip layer content={`${ui('只关掉窗口不会换上新版检索扩展，旧服务还在后台运行。完全退出 DSH 桌面版（包括托盘图标）后重新打开，新版才会接手；在此之前旧版本继续运行，建索引和检索都照常可用。')}\n${ui('重启之后这条提示就会消失。')}`}>
              <span tabIndex={0}>{ui('这次更新要完全退出 DSH 桌面版（包括托盘图标）后重新打开才会生效。')}</span></Tooltip>
            : <Tooltip layer content={`${ui('重启 DSH 才会换上刚更新的检索扩展；在此之前旧版本继续运行，建索引和检索都照常可用。')}\n${ui('重启之后这条提示就会消失。')}`}>
              <span tabIndex={0}>{ui('这次更新要重启 DSH 之后才会生效。')}</span></Tooltip>)
          : (isDesktopApp ? ui('已更新并生效，无需重启。') : ui('已更新，无需重启。'))}
      </InlineMessage>
    </div>
  );
  return (
    <div className="extension-panel__update">
      {stuck ? (
        <InlineMessage tone="warning" boxed title={uiFormat('检索扩展 {0} 没有生效', [stuck.pending])}>
          {isDesktopApp ? (
            <p>{canUpdate
              ? uiFormat('检索扩展 {0} 没有生效，请点下面的按钮重新安装。', [stuck.pending])
              : uiFormat('检索扩展 {0} 没有生效，且当前系统不支持一键重新安装。', [stuck.pending])}</p>
          ) : <>
            <p>{stuck.running
              ? uiFormat('DSH 重新启动过，现在安装的仍是检索扩展 {0}（之前安装过 {1}）。', [stuck.running, stuck.pending])
              : uiFormat('DSH 重新启动过，但检索扩展 {0} 没有装上。', [stuck.pending])}</p>
            <p>{ui('可能的原因：更新装进了这台电脑上的另一份 DSH 配置，这一份还是旧的；或者新版文件没有真正换上。点下面的按钮在这份 DSH 里重新安装。')}</p>
          </>}
        </InlineMessage>
      ) : (
        <InlineMessage tone="warning" boxed title={ui('检索扩展需要更新')}>
          {reusingDsh
            ? (canUpdate
              ? uiFormat('本机 DSH 里的检索扩展版本较旧（当前 {0}，新版 {1}）。更新会在 StudyHub 桌面版独立安装新版并立即生效，不影响 DSH。', [extension.version, extension.expected])
              : uiFormat('本机 DSH 里的检索扩展版本较旧（当前 {0}，新版 {1}），请在 DSH 里更新检索扩展。', [extension.version, extension.expected]))
            : isDesktopApp
              ? (canUpdate
                ? uiFormat('这一版 StudyHub 带了更新过的检索扩展（已安装 {0}，新版 {1}）。更新后会自动生效，无需重启。', [extension.version, extension.expected])
                : uiFormat('这一版 StudyHub 带了更新过的检索扩展（已安装 {0}，新版 {1}），当前系统不支持应用内一键更新。', [extension.version, extension.expected]))
              : desktop
                ? uiFormat('这一版 StudyHub 带了更新过的检索扩展（已安装 {0}，新版 {1}）。更新后要完全退出 DSH 桌面版（包括托盘图标）后重新打开。', [extension.version, extension.expected])
                : uiFormat('这一版 StudyHub 带了更新过的检索扩展（已安装 {0}，新版 {1}）。更新后要重启 DSH。', [extension.version, extension.expected])}
        </InlineMessage>
      )}
      {canUpdate && <div className="extension-panel__progress-actions">
        <Button variant="primary" icon="download" busy={flow.busy} disabled={flow.busy} onClick={() => flow.install()}>{flow.busy ? ui('正在更新…') : (stuck ? ui('重新安装检索扩展') : ui('更新检索扩展'))}</Button>
        {flow.busy && isDesktopApp && <Button size="sm" variant="quiet" busy={flow.cancelling} disabled={flow.cancelling} onClick={flow.cancel}>{flow.cancelling ? ui('正在取消…') : ui('取消')}</Button>}
      </div>}
      {flow.busy && <Hint role="status">{busyHint}</Hint>}
      {flow.cancelled && !flow.busy && !flow.error && <InlineMessage tone="info">{ui('已取消安装。')}</InlineMessage>}
      {flow.error && <>
        <InlineMessage boxed title={ui('没能完成')}>{flow.error}</InlineMessage>
        {diagRow(flow.error, () => extensionDiagnostic({ status, stage: 'update', code: 'extension-update-failed', error: flow.error }))}
      </>}
      <ApprovalDialog approval={flow.approval} busy={flow.busy} install={flow.install} close={() => flow.setApproval(null)} isDesktopApp={isDesktopApp} />
    </div>
  );
}

/** 在任务里查看: a build that is a job of the 任务 console (it has a taskId) opens there with its pages, its stop and its whole reason.
 * A build of the original background run has no task, and outside the app (a preview, a test) nothing is drawn. */
function TaskLink({ run }) {
  const show = useContext(AppContext)?.nav?.show?.task;
  return run?.taskId && show ? <Button iconEnd="arrow-right" variant="link" size="sm" onClick={() => show(run.taskId)}>{ui('在任务里查看')}</Button> : null;
}

const names = courses => (courses || []).map(course => (typeof course === 'string' ? course : course?.name)).filter(Boolean);
const FINISHED = new Set(['complete', 'failed', 'cancelled']);

function IndexBuilder({ status, courses, defaultCourse, onDone, initialPlan, initialRun, document, demotePrimary = false }) {
  const { call, host } = useStudy();
  const canChat = hasChatHost(host);
  const list = names(courses);
  const [course, setCourse] = useState(defaultCourse && list.includes(defaultCourse) ? defaultCourse : '');
  const [plan, setPlan] = useState(initialPlan), [run, setRun] = useState(initialRun), [starting, setStarting] = useState(false), [problem, setProblem] = useState('');
  const selectId = useId();
  const running = run?.status === 'running';
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // The plan for the chosen course, whenever it is not being built.
  useLiveEffect(live => {
    if (running || typeof call !== 'function') return;
    Promise.resolve(call('retrieval.index.plan', { course })).then(value => { if (live() && value) setPlan(value); }, () => {});
  }, [course, running, run?.status]);
  // A build already under way (the page was closed and opened again) is picked up; a running one is followed.
  const check = async () => {
    const value = await Promise.resolve(call('retrieval.index.status', {})).catch(() => null);
    if (!alive.current || !value) return;
    setRun(value.status === 'idle' ? undefined : value);
    if (FINISHED.has(value.status)) onDone?.();
  };
  useEffect(() => {
    if (typeof call === 'function' && (!initialRun || initialRun.status === 'running')) void check();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  usePolling(check, { intervalMs: 1000, enabled: running && typeof call === 'function' });
  async function start() {
    setStarting(true); setProblem('');
    const result = await startIndex(call, course);
    if (!alive.current) return;
    setStarting(false);
    if (result.phase === 'started') setRun(result.run); else setProblem(result.message);
  }
  async function stop() { const value = await Promise.resolve(call('retrieval.index.cancel', {})).catch(() => null); if (value && alive.current) setRun(value); }
  const upToDate = plan && plan.toIndex === 0 && plan.toRemove === 0;
  const progress = running ? indexProgress(run) : null;
  // `document` (the material whose card this is): whose pages the build adds decides how loud the button is and what it is called.
  const action = indexAction({ plan, document, course, names: list });
  return (
    <div className="extension-panel__index">
      <div className="extension-panel__course">
        <label className="extension-panel__course-label" htmlFor={selectId}>{ui('要建立索引的课程')}
          <Select id={selectId} className="extension-panel__course-select" value={course} disabled={running || starting} onChange={setCourse}
            options={[{ value: '', label: ui('全部资料') }, ...list.map(name => ({ value: name, label: name }))]} />
        </label>
      </div>
      {/* The line keeps its room before the plan arrives, so the card does not grow under the reader. */}
      {!running && (plan
        ? <>
          <Tooltip layer anchorClassName="extension-panel__tip" content={`${ui('课程范围：这门课下所有资料的页（笔记、录音逐字稿每段算一页），检索目录按课程来建。')}\n${ui('所以下面的按钮补建的是整门课还缺的页，不只是某一份资料。')}`}>
            <p className="extension-panel__plan" role="status" tabIndex={0}>{courseScopeLine(plan, course)}{' '}<Icon name="info" className="sh-icon--inline" /></p></Tooltip>
          {plan.pages > 0 && <Hint>{ui('页数按课程累计，含 PDF 页、笔记与录音分段。')}</Hint>}
        </>
        : typeof call === 'function' && <p className="extension-panel__plan extension-panel__plan--waiting" aria-hidden="true" />)}
      {!running && action.note && <p className="extension-panel__plan extension-panel__plan--note">{action.note}</p>}
      {!running && <IndexNote firstRun={!!plan?.firstRun && !upToDate} modelMb={plan?.modelMb ?? 90} />}
      {running && <div className="extension-panel__progress">
        <ProgressBar className="extension-panel__bar" value={Math.min(run.done || 0, run.total || 1)} max={run.total || 1} label={ui('索引进度')} size="sm" />
        <p role="status">{progress.label}</p>
        {run.stage === 'model' && run.firstRun && <Hint>{ui('首次需要下载约 90 MB 的检索模型，只下载一次。')}</Hint>}
        <span className="extension-panel__progress-actions"><Button size="sm" variant="quiet" onClick={stop}>{ui('停止')}</Button><TaskLink run={run} /></span>
      </div>}
      {!running && <Tooltip layer anchorClassName="extension-panel__tip" content={`${ui('在本机把还没编目录的页编好，不调用 AI，不花 token。')}\n${ui('可以随时停止，已建好的部分会保留。')}`}>
        <span className="extension-panel__action"><Button variant={demotePrimary && action.variant === 'primary' ? 'secondary' : action.variant} busy={starting} disabled={starting || !!upToDate || plan?.canIndex === false} onClick={start}>{action.label}</Button></span></Tooltip>}
      {problem && <>
        <InlineMessage>{problem}</InlineMessage>
        {diagRow(problem, () => extensionDiagnostic({ status, stage: 'index-start', course, error: problem }))}
      </>}
      {run?.status === 'complete' && <InlineMessage tone="success" boxed>
        {run.upgraded > 0
          ? (canChat
            ? uiFormat('已为「{0}」更新索引：新增 {1} 页，升级格式 {2} 页，移除 {3} 页，{4} 页无需更新。出题和 AI 带学现在会用它挑选相关页面。', [run.course || ui('全部资料'), run.added ?? 0, run.upgraded, run.removed ?? 0, run.unchanged ?? 0])
            : uiFormat('已为「{0}」更新索引：新增 {1} 页，升级格式 {2} 页，移除 {3} 页，{4} 页无需更新。出题时现在会用它挑选相关页面。', [run.course || ui('全部资料'), run.added ?? 0, run.upgraded, run.removed ?? 0, run.unchanged ?? 0]))
          : (canChat
            ? uiFormat('已为「{0}」建立索引：新增 {1} 页，移除 {2} 页，{3} 页无需更新。出题和 AI 带学现在会用它挑选相关页面。', [run.course || ui('全部资料'), run.added ?? 0, run.removed ?? 0, run.unchanged ?? 0])
            : uiFormat('已为「{0}」建立索引：新增 {1} 页，移除 {2} 页，{3} 页无需更新。出题时现在会用它挑选相关页面。', [run.course || ui('全部资料'), run.added ?? 0, run.removed ?? 0, run.unchanged ?? 0]))}
        {run.skipped > 0 && ` ${uiFormat('{0} 页无检索文字（跳过）。', [run.skipped])}`}
        {run.failedCount > 0 && ` ${uiFormat('{0} 页没能写入索引，下次建立时会重试。', [run.failedCount])}`}
      </InlineMessage>}
      {run?.status === 'cancelled' && <InlineMessage tone="info">{ui('已停止。建好的部分会保留，下次接着建。')}</InlineMessage>}
      {run?.status === 'failed' && <>
        <InlineMessage tone="error" boxed title={ui('索引没有建完')}>
          {run.error}
          {run.errorCode === 'retrieval-model-download' && ` ${ui('也可以在「设置 › 资料解析与检索扩展 › 检索扩展」的高级选项里填写模型下载地址。')}`}
          <TaskLink run={run} />
        </InlineMessage>
        {diagRow(`${run.errorCode}:${run.error}`, () => extensionDiagnostic({ status, run, course: run.course || course }))}
      </>}
    </div>
  );
}

/**
 * Props: status (retrieval.status incl. `extension`, `companion`), onStatus(next) after an install,
 * removal or finished build, courses + defaultCourse (for the index), and for previews and tests
 * initialApproval (package names), initialPlan, initialRun.
 */
export default function ExtensionPanel({ status, onStatus, courses = [], defaultCourse = '', document, initialApproval = null, initialPlan, initialRun }) {
  useInjectCss(css, 'study-large-documents');
  const { call, host } = useStudy();
  const flow = useExtensionInstall({ onStatus, initialApproval });
  const { busy, cancelling, cancelled, error, approval, done, install, cancel, setApproval } = flow;
  const { data: shared } = useRetrievalStatus({ call, enabled: false });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const extension = status?.extension;
  if (!status || !extension) return null;
  // The status lives in the shared store (ui/retrieval-status.js): what is learned here reaches every reader, then the page's own hook.
  const refresh = async next => { if (next) setRetrievalStatus(next); const value = next || await refreshRetrievalStatus(call); if (value) onStatus?.(value); };
  // A failure is shown inside the confirmation, which stays open for another try.
  async function remove() {
    const result = await runUninstall(call);
    if (result.phase === 'error') throw new Error(result.message);
    if (result.status) { setRetrievalStatus(result.status); onStatus?.(result.status); }
  }
  const isDesktopApp = !!extension.desktopHost || host?.capabilities?.edition === 'desktop';
  const reusingDsh = isDesktopApp && extension.source === 'dsh';
  const canUninstall = isDesktopApp ? extension.canUninstall === true : extension.canInstall;
  const showUpdateNotice = Boolean(extension.installed && (isDesktopApp || extension.canInstall));
  const updateNotice = extensionUpdateNoticeState(status, flow, shared?.boot);
  const updateNoticeOwnsFlow = showUpdateNotice && updateNotice.ownsFlow;
  const updatePrimaryShown = showUpdateNotice && updateNotice.showsPrimary;
  const showStandaloneInstall = isDesktopApp && reusingDsh && extension.canInstallStandalone === true && !extension.outdated && !updateNoticeOwnsFlow;
  const running = status.companion?.running === true;
  // Installed, host has been up a while and the service is still not there (retrieval.status companion.notStarted); right after an install it is only starting.
  const stopped = !running && status.companion?.notStarted === true && !done;
  const reset = status.companion?.reset;
  return (
    <div className="extension-panel" data-state={!extension.installed ? (extension.canInstall ? 'available' : 'unsupported') : running ? 'running' : stopped ? 'not-started' : 'starting'}>
      {!extension.installed && !extension.canInstall && <InlineMessage tone="info" boxed>{isDesktopApp
        ? ui('当前系统不支持一键安装检索扩展。')
        : ui('当前 DSH 不能在应用内安装插件，所以没有一键安装。可以展开「高级：手动配置」自己连接检索工具。')}</InlineMessage>}
      {!extension.installed && extension.canInstall && <>
        <p className="extension-panel__lead">{isDesktopApp
          ? ui('一次点击：下载并安装检索扩展，由 StudyHub 桌面版直接运行。不需要命令行，也不需要另装其他软件；组件较大，通常需要几分钟。')
          : ui('一次点击：下载检索扩展，由 DSH 自己安装并运行。不需要命令行，也不需要另装其他软件；会下载一些组件，通常几分钟。')}</p>
        <IndexNote />
        <div className="extension-panel__progress-actions">
          <Button variant="primary" icon="download" busy={busy} onClick={() => install()}>{ui('安装检索扩展')}</Button>
          {busy && isDesktopApp && <Button size="sm" variant="quiet" busy={cancelling} disabled={cancelling} onClick={cancel}>{cancelling ? ui('正在取消…') : ui('取消')}</Button>}
        </div>
        {busy && isDesktopApp && <Hint role="status">{ui('正在下载并安装检索扩展，通常需要几分钟。期间可以继续学习，不要关闭 StudyHub。')}</Hint>}
      </>}
      {showUpdateNotice && <>
        {running ? <p className="extension-panel__lead extension-panel__lead--ok">{reusingDsh
          ? ui('正在复用本机 DSH 已安装的检索扩展，已建索引和检索模型通用。')
          : ui('检索扩展已安装并在运行。')}</p>
          : (extension.outdated || extension.pendingRestart || extension.restartFailed) ? null
            : stopped ? <ExtensionNotStarted status={status} refresh={refresh} repair={() => call('retrieval.index.repair', {})}
                restart={isDesktopApp ? () => call('retrieval.extension.restart', {}) : undefined} />
              : <StartupWait desktop={!!extension.desktop} desktopHost={isDesktopApp} refresh={refresh} />}
        {running && reset?.pages > 0 && <InlineMessage tone="warning">{resetLine(reset)}</InlineMessage>}
        <ExtensionUpdateNotice status={status} onStatus={onStatus} initialApproval={initialApproval} />
      </>}
      {!updateNoticeOwnsFlow && cancelled && !busy && !error && <InlineMessage tone="info">{ui('已取消安装。')}</InlineMessage>}
      {!updateNoticeOwnsFlow && error && <>
        <InlineMessage boxed title={ui('没能完成')}>{error}</InlineMessage>
        {diagRow(error, () => extensionDiagnostic({ status, stage: 'install', code: 'extension-install-failed', error }))}
      </>}
      {running && <IndexBuilder status={status} courses={courses} defaultCourse={defaultCourse} document={document} demotePrimary={updatePrimaryShown} onDone={() => refresh()} initialPlan={initialPlan} initialRun={initialRun} />}
      {showStandaloneInstall && <>
        <div className="extension-panel__progress-actions">
          <Button size="sm" variant="secondary" icon="download" busy={busy} onClick={() => install()}>{ui('独立安装到桌面版')}</Button>
          {busy && <Button size="sm" variant="quiet" busy={cancelling} disabled={cancelling} onClick={cancel}>{cancelling ? ui('正在取消…') : ui('取消')}</Button>}
        </div>
        {busy && <Hint role="status">{ui('正在下载并安装检索扩展，通常需要几分钟。期间可以继续学习，不要关闭 StudyHub。')}</Hint>}
        <Hint>{ui('独立安装后不再依赖本机 DSH，已建索引和检索模型仍会保留。')}</Hint>
      </>}
      {extension.installed && canUninstall && <div>
        <Button size="sm" variant="quiet" lock={busy} onClick={() => setConfirmRemove(true)}>{ui('卸载检索扩展')}</Button>
      </div>}
      {!updateNoticeOwnsFlow && <ApprovalDialog approval={approval} busy={busy} install={install} close={() => setApproval(null)} isDesktopApp={isDesktopApp} />}
      {confirmRemove && <ConfirmDialog title={ui('卸载检索扩展？')} confirmLabel={ui('卸载')} onConfirm={remove} onClose={() => setConfirmRemove(false)}
        description={isDesktopApp
          ? ui('检索扩展会从 StudyHub 桌面版移除。已建好的索引和下载的检索模型仍留在本地目录里，重新安装后可以继续用。')
          : ui('检索扩展会从 DSH 移除。已建好的索引和下载的检索模型仍留在 DSH 主目录里，重新安装后可以继续用。')} />}
    </div>
  );
}
