# Pipeline telemetry

This work records the field contract, local archive behavior, opt-in generation integration and offline aggregation for issue #2518. The report reuses the StudyHub token accounting fields. The real cache comparison remains a separate acceptance step.

## Enable the generation recorder

Set `runtime.pilot.generation` and `runtime.pilot.generationTrace` to `true` in the host configuration. The latter defaults to `false`. This records only managed generation jobs. Enable the existing `generationPublish` pilot to route standalone draft publication review through the same gateway. Publication within a supplement also needs `generationRestart` for that route and for receipt recovery. Standalone legacy jobs, rejection before gateway dispatch, and unexecuted stages have no generated trace. When opted out, new jobs create no telemetry directory.

The managed job ID is the trace ID and remains stable across attempts. Each attempt is the implicit root of its calls. Publication review calls point to the publication gate inside the same attempt. Individual calls use the existing gateway call ID. Each committed publication uses the stable logical step key, so a recovered receipt does not add approved cards a second time. Failed and canceled attempts remain distinguishable. A recovered receipt has no observed execution latency. The recorder submits writes asynchronously and a job can settle before its archive is written.

## Field contract and local archive

A span records opaque trace, job and attempt identifiers, optional span and parent identifiers, a stage, a status, start and end timestamps, elapsed milliseconds, and an optional model identifier. A caller may also supply four usage buckets, JSON repair tier, blocker count, retry number and a publication receipt with the count of approved cards. The tracer distinguishes completed, skipped, canceled, failed and retried steps.

Archives live at `<library>/telemetry/traces-YYYY-MM.jsonl`, grouped by span end month in UTC. A dedicated lock serializes append, cleanup and report reads among StudyHub processes. The store checks the telemetry directory and accepts only regular, singly linked archives. On the first successful append of each UTC day it removes records more than 30 days old. Damaged or undated lines use their archive month for retention. Append failures are diagnostic and do not change the caller's generation result.

Trace records omit prompts, source text, model replies and arbitrary metadata. String fields accept only bounded identifier forms, excluding path-like values and values caught by the diagnostic secret filter. Course grouping uses a 32-character digest of the raw course title keyed by a random local secret in `<library>/telemetry/course-key`. The secret is stable across host restarts and stored separately from the JSONL. The key uses the same directory and file checks as the archive. Raw course titles are omitted. Model grouping accepts a model identifier or provider/model pair. Reports remain local and write to standard output.

Run the offline checks:

    node --test tests/pipeline-tracer.test.mjs tests/pipeline-tracer-store.test.mjs tests/telemetry-report.test.mjs
    node --test tests/pipeline-trace-generation.test.mjs tests/unified-runtime-publish.test.mjs
    node scripts/qa/trace-store-perf.mjs 100
    node scripts/telemetry-report.mjs --help

Run `node scripts/telemetry-report.mjs <library>` against a library directory. The report includes observed totals and sample counts for uncached input, cache reads, cache writes and output tokens. Cache hit divides cache reads by cache reads plus uncached input. The StudyHub UI includes cache writes in its separate metric. JSON first pass divides strict first replies by observed first replies, including malformed replies. Tier 1 is a stripped fence, an extracted JSON container or direct escape repair, and tier 2 uses the existing JSON repair fallback. An unreadable reply has `jsonReplyObserved: true` and no tier, and a call with no observed reply contributes to the unknown count. Tier counts describe JSON parsing, while blocker and approved-card counts describe the review and publication decisions. Latency percentiles use observed elapsed values and exclude recovered receipts whose original timing is unavailable.

`--prices` accepts a JSON file keyed by provider/model with USD-per-million rates named `uncachedInputTokens`, `cacheReadTokens`, `cacheWriteTokens` and `outputTokens`. An explicit price entry takes precedence over an embedded estimate. Nonzero token buckets require known rates, and missing usage stays unknown. An explicit zero rate is valid. Without an explicit price entry, the report can use an estimate recorded from complete usage and known rates.

The USD per approved card figure divides observed model cost by observed approved cards in the retained archives. It describes the archive window, including costs from jobs that approved no cards. It cannot establish complete lifetime cost for jobs whose earlier spans have expired. The ratio is unavailable if the report sees damaged lines, unpriced calls, no approved cards, or a publication with no recorded calls for its job. A fallback publication that can request reviews outside the managed gateway, or a pasted case graded outside it, sets the `costCoverageIncomplete` flag. Any report group containing a flagged job retains its observed subtotals and approved-card counts and omits the unit-cost ratio.

