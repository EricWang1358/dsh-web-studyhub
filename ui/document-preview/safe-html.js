import DOMPurify from 'dompurify';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const DIAGRAM_PAINT = /^(?:none|#[0-9a-f]{3,8}|var\(--[a-z-]+, #[0-9a-f]{3,8}\))$/i;
const DIAGRAM_MARKER = /^md-dg-[0-9a-z]+$/;

/** Restrict StudyDiagram's generated SVG to the shapes, labels and local arrow markers it uses. */
export function safeDiagramSvg(svg) {
  if (!DOMPurify.isSupported) return '';
  const fragment = DOMPurify.sanitize(svg, {
    ALLOWED_TAGS: ['svg', 'defs', 'marker', 'g', 'path', 'line', 'rect', 'circle', 'polygon', 'text'],
    ALLOWED_ATTR: [
      'class', 'xmlns', 'viewbox', 'width', 'height', 'role', 'aria-label',
      'id', 'refx', 'refy', 'markerwidth', 'markerheight', 'orient', 'marker-end',
      'x', 'y', 'rx', 'cx', 'cy', 'r', 'x1', 'x2', 'y1', 'y2', 'points', 'd',
      'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray',
      'font-size', 'font-family', 'text-anchor',
    ],
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  const root = fragment.firstElementChild;
  if (fragment.childElementCount !== 1 || root?.namespaceURI !== SVG_NAMESPACE || root.localName !== 'svg') return '';

  const markers = new Set();
  for (const element of root.querySelectorAll('[id]')) {
    const id = element.getAttribute('id');
    const reference = `url(#${id})`;
    if (element.localName === 'marker' && DIAGRAM_MARKER.test(id) && !markers.has(reference)) markers.add(reference);
    else element.removeAttribute('id');
  }
  for (const element of root.querySelectorAll('[marker-end], [fill], [stroke]')) {
    if (element.hasAttribute('marker-end') && !markers.has(element.getAttribute('marker-end'))) element.removeAttribute('marker-end');
    for (const attr of ['fill', 'stroke']) {
      if (element.hasAttribute(attr) && !DIAGRAM_PAINT.test(element.getAttribute(attr))) element.removeAttribute(attr);
    }
  }
  root.removeAttribute('id');
  for (const attr of ['marker-end', 'fill', 'stroke']) root.removeAttribute(attr);
  return root.outerHTML;
}

/** HTML is inert reading content. Only Markdown already filtered by renderNoteMarkdown or renderReaderMarkdown may keep its safe images. */
export function safeDocumentHtml(text, { markdownImages = false } = {}) {
  return DOMPurify.sanitize(String(text || ''), {
    USE_PROFILES: { html: true, mathMl: true },
    FORBID_TAGS: [
      'script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base',
      'form', 'input', 'button', 'textarea', 'select', 'svg', 'canvas', 'mglyph',
      ...(!markdownImages ? ['img'] : []),
      'picture', 'audio', 'video', 'source', 'track',
    ],
    FORBID_ATTR: [
      ...(!markdownImages ? ['src'] : []),
      'srcset', 'poster', 'xlink:href', 'style', 'autofocus', 'contenteditable',
    ],
    ADD_ATTR: ['target'],
  });
}
