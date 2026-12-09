// Document formats, byte limits and import rejection codes shared by the
// server (lib/documents.js, lib/contexts/materials) and the import hub UI.
// Pure data: safe to bundle into the browser.

const MB = 1024 * 1024;

/** PDF and text documents. */
export const MAX_TEXT_DOCUMENT_BYTES = 8 * MB;

/**
 * Word and PowerPoint. Slides with pictures are large while only their text is
 * read. 40 MB keeps the base64 request (about 53 MB) under the 64 MB transport cap.
 */
export const MAX_OFFICE_BYTES = 40 * MB;

export const MAX_DOCUMENT_BYTES = Object.freeze({
  pdf: MAX_TEXT_DOCUMENT_BYTES, md: MAX_TEXT_DOCUMENT_BYTES, tex: MAX_TEXT_DOCUMENT_BYTES, html: MAX_TEXT_DOCUMENT_BYTES, txt: MAX_TEXT_DOCUMENT_BYTES,
  docx: MAX_OFFICE_BYTES, pptx: MAX_OFFICE_BYTES, ppt: MAX_OFFICE_BYTES,
  // Converter output (MinerU content_list.json, Docling JSON) of a whole textbook (WP28).
  json: MAX_OFFICE_BYTES,
});

/** The largest allowed file for a format (the text limit for unknown formats). */
export const maxBytesFor = format => MAX_DOCUMENT_BYTES[format] ?? MAX_TEXT_DOCUMENT_BYTES;

/** Whole megabytes, for messages: 8 -> "8 MB". */
export const megabytes = bytes => Math.round(bytes / MB);

/** Word and PowerPoint, read by lib/office (ppt is PowerPoint 97–2003). */
export const OFFICE_FORMATS = Object.freeze(['docx', 'pptx', 'ppt']);
export const isOfficeFormat = format => OFFICE_FORMATS.includes(format);
/** PowerPoint formats: one source per slide, located by page like a PDF. */
export const SLIDE_FORMATS = Object.freeze(['pptx', 'ppt']);
export const isSlideFormat = format => SLIDE_FORMATS.includes(format);
/** Formats whose sources are pages (PDF pages or slides). */
export const isPagedFormat = format => format === 'pdf' || isSlideFormat(format);

/** Stable file rejection codes. The host attaches the enforced limit when it has one. */
export const IMPORT_ERROR = Object.freeze({
  PDF_INVALID: 'pdf-invalid',
  DOCUMENT_TOO_LARGE: 'document-too-large',
  OFFICE_TOO_LARGE: 'office-too-large',
  TOO_MANY_PAGES: 'pdf-too-many-pages',
  TEXT_TOO_LONG: 'text-too-long',
  NOT_UTF8: 'text-not-utf8',
  UNSUPPORTED_FORMAT: 'format-unsupported',
  UPLOAD_INCOMPLETE: 'upload-incomplete',
});
