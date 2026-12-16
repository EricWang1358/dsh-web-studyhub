# #2516 strict-core baseline and pilot

## A. Domain entry trial

The initial Phase 1 trial recorded 3,133 diagnostics at `80a66db09`. Re-running the same domain-rooted configuration at `b7c60e580a0d2adecc884f45a55d665c60c2c0be` on Windows with Node 22.22.3 and TypeScript 5.9.3 found 3,131 diagnostics before the pilot annotations below. The compiler and the resolved `approx-string-match` and `ts-fsrs` packages matched the lockfile (5.9.3, 2.0.3 and 5.4.2). The unresolved module diagnostic was for `node:crypto`. The root config opts out of automatic ambient packages and the root lockfile has no `@types/node` entry.

With dependencies installed, run these commands from the checkout root:

    node node_modules/typescript/bin/tsc -p docs/typecheck/tsconfig.2516-a.json --showConfig
    node node_modules/typescript/bin/tsc -p docs/typecheck/tsconfig.2516-a.json --explainFiles --pretty false
    node node_modules/typescript/bin/tsc -p docs/typecheck/tsconfig.2516-a.json --noEmit --pretty false

At that baseline the domain trial exits 2. The reproduction config selects `lib/domain.js` as its sole root. `--showConfig` reported `allowJs`, `checkJs`, `strict` and `noEmit` enabled. `--explainFiles` listed 73 repository JavaScript files including the root. The current result is recorded below. These import edges account for the main branches of the original closure:

- `lib/domain.js` directly imports `card-kinds.js`, `answer-card.js`, `focus-points.js`, `cloze-text.js`, `draft-fields.js`, `notation.js`, `quote-match.js`, `sm2.js` and `translation-source.js`.
- `answer-card.js` imports `case-study.js` and `quote-locate.js`. `case-study.js` imports `courses.js` and the generation content-language helper.
- `focus-points.js` also reaches `courses.js` through its own imports and `focus.js`. `courses.js` reaches the board model, mastery, generation modules and course contracts.

The counts below bin compiler codes to triage the 3,131 diagnostics before the pilot. The annotation/environment column includes TS7xxx, TS2304, TS2307 and TS1005. The structural column includes the remaining codes. Some entries are downstream effects of incomplete declarations. Examples of concrete type conflicts include the nullable `kindOf(q.kind).options` lookup in `lib/domain.js:208` (TS2339/TS2531), a two-argument call to a signature accepting at most one in `lib/case-study.js:641` (TS2554) and a nullable argument to the `Date` overload in `lib/sm2.js:236` (TS2769).

| Module | Annotation/environment | Structural | Total |
| --- | ---: | ---: | ---: |
| `lib/courses.js` | 187 | 92 | 279 |
| `lib/case-study.js` | 195 | 57 | 252 |
| `lib/board-model.js` | 115 | 100 | 215 |
| `lib/generation-modules.js` | 31 | 109 | 140 |
| `lib/mastery.js` | 126 | 14 | 140 |
| `lib/coverage-strength.js` | 137 | 2 | 139 |
| `lib/generation-settings.js` | 61 | 46 | 107 |
| `lib/sections.js` | 91 | 11 | 102 |
| `lib/answer-card.js` | 82 | 7 | 89 |
| `lib/vision/schema.js` | 72 | 17 | 89 |
| `lib/solution-exposure.js` | 34 | 46 | 80 |
| `lib/cloze-text.js` | 63 | 3 | 66 |
| `lib/crunch-plan.js` | 54 | 8 | 62 |
| `lib/domain.js` | 56 | 3 | 59 |
| `lib/coverage.js` | 51 | 5 | 56 |
| `lib/focus.js` | 37 | 18 | 55 |
| `lib/source-courses.js` | 51 | 4 | 55 |
| `lib/course-method.js` | 49 | 2 | 51 |
| `lib/course-book-qa-text.js` | 48 | 2 | 50 |
| `lib/course-tree.js` | 42 | 5 | 47 |
| `lib/quote-match.js` | 46 | 0 | 46 |
| `lib/coverage-round.js` | 34 | 10 | 44 |
| `lib/custom-plan.js` | 33 | 9 | 42 |
| `lib/notation.js` | 36 | 6 | 42 |
| `lib/practice-settings.js` | 38 | 3 | 41 |
| `lib/contexts/notes/markdown-fences.js` | 40 | 0 | 40 |
| `lib/contexts/courses/terms.js` | 39 | 0 | 39 |
| `lib/sm2.js` | 35 | 4 | 39 |
| `lib/course-book-ai-text.js` | 34 | 4 | 38 |
| `lib/focus-points.js` | 30 | 8 | 38 |
| `lib/quote-locate.js` | 32 | 6 | 38 |
| `lib/course-book-links.js` | 36 | 0 | 36 |
| `lib/course-active.js` | 30 | 4 | 34 |
| `lib/reasoning-effort.js` | 31 | 1 | 32 |
| `lib/contexts/generation/content-language.js` | 23 | 6 | 29 |
| `lib/review-integrity.js` | 26 | 3 | 29 |
| `lib/contexts/study/fsrs-read.js` | 23 | 3 | 26 |
| `lib/reading-order/card-reading-order.js` | 26 | 0 | 26 |
| `lib/exam-point-list.js` | 22 | 0 | 22 |
| `lib/card-kinds.js` | 21 | 0 | 21 |
| `lib/card-places.js` | 21 | 0 | 21 |
| `lib/large-documents.js` | 19 | 2 | 21 |
| `lib/book-settings.js` | 18 | 1 | 19 |
| `lib/case-types.js` | 18 | 0 | 18 |
| `lib/model-effort.js` | 14 | 3 | 17 |
| `lib/document-title.js` | 16 | 0 | 16 |
| `lib/translation-source.js` | 12 | 3 | 15 |
| `lib/course-book-parts.js` | 14 | 0 | 14 |
| `lib/short-text-list.js` | 14 | 0 | 14 |
| `lib/source-provenance.js` | 13 | 0 | 13 |
| `lib/contexts/jobs/contracts.js` | 9 | 3 | 12 |
| `lib/contexts/courses/notation.js` | 10 | 1 | 11 |
| `lib/footnote-syntax.js` | 11 | 0 | 11 |
| `lib/math-scan.js` | 11 | 0 | 11 |
| `lib/draft-fields.js` | 10 | 0 | 10 |
| `lib/question-references.js` | 9 | 0 | 9 |
| `lib/code-comment.js` | 7 | 0 | 7 |
| `lib/contexts/system/preserve-unknown-keys.js` | 6 | 1 | 7 |
| `lib/job-model.js` | 7 | 0 | 7 |
| `lib/stage-effort.js` | 7 | 0 | 7 |
| `lib/course-rules.js` | 6 | 0 | 6 |
| `lib/job-status.js` | 6 | 0 | 6 |
| `lib/office/limits.js` | 6 | 0 | 6 |
| `lib/book-parked-text.js` | 5 | 0 | 5 |
| `lib/host-service.js` | 3 | 0 | 3 |
| `lib/material-source-versions.js` | 3 | 0 | 3 |
| `lib/plan-split.js` | 3 | 0 | 3 |
| `lib/limits.js` | 2 | 0 | 2 |
| `lib/shared/primitives.js` | 1 | 0 | 1 |
| `lib/vision/ports.js` | 1 | 0 | 1 |
| Total | 2,499 | 632 | 3,131 |

