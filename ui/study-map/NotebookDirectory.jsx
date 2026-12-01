import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ui, uiFormat, errorMessage } from '../i18n.js';
import { Badge, Button, DisclosureToggle, Hint, Icon, InlineMessage, LoadingState, TextInput, Tooltip, foldLabel } from '../components/index.js';
import { EMPTY_NOTEBOOKS } from './map-model.js';
import { readText, writeText } from '../storage.js';
import { joinMeta } from '../format.js';
import { useStudy } from '../study-context.jsx';
import { hasChatHost, hostWords } from '../host-copy.js';

const OPEN_KEY = 'study-nb-dir-open';
const listOf = (notebooks) => (Array.isArray(notebooks) ? notebooks : notebooks?.notebooks) || EMPTY_NOTEBOOKS;
const hasOtherOrPublished = (rows) => rows.some((n) => !n.current || n.publishedAt);

/* A row is a link only where the host can open that workspace (`onOpen`); elsewhere it is a line to read, never a button that does nothing. */
function NotebookRow({ onOpen, className = '', disabled = false, title, onPick, children }) {
  const { busy } = useStudy();
  if (!onOpen) return <div className={`nb-row nb-row--static${className}`}>{children}</div>;
  return (
    <Button variant="surface" className={`nb-row${className}`} lock={busy} disabled={disabled} title={title} onClick={onPick}>
      {children}
      <Icon name="arrow-right" className="nb-go sh-icon--inline" />
    </Button>
  );
}

/* Cross-workspace notebook directory. Entries are links, not copies: each
   published notebook's study data stays in its own workspace, and clicking a
   foreign entry opens a fresh conversation there (DSH). The desktop has no
   workspaces or conversations: its rows are read only and say how to switch. */