## Local write overhead

Windows, Node 22.22.3, 2026-12-09, 100 sequential archive writes followed by batches of concurrent submissions. The full path uses the default validated archive writer. The bare `appendFile` sample uses a separate temporary file:

| Measure | p50 | p95 |
| --- | ---: | ---: |
| Queue submission | 0.026 ms | 0.036 ms |
| Isolated full archive append | 5.485 ms | 6.464 ms |
| OS append in isolation | 0.597 ms | 0.792 ms |
| Dedicated lock alone | 2.934 ms | 3.386 ms |
| Amortized completion per span in a 20-span burst | 0.270 ms | 0.291 ms |

The 2026-12-09 integration recheck on Windows with Node 22.22.3 used `node scripts/qa/trace-store-perf.mjs 100`. Queue submission measured 0.029 ms p50 and 0.041 ms p95. Isolated archive append measured 5.845 ms p50 and 7.009 ms p95. The full isolated write exceeds the 1 ms/span target. The 20-span burst amortized to 0.286 ms p50 and 0.323 ms p95 per span. That figure measures throughput. Integration tests used synthetic model calls through the actual job entry point. Real cache A/B remains open.

### Reusing the validated archive descriptor

On Windows with Node 22.22.3, we alternated six runs per variant of `node scripts/qa/trace-store-perf.mjs 200`. Each run used a fresh local library. The baseline was `539672718`. The change reads the last byte and appends through the same validated descriptor while the existing cross-process lock is held. The figures below are the medians of the six run-level percentiles, in milliseconds.

| Measure | Baseline p50 / p95 | Same descriptor p50 / p95 |
| --- | ---: | ---: |
| Queue submission | 0.024 / 0.034 | 0.022 / 0.032 |
| Isolated full span write | 5.276 / 6.352 | 4.582 / 5.420 |
| Bare `appendFile` | 0.614 / 0.795 | 0.640 / 0.852 |
| Dedicated lock alone | 2.987 / 3.407 | 3.111 / 3.781 |
| Amortized time per span in a 20-span burst | 0.271 / 0.302 | 0.237 / 0.261 |

The isolated median improved by 13%, and all six trial medians with the shared descriptor were below the lowest baseline median. The lock alone took about 3 ms at p50. Reaching 1 ms for an isolated completed write would require cheaper cross-process coordination. An OS-backed lock needs a protocol that keeps older hosts from writing under a different lock. A single writer needs crash recovery and must acknowledge each span after its append, with readers and retention using the same coordination.

### Locking an existing telemetry directory

On 2026-12-09, Windows with Node 22.22.3 and a Ryzen 9 7945HX, we ran six alternating pairs of `node scripts/qa/trace-store-perf.mjs 200` against baseline `03adad0276` and the change. Each run used a fresh local library. The recorder now acquires the existing cross-process lease directly, with directory creation on a missing path. Directory validation before and after taking the lock and archive validation before writing still apply.

| Measure | Baseline p50 / p95 (ms) | Change p50 / p95 (ms) |
| --- | ---: | ---: |
| Queue submission | 0.020 / 0.032 | 0.017 / 0.027 |
| Isolated full span write | 4.417 / 5.220 | 3.764 / 4.260 |
| Bare `appendFile` | 0.591 / 0.795 | 0.607 / 0.805 |

The table gives medians of run-level percentiles. Each paired full-write p95 fell, by 18% at the median of run-level p95s. The portable lease remains the main cost. The stock lock-only probe uses the generic acquisition path and still had a p50 of about 3 ms. The opt-in lock path without archive I/O had a median run p50 of 2.50 ms in a separate six-pair isolation probe. The archive write target of under 1 ms p95 remains open.

A separate offline check used the real Host `generate` and `job.wait` actions with a fixed one-card fixture and fake model responses. Each run used six alternating pairs with six jobs in each arm, after a warmup. All enabled jobs emitted four spans. Disabled jobs created no telemetry directory. Host submit p95 was 35.46 ms disabled and 35.92 ms enabled on the baseline, and 33.83 ms disabled and 31.25 ms enabled with the change. End-to-end job p95 was 282.52 and 277.98 ms on the baseline and 245.02 and 228.94 ms with the change. These aggregate timings varied across runs and include generation, storage and polling. Serial replay of 200 spans from that workload measured 0.072 and 0.069 ms enqueue p95 and 6.033 and 5.211 ms full-write p95, respectively.