After the pilot the trial still has 3,110 diagnostics. The 21 diagnostics removed were all in `lib/card-kinds.js`. This trial config stays separate so the full dependency graph remains reproducible while the checked subset stays green.

## B. Strict gate

### Card-kind pilot

`tsconfig.strict-core.json` has a single JavaScript root, `lib/card-kinds.js`. `--listFilesOnly` confirms it is the only repository JavaScript file in the strict pilot Program. Its annotations check the shared card kind predicates, the runtime lookup of arbitrary input IDs and the task rubric projection. The JavaScript behavior and fixture data are unchanged.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly

Both commands returned 0. `verify` and `verify:fast` call the core check first. CI runs the core and original typecheck on the full, DSH and UI CSS routes. In an isolated code copy, changing the exam selector from `kind.exam` to numeric `kind.cost` caused `npm run verify` to stop at TS2322 before lint or tests. The original pilot passes the core command.

### Domain leaf modules

The follow-up from `e247bbf8af0001b4004d74e245aa4abcb023ff87` adds the real notation, draft-field and cloze modules as roots. The cloze import of the shared formula scanner adds the scanner to the checked graph.

| Repository JavaScript file | What the strict gate checks |
| --- | --- |
| `lib/card-kinds.js` | Card-kind predicates, lookup and task rubric projection |
| `lib/notation.js` | Notation choices, source text, conversion inputs and output ranges |
| `lib/draft-fields.js` | Preserved draft fields, removable nulls and nested option and cloze inputs |
| `lib/cloze-text.js` | Typed prose, code and blank runs, current and legacy stored answers and options |
| `lib/math-scan.js` | Formula boundaries and the source, display and raw text returned to callers |

Windows, Node 22.22.3 and TypeScript 5.9.3. Both `npm run typecheck:core` and `npm run typecheck` exited 0. `--listFilesOnly` listed exactly the five repository JavaScript files above. The full `lib/domain.js` trial still exits 2. Counting formatted diagnostic headers, it has 2,980 diagnostics against 3,110 at the follow-up base. The four newly checked files contributed 129 of the previous diagnostics and now contribute zero.

In the notation module, temporarily changing the fallback from `'auto'` to `42` made `npm run verify` stop with TS2322 at the strict gate. Independently changing the formula scanner to return a numeric `display` produced TS2322 in `npm run typecheck:core`. The core check returned 0 after restoring both files.

    node --test tests/notation.test.mjs tests/cloze-formulas.test.mjs tests/cloze-older-shapes.test.mjs tests/cloze-stem-mask-blanks.test.mjs tests/cloze-stem-visibility.test.mjs tests/card-current-answers.test.mjs tests/json-import.test.mjs tests/task-card-s4.test.mjs tests/code-in-questions.test.mjs tests/code-reading-strategy-1294.test.mjs tests/prompt-cache-prefix.test.mjs

All 126 tests passed. These cover formula and code notation, legacy and current cloze shapes, import normalization and stable prompt prefixes.

### Citation matching and location

From `539672718`, `quote-match.js` enters as a strict root and its import checks `quote-locate.js` with the installed `approx-string-match` types. The checked contracts cover source fragments, page indexes, citation outcomes and diagnostics, and exact, normalized and approximate spans.

Windows, Node 22.22.3 and TypeScript 5.9.3 with `approx-string-match` 2.0.3 and `ts-fsrs` 5.4.2. The commands below exit 0. `--listFilesOnly` reports seven repository JavaScript files, the five above plus `lib/quote-match.js` and `lib/quote-locate.js`.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly

The domain trial above exits 2 before and after. It drops from 2,980 to 2,896 diagnostics. `lib/quote-match.js` goes from 46 to zero, `lib/quote-locate.js` from 38 to zero, and `lib/domain.js` itself stays at 58, including the missing Node crypto declaration.

Changing the normalized locate result from `start: where[hit]` to `start: String(where[hit])` makes `npm run verify` exit 2 at the strict gate with TS2322 before lint, tests or build. The strict check exits 0 after restoring the numeric offset.

    node --test tests/quote-grounding.test.mjs tests/quote-diagnostics.test.mjs tests/quote-footnote-mark.test.mjs tests/quote-jump-fallback.test.mjs tests/generation-repair.test.mjs tests/generation-generate-golden.test.mjs tests/generation-yield.test.mjs tests/draft-publish.test.mjs tests/quality-judge.test.mjs tests/architecture-boundaries.test.mjs tests/unified-runtime-layout.test.mjs

