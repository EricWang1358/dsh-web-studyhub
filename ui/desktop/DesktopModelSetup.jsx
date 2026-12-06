import React, { useCallback, useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '../clipboard.js';
import { errorMessage, getUiLanguage, ui, uiFormat, useUiLanguage } from '../i18n.js';
import { cliOpeningMessage } from '../agent-prompts/message.js';
import { libraryRootOf } from '../app/library-root.js';
import { Hint, InlineMessage, LoadingState } from '../components/index.js';
import { useInjectCss } from '../shared.js';
import { useLiveEffect } from '../use-async.js';
import { useOptionalAppSelector } from '../app/app-context.js';
import { syncDesktopConcurrency } from './ipc.js';
import { IDLE_REFRESH, IDLE_SCAN, desktopModelState, isTimeoutFailure, scanOutcomeOf } from './cli-scan-feedback.jsx';
import DesktopCliCard from './DesktopCliCard.jsx';
import DesktopOpenAiForm from './DesktopOpenAiForm.jsx';
import css from './desktop.css';

function fireDetachedRefresh(refresh) {
  if (typeof refresh !== 'function') return;
  try { void Promise.resolve(refresh()).catch(() => {}); } catch { /* non-fatal */ }
}

/* 「在学习库里打开 CLI」: the opening note is copied before the console window opens, because the clipboard refuses a page that has lost focus.
   It is the CLI's only way to learn that the library is read and written through the bundled study-cli. */
async function copyCliOpening(cliPaths, clipboard) {
  const opening = cliOpeningMessage({ ...(cliPaths?.() || {}), language: getUiLanguage() });
  if (!opening) return null;
  const copied = await copyTextToClipboard(opening, clipboard !== undefined ? { clipboard } : undefined);
  return { opening, copied };
}

export function createDesktopConfigActions({
  call, refresh, refreshBinding = null, setConfig, setError, setWorking,
  cliPaths = null, clipboard,
  inFlightRef = null, onSaveApplied = null, onScan = null,
}) {
  const lockRef = inFlightRef || { current: '' };
  const notifySaved = (next) => (typeof onSaveApplied === 'function' ? onSaveApplied(next) : (fireDetachedRefresh(refresh), fireDetachedRefresh(refreshBinding)));
  const applyConfig = (next) => { setConfig(next); syncDesktopConcurrency(next?.effective); notifySaved(next); return next; };
  const openAiPatch = ({ reasoningEffort, ...openai }) => ({
    mode: 'openai', openai, ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  });

  const runAction = async (tag, work, { rethrow = false } = {}) => {
    if (lockRef.current) {
      if (rethrow) throw new Error(ui('正在保存中，请稍候。'));
      return null;
    }
    lockRef.current = tag;
    setError('');
    setWorking(tag);
    try {
      return await work();
    } catch (failure) {
      if (rethrow) throw failure;
      setError(errorMessage(failure));
      return null;
    } finally {
      if (lockRef.current === tag) lockRef.current = '';
      setWorking('');
    }
  };

  return {
    saveCli: (providerId, cliConfig) => runAction(`save-${providerId}`, async () => applyConfig(await call('desktop.config.save', { mode: providerId, [providerId]: cliConfig }))),
    testCli: (providerId, cliConfig) => runAction(`test-${providerId}`, () => call('desktop.config.test', { mode: providerId, [providerId]: cliConfig })),
    saveOpenAiEndpoint: (draft) => runAction('save-openai', async () => applyConfig(await call('desktop.config.save', openAiPatch(draft)))),
    saveOpenAi: (draft) => runAction('save-openai', async () => applyConfig(await call('desktop.config.save', openAiPatch(draft))), { rethrow: true }),
    clearOpenAiKey: () => runAction('clear-openai-key', async () => applyConfig(await call('desktop.config.save', { openai: { apiKey: '' } })), { rethrow: true }),
    testOpenAi: (draft) => { setError(''); return call('desktop.config.test', openAiPatch(draft)); },
    listOpenAiModels: (openai) => call('desktop.openai.models', { openai }),
    openCli: (providerId) => runAction(`open-${providerId}`, async () => {
      const note = await copyCliOpening(cliPaths, clipboard);
      const opened = await call('desktop.cli.open', { provider: providerId });
      return note ? { ...opened, ...note } : opened;
    }),
    scan: () => (typeof onScan === 'function'
      ? onScan({ force: true, kind: 'manual' })
      : runAction('scan', async () => {
        const result = await call('desktop.providers.scan', { force: true });
        setConfig((prev) => (prev ? { ...prev, providers: result?.providers || [], ...(result?.effective ? { effective: result.effective } : {}) } : prev));
        return result;
      })),
    recoverConfig: () => runAction('recover-config', async () => {
      const result = await call('desktop.config.recover', {});
      if (result?.config) return applyConfig(result.config);
      notifySaved(null);
      return result;
    }),
  };
}

/* The library study-cli's --root names (not the folder the CLI opens in, which is the DSH workspace around it when one was picked), and the bundled
   study-cli and node the saved desktop config reports. */
export const desktopCliPaths = (refs, config) => ({ libraryRoot: libraryRootOf(refs), studyCliPath: config?.studyCliPath || '', studyNodePath: config?.studyNodePath || '' });

/** The setup panel's actions: createDesktopConfigActions with the host call, refresh and the opening note's paths read live from the app core and the config. */
export function desktopSetupActions({ core, connection = null, config, ...rest }) {
  return createDesktopConfigActions({ ...rest, call: core.call, refresh: core.refresh, refreshBinding: rest.refreshBinding ?? connection?.refreshBinding, cliPaths: () => desktopCliPaths(core.refs, config) });
}

const hasReadyCli = (providers) => Array.isArray(providers) && providers.some((item) => item.supported && item.status === 'ready');

function CorruptConfigBanner({ config, actions, working }) {
  if (!config?.configProblem) return null;
  const pathText = config.configProblem.path || config.configPath || 'desktop.json';
  if (config.configProblem.code === 'config-unsupported-version') {
    return (
      <InlineMessage
        tone="warning"
        boxed
        title={ui('配置文件由更新版本写入')}
      >
        {uiFormat('配置文件版本高于当前程序支持范围（{0}），已保持原样未修改。请升级 StudyHub 后再保存设置或更改学习库目录。', [pathText])}
      </InlineMessage>
    );
  }
  return (
    <InlineMessage
      tone="warning"
      boxed
      title={ui('配置文件已损坏')}
      action={actions.recoverConfig ? { label: ui('备份并重置配置'), busy: working === 'recover-config', onClick: actions.recoverConfig } : undefined}
    >
      {uiFormat('配置文件无法读取（{0}）。请先备份并重置，再保存模型或更改学习库目录。', [pathText])}
    </InlineMessage>
  );
}

function ConfigPathHint({ compact, configPath }) {
  if (compact || !configPath) return null;
  return (
    <Hint className="desktop-model__note" data-desktop-config-path="">
      {ui('配置文件位置：')}{' '}<code translate="no">{configPath}</code>
    </Hint>
  );
}

/** The setup panel's body. `quick` (the first-run step): only the detected local CLI with its 一键启用, or nothing when none is ready. */
export function DesktopSetupBody({
  config, actions, working, error, onDismissError, compact, quick = false,
  scanState = IDLE_SCAN, refreshState = IDLE_REFRESH, onRetryRefresh = null,
}) {
  const providers = Array.isArray(config.providers) ? config.providers : [];
  const readyCli = hasReadyCli(providers);
  const cliCard = (
    <DesktopCliCard key="cli" providers={providers} mode={config.mode} agy={config.agy} codex={config.codex}
      actions={actions} working={working} compact={compact} scanState={scanState}
      refreshState={refreshState} onRetryRefresh={onRetryRefresh} />
  );
  const errNode = error ? <InlineMessage tone="error" onDismiss={onDismissError}>{error}</InlineMessage> : null;
  if (quick) return readyCli ? <div className="desktop-setup" data-desktop-model="quick">{cliCard}{errNode}</div> : null;

  const openAiCard = (
    <DesktopOpenAiForm key="openai" openai={config.openai} reasoningEffort={config.reasoningEffort}
      active={config.mode === 'openai'} actions={actions} working={working} compact={compact} />
  );
  return (
    <div className="desktop-setup" data-desktop-model={desktopModelState(config, scanState)}>
      <CorruptConfigBanner config={config} actions={actions} working={working} />
      {readyCli ? [cliCard, openAiCard] : [openAiCard, cliCard]}
      {errNode}
      <ConfigPathHint compact={compact} configPath={config.configPath} />
    </div>
  );
}

/** `quick` tells the page whether a one-click way is on offer (a ready local CLI), so the page's own button steps back beside it. */
function useOfferNote(onOffer, offers) {
  useEffect(() => { onOffer?.(offers); }, [onOffer, offers]);
}

function useBackgroundRefresh(refresh, runScan, refreshBinding) {
  const [refreshState, setRefreshState] = useState(IDLE_REFRESH);
  const liveRef = useRef(true);
  const seqRef = useRef(0);
  const lastLabelRef = useRef('');

  useEffect(() => {
    liveRef.current = true;
    return () => { liveRef.current = false; };
  }, []);

  const triggerRefresh = useCallback((label = '') => {
    lastLabelRef.current = label;
    if (typeof refresh !== 'function') {
      setRefreshState(IDLE_REFRESH);
      return;
    }
    const seq = ++seqRef.current;
    setRefreshState({ status: 'refreshing', label, message: '' });
    Promise.resolve().then(() => refresh()).then(
      () => {
        if (liveRef.current && seq === seqRef.current) setRefreshState({ status: 'done', label, message: '' });
      },
      (failure) => {
        if (liveRef.current && seq === seqRef.current) {
          setRefreshState({ status: 'error', label, message: errorMessage(failure) });
        }
      },
    );
  }, [refresh]);

  const onSaveApplied = useCallback((next) => {
    triggerRefresh(next?.effective?.label || '');
    fireDetachedRefresh(refreshBinding);
    if (next?.providersState === 'stale' || next?.providersState === 'unscanned') {
      void runScan({ force: false, kind: 'background', queueIfBusy: true });
    }
  }, [triggerRefresh, runScan, refreshBinding]);

  const retryRefresh = useCallback(() => { triggerRefresh(lastLabelRef.current); fireDetachedRefresh(refreshBinding); }, [triggerRefresh, refreshBinding]);
  return { refreshState, onSaveApplied, retryRefresh };
}

/** Desktop model setup panel rendered via hostPart('ModelSetup'), hostPart('ModelGateForm') and hostPart('ModelQuickEnable') (`quick`). */
export default function DesktopModelSetup({ compact = false, quick = false, onOffer }) {
  useInjectCss(css, 'study-desktop');
  const core = useOptionalAppSelector((s) => s?.core) || {};
  const refreshBinding = useOptionalAppSelector((s) => s?.connection?.refreshBinding);
  const { call } = core;
  const { config, setConfig, error, setError, scanState, runScan, reloadConfig } = useDesktopConfig(call);
  const [working, setWorking] = useState('');
  const inFlightRef = useRef('');
  const { refreshState, onSaveApplied, retryRefresh } = useBackgroundRefresh(core.refresh, runScan, refreshBinding);
  useOfferNote(onOffer, quick && hasReadyCli(config?.providers));

  const actions = desktopSetupActions({
    core, config, setConfig, setError, setWorking, inFlightRef, onSaveApplied, onScan: runScan,
  });
  if (!call) return null;
  if (!config) {
    if (quick) return null;
    return (
      <div className="desktop-setup" data-desktop-model={error ? 'error' : 'loading'}>
        {error ? (
          <InlineMessage tone="error" boxed action={{ label: ui('重试'), onClick: reloadConfig }}>
            {error}
          </InlineMessage>
        ) : (
          <LoadingState label={ui('正在读取模型配置…')} />
        )}
      </div>
    );
  }

  return (
    <DesktopSetupBody
      config={config}
      actions={actions}
      working={working}
      error={error}
      onDismissError={() => setError('')}
      compact={compact}
      quick={quick}
      scanState={scanState}
      refreshState={refreshState}
      onRetryRefresh={retryRefresh}
    />
  );
}

/** The saved desktop model config, loaded non-blockingly first, then refreshed via deduplicated background CLI scan when needed. */
function useDesktopConfig(call) {
  const language = useUiLanguage();
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [scanState, setScanState] = useState(IDLE_SCAN);
  const [loadSeq, setLoadSeq] = useState(0);
  const liveRef = useRef(true);
  const scanInFlightRef = useRef(null);
  const pendingScanRef = useRef(null);
  const scanSeqRef = useRef(0);

  useEffect(() => {
    liveRef.current = true;
    return () => { liveRef.current = false; };
  }, []);

  const runScan = useCallback(({ force = false, kind = 'background', queueIfBusy = false } = {}) => {
    if (!call) return Promise.resolve(null);
    const active = scanInFlightRef.current;
    if (active) {
      if (queueIfBusy || active.language !== getUiLanguage()) pendingScanRef.current = { force, kind };
      return active.promise;
    }
    const seq = ++scanSeqRef.current;
    const scanLang = getUiLanguage();
    setScanState({ status: 'scanning', kind, readyCount: 0, providers: [], message: '' });
    const promise = Promise.resolve().then(() => call('desktop.providers.scan', { force })).then(
      (result) => {
        if (!liveRef.current || seq !== scanSeqRef.current) return result;
        const providers = Array.isArray(result?.providers) ? result.providers : [];
        const providersState = result?.providersState || 'fresh';
        setConfig((prev) => (prev ? { ...prev, providers, ...(result?.effective ? { effective: result.effective } : {}), providersState } : prev));
        if (result?.effective) syncDesktopConcurrency(result.effective);
        setScanState(scanOutcomeOf(providers, kind));
        return result;
      },
      (failure) => {
        if (!liveRef.current || seq !== scanSeqRef.current) return null;
        setScanState({ status: isTimeoutFailure(failure) ? 'timeout' : 'error', kind, readyCount: 0, providers: [], message: errorMessage(failure) });
        return null;
      },
    ).finally(() => {
      if (scanInFlightRef.current?.promise === promise) scanInFlightRef.current = null;
      const queued = pendingScanRef.current;
      pendingScanRef.current = null;
      if (queued && liveRef.current) void runScan(queued);
    });
    scanInFlightRef.current = { promise, language: scanLang };
    return promise;
  }, [call]);

  useLiveEffect((live) => {
    if (!call) return;
    setError('');
    call('desktop.config.get', { scan: false }).then(
      (value) => {
        if (!live()) return;
        setConfig(value);
        syncDesktopConcurrency(value?.effective);
        if (value?.providersState === 'unscanned') void runScan({ force: false, kind: 'initial' });
        else if (value?.providersState === 'stale') void runScan({ force: false, kind: 'background' });
      },
      (failure) => { if (live()) setError(errorMessage(failure)); },
    );
  }, [call, language, loadSeq, runScan]);

  const reloadConfig = useCallback(() => { setError(''); setLoadSeq((seq) => seq + 1); }, []);
  return { config, setConfig, error, setError, scanState, runScan, reloadConfig };
}