In a local recovery check, baseline and updated writers appended 30 spans each to one archive in separate processes. All 60 spans remained readable in each writer's order. After forcing a writer to exit while holding the lock with a partial line, the check aged the abandoned lease by 31 seconds to exercise stale-lock recovery. A new writer appended successfully, and the reader returned 61 valid spans and one damaged line.

### Windows canonical trace paths

On 2026-12-10 local time, Windows with Node 22.22.3 and a Ryzen 9 7945HX, we ran six alternating pairs with 320 isolated writes and 16 batches of 20 spans each, comparing `632aa4ad` with the change. In each paired run, the harness also measured staggered bursts and measured the trace lease before the generic lease. The repository command `node scripts/qa/trace-store-perf.mjs 320` exercises the reported counters with the generic lease measured first and without the extra staggered workload.

The trace lock uses Windows' native realpath result when it exactly matches the normalized absolute drive path. Other path spellings, aliases, non-drive paths and lookup failures use the original lookup. Both paths use the same lease protocol. The trace directory is checked on both sides of acquisition and each append checks the archive descriptor and its last byte.

| Measure | Baseline p50 / p95 (ms) | Change p50 / p95 (ms) |
| --- | ---: | ---: |
| Queue submission | 0.026 / 0.039 | 0.028 / 0.041 |
| Isolated full span write | 4.877 / 6.057 | 3.769 / 4.919 |
| Dedicated trace lease alone | 3.082 / 4.189 | 1.727 / 2.300 |
| Bare `appendFile` | 0.721 / 1.000 | 0.704 / 0.947 |
| Completion per span in a 20-span burst | 0.267 / 0.316 | 0.185 / 0.240 |

The figures use medians of the six run-level percentiles. All six paired isolated-write p95s fell. Taking the p95 across each run's per-burst latency p95s gave median values of 6.201 ms at baseline and 4.728 ms with the change. The completion-per-span row divides each batch's wall time by its span count and measures throughput. The target of less than 1 ms p95 for an isolated completed write remains open.

The checked-in benchmark command also ran six alternating pairs after the browser demo compatibility fix. Median isolated completed-write p95 was 4.185 ms at baseline and 2.923 ms with the change. All six pairs improved.

The real Host `generate` and `job.wait` actions used one-card jobs and fake model responses. Each revision ran six alternating pairs with six jobs in each arm. All enabled jobs recorded four spans, and disabled jobs created no telemetry directory. End-to-end p95 was 471.81 ms disabled and 382.84 ms enabled on the baseline and 276.37 and 256.28 ms with the change. Baseline and updated timings varied across runs, including the disabled control. A separate serial replay of 200 spans captured from each run gave 0.115 and 0.094 ms enqueue p95 and 9.468 and 5.475 ms full-write p95.

### Open descriptor write costs

On 2026-12-10 local time, six runs of `node scripts/qa/trace-store-perf.mjs 320` on Windows x64 with Node 22.22.3 measured the archive implementation from `95aeb688` and two additional probes. Each probe opened its own scratch file once, discarded the first write as warmup, and timed 320 writes. The sync probe called `datasync()` after each append. The table reports the median of the six run-level percentiles.

| Operation | p50 (ms) | p95 (ms) | Range of run p95s (ms) |
| --- | ---: | ---: | ---: |
| Isolated completed store write | 2.756 | 3.349 | 3.205–3.866 |
| Dedicated trace lease alone | 1.325 | 1.645 | 1.449–1.967 |
| Bare `appendFile` by path | 0.614 | 0.872 | 0.768–0.990 |
| Append to an open descriptor | 0.032 | 0.075 | 0.065–0.089 |
| Append and sync an open descriptor | 0.406 | 0.552 | 0.543–0.588 |

The store write clock starts after span sanitization. The descriptor probes measure file IO in isolation. The shared monthly archive also needs lease acquisition, path and descriptor validation, and tail recovery. The lease alone exceeded 1 ms p95 in all six runs.

### Timed generation recorder and verified writes

Run `node scripts/qa/trace-store-perf.mjs 320` once per process. The probe writes synthetic events to disposable libraries. It makes no model calls. On 2026-12-16 six Windows x64 runs with Node 24.15.0 on the monthly writer from `38e5cff63` produced the following medians of run-level percentiles in milliseconds.