The 116 tests passed. They cover quote normalization and location, citation diagnostics, the generation and publication entry points, and architecture checks. `npm run lint` also passed.

### Review scheduler and settings

From `98b2dcb0d`, `lib/sm2.js` enters as a strict root. Its only repository JavaScript dependencies are `lib/contexts/study/fsrs-read.js` and `lib/contexts/system/preserve-unknown-keys.js`. The compiler resolves the installed `ts-fsrs` 5.4.2 declarations. The strict Program now contains ten repository JavaScript files, the seven above and these three.

The standalone scheduler graph goes from 72 diagnostics to zero. The domain trial still exits 2 and goes from 2,896 to 2,830. Its scheduler module clears 39 diagnostics, the read helpers clear 26, and settings preservation clears 7. The net increase of six diagnostics outside this graph follows from the shared helper returning the validated shape with concrete types, which exposes untyped lookups in generation settings, practice settings and focus. The domain entry itself remains at 58 diagnostics.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc -p docs/typecheck/tsconfig.2516-a.json --noEmit --pretty false

The two typecheck commands and lint exit 0 on Windows with Node 22.22.3 and TypeScript 5.9.3. Temporarily returning `new Date(aligned ?? due).getTime()` as `due_at` makes `npm run verify` stop at the strict gate with TS2322 and exit 2. The restored check exits 0.

    node --test tests/fsrs-scheduler.test.mjs tests/fsrs-parity.test.mjs tests/fsrs-same-day-reviews.test.mjs tests/fsrs-mastery-and-safety.test.mjs tests/fsrs-local-days.test.mjs tests/fsrs-first-load-closure.test.mjs tests/exam-aware-schedule.test.mjs tests/exam-aware-dst.test.mjs tests/card-schedule-settings.test.mjs tests/focus-points-schedule.test.mjs tests/settings-preserve-unknown-keys.test.mjs tests/review-schedule-integrity.test.mjs tests/plan-schedule-review-cycle.test.mjs tests/pace-forecast.test.mjs tests/desktop-host-parity.test.mjs tests/architecture-boundaries.test.mjs tests/unified-runtime-layout.test.mjs

The 180 tests cover the scheduler, ts-fsrs parity, same-day and local-day behavior, pace forecasts, settings round trips, exam bounds, review integrity and host and architecture checks. The scheduler test includes a fixed-clock StudyService and Desktop review of a legacy card without a due date and compares all four FSRS rating outcomes, their interval previews and stored results. The first-load fixture uses local times for its same-day assertion. Its previous UTC literals fell on different local days in Asia/Taipei. An additional offline comparison produced 2,541 equal results against the parent in each of Asia/Taipei and America/New_York, including both Date and ISO inputs, DST, legacy records and injected times.

### Translation source and generation content language

From `7a0dedd97876ea230ca69dfd31981de17ef39f4a`, `lib/translation-source.js` and `lib/contexts/generation/content-language.js` enter as strict roots. They reuse the stored card, option and cloze shapes in `lib/cloze-text.js`. The strict Program has twelve repository JavaScript files, the ten above and these two new roots.

The translation source graph covers five repository JavaScript files, four already checked, and goes from 15 diagnostics to zero. Generation content language adds only its own file after reusing the stored card types and goes from 29 to zero. The domain-only trial still exits 2. Its diagnostic count drops from 2,830 to 2,786. The domain entry itself remains at 58.

Other roots were measured at the same parent with the strict compiler options. `translation.js` reaches 96 repository JavaScript files and produces 4,049 diagnostics, `answer-card.js` reaches 65 files and produces 2,619, and `focus-points.js` reaches 66 files and produces 2,416. Those roots bring in the generation or course graphs.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc -p docs/typecheck/tsconfig.2516-a.json --noEmit --pretty false

The two typechecks and lint exit 0 on Windows with Node 22.22.3 and TypeScript 5.9.3. Temporarily making the translation source language `'es'` stops `npm run verify` at TS2322. Temporarily changing a language-issue field name to a number stops the same gate at TS2345. The strict check exits 0 after restoration.

    node --test tests/translation.test.mjs tests/translation-cloze-options.test.mjs tests/card-current-answers.test.mjs tests/cloze-older-shapes.test.mjs tests/generation-content-language.test.mjs tests/generation-content-language-paths.test.mjs tests/prompt-cache-prefix.test.mjs tests/architecture-boundaries.test.mjs tests/unified-runtime-layout.test.mjs tests/generation-generate-golden.test.mjs

All 96 tests pass on the candidate and with the parent versions of the three touched production modules loaded via the Node module loader in the same service and generation paths. It covers translation persistence and cached re-reads, reveal-gated projections, cloze and option formats, English and bilingual generation, repair and prompts. The legacy fixture checks byte-for-byte cloze and choice digests and that returning a stored translation preserves its original record.

### Case key points and answer-card checks

From `0f5dd7e25`, the single key-point identifier implementation moved to `lib/contexts/generation/case-key-points.js`. The case-study export aliases the same function. The answer-card core and prompts use the pure implementation directly. Existing IDs retain the form `criterionId.kN` with a one-based position.

Strict compiler results using the same Node 22.22.3 and TypeScript 5.9.3 configuration:

| Root | Before | Key-point dependency move | With initial strict closure |
| --- | ---: | ---: | ---: |
| `lib/answer-card.js` | 65 JS files / 2,590 diagnostics | 8 JS files / 139 diagnostics | 8 JS files / 0 diagnostics |
| `lib/domain.js` | 73 JS files / 2,786 diagnostics | 73 JS files / 2,534 diagnostics | 73 JS files / 2,395 diagnostics |

The domain trial continues to exit 2 with 58 diagnostics in the entry module itself. Removing the import through `case-study.js` leaves the course graph reachable through focus. The strict Program contains nineteen repository JavaScript files. The answer-card root brings in the key-point helper, review integrity, course rules, the short-text list and shared primitives. Quote location was already checked. Saved repair phrases now have their own strict entry to preserve that coverage when course rules stop importing them.

