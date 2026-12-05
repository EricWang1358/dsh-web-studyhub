import React from 'react';
import { ui, uiFormat, uiIsEnglish, uiMessage } from '../i18n.js';
import { isTransientStudyError } from '../transport.js';
import { markInboxRead, markInboxUnread } from '../quick-actions.js';
import Inbox from '../Inbox.jsx';
import DeskAtelierButton from '../desk-atelier/DeskAtelierButton.jsx';
import { Button, Icon, IconBox, Tooltip } from '../components/index.js';
import { useInjectCss } from '../shared.js';
import { useAppSelector } from './app-context.js';
import { useStudyBusy } from '../study-context.jsx';
import { useNavAlert } from './use-nav-alert.js';
import { hostPart } from '../host-parts.js';
import { modelReadiness } from '../generation-status.js';
import { PracticeReturnChip } from './PracticeReturnChip.jsx';
import { TopbarReturnOutlet } from './topbar-return.jsx';
import { useAppearance } from '../use-appearance.js';
import css from './app-shell.css';

/** The folder a learner recognises: the default library is a hidden folder inside its workspace. */
export function libraryFolderName(root) {
  const text = String(root || '');
  const parts = text.split(/[\\/]+/).filter(Boolean);
  const last = parts.at(-1) || text;
  return last === '.dsh-study' && parts.length > 1 ? parts.at(-2) : last;
}

/** Settings › 学习库与模型, with the model card in focus. */
export function openLibrarySettings(settingsEntry, nav) {
  settingsEntry.setSettingsFocus('settings-model');
  nav.navigate('settings', { animate: true, keepTrail: false });
}

/** Is the failing read one that retries by itself (the host is not up yet)? The poll says so by the error's code (`syncTransient`); a caller that only has the text falls back on its words. */
const isTransient = ({ syncIssue, syncTransient }) => (syncTransient ?? isTransientStudyError({ message: syncIssue }));

const HAN = /[㐀-鿿]/;

function statusText({ busy, running, publishing, syncIssue, syncTransient, data, noModel }) {
  if (busy) return ui('正在处理…');
  if (running) return publishing ? ui('正在发布…') : ui('后台处理中');
  if (syncIssue) return isTransient({ syncIssue, syncTransient }) ? ui('重新连接中…') : ui('读不出学习库');
  return data ? noModel ? ui('还没配模型') : ui('已连接') : ui('没有连上学习库');
}

/** Additional status detail. An English page omits host errors that have no English translation. */
function statusHint({ busy, running, publishing, syncIssue, syncTransient }) {
  if (busy || (running && publishing)) return undefined;
  if (running) return hostPart('runningNote')?.() || ui('有后台任务在进行（转换、转写、出题等）');
  if (!syncIssue) return undefined;
  if (isTransient({ syncIssue, syncTransient })) return ui('连接中断，正在重试…');
  const reason = uiMessage(syncIssue);
  return uiIsEnglish() && HAN.test(reason) ? ui('学习库读不出来，正在重试') : uiFormat('学习库读不出来，正在重试：{0}', [reason]);
}

/** The way to the sidebar while it is a drawer (#657: a narrow window, or the learner put it away): one button at the start of the bar. It carries
    the sidebar's attention dot (ui/nav-alert.js) and says its reason; the drawer itself has every label. */
function NavMenuButton() {
  const shell = useAppSelector((s) => s.shell);
  const { reason } = useNavAlert();
  return (
    <Tooltip layer content={reason || ui('打开导航：全部功能都在这里')} anchorClassName="nav-menu-anchor">
      <Button variant="quiet" size="sm" className={'nav-menu-toggle' + (reason ? ' has-alert' : '')} data-tour="nav-menu" data-usage="nav.menu"
        aria-label={ui('打开导航')} aria-haspopup="dialog" aria-expanded={shell.navOpen} onClick={() => shell.setNavOpen(true)}>
        <IconBox className={reason ? 'nav-dot-icon' : undefined}><Icon name="panel" size={18} />{reason && <span className="nav-dot" />}</IconBox>
      </Button>
    </Tooltip>
  );
}

