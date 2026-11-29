import React, { useState } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, Dialog, Menu, Tooltip } from '../components/index.js';
import { COPY_PROMPT_LABEL, HAND_OFF_LABEL, HAND_OFF_MENU_HINT, hasChatHost } from '../hand-off/use-hand-off.js';
import { useStudy } from '../study-context.jsx';
import { cardPassTip } from './use-card-pass.js';

/** Low-frequency tools. Each entry keeps the same condition, action and cost as on the book bar. */
export function bookToolItems({ unplaced = false, pointFold = null, bookFold = null, history = false,
  kit = false, cheat = false, cardPass = null, index = false }) {
  return [
    !unplaced && { id: 'code', label: ui('复制编号') },
    !unplaced && pointFold && { id: 'fold-point', label: pointFold.folded ? ui('展开这个知识点的 AI 段落') : ui('收起这个知识点的 AI 段落') },
    bookFold && { id: 'fold-book', label: bookFold.folded ? ui('展开整本书的 AI 段落') : ui('收起整本书的 AI 段落'), hint: ui('只记在这个浏览器里') },
    kit && { id: 'kit', label: ui('答题模板…') },
    cheat && { id: 'cheat', label: ui('速查表'), hint: ui('可打印 · 可存成 .html') },
    history && { id: 'history', label: ui('版本历史…') },
    cardPass?.calls > 0 && { id: 'cards', label: cardPass.points ? ui('补术语卡') : ui('补易混概念对照'), tip: cardPassTip(cardPass) },
    { id: 'outline', label: ui('回到总纲'), hint: ui('重新整理、更新全书') },
    index && { id: 'index', label: ui('先建立检索索引…'), hint: ui('本机 · 不耗 token') },
  ].filter(Boolean);
}

export function moreItems({ unplaced = false, scroll = false, pages = null, pageLimit = null, today = false,
  mockScope = 0, dateHint = null, settings = false, canChat = true }) {
  const pagesHint = pages === null ? undefined : pageLimit ? uiFormat('约 {0} 页 / 上限 {1} 页', [pages, pageLimit]) : uiFormat('约 {0} 页', [pages]);
  return [
    { heading: true, label: ui('这个知识点') },
    { id: 'edit', label: ui('编辑这个知识点…') },
    !unplaced && { id: 'create', label: ui('给这个知识点出题') },
    { heading: true, label: ui('阅读') },
    { id: 'scroll', label: ui('整章连着读'), checked: scroll, hint: ui('← → 仍按知识点走') },
    { id: 'flip', label: ui('翻看'), hint: ui('易错点多的在前') },
    { heading: true, label: ui('整本书') },
    { id: 'lookup', label: ui('速查页…') },
    { id: 'export', label: ui('导出…'), hint: pagesHint },
    { id: 'custom', label: ui('深度定制…') },
    { id: 'chat', label: ui(canChat ? HAND_OFF_LABEL : COPY_PROMPT_LABEL), hint: ui(canChat ? HAND_OFF_MENU_HINT : '复制整本书的提示词到剪贴板') },
    { id: 'tools', label: ui('整本书工具…') },
    { heading: true, label: ui('期末一周') },
    today && { id: 'today', label: ui('今天读哪几节') },
    { id: 'mock', label: ui('出一套模拟卷…'), hint: mockScope ? uiFormat('今天的 {0} 个知识点', [mockScope]) : ui('整本书') },
    settings && (dateHint?.kind === 'none' ? { id: 'exam-date', label: ui('设置考试日期') }
      : { id: 'settings', label: ui('前往设置'), hint: dateHint?.kind === 'later' ? uiFormat('期末一周在考前 {0} 天开始', [dateHint.window]) : undefined }),
  ].filter(Boolean);
}

function BookToolsDialog({ items, onSelect, onClose }) {
  return (
    <Dialog title={ui('整本书工具…')} size="sm" className="book-more__dialog" onClose={onClose}>
      <ul className="book-more__tools">
        {items.map(item => {
          const action = <Button variant="quiet" wrap onClick={() => onSelect(item.id)}>{item.label}</Button>;
          return <li key={item.id} className="book-more__tool">
            {item.tip ? <Tooltip layer content={item.tip}>{action}</Tooltip> : action}
            {item.hint && <span>{item.hint}</span>}
          </li>;
        })}
      </ul>
    </Dialog>
  );
}

/** state: as moreItems; onSelect(id). The 找功能 anchor sits on the menu's wrapper, not on its trigger: every [data-tour] gets a scroll margin (tour.css), so
    clicking the trigger in the sticky book bar scrolled the page and the menu, which closes on any scroll, shut at once (as in ReviewToolbar.jsx). */
export default function BookMore({ onSelect, ...state }) {
  const { host } = useStudy();
  const [toolsOpen, setToolsOpen] = useState(false);
  const canChat = state.canChat ?? hasChatHost(host);
  return <>
    <Menu label={ui('更多')} items={moreItems({ ...state, canChat })} onSelect={id => (id === 'tools' ? setToolsOpen(true) : onSelect(id))}
      className="book-more" data-tour="book-more"
      trigger={({ props, ref }) => <Button ref={ref} size="sm" variant="quiet" icon="more" className="book-bar__btn book-bar__more" aria-label={ui('更多')} {...props}>
        <span className="book-bar__word" aria-hidden="true">{ui('更多')}</span></Button>} />
    {toolsOpen && <BookToolsDialog items={bookToolItems(state)} onClose={() => setToolsOpen(false)}
      onSelect={id => { setToolsOpen(false); onSelect(id); }} />}
  </>;
}