The production host build measured six sequential workspace startup waves at parent `455c037d4` and seven after removing the answer-card dependency on case-study at `0d5d46d5b`. Esbuild split review integrity and course rules into a new chunk, with the shared short-text list a further static dependency. Moving the shared limits to the short-text list lets course rules import them directly. Inlining the stateless list utility in the host build restores six waves at 1,404,540 shipped JavaScript bytes. Both source exports still expose the same frozen limits in Node.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc -p docs/typecheck/tsconfig.2516-a.json --noEmit --pretty false
    npm run lib-graph

Both typechecks, lint and the library graph check exit 0. Returning a string as the original start offset for an HTML-backed quote makes `npm run verify` exit 2 at the core gate with TS2322. After restoring the numeric offset the strict check passes.

    node --test tests/answer-card.test.mjs tests/answer-card-materials.test.mjs tests/answer-card-job.test.mjs tests/answer-card-book.test.mjs tests/wp12-grading.test.mjs tests/wp12-criteria.test.mjs tests/wp12-rubric-review.test.mjs tests/wp12-case-generation.test.mjs tests/wp12-case-sample.test.mjs tests/wp12-case-ui.test.mjs tests/quote-grounding.test.mjs tests/quote-diagnostics.test.mjs tests/course-generation-rules.test.mjs tests/architecture-boundaries.test.mjs tests/unified-runtime-layout.test.mjs tests/review-integrity.test.mjs tests/fix-phrases.test.mjs
    node --test tests/answer-card-ui.test.mjs tests/answer-card-browser.test.mjs

The first command passes all 193 tests with the parent production modules loaded through the Node module loader and on the candidate. It covers quote coordinates and visible text, legacy fingerprints, rubric IDs and coverage, repair-phrase and course-rule checks, public case grading, answer-card generation through a fake model and its persisted result. The second command ran with `STUDY_QA_REQUIRE_BROWSER=1` and all six DOM and Chromium tests passed. It exercised the answer-card view, the real preview with a fake model, and the practice-to-review-book path at 1280 and 420 px.

### Focus matching and course paths

From `db157bd42`, the card difficulty vocabulary lives in the already checked `lib/card-kinds.js`. The domain and focus-points exports still share that frozen list. The focus predicate uses `courses.courseOf` without a state argument, preserving the historical course-or-folder lookup and removing its return import into `focus.js`.

The strict Program grows from 19 to 21 repository JavaScript files. It checks the existing `lib/course-tree.js` implementation and the topic intake, cached matching, and card and section matching now owned by `lib/contexts/study/focus-text.js`. The latter uses the real stored-card shape and cloze stem reader. Existing focus-points callers use the same exported implementations.

| Strict root | Parent files / diagnostics | Candidate files / diagnostics |
| --- | ---: | ---: |
| `lib/domain.js` | 74 / 2,346 | 18 / 58 |
| `lib/focus-points.js` | 67 / 2,288 | 64 / 2,129 |
| `lib/course-tree.js` | 1 / 47 | 1 / 0 |
| `lib/courses.js` | 62 / 2,179 | 62 / 2,119 |

The domain trial still exits 2. Its 58 diagnostics are all in `lib/domain.js` and include the missing `node:crypto` declaration. The diagnostic drop primarily comes from removing the unnecessary focus and course dependency. Course-record resolution, focus inheritance and the broader store, jobs and generation graphs remain outside the strict gate.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc -p docs/typecheck/tsconfig.2516-a.json --noEmit --pretty false
    npm run lib-graph

The focused checks exercise course hierarchy, legacy folders, cloze and CJK matching, public card output, generation and scheduled reviews. In a side-by-side synthetic run, all 1,393 course path, focus and difficulty results matched the parent. Changing a course row's child count to a string raises TS2322. Changing matched topics to numbers raises TS2345 at the cache write and TS2322 at the matcher return. Both mutations were checked in the strict Program with the source read replaced in memory.

The uncached production host build kept six workspace dependency waves. The direct browser import allow-list and the 422 top-level module count stayed unchanged.

### Domain validation, grading and public review projection

From `4bc8cf0be`, the strict gate includes `lib/domain.js` itself. Draft and publish validation narrow raw fields before reading them. Review ordering and grading use stored option and blank shapes. The public projection takes an option list when its caller supplies an order, and translated answer fields stay off the public card. The runtime imports and uses `randomInt` from `node:crypto`. The checker resolves its declaration to `node_modules/@types/node/crypto.d.ts` from the pinned Node 22 dev dependency. Only the strict and domain trial configurations request Node globals. The root opt-in configuration retains its existing ambient settings.

The strict Program contains 22 repository JavaScript files, up from 21. The domain-only trial contains the same 18 repository JavaScript files as its parent and drops from 58 diagnostics to zero. In-memory mutations to the RNG argument and to the option identifiers in ordering, validation and public projection are rejected by the strict compiler.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc -p docs/typecheck/tsconfig.2516-a.json --noEmit --pretty false

The focused suite covers draft editing and publication, fixed option order, multiline and legacy cloze, cached translation, citation grounding, rubrics and host review. A side-by-side comparison with the parent produced identical results for 421 combinations of deck validation, grading, public projection and stored option order. The uncached host build kept six workspace dependency waves and the domain plugins ran in an isolated runtime-only package tree.

### Store manifest and collection metadata

From `c661ac106`, the strict core checks the actual `lib/runtime/store-manifest.js` module. Store uses it to recognize sharded files, check the state header before migration, resolve persisted and registered collection definitions, and enumerate shard references during load and recovery. The original Store and restore exports remain available. Manifest headers accept the legacy layouts, and the recognized fields coexist with arbitrary persisted extension fields.

