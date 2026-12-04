import React, { useState } from 'react';
import { getUiLanguage, ui, uiFormat } from '../i18n.js';
import { Badge, Button, Hint, Icon, InlineMessage, ProviderCard } from '../components/index.js';

export const IDLE_SCAN = Object.freeze({ status: 'idle', kind: 'initial', readyCount: 0, providers: [], message: '' });
export const IDLE_REFRESH = Object.freeze({ status: 'idle', label: '', message: '' });

export function isTimeoutFailure(error) {
  const name = String(error?.name || '');
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || '').toLowerCase();
  return name === 'TimeoutError'
    || code === 'timeout'
    || code === 'probe-timeout'
    || code === 'etimedout'
    || /\btimed?\s*out\b|超时/.test(msg);
}

export function desktopModelState(config, scanState) {
  if (config?.effective?.ready) return 'ready';
  if (scanState?.status === 'scanning' && config?.mode !== 'openai') return 'scanning';
  return 'missing';
}

export function scanOutcomeOf(providers, kind) {
  const list = Array.isArray(providers) ? providers : [];
  const timedOut = list.filter((item) => item?.reasonCode === 'probe-timeout').map((item) => item.name || item.id);
  if (timedOut.length > 0) return { status: 'timeout', kind, readyCount: 0, providers: timedOut, message: '' };
  const readyCount = list.filter((item) => item.supported && item.status === 'ready').length;
  return { status: 'done', kind, readyCount, providers: [], message: '' };
}

export function cliActivateLabel({ providerId, active, dirty, saving }) {
  if (saving) {
    return active ? uiFormat('正在保存 {0} 设置…', [providerId]) : uiFormat('正在启用 {0}…', [providerId]);
  }
  if (!active) return uiFormat('一键启用本机 {0}', [providerId]);
  return dirty ? uiFormat('保存 {0} 设置', [providerId]) : uiFormat('已启用本机 {0}', [providerId]);
}

function scanningLabelOf(kind) {
  if (kind === 'manual') return ui('正在重新扫描本机 CLI…');
  if (kind === 'initial') return ui('正在扫描本机 CLI（agy / codex）…');
  return ui('正在后台刷新本机 CLI 状态…');
}

function timeoutMessageOf(providers) {
  if (providers?.length) {
    const sep = getUiLanguage() === 'en' ? ', ' : '、';
    return uiFormat('部分本机 CLI 探测超时（{0}），已保留当前状态；可点击「重新扫描」重试。', [providers.join(sep)]);
  }
  return ui('扫描本机 CLI 超时，已保留当前页面内容；可点击「重新扫描」重试。');
}

export function CliScanFeedback({ scanState, onRescan }) {
  if (!scanState || scanState.status === 'idle') return null;
  if (scanState.status === 'scanning') {
    return <Hint role="status" className="desktop-model__note" data-desktop-scan-status="scanning">{scanningLabelOf(scanState.kind)}</Hint>;
  }
  if (scanState.status === 'done') {
    const text = scanState.readyCount > 0
      ? uiFormat('本机 CLI 状态已更新（检测到 {0} 个可用）。', [scanState.readyCount])
      : ui('已完成本机 CLI 扫描，暂未检测到可直接使用的本机 CLI。');
    return <Hint role="status" className="desktop-model__note" data-desktop-scan-status="done">{text}</Hint>;
  }
  const action = onRescan ? { label: ui('重新扫描'), onClick: onRescan } : undefined;
  if (scanState.status === 'timeout') {
    return <InlineMessage tone="warning" data-desktop-scan-status="timeout" action={action}>{timeoutMessageOf(scanState.providers)}</InlineMessage>;
  }
  return (
    <InlineMessage tone="error" data-desktop-scan-status="error" action={action}>
      {uiFormat('扫描本机 CLI 失败：{0}', [scanState.message || ui('没有返回原因')])}
    </InlineMessage>
  );
}

