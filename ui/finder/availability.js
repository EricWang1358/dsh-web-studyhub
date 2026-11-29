/* 找功能: can this host take the learner to an entry? An entry that cannot is shown greyed with the reason and without 「带我去」: it is never hidden,
   because "this DSH does not have it" is also an answer. What decides it is what the registries already say: the page's host contexts and switch
   (ui/pages.js, ui/capabilities.js), and what the entry itself needs (a settings category's `needs`, a feature's `needs`). Pure. */
import { PAGES } from '../pages.js';
import { hasContext, pageAvailable } from '../capabilities.js';
import { ui, uiFormat } from '../i18n.js';
import { forHost } from '../host-copy.js';

const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);

/** The reason (source text through ui()) this host cannot take the learner to `entry`, or '' when it can. A term has nowhere to go and is never unavailable. */
export function finderAvailability(entry, data, { canChat = true } = {}) {
  if (!entry || entry.kind === 'term') return '';
  const page = entry.page ? PAGES[entry.page] : null, needs = entry.needs || {};
  if (needs.chat && canChat === false) return ui('当前版本不支持此功能');
  if (entry.page === 'examhub' && !pageAvailable(data, entry.page)) return ui('这个页面需要的组件没有启用');
  const flag = needs.flag || page?.flag;
  if (flag && data?.features?.[flag] !== true) return uiFormat(canChat ? '这个 DSH 里没有开启{0}' : '当前版本没有开启{0}', [Object.values(PAGES).find((item) => item.flag === flag)?.label || flag]);
  const missing = [...new Set([...list(needs.capability), ...list(page?.needs)])].filter((context) => !hasContext(data, context));
  return missing.length ? uiFormat(canChat ? '这个 DSH 里没有启用它需要的组件：{0}' : '当前版本没有启用它需要的组件：{0}', [missing.join('、')]) : '';
}

/** The entries with `unavailable` set to the reason (or ''), as this host reads them: a chat-less host takes each entry's `desktop` words (ui/host-copy.js) and
    leaves out the terms that are only the chat's (a term that needs the chat: 找功能 and the 名词解释 view alike). */
export const withAvailability = (entries, data, options) => {
  const canChat = options?.canChat !== false;
  return entries.filter((entry) => canChat || !(entry.kind === 'term' && entry.needs?.chat))
    .map((entry) => ({ ...forHost(entry, canChat), unavailable: finderAvailability(entry, data, options) }));
};