The strict Program grows from 22 to 23 repository JavaScript files. A separate strict trial with `lib/store.js` as its sole root reaches 83 repository JavaScript files and reports 2,458 diagnostics, down from 2,520 across 82 files. The entry file itself goes from 164 to 112 diagnostics. The new manifest module has none. The remaining diagnostics include the atomic writer callback options, single-flight load and cache state, transaction hints and broad course and runtime dependencies. The full Store root remains outside the green gate.

    npm run typecheck:core
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/store.js

The Store regressions cover old JSON, unknown fields, absent plugins, partially damaged shard tables, atomic commits, recovery, competing writers and real writer termination. In a comparison with the parent, 72 header and read/write cases matched, including the serialized manifests. The strict compiler rejects a string version, string chunk size and numeric shard names injected into the actual metadata functions. The lock and on-disk transaction protocol are unchanged. The uncached host still loads the workspace in six dependency waves.

### Jobs registry

From `8113eab4`, strict core checks the registry executed by the real Job lifecycle on registration, submit, restore and scope disposal. Registry-owned types cover definition metadata, the scope and kind lookup, Cordis cleanup, pending loaders and resolved identities. The registry checks domain callbacks for callability. The lifecycle still owns their invocation and their domain-specific input.

Registry defaults and validation use pause, execution and recovery vocabulary from `lib/jobs/constants.js`. The strict Program grows from 23 to 25 repository JavaScript files. The registry-only trial changes from 1 file / 29 diagnostics to 2 files / 0 diagnostics. The full lifecycle-rooted trial still reaches 45 repository JavaScript files, with 1,307 diagnostics down from 1,337. The lifecycle entry itself goes from 46 to 45. The lifecycle and durable-record validation are still outside the green gate.

    npm run typecheck:core
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/jobs/lifecycle.js

The runtime checks exercise definition selection, concurrent lazy resolution, scoped removal and replacement, durable workflow dispatch, cancellation and restore after interruption. All 48 eager and lazy registration cases matched the parent, including malformed definitions, asynchronous cleanup and extra metadata. In-memory mutations to the actual registry defaults, lookup, lazy publication and stored definition reject an invalid pause mode, numeric kind, unchecked loader result and incomplete registered definition. The uncached host build retains six workspace dependency waves.

### Atomic Store writes

From `6143b7ae`, strict core checks the file writer used by Store's shard and manifest commits. The existing implementation lives in `lib/runtime/atomic-file.js`, and `lib/atomic-json.js` still exports the same file write and retry functions for its sidecar callers. Store uses the checked writer's phase and callback options. Exclusive temp creation, fsync, closing the handle, the pre-replace hook, rename retries and temp cleanup keep their existing order. Each retry renames the same prepared file.

The strict Program grows from 25 to 26 repository JavaScript files. The same Store-rooted trial above reaches 86 files / 2,424 diagnostics, compared with 85 files / 2,457 at the parent. The Store entry itself goes from 112 to 98 diagnostics. The trial rooted at `lib/atomic-json.js` goes from 81 to 61 diagnostics. The checked atomic writer has zero. The JSON policy and recovery callbacks in `atomic-json.js`, Store locks and transactions remain separate work.

The type gate rejects a nonexistent temp stage and numeric paths at the real replacement hook and rename call. Ten file-write cases matched the parent byte for byte, including strings and buffers, retry, persistent denial, non-retryable failure and a pre-replace hook failure. The tests also exercise competing writes and process termination before and after manifest replacement. The uncached host still loads the workspace in six dependency waves.

### Generation request checks and start claims

From `6143b7ae`, strict core checks production request validation and the claims held until a generation job starts. Both `generate` and `generate.preview` validate the request through the same preparation code. The submit path holds and releases the target claim. The request policy now gets kind and coverage vocabularies, round limits and question limits from the small request-options module. The existing settings, coverage and limits exports retain their names and values. The source-dependent check for adding material to an existing draft runs in the same order through the existing materials module.

| Strict root | Parent JS files / diagnostics | Candidate JS files / diagnostics |
| --- | ---: | ---: |
| `generate/args.js` | 36 / 906 | 4 / 0 |
| `generate/run-claim.js` | 37 / 929 | 5 / 0 |
| `generate/operation.js` | 394 / 14,439 | 395 / 14,350 |
| `generate/preview.js` | 395 / 14,486 | 396 / 14,397 |

This batch grows strict coverage from 25 to 29 repository JavaScript files on its original parent. It reaches 30 with the parallel atomic Store writer batch. The full operation and preview still need work on their assembled request and state types. The narrower request graph reaches neither coverage planning nor settings normalization.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/contexts/generation/generate/operation.js
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/contexts/generation/generate/preview.js

The compiler rejects a numeric source identifier returned by the real parser with TS2322 and a numeric reservation key passed to the claim set with TS2345. In-memory execution of the parent and candidate matched 556 request, refusal and claim cases. The real service regression accepts only one concurrent continuation and releases claims when starting a job fails. The Chromium preview test verifies zero model calls before submission and uses the fake model for generation after submission. The uncached production workspace remains six dependency waves, with 1,396,298 shipped JavaScript bytes versus 1,396,424 at the parent.

### Store locks

From `7496d0ad3`, the real `lib/store-lock.js` module enters strict core. The pinned `@types/proper-lockfile` 4.1.4 declaration describes the existing 4.1.2 runtime library. The typed acquisition returns an async release callback, the held-library context contains path keys, and the in-process queue holds promise tails. The Store constructor and restore callback share the lock module's retry type. Removing comments produces identical JavaScript for Store and its lock.

The strict Program grows from 30 to 31 repository JavaScript files. The lock-only trial falls from four diagnostics to zero. The Store-rooted trial reaches the same 84 repository files and falls from 2,357 to 2,351 diagnostics, including 98 to 96 in the entry itself. Mutations at the actual lock call, held-library context, release call and retry option all fail the strict compiler.

    npm run typecheck:core
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node --test tests/store-lock-timeout.test.mjs tests/store-write-queue.test.mjs tests/crash-consistency.test.mjs

