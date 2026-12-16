# Performance and memory

How StudyHub's host and panel are measured, what 2.4.0 cost on a large real library, what dominated it, what changed, and the budgets that keep it that way. Everything here is reproducible with the scripts below on any library; nothing needs a network, a key or the real DSH. (The earlier `performance-2026-09-16.md` covers the coach and follow-up latency; this page covers the host process and the panel.)

## Measure it

| What | Command |
| --- | --- |
| Host: payload, per-request work, memory stages, growth, heap summary | `node scripts/qa/perf-baseline.mjs --library <dir with study-workspace.json> [--minutes 10] [--heap]`. The library is copied first (`--in-place` measures it where it is); `--seed 600` builds a synthetic library instead. |
| Panel: first render, DOM nodes, JS heap, long tasks, polling cost | `npm run build`, then `node scripts/qa/perf-browser.mjs --seed 600 [--library <dir>] [--lang en --theme light --width 420]` |
| Regression budgets | `node --test tests/perf-budget.test.mjs` (part of `npm test`, in `tests/slow-tests.json`) |
| Fast NFR gates (`< 2 s`) | `node --test tests/perf-nfr-fast.test.mjs` (always runs in `npm run test:fast`) |

`perf-baseline` runs the real preview host (`scripts/preview-server.mjs`, `lib/host.js`, fake model, key/token/base-URL variables removed from the environment) in a forked process (`scripts/qa/perf-host.mjs`), so its memory and event loop are the host's alone, and sends the requests the panel sends. A `Probe` (`scripts/qa/perf-probe.mjs`) counts `JSON.parse`/`JSON.stringify` characters, `structuredClone` calls and characters, and shard reads and writes per request. Counts are exact and repeat. Milliseconds depend on the machine and on what else it is doing (the numbers below were taken on a Windows 11 laptop shared with other agents' test runs): compare counts and medians, never single runs.

## The library the numbers come from

A copy of the owner's real library (read-only original): 1 012 sources (4.8 M characters of text, 15 courses), 58 decks, 2 923 cards, 147 practice runs (79 open), 1 091 attempts; 1 254 shard files, 31.8 MB of shards plus 56.6 MB of old upgrade backups. Node 22.22.

## Before: what 2.4.0 cost

Host, one request at a time. "Next snapshot" is the full snapshot the panel polls after the click: every click changes the library file's stat, so the poll after it is a rebuild.

| request | ms | loop block ms | peak rss MB | peak heap MB | parsed MB | stringified MB | clones |
| --- | --- | --- | --- | --- | --- | --- | --- |
| full snapshot (median of 7) | 500.6 | 231.6 | 764 | 667 | 0 | 9.6 | 2 837 |
| unchanged poll (`since` = fingerprint) | 5.9 | 0 | 757 | 666 | 0 | 0 | 2 221 |
| review.reveal | 179.8 | 165.5 | 886 | 541 | 21.57 | 24.94 | 7 |
| review.reveal: next snapshot | 578 | 239.3 | 886 | 541 | 21.84 | 9.6 | 2 857 |
| review.answer | 163.8 | 139.2 | 910 | 713 | 21.58 | 18.48 | 7 |
| review.answer: next snapshot | 558.8 | 218.2 | 910 | 713 | 21.84 | 9.61 | 2 857 |
| review.move | 175.1 | 5 | 880 | 650 | 21.58 | 24.95 | 7 |
| review.move: next snapshot | 531.6 | 226 | 769 | 286 | 21.85 | 9.61 | 2 857 |
| card.flag | 117 | 104.3 | 790 | 418 | 11.42 | 17.4 | 6 |
| card.flag: next snapshot | 520 | 217.2 | 823 | 564 | 21.85 | 9.61 | 2 857 |
| source.add (2 KB) | 63.1 | 50.1 | 762 | 376 | 5.76 | 6.0 | 6 |
| source.add: next snapshot | 535.5 | 231.1 | 793 | 520 | 21.85 | 9.61 | 2 857 |

The snapshot response was 8.81 MB, 92.5% of it `sources` and 6.87 MB of that the sources' text. A cold first snapshot (library load) took 984 ms and peaked at 323 MB RSS; the panel ran at 1.3 review actions per second with a poll after each.

What dominated, from a CPU profile of 12 rounds of reveal, answer, move and a full snapshot (48 requests, 19.1 s of CPU):

| Share | Where | Why |
| --- | --- | --- |
| 18% | `structuredClone` in the runtime's state reads | the snapshot asked for a private copy of every library field (sources, decks, runs: ~30 MB), then `coach.status`, called from it, copied the same fields through the coach domain; the answer was cloned once more on its way out |
| 18% | `JSON.parse` of shards | a click parsed ~21 MB of shard text to build its draft, and the next snapshot parsed the same 21 MB again (the committed state decoded lazily from text on first read) |
| 18% | two `JSON.stringify` passes in the runtime's transaction guard | every field a transaction could read but not write was stringified before and after the mutation to prove it untouched (~25 MB per click) |
| 9% | garbage collection | the above, as 440-713 MB of transient heap per click |
| 5% | `serialize` hashing | stringify + sha1 of every item of a rewritten collection |
| ~10% | the snapshot's own build | `latestOutcomes` building a JSON key per attempt five times, `reviewedCardStatus` fingerprinting every card, a course list that filtered every source once per course, `courseKey` normalising the same names 5 000 times |

Memory and growth. After the first snapshot the host held 100 MB of heap, the library twice: 32 MB of JSON text plus its parsed objects (strings were 85 of the 105 MB in the heap summary; 158 strings over 100 KB held 40.7 MB). A click and its snapshot spiked to 440-713 MB of heap and 836-910 MB RSS; RSS fell back to ~350 MB within minutes. A 10-minute poll-and-click loop (17 collections) showed no growth: heap 103.3 -> 103.2 MB, so no leak was found in the poll path. Module-level maps (`runs` of the retrieval operations, usage ledgers, job, coach and session maps) are keyed by library root or pruned (100 terminal jobs, 20 coach tasks); a finished generation job is ~1.3 KB in the snapshot. Importing a 150-page PDF three times left heap, external memory and array buffers flat after the first import (which loads pdfjs: +14 MB of heap).

Panel (Chromium, same library, 1440 px, "all courses" scope), first render 1.6 s on a quiet machine and 3.2 s on a loaded one: first snapshot 6.4 M characters, 30 MB of JS heap after it and 56-66 MB after a polling session, 163-213 ms of main thread per changed poll with 2-4 long tasks.

## What changed

Each row is one commit. A budget in `tests/perf-budget.test.mjs` pins it unless noted; every test was written first and run red.

