# Study diagram rendering boundary

Issue #2522 B/C adds a browser SVG policy to the rendering map from [PR #2531](https://github.com/EricWang1358/dsh-web-studyhub/pull/2531). The implementation was developed from `1787cb09a`. The eight UI markup insertion points retain the following boundaries.

| Entry | Rendering boundary |
| --- | --- |
| `StudyDiagram.jsx` diagram canvas | The lazy browser renderer sanitizes the SVG before it enters the canvas or the SVG cache. A rejected diagram falls back to its fenced source. |
| `WorkflowLesson.jsx` teaching article | MarkdownIt keeps raw HTML disabled and filters links and images as before. The diagram-fence renderer applies the shared SVG policy. The KaTeX engine uses `trust: false` and generates formula layout and MathML. |
| `BlogNotes.jsx` saved-version comparison | Uses the same Markdown helper, including the SVG policy on diagram fences. |
| `BlogNotes.jsx` editor live preview | Uses the same helper when the editor shows the preview pane. Both layout modes use the same preview content. |
| `StudyMath.jsx` formula span | The local KaTeX renderer uses `trust: false`, limits expansion and size, and falls back to React-rendered source on errors. |
| `document-preview/reader/ReadingSections.jsx` drawn formula | Calls the same constrained KaTeX renderer. The fallback formula label and raw text are escaped. |
| `document-preview/DocumentViewer.jsx` reader HTML | The existing document policy sanitizes HTML and MathML and blocks SVG. Normal note reading uses this reader. |
| `document-preview/native.jsx` host document preview | Uses the existing document policy before inserting the selected content. |

The [diagram renderer](../ui/study-diagram-render.js) limits node, edge and message counts. It emits fixed geometry and theme tokens. Text from source nodes, messages and labels enters SVG as XML-escaped text. That structural boundary also applies when the renderer runs without a DOM for static markup and book export.

The [browser SVG policy](../ui/document-preview/safe-html.js) reuses the existing DOMPurify dependency. It permits the shapes and text used by flowcharts, sequence diagrams and state diagrams, their geometry and accessibility attributes, and local generated arrow markers. It rejects links and external references, event attributes, inline styles and non-diagram elements. The policy only applies to the diagram fragment. Markdown structure and KaTeX's own layout styles therefore reach the sink through their original constrained renderers. This change leaves Companion preview and standalone export under the separate boundaries recorded in the source map.

## Verification

Run from the repository root with Chromium installed.

```powershell
$env:STUDY_QA_REQUIRE_BROWSER = '1'
node --test tests/study-diagram-boundary-browser.test.mjs tests/notes-page-browser.test.mjs tests/math-font-browser.test.mjs tests/reader-math.test.mjs tests/daily-recap-reader.test.mjs
node --test tests/companion-export-boundary-browser.test.mjs tests/course-book-cheat-sheet-browser.test.mjs
node --test tests/archify-companion.test.mjs tests/desktop-ui.test.mjs
node --test tests/followup-inline-diagrams-1288.test.mjs tests/bundle-heavy-deps-budget.test.mjs tests/client-boundaries.test.mjs
git grep -n -E 'dangerouslySetInnerHTML|\.innerHTML\s*=|srcDoc|createContextualFragment' -- ui
```

The diagram browser test inspects the DOM for removed elements and attributes using inert controls. It checks local arrows, theme paint, accessible names, keyboard source toggle, formula markup, tables and ordinary links in the real Markdown and teaching components. The note browser test checks the editor's live preview on desktop and narrow widths. It also writes a newer saved revision, restores the older browser draft and compares the two through the real note controls. The saved-version preview preserves the SVG's local arrow and KaTeX's visual layout and MathML. A harmless raw HTML tag appears as source text, and the browser draft remains readable separately. Closure checks exercise native activation and the workspace and desktop startup entries. A document preview can still load its existing sanitizer when opened.

The Companion export browser test opens linked and managed external HTML fixtures through the course outline. In-app previews render the fixtures inside the sandboxed iframe with a no-referrer policy and Companion CSP. Downloads contain the imported UTF-8 bytes, including CRLF line endings and Chinese text. Import drops an input UTF-8 byte-order mark before preview and export. The downloaded HTML has the controls provided by the original file, as described in the [rendering source map](rendering-security.md).

The Companion browser test also checks rendering and host navigation under the Desktop entry CSP. The frame test checks the sandbox attributes and verifies that applying the nonce preserves imported markup. The Desktop IPC test checks open and reveal routing. The cheat sheet browser test checks the generated HTML, frame navigation and printable download on wide and narrow screens. The [rendering source map](rendering-security.md) records the boundary for each route.

The formula-only sites rely on their local generator and were verified for legitimate rendering. These browser observations cover Chromium and controlled fixtures.