The checks cover ordered writes in one process, 30 writes from two real workers, lease refresh while an operation is held, release, cleanup when a process exits inside the callback, takeover of a pre-existing stale lock, and crash recovery. The uncached host build remains at six workspace dependency waves.

### Jobs attempt timers and owner checks

From `29ea077a1`, strict core checks the timer operations installed by the real Job lifecycle and the owner marker read by Job visibility, cancellation and restore. The timer set carries actual Node timeout handles. Only queue, execution and request deadlines can call the timer's stop callback. Removing an absent deadline is a no-op. The owner marker stays non-enumerable and compares the original opaque identity. Failed admission, cancellation, restarts and the persisted record format retain their existing behavior.

Strict core grows from 31 to 33 repository JavaScript files with zero diagnostics. The standalone trial for both files falls from 11 diagnostics to zero. A standalone trial rooted at `lib/jobs/lifecycle.js` still reaches 46 repository JavaScript files and falls from 1,287 diagnostics to 1,276, with 45 in the entry itself. Its lazy assembly, kernel state and durable record validation remain outside the gate.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/jobs/lifecycle.js
    node --test tests/unified-runtime-lifecycle.test.mjs tests/unified-runtime-cancel-pause-race.test.mjs tests/unified-runtime-recovery.test.mjs tests/multi-library-lifecycle.test.mjs

The strict compiler rejects adding a string to the real timeout set, passing an unsupported stop reason, scheduling a string delay and returning the owner instead of the marked work record. Lifecycle tests cover queue, execution and request expiry, an absent and an invalid request deadline, cancellation cleanup, owner isolation, cold restore with an authorized executor, and injected native-admission and binding-write failures. The uncached production host emits byte-identical browser assets and stays at six workspace dependency waves.

### Atomic JSON recovery and restore-point reads

From `44af3f64a`, strict core checks `lib/atomic-json.js` and its stored-JSON utility. These modules write daily restore-point manifests, replace and quarantine library sidecars through a full restore, and run serialized JSON updates used by settings and history. Parsed JSON starts as unknown. A recovery callback returns skip, recover with an optional pre-write callback, or abort. A failed pre-write backup still refuses replacement. Restore-point reads use the existing manifest predicate and keep rejecting array shard tables, whereas the live manifest read still accepts the legacy array shape.

| Standalone root | Repository JS files | Diagnostics before | Diagnostics after |
| --- | ---: | ---: | ---: |
| `lib/atomic-json.js` | 3 | 61 | 0 |
| `lib/runtime/store-restore.js` | 7 | 140 | 75 |
| `lib/store.js` | 85 | 2,350 | 2,285 |

Strict core grows from 33 to 35 repository JavaScript files, with zero diagnostics. The Store entry itself still has 96 and the restore entry has 43. Restore orchestration, restore-point retention and Store commit assembly still need typing.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/runtime/store-restore.js
    node --test tests/p3-lib-atomic-json-convergence.test.mjs tests/restore-sidecar-safety.test.mjs tests/store-corrupt-restore.test.mjs tests/restore-points.test.mjs tests/crash-consistency.test.mjs

Mutations in real JSON paths fail compilation for a mis-encoded read, a non-callable backup callback, incorrect parser and mutator arguments, and reading a field on unchecked JSON. Store regression fixtures exercise legacy companion backups, byte-preserving quarantine, process crash recovery, injected I/O errors and malformed restore-point manifests. Removing the array check makes the malformed point reach restore and fails the test. The uncached host still ships byte-identical browser assets in six workspace dependency waves.

### First-round knowledge-point allocation

From `adc0973e8`, strict core checks the allocator used by both the zero-call generation preview and actual first-round planning. It checks point priorities, verified span coordinates, section budgets, numeric quotas and their reasons, and the assignments saved by the planner. The same frozen coverage strength table and default level live in `lib/contexts/generation/coverage-levels.js` and retain their existing exports through `lib/coverage-strength.js`.

| Standalone root | Repository JS files before / after | Diagnostics before / after |
| --- | ---: | ---: |
| `generate/point-allocate.js` | 9 / 4 | 376 / 0 |
| `generate/operation.js` | 399 / 400 | 14,454 / 14,396 |
| `generate/preview.js` | 400 / 401 | 14,501 / 14,443 |

Strict core grows from 35 to 37 repository JavaScript files with zero diagnostics. The full operation and preview still need their assembled request and state types.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/contexts/generation/generate/operation.js
    node --test tests/point-round1-allocation.test.mjs tests/point-import-order.test.mjs tests/coverage-strength.test.mjs tests/generation-family-baseline-restart-supplement.test.mjs

Type mutations at the actual allocation sites reject an unsupported reason, a numeric evidence source identifier, a string budget and a string capacity. A seeded 750-case comparison against the previous allocator preserves quota outputs, evidence assignments, and additional point fields. The real service preview creates no job or model call and its quota matches the saved one-pass run. Existing fake-model tests exercise staged planning and interrupted supplements. The uncached host retains six workspace dependency waves. Boot gzip changes from 8,602 to 8,609 bytes and the combined boot and workspace closure from 506,627 to 506,645 bytes.

### Restore-point scanning, retention and shard protection

From `ea29213b`, strict core checks the complete `lib/contexts/library/restore-points.js` module. The actual daily commit, listing, restore lookup and garbage collector all use it. String shard names are narrowed from parsed JSON before they enter the protected, pending-release and released sets. Scan results distinguish absent, unreadable, corrupt and valid files. A corrupt or unreadable scan still prevents collection until storage is readable, whereas a missing directory permits it.

| Standalone root | Repository JS files | Diagnostics before / after |
| --- | ---: | ---: |
| `lib/contexts/library/restore-points.js` | 6 | 32 / 0 |
| `lib/runtime/store-restore.js` | 7 | 75 / 43 |
| `lib/store.js` | 86 | 2,285 / 2,253 |

