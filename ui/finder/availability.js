/* 找功能: can this host take the learner to an entry? An entry that cannot is shown greyed with the reason and without 「带我去」: it is never hidden,
   because "this DSH does not have it" is also an answer. What decides it is what the registries already say: the page's host contexts and switch
   (ui/pages.js, ui/capabilities.js), and what the entry itself needs (a settings category's `needs`, a feature's `needs`). Pure. */
import { PAGES } from '../pages.js';
import { hasContext, pageAvailable } from '../capabilities.js';
import { ui, uiFormat } from '../i18n.js';

const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);

/** The reason (source text through ui()) this host cannot take the learner to `entry`, or '' when it can. A term has nowhere to go and is never unavailable. */
export function finderAvailability(entry, data, { canChat = true } = {}) {
  if (!entry || entry.kind === 'term') return '';
  const page = entry.page ? PAGES[entry.page] : null, needs = entry.needs || {};
  if (needs.chat && canChat === false) return ui('当前版本没有主会话，不支持此功能');
  if (entry.page === 'examhub' && !pageAvailable(data, entry.page)) return ui('这个页面需要的组件没有启用');
  const flag = needs.flag || page?.flag;
  if (flag && data?.features?.[flag] !== true) return uiFormat('这个 DSH 里没有开启{0}', [Object.values(PAGES).find((item) => item.flag === flag)?.label || flag]);
  const missing = [...new Set([...list(needs.capability), ...list(page?.needs)])].filter((context) => !hasContext(data, context));
  return missing.length ? uiFormat('这个 DSH 里没有启用它需要的组件：{0}', [missing.join('、')]) : '';
}

/** The entries with `unavailable` set to the reason (or ''), for the sheet. */
export const withAvailability = (entries, data, options) => entries.map((entry) => ({
  ...entry,
  ...(options?.canChat === false && entry.id === 'setting-guidance' ? { what: '各处提示和引导什么时候出现' } : {}),
  ...(options?.canChat === false && entry.id === 'setting-model' ? { what: '选学习库放在哪个文件夹，也配置本机 CLI 或 API Key 模型来出题' } : {}),
  unavailable: finderAvailability(entry, data, options),
}));
