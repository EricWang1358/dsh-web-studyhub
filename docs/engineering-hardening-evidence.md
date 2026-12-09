# Engineering hardening evidence

This checkpoint links the engineering work tracked in [#2515](https://github.com/EricWang1358/dsh-web-studyhub/issues/2515). Updated on 2026-12-10 Taipei time. The verification base `95aeb688` passed the full main Verify run, including all 16 Windows shards. Each follow-up records its own measured revision and review. Product validation continues in [#1547](https://github.com/EricWang1358/dsh-web-studyhub/issues/1547). [Main verification receipt](https://github.com/EricWang1358/dsh-web-studyhub/actions/runs/48389293959).

## Phase 1

| Work | Evidence | Remaining acceptance |
| --- | --- | --- |
| #2506 Citation quality | [Frozen sources](../evals/golden/README.md), [20-target report and receipts](../evals/quality/report-2026-12-09-smoke20.md), [nightly workflow](https://github.com/EricWang1358/dsh-web-studyhub/pull/2551), [fresh-run guard](https://github.com/EricWang1358/dsh-web-studyhub/pull/2561) | Human calibration on 30 cards. The night job is opt-in and needs authorized credentials, budget and quality floors. |
| #2507 Six ADRs | [ADR index](adr/README.md), [review and merge check](https://github.com/EricWang1358/dsh-web-studyhub/pull/2525) | ADR decisions and reversal conditions are recorded. |
| #2508 README claims | [English and Chinese evidence](engineering-highlights.md), [review and merge check](https://github.com/EricWang1358/dsh-web-studyhub/pull/2524) | The old page-switch report lacks exact before/after SHAs. The commands support a new baseline. |
| #2516 Strict core and UI contracts | [Entry graph and diagnostic counts](typecheck/2516-a-baseline.md), [Materials batch](https://github.com/EricWang1358/dsh-web-studyhub/pull/2649), [Jobs batch](https://github.com/EricWang1358/dsh-web-studyhub/pull/2653) | The combined Materials and Jobs batches leave 52 direct browser library paths and retain six Host dependency waves. The Domain root is in the strict project. Course-record resolution and the wider Store, Jobs and Generation graphs remain outside strict core. Stage 2 targets at most 40 paths. |
| #2517 Review severity | [Measurement method](assessment-quality.md), [receipt review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2555) | The synthetic set and single-model pilot leave the real cross-model error rate unmeasured. Real authorized review cases and adjudication are required for that comparison. |

The #2506 smoke used the approved OpenCode Go subscription, with Extra Usage disabled and a US$0 incremental budget. All 91 requests returned charge receipts totaling US$0. The three arms used the same 20 public excerpt targets. The one-pass arms shared the same replies.

Later on 2026-12-09, the owner approved #2516 Stage 2 migration in batches by business boundary, starting with [Jobs status and stages](architecture.md#browser-jobs-contract).

## Phase 2

| Work | Evidence | Remaining acceptance |
| --- | --- | --- |
| #2509 Crash consistency | [Windows and Linux fault and concurrency receipts](durability.md), [review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2528) | Evidence covers the specified injected process exits and two concurrent writers. |
| #2510 Storage port and SQLite | [Contract and scratch benchmark](../experiments/storage/README.md), [snapshot curves](https://github.com/EricWang1358/dsh-web-studyhub/pull/2637), [normal Windows MSI probe](https://github.com/EricWang1358/dsh-web-studyhub/actions/runs/48429523169) | JSON is the default. The registered 5.7.0 and 5.6.1 sidecars preserved the same JSON bytes through the release switches. The probe used the pinned build-only and released Windows packages. SQLite remains an explicit scratch experiment. |
| #2511 Large catalogue and Manage | [Measurements and command](performance.md), [deep traversal](https://github.com/EricWang1358/dsh-web-studyhub/pull/2642), [fixed-page comparison](https://github.com/EricWang1358/dsh-web-studyhub/pull/2652) | The comparable 10,000-card preview paths establish bounded DOM use for paging and quantify its first-open cost. A product choice still needs restoration of page position and focus, touch and screen-reader validation. |
| #2512 Formula-heavy reader | [Measurements and command](performance.md), [dependency gate](https://github.com/EricWang1358/dsh-web-studyhub/pull/2532), [200-page browser route](https://github.com/EricWang1358/dsh-web-studyhub/pull/2534) | Evidence applies to the documented Windows and Chromium journeys at the two tested widths. |
| #2518 Pipeline telemetry | [Span and receipt fields, timing and report](telemetry.md), [runtime integration](https://github.com/EricWang1358/dsh-web-studyhub/pull/2553), [write-cost and cache pilot](https://github.com/EricWang1358/dsh-web-studyhub/pull/2650) | The archive and fake generation have local verification. The open-descriptor probe measured the write cost separately from the lease. The 1 ms isolated managed-write target and the matched cache-layout comparison remain open. |
| #2521 File decomposition | [Oversize inventory](https://github.com/EricWang1358/dsh-web-studyhub/pull/2533), [WrongBook](https://github.com/EricWang1358/dsh-web-studyhub/pull/2538), [Course Settings](https://github.com/EricWang1358/dsh-web-studyhub/pull/2545), [exam coach](https://github.com/EricWang1358/dsh-web-studyhub/pull/2546), [Companion](https://github.com/EricWang1358/dsh-web-studyhub/pull/2548), [AudioView](https://github.com/EricWang1358/dsh-web-studyhub/pull/2543) | The five selected split PRs include their entry-point regressions. |
| #2522 Rendering sources and boundaries | [Source matrix](rendering-security.md), [SVG, HTML and MathML policies](rendering-security-diagrams.md), [saved note and export review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2566) | Evidence covers Chromium. The export check distinguishes preview policy from the bytes written by the download. |

The storage-port comparison follows #2509's durability checks. The reader baseline and bundle gate preceded the reader follow-up. The #2519 query replay and cold rebuild studies both touched the Spring READMEs, so the lexical result merged first. The cold profile then rebased, preserving both sections, with the docs audit and Maven tests rerun. The strict-core citation change preceded the scheduling change. CI weights based on measured Linux shard timings merged through the existing strict-core PR, and the identical independent draft closed.

## Phase 3

| Work | Evidence | Disposition |
| --- | --- | --- |
| #2513 Core seams | [Dependency inventory](core-boundary-inventory.md), [standalone and host contract](https://github.com/EricWang1358/dsh-web-studyhub/pull/2552), [native host and legacy scheduling](https://github.com/EricWang1358/dsh-web-studyhub/pull/2632) | At `95aeb688`, `node experiments/core/check-isolated.mjs` passed with 29 fresh production dependencies and 762 resolved modules. It completed import, fake generation, publication and one review repetition with four fake calls in the isolated installation. A separate Core package and its rollout direction remain decisions. |
| #2514 Local sync | [Two-process replay and fake job commands](../experiments/sync/README.md), [acceptance and closure](https://github.com/EricWang1358/dsh-web-studyhub/pull/2633) | The owner-approved local prototype met the replay, recovery and deterministic conflict criteria. Service deployment is a separate product decision. |
| #2519 Spring retrieval | [10,000-passage report](../packages/studyhub-spring/README.md#2519-候选池对照), [candidate depth](https://github.com/EricWang1358/dsh-web-studyhub/pull/2544), [Chinese lexical experiment](https://github.com/EricWang1358/dsh-web-studyhub/pull/2562), [cold HNSW restart](https://github.com/EricWang1358/dsh-web-studyhub/pull/2654) | A verified graph reload took 0.51–0.61 s through its first lookup and preserved all 200 ordered candidate lists. The test uses the graph in isolation. Full hybrid recall, latency and RSS targets remain open, including the ONNX allocation cost. |
| #2520 Runtime positioning | [Evidence and review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2539), [bilingual first read](https://github.com/EricWang1358/dsh-web-studyhub/pull/2643) | Runtime placement is documented and the two first-read checks completed within 20 seconds. Repository history, release and required CI boundaries remain owner decisions. |

## Reproduction and review

The English and Chinese engineering highlights point to the same source for four recorded browser figures and the three fast regression cases. On Windows with Node 22.22.3, at `d47517efb`, the following command returned 0 with all three cases passing again. See the [highlight evidence](engineering-highlights.md) for the inputs, result definitions and links.

    node --test tests/perf-nfr-fast.test.mjs

The per-item review receipts above give test commands, reviewed revisions and the available independent findings. Supporting baseline and assembly receipts include [the frozen eval set](https://github.com/EricWang1358/dsh-web-studyhub/pull/2526), [comparison runner](https://github.com/EricWang1358/dsh-web-studyhub/pull/2536), [20-target archive](https://github.com/EricWang1358/dsh-web-studyhub/pull/2560), [strict pilot](https://github.com/EricWang1358/dsh-web-studyhub/pull/2527), [strict leaves and CI weights](https://github.com/EricWang1358/dsh-web-studyhub/pull/2554), [severity fixtures](https://github.com/EricWang1358/dsh-web-studyhub/pull/2529), [offline trace](https://github.com/EricWang1358/dsh-web-studyhub/pull/2537), [rendering map](https://github.com/EricWang1358/dsh-web-studyhub/pull/2531) and [SVG policy](https://github.com/EricWang1358/dsh-web-studyhub/pull/2549).

The pending acceptance items remain visible instead of being credited as passing steps. The Phase 3 experiment approvals apply to the measured scope. The larger-model comparisons, actual release channels and Stage 2 decisions remain distinct.
