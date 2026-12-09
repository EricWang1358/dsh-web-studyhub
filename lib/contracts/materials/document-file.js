/* File types, size limits and rejection codes shared by the document UI and host. */
export {
  IMPORT_ERROR, MAX_OFFICE_BYTES, MAX_TEXT_DOCUMENT_BYTES, isOfficeFormat, isPagedFormat, isSlideFormat, maxBytesFor, megabytes,
} from '../../office/limits.js';
export {
  bigDocuments, classifyImportFailure, LARGE_DOCUMENT_LIMITS, mcpConfigSnippet, RETRIEVE_ABOVE_CHARS, selectionChars, TOOLS, VERIFIED_AT,
} from '../../large-documents.js';
