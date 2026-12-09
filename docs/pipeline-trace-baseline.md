# Pipeline trace baseline

This work records the field contract, local archive behavior and offline aggregation for issue #2518. The report reuses the StudyHub token accounting fields. Generation integration and a real cache comparison are separate acceptance steps.

## Field contract and local archive

A span records the trace, job and attempt identifiers, stage, status, timing, model, four usage buckets, repair tier and optional publication receipt. The tracer can record completed, skipped, canceled, failed and retried steps. The JSONL store keeps an explicit field allowlist and groups spans by their end month in UTC. It removes records older than 30 days on the first successful write of each UTC day. The local reporting command distinguishes absent cost or usage from a recorded value of zero.

Run the offline checks:

    node --test tests/pipeline-tracer.test.mjs tests/pipeline-tracer-store.test.mjs tests/telemetry-report.test.mjs
    node scripts/qa/trace-store-perf.mjs 100
    node scripts/telemetry-report.mjs --help

The report measures cache read tokens divided by cache read plus uncached input tokens. It excludes cache writes from that ratio. This differs from the StudyHub UI cache metric, which includes cache writes. Reports contain counts for missing usage and cost fields.

## Local write overhead

Windows, Node 22.22.3, 2026-12-09, 100 sequential writes followed by batches of concurrent submissions:

| Measure | p50 | p95 |
| --- | ---: | ---: |
| Queue submission | 0.028 ms | 0.036 ms |
| Isolated full archive append | 5.144 ms | 6.122 ms |
| OS append in isolation | 0.798 ms | 1.044 ms |
| Dedicated lock alone | 3.003 ms | 3.246 ms |
| Amortized completion per span in a 20-span burst | 0.224 ms | 0.238 ms |

The isolated archive write exceeds the 1 ms/span target. The burst figure measures throughput and cannot stand in for isolated elapsed time. Reproduce both on the actual target host before enabling the recorder in generation. The report was tested against deterministic spans and fake model usage. Real cache A/B remains open.
