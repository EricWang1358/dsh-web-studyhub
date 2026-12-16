import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, Dialog, InlineMessage, LoadingState } from '../components/index.js';
import { StudyServicesContext } from '../study-context.jsx';
import { UpdateDialog, updateErrorText } from '../UpdateCenter.jsx';
import { canUpgrade, refreshUpdate, useUpdateStore } from '../update-watch.jsx';

const RELEASES = 'https://github.com/EricWang1358/dsh-web-studyhub/releases/latest';

/** Loaded only after an explicit click in DSH. Keep sessionless results out
 * of the shared store so they cannot turn off installation in an open seat. */
export function PluginUpdate({ makeCall, sessionId, onClose }) {
  const services = useMemo(() => ({ call: makeCall(sessionId || ''), host: {} }), [makeCall, sessionId]);
  const { update } = useUpdateStore();
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(null);
  useEffect(() => {
    let active = true;
    if (pending.current?.attempt !== attempt) {
      const work = sessionId ? refreshUpdate(services.call, { force: true }) : services.call('update.check', { force: true });
      pending.current = { attempt, work };
    }
    pending.current.work.then(value => {
      if (!active) return;
      const valid = value?.current && (value.latest || value.pendingRestart || value.restartFailed);
      if (value?.error) setResult({ ...value, error: String(value.error) });
      else setResult(valid ? value : { error: 'invalid' });
    }, () => { if (active) setResult({ error: 'network' }); });
    return () => { active = false; };
  }, [attempt, services, sessionId]);

  const failed = !!result?.error;
  const canAct = result && !failed && (canUpgrade(result) || result.pendingRestart || result.restartFailed);
  if (sessionId && canAct) return (
    <StudyServicesContext.Provider value={services}>
      <UpdateDialog update={update || result} onClose={onClose} showSnooze={false} />
    </StudyServicesContext.Provider>
  );
  const retry = () => { setResult(null); setAttempt(n => n + 1); };
  return (
    <Dialog title={ui('检查更新')} description={result?.current ? uiFormat('当前版本 {0}', [result.current]) : 'StudyHub'}
      onClose={onClose} size="sm" footer={<>
        <a href={RELEASES} target="_blank" rel="noreferrer">{ui('查看发布页')}</a>
        {failed ? <Button variant="primary" onClick={retry}>{ui('重试')}</Button>
          : <Button variant="primary" onClick={onClose}>{ui('关闭')}</Button>}
      </>}>
      {!result ? <LoadingState label={ui('正在检查 StudyHub 更新…')} />
        : failed ? <InlineMessage tone="error" title={ui('没能检查更新')}>{updateErrorText(result, { manual: true })}</InlineMessage>
        : result.pendingRestart && !canUpgrade(result) ? <p>{uiFormat('已安装 {0}，重启 DSH 后生效。', [result.pendingRestart])}</p>
        : canAct ? <>
          {canUpgrade(result) && <p>{uiFormat('有新版本 {0}', [result.latest])}</p>}
          <p>{ui('在 DSH 打开一个会话，再回来检查更新，即可确认安装。也可以从发布页下载完整主包手动更新。')}</p>
        </> : <p role="status">{ui('已是最新版本。')}</p>}
    </Dialog>
  );
}
