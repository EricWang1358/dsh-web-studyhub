# OpenCode Go citation quality smoke, 2026-12-09

OpenCode Go used hy4-flash with high reasoning effort and the provider defaults for temperature and seed. The frozen plan contains 20 targets. The runner scored the common 20-target prefix after completion. [Sanitized JSON receipt](report-2026-12-09-smoke20.json)

| Arm | Usable cards | Citation precision | Citation recall | Original schema | Schema after repair | Negative refusal | p95 seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| batch | 15 | 12/18 | 12/16 | 6/6 | 6/6 | 4/4 | 126.06 |
| one-pass | 14 | 11/14 | 11/16 | 9/11 | 18/20 | 4/4 | 49.32 |
| one-pass-hard | 14 | 11/14 | 11/16 | 9/11 | 18/20 | 4/4 | 49.32 |

| Arm | Attributed inference calls | Input tokens per usable card | Output tokens per usable card | List USD per usable card | Reported USD per usable card |
| --- | ---: | ---: | ---: | ---: | ---: |
| batch | 71 | 10006.2 | 15559.7 | $0.005073 | $0.000000 |
| one-pass | 20 | 3830.1 | 7461.0 | $0.002365 | $0.000000 |
| one-pass-hard | 20 | 3830.1 | 7461.0 | $0.002365 | $0.000000 |

The run attempted 91 inferences and received 91 receipts, 91 on Go. Provider-reported incremental charge was $0.000000. Allowance used was $0.065517 and accumulated list cost was $0.109196. Unreceipted reserve was $0.000000. The two one-pass arms share each writer call. The ledger counts those calls once.

The first segment ran at `f4beee03723d0524f8a74946ba681a1f00ada838` and stopped at target 10 when its one-pass call used all 8,192 completion tokens on reasoning. Continuation at `dc75ec3c450a073573d816898f7ba37ae0f912f5` carried all 50 receipts and $0.315503 in shadow accounting. It retained the tenth batch result, scored the empty one-pass reply as unresolved, and resumed at target 11.

The historical author-schema probe could not be reconstructed for 10 batch replies and 9 original JSON checks in each one-pass arm. These are excluded from the affected columns. The previously saved one-pass checks after repair remain usable. The two arms report the same author schema checks because they share the reply.

Schema columns measure each author reply against its own shape probe. Staged binding, valid target IDs, and final card usability are evaluated separately. The automatic citation scorer uses a provisional 0.5 span-overlap threshold. The fixed public excerpts and automatic judge do not measure production traffic or replace human calibration on 30 generated outputs.

## Reproduce

The two commands record the original run and the continuation. A fresh run can produce different replies. Set the existing Go key and disable Extra Usage before opting in. The USD flag caps conservative runner accounting. Charges come from separate provider receipt fields.

    node evals/quality/run.mjs --live --config all --subset smoke --budget-usd 4.92 --input-usd-per-million 1 --output-usd-per-million 1 --max-input-tokens 32768 --max-output-tokens 8192 --request-cap 120 > stopped-report.json
    node evals/quality/run.mjs --live --config all --subset smoke --budget-usd 4.92 --input-usd-per-million 1 --output-usd-per-million 1 --max-input-tokens 32768 --max-output-tokens 8192 --request-cap 120 --resume stopped-report.json > combined-report.json