export function CliRefreshFeedback({ refreshState, onRetryRefresh }) {
  if (!refreshState || refreshState.status === 'idle' || refreshState.status === 'done') return null;
  if (refreshState.status === 'refreshing') {
    const text = refreshState.label
      ? uiFormat('已保存生效配置（{0}），正在后台刷新页面状态…', [refreshState.label])
      : ui('配置已保存，正在后台刷新页面状态…');
    return <Hint role="status" className="desktop-model__note" data-desktop-refresh-status="refreshing">{text}</Hint>;
  }
  const action = onRetryRefresh ? { label: ui('重新刷新'), onClick: onRetryRefresh } : undefined;
  return (
    <InlineMessage tone="warning" data-desktop-refresh-status="error" action={action}>
      {uiFormat('配置已保存，但后台刷新页面状态失败：{0}', [refreshState.message || ui('没有返回原因')])}
    </InlineMessage>
  );
}

export function ScanningCliCard({ mode, refreshState, onRetryRefresh }) {
  const configuredCli = mode === 'agy' || mode === 'codex';
  const status = configuredCli
    ? uiFormat('当前已配置本机 {0}，正在扫描本机 CLI（agy / codex）状态与可用模型…', [mode])
    : ui('正在扫描本机已安装的 CLI（agy / codex）…');
  return (
    <ProviderCard layout="stack" data-desktop-cli-card="scanning" title={ui('本机 CLI 引擎')}
      badges={(
        <>
          <Badge size="sm" tone="info">{ui('正在扫描')}</Badge>
          {configuredCli && <Badge size="sm" tone="info">{ui('当前已启用')}</Badge>}
        </>
      )}
      status={status} set={configuredCli}>
      <Hint role="status" data-desktop-scan-status="scanning">
        {ui('正在扫描本机 CLI（agy / codex）… 扫描完成后会自动显示可用项，在此期间可以先查看或配置下方 API Key。')}
      </Hint>
      <CliRefreshFeedback refreshState={refreshState} onRetryRefresh={onRetryRefresh} />
    </ProviderCard>
  );
}

function quietSummaryOf(scanState) {
  if (scanState?.status === 'scanning') return ui('本机 CLI（agy / codex）：正在扫描本机 CLI 状态…');
  if (scanState?.status === 'timeout') return ui('本机 CLI（agy / codex）：上次扫描超时，可重试或展开查看详情');
  if (scanState?.status === 'error') return ui('本机 CLI（agy / codex）：上次扫描失败，可重试或展开查看详情');
  return ui('本机 CLI（agy / codex）：暂未检测到可直接使用的本机 CLI');
}

export function QuietCliStrip({ providers, onRescan, working, scanState, refreshState, onRetryRefresh, renderRow }) {
  const [open, setOpen] = useState(false);
  const locked = Boolean(working);
  const scanning = working === 'scan' || scanState?.status === 'scanning';
  return (
    <div className="desktop-cli__grid">
      <details className="desktop-cli-strip" data-desktop-cli-card="quiet" open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="desktop-cli-strip__summary">
          <Icon className={open ? 'desktop-cli-strip__chevron is-open' : 'desktop-cli-strip__chevron'} name="chevron" size={14} />
          <span>{quietSummaryOf(scanState)}</span>
          <span className="desktop-cli-strip__toggle">{open ? ui('收起') : ui('查看状态')}</span>
        </summary>
        <div className="desktop-cli-strip__body">
          {providers.map((item) => renderRow(item))}
          <div className="desktop-model__actions">
            <Button size="sm" variant="secondary" busy={scanning} lock={locked && working !== 'scan'} onClick={onRescan}>
              {ui('重新扫描本机 CLI')}
            </Button>
          </div>
        </div>
      </details>
      <CliRefreshFeedback refreshState={refreshState} onRetryRefresh={onRetryRefresh} />
      <CliScanFeedback scanState={scanState} onRescan={onRescan} />
    </div>
  );
}