export default function NotebookDirectory({ notebooks, error, onPublish, onUnpublish, onOpen, refresh, onSearch, folded = false }) {
  const { busy, host } = useStudy();
  const canChat = hasChatHost(host);
  const said = (chat, copy) => ui(hostWords(canChat, chat, copy));
  const savedOpen = readText(OPEN_KEY, null);
  // `folded` (简洁版) starts it as its heading line; a single-workspace library with no other or published notebooks also folds by default unless the learner chose otherwise.
  const [open, setOpen] = useState(() => !folded && (savedOpen !== null ? savedOpen !== '0' : hasOtherOrPublished(listOf(notebooks))));
  const userToggled = useRef(false);
  useEffect(() => {
    if (folded || savedOpen !== null || userToggled.current) return;
    if (!Array.isArray(notebooks) && !notebooks?.notebooks) return;
    setOpen(hasOtherOrPublished(listOf(notebooks)));
  }, [folded, savedOpen, notebooks]);
  const [query, setQuery] = useState(''), [searching, setSearching] = useState(false), [results, setResults] = useState(null), [searchError, setSearchError] = useState('');
  const searchRequest = useRef(0);
  useEffect(() => {
    searchRequest.current++;
    setResults(null);
    setSearchError('');
    setSearching(false);
  }, [notebooks]);
  const list = listOf(notebooks);
  /* Global due queue: every published notebook's due decks, due first. */
  const dueRows = useMemo(() => {
    const rows = [];
    for (const n of list) for (const d of n.decks || []) if (!d.archived && d.due > 0) rows.push({ n, d });
    return rows.sort((a, b) => b.d.due - a.d.due).slice(0, 8);
  }, [list]);
  if (!notebooks) return (
    <section className="nb-dir" aria-label={ui('全局笔记本目录')}>
      <div className="section-heading map-heading">
        <h2>{ui('全局笔记本')}</h2>
        <Button size="sm" onClick={refresh} lock={busy}>{ui('刷新')}</Button>
      </div>
      {error ? <InlineMessage tone="error">{uiFormat('没能读取目录：{0}', [error])}</InlineMessage> : <LoadingState label={ui('正在读取全局笔记本目录…')} />}
    </section>
  );
  const current = list.find((n) => n.current), others = list.filter((n) => !n.current), published = list.filter((n) => n.publishedAt).length;
  const toggle = () => setOpen((value) => {
    userToggled.current = true;
    writeText(OPEN_KEY, value ? '0' : '1'); // per-device only
    return !value;
  });
  const stats = (n) => (n.exists ? joinMeta([uiFormat('{0} 个题组', [n.deckCount]), n.dueToday ? uiFormat('{0} 道到期', [n.dueToday]) : '']) : ui('学习库目录已不可访问'));
  const topics = (n) => n.decks.filter((d) => !d.archived).slice(0, 4).map((d) => d.title).join(' · ');
  const runSearch = async (event) => {
    event.preventDefault();
    const q = query.trim();
    if (!q || !onSearch || searching) return;
    const request = ++searchRequest.current;
    setSearching(true);
    setSearchError('');
    setResults(null);
    try {
      const found = await onSearch(q);
      if (request === searchRequest.current) setResults(found);
    } catch (failure) {
      if (request === searchRequest.current) setSearchError(errorMessage(failure));
    } finally {
      if (request === searchRequest.current) setSearching(false);
    }
  };
  return (
    <section className="nb-dir" aria-label={ui('全局笔记本目录')}>
      <div className="section-heading map-heading">
        <h2>
          <DisclosureToggle className="map-fold" open={open} label={foldLabel(open, ui('全局笔记本'))} onToggle={toggle} />{' '}{ui('全局笔记本')}{' '}<span>{published}</span>
        </h2>
        <div className="section-heading-actions">
          <Button size="sm" onClick={refresh} lock={busy} title={ui('重新读取全局目录')}>{ui('刷新')}</Button>
          {!error && (current?.publishedAt
            ? <Button size="sm" onClick={onUnpublish} lock={busy}>{ui('取消发布')}</Button>
            : <Button size="sm" onClick={onPublish} lock={busy} title={said('把本工作区的学习笔记本登记到 ~/.dsh 全局目录，其他工作区可一键跳转到这里', '把当前学习库记进本机的笔记本目录；换到别的学习库后，这里还能看到它有几道题到期')}>{ui('发布到全局目录')}</Button>)}
        </div>
      </div>
      {error && <InlineMessage tone="error">{ui('没能刷新目录，下面仍是上次读到的内容：')}{error}</InlineMessage>}
      {open && (
        <>
          {!onOpen && (others.length > 0 || dueRows.length > 0) && <Hint>{ui('这些行只能看，点不开。要练别的学习库里的题，到「设置 › 学习库与模型」点「更换目录…」，选那一行写着的文件夹。')}</Hint>}
          {dueRows.length > 0 && (
            <div className="nb-due">
              <div className="eyebrow nb-due__eyebrow">{said('全局到期 · 跨工作区', '到期题目 · 各学习库')}</div>
              <ul className="nb-list">
                {dueRows.map(({ n, d }) => (
                  <li key={`${n.root}:${d.id}`}>
                    <NotebookRow onOpen={onOpen} className=" due" disabled={!n.exists} title={n.exists ? uiFormat('在新对话中打开：{0}', [n.workspace]) : n.workspace} onPick={() => onOpen(n)}>
                      <span className="nb-main"><strong>{n.title}</strong><small className="nb-path">{onOpen ? d.title : joinMeta([d.title, n.workspace])}</small></span>
                      <span className="nb-stats">{uiFormat('{0} 道到期', [d.due])}</span>
                    </NotebookRow>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <form className="nb-search" onSubmit={runSearch}>
            <TextInput type="search" className="nb-search__input" aria-label={ui('跨笔记本搜索')} placeholder={ui('搜索笔记或题组标题、主题、学习目标或题干…')} value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} />
            <Button type="submit" busy={searching} disabled={!query.trim() || !onSearch}>{searching ? ui('搜索中…') : ui('搜索')}</Button>
          </form>
          {searchError && <InlineMessage tone="error">{ui('搜索失败：')}{searchError}</InlineMessage>}
          {results && (results.items?.length ? (
            <ul className="nb-list nb-results">
              {results.items.map((r, i) => (
                <li key={`${r.root}:${r.noteId || r.cardId || r.deckId}:${i}`}>
                  <NotebookRow onOpen={onOpen} title={r.workspace} onPick={() => onOpen({ workspace: r.workspace })}>
                    <span className="nb-main"><strong>{r.noteTitle || r.deckTitle}{r.topic ? ` › ${r.topic}` : ''}</strong><small className="nb-path">{r.prompt || r.cardId || ''}</small></span>
                    <span className="nb-stats">{r.title}</span>
                  </NotebookRow>
                </li>
              ))}
            </ul>
          ) : !searching && <Hint className="nb-empty">{ui('没有匹配的内容。')}</Hint>)}
          {list.length ? (
            <ul className="nb-list">
              {current?.publishedAt && (
                <li className="nb-row nb-row--current">
                  <Badge tone="info">{said('本工作区', '当前学习库')}</Badge>
                  <Tooltip layer content={current.workspace} anchorClassName="nb-main"><span tabIndex={0}><strong>{current.title}</strong><small>{topics(current) || stats(current)}</small></span></Tooltip>
                  <span className="nb-stats">{stats(current)}</span>
                </li>
              )}
              {others.map((n) => (
                <li key={n.root}>
                  <NotebookRow onOpen={onOpen} className={n.exists ? '' : ' missing'} disabled={!n.exists}
                    title={n.exists ? uiFormat('在新对话中打开：{0}', [n.workspace]) : n.workspace} onPick={() => onOpen(n)}>
                    <span className="nb-main"><strong>{n.title}</strong><small className="nb-path">{n.workspace}</small></span>
                    <span className="nb-stats">{stats(n)}</span>
                  </NotebookRow>
                </li>
              ))}
            </ul>
          ) : (
            <Hint className="nb-empty">{said('还没有发布的笔记本。在某个工作区的学习库点「发布到全局目录」后，可以在这里跨工作区跳转：点击会新建该工作区的对话。', '还没有记下的学习库。点「发布到全局目录」记下当前这个；换到别的学习库后，可以在这里看到它有几道题到期。要换学习库，到「设置 › 学习库与模型」点「更换目录…」。')}</Hint>
          )}
        </>
      )}
    </section>
  );
}