Strict core grows from 37 to 38 repository JavaScript files with zero diagnostics. The remaining restore diagnostics are in the orchestration itself, including its Store callbacks and assembled state.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/runtime/store-restore.js
    node --test tests/restore-points.test.mjs tests/store-corrupt-restore.test.mjs tests/restore-sidecar-safety.test.mjs tests/crash-consistency.test.mjs

Mutations in the actual reader, protection and write paths reject non-UTF-8 input, a numeric shard key, a shard map instead of a manifest, and a non-boolean newline option. Existing Store tests exercise fail-closed collection, corrupt manifest and shard quarantine, legacy sidecar restore, and real process crashes. A restore with a historical BOM and malformed summary matches the parent and preserves the point's bytes. Changing the scanner to coerce string figures fails that regression. The uncached host emits byte-identical browser assets and retains six workspace dependency waves.

### Generation round execution and deadlines

From `589beed7e`, strict core checks the real round execution boundary in `generate/round-clock.js`. The executor passes its existing `stepOfRound` implementation. The checked code owns the sequence of arming the coverage deadline, awaiting the step and assigning its result, interpreting expiry and cancellation, then disarming before the next round or failure settlement. The clock pauses work-time accumulation while the queue or learner holds the run. A plain run still uses the executor's whole-job deadline.

| Standalone root | Repository JS files | Diagnostics before / after |
| --- | ---: | ---: |
| `generate/round-clock.js` | 1 | 15 / 0 |
| `generate/execute.js` | 393 | 14,182 / 14,164 |
| `generate/operation.js` | 400 | 14,396 / 14,378 |
| `generate/preview.js` | 401 | 14,443 / 14,425 |

Strict core grows from 38 to 39 repository JavaScript files with zero diagnostics. The executor entry falls from 41 to 38. Its full run state, settlement and queued-start preparation still need typing.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/contexts/generation/generate/execute.js
    node --test tests/coverage-run-exec.test.mjs tests/point-round1-allocation.test.mjs tests/generation-transparency-851-852.test.mjs tests/unified-runtime-supplement-publish.test.mjs

Mutations in the actual round implementation reject a string deadline, an abort controller passed as a timer handle, a substituted preparation argument, and a string stored as a round result. The fake production executor runs completed and stalled rounds, confirms pause time is excluded, and retains approved questions on learner cancellation both before and after the change. The preview tests still assert zero calls. The uncached host emits byte-identical browser assets with six workspace dependency waves.

### Jobs contract readers

From `fac7f0293`, adding `lib/jobs/contract.js` to strict core takes the compiler graph from 28 to 29 roots and from 49 to 54 repository JavaScript files. The five new files are the entry, `contract-schema.js`, `validate.js`, `validate-shape.js` and `validate-primitives.js` under `lib/jobs/`. The registry already brought in `constants.js`. No root was removed. The standalone reader check falls from 139 diagnostics to zero.

The v2 projection derives required, required-but-nullable and optional fields from the checks that run when reading. For example, a missing active attempt ID and a missing request count are errors, but null is a valid value for each. The archive projection knows the subset its producer supplies. Reading an unknown value tagged v1 still only establishes its version. Neither reader promotes stored data.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/jobs/contract.js
    node --test --test-concurrency=4 tests/unified-runtime-*.test.mjs tests/job-contract.test.mjs tests/job-archive*.test.mjs tests/type-weight-ratchet.test.mjs tests/runtime-lazy-boot.test.mjs

For a negative control, temporarily assign `call.observation.requestCount = "one"` in the calls loop in `lib/jobs/validate.js`. The strict check reports TS2322. Removing that line restores the clean check. Other probes rejected an omitted nullable key, an invalid physical status, a misspelled step field, a nested function in plain data, and a v2 field typo through an untyped input. The four runtime fixtures cover queued, running, checkpoint-paused and retried records.

This batch covered the public readers. Persistence is covered in the next batch.

### Jobs persistence and history

With the Jobs readers in place (`dff343eb2`), adding `lib/jobs/durability.js` takes the graph from 29 to 30 roots and from 54 to 59 repository JavaScript files. This adds the entry, `lib/jobs/store.js`, `lib/jobs/compaction.js`, `lib/jobs/limits.js` and `lib/runtime/diagnostic-log.js`. No root was removed. The standalone durability check fell from 115 diagnostics to zero.

The manifest holds a v1 envelope around a v2 runtime contract. The existing Schemastery fields supply the envelope types. Only the runtime validator establishes the contract inside it. A checkpoint key must exist even when its value is null. A request intent can omit the remote operation ID. The live record adds accounting and retention fields used during recovery. A caller saving a record still has to supply the revision read from disk, or null for the first save.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node node_modules/typescript/bin/tsc --allowJs --checkJs --strict --noEmit --target ES2022 --lib ES2024,DOM,DOM.Iterable --module NodeNext --moduleResolution NodeNext --types node --skipLibCheck --forceConsistentCasingInFileNames --pretty false lib/jobs/durability.js
    node --test --test-concurrency=4 tests/unified-runtime-*.test.mjs tests/job-contract.test.mjs tests/job-archive*.test.mjs tests/type-weight-ratchet.test.mjs tests/runtime-lazy-boot.test.mjs tests/architecture-boundaries.test.mjs tests/prod-log-strip-and-error-context.test.mjs tests/audio-error-redaction.test.mjs tests/desktop-error-observability-redaction.test.mjs tests/diagnostic-text.test.mjs

For a negative control, temporarily replace the first `metadata.revision = revision` in `lib/jobs/durability.js` with `metadata.revision = "next"`. Running `npm run typecheck:core` reports TS2322. Restoring the assignment gives a clean check. A separate consumer probe rejected 22 invalid uses across the store, compaction and recovery interfaces.

To repeat the compatibility comparison, use the four records in [the runtime fixtures](../../tests/fixtures/unified-runtime-contract.mjs). Load each release's store and its relative dependencies from that checkout. Start with the same legacy manifest, save with expected revision null, reopen with the other reader and save with expected revision 1. Reverse the order on a fresh copy. The final bytes matched for each record with v5.8.0. Both readers and writers rejected a stored schema version of 9 without modifying those files.