| Commit | Change | Evidence |
| --- | --- | --- |
| `perf(runtime): an unchanged poll no longer rebuilds every operation schema` | `has(context, id)` rebuilt the capability list (a `structuredClone` of every operation's schema); every action cloned fresh field defaults | unchanged poll: 2 221 clones -> 3 on the budget fixture |
| `perf(store): share parsed shards ...` | the store keeps each parsed shard deep-frozen, keyed by its content-hash name; a transaction copies only the fields it writes (and, with a `changed` hint, only the hinted items) and reads the rest from the shared values; the runtime guard skips its stringify for frozen read-only fields | click: parsed 21.6 -> 0.4 MB, stringified 25 -> 0.6 MB (fixture: 90.7% -> 1.8% and 142% -> 4.7% of the library) |
| `perf(snapshot): read the library once, from the cache, without copying it` | the snapshot builds from the store's committed state (the backup port's `inspect()` now returns it); `coach.status` reads two fields | snapshot after a click: parsed 90.8% -> 1.8%, copied 218% -> 31.8% of the library (8.3% after the next row) |
| `perf(snapshot): ship source metadata and length ...` | `sources[].text` replaced by `chars` and a 160-character `excerpt`; a case set's scenario keeps its text | payload 8.81 -> 1.96 MB (fixture 663 K -> 197 K characters) |
| `perf(panel): keep unchanged parts of a polled snapshot ...` | per-key structural sharing of the polled snapshot, one stringify per key instead of one for the whole; the poll backs off to 5 s after 30 s and 10 s after 2 minutes without a change | main thread per changed poll 213 -> 64 ms, no long task |
| `perf(snapshot): stop rebuilding the same derived facts ...` | outcome maps, reviewed-card status, source relations, course names and the course list are computed once per committed value | build: 9 031 -> 461 `JSON.stringify` calls, 5 000 -> 100 name normalisations |
| `perf(runtime): read-only handlers read the committed values ...` | `storagePort.view()` for `map`, `stats`, `wrongbook*`, `graph`, `inbox`, `source.get/list/search/coverage`, `course.route`, `library.context`, `skeleton.*`, `workflow.list/context`, `review.get` | a page read copied 1.9 M characters for a 14 K answer, now within 2x the answer; 33 answers on the real library equal to 2.4.0's |
| `perf(store): hold the library once ...` | once a shard is parsed its text is dropped | heap after the first snapshot 100.4 -> 57.8 MB |
| `perf(store): copy a parsed shard from memory ...` | a private copy of a parsed shard is a `structuredClone` of the cached value, not a synchronous re-read of its file (517 ms for the sources, 96 ms for the decks, against 24 and 66 ms) | a full-collection write reads 0 shard files back |
| `perf(startup): load the YAML parser only for a legacy import` | `yaml` imported on use | `lib/host.js` module load 617 -> 487 ms in a fresh process; a test forbids static imports of `yaml`, `pdf-lib`, `pdfjs-dist` in `lib/` |
| `perf(panel): a long scroll window draws a first chunk ...` | `ScrollWindow` draws 120 rows and the next 120 on scroll or on tabbing into the last rows | generate page 2 667 -> 1 415 DOM nodes |
| `perf(panel): the once-a-minute fingerprint rollover does not restart the poll rhythm` | the host's per-minute fingerprint change no longer resets the back-off | 95 s idle: 25 snapshot requests, 38 before |
| `perf(snapshot): when only time moved, the minute's poll answers the time-dependent parts (#567)` | a poll with `partial: true` whose fingerprint differs only by the minute (same day, nothing written) gets `{ partial, fingerprint }` plus the clock-reading parts (`lib/snapshot-time.js` TIME_KEYS) that came out different from what was answered under that fingerprint; the panel merges them and keeps every other key's object | 150 s idle on the library page, `seedLibrary({ sources: 300 })`: 1 348 KB -> 31 KB of snapshot answers; the minute's answer 440 KB -> 0.9 KB (no card fell due) |
| `perf(snapshot): keep live job progress out of the library fingerprint (#886)` | while a job is active its row puts only its structure in the fingerprint (`lib/job-structure.js`: id, type, status, and the contract's identity, kind, title, status, end reason, continuedBy, actions, result, error, start and finish); its progress, usage, calls, log and streamed output reach the panel through `job.live.list` (the active rows exactly as `snapshot.jobs` has them), which the snapshot poll asks after any answer that is not a whole snapshot and merges over the snapshot's rows (`ui/app/live-jobs.js`) | 10 minutes of polls (240 x 2.5 s), a question run and a unified-runtime job ticking progress and streamed output every poll and writing nothing, `seedLibrary({ sources: 300 })`: whole snapshots 241 -> 2 (start and end; plus 10 clock-only answers), UTF-8 bytes of the answers 83.4 MB -> 1.03 MB of snapshot answers + 6.93 MB of live reads (239 x ~29 KB) = 7.95 MB; a run that writes its draft N times: <= N + 2 whole snapshots (`tests/job-live-snapshot.test.mjs`, which prints the same counts for its 20-source library) |

## After

Same library, same harness, quiet-as-possible machine. `before -> after`:

| request | ms | loop block ms | peak rss MB | peak heap MB | parsed MB | stringified MB | clones |
| --- | --- | --- | --- | --- | --- | --- | --- |
| full snapshot (median of 7) | 500.6 -> 96.7 | 231.6 -> 53.7 | 764 -> 188 | 667 -> 103 | 0 -> 0 | 9.6 -> 2.01 | 2 837 -> 576 |
| unchanged poll | 5.9 -> 3.1 | 0 -> 0 | 757 -> 186 | 666 -> 98 | 0 -> 0 | 0 -> 0 | 2 221 -> 556 |
| review.reveal | 179.8 -> 25 | 165.5 -> 8.8 | 886 -> 274 | 541 -> 94 | 21.57 -> 0.42 | 24.94 -> 0.56 | 7 -> 5 |
| review.reveal: next snapshot | 578 -> 116 | 239.3 -> 16.3 | 886 -> 274 | 541 -> 100 | 21.84 -> 0 | 9.6 -> 2.01 | 2 857 -> 576 |
| review.answer | 163.8 -> 99.3 | 139.2 -> 7.7 | 910 -> 284 | 713 -> 114 | 21.58 -> 0.87 | 18.48 -> 6.17 | 7 -> 81 |
| review.answer: next snapshot | 558.8 -> 99 | 218.2 -> 15.6 | 910 -> 284 | 713 -> 114 | 21.84 -> 0 | 9.61 -> 2.01 | 2 857 -> 576 |
| review.move | 175.1 -> 26.5 | 5 -> 8.5 | 880 -> 287 | 650 -> 193 | 21.58 -> 0.42 | 24.95 -> 0.56 | 7 -> 5 |
| review.move: next snapshot | 531.6 -> 111 | 226 -> 16.1 | 769 -> 280 | 286 -> 76 | 21.85 -> 0 | 9.61 -> 2.01 | 2 857 -> 576 |
| card.flag | 117 -> 86.4 | 104.3 -> 65.8 | 790 -> 283 | 418 -> 96 | 11.42 -> 0.4 | 17.4 -> 5.66 | 6 -> 78 |
| card.flag: next snapshot | 520 -> 104.6 | 217.2 -> 16.7 | 823 -> 283 | 564 -> 104 | 21.85 -> 0 | 9.61 -> 2.01 | 2 857 -> 576 |
| source.add (2 KB) | 63.1 -> 56.2 | 50.1 -> 5.2 | 762 -> 299 | 376 -> 148 | 5.76 -> 0 | 6.0 -> 5.87 | 6 -> 1 034 |
| source.add: next snapshot | 535.5 -> 88.1 | 231.1 -> 20.1 | 793 -> 296 | 520 -> 149 | 21.85 -> 0 | 9.61 -> 2.01 | 2 857 -> 576 |

(`clones` rise for writes that copy a whole collection because each shard is now copied individually: 1 034 small `structuredClone` calls instead of one parse of 5.7 MB; the milliseconds are what matters, and they fell.)

| | before | after |
| --- | --- | --- |
| snapshot response | 8.81 MB (6.87 MB source text) | 1.96 MB (no source text) |
| cold first snapshot / its peak RSS | 984 ms / 323 MB | 625 ms / 231 MB |
| review actions per second, each followed by a poll | 1.3 | 6.7 |
| `lib/host.js` module load, fresh process | 617 ms | 487 ms |

| host memory (after a forced collection) | RSS MB | heap MB |
| --- | --- | --- |
| host started, no library loaded | 79.6 -> 83.4 | 16.7 -> 16 |
| idle, after the first snapshot | 277.5 -> 182.4 | 100.5 -> 57.8 |
| after 100 polls | 700.3 -> 274.9 | 102.5 -> 59.1 |
| after 200 review actions, each followed by a poll | 710.4 -> 296.9 | 103.1 -> 59.6 |
| after opening every page action and every deck | 714.2 -> 395.9 | 103.3 -> 59.9 |

| page action (host ms) | before -> after |
| --- | --- |
| wrongbook | 128.9 -> 11.6 |
| stats | 222.5 -> 39.8 |
| graph | 139.3 -> 13.8 |
| skeleton.list | 131.3 -> 2.4 |
| workflow.list | 139.7 -> 24.4 |
| coach.status | 110.4 -> 2.3 |
| source.list | 127.4 -> 12.2 |
| inbox | 119 -> 4.2 |
| materials.links.list | 86.5 -> 89.3 (not changed: it lives next to the reader) |

| 10 minutes of poll (2.5 s) + a review click every 10 s | before | after |
| --- | --- | --- |
| heap first -> last (MB) | 103.3 -> 103.2 | 59.5 -> 59.7 |
| heap slope (MB/h) | -0.1 | 0.4 |
| RSS first -> last (MB) | 703.2 -> 353.5 | 138.6 -> 147.3 |
| heap snapshot: total / strings / strings over 100 KB | 105.4 / 84.7 MB / 158 holding 40.7 MB | 61.8 / 40.8 MB / 40 holding 7 MB |

RSS rose 8.7 MB in the 10 minutes while the heap and external memory stayed flat; that is most likely allocator behaviour rather than a leak, but a loop longer than 10 minutes was not run to settle it.

Panel, paired runs on the same machine in quick succession (real library, 1440 px, "all courses"):

| page | DOM nodes | long tasks / ms | JS heap MB |
| --- | --- | --- | --- |
| library | 284 -> 284 | 0 / 0 -> 0 / 0 | 31 -> 13.2 |
| sources (all groups expanded) | 6 155 -> 6 155 | 3 / 830 -> 2 / 438 | 39.5 -> 21.7 |
| generate | 2 667 -> 1 415 | 5 / 1 631 -> 5 / 809 | 38.7 -> 17.6 |
| wrongbook | 2 728 -> 2 728 | 4 / 663 -> 3 / 261 | 38.1 -> 20.2 |
| exam | 617 -> 617 | 2 / 372 -> 2 / 205 | 33.4 -> 15.5 |
| dashboard | 1 061 -> 1 061 | 2 / 201 -> 1 / 65 | 34.7 -> 16.9 |
| skeleton | 582 -> 582 | 2 / 151 -> 1 / 66 | 34.7 -> 16.9 |
| workflows | 371 -> 371 | 2 / 129 -> 0 / 0 | 35.1 -> 17.3 |
| settings | 994 -> 1 005 | 3 / 283 -> 1 / 105 | 36.4 -> 18.5 |

| | before | after |
| --- | --- | --- |
| first render (navigation to enabled sidebar) | 3 211 ms | 1 396 ms |
| first snapshot | 6.37 M characters, parse 26.4 ms | 1.77 M characters, parse 4.3 ms |
| JS heap after the first render | 30.1 MB | 12.2 MB |
| main thread per changed poll | 213 ms | 64 ms |
| long tasks while polling a changing library | 4 | 0 |
| JS heap at the end of the session | 55.8 MB | 17.7 MB |

On a seeded 600-source library the 8 combinations of zh/en, dark/light and 1440/420 px open every page of the sidebar with 0 console errors and 0 page errors; a reader check (open a pasted source in the reader, see the text; the generate page counts characters from `chars`) passes in 4 of them.

## Budgets (`tests/perf-budget.test.mjs`)

The DSH workspace has a separate first-load check in `tests/workspace-closure-pages.test.mjs`. Opening the workspace loads each of its static JavaScript dependencies once. At the November 29 baseline (after minifying stylesheets) that closure was 3,528,869 esbuild bytes and 3,876,258 bytes of final DSH modules across 156 chunks. The final count includes the loader code added during packaging, before HTTP compression. The limits are 3,630,000 esbuild bytes, 3,980,000 final bytes and six sequential dependency waves. Optional page chunks enter the budget only when an import makes them part of the initial load. Run `node scripts/test.mjs tests/workspace-closure-pages.test.mjs` to print the bytes and waves for the current checkout.

Deterministic bounds on a seeded library (`scripts/qa/perf-seed.mjs`: 160 sources, 14 decks, 420 cards, 24 runs, 1 200 attempts), as ratios of the library's own size so they do not depend on the machine:

- a review click parses and copies <= 5% of the library, stringifies <= 10%, writes <= 2 shards;
- the snapshot after a click parses <= 10% and copies <= 35% of the library; building it again makes <= 1.5 `JSON.stringify` calls per card;
- an unchanged poll parses nothing and makes <= 8 `structuredClone` calls;
- the snapshot is <= 50% of the source text and <= 1 800 characters per source, ships no text outside case scenarios, and `source.get` returns the text;
- every page read copies <= 2x its answer plus 2% of the library;
- a write that copies a whole collection reads no shard file back;
- 300 click+poll cycles grow the heap <= 12 MB after a collection;
- course names are normalised once each; `yaml`, `pdf-lib` and `pdfjs-dist` are not imported statically anywhere in `lib/`;
- planning an unscoped daily round over 3 000 overdue cards (`planPath`, #881) builds the FSRS model once and evaluates `retrievabilityAt` once per due card (`<= 1.5` `Math.pow` calls per card).

The near-duplicate check of a draft (`draft.similar`, #890) has a budget of its own in `tests/draft-similar-890.test.mjs`: a 500-question draft against 3 000 published questions of its course (synthetic stems of 45 characters). Comparing every pair took 10.6 s; `similarStemPairs` (`lib/stem-similarity.js`) indexes each stem by its rarest bigrams (prefix filtering) and compares only the stems that share one, which took 67-72 ms on a Windows developer machine (up to 160 ms while other test runs shared it). The target is under 300 ms; the test's limit is 3 s, loose enough for a slow CI runner. The test also counts the exact comparisons (`stats.compared`): 50 of the 1.75 million pairs, so the index, not the machine, keeps it fast. A second fixture in the same file is the hard case: course-like English stems from five frames and 40 words of one subject, where almost every stem shares many bigrams with almost every other one. Prefix filtering alone compared 1.31 million of its 1.75 million pairs and took 1.0-1.2 s (1.1-1.6 s in the review of #909); a position filter (ppjoin: a shared prefix bigram at place p of one stem and q of the other leaves at most min(n - p, m - q) - 1 more) cut that to about 360 000 exact comparisons and 250-450 ms for the search alone, 300-600 ms for the whole `draft.similar` answer, and close to 1 s while other agents and test runs shared the machine. About 2 s while 81 test files ran in parallel. Its budget is under 1 s on an idle machine; the test's limit is 10 s, and its guard is the count of exact comparisons (under a third of the pairs). On top of that the draft page asks at most one question at a time per draft (plus one more for whatever changed meanwhile), not while a job is still changing the draft, and the backend reuses its last answer while the draft and the drafts, decks, sources and courses collections are the very same stored objects, so a running job does not make the search run again and again.

`tests/store-sharing.test.mjs`, `tests/runtime-view.test.mjs`, `tests/snapshot-share.test.mjs`, `tests/poll-schedule.test.mjs` and `tests/scroll-window-chunks.test.mjs` pin the mechanisms.

### CI stability rules for performance tests

CI runs the test suite in parallel (`--test-concurrency=4`) on shared 2-vCPU runners. A single-shot wall-clock `performance.now()` assertion is vulnerable to 3–15 ms OS scheduling preemptions and minor GC ticks that have nothing to do with production regressions. Every performance test in this repository follows four rules:

1. **Prefer deterministic work counters over timing.** Count exact work — `Probe` parse/stringify bytes, `structuredClone` calls, shard reads/writes, `Math.pow` calls, pair comparisons (`stats.compared`), cache-hit counts, or payload sizes (`tests/perf-budget.test.mjs`, `tests/perf-nfr-fast.test.mjs`). Deterministic bounds never flake under CI load.
2. **When timing is necessary, use `process.cpuUsage()` + warmup + multi-sample aggregation.** Never assert a single-shot `performance.now()` duration in parallel tests. Reuse `tests/helpers/perf-gate.mjs` (`assertCpuBudget`, `measureCpuBatched`) for root suites (and the matching helper in `packages/studyhub-tui/tests/` for TUI suites): warm up the JIT first, measure batched process CPU time (`(used.user + used.system) / 1000`), and assert the median across multiple batches (optionally paired with a relative scaling ratio or deterministic work counter). Sibling-worker preemption does not inflate `process.cpuUsage()`, and multi-sample aggregation filters out isolated GC ticks while still failing decisively on real algorithmic or cache regressions.
3. **Avoid real-clock boundary races and fixed-sleep coordination.** Snapshot/fingerprint tests that depend on minute or day buckets (`tests/pace-forecast.test.mjs`) must pin `Date` via `t.mock.timers.enable({ apis: ['Date'], now })` (explicitly testing both same-day minute rollovers and midnight transitions), and multi-step async workflows (`tests/coverage-run-exec.test.mjs`) must use deterministic `gate()` barriers and monotonic clock accounting (`workedMs` / `idleMs`) rather than `sleep(...)` races or arbitrary `-2ms` drift tolerances.
4. **Pair hardened timing gates with flake-reproduction tests.** Each hardened timing family carries a dedicated flake-repro test proving (a) the legacy wall-clock or race pattern flakes under injected jitter/boundary/lag, (b) the hardened gate stays green under that condition, and (c) a genuine regression still fails the gate.
5. **Isolate heavy TUI benchmarks in `[tier:bench]`.** Throughput and scale suites for `packages/studyhub-tui` (`packages/studyhub-tui/tests/perf-budget.test.mjs`, `packages/studyhub-tui/tests/scale-nfr.test.mjs`) run in the dedicated `[tier:bench]` tier at `concurrency=1`; lightweight timing guards that remain in `[tier:unit]` must follow rule 2.

## Long lists draw their rows in chunks (#900)

The sources page (each day group and the pinned group), the wrong book (each group) and a draft of more than 80 questions no longer draw every row when they open. A list draws its first chunk (120 rows; 80 questions for a draft, because a question is a fold with its whole editor inside) and one more chunk each time the end of what is drawn comes within a screen of the window (320 px: scrolling there, or focus moving into the last rows). It is the picker's helper (`windowRows`, `nearEnd` in `ui/components/ScrollWindow.jsx`) applied to a page that scrolls as a whole (`ChunkedRows`): no timer, rows are never removed, so the rows already drawn do not move when a chunk is appended. Folding a group away or changing the filter starts it from the first chunk again.

- What still covers every row: the counts in the headers, **Select current view** and **Archive selected**, the filters and the search, **Practise this group** and the batch buttons, publishing a draft. They read the data, not the drawn rows.
- What draws a row first: the material just imported, the anchors **Find a feature** looks for (`ui/tour/anchor.js` asks the lists before it looks), a question added to a draft, and **View details** on a draft (the details follow the last question, so every question is drawn before it scrolls). The jumps (the wrong book's group, the new import, **Find a feature**) scroll without animation via `scrollToAnchor` (`ui/tour/anchor.js`): a smooth scroll let the open groups it passed draw their next chunk and move the row it was going to (`tests/chunked-lists-browser.test.mjs` fails with the animation back), and when a jump lands within half a window below the end of an open list so that list appends a chunk and pushes the target down, `scrollToAnchor` re-checks after layout settles and scrolls instantly back onto the target (#930).
- Browser find-in-page cannot find a row that is not drawn yet; searching inside the app can.

`node scripts/qa/chunked-lists.mjs --rounds 5` builds the preview, writes the fixture (one day group of 1 001 materials and a 160-page book, 1 000 mistakes in two decks, a draft of 500 questions) and prints the DOM nodes of the first paint and the time from pressing the sidebar row (or the draft's row) to the first rows being on screen. Headless Chromium on the Windows development machine, five visits per page, two runs of each build; the times are the medians of a run, written run 1 / run 2 (they move by a few hundred milliseconds between runs, the node counts do not):

| list | DOM nodes, first paint | rows drawn | page switch, ms |
|---|---|---|---|
| sources, the day group open | 31 562 -> 4 080 | 1 005 -> 120 | 2 451 / 2 751 -> 42 / 393 |
| wrong book, the first group (500) opened | 10 461 -> 2 862 | 500 -> 120 | 686 / 741 -> 213 / 220 |
| draft, 500 questions | 23 833 -> 4 094 | 500 -> 80 | 573 / 592 -> 179 / 226 |

Not measured: a real library, a real DSH window, memory, and `scripts/qa/page-switch-perf.mjs` (the fixture above is the probe of these three lists). `tests/chunked-lists-browser.test.mjs` walks the same fixture and pins the behaviour; `tests/scroll-window-chunks.test.mjs` and `tests/anchor-reveal.test.mjs` pin the helpers.

## 10,000-card scale baseline (#2511)

Measured on 2026-12-09 with the panel source at `b7c60e580`, Windows 11 (Ryzen 9 7945HX), Node 22.22.3, headless Chromium 151.0.7922.34, 1440 × 900, Chinese dark theme. Seed 7 generates 600 sources, 40 runs and 2,500 attempts in both fixtures. The catalogue uses 20 decks of 500 cards; the stress case uses one 10,000-card deck. Both catalogue runs produced the same fixture counts.

    npm run build
    node scripts/qa/perf-browser.mjs --catalogue-only --cards 10000 --decks 20 --out output/perf/browser/2511-catalogue --json output/perf/browser/2511-catalogue/result.json
    node scripts/qa/perf-browser.mjs --catalogue-only --cards 10000 --decks 20 --out output/perf/browser/2511-catalogue-repeat --json output/perf/browser/2511-catalogue-repeat/result.json
    node scripts/qa/perf-baseline.mjs --library output/perf/browser/2511-catalogue-repeat/library --work output/perf/2511-host --polls 3 --actions 3 --json output/perf/2511-host.json

For the single-deck baseline, repeat `node scripts/qa/perf-browser.mjs --manage-only --out output/perf/browser/2511-before-1 --json output/perf/browser/2511-before-1/result.json` using output suffixes `1`, `2` and `3`. All output paths are generated benchmark data.

| Fixture/run | Cold sidebar ready | Manage first question | Drawn cards | DOM nodes | Heap after GC | Long tasks, total | Scroll callbacks/s | Worst frame gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 decks, 1 | 3,021 ms | 767 ms | 500 | 5,347 | 34.5 MiB | 2, 302 ms | 240 | 4 ms |
| 20 decks, 2 | 2,818 ms | 640 ms | 500 | 5,347 | 36.7 MiB | 2, 284 ms | 240 | 4 ms |
| 1 deck, 1 | 4,319 ms | 7,003 ms | 10,000 | 100,337 | 192.5 MiB | 7, 5,659 ms | 26 | 88 ms |
| 1 deck, 2 | 3,565 ms | 5,734 ms | 10,000 | 100,337 | 194.4 MiB | 6, 4,550 ms | 24 | 112 ms |
| 1 deck, 3 | 3,628 ms | 5,797 ms | 10,000 | 100,337 | 194.4 MiB | 6, 4,589 ms | 25 | 92 ms |

Manage time starts at navigation to the library and ends at its first visible question after opening the deck's menu. DOM and heap come from the same page after settling. The 600 px scroll takes about 600 ms. Callback rates are headless `requestAnimationFrame` observations. Catalogue course switches expose the new deck and hide the old one in 484–837 ms. The course-name search took 72–84 ms; Escape cleared it and restored the scoped rows. All runs recorded zero page and console errors.

For the 20-deck fixture, Server-Timing measured 1,173–1,221 ms in the first snapshot action, 6.6–7.6 ms serializing and 17.7–31.4 ms for the remainder of the HTTP round trip including client decoding and scheduling. The 1.58 MB snapshot took 3.6–4.2 ms to parse in the independent browser probe, followed by 171–194 ms through sidebar readiness, which includes delivery to the app, its own parse and applying/rendering the snapshot. The separate host Probe recorded 1,411.9 ms cold, 691 JSON parses, 19,635 JSON stringifies, 63 structured clones, 5 store loads, one manifest read and 686 shard reads.

The 10,000-card single-deck median attributed 3,949 ms to script and 4,589 ms to long tasks opening Manage. The cold snapshot still has separate host cost, so optimize Manage first by drawing one existing 120-row chunk at entry and appending as the learner scrolls or tabs. Measure the same 10,000-card fixture after the change. The deterministic budget is 120 initial rows; the measured comparison reports DOM, heap and scroll without pinning wall-clock limits to one device.

### Manage chunking with matched 10,000-card libraries

Build the changed panel and rerun each baseline library copy under the same conditions. This command reproduces the first pair. Repeat for 2 and 3 with the matching input directory and an independent output path.

    npm run build
    node scripts/qa/perf-browser.mjs --manage-only --library output/perf/browser/2511-before-1/library --out output/perf/browser/2511-final-after-1 --json output/perf/browser/2511-final-after-1/result.json

| Metric | Before median | After median | After runs |
| --- | ---: | ---: | --- |
| Cold sidebar ready | 3,628 ms | 3,670 ms | 3,670 / 3,704 / 3,544 ms |
| Manage first question | 5,797 ms | 725 ms | 763 / 725 / 717 ms |
| Drawn cards | 10,000 | 120 | 120 in all three |
| DOM nodes | 100,337 | 1,538 | 1,538 in all three |
| Heap after GC | 194.4 MiB | 41.0 MiB | 41.0 MiB in all three |
| Long tasks, total | 6, 4,589 ms | 2, 163 ms | 2, 173 / 159 / 163 ms |
| Scroll callbacks/s | 25 | 240 | 240 in all three |
| Worst frame gap | 92 ms | 4 ms | 4 ms in all three |

This reuses `ChunkedRows` from the Sources, Wrong Book and Draft pages. Manage draws the first 120 cards and appends the next chunk as the learner scrolls or tabs. Previously drawn rows stay in place. Search, status, part and deck changes start from the first chunk. The entire list can eventually be drawn if a learner reaches its end. The measured improvement is in opening and early scrolling of Manage. A different cold-start target would need a separate snapshot change. Reverting the Manage chunking commit restores the previous render path without changing stored records.

The browser regression opens a seeded 252-card deck at 1440 px in Chinese dark mode and 420 px in English light mode. It verifies order against the saved deck across the first chunk boundary, focus on the same action across append and suspend, the correct paused result, focus returning to Search after that row is removed by the filter, empty search and clear, persisted deck sorting, opening the edit draft, and entering practice through the library. The test runs in the slow browser suite.

    node --test tests/manage-scale-browser.test.mjs
    node --test tests/manage-scale.test.mjs tests/perf-seed-scale.test.mjs tests/w4-perf-scale.test.mjs tests/perf-nfr-fast.test.mjs tests/slow-tests-list.test.mjs

Both browser layouts and all nine local checks passed. In the negative control, setting the chunk size to infinity caused the render test to report 10,000 rows against the 120-row budget. Restoring the chunk passed again; the standalone NFR and Manage test command completed together in 1.30 s.

### Current build and deep scrolling

At `632aa4ad3d42563bf58f1141d0fae899d2ac4de8`, Chromium 151.0.7922.34 on the same Windows machine and viewport still drew 120 cards at entry. Three single-deck runs reached the first Manage question in 734–768 ms, with 1,538 DOM nodes and 41.3 MiB of heap after GC. Two 20-deck runs repeated the same fixture counts and reached Manage in 468–474 ms. Cold sidebar readiness took 3,155–3,335 ms for the single deck. Its first snapshot consumed 1,584–1,664 ms on the host and 3.3–3.4 ms in serialization. Opening Manage and building the cold snapshot have separate costs.

The optional depth probe uses the same 10,000-card deck and repeatedly scrolls the current end marker into view. It records growth after the ordinary 600 px sample. The elapsed time includes the automation and measurement steps. The DOM and heap samples show the accumulated cost of keeping the drawn rows. The [raw run](evidence/2026-12-10-manage-depth-windows.json) used a byte-identical copy of the seeded library. The runner labels all copied inputs as real libraries, including synthetic copies.

    npm run build
    node scripts/qa/perf-browser.mjs --manage-only --manage-depth --out output/perf/browser/2511-depth --json output/perf/browser/2511-depth/result.json

| Drawn cards | DOM nodes | Heap after GC |
| ---: | ---: | ---: |
| 120 | 1,538 | 41.3 MiB |
| 1,200 | 12,338 | 65.2 MiB |
| 3,000 | 30,338 | 86.5 MiB |
| 6,000 | 60,338 | 137.7 MiB |
| 10,000 | 100,337 | 205.4 MiB |

The accelerated run recorded 151 long tasks and a longest task of 937 ms. In a separate wheel-input check, the first three chunk appends moved the prior boundary row by less than 0.01 px within the scroll content. Keyboard focus stayed on the previous action during append, and the next Tab entered the new row. An exact search found the final card and suspending it with the keyboard persisted the change while retaining the search.

This baseline preserved the 120-row entry budget and showed that deep traversal could reach the same DOM size as eager rendering. Deep browsing motivated the bounded window comparison below. Cold startup remains a separate host snapshot measurement.

### Fixed-page comparison in an isolated preview

At `95aeb688454aa64946393f0a9fda668ed5580a2b`, two paired production-mode Chromium previews opened byte-identical copies of the synthetic 10,000-card deck. The temporary pagination variant rendered the same Manage cards and actions, 120 per page, with Previous, Next and Last controls. The standard build used progressive append. Both ran in English at 1440 × 900, with a separate functional pass at 420 px. The [measurements](evidence/2026-12-10-manage-pagination-windows.json) use Node 22.22.3 and Chromium 151.0.7922.34 on Windows.

| Desktop metric | Progressive append | Fixed pagination |
| --- | ---: | ---: |
| First question after Manage navigation | 662–782 ms | 917–1,043 ms |
| DOM nodes on a full initial page | 1,538 | 1,542 |
| DOM nodes at the end | 100,337 | 742 |
| Heap at the end after GC | 137.2 MiB | 33.0 MiB |
| Accelerated traversal across all 84 ranges | 36.5–37.0 s | 4.4–5.6 s |
| Long tasks during accelerated traversal | 112–114 | 0 |

The last page contained 40 cards. The traversal uses different controls and includes automation and measurement time. It characterizes rendering growth during sequential access. Opening the last page directly took 44 ms in both desktop trials and 28 ms at 420 px. Full traversal was measured at 1440 px.

Both builds found the final card through the same exact search, persisted pause and resume, returned focus to Search when the row left the paused filter, and opened the draft editor and practice. With append, the old row kept keyboard focus and the next Tab entered the appended rows. With pagination, the pager kept focus and Tab entered the new page. Returning to the prior page recovered its order. The paged prototype replaces the visible rows on navigation, so restoring a previously focused card on return would need its own interaction test.

The comparison supports fixed pages as an option for repeated deep browsing. The experiment identified page position, focus restoration, touch and screen readers as follow-up work. A scrolling window needs height measurements for variable Markdown rows and a tested keyboard focus policy. The full host snapshot cost remains a separate problem.

For a detached replay, set `$repo` to a checkout containing the baseline Git object, `$modules` to an existing dependency directory matching its lockfile and `$patch` to the absolute path of the [pagination patch](evidence/2511-manage-fixed-pages.patch). In PowerShell 7, create a fresh scratch source tree and build the original preview.

```powershell
$scratch = New-Item -ItemType Directory (Join-Path $env:TEMP ("studyhub-manage-" + [guid]::NewGuid()))
$archive = Join-Path $scratch.FullName 'source.tar'
git -C $repo archive -o $archive 95aeb688454aa64946393f0a9fda668ed5580a2b
$source = New-Item -ItemType Directory (Join-Path $scratch.FullName 'source')
tar.exe -xf $archive -C $source.FullName
New-Item -ItemType Junction (Join-Path $source.FullName 'node_modules') -Target $modules
Set-Location $source.FullName
$env:STUDY_BUILD_CACHE = '0'
$env:STUDY_QA_REQUIRE_BROWSER = '1'
node --input-type=module -e 'import {buildPreview} from "./scripts/build.mjs"; await buildPreview({production:true});'
node --import ./scripts/qa/test-preload.mjs scripts/qa/perf-browser.mjs --manage-only --manage-depth --seed 600 --lang en --theme light --width 1440 --out (Join-Path $scratch.FullName 'append-results')
```

The stock probe drives the append sentinel and clears its results directory on startup, so use a fresh output subdirectory. To check fixed pages, apply the patch in that same scratch tree, rebuild and launch the fake-model preview with a separate, matching synthetic library.

```powershell
git apply --unidiff-zero --check $patch
git apply --unidiff-zero $patch
node --input-type=module -e 'import {buildPreview} from "./scripts/build.mjs"; await buildPreview({production:true});'
node --import ./scripts/qa/test-preload.mjs --input-type=module -e 'import {join} from "node:path"; import {seedLibrary} from "./scripts/qa/perf-seed.mjs"; import {createPreviewServer} from "./scripts/preview-server.mjs"; import {createFakeModel} from "./scripts/fake-model.mjs"; const home = process.argv[1], libraryRoot = join(home, "library"); await seedLibrary(libraryRoot,{sources:600,decks:1,cards:10000}); const server = await createPreviewServer({home,libraryRoot,port:0,model:createFakeModel({latencyMs:0})}); console.log(server.url);' (Join-Path $scratch.FullName 'paged')
```

Open Manage in English and measure DOM size at pages 1, 10, 25, 50 and 84. Use Next for sequential traversal. Then return to page 1 and use Last for the direct jump. Check that Tab moves from the focused pager into the current page, then search for the last card, pause and resume it, and open the deck editor and Practice. The paired timings above use browser automation on both variants, so manual timings depend on the observer.

### Bounded Manage scrolling for large lists

On 2026-12-09 UTC, Windows Chromium 151.0.7922.34 ran the same synthetic 10,000-card library from the earlier Manage checks against base `328e636b6` and the production window. Each run copied the library before launch. The depth measurement scrolled the current chunk boundary into view at 1440 × 900. The two baseline runs preceded the two production window runs. A separate alternating prototype probe decomposed opening time around the `deck.get` response. [Raw measurements](evidence/2026-12-09-manage-window-windows.json)

| Metric | Progressive append | Bounded window |
| --- | ---: | ---: |
| First Manage question | 682–836 ms | 650–805 ms |
| Drawn cards at entry | 120 | 120 |
| DOM nodes around card 6,000 | 60,338 | 2,742 |
| Heap after GC around card 6,000 | 95.8–95.9 MiB | 35.9–36.0 MiB |
| DOM nodes at the end | 100,337 | 1,941 |
| Accelerated deep traversal | 39.25–46.98 s | 4.94–5.01 s |
| Long tasks during traversal | 107–114 | 0 |

Manage keeps progressive append below 1,200 matches. At or above that count it draws a 120-card first window, keeps visited chunk heights for scrolling, and draws additional chunks near the viewport. Filtering still searches the full deck. A pointer can scroll far while the keyboard has focus on an earlier card. At 150% interface size, the browser checks Tab across the chunks, entry from Search, reverse entry from a notice, and exit from both ends. The layout check also preserves the visible row when a connected workspace is hidden and shown. A separate mixed-height resize from 1,440 px to 420 px and back shifted the first visible card by eight positions within its chunk. The same resize held its row in the progressive baseline. In a 420 px Chromium touch context, the same first-row and cross-boundary taps persisted the selected card on both versions. On leaving Manage through Library and reopening the deck, both versions opened at the top with Search cleared. Returning to a saved row across that navigation and testing an external screen reader remain open.

Build the production preview with `node --input-type=module -e "import { buildPreview } from './scripts/build.mjs'; await buildPreview({production:true})"`. Run `node scripts/qa/perf-browser.mjs --manage-only --manage-depth --lang en --theme light --width 1440 --out <fresh-scratch-directory>`. Add `--library <seeded-library-copy>` to compare the same saved fixture in two checkouts. The depth report distinguishes the number of cards reached from the number drawn at that moment. Run `node --test tests/manage-scale.test.mjs tests/manage-scale-browser.test.mjs` to check the entry budget, stock small-list path and keyboard boundary. Reverting the window change restores progressive rendering. These measurements cover Manage and leave the separate cold host snapshot target open.

### Fixed pagination in Manage

The comparison and scrolling-window results above are historical and do not measure the shipped behavior of this change. Manage uses fixed pagination for decks with at least 1,200 questions (before filtering), with at most 120 rendered questions per page. Smaller decks retain progressive append. Search and filters operate on the entire deck or selected part, not the visible page. Changing the search, status or part returns to the first page. Returning from the deck's draft restores the saved filters and page and focuses Edit deck.

Use the production preview build and the `--manage-only --manage-depth` command above to measure the fixed-page path. The current harness advances via Next and reports how many cards it has visited separately from how many are rendered. Use a fresh output directory; the harness clears it at startup. Run the focused Manage tests above for row count, full-deck search, keyboard paging, emulated touch and draft return. Screen-reader behavior on a real device and the cold host snapshot budget are separate checks.

One local Windows run of the fixed-page implementation, based on `089ce4631`, used the synthetic 10,000-card deck in Chromium at 1440 px (English, light). The depth probe visited all 84 pages in 8,703 ms, including automation and measurement. It drew 120 cards at every sampled full page and 40 on the last page; the corresponding total DOM counts were 1,545 and 745. It recorded 60 long tasks (worst 98 ms) and no page or console errors. This is a single current-path run, not a paired speed comparison with either historical variant.

### Cold first snapshot with unmatched citations

The default 10,000-card seed creates synthetic quoted text independently of the cited material. In seed 7 with 20 decks and 600 sources, none of the 10,000 quotes matched verbatim. Of those citations, 9,930 point to sources with one section. In the CPU profile of the first full snapshot, document coverage took 646–751 ms, mostly in approximate quote lookup. This measures a library with many unmatched citations. A separate control used the same seed and source text, consumed the same random draws and used the first twelve words of each source as the citation. The seed recomputed the review fingerprints from those cards.

The coverage calculation now skips approximate lookup for a card that cites a source with exactly one section and that section is a leaf. That citation already credits the leaf without an offset. Multi-section and nested sources still use the location, as do failed plan targets. The earlier coverage memoization applies after this first calculation. The following independent fresh-process Windows preview runs used the full snapshot, alternating baseline, changed, changed, baseline. The same fixture was copied for every process. [Raw Windows measurements](evidence/2026-12-10-cold-snapshot-citations-windows.json).

| Quote fixture | First snapshot on the host before | First snapshot on the host after |
| --- | ---: | ---: |
| Default seed, 0 of 10,000 verbatim | 1,395–1,590 ms | 909–1,007 ms |
| Exact excerpt control, 10,000 of 10,000 verbatim | 662–673 ms | 666–682 ms |

For each fixture the full response bytes and the library manifest matched across all four runs. The coverage checks exercise multiple sections, nested headings, older document revisions, merged recordings and failed plan targets. The one-section regression counts source text reads. Removing the lookup guard makes that test fail on its second read.

Four Chromium 158 production preview runs used the default seed and the same browser build for both host variants. The sidebar became interactive in 2,615–2,692 ms before and 2,293–2,465 ms after. The HTTP snapshot's host action took 1,317–1,347 ms before and 909–1,014 ms after, measured independently of serialization. All four runs drew 120 Manage cards at entry and had zero page or console errors. The measured cold host action still took more than 300 ms.

Build the production preview with `node --input-type=module -e "import { buildPreview } from './scripts/build.mjs'; await buildPreview({production:true})"`. For the default fixture, run `node scripts/qa/perf-browser.mjs --catalogue-only --cards 10000 --decks 20 --out <fresh-scratch-directory>` on the baseline and changed checkout. Pass `--library <seeded-library-copy>` to replay the same files. Keep the first snapshot's host and serialization timings separate from sidebar readiness. Use `node --test tests/coverage.test.mjs tests/coverage-state.test.mjs tests/coverage-topup.test.mjs` for the coverage regression tests.

## Production host startup bundle (#2512-C)

Run `node --test tests/bundle-heavy-deps-budget.test.mjs tests/client-bundle.test.mjs`. The guard uses the production DSH host build, follows static ES module edges from the host entry and workspace, and sums the level-9 gzip size of each individual chunk. The combined total counts shared chunks once.

| Startup path | Unique chunks | Measured gzip bytes | Budget |
| --- | ---: | ---: | ---: |
| Host entry | 2 | 8,479 | 10 KiB |
| Host entry and workspace | 126 | 511,642 | 525 KiB |

Measured at `f59f0a396877013bb75063f2ed69a6cf510f705b` on Windows with Node 22.22.3. Both static closures exclude PDF.js, KaTeX and CodeMirror. Reachable dynamic imports still lead to PDF preview, formula rendering and the Markdown editor, whose own closures include the corresponding modules. A temporary static import of PDF.js from the workspace made the production-bundle test fail on that package input. Restoring the source returned all 11 bundle and entry checks to green.

## Formula PDF reader (#2512-A/B/D)

Measured on 2026-12-09 at `f59f0a396877013bb75063f2ed69a6cf510f705b`, Windows 11, AMD Ryzen 9 7945HX, Node 22.22.3 and headless Chromium 151.0.7922.34. The browser runs at 1440 × 900 and 420 × 900, device scale 1, Chinese UI and light theme.

The deterministic fixture writes 20-, 100- and 200-page PDFs with 10 separate TeX formulas printed on every page. The test also checks a 20-formula variant and verifies rendered PDF text on three pages of each fixture, plus the saved checksums. These equations are text drawn by PDF.js in the original PDF view. The converted reading view's formula rendering is a separate path.

    npm run build
    node scripts/qa/formula-pdf-fixture.mjs output/formula-fixture
    node scripts/qa/perf-reader.mjs --rounds 2 --trace --out output/perf/reader-2512
    node scripts/qa/perf-reader.mjs --rounds 1 --width 420 --out output/perf/reader-2512-narrow
    node --test tests/formula-pdf-fixture.test.mjs

Every run opens the real imported PDF through the Sources page in a fresh browser context. The first-render clock starts before selecting Original PDF and stops when page 1 has a visible canvas and its identifying text layer. At 200% the probe jumps to the final page using the page number control, verifies the printed equations, scrolls within the final page viewport for 600 ms and returns to page 1 at the same zoom in the same view. The jump and cache-return clocks run from committing the page number to the new canvas and text layer. Generated PDFs, screenshots, full samples and the separate traced run are under the output directories above.

| Width (px) | PDF pages | Run | First page (ms) | Final page (ms) | Cached return (ms) | Peak page JS heap (MiB) | Tasks >200 ms | Scroll callbacks/s | Worst gap (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1440 | 20 | 1 | 435.2 | 201.6 | 47.2 | 43.8 | 0 | 240 | 4.3 |
| 1440 | 20 | 2 | 525.7 | 197.9 | 49.8 | 43.8 | 0 | 240 | 4.3 |
| 1440 | 100 | 1 | 500.6 | 202.8 | 61.9 | 45.2 | 0 | 240 | 4.3 |
| 1440 | 100 | 2 | 493.2 | 205.8 | 57.4 | 45.3 | 0 | 240 | 4.4 |
| 1440 | 200 | 1 | 461.6 | 203.2 | 57.9 | 44 | 0 | 240 | 4.3 |
| 1440 | 200 | 2 | 500 | 193.5 | 44.8 | 43 | 0 | 240 | 4.3 |
| 420 | 20 | 1 | 809.8 | 192.6 | 32.1 | 41.3 | 0 | 238.3 | 8.3 |
| 420 | 100 | 1 | 356.5 | 191.7 | 37.8 | 37.4 | 0 | 238.4 | 10.1 |
| 420 | 200 | 1 | 412.1 | 191.1 | 38.8 | 40.8 | 0 | 240 | 4.3 |

CDP samples page V8 used heap approximately every 50 ms. This metric omits PDF worker heap, browser process RSS and canvas/GPU allocations. Long tasks come from the page's PerformanceObserver. Scroll cadence reports headless requestAnimationFrame callbacks, with the narrow viewport's available scroll travel capped by the page height.

The separate trace `trace-200p-run-3.json` recorded a 197.7 ms final-page jump. It shows the 160 ms coalescing timer installed 24.7 ms after the jump began, firing at 186.4 ms. The largest instrumented main-thread event during the jump was a 20.8 ms keydown dispatch. The cached return took 47.5 ms. All nine untraced samples had zero tasks over 200 ms and completed the 200% scroll and warm return. The native reader meets that task target on these fixtures. The result provides no basis for changing the formula queue. Scanned and image-heavy originals, browser RSS and low-spec hardware remain outside this run.

The existing browser checks for native PDF page turns and converted formula scrolling passed together (five test cases). The native regression jumped to page 180 in 229 ms at 1440 px and 206 ms at 420 px and verified zoom and reading position on the same view. The converted chapter rendered 200 formulas in its separate path, passed citation, copy and find checks, and reported no long tasks during its 20 measured scroll steps at either width. That test reported host lookup and temporary-library teardown messages separately from its render assertions.

    node --test --test-concurrency=1 tests/reader-pdf-view-browser.test.mjs tests/reader-formula-scroll-browser.test.mjs

### Main rerun and Chromium working set

On 2026-12-09, a second run at main commit `c1ace28150a3d5b75e929b825430a486f6f04370` used Windows 11, Ryzen 9 7945HX, Node 22.22.3 and headless Chromium 151.0.7922.34. It used the same fixtures and the Chinese light-theme reader at device scale 1. The standard probe writes a separate trace.

    npm run build
    node scripts/qa/perf-reader.mjs --rounds 3 --width 1440 --trace --out output/perf/reader-2512-main

All nine standard samples across 20, 100 and 200 pages had zero main-thread tasks over 200 ms. The 200-page samples painted page 1 in 528.8–570.7 ms, reached page 200 in 199.5–202.7 ms, returned to the cached first page in 42.3–43.6 ms and peaked at 44.1–44.5 MiB of page V8 heap. The output directory contains `result.json`, screenshots and the separate trace.

A diagnostic run repeated the same journey twice per page count and viewport. It sampled Chromium's process list through CDP `SystemInfo.getProcessInfo` and read each process's Windows working set with psutil 7.0.0. The 200-page journeys had 12–15 working-set samples per run, with observed median sample intervals of 112–128 ms. Each row below gives the range of the two per-run peaks.

| 200-page viewport | Sum of Chromium working sets (MiB) | Largest renderer working set (MiB) | Page V8 heap (MiB) | Tasks over 200 ms |
| --- | ---: | ---: | ---: | --- |
| 1440 × 900 | 624.1–672.1 | 275.3–277.9 | 44.2–47.2 | One per run, 214 and 230 ms |
| 420 × 900 | 597.1–601.1 | 268.5–271.6 | 40.2–41.3 | Zero in both runs |

The process sum includes browser, renderer, GPU and utility process working sets and can count shared resident pages more than once. The PDF worker's heap, canvas allocations and GPU device memory remain outside the breakdown. The two wide-screen tasks appeared only during the additionally instrumented runs. The measurements leave their cause open. The working-set figures characterize this fixture on this machine. Memory on lower-spec hardware and with scanned or image-heavy originals still needs measurement.

## Switches and contracts

- `STUDY_STORE_PRIVATE=1` turns the shared parsed shards off: every transaction parses private copies, as in 2.4.0. `STUDY_STORE_FREEZE=1` still deep-freezes the whole cached state for tests.
- A collection or record that `Store.read()` returns, or that `storagePort.view()` hands a handler, is **frozen**: writing to it throws (inside a transaction: `A read-only state field was changed in <api>.<operation>`). `read()` on a context's state port is still a private, writable copy. Code that only looks should use `view()`.
- `references/library-schema.md` and the on-disk format are unchanged, and so are the snapshot's `fingerprint` semantics. The snapshot's `sources[]` carry `chars` and `excerpt` instead of `text` (the agents' compact snapshot already did); the reader fetches text through `materials.document.get`.
- Since #886 the fingerprint no longer moves with a running job's progress, usage, calls or output: only with its structure (`lib/job-structure.js`). A caller that polls the snapshot with `since` and shows job progress must also read `job.live.list` while a job is active, as the panel does (`ui/app/use-library-connection.js`); a job that is not active is in the fingerprint whole, as before. `job.live.list` is the panel's: the main chat is refused it (`lib/assistant-boundary.js`) and keeps `job.status`.

## Not done, and why

- Real DSH transport and the owner's machine: the host measured here is the preview host (same handler, same runtime, fake model); DSH's RPC serialisation and the owner's RAM were not measured.
- `materials.document.get` and `materials.links.list` (reader open, ~90 ms) still copy the sources and documents they read; they sit beside the reader and outline code being changed elsewhere.
- `mineru.local.status` took 8.6-10.3 s on this Windows machine when Settings opened (probing a local MinerU install). It is MinerU code being changed elsewhere and was only observed.
- `review.answer` still copies and rewrites every deck (a `decks: 'all'` hint): ~0.9 MB parsed, ~100 ms. A precise hint (the answered deck plus its prerequisite decks) would cut it; the click is already 1.7x faster and its snapshot 5.6x.
- Client bundle (`npm run build`: 3.45 MB in 27 files; `client.workspace` 1.0 MB, KaTeX 628 KB, the English dictionary 563 KB load at start): KaTeX and the dictionary are candidates for lazy loading but sit in the reader and i18n code. The preview's `dist/app.js` is 6.7 MB unminified.
- `content-visibility: auto` on source rows was first rejected (its paint containment would clip the row's "more" menu and the new-import glow) and is on since 2026-11-18: the glow is gone, and the containment is lifted while the pointer or the focus is in a row and while its menu is open (`ui/sources.css`, `source-doc--menu`). See "Page switches, 2026-11-18" below.
- A second hour-long growth run: the 10-minute loops show a flat heap, not a proof for a day.

## UI smoothness: how to measure it (2.5.5)

- `node scripts/qa/ui-motion.mjs --production` records frame times (requestAnimationFrame deltas), long tasks and the share of frames over 24 ms for the everyday interactions on a seeded heavy library (`--sources 300` by default): opening each page, going through a review (flip, next), opening the reader, scrolling the **Sources** list. With `--production` the harness builds the bundle it serves with React's production build (the development build validates every prop and is several times slower: never judge speed on it); the repository's `dist/` is left alone. Until 2026-11-18 the flag rebuilt `dist/` that way and then measured the harness's own development bundle, so numbers recorded with it before that date are development-build numbers.
- `node scripts/qa/ui-profile.mjs --page generate --production` is the companion: a CPU profile of a few visits to one page, printed as the functions with the most self time (says WHY, where ui-motion says WHICH). Its production bundle keeps its names (`--readable true`, the default here; `page-switch-perf.mjs` takes the same flag to name the code behind a forced layout).
- Headless Chromium has no GPU compositor, so absolute numbers are pessimistic and noisy (a few ms either way); compare before and after on the same machine.
- 2.5.5, production build, 300 materials, three visits per page: long tasks while opening Create deck 4 (259 ms) before and 1 (85 ms) after the page entrance became one animated block instead of a staggered layer per block; Sources 1 (59 ms) before, 0 after; review flip/next, reader open and list scroll showed no long tasks before or after.

### Page switches, 2026-11-18

`node scripts/qa/page-switch-perf.mjs --widths 1440 --rounds 3 --production true --sources 300 --trace true`, one run before and one after on the same machine (headless Chromium, 21 switches over 7 pages):

| | before | after |
|---|---|---|
| long tasks | 16, 1948 ms | 13, 996 ms |
| worst frame entering Sources | 208 ms | 125 ms |
| worst frame entering Create deck | 325 ms | 167 ms |
| script time | 2814 ms | 2221 ms |
| forced layout (trace) | 1270 ms | 340 ms |
| press to next frame, median | 15.7 ms | 12.0 ms |

What changed:

- Sources rows far from the window are not laid out (`content-visibility: auto`). One layout of the 38 drawn rows was 82-88 ms of the 136-150 ms task that opens the page; it is 12-16 ms now, and the rows on screen are styled in a second, shorter task.
- A segmented control measured its items after writing the thumb's size (four layouts per placement), and did so in every render. It reads first, and with a resize observer only a newly chosen item is placed during the commit.
- The sidebar highlight read `offsetTop` in a layout effect on every page change, and the number on Sources was counted in every render of the sidebar. The observer measures the highlight now, and the count is once per snapshot.

What this did not change: moving a forced layout out of an effect only helps where it removes a layout. A new page needs one layout whoever asks for it first, so after the first fix the same 80-120 ms showed up under the next reader (`use-narrow`, then the auto-height of the focus box). The long tasks that remain on these two pages are that one layout plus 40-58 ms of React rendering.

Not measured: a real DSH window, a real library, 420 px (the script's sidebar locator is stale at that width), and run-to-run spread (single runs; three earlier runs during the work agreed on the direction).

## Component overhaul and A/B verification (`v5.2.1` -> `feat/v521-component-overhaul`)

The `feat/v521-component-overhaul` branch layers backend, algorithm, storage and UI optimizations on top of the 2.4.0 foundation, alongside a `< 2 s` fast NFR gate that runs on every `npm run test:fast`.

### Architectural changes

| Area | Change |
| --- | --- |
| Citation locator (`lib/quote-locate.js`) | Bounded LRU cache (`INDEX_CACHE_MAX_ENTRIES = 800`, `INDEX_CACHE_MAX_CHARS = 8_000_000`) storing compact `Int32Array` / `Uint8Array` UTF-16 offset maps and a per-text approximate-match cache (up to 256 queries) so repeated snapshot rebuilds reuse normalized indices in O(1). |
| FSRS-6 hot loop (`lib/sm2.js`) | Adopted `ts-fsrs` in runtime `dependencies` and hoisted `computeDecayFactor` out of the `retrievabilityAt` hot loop so planning 3,000 overdue cards calls `Math.pow` once per card (`<= 1.1x`). |
| Sharded store (`lib/store.js`, `lib/atomic-json.js`) | Reuses unmodified items and whole collections in O(1) when they remain the exact deep-frozen shared reference (`itemRefs` / `wholeRefs`), and writes shards and manifests with `fsync` (`sync: true`) before atomic rename to prevent zero-filled corrupt shards on sudden power loss. |
| Large PDF reader (`materials.document.range`, `ui/document-preview/peek/paged-renderer.js`) | Primary pdf.js `PDFDataRangeTransport` streaming 64 KB aligned byte-range blocks with a 32-block (~2 MB) LRU cache, in-flight deduplication and worker-safe buffer copies, eliminating full-file loads and false slow-page timeouts on oversized referenced PDFs (`materials.document.pages` remains as fallback). |
| Workbench store & Sources rows (`ui/app/store.js`, `ui/Sources.jsx`) | Fine-grained per-`<App>` Zustand store (`useAppSelector` / `useAppSlice`) with synchronous `stageSlices` during render and `useLayoutEffect` `flushPending` (eliminating stale `data: null` boot renders without mid-render subscriber notifications). `DocumentRow` receives pre-derived `companionTarget` from its parent with zero `AppContext` subscription. |
| Board drag-and-drop (`ui/Board.jsx`) | Migrated to `@atlaskit/pragmatic-drag-and-drop`; caches each target card's vertical midpoint once on `dragEnter`, eliminating 60–120 Hz `getBoundingClientRect()` reflow loops during dragging. |
| WrongBook loading (`ui/WrongBook.jsx`) | Replaced serial chunk waterfalls and N+1 detail bursts with bounded-concurrency `fetchWrongBookPage` (concurrency 4) and a concurrency-limited, LRU-cached `wrongbook.detail` loader (cache limit 200). |
| Term marking (`ui/review/use-term-marking.js`, `ui/review/term-marking-dom.js`) | Collects active, seen-unknown and candidate term highlights in a single DOM `TreeWalker` scan instead of repeated full-subtree traversals. |
| Interaction sound assets (`ui/sound-effects.js`, `ui/sound-effects-assets.js`) | Moved ~40 KB of pre-baked studio MP3 base64 assets behind dynamic `import('./sound-effects-assets.js')` loaded on first playback, keeping startup bundles lean when sound is off. |
| Fast NFR gate (`tests/perf-nfr-fast.test.mjs`) | Kept outside `tests/slow-tests.json` so `npm run test:fast` runs it every time (`< 2 s`), pinning hoisted `computeDecayFactor`, `createLocator` LRU reuse and synchronous `useAppStore` boot staging. |

### Host A/B comparison (`perf-baseline.mjs --seed 600`)

Measured on the same machine (Node v22.22.3, win32) against the same synthetic library (`--seed 600`: 600 sources / 2.24 M chars / 30 decks / 1,200 cards / 2,500 attempts), comparing clean `v5.2.1` (`5d68932f`) against `feat/v521-component-overhaul` (`24a31763`):

| Metric | `v5.2.1` (`5d68932f`) | `feat/v521-component-overhaul` (`24a31763`) | Delta |
| --- | --- | --- | --- |
| Throughput (review actions with a poll each) | 1.9 / s | **2.5 / s** | **+31.6%** |
| `review.reveal: next snapshot` loop block | 281.5 ms | **245.5 ms** | **-12.8%** |
| `review.answer: next snapshot` loop block | 254.4 ms | **203.4 ms** | **-20.0%** |
| `review.move: next snapshot` loop block | 243.5 ms | **200.8 ms** | **-17.5%** |
| `card.flag: next snapshot` loop block | 227.3 ms | **194.1 ms** | **-14.6%** |
| `source.add (2 KB): next snapshot` loop block | 249.3 ms | **190.8 ms** | **-23.5%** |
| RSS after 200 review actions (post forced GC) | 241.2 MB | **197.6 MB** | **-43.6 MB (-18.1%)** |
| RSS after opening every page & deck (post forced GC) | 244.3 MB | **199.4 MB** | **-44.9 MB (-18.4%)** |

**Write-durability trade-off:** single disk-writing actions increased by ~19–36 ms (`review.reveal` 24.0 -> 43.4 ms, `review.answer` 64.1 -> 100.9 ms, `card.flag` 36.8 -> 63.0 ms). This is an explicit durability trade-off from adding `fsync` (`sync: true`) to `lib/store.js` commits so committed shards and manifests are flushed to disk before rename and cannot corrupt into zero-filled files on power loss. Net end-to-end review throughput still rose +31.6% because post-write snapshots and GC pressure dropped.

### Chromium production page-switch benchmark (`page-switch-perf.mjs`)

Run on `feat/v521-component-overhaul` (`24a31763`) with `node scripts/qa/page-switch-perf.mjs --widths 1440 --rounds 2 --sources 300 --production true` (headless Chromium, 7 pages, 3,401 frames):

- **Summary:** `pressP50 = 8.3 ms`, `pressWorst = 16.2 ms`, `janky = 0%`, `bigRestyles = 0`, `longTasks = 3 (198 ms)`, `pageErrors = 0`, `consoleErrors = 0`, `apiErrors = 0`.

| Target | `press -> frame` p50 | `press -> frame` worst |
| --- | --- | --- |
| `sources` | 10.1 ms | 11.6 ms |
| `generate` | 15.3 ms | 16.2 ms |
| `wrongbook` | 8.3 ms | 12.6 ms |
| `exam` | 8.3 ms | 12.2 ms |
| `dashboard` | 9.3 ms | 11.6 ms |
| `tasks` | 4.7 ms | 8.3 ms |
| `book` | 7.1 ms | 10.7 ms |
| `open+close 更多` | 3.1 ms | 4.2 ms |
