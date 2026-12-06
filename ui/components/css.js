import { useInsertionEffect } from 'react';

/* Inject a stylesheet once per document head. Safe in SSR or partial mock DOMs
   without `document.head`, and a no-op when `css` is not a string (e.g. preview
   builds that bundle CSS into app.css). */
export function injectComponentCss(css, marker = 'study-components') {
  if (typeof css !== 'string' || typeof document === 'undefined' || typeof document.head?.querySelector !== 'function') return;
  let element = document.head.querySelector(`style[data-${marker}]`);
  if (element?.textContent === css) return;
  if (!element) {
    element = document.createElement('style');
    element.setAttribute(`data-${marker}`, '');
    document.head.appendChild(element);
  }
  element.textContent = css;
}

/* Inject the component stylesheet once per document. useInsertionEffect runs
   before layout effects, so a Dialog that calls showModal() in its layout
   effect is already styled on its first frame. In the standalone preview the
   CSS is bundled into app.css instead and `css` is not a string. */
export function useComponentCss(css, marker = 'study-components') {
  useInsertionEffect(() => {
    injectComponentCss(css, marker);
  }, [css, marker]);
}

export const cx = (...names) => names.filter(Boolean).join(' ');