This batch covers the persistence boundary. Lifecycle execution and the rest of the Jobs graph still need separate checks.

### Jobs views and records

At `e2762b6b2`, adding `lib/jobs/lifecycle/view.js` and `lib/jobs/lifecycle/job-record.js` expanded the strict program from 30 to 32 roots and from 59 to 62 repository JavaScript files. The third file was `lib/jobs/lifecycle/shared.js`. The initial 26 diagnostics were 25 implicit parameter types (11 per entry and 3 in the shared module) and one untyped field access in the view. The expanded project now reports zero. All earlier roots remain, including durability.

The view derives its fields from `validateRuntimeContract`. A new job can lack actions until the first refresh. A snapshot must have them. The presentation callback can patch title, stage and progress, add detail and supply domain events with identifiers. The record exposes read-only getters, with one presentation per synchronous turn. The legacy status still maps paused and pausing to running and interrupted to failed.

    npm run typecheck:core
    npm run typecheck
    node node_modules/typescript/bin/tsc -p tsconfig.strict-core.json --listFilesOnly
    node --test --test-concurrency=3 tests/unified-runtime-*.test.mjs tests/job-contract.test.mjs tests/job-archive*.test.mjs tests/job-live-snapshot.test.mjs tests/job-status.test.mjs tests/job-visibility.test.mjs tests/type-weight-ratchet.test.mjs tests/runtime-lazy-boot.test.mjs tests/architecture-boundaries.test.mjs tests/lib-graph.test.mjs

A negative control replaced `contract.events = checked.events` in the view with `contract.events = "next"` in the compiler input. The strict project reported TS2322 and the original source passed. A separate consumer probe rejected 21 bad inputs and writes, including reading a new job's actions without a check, changing a record getter, an invalid pause mode and a domain event without a string ID.

To compare runtime behavior, load the same entry points and their relative dependencies separately from v5.8.0 and `e2762b6b2`. For each baseline, compare actions across every status, pause mode, combination of cancel, retry and set flags, six entry states and four retention values (5,184 comparisons). With the four [contract fixtures](../../tests/fixtures/unified-runtime-contract.mjs), compare the callback input, result, errors and mutated contract for 18 presentation variants per fixture. Read each legacy record twice in the same turn and once after a microtask. Also compare construction with five legacy IDs per fixture, ignoring the generated UUID after validating its shape. All 72 presentations, four record sequences and 20 construction results matched each baseline.

This covers the view and record boundaries. The lifecycle executor and other unchecked Jobs modules remain separate work.

### Jobs controls and settlement

At `584c65033`, adding `lib/jobs/notices.js` and the lifecycle modules `control.js`, `settlement.js` and `finalize.js` increased the strict program from 32 to 36 roots and from 62 to 66 repository JavaScript files. The first run reported 42 implicit parameter types and five unknown property accesses. All 47 diagnostics are resolved. The earlier roots remain in the project.

The checks follow a job from a pause, retry or cancellation request through lease release, persistence and notification. They share the live job and durability types with the previous batches. A paused job needs the attempt outcome, a failed job needs an error, and a completed job needs a result. The notification port can opt into waiting for delivery. The executor and the remaining Jobs graph still need separate checks.

Run the type and runtime commands under [Jobs views and records](#jobs-views-and-records). As a negative control, changing the cancelling status to `'stopped'` in the compiler input produced TS2322. A separate strict consumer probe rejected 30 invalid inputs and writes, including an unknown retry action, a string timeout, a non-boolean delivery flag, missing outcome fields and a lease without a callable release method.

For the behavior comparison, load the four modules with their own dependencies from `584c65033`, v5.9.0 and v5.8.0. Use the same [contract fixtures](../../tests/fixtures/unified-runtime-contract.mjs) with no sink, transient delivery and durable delivery with and without waiting. Compare returned values and errors, the updated record, observer and job maps, cancellation flags and the order of callbacks. Normalize generated times and durations. Each baseline matched on 11 policy checks, 20 notification pairings, 112 stops, 120 control calls, 48 logical settlements and 256 attempt completions. The last group includes failed saves, delivery errors, rejected commits, aborted attempts and failures during presentation, close and lease release.

### Jobs executors and commit tracking

At `991faa81e`, adding `lib/jobs/executor.js` to strict core pulled in `lib/runtime/commit-log.js`. This raised the program from 36 to 37 roots and from 66 to 68 repository JavaScript files. The first run produced 33 diagnostics. They covered missing parameter and handle types, the unknown process error and a possibly exhausted iterator. Both modules now compile without diagnostics.

The executors use the stored attempt reference and process witness, plus the lifecycle's outcome statuses. Only a job that opted into local execution can fall back to the in-process host. If the DSH jobs service vanishes after the readiness check, a model job receives `executor-unavailable` before execution. A failure after entering the native runner must never start a second copy. A job's background writes remain outside the initiating request's commit list.

Run the [runtime commands](#jobs-views-and-records) and the focused tests below.

    node --test tests/unified-runtime-nonmodel-kernel.test.mjs tests/library-quiet-write*.test.mjs

With a jobs service returned only on the first lookup, the new test failed on the previous executor because the exception lacked the expected code. The updated executor returned the code, skipped the model runner and ran the opted-in local fallback once. Changing a host entry's stopping status to `'lost'` in memory produced TS2322. The consumer probe rejected 25 invalid references, witnesses, outcomes, handles, service arguments and commit records.

For the unchanged paths, load the two modules with their own dependencies from v5.8.0, v5.9.0 and the previous strict batch. The baseline files match `991faa81e`. Compare execution, cancellation, output cursors, error codes, inspection reasons and the order of callbacks. All 24 local runs, 84 DSH admission and execution cases, 24 lookup results and three commit sequences matched each baseline. The sequences distinguish nested, detached and late writes from commits collected before the request returns.
