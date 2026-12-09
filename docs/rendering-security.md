# Rendering security map

This page records the data source, format, and current defense for every `dangerouslySetInnerHTML` call in `ui/`. It records issue #2522 step A at commit b7c60e580.

## Injection-point matrix

| Entry | File | Data source | Format | Can external data control it? | Current boundary |
| --- | --- | --- | --- | --- | --- |
| 1 | `ui/StudyDiagram.jsx:103` | Diagram fence text from user or model Markdown | SVG string produced by local renderer | Yes, the text can carry arbitrary characters, but not arbitrary SVG markup | `ui/study-diagram-render.js` builds a fixed SVG and escapes labels with `escXml` |
| 2 | `ui/StudyMath.jsx:102` | Formula source from user or model Markdown | KaTeX HTML + MathML string | Yes, the source is arbitrary math text | `ui/study-math-render.js` uses KaTeX with `trust: false`, `strict: 'ignore'`, and bounded expansion |
| 3 | `ui/WorkflowLesson.jsx:11` | Live and archived teaching and help content from the learner or model | Markdown-rendered HTML | Yes, arbitrary Markdown can be stored | `renderNoteMarkdown` uses MarkdownIt with `html: false`, `linkify: true`, `breaks: true`; raw HTML is escaped. Its extensions also render KaTeX HTML/MathML through markdown-it-texmath, diagram SVG and filtered images |
| 4 | `ui/BlogNotes.jsx:396` | Saved note markdown, potentially model-generated | Markdown with rendered math or diagram SVG | Yes | `renderNoteMarkdown` with `html: false`; `safeStudyImage` constrains image URLs |
| 5 | `ui/BlogNotes.jsx:434` | Live preview of the current note editor | Markdown with rendered math or diagram SVG | Yes, the learner and the model can influence it | `renderNoteMarkdown` with `html: false`; `safeStudyImage` constrains image URLs |
| 6 | `ui/document-preview/DocumentViewer.jsx:1074` | Reader body from imported or previewed material | Markdown or HTML projection | Yes, an imported document can carry HTML | `safeDocumentHtml` is applied before this line, with HTML and MathML profiles and SVG disabled |
| 7 | `ui/document-preview/native.jsx:118` | DSH preview document content | Sanitized HTML from the host's text preview | Yes, a host-provided preview document can carry markup | `safeDocumentHtml` is applied before this line, with HTML and MathML profiles and SVG disabled |
| 8 | `ui/document-preview/reader/ReadingSections.jsx:24` | Formula text from converted book or Markdown | KaTeX HTML and MathML, or escaped source and label | Yes, arbitrary math text can be stored | `formulaDrawing` delegates to `formulaViewHtml`, which uses the local KaTeX renderer with `trust: false` |

## Companion template boundary

`lib/companion-template/render-html.js` compiles a validated lesson into a self-contained HTML document. The compiler escapes `<`, `>`, `&`, U+2028, and U+2029 before embedding JSON and refuses a lesson that fails `validateLessonSpec`. The compiled HTML, as well as HTML mounted from an external file or pack, is outside the `dangerouslySetInnerHTML` calls above. The companion operation reads the source document and passes it to `ui/companions/CompanionViewer.jsx` for viewing through `ui/diagram-frame.js`.

The embedded preview runs in a frame with an opaque origin:

- `sandbox="allow-scripts"` with no `allow-same-origin`;
- `srcdoc`, not a URL from StudyHub's origin;
- `referrerpolicy="no-referrer"`;
- a CSP injected into the document, with `connect-src 'none'`, `form-action 'none'`, `object-src 'none'`, and `base-uri 'none'`;
- for companions, `COMPANION_META_CSP` also restricts the document to inline script/style, data/blob images, data fonts, and blocks network requests from those resource directives.

The viewer also saves the original lesson HTML directly as a downloaded file. The frame sandbox and frame-injected policy apply only to in-app preview. For a compiled lesson, standalone export relies on template validation, escaped embedded JSON and the template's rendering logic. For a managed or linked external document, the download is the original HTML blob and has the controls present in that HTML.

## Current gaps

- Only `ui/document-preview/safe-html.js` calls DOMPurify directly. The Markdown and formula paths rely on renderer constraints rather than a shared sanitization call.
- The three `renderNoteMarkdown` paths are known to use `html: false`, but they do not yet pass through `safeDocumentHtml`.
- The diagram and formula renderers escape or reject unsafe markup locally; they do not yet have a shared regression matrix that proves the same payload classes are blocked at every entry.

## Verification command

```powershell
git rev-parse HEAD
rg -n "dangerouslySetInnerHTML" ui
rg -n "safeDocumentHtml" ui/document-preview
```

The eight entries and Companion export boundary were rechecked on 2026-12-09 at commit b7c60e580a0d2adecc884f45a55d665c60c2c0be.

## Source references

- [Markdown renderers](../ui/note-markdown.js), [diagram renderer](../ui/study-diagram-render.js), and [math renderer](../ui/study-math-render.js)
- [Reader sanitizer](../ui/document-preview/safe-html.js) and [reader formula markup](../ui/document-preview/reader/formula.js)
- [Companion compiler](../lib/companion-template/render-html.js), [companion document resolution](../lib/companion/companion-operations.js), [preview and export](../ui/companions/CompanionViewer.jsx), and [frame boundary](../ui/diagram-frame.js)