| Measurement | p50 | p95 | Range of run p95s |
| --- | ---: | ---: | ---: |
| Direct store after sanitization, `writeMs` | 4.037 | 4.887 | 4.469–6.185 |
| Direct store from call to resolution, `callerMs` | 4.054 | 4.917 | 4.508–6.214 |
| Generation recorder submission, `managedEnqueueMs` | 0.006 | 0.014 | 0.011–0.015 |
| Generation recorder through sink completion, `managedCompletionMs` | 3.709 | 4.636 | 4.182–5.256 |
| Trace lease alone, `traceLockMs` | 1.955 | 2.627 | 2.083–2.786 |
| Wall time per span in a 20-span burst, `burstAmortizedMsPerSpan` | 0.222 | 0.260 | 0.230–0.315 |

The recorder probe uses `generationTraceFactory` with a synthetic repair event, four token buckets and a course. Its clock starts immediately before `record()`. Submission ends when that method returns. The completion clock runs until the attempt's pending writes settle via `flush()`. The generation job itself remains asynchronous. The direct-store and recorder workloads run in different phases with different payloads. Their timings cannot be subtracted to estimate a speedup.

The first recorder write in a fresh library includes creation of the course key, the archive and the first retention pass. Its six times were 16.172, 16.348, 17.249, 14.166, 18.071 and 13.059 ms. The process had already loaded the store dependencies. Each run reports this first write as `managed.warmup` and excludes it from the next 320 isolated samples in `managed.samples`. Each write completes before submission of the next. No model think time or competing host is simulated.

Readback is outside both clocks. All 1,926 spans including the first writes were present. Each run checks the ordered IDs, repair-to-patch mapping, course key, attempt, usage and damaged-line count before printing JSON. A sink failure can leave generation successful, so a settled promise alone cannot validate a benchmark. The probe measures append completion using the current writer's normal close behavior. It makes no power-loss durability claim. Every isolated completion p95 and every lease p95 exceeded 1 ms. The burst row measures throughput.

### Per-writer journal experiment

On 2026-12-10, Windows x64 with Node 22.22.3, `node scripts/qa/trace-journal-perf.mjs 320 6` ran six alternating pairs on fresh temporary libraries. Both arms timed the caller from validation through completed write. The monthly arm uses its existing append contract. The journal arm opens an exclusive UTC-day file for each writer and calls `datasync()` before it resolves a write. The first write is recorded separately. Output JSON contains every sample and the recovery check. A separate repetition of all six pairs measured median run p95s of 3.848 ms for the monthly store and 0.653 ms for the warm journal.

| Isolated writes | Median run p50 | Median run p95 | Range of run p95s | First-write range |
| --- | ---: | ---: | ---: | ---: |
| Current monthly store | 2.734 ms | 3.206 ms | 3.006–3.749 ms | 6.298–50.103 ms |
| Warm per-writer journal with sync | 0.427 ms | 0.561 ms | 0.548–0.646 ms | 2.008–3.139 ms |

A parallel scenario read 21 valid spans while two writers paused, including one record written through the existing monthly store. One process then exited after appending a partial JSON line. After both processes stopped and a fresh writer opened its own file, the reader returned all 40 acknowledged spans from the two writers in each writer's order, one damaged tail, and three more retained records. A separate retention check excludes records before the exact cutoff, removes one entire expired segment and preserves an unrelated file.

The application and report still use the monthly store. The scratch reader combines its monthly files with its writer segments. Older readers see only monthly files. A production change needs a policy for older readers, concurrent reclamation, alias validation and reuse or closure of idle descriptors. First writes exceeded 1 ms in every run. Forced power-loss durability was outside this process-exit check.

### Cache-layout pilot

The 2026-12-09 OpenCode Go pilot observed one planning and one review call for each layout on hy4-flash with high reasoning effort. The requests ran in layout order. The table sums provider receipt fields for the four calls.

| Layout | Calls | Uncached input tokens | Output tokens | Cache-read tokens | List USD | Charged USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Instructions first | 2 | 7,122 | 168 | 0 | 0.00054575 | 0 |
| Sources first | 2 | 10,542 | 389 | 0 | 0.00084725 | 0 |

All four receipts reported zero cache-write tokens. Both cache-hit fractions were 0% using the receipt totals and the report's cache-read formula. This pilot used a small scope with different input token counts and no observed provider cache warmup state. The matched layout comparison still needs tokenized input parity and repeated, counterbalanced runs. USD per approved card requires publication receipts, which these planning and review calls never generated.
