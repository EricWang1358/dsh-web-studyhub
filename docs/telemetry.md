# Pipeline telemetry

This work records the field contract, local archive behavior and offline aggregation for issue #2518. The report reuses the StudyHub token accounting fields. Generation integration and a real cache comparison are separate acceptance steps.

## Field contract and local archive

A span records opaque trace, job and attempt identifiers, optional span and parent identifiers, a stage, a status, start and end timestamps, elapsed milliseconds, and an optional model identifier. A caller may also supply four usage buckets, JSON repair tier, blocker count, retry number and a publication receipt with the count of approved cards. The tracer distinguishes completed, skipped, canceled, failed and retried steps.

Archives live at `<library>/telemetry/traces-YYYY-MM.jsonl`, grouped by span end month in UTC. A dedicated lock serializes append, cleanup and report reads among StudyHub processes. The store checks the telemetry directory and accepts only regular, singly linked archives. On the first successful append of each UTC day it removes records more than 30 days old. Damaged or undated lines use their archive month for retention. Append failures are diagnostic and do not change the caller's generation result.

Trace records omit prompts, source text, model replies and arbitrary metadata. String fields accept only bounded identifier forms, excluding path-like values and values caught by the diagnostic secret filter. The caller supplies an opaque 32-character hex course digest for grouping. Raw course titles are omitted. Model grouping accepts a model identifier or provider/model pair. Reports remain local and write to standard output.

Run the offline checks:

    node --test tests/pipeline-tracer.test.mjs tests/pipeline-tracer-store.test.mjs tests/telemetry-report.test.mjs
    node scripts/qa/trace-store-perf.mjs 100
    node scripts/telemetry-report.mjs --help

Run `node scripts/telemetry-report.mjs <library>` against a library directory. The report includes observed totals and sample counts for uncached input, cache reads, cache writes and output tokens. Cache hit divides cache reads by cache reads plus uncached input. The StudyHub UI includes cache writes in its separate metric. JSON first pass counts recorded first attempts with repair tier zero. Latency percentiles use observed elapsed values and exclude recovered receipts whose original timing is unavailable.

`--prices` accepts a JSON file keyed by provider/model with USD-per-million rates named `uncachedInputTokens`, `cacheReadTokens`, `cacheWriteTokens` and `outputTokens`. An explicit price entry takes precedence over an embedded estimate. Nonzero token buckets require known rates, and missing usage stays unknown. An explicit zero rate is valid. Without an explicit price entry, the report can use an estimate recorded from complete usage and known rates.

The USD per approved card figure divides observed model cost by observed approved cards in the retained archives. It describes the archive window, including costs from jobs that approved no cards. It cannot establish complete lifetime cost for jobs whose earlier spans have expired. The ratio is unavailable if the report sees damaged lines, unpriced calls, no approved cards, or a publication with no recorded calls for its job.

## Local write overhead

Windows, Node 22.22.3, 2026-12-09, 100 sequential archive writes followed by batches of concurrent submissions. The full path uses the default validated archive writer. The bare `appendFile` sample uses a separate temporary file:

| Measure | p50 | p95 |
| --- | ---: | ---: |
| Queue submission | 0.026 ms | 0.036 ms |
| Isolated full archive append | 5.485 ms | 6.464 ms |
| OS append in isolation | 0.597 ms | 0.792 ms |
| Dedicated lock alone | 2.934 ms | 3.386 ms |
| Amortized completion per span in a 20-span burst | 0.270 ms | 0.291 ms |

The isolated archive write exceeds the 1 ms/span target. The burst figure measures throughput and cannot stand in for isolated elapsed time. Reproduce both on the actual target host before enabling the recorder in generation. The report was tested against deterministic spans and fake model usage. Real cache A/B remains open.
