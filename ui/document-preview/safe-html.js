import DOMPurify from 'dompurify';

/** HTML is inert reading content. Only Markdown already filtered by renderNoteMarkdown may keep its safe images. */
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