/** One settings control for the library, model and connection. Subscribe to busy here so an RPC updates only the live status. */
function EnvironmentStatus({ data, core, connection, onOpenLibrary, minimal = false }) {
  const { binding, running, publishing, syncIssue, syncTransient } = connection;
  const busy = useStudyBusy() || !!core?.busy;
  const noModel = !!data && (data.model ? data.model.ready === false : data.modelReady === false);
  const idle = !busy && !running && !syncIssue && !!data && !noModel;
  if (minimal && idle) return null;

  const state = { busy, running, publishing, syncIssue, syncTransient, data, noModel };
  const words = statusText(state);
  const root = binding.root || data?.root || '';
  const model = modelReadiness(data);
  const modelName = model.ready && model.label ? uiFormat('模型：{0}', [model.label]) : '';
  const cost = modelName && hostPart('modelCostNote')?.(binding);
  const hint = [
    statusHint(state) || words,
    root && uiFormat('学习库：{0}', [root]),
    modelName,
    modelName && ui('出题、讲解和批改都会调用这个模型。'),
    cost,
  ].filter(Boolean).join('\n');
  const envState = busy || running
    ? 'busy'
    : syncIssue
      ? (isTransient(state) ? 'warning' : 'error')
      : !data
        ? 'error'
        : noModel
          ? 'warning'
          : 'connected';
  const tone = envState === 'busy' ? ' is-busy' : envState === 'connected' ? ' is-online' : '';

  return (
    <>
      <span className="sh-visually-hidden" role="status">{words}</span>
      <Tooltip layer placement="bottom-end" content={hint} anchorClassName="environment-status-anchor" className="environment-status-tip">
        <Button variant="quiet" size="sm" className="environment-status" data-state={envState}
          iconEnd={data ? 'arrow-right' : undefined} iconEndClassName="environment-status__arrow"
          data-tour="topbar-environment" aria-disabled={!data || undefined}
          aria-label={data ? uiFormat('{0}。打开「学习库与模型」设置', [words]) : words} onClick={data ? onOpenLibrary : undefined}>
          <i className={'environment-status__dot' + tone} aria-hidden="true" />
          <span className="environment-status__label">{words}</span>
          {root && <span className="environment-status__folder">{uiFormat('学习库：{0}', [libraryFolderName(root)])}</span>}
          {modelName && <span className="environment-status__model">{modelName}</span>}
        </Button>
      </Tooltip>
    </>
  );
}

/** The top bar: the crumb for the page on screen, where the library lives, whether the host is working, and the mailbox. */
const AppTopbar = React.memo(function AppTopbar({ title, minimal: minimalProp }) {
  useInjectCss(css, 'study-app-shell');
  const [appearance] = useAppearance();
  const minimal = minimalProp ?? (appearance.minimal === 'on');
  const data = useAppSelector((s) => s.data);
  const core = useAppSelector((s) => s.core);
  const nav = useAppSelector((s) => s.nav);
  const connection = useAppSelector((s) => s.connection);
  const inbox = useAppSelector((s) => s.inbox);
  const settingsEntry = useAppSelector((s) => s.settingsEntry);
  const shell = useAppSelector((s) => s.shell);
  const learn = useAppSelector((s) => s.learn);
  const session = useAppSelector((s) => s.session);
  const modal = useAppSelector((s) => s.lib?.modal);
  const { act, quick, quickApi } = core;
  const openLibrary = React.useCallback(() => openLibrarySettings(settingsEntry, nav), [settingsEntry, nav]);
  return (
    <header className="topbar">
      {shell?.navDrawer && <NavMenuButton />}
      <nav className="crumbs" aria-label={ui('位置')}>
        <span className="crumb">{ui('StudyHub')}</span>
        <span className="breadcrumb" aria-hidden="true"><Icon className="sh-icon--inline" name="chevron" /></span>
        <span className="crumb" aria-current="page">{title}</span>
      </nav>
      <TopbarReturnOutlet fallback={learn && (
        <PracticeReturnChip
          stack={learn.practiceStack}
          page={nav?.page}
          run={session?.run}
          modal={modal}
          onRestore={learn.returnFromPracticeStack}
        />
      )} />
      <div className="top-right">
        <EnvironmentStatus data={data} core={core} connection={connection} onOpenLibrary={openLibrary} minimal={minimal} />
        {data && (
          <Inbox inbox={data.inbox} onOpen={inbox.openInboxItem} onReadAll={() => markInboxRead(quick)}
            onToggleRead={(letter) => (letter.read ? markInboxUnread(quick, { ids: [letter.id] }) : markInboxRead(quick, { ids: [letter.id] }))}
            readError={quickApi.failures['inbox:read'] || Object.entries(quickApi.failures).find(([key]) => key.startsWith('inbox:read:') || key.startsWith('inbox:unread:'))?.[1] || ''}
            onOpenTasks={() => nav.navigate('tasks', { animate: true, keepTrail: false })}
            onUndo={(letter) => act(letter.kind === 'rewrite' ? 'coach.revert' : 'card.revert', { deckId: letter.deckId, cardId: letter.cardId })} />
        )}
        <DeskAtelierButton />
      </div>
    </header>
  );
});

export default AppTopbar;
