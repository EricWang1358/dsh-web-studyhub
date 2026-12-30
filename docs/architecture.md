# StudyHub architecture

This page records the current architecture: the modules, boundaries, data flow, and behavior that exist in this checkout. It is for developers who extend StudyHub or build on its plugin APIs. For installing and using StudyHub, see the [README](../README.md). For individual decisions, their rejected alternatives, and the signals that would reopen them, see the [ADR index](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/adr/README.md). The [architecture case study](https://github.com/EricWang1358/dsh-web-studyhub/tree/main/docs/case-study) remains the broader product and architecture narrative.

Since 2.0, StudyHub has been a set of separately installable capability plugins for DeepSeek Harness (DSH). All of them share one runtime.

## At a glance

- **Plugins.** The package ships a workbench plugin and six capability plugins: runtime, materials, bank, study, generation and audio. They share one `studyRuntime` service, so installing several of them never registers a context or tool twice.
- **Runtime and contexts.** `StudyRuntime` (`lib/runtime.js`) hosts 19 contexts, each with a versioned API such as `bank.v1`. A context owns its records, declares its dependencies and reaches other contexts only through granted operations.
- **Library.** Each DSH session resolves one study library. An atomic, content-addressed shard store (`lib/store.js`) saves it. Retained original files sit beside it under `attachments/materials/`.
- **Data formats.** Decks stay JSON. Sources keep their original PDF, Word (.docx), PowerPoint (.pptx, .ppt), Markdown, LaTeX (.tex), HTML or TXT file and expose versioned text projections.
- **Interface.** React sources in `ui/` build into DSH client modules (`lib/client*.js`). Optional views load lazily.
- **Models.** Read operations never need a model. An operation that does declares `requiresModel`; called without a model, it returns `{ available: false, reason: 'model_unavailable' }`.

## Product runtimes and release channels

```mermaid
flowchart LR
  dsh["DSH plugin · main"] --> core["Shared Node runtime"]
  desktop["StudyHub Desktop · main"] --> core
  dsh --> ui["Shared React web UI"]
  desktop --> ui
  desktop --> adapters["Desktop runtime adapters"]
  tui["StudyHub TUI · preview"] --> core
  tui --> adapters
  spring["StudyHub Spring · beta"] -->|compatibility engine| core
  spring --> ui
  dsh -. optional .-> search["Search extension"]
  desktop -. optional .-> search
```

| Runtime | Source manifest at audit | Installable release |
| --- | --- | --- |
| DSH plugin | [`package.json`](https://github.com/EricWang1358/dsh-web-studyhub/blob/c55def07a685fe815bf79ba997cf17d43a334dcf/package.json) · 5.8.0 | [5.8.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.8.0) · complete plugin archive |
| StudyHub Desktop | [`packages/studyhub-desktop/package.json`](https://github.com/EricWang1358/dsh-web-studyhub/blob/c55def07a685fe815bf79ba997cf17d43a334dcf/packages/studyhub-desktop/package.json) · 5.8.0 | [5.8.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.8.0) · Windows x64 |
| StudyHub TUI | [`packages/studyhub-tui/package.json`](https://github.com/EricWang1358/dsh-web-studyhub/blob/c55def07a685fe815bf79ba997cf17d43a334dcf/packages/studyhub-tui/package.json) · 1.0.0 | [1.0.0-preview.4](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/studyhub-tui-v1.0.0-preview.4) · Windows and Linux x64 |
| StudyHub Spring | [`packages/studyhub-spring/pom.xml`](https://github.com/EricWang1358/dsh-web-studyhub/blob/c55def07a685fe815bf79ba997cf17d43a334dcf/packages/studyhub-spring/pom.xml) · 0.1.1-SNAPSHOT | [0.1.1-beta.1](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/spring-v0.1.1-beta.1) · experimental desktop and sync relay |
| StudyHub Retrieval | [`packages/studyhub-retrieval/package.json`](https://github.com/EricWang1358/dsh-web-studyhub/blob/c55def07a685fe815bf79ba997cf17d43a334dcf/packages/studyhub-retrieval/package.json) · 4.11.0 | [5.8.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.8.0) · DSH bundle and separate Desktop archive |

Release packaging stamps the DSH search bundle with the main release version. Desktop resolves its own retrieval archive by app version. Both 5.8.0 retrieval archives matched the host’s code fingerprint. The owner retained these package directories, tags and verification routes. See the [pairing checks](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/package-inventory.md#what-ran-against-published-bytes) and [conditions for revisiting that decision](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/package-inventory.md#decision-on-repository-versions-and-checks). The [runtime inventory](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/package-inventory.md) records the observed bundle manifests, host requirements, compatibility tests and CI routing.

## Code layout

| Path | What it holds |
| --- | --- |
| `lib/index.js` | The workbench plugin (`daily-flashcard`): host wiring, the `study_workspace` tool, request services and the session's library binding |
| `lib/plugins/` | Plugin entries: `runtime.js`, `materials.js`, `bank.js`, `study.js`, `generation.js`, `audio.js`; `workbench.js` re-exports `lib/index.js`. `composition.js` is internal; the composition tests use it |
| `lib/runtime.js` | `StudyRuntime`: registration, routing, validation, transactions, `describe` and `capabilities` |
| `lib/runtime/` | `builtins.js` installs the built-in contexts. `domain-contracts.js` declares owned fields, reads, grants and per-action write sets. `lifecycle.js` provides the shared `studyRuntime` service and reference ownership. `tools.js` defines the compact agent tools. `tasks.js` is the background task service. `state-port.js` builds each domain's snapshot and transaction ports, `models.js` the request model services, and `jobs.js`, `job-notice.js`, `work.js` and `work-ownership.js` the job, notice and work-ownership plumbing |
| `lib/contexts/<id>/` | One folder per context with operations (16 folders). Each has `index.js` and `operations.js`, plus contracts and workers where needed |
| `lib/contracts/` | Named browser-facing contracts that expose existing domain vocabulary and behavior through typed entry points |
| `lib/service.js` | `StudyService`, the compatibility facade over the same runtime. It has no inherited kernel or mixed-in domain methods |
| `lib/store.js` | The shard store, its upgrades, `fsync` atomic persistence and scoped writes |
| `lib/atomic-json.js` | Shared atomic file/JSON writer (`atomicWriteFile`, `atomicJson`: exclusive `wx` temp file, optional `fsync`, Windows retryable rename and `.tmp` cleanup) |
| `lib/host.js` | The DSH host adapter: library binding, request services and host-only actions such as `retrieval.extension.*` |
| `lib/office/` | The built-in Word and PowerPoint reader (Transitional + Strict OOXML namespace normalization in `xml.js`, OMML-to-LaTeX in `omml.js`) and shared file types, byte limits and rejection codes (`limits.js`, available to the browser through `lib/contracts/materials/document-file.js`) |
| `lib/companion-template/` | Interactive Companion HTML compiler (`render-html.js`), `temml`-based MathML Core renderer (`mathml.js`), validator (`validate.js`), and modular browser runtime (`runtime/`) |
| `lib/*.js` | Shared domain modules: mostly pure functions, plus the workers the contexts call. The flat layout is kept as it is; three guards keep it from growing unseen (#902): the number of tracked top-level files equals a ceiling that only goes down (`tests/lib-top-level.test.mjs`; new context code and browser contracts go in their folders), `ui/` may import only the lib modules on `tests/fixtures/ui-lib-allow-list.txt`, and `docs/lib-classification.md` (a repository file, not shipped in the package) lists who imports each module. `npm run lib-graph` rewrites the list and the report |
| `lib/client*.js` | Generated by `npm run build` and ignored by git |
| `ui/` | React sources. `host.jsx` is the native entry, `host/` the workspace seat, `app/store.js` the fine-grained Zustand shell store, `workspace-views.jsx` the lazy views, `document-preview/` the reader and native preview, and `locales/` the English strings |
| `locale/` | Names and descriptions shown in DSH's plugin manager: the package's in `locale/en.json` and `locale/zh.json`, each component's in `locale/plugins/<component>/` |
| `packages/studyhub-retrieval/` | The search extension, a companion bundle (see [Retrieval providers](#retrieval-providers-large-textbooks)) |
| `packages/studyhub-desktop/` | StudyHub Desktop (Tauri v2 Rust wrapper + Node sidecar, MCP stdio retrieval client and streaming installer; see [StudyHub Desktop](#studyhub-desktop)) |
| `evals/` | Offline deterministic Prompt & Skill contract evaluator (`run-contract-evals.mjs`, `cases/*.json`) and optional Promptfoo config (`promptfooconfig.yaml`) |
| `presets/study.patch.yml` | The DSH agent preset **StudyHub · Study Mode** |
| `presets/study-worker.patch.yml` | The tool-less preset StudyHub's background children run under on DSH 0.2.1 (`lib/subagent-api.js`) |
| `cordis.patch.yml` | The full-install composition (see [Full install](#full-install)) |
| `scripts/` | `build.mjs`, `build-demo.mjs`, `dev.mjs` (`npm run dev`), `release-alpha.mjs` (`npm run release:pack`), the `qa/` journeys (`npm run qa:*`), benchmarks and the Jev evaluation scripts |
| `tests/` | `node --test` suites (`npm test`) |
| `tsconfig.json` | File-by-file checking for JavaScript files marked `// @ts-check` (`npm run typecheck`) |
| `tsconfig.strict-core.json` | Strict JavaScript checking for the modules listed below (`npm run typecheck:core`) |

## Browser Jobs contract

The first #2516 Stage 2 batch uses [`lib/contracts/job-contract.js`](../lib/contracts/job-contract.js) for job status and type vocabulary, legacy status predicates, and stage codes and arguments. The generation UI uses the checked `ui/job-stage-code.js` reader to resolve a missing API stage code through this entry. [`lib/job-status.js`](../lib/job-status.js) owns the status predicates and input shape, and [`lib/contexts/jobs/contracts.js`](../lib/contexts/jobs/contracts.js) owns the stage input, output, and interpretation. Both source paths remain available to their existing host callers. The browser contract re-exports their named functions and types.

The same browser contract exposes recorded token and cache usage and the breakdown by job stage. `lib/token-usage.js` owns the counters and formatting, and `lib/stage-usage.js` groups saved steps using those counters. Their host and Node callers keep the original paths. The task console loads its separate timing calculation with the call details.

The Jobs batch retains these browser imports in the generated allow-list:

| Direct import | Current reason |
| --- | --- |
| `lib/job-contract.js` | The task console projects pre-contract snapshots and reads live status, while quick actions normalize archived jobs. Those paths use the versioned job projection and action vocabulary. |
| `lib/job-timing.js` | The console derives token and timing metrics from call records. |

The tracked `lib/` and `ui/` modules must have no static import cycles. `node scripts/qa/lib-graph.mjs --check` reports every strongly connected group, including self-imports. The check uses the same esbuild graph as the allow-list. Dynamic imports remain visible to the browser boundary check but are excluded from the static cycle check. Prefer a direct import from the rule’s owner or a shared leaf module when two callers need the same operation.

The import guard checks every browser-to-library target against the allow-list. Each tracked path has a handwritten reason. The graph generator preserves reasons, drops dead paths and refuses to approve an unlisted path on its own. The guard limits the current number of distinct runtime targets while the migration moves toward the issue’s 40-path ceiling. Reintroducing either removed implementation path fails the guard. This batch replaced two paths with one, bringing the list from 123 to 122. The migration target remains at most 40 allow-listed paths, each with a reason.

Generation settings, task controls, and diagnostics use [lib/contracts/model-options.js](../lib/contracts/model-options.js) for model keys and effort choices. The original `lib/job-model.js` and `lib/model-effort.js` paths still serve host callers. The host resolves available models, makes routing decisions and supplies the effort levels the browser displays.

## Type checking, file by file

The sources stay JavaScript. `tsconfig.json` parses the root project and checks files marked `// @ts-check`. A checked file imports shared shapes such as the library snapshot, job contract or action payload from `lib/types.js` in JSDoc. New pure modules use `// @ts-check` when added.

`npm run verify` and `npm run verify:fast` run `npm run typecheck:core`. CI runs `npm run typecheck:core` and `npm run typecheck` on the full, DSH and UI CSS routes.

The strict project currently checks:

- [lib/card-kinds.js](../lib/card-kinds.js) for card kind lookup, selection predicates and public task rubric projection.
- [lib/notation.js](../lib/notation.js) for notation choices, source text and conversion ranges.
- [lib/contexts/notes/note-links.js](../lib/contexts/notes/note-links.js) for note citations and automatically assigned titles.
- [Draft authoring](../lib/contracts/draft-authoring.js) selects [repair sources](../lib/repair-evidence.js), [import examples](../lib/deck-format.js) and [image text](../lib/study-image-markdown.js) with the shared [raster rules](../lib/study-image-policy.js).
- [lib/draft-fields.js](../lib/draft-fields.js) for draft fields, option values and cloze values.
- [lib/cloze-text.js](../lib/cloze-text.js) for cloze runs, options and stored answers.
- [lib/math-scan.js](../lib/math-scan.js) for formula boundaries and raw and display text.
- [lib/quote-match.js](../lib/quote-match.js) for citation validation, page attribution and structured failure diagnostics.
- [lib/quote-locate.js](../lib/quote-locate.js) for citation spans, match statuses and approximate-match scores.
- [lib/sm2.js](../lib/sm2.js) for review scheduling, interval previews and persisted FSRS results.
- [lib/contexts/study/fsrs-read.js](../lib/contexts/study/fsrs-read.js) for modern and legacy review input, local-calendar dates and recall projections.
- [lib/contexts/system/preserve-unknown-keys.js](../lib/contexts/system/preserve-unknown-keys.js) for preserving settings extensions while retaining the validated fields.
- [lib/translation-source.js](../lib/translation-source.js) for translation source fields and persisted digest matching.
- [lib/contexts/generation/content-language.js](../lib/contexts/generation/content-language.js) for question language selection, prompt rules and learner-facing field checks.
- [lib/contexts/generation/request-options.js](../lib/contexts/generation/request-options.js) for recognized kinds and coverage levels, question limits and coverage-plan selection shared by generation and estimates.
- [lib/contexts/generation/generate/args.js](../lib/contexts/generation/generate/args.js) for the request checks used by generation and preview, including coverage, resumable drafts and constraints.
- [lib/contexts/generation/generate/run-claim.js](../lib/contexts/generation/generate/run-claim.js) for claiming draft and document targets until a generation job has started.
- [lib/contexts/generation/case-key-points.js](../lib/contexts/generation/case-key-points.js) for stored rubric point identifiers used by the case grader and answer-card prompts.
- [lib/answer-card.js](../lib/answer-card.js) for normalized answer cards, source quote ranges, checks, and saved review state.
- [lib/review-integrity.js](../lib/review-integrity.js) for review fingerprints and the review status of stored drafts.
- [lib/course-rules.js](../lib/course-rules.js) for course generation rule matching and checked lists.
- [lib/fix-phrases.js](../lib/fix-phrases.js) for the library’s saved repair phrases.
- [lib/short-text-list.js](../lib/short-text-list.js) for the shared normalization and validation of both lists.
- [lib/shared/primitives.js](../lib/shared/primitives.js) for pure shared primitives including normalized course keys.
- [lib/course-tree.js](../lib/course-tree.js) for course paths, ancestry and tree rows.
- [lib/contracts/study-contract.js](../lib/contracts/study-contract.js) for study settings, coach input limits, focus intake and scheduling preview.
- [lib/contexts/coach/learner-limits.js](../lib/contexts/coach/learner-limits.js) for the size and count limits on learner preferences and bullet points.
- [lib/contexts/study/focus-text.js](../lib/contexts/study/focus-text.js) for focus image limits, compiling focus topics and matching card text.
- [lib/domain.js](../lib/domain.js) for draft and publish validation, review ordering, cloze grading and public card projection.
- [lib/runtime/store-manifest.js](../lib/runtime/store-manifest.js) for library header checks and the collection definitions used when opening, writing or restoring shards.
- [lib/jobs/registry.js](../lib/jobs/registry.js) for registered job definitions, scope and kind lookup, lazy loading and removal, with capability values from `lib/jobs/constants.js`.
- [lib/jobs/contract.js](../lib/jobs/contract.js) for the versioned job readers and inspection schemas. The strict graph includes `contract-schema.js`, `validate.js`, `validate-shape.js` and `validate-primitives.js` in the same directory.
- [lib/jobs/durability.js](../lib/jobs/durability.js) for saving and resuming jobs. This includes `store.js`, `compaction.js` and `limits.js` in the same directory and [lib/runtime/diagnostic-log.js](../lib/runtime/diagnostic-log.js).
- [lib/jobs/lifecycle/view.js](../lib/jobs/lifecycle/view.js) and [job-record.js](../lib/jobs/lifecycle/job-record.js) for action availability, validated snapshots and legacy record getters. Both use [shared.js](../lib/jobs/lifecycle/shared.js).
- [lib/jobs/lifecycle/control.js](../lib/jobs/lifecycle/control.js) for pause, settings and retry admission. [settlement.js](../lib/jobs/lifecycle/settlement.js) and [finalize.js](../lib/jobs/lifecycle/finalize.js) cover cancellation, outcome persistence and delivery. [notices.js](../lib/jobs/notices.js) checks that durable and transient notification channels agree.
- [lib/jobs/executor.js](../lib/jobs/executor.js) for DSH and local admission, cancellation, output and liveness checks. [lib/runtime/commit-log.js](../lib/runtime/commit-log.js) separates writes by background jobs from the commits of their initiating requests.
- [lib/runtime/atomic-file.js](../lib/runtime/atomic-file.js) for Store and JSON sidecar file replacement, including temp-write hooks, fsync and rename retry.
- [lib/store-lock.js](../lib/store-lock.js) for the in-process writer queue, per-library re-entry checks and the cross-process lease.

The [domain trial](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/typecheck/2516-a-baseline.md) records the wider dependency graph and the order for expanding coverage.

The Generation UI uses [lib/contracts/generation-contract.js](../lib/contracts/generation-contract.js) for request kinds, routing, coverage options, writing presets and the requirements preview. The facade re-exports the existing implementations. Generation settings still owns Desktop's concurrency cap. Coverage strength still owns density and plan limits, the preset module owns the mapping from writing depth to request performance, and generation modules owns requirement overrides and conflict detection. The request type describes the common fields, including legacy `kind: "mixed"`, an ordered `kinds` list and optional per-kind quotas.

The same request contract exposes formula notation, course rules, optional reference examples and generation effort fields used by Generate, Case Create and their settings. Their existing modules retain validation and defaults. The browser uses the effort field names while the host resolves the model route for each stage.

The generation form, draft, materials view and task console use [lib/contracts/coverage-resume.js](../lib/contracts/coverage-resume.js) to read the existing coverage digest, saved rounds, deck parts and continuation options. Draft, Manage and Home also read saved review status through that contract. The draft JSON editor uses the same authored-text defaults and inapplicable-null rules as the host. The [draft authoring contract](../lib/contracts/draft-authoring.js) keeps repair evidence, similar-question text and import examples with the editor and import dialog. The startup coverage contract stays independent of these helpers. The snapshot and `coverage.get` keep their existing shapes. The host and Node callers keep the original exports, including the documented [shortfall projection](../lib/shortfall.js).

The checked form request builder in `ui/generate-form.js` prepares the payload for `generate`. The form prices its own estimate through `usage.estimate`. Exam Coach sends its calibrated request to `generate.preview`, which resolves plan and stage rules without enqueuing a job or calling a model. The host retains its existing continuation and case-paper inputs.

The local path planner remains a direct UI dependency in [lib/generation-path.js](../lib/generation-path.js). Grouping its exports into the request facade made the production workspace loader take seven dependency waves. With the planner kept at its own entry, the request and settings migration preserves six waves and the baseline shipped JavaScript size.

## Browser document contracts

The [document groups contract](../lib/contracts/materials/document-groups.js) exposes title and source provenance rules for material rows, citations and readers. The [file contract](../lib/contracts/materials/document-file.js) supplies the size advice and import rejection codes used by uploads, settings and generation. The upload dialog reads the converted-document classifier when the learner opens the import flow.

The [reader passage contract](../lib/contracts/reader-passage-contract.js) provides page range limits, evidence framing and annotation thread limits. Saved annotation keys use the source ID and both offsets. Selection job keys can identify a legacy quotation without offsets.

## Browser failure diagnostics

[lib/contracts/failure-contract.js](../lib/contracts/failure-contract.js) exposes the read-only helpers used by generation failure summaries, model action reports and copied diagnostics. Generation failure codes, model error metadata and redaction still come from their original modules. The retry loop stays behind its host entry. The legacy snapshot adapter keeps its own entry to preserve the six-wave workspace load. Task timing also retains its separate import so it loads with TaskConsole.

## Browser audio setup contract

[lib/contracts/audio-setup-contract.js](../lib/contracts/audio-setup-contract.js) exposes the shared audio file rules, provider registry, text preflight messages and concurrency limits, and local Live Class model choices. Audio Settings, Import and Live Class use those values before starting a job. The original modules still own the values and the host reads them directly. Capture selection and language handling keep their own entries. The local transcription, loopback and PDF converter cards read their stage names through [lib/contracts/local-tool-progress.js](../lib/contracts/local-tool-progress.js), and the installers report the same names.

## Browser Exam Prep contract

Exam Prep, the course outline and exam-prep settings use [lib/contracts/exam-prep-contract.js](../lib/contracts/exam-prep-contract.js) for document role suggestions and personal defaults. The role classifier still owns its typed suggestion, and the settings module still validates and preserves saved preferences. The first-load UI imports only the outline target cache and build status helpers. The outline model and exam-prep defaults stay in the deferred pages.

Written exams and Review Book mock papers share the count range and run clock through [lib/contracts/exam-run.js](../lib/contracts/exam-run.js). The generic exam layout receives the bounds from the written or oral form, keeping the written exam clock out of Review and Draft.

Exam Prep reads saved point lists and evidence roles through that contract. The course rules form uses it for the sample papers a course may select. Reader practice uses the [document grouping contract](../lib/contracts/materials/document-groups.js) to exclude generated lists from readable materials. The original point-list and paper selection exports remain available to host callers.

## Browser Markdown reading contract

The note, document and Review Book readers use [lib/contracts/markdown-contract.js](../lib/contracts/markdown-contract.js) for fences and citation marks. The note page reads automatic titles and citation destinations from the same contract. The host still owns link creation. The document and math readers use [lib/contracts/page-footnotes-contract.js](../lib/contracts/page-footnotes-contract.js) for converted page footnotes. The document reader uses the typed slices to draw the footnote while retaining the stored text for passage selection. Host callers keep using the same parser implementations for quote matching and evidence extraction. The two browser entry points preserve the page-footnote parser's lazy loading.

The Markdown contract supplies formula scanning, model text decoding and the local raster image rules used by the browser renderer. Draft generation reads its image-to-alt-text projection at its own entry. That projection handles text sent for a new question and loads with the drafting interface.

The document reader also uses [lib/contracts/reader-passage-contract.js](../lib/contracts/reader-passage-contract.js) to locate quotes, match ongoing passage jobs and identify paragraphs for bilingual view. Reader outlines, offset navigation and the generation form use [the coverage contract](../lib/contracts/coverage-resume.js) for source sections and evidence exclusions. This keeps the passage reader lazy and preserves six workspace dependency waves. Existing host callers retain their own entry points. The reader contract stays off the workspace and Desktop first-load graphs.

## Browser Live transcript contract

Live Class uses [lib/contracts/live-transcript.js](../lib/contracts/live-transcript.js) for excerpt selection, its bounds and the rule for displaying an already-Chinese line. The transcript contract loads with Live Class.

## Browser course scope contract

[lib/contracts/course-scope.js](../lib/contracts/course-scope.js) supplies course names, containment, source membership and course selection from selected materials. The existing hierarchy and material import paths forward those functions for host callers. Course preference writes keep their existing owner.

## Browser Study Board contract

[lib/contracts/board.js](../lib/contracts/board.js) is the browser entry for shared board projections, task edits, timer data and link eligibility. The same pure board model and library-target check remain the source for host operations. Library identity checks still use the persisted root.

## Browser Study scheduling contract

Workspace startup reads saved scheduling defaults from [the Store settings contract](../lib/contracts/store-contract.js) when opening or reconnecting a library. `fsrs-read.js` owns the settings type, defaults and limits.

The review scheduling form uses [the Study contract](../lib/contracts/study-contract.js) for limits and its preview. `sm2.js` owns the preview calculation used by `ui/settings/schedule-preview.js`. The preview loads with the settings panel. A trial that used the preview contract during startup pulled `ts-fsrs` into the workspace's first-load chunks. Settings saves go through the existing host action.

The same Study contract serves the coach preferences and the focus intake dialog. The learner validator and coach editor share four limits. Focus staging and the dialog share both image limits. The host still exports the original names from `lib/learner.js` and `lib/focus-points.js`.

## Runtime and UI dependencies

Every runtime and UI dependency in `package.json` is pure JavaScript (zero C++ native addon compilation on install; `node >= 22.19`).

- **Runtime (`dependencies`).** Alongside `markdown-it`, `parse5`, `pdf-lib`, `pdfjs-dist`, `proper-lockfile`, `schemastery` and `yaml`, the core package ships five focused pure-JS libraries directly in `dependencies`:
  - `ts-fsrs` (`lib/sm2.js`): FSRS-6 scheduling in long-term whole-day mode (`enable_short_term: false`), preserving StudyHub's local-calendar day counting and hard maximum-interval cap.
  - `temml` (`lib/companion-template/mathml.js`): offline LaTeX-to-W3C MathML Core compiler for self-contained companion HTML lessons.
  - `jsonrepair` (`lib/generation.js`): deterministic recovery of minor structural JSON flaws in model replies before falling back to retries.
  - `minisearch` (`lib/contexts/materials/retrieval-lexical.js`): zero-download local lexical search paired with Node 22's built-in `Intl.Segmenter('zh', { granularity: 'word' })`.
  - `approx-string-match` (`lib/quote-locate.js`): controlled approximate citation fallback bounded to edit rate <= 10% (`MAX_APPROX_EDIT_RATE`) with unique-top-candidate disambiguation.
- **UI (`devDependencies`, bundled by `esbuild` into `lib/client*.js` and `dist/app.js`).** React 19 (`react`, `react-dom`), `zustand` (fine-grained shell slice store in `ui/app/store.js`), `@atlaskit/pragmatic-drag-and-drop` (board card/column drag-and-drop in `ui/Board.jsx`), `@base-ui/react`, `dompurify`, `katex` and `@uiw/react-codemirror`. Domain plugins keep zero UI packages (`tests/domain-bundle-isolation.test.mjs`).

## Plugin entries

### Package exports

| Export | Cordis plugin | Contexts it installs |
| --- | --- | --- |
| `.` and `./plugins/workbench` | `daily-flashcard` | All 19 by default. With `modular: true`, all except materials, bank, study, authoring, generation and audio |
| `./plugins/runtime` | `studyhub-runtime` | None. It provides the `studyRuntime` service and the `study_capabilities` tool |
| `./plugins/materials` | `studyhub-materials` | materials |
| `./plugins/bank` | `studyhub-bank` | bank |
| `./plugins/study` | `studyhub-study` | bank and study; with `independent: true`, study only |
| `./plugins/generation` | `studyhub-generation` | materials, bank, authoring and generation; with `independent: true`, authoring and generation only |
| `./plugins/audio` | `studyhub-audio` | audio |

The package also exports `./runtime` (`StudyRuntime`), `./service` (`StudyService`) and `./client` (the generated DSH client entry).

The [core boundary inventory](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/core-boundary-inventory.md) traces Bank, scheduling, snapshots and generation ownership. The current decision for #2513 is to continue with the repo-local experiment. The workspace integration and local runner both call the current runtime. A later package extraction would make the plugin depend on the core package, with the core accepting explicit ports for storage, model requests, clock and logging.

```mermaid
flowchart TD
  UI[DSH panel UI] --> Host[Host RPC, permissions and provider routing]
  Host --> Runtime[StudyService and installed contexts]
  Runner[Offline experiment with a fake model] --> Runtime
  Runtime --> Bank[Bank operations and FSRS scheduling]
  Runtime --> Snapshot[Snapshot projection with runtime job and storage ports]
```

The Host owns the DSH UI entry points, RPC envelope, workspace binding, permissions and provider selection. Bank and FSRS operations run directly with caller-supplied state and time. The same snapshot projection runs through the offline runtime and through Host RPC. The Host still adds model, context, feature, assist and sample information for the panel.

The workbench's config is `libraryRoot`, `provider`, `model`, `modular`, `contexts` and `runtime`.

### Full install

`cordis.patch.yml` inserts the workbench with `modular: true` and all six capability plugins; study and generation get `independent: true`. Each optional context therefore comes from exactly one component. This is why the full install lets you turn components on and off separately in DSH's plugin manager.

### Load plugins independently

```js
import * as materials from '@ericwang1358/dsh-daily-flashcard/plugins/materials';
import * as bank from '@ericwang1358/dsh-daily-flashcard/plugins/bank';

ctx.plugin(materials);
ctx.plugin(bank);
```

Each plugin acquires its contribution to the shared `studyRuntime` service:

- Reference ownership prevents duplicate service and tool registrations when standalone plugins and the workbench are installed together. This includes separately installed copies of the package, because the scope is keyed by `Symbol.for('studyhub.runtime.scope.v1')`.
- Unloading the last owner of a context removes that context and its tools. Its durable library records remain.

### Release archives

`npm run release:pack` (`scripts/release-alpha.mjs`) builds the release assets:

- the complete package;
- one archive per capability plugin, named `@ericwang1358/dsh-study-<domain>` for runtime, materials, bank, study, generation and audio;
- the search extension `@ericwang1358/studyhub-retrieval`, with the same version;
- the English and Chinese setup pages;
- a `SHA256SUMS-<version>.txt` checksum list.

The script does not build or verify. The release coordinator runs those steps first.

## The runtime service

### Call the runtime from a plugin

```js
ctx.inject(['studyRuntime'], async c => {
  const api = c.studyRuntime.forLibrary(absoluteLibraryPath);
  const contracts = api.describe();
  const capabilities = api.capabilities(requestServices);
  const result = await api.invoke('bank.v1', 'get', { deckId }, requestServices);
});
```

`forLibrary(path)` returns a facade with six methods:

| Method | Use |
| --- | --- |
| `invoke(api, operation, args, services)` | Call a qualified operation, such as `bank.v1` `get` |
| `call(action, args, services)` | Call a public action name, such as `bank.get` or `generation.selection.supplement` |
| `describe()` | Every installed context with its operations, input and output schemas and `requiresModel` |
| `capabilities(services)` | The same, plus whether each operation is available with these request services |
| `register(definition)` | Add your own context to this library's runtime (see [Add a capability](#add-a-capability)) |
| `registerJob(ctx, api, definition)` | Register a job definition for an installed capability API on this library's runtime |

`runtimeForLibrary(path)` returns the `StudyRuntime` itself, for example to call `registerParticipant`. The `runtime.describe` and `runtime.capabilities` actions expose the same contracts to the UI and agents.

`forLibrary(path).register(definition)` accepts the JSON Schema your tools already emit: a schema keyword the validator does not enforce (`pattern`, `format`, `anyOf`, `$schema`, ...) is ignored, with one console warning naming the operation and the keyword. `runtimeForLibrary(path).register(definition)` is strict, as the contexts StudyHub installs are: it refuses such a keyword unless you pass `{ lenientSchemas: true }` as the second argument. The keywords that are enforced are listed in `lib/runtime/schema.js`.

One runtime serves each library. It is reused across requests and compact tools.

### Request services

Request services are per-call context. They are never persisted in domain records. They include:

- `complete` and `completeLight` (the session's model route);
- `language`, set from the request's `uiLanguage` (see [Interface language](#interface-language));
- `signal` (cancellation) and `workOwner`;
- `notify` and `sessionId` (notices to the session);
- `tokenMeter` (DSH's token estimator, when the host has it);
- `retrieval` (the host retrieval port);
- `audioGate`.

### Library binding

The workbench resolves the library from the session's workspace (`binding` in `lib/host.js`), in this order:

1. the `root` saved in `.dsh-study-binding.json` in the workspace;
2. the workbench config `libraryRoot`;
3. the workspace itself if it contains `study-workspace.json`, otherwise `<workspace>/.dsh-study`.

### Contexts and public APIs

Materials, bank, study, authoring, generation and audio are the optional contexts that the capability plugins supply in a full install. Learner, workflow data and skeleton data are data-only: they own records and expose only `state.read`, so they have no folder under `lib/contexts/`.

| Context | API | Owned records | Responsibility |
| --- | --- | --- | --- |
| Runtime | `StudyRuntime` / `studyRuntime` | – | Registration, owned persistence ports, request services, transactions, capability discovery and disposal |
| Materials | `materials.v1` | `sources`, `documents` | Original files, versioned text projections, exact selections, grounded questions (`selection.ask`), outlines, document titles and page translations |
| Bank | `bank.v1` | `decks`, `drafts` | JSON decks and drafts, card content, idempotent additions (`append`), material associations and a narrow schedule update port (`schedule.update`) |
| Study | `study.v1` | `runs`, `attempts`, `oralRuns`, `teaching`, `studySessions` | Practice runs, grading, attempts, scheduling policy, exams, oral exams and guided teaching |
| Authoring | `authoring.v1` | – | Publication (`draft.publish`, `draft.publish.quick`), deck import, merge and split, and validation, as transactions across content and study records |
| Generation | `generation.v1` | `selectionJobs` | Generation, supplement and repair jobs, independent review, publication through authoring, passage supplementation, retrieval providers and page-translation jobs |
| Audio | `audio.v1` | `audioResults` | Transcription, subtitle import, transcript corrections, live class recording (on Gemini Live, or on the optional local engine of `lib/live-local.js`, installed on demand by `lib/live-local-install.js` through the shared `lib/tool-install.js` engine and never a package dependency) and MinerU PDF conversion, with their jobs; publishes through materials and generation when they are installed |
| System | `system.v1` | `settings`, `focus` | Settings and the focus record; the update check, the experimental-features switch, Jev settings and the usage frequency record |
| Notifications | `notifications.v1` | `inbox` | Inbox records and read markers |
| Courses | `courses.v1` | `courses` | Course records (id, aliases, exam profile, examiner guidance, focus topics, study method, optional interview role/JD), `course.profile` and active or parked courses. Renames and merges run in library as one transaction |
| Learner | `learner.v1` | `learner`, `coach`, `feedback`, `prepared` | Data only: learner profile, coach letters, feedback and prepared practice records |
| Workflow data | `workflow-data.v1` | `workflowTemplates`, `workflowSessions` | Data only: archived learning flow templates and historical sessions |
| Skeleton data | `skeleton-data.v1` | `skeletons`, `topicGroups` | Data only: knowledge outlines and topic groups |
| Notes | `notes.v1` | `notes`, `csdnHome` | Article drafts, references and publication metadata |
| Recording | `recording.v1` | `ingest` | Conversation capture and ingest sessions |
| Coach | `coach.v1` | – | Coaching and prepared-practice workflows |
| Workflows | `workflows.v1` | – | Read-only inspection of archived learning flow sessions (`workflow.list`, `workflow.session.get`, `workflow.context`, `workflow.teaching.estimate`); mutating `workflow.*` actions are retired in favour of `course.method.*` and `study.session.*` |

The home and guided study use `lib/contracts/course-method-contract.js` for shared stage options and grading. The course settings card uses `lib/contracts/course-method-card.js` for its host requests and full-state fallback.
| Skeleton | `skeleton.v1` | – | Knowledge outline topics, checks, authoring context, saving, patching and topic groups |
| Jobs | `jobs.v1` | – | Public background job status, waiting, messages, archiving (`job.archive`, `job.unarchive`), deletion (`job.delete`, `job.dismiss`), cancellation, and the running jobs' rows the panel reads between snapshots (`job.live.list`) |
| Library | `library.v1` | – | Workspace snapshots, export and restore (administrative backups), cross-domain presentation (statistics, map, graph, mistakes), source organisation and removal, course rename and merge |

To list the current operations of every context, call `describe()` on a runtime.

Earlier transition responsibilities now have lasting owners:

| Responsibility | Owner |
| --- | --- |
| Coach and prepared practice | coach and learner |
| Article drafts | notes |
| Conversation capture and ingest | recording |
| Learning flows | workflows and workflow data |
| Outlines | skeleton and skeleton data |
| Oral practice | study |
| Snapshot and inbox presentation, administrative backups | library |

The transition container and the legacy authority are removed.

### Dependencies, grants and transactions

- The dependency graph is acyclic. Settings, notifications and the data-only contexts form the bottom layer. Bank reads material evidence and study reads bank data. Authoring coordinates content and referential updates, generation publishes through authoring, and audio can invoke generation. Library supplies presentation joins.
- `lib/runtime/domain-contracts.js` declares each context's owned fields, reads, exact operation grants and per-action write sets. A few extra dependencies live in `builtins.js` (generation on authoring, audio on generation, jobs on audio and generation, library on coach and jobs).
- A context can call another only through a declared dependency and, for built-ins, a granted operation. Domains never receive the `StudyService` facade or the unrestricted store.
- Cross-context transactions use named participants under one storage lock.
- ESLint (`eslint.config.js`, for `lib/contexts/**`) and `tests/architecture-boundaries.test.mjs` check actual imports and runtime declarations, not an illustrative graph.

Shared pure functions remain ordinary modules; splitting every helper is not a goal. Mutable work belongs to one runtime, which supplies named service projections to the domains that need them.

### Cloze text readers

- `cardStemText` in `lib/cloze-text.js` reads the current `cloze.text`, with `prompt` as the fallback. It masks blank IDs by default. Pass `{ maskBlanks: false }` when a consumer needs to align `{{id}}` markers with structured answers. Use `clozeContext` separately for a background that the practice card can show, or `cardStemWithContext` to include it in a text projection.
- `clozePrimaryAnswers` reads the values in stored order, including older string and `text` entries. `clozeBlanks` keeps IDs and deduplicates accepted spellings per blank. `cardCurrentAnswers` also handles correct choice options. Callers choose any answer fallback and keep their own display separator. `cardClozeAnswerText` is the slash-separated projection with an `answer` fallback.
- `cardAnswerSearchTexts` reads live cloze values and aliases or an ordinary answer and all options for scoped card search and Finder. Finder also reads legacy flashcard fields and option labels. The published notebook directory returns up to 50 matches across libraries, in order of note titles, deck titles, then questions matching by topic, objective or current stem.
- `cardPromptKey` in `lib/domain.js` is the normalized exact duplicate key. Near-duplicate checks mask blank IDs and convert embedded images to alt text. Excluding a published copy of a draft card requires both `editingDeckId` and the matching card ID.
- Before reveal, `publicCard` projects blank IDs and an optional `code: true` input hint. Practice uses a multiline field when a blank is marked as code or belongs to a parsed fence, without sending its expected value to the client.

### Action aliases

A public action can name a higher-priority alias for an installed aggregate provider. Qualified domain operations keep their own implementations. Equal-priority aliases are registration conflicts.

| Action | Materials alone | When the richer provider is installed |
| --- | --- | --- |
| `materials.links.list` | Answers with an unavailable bank state | Bank's authoritative link query; unloading bank restores the fallback |
| `materials.pages.cards` | Answers with an unavailable library state | Library's aggregate |
| `source.import`, `source.courses.set` | Materials' own operations | Library's aggregate |

### Agent tools

StudyHub registers these tools on DSH's tool registry. The five per-context tools (`lib/runtime/tools.js`) take an `operation` plus typed arguments instead of a serialised argument string. Each one appears when its context is installed, whichever plugin supplies that context, and disappears with the context's last owner.

| Tool | Comes with | Operations |
| --- | --- | --- |
| `study_capabilities` | Any StudyHub plugin | Discovery: without arguments a compact index of installed contexts and operation names; `{context}` or `{operation}` returns exact schemas and model availability; a field at its default is left out (`description` `""`, `output` `{}`, `requiresModel` `false`, `available` `true`), so `requiresModel: true`, `available: false` and `reason` are the only ones written |
| `study_materials` | The materials context | `document.import`, `document.get`, `document.list`, `document.attach`, `original.*`, `selection.resolve`, `selection.ask`, `outline.*`, `links.list`, `pages.cards`, `enrich` |
| `study_bank` | The bank context | `list`, `get`, `cards`, `append` |
| `study_practice` | The study context | `review.start`, `review.get`, `review.reveal`, `review.answer`, `review.move`, `review.end`, `exam.report`, `teach.start`, `teach.get`, `teach.answer`, `teach.skip` |
| `study_generate_selection` | The generation context | `selection.supplement`, `selection.get`, `selection.commit`, `selection.review` |
| `study_audio` | The audio context | Results, jobs, audio settings, import, retry, subtitle import, correction review and live recordings |
| `study_workspace` | The workbench | The transition entry: any study action by name, with `payload_json`. It refuses `usage.frequency.*`, which belongs to the learner's panel only |

### Interface language

- An action envelope may include `uiLanguage: "en" | "zh"`. The runtime removes this reserved field before validating the domain payload, and passes the language on as a request service.
- Without request metadata or an explicit service language, a call keeps the legacy Chinese default.
- A request never changes another request's language or the library's stored content.

Browser callers use [the application message contract](../lib/contracts/application-messages.js) for the translator and the English table. The host loads both with the English catalogue. In the offline demo the UI and the in-browser service share one translator before English loads. Only the deferred catalogue requests the complete table. The inbox still needs its own kind registry in every language.

`lib/application-messages.js` translates only application-owned error, progress and notification fields. Sources, cards, notes, IDs, filenames and unknown provider evidence stay unchanged.

Other language rules:

- Background work keeps the language it started with for its notifications.
- New transcript scaffolding may use English. Readers accept both existing Chinese and new English transcript markers.
- Explicit bilingual translation targets stay independent of the interface language.

## Document-to-deck flow

1. `materials.document.import` takes one absolute file `path` or uploaded `dataBase64`, plus a filename or `format`.
   - Formats are `pdf`, `docx`, `pptx`, `ppt`, `md`, `tex`, `html`, `txt` and converter `json`.
   - Size limits are one constant per format in `lib/office/limits.js`: 8 MB for PDF and text formats, 40 MB for Word, PowerPoint and converter JSON.
   - Text files must be UTF-8. Plain Markdown (`.md`) uses revision tag `md2` (`lib/contexts/materials/operations.js`) and preserves its normalized Markdown structure (headings, code fences and LaTeX) instead of stripping rendered HTML.
   - Word and PowerPoint are read server side by a built-in ZIP/XML reader (`lib/office/`, no dependency). `lib/office/xml.js` normalizes both Transitional and Strict ISO/IEC 29500 OOXML namespace URIs and relationship types to canonical prefixes, and `lib/office/omml.js` converts Office Math Markup Language (OMML) equations in `.docx` and `.pptx` directly to LaTeX. A .docx becomes one Markdown-like source. A .pptx becomes one source per slide, with `document.page` locators like PDF pages. A legacy .ppt (PowerPoint 97–2003) is read the same way by a compound-file reader (`lib/office/cfb.js`) and the PPT record reader (`lib/office/ppt.js`); the contents, not the extension, decide between .ppt and .pptx, so a renamed file is kept and read as what it is.
2. `materials.document.get` returns the document and revision identity, the projected source IDs and an original preview descriptor. `materials.document.bytes` supplies verified original bytes for the standalone preview; oversized referenced PDFs answer `status: 'paged'` and stream on-demand byte ranges through `materials.document.range` (backed by pdf.js `PDFDataRangeTransport` in `ui/document-preview/peek/paged-renderer.js`, 64 KB aligned blocks with a 32-block LRU cache), keeping `materials.document.pages` as a per-page fallback.
3. `materials.selection.resolve` verifies the visible `quote`, optional `prefix`/`suffix`, source and document identity, the revision and optional offsets or PDF page. It reports `resolved`, `ambiguous`, `stale` or `missing`.
4. `materials.selection.ask` answers from the checked passage and nearby source evidence when a request model is available. With `scope: "page"` (the reader's original-PDF view, where nothing can be selected) the selection names a page instead of a quote, and the evidence is that page's saved text up to `PAGE_EVIDENCE_MAX` characters (`lib/ask-prompt.js`); the answer says whether the page was cut. `generation.selection.saveAnswer` saves such an answer as one linked flashcard without calling a model.
5. `generation.selection.supplement` needs a resolved `selection`, an existing `deckId`, a stable `operationId` and `expectedVersion`. `count`, `kind` and `focus` are optional. It writes questions, reviews them independently and appends the accepted ones.
6. `materials.links.list` derives associations and current explanations from committed card JSON. A passage may link to several cards across decks.

```js
const selected = await api.call('materials.selection.resolve', {
  documentId, revision, quote, prefix, suffix,
});
const destination = await api.call('bank.get', { deckId });
const result = await api.call('generation.selection.supplement', {
  selection: selected.selection,
  deckId,
  expectedVersion: destination.version,
  operationId: crypto.randomUUID(),
  count: 3,
  kind: 'flashcard',
}, requestServices);
```

### Run a supplement as a background job

An interface that must not wait for the model, such as the reader's learning panel, calls `generation.selection.start` with the same arguments.

- It returns at once with a job handle: `jobId`, `operationId`, `status` and `job`.
- The work is the same plan, write, independent review and atomic append. It runs as an ordinary `supplement` job (`origin: 'selection'`) in the library's job table and queue.
- Like other jobs, it has steps, a token estimate and usage, a stop (`job.cancel`) and a notice to the session. When it adds questions, an inbox letter opens at the first new card.
- The same `operationId` never starts twice: a running job is returned, and a finished one replays its receipt.
- The same passage for the same deck is refused while a job for it runs (`DUPLICATE_SUPPLEMENT`).
- `generation.selection.status { operationId }` reads the job back, rebuilt from the saved operation after a restart. `generation.selection.jobs { documentId }` lists a document's jobs.
- `usage.estimate { feature: 'selection', ... }` states the expected tokens before the job starts.
- Starting again under a stopped or failed `operationId` continues from what it saved. A conflict retries the save against the deck's current version, and saved candidates are reviewed again rather than rewritten. Anything else starts over.

### Commit and recovery rules

- The append transaction checks the destination version and the material evidence while holding the library lock.
- It preserves existing card IDs and progress, appends new cards with additive `selections` metadata and records a receipt once.
- Replaying an already committed operation returns its receipt, even if the document has changed since.
- Reusing an operation ID with different content is rejected.
- Failed reviews keep the written candidates, and conflicting commits keep the approved cards. Inspect them with `generation.selection.get`. Use `generation.selection.review` to repeat an independent review, or `generation.selection.commit` with a newly read destination version to retry publication.
- Neither path authorises unchecked additions or silently retargets an outdated source selection.

## Retrieval providers (large textbooks)

StudyHub provides both a zero-download local hybrid retrieval engine (`retrieveBuiltin` / `localHybrid: true` in `lib/retrieval.js`, combining `MiniSearch` + Node 22 `Intl.Segmenter('zh', { granularity: 'word' })` lexical indexing in `lib/contexts/materials/retrieval-lexical.js` with `PageIndex` outline tree retrieval in `lib/contexts/generation/retrieval/tree-retrieve.js`) and a pluggable vector/external retrieval contract.

- A converted textbook is imported through the same `materials.document.import`. It becomes page sources with `document.chapter` for the heading each falls under, and no original is retained.
- The browser reads chapter groups, course-scoped source selection, and folder and pin projections through the three entry points in `lib/contracts/materials/`. The Materials context owns the implementations. Folder and pin changes still use the existing source actions.
- `parseConvertedDocument` is the one place a converted book's heading levels are inferred from numbering when the converter flattened them (`lib/heading-levels.js`), and lines repeated on most pages are left out (`lib/repeated-lines.js`). The removed runs stay on each page source, so `materials.document.restoreRepeated` can put them back as a new revision. The revision tag (`conv3` now, `CONVERTED_REVISION_TAG` in `lib/converted-chapter-stamps.js`) makes a re-conversion of the same bytes a new revision; a book stored under an older tag has its page chapters stamped again from its own page texts when it is read (`restampConvertedChapters`, called by `groupSourcesByDocument` and the panel's `snapshotSources`), so it gets today's chapters without a re-conversion.
- Both readers of `#` headings, the converted outline (`lib/converted-document.js`) and the sections of any text (`lib/sections.js`), ask `lib/code-comment.js` whether a `#` line is a comment in unfenced code, so a Python comment never becomes a chapter or a section.

Search is delegated through one contract in `lib/retrieval.js`:

```js
retrieve({ query, sourceIds?, course?, libraryId?, limit, signal? }) -> [{ sourceId?, page?, document?, text, score }]
```

There are three providers:

| Provider | What it is |
| --- | --- |
| `mcp:<tool>` | A tool that DSH's MCP client registered as `mcp__<server>__<tool>`. The host adapter (`lib/retrieval-host.js`, wired in `lib/host.js` `serviceFor` as the `retrieval` request service) lists tools with `ctx.tools.schemas()` and runs one with `ctx.tools.execute({ callId, name, arguments, signal })`. The result value `{ content, structuredContent? }` is mapped by `hitsFromMcpResult`. Only profile-level servers are visible |
| `service` | Another plugin registers the Cordis service `studyRetrieval` with `retrieve(request)`. StudyHub reads it with `ctx.get('studyRetrieval')` |
| `builtin` | Zero-download local hybrid retrieval when `localHybrid: true` (`retrieveBuiltin`, modes `'hybrid' | 'lexical' | 'tree'` combining `MiniSearch` + `PageIndex`); otherwise no-op and the selection is sent as before |

How the choice is used:

- The choice is stored in `$DSH_HOME/study/retrieval.json`, with no secrets. It is managed with the generation context's `retrieval.status`, `retrieval.set`, `retrieval.test` and `retrieval.preview`. The `retrieval.index.*` operations plan, build, report on and cancel an index.
- Contexts reach the host through `ports.retrieval` (`{ tools(), call(), service() }`), never through `ctx` itself.
- The jobs context reads a finished DSH sub-agent's final reply through `ports.sessions.lastReply(childId)` (`lib/session-reply.js`, over `ctx.get('sessionQuery')`, passed to the runtime as the request service `sessionQuery`); it never throws and answers `null` when the session cannot be read.
- `generate` narrows a selection to the retrieved pages (`narrowSelection`) when it is above 150,000 characters (3,000,000 characters for coverage runs) or the request asks for retrieval, and a provider and a topic (`focus`) are set. It records `job.retrieval`.

The search extension is a companion bundle (`packages/studyhub-retrieval`), published as a release asset by `npm run release:pack`:

- Its plugin calls `ctx.plugin(mcpClient, config)` for `mcp-local-rag`. The command is `process.execPath`, and the server entry is resolved next to the package, so no configuration file is edited.
- `lib/retrieval-extension.js` installs and removes it through `ctx.pluginManager.installBundle` and `removeBundle`. The asset is checked against the release's SHA-256 list, and dependency builds need `approvedBuilds` confirmation.
- Every release repacks the extension under its own version. `EXTENSION_BUILD` records the first release that shipped the current extension (`since`) and a fingerprint of its shipped files. Only an installed extension older than `since` is reported as `outdated`. When the extension changes, `tests/retrieval-extension-build.test.mjs` and the release pack refuse the old record (`scripts/extension-fingerprint.mjs`).
- `lib/retrieval-index.js` indexes a course page by page under library-isolated v2 URIs `studyhub://lib/<libraryId>/source/<id>` (`INDEX_KEY_VERSION = 2`; legacy `studyhub://source/<id>` remains readable). `packages/studyhub-retrieval/batch-server.js` enforces `sourcePrefix` isolation on `query_documents` so libraries sharing one LanceDB store never cross-contaminate results, and supports `ingest_data_batch` (up to 8 pages per batch) with maintenance-failure cooldown recovery.
- Writers of the LanceDB index (DSH, StudyHub Desktop) take turns through one cross-process `.index.lock` (`proper-lockfile`). `lib/contexts/generation/retrieval/index-lock.js` is its only implementation, reached through `withIndexLock` in `lib/retrieval-index.js`: it is re-entrant along one call chain (a build holds it while the desktop host takes it again for each write), a wait for another writer is announced and can be stopped, and a build that waited reads the manifest again before it plans. A host must not keep a lock of its own over the same file: it cannot tell that the caller already holds it, and waits for itself.
- The host handler adds `retrieval.extension.*` and the `extension` field of `retrieval.status`.

See [large documents](large-documents.md) for the formats, limits and recommended tools.

## Preview integration

- The material picker and Sources share the browser's material relationship labels. Marker settings builds the optional conversion-script download in the browser.
- The workbench opens retained originals through DSH's public `sidebarRight.openResource` file resources. It contributes learning actions to `sidebar.right.tab.document.actions` (`ui/document-preview/native.jsx`).
- A focused target's identity binds a captured selection to its current document tab.
- DSH's built-in HTML preview uses a sandboxed frame. An optional, inert **Study HTML** renderer (`study-html`) supplies selectable HTML and passage marks through the public preview registry. The original renderer remains selectable in DSH.
- The workbench's own document view renders Markdown tables, sanitised HTML and TXT with passage marks. For PDF it shows the retained original and a clearly labelled, selectable extracted-page view. Native PDF, Markdown and TXT keep the host viewer.
- The study renderer removes HTML scripts, event handlers, embedded browsing, forms and external resource loading. Selection validation uses source evidence rather than trusting rendered DOM text alone.

## Storage

### Store format

- `study-workspace.json` is a small manifest: scalar fields plus the ordered list of shard files under `shards/`.
- Each source, deck, draft and practice run is its own shard, attempts are chunked, and the small coach logs are one shard each.
- Shard names carry a content hash. A commit writes only the changed shards through the unified `lib/atomic-json.js` writer (`atomicWriteFile` / `atomicJson`: exclusive `wx` temp file, `fsync` via `sync: true` before close, Windows-safe `retryDenied`/`renameWithRetry`, and guaranteed `.tmp` cleanup on error), then atomically replaces the manifest.
- Unmodified items and whole collections that retain the exact deep-frozen shared reference (`itemRefs` / `wholeRefs`) are reused in O(1) without re-serializing or re-hashing.
- Contexts register collection descriptors without editing the core field list. Unknown extension shards, scalar values and older manifest arrays survive reads and unrelated writes, even when their plugin is absent.
- A restore first saves the current library as `backups/study-workspace-before-restore-<time>-<id>.json`.

### Older libraries

- Supported older libraries normalise missing collections on read. They upgrade on a later write, which keeps a pre-upgrade copy in `backups/`.
- The current store version is 5: version 4 gave courses stable ids (`course-` plus a hash of the normalised name, derived on read), and version 5 idempotently migrates legacy global interview focus settings (`mode: 'interview'`, `role`, `jd`, `targetTopics`) into a course record (`interview`, `focusTopics`, `method`) and resets global `focus.mode`. Every commit keeps `courseIds`/`courseId` in sync with the legacy course names, which stay authoritative for older readers (`lib/courses.js`).
- Old sources and decks may lack optional document or question metadata and remain usable. `materials.enrich` fills missing deterministic values and reports facts it cannot establish.
- Old PDF imports that discarded originals remain available as extracted text. To gain an original preview, attach the original file explicitly. A reference has no size limit (only a copy is limited to 40 MB, `ORIGINAL_MAX_BYTES`): `materials.original.*` hashes it by streaming and never loads a file over that limit; such a file is not compared page by page (`unreadReport` in `original-verify.js`) but vouched for by the conversion history (`original-conversion.js`: the hash, or the name and size, of the file a document was converted from) or by the learner's confirmation. It is never sent whole (`original.tooLargeForReader`; `materials.document.bytes` answers `status: 'paged'`): the reader's bytes seam (`ui/document-preview/peek/paged-original.js`) gives the **Original PDF** view, **Original page** and the page picture an on-demand byte-range stream (`createRangeTransport` in `paged-renderer.js`, subclassing pdf.js `PDFDataRangeTransport` over `materials.document.range` with 64 KB aligned blocks, a 32-block LRU cache, in-flight deduplication and worker-safe buffer copies), with `materials.document.pages` retained as a per-page pdf-lib fallback (`original-pages.js`: one queue and one held file for the whole host process, released when idle; encrypted PDFs, files over 2 GB and pages over 24 MB are refused with a `reason`, never answered with a page that would draw blank; only PDFs are paged). A referenced file whose date changed is re-hashed once per path, size, date and hash, one file at a time (`stillTheFile` in `original-file.js`). A conversion from a path (`prepareJob({ sourcePath })`) writes `sourcePath` and `sourceHash` to its history record and, when it finishes, attaches the file by reference (`keepOriginal` in `lib/contexts/audio/pdf/convert-run.js`); the list the panel reads leaves both out.

### Job archive

- `job-archive.json` sits next to the library file (`lib/job-archive.js`, one writer per library, atomic replace). It holds the read-only records of finished jobs the learner archived (and of finished jobs the in-memory list trimmed): the job's contract as the **Jobs** console draws it, bounded, with no output, keys or library path. It keeps the newest 200 records of the last 90 days; the oldest fall off and an audio batch's working copy goes with them.
- Archiving deletes no file. Audio recovery (`lib/contexts/audio/worker.js`) skips archived batches, singles, conversions and legacy cards, so a restart never brings them back into the list; `job.unarchive` reads the folder again. The snapshot's `archivedJobs` carries the records; `docs/job-contract.md` has the operations.

### Original files

- Retained originals live at library-relative `attachments/materials/<sha256>.<format>` paths.
- Document revisions keep their historical source IDs and evidence. Opening an old retained path preserves its actual revision, and a new projection does not overwrite old citation text.
- A full library export with retained documents includes a verified portable attachment bundle (`portableMaterials`). Restoring it into a fresh library restores the original bytes as well as the JSON and associations.

`materials.original.attach` adds an original to an existing document. It does not touch the document's text, revision, citations, selections or card links.

| Mode | What is stored |
| --- | --- |
| `copy` | A retained original (`version.attachment`) |
| `reference` | Nothing is copied. `version.external = { path, realPath, bytes, mtimeMs, hash, format, verifiedAt }` is stored, and the hash is streamed once at attach time |

Attach rules:

- **Before attaching**, the host compares the file with the stored text without a model (`materials.original.probe`). It checks the page count and the per-page similarity after the same whitespace folding the citation matcher uses.
- **A file that does not match** is attached only with `confirm: true`. The check is kept as `version.originalCheck`.
- **A text-only legacy document** gets a document record with exactly the identity it already had.
- **Reading a referenced original:** `materials.document.bytes` reads it only from its stored path, and only while it is still the verified file (same real path, size and hash). Otherwise it answers `{ status: "unavailable", reason: "missing" | "changed" | "redirected" | "unreadable", path }`.
- **No operation reads a path that the caller supplies at read time.**
- **Status and detach:** `materials.original.status` reports where an original stands, and `materials.original.detach` forgets it.
- **Backups:** a full export includes copies and lists referenced originals under `portableMaterials.referencedOriginals`. The referenced files themselves are not in the backup.

### Scoped writes

`Store.update(fn, changed, fields)` accepts an optional read/write projection: `fields` as an array, or `{ reads, writes }`.

- Scoped transactions on the current format decode only their declared inputs, reuse unmodified collection shards and commit one atomic manifest.
- Writes to an older format keep full migration and backup behaviour. Full unscoped updates keep their historical semantics.
- Cold loads still validate every shard, and damaged libraries stay write-protected.
- Transactions borrow the store's private working draft instead of cloning entire histories repeatedly. Read-only fields keep their mutation checks, and returned API objects stay detached.
- Shard reuse metadata comes from the committed working draft, not from mutable cached readers.
- Review operations keep the existing append-only attempt hint and run-ID hint.

## Extend StudyHub

### Add a capability

```js
const dispose = api.register({
  id: 'annotations', version: 1,
  collections: [{ name: 'annotations', mode: 'item' }],
  dependencies: ['materials.v1'],
  operations: {
    list: {
      input: { type: 'object', additionalProperties: false },
      description: 'Read saved annotations.',
      execute: async (_args, context) => ({
        annotations: (await context.state.read()).annotations,
      }),
    },
  },
});
```

- `register` adds the context to that library's runtime only.
- `context.state` reads detached owned data and merges only the declared fields on update.
- Dependency calls must be declared; built-ins also declare exact operation grants. Domain handlers never receive the whole `Store`.
- Your plugin may register its own typed DSH tools and UI contributions against these APIs. Release them through Cordis lifecycle ownership.

### Practice preferences across the host boundary

The Store contract in [lib/contracts/store-contract.js](../lib/contracts/store-contract.js) describes the browser-safe practice preferences and the patch passed through the host. Pages read settings from the library snapshot. Checked JavaScript builds the practice requests for Settings, the autopilot switch, repair phrases, and remembered rounds. The system context validates and writes those requests with the shared practice-settings implementation. The same browser entry exposes the persisted Review Book preferences, including coverage and the exam handover window. Practice and Wrong Book read the same saved stubborn-question thresholds through that entry.

Wrong Book uses [lib/contracts/wrong-book-read.js](../lib/contracts/wrong-book-read.js) for topic and deck labels and the latest retell signal. The host retains attempt classification and recommendation tokenization in their deferred modules.

The Review Book and custom plan card read the weekly chapter range, exam handover date and selected book parts through `lib/contracts/book/plan.js`. They load that projection with the book and course settings.

A null remembered-round entry removes that course. A null map clears all remembered rounds. Reset restores defaults and preserves the learner’s saved repair phrases. The UI allow-list moves one entry from the implementation to the Store contract. The Store and its persistence adapters remain on the host.

### Commit across contexts

- Register a read-validation participant with owned fields (`registerParticipant` on the runtime).
- Public invocation arguments carry data, never raw transactions or another context's mutable state.
- Treat durable schema changes separately from optional model-assisted enrichment.

### Run background work

Third-party operations get the same task service as built-ins:

```js
execute: (_args, context) => context.work.start({
  key: 'refresh-index', queue: 'index', label: 'Refresh index',
}, async ({ signal, progress }) => {
  signal.throwIfAborted();
  progress({ stage: 'Reading', done: 0, total: 1 });
  const result = await buildIndex({ signal });
  signal.throwIfAborted();
  return result;
})
```

- `start`, `get`, `list`, `wait` and `cancel` provide deduplication by `key`, FIFO queues, progress and detached results.
- `progress` accepts `stage`, `done`, `total` and `phase`.
- Scopes include both the domain and the work owner. Default queues are isolated by those identities.
- The completed history keeps the latest 100 tasks.
- Respect the supplied signal in long operations.

### Ownership of long-running work

- Unloading a domain aborts that domain's tasks. Unloading a host cancels only its own work.
- Captured state callbacks cannot commit after their context or host owner is removed, even when the same context ID is registered again.
- Request facades keep separate model routes and notifications. Sibling hosts can share installed capabilities without losing their own jobs when another workbench unloads.
- Live sessions, uploads, assist task histories, reusable teachers and panel bridges have explicit owners.
- Resume rebuilds upload paths from validated checkpoints rather than granting ownership to copied handles.

## Interactive Companions runtime

Self-contained interactive HTML lessons (`studyhub-lesson/1`) are compiled by `lib/companion-template/render-html.js` from validated specs (`validate.js`):

- **Compile-time MathML Core.** `lib/companion-template/mathml.js` renders `$...$` and `$$...$$` formulas at compile time with `temml` (`{ xml: true, throwOnError: false, trust: false }`) into well-formed `<math xmlns="http://www.w3.org/1998/Math/MathML">` entries in a side table (`lesson._math`), keeping prose textNode-only in the browser.
- **Modular runtime.** `lib/companion-template/template-runtime.js` assembles the browser runtime from focused modules under `lib/companion-template/runtime/`: `dom.js`, `i18n-en.js`, `i18n-zh.js`, `blocks-core.js`, `blocks-visual.js`, `math-sandbox.js`, `renderer.js`, `bridge.js` and `index.js`.
- **Sandpack-style `ready` handshake queue.** `ui/diagram-frame.js` (`createCompanionChannel`) and `lib/companion-template/runtime/bridge.js` (`createCompanionBridge`) speak the token-authenticated `studyhub-companion/1` `postMessage` protocol. Outbound host updates sent before the iframe signals `ready` are buffered in FIFO order (coalescing idempotent `theme`, `labels` and `goto` messages so the latest value wins) and flushed atomically on `ready` or `ping` reply, eliminating boot-time races.
- **Sandbox & `<meta CSP>`.** Companion and external HTML views render in an `iframe` with `sandbox="allow-scripts"`, `srcdoc`, `referrerpolicy="no-referrer"`, the iframe `csp` attribute AND an injected `<meta http-equiv="Content-Security-Policy">` (`COMPANION_META_CSP` in `ui/diagram-frame.js`) inside `<head>` so Chromium, Firefox and Safari uniformly block `fetch`, XHR, WebSocket and form posts on inline `srcdoc` documents.

## StudyHub Desktop

`packages/studyhub-desktop/` packages StudyHub as a standalone Tauri v2 desktop application backed by a local Node sidecar:

- **MCP stdio protocol & cancellation propagation.** `domain/mcp-protocol.js`, `adapters/retrieval/mcp-stdio-client.mjs` and `adapters/retrieval/mcp-stdio-transport.mjs` implement MCP lifecycle version negotiation (`2025-03-26` / `2024-11-05`) and emit standard JSON-RPC 2.0 `notifications/cancelled` notices when in-flight requests abort or time out (never cancelling `initialize`, per spec).
- **Rust sidecar self-healing & update lock.** `src-tauri/src/sidecar.rs` supervises the Node sidecar with a sliding-window restart policy (up to 3 automatic restarts within a 60-second window, exponential backoff 250 ms–4 s, 250 ms watchdog polling), surfacing `Restarted` / `RestartExhausted` health events. `src-tauri/src/lib.rs` guards signed NSIS update installation with an atomic RAII re-entrancy lock (`UpdateInstallGuard` over `UPDATE_INSTALL_IN_PROGRESS`).
- **Streaming ZIP extraction & the index lock.** `adapters/retrieval/zip-extract.mjs` extracts retrieval bundles asynchronously via Node streams and `zlib.createInflateRaw` with entry-count (`120,000`) and uncompressed-size (`1536 MB`) caps plus path-traversal validation (`validateZipEntryPath`). `adapters/retrieval/runtime-ports.mjs` takes the index's lock for every write through `withIndexLock` of `lib/retrieval-index.js`; the desktop has no lock code of its own.

## Frontend modules

- **Entry.** The native entry (`ui/host.jsx`) loads the workspace seat (`ui/host/workspace.jsx`) and the document contributions (`ui/document-preview/native.jsx`).
- **Fine-grained shell store.** `ui/app/store.js` backs the workbench with a per-`<App>` Zustand store (`useAppSelector` / `useAppSlice`), staging slice updates synchronously (`stageSlices`) during render so newly mounted subtrees never read a stale `data: null` on boot, and flushing subscriber notifications in `useLayoutEffect` (`flushPending`).
- **Lazy views.** Optional views use 17 lazy-loading boundaries in `ui/workspace-views.jsx`: `BlogNotes`, `Skeleton`, `Workflows`, `Graph`, `TaskConsole`, `AudioDashboard`, `DocumentViewer`, `LiveClass`, `GuidedStudy`, `Dashboard`, `Exam`, `ExamHub`, `ExamPrep`, `ExamCoach`, `CourseOutline`, `BookPage` and `Board`. The document viewer loads its page peek (`PagePeek`) lazily as well; interaction sound assets (`ui/sound-effects-assets.js`, ~40 KB) load dynamically on first sound playback.
- **Page peek assets.** DSH serves a plugin's `client.*.js` chunks and no other file, so the page peek cannot point pdf.js at wasm, CMap or font URLs. `ui/document-preview/peek/assets/*.js` (made by `node scripts/pdf-assets.mjs --write` from `pdfjs-dist`; a test fails when they drift) are base64 modules that the build splits into chunks of their own, and `pdf-assets.js` hands them to pdf.js through its `BinaryDataFactory` when it asks: `jbig2.wasm` (JBIG2 and CCITT scans), `openjpeg.wasm` (JPX scans), the Symbol/ZapfDingbats fonts and the CMaps of four scripts. Nothing loads for a page without scans, and the reader and the start-up bundle do not contain them. A page whose images still fail to decode says so and offers the **Original PDF** tab instead of looking blank.
- **Live class.** `LiveClass` stays mounted when you navigate between views, so a recording keeps running.
- **Chunks.** `scripts/build.mjs` emits sibling `lib/client.<name>.js` classic factories through DSH's official `require.async` chunk protocol. All chunks use the host's React instance. Generated chunks are packaged and ignored by git; the authored boundaries live under `ui/`.
- **Standalone preview.** `npm run build` also builds `dist/app.js` and `dist/app.css` from `ui/dev.jsx`, as one script that includes the same lazy boundaries. `npm run dev` serves it.
- **Static demo.** `npm run build:demo` builds the static demo with ESM chunks (see [static demo](static-demo.md)).
- **Loader test.** `tests/client-boundaries.test.mjs` runs the real feature importers and checks the native preview and selection registrations.

### Interface strings

- Chinese is the source language. `ui(text)` looks up the English string in `ui/locales/en*.json`, whose keys are the Chinese strings.
- Each work package has its own English fragment, and `ui/i18n.js` imports and lists every fragment. `tests/wp1-i18n-fragments.test.mjs` fails when a file in `ui/locales/` is missing from that list.

## Checks and benchmarks

- `npm run verify` runs lint, the tests and the build. `npm run test:fast` runs the tests without the browser, ffmpeg and program-starting files of `tests/slow-tests.json` (see the README for the run order and the full-run queue).
- `tests/perf-nfr-fast.test.mjs` (`< 2 s`) is deliberately kept outside `tests/slow-tests.json` so `npm run test:fast` always checks FSRS hot-loop hoisting, `createLocator` LRU caching and synchronous Zustand boot staging; `tests/perf-budget.test.mjs` runs full seeded-library budgets under `npm test`.
- `node evals/run-contract-evals.mjs` (tested by `tests/prompt-contract-evals.test.mjs`, with live-provider template `evals/promptfooconfig.yaml`) runs 36 offline Prompt & Skill contract cases with zero API keys.
- `tests/architecture-boundaries.test.mjs` checks context imports and the acyclic API graph. `tests/plugin-composition.test.mjs` checks plugin composition, independent removal and final-owner disposal.
- `scripts/benchmark-store.mjs` measures scoped storage writes.
- `scripts/benchmark-study.mjs` measures the real `review.answer` on 5,000 cards and 50,000 attempts. It excludes run preparation and checks that distinct attempts are saved.

The figures and method are recorded with the validation evidence in [context boundaries validation](validation/2026-10-01-context-boundaries.md); host and UI regression measurements live in `docs/performance.md` in the repository.
