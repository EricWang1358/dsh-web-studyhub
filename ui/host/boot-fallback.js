/* Pure-DOM boot fallback (#2006): zero React, i18n, or lib/ imports so top-level
   bootstrap failures still render an accessible recovery card instead of a white screen. */

import { safeErrorDetail } from '../runtime-errors.js';

function detectEnglish(doc) {
  try {
    const saved = globalThis.localStorage?.getItem?.('study-ui-language');
    if (saved === 'en') return true;
    if (saved === 'zh') return false;
  } catch {
    // Storage unavailable (e.g. sandboxed iframe / early boot failure).
  }
  try {
    const htmlLang = doc?.documentElement?.lang || '';
    if (/^en\b/i.test(htmlLang)) return true;
    if (/^zh\b/i.test(htmlLang)) return false;
    const navLang = globalThis.navigator?.language || '';
    return /^en\b/i.test(navLang);
  } catch {
    return false;
  }
}

function clearElement(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) node.removeChild(node.firstChild);
}

/**
 * Render an accessible pure-DOM boot failure notice into `container` (or `document.body`).
 * Never uses `innerHTML` and never throws on exotic error values.
 */
export function renderBootFallback(container, error) {
  const doc = container?.ownerDocument || globalThis.document;
  const target = container || doc?.body || null;
  if (!doc || !target || typeof doc.createElement !== 'function') return null;

  const english = detectEnglish(doc);
  const copy = english
    ? {
        title: 'StudyHub could not start',
        hint: 'Something went wrong while starting the page (your saved work is safe). Try reloading.',
        reload: 'Reload',
        details: 'Technical details',
      }
    : {
        title: 'StudyHub 没能启动',
        hint: '页面启动时遇到了意外问题（已保存的内容不会丢失）。请点击「重新加载」再试。',
        reload: '重新加载',
        details: '技术详情',
      };

  const card = doc.createElement('div');
  card.setAttribute('role', 'alert');
  card.setAttribute('data-study-boot-fallback', 'true');
  Object.assign(card.style, {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '10px',
    maxWidth: '480px',
    margin: '32px auto',
    padding: '20px 22px',
    borderRadius: '10px',
    border: '1px solid rgba(128, 128, 128, 0.28)',
    background: 'rgba(128, 128, 128, 0.06)',
    color: 'inherit',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    fontSize: '14px',
    lineHeight: '1.55',
  });

  const heading = doc.createElement('strong');
  heading.style.fontSize = '15px';
  heading.textContent = copy.title;
  card.appendChild(heading);

  const hint = doc.createElement('p');
  hint.style.margin = '0';
  hint.style.opacity = '0.85';
  hint.textContent = copy.hint;
  card.appendChild(hint);

  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = copy.reload;
  Object.assign(button.style, {
    appearance: 'none',
    cursor: 'pointer',
    padding: '6px 14px',
    borderRadius: '7px',
    border: '1px solid rgba(128, 128, 128, 0.35)',
    background: 'rgba(128, 128, 128, 0.12)',
    color: 'inherit',
    font: 'inherit',
    fontSize: '13px',
    fontWeight: '500',
  });
  button.addEventListener('click', () => {
    try {
      globalThis.location?.reload?.();
    } catch {
      // Ignore reload errors in non-navigation contexts.
    }
  });
  card.appendChild(button);

  const detail = safeErrorDetail(error);
  if (detail) {
    const detailsEl = doc.createElement('details');
    detailsEl.style.width = '100%';
    detailsEl.style.fontSize = '12px';
    detailsEl.style.opacity = '0.82';

    const summaryEl = doc.createElement('summary');
    summaryEl.style.cursor = 'pointer';
    summaryEl.textContent = copy.details;
    detailsEl.appendChild(summaryEl);

    const pre = doc.createElement('pre');
    Object.assign(pre.style, {
      margin: '6px 0 0',
      padding: '8px 10px',
      maxWidth: '100%',
      overflowX: 'auto',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      borderRadius: '6px',
      background: 'rgba(128, 128, 128, 0.08)',
      fontSize: '12px',
    });
    pre.textContent = detail;
    detailsEl.appendChild(pre);
    card.appendChild(detailsEl);
  }

  clearElement(target);
  target.appendChild(card);
  return card;
}
