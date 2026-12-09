# Engineering hardening evidence

This checkpoint links the engineering work tracked in [#2515](https://github.com/EricWang1358/dsh-web-studyhub/issues/2515). PR states were verified on 2026-12-09 at about 19:40 Taipei time. Each evidence page or PR records its own revision and verification. The task remains open where a criterion still needs a decision, a measurement or a review. Product validation continues in [#1547](https://github.com/EricWang1358/dsh-web-studyhub/issues/1547).

## Phase 1

| Work | Evidence | Remaining acceptance |
| --- | --- | --- |
| #2506 Citation quality | [Frozen sources](../evals/golden/README.md), [20-target report and receipts](../evals/quality/report-2026-12-09-smoke20.md), [nightly workflow](https://github.com/EricWang1358/dsh-web-studyhub/pull/2551), [fresh-run guard](https://github.com/EricWang1358/dsh-web-studyhub/pull/2561) | Human calibration on 30 cards. The night job is opt-in and needs authorized credentials, budget and quality floors. |
| #2507 Six ADRs | [ADR index](adr/README.md), [review and merge check](https://github.com/EricWang1358/dsh-web-studyhub/pull/2525) | ADR decisions and reversal conditions are recorded. |
| #2508 README claims | [English and Chinese evidence](engineering-highlights.md), [review and merge check](https://github.com/EricWang1358/dsh-web-studyhub/pull/2524) | The old page-switch report lacks exact before/after SHAs. The commands support a new baseline. |
| #2516 Strict core and UI contracts | [Entry graph and diagnostic counts](typecheck/2516-a-baseline.md), [citation review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2563), [scheduling review, CI in progress at checkpoint](https://github.com/EricWang1358/dsh-web-studyhub/pull/2568) | Stage 1 still has uncovered domain and store dependencies. Stage 2 needs the owner's migration decision and the allow-list reduced from 123 to at most 40. |
| #2517 Review severity | [Measurement method](assessment-quality.md), [receipt review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2555) | The synthetic set and single-model pilot leave the real cross-model error rate unmeasured. Real authorized review cases and adjudication are required for that comparison. |

The #2506 smoke used the approved OpenCode Go subscription, with Extra Usage disabled and a US$0 incremental budget. All 91 requests returned charge receipts totaling US$0. The three arms used the same 20 public excerpt targets. The one-pass arms shared the same replies.

Later on 2026-12-09, the owner approved #2516 Stage 2 migration in batches by business boundary, starting with [Jobs status and stages](architecture.md#browser-jobs-contract).

## Phase 2

| Work | Evidence | Remaining acceptance |
| --- | --- | --- |
| #2509 Crash consistency | [Windows and Linux fault and concurrency receipts](durability.md), [review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2528) | Evidence covers the specified injected process exits and two concurrent writers. |
| #2510 Storage port and SQLite | [Existing contract and scratch benchmark](../experiments/storage/README.md), [comparison](https://github.com/EricWang1358/dsh-web-studyhub/pull/2540), [cache and recovery review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2565) | The selected default is JSON. SQLite is opt-in on scratch data. Runtime migration, installed Desktop and comparable refresh latency remain to be proven before a product option. |
| #2511 Large catalogue and Manage | [Measurements and command](performance.md), [baseline](https://github.com/EricWang1358/dsh-web-studyhub/pull/2530), [change and review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2535) | The 10,000-card warm management page, keyboard behavior and cold comparison are recorded. |
| #2512 Formula-heavy reader | [Measurements and command](performance.md), [dependency gate](https://github.com/EricWang1358/dsh-web-studyhub/pull/2532), [200-page browser route](https://github.com/EricWang1358/dsh-web-studyhub/pull/2534) | Evidence applies to the documented Windows and Chromium journeys at the two tested widths. |
| #2518 Pipeline telemetry | [Span and receipt fields, timing and report](telemetry.md), [runtime integration](https://github.com/EricWang1358/dsh-web-studyhub/pull/2553), [isolated append follow-up](https://github.com/EricWang1358/dsh-web-studyhub/pull/2564) | The local archive and fake generation verification are Phase 2 evidence. Four local, unpublished cache-layout pilot receipts record US$0 additional charges and no cache reads. They are separate from the checked-in 20-target quality receipts. The 10×50 real cache comparison and the 1 ms isolated append target are still open. |
| #2521 File decomposition | [Oversize inventory](https://github.com/EricWang1358/dsh-web-studyhub/pull/2533), [WrongBook](https://github.com/EricWang1358/dsh-web-studyhub/pull/2538), [Course Settings](https://github.com/EricWang1358/dsh-web-studyhub/pull/2545), [exam coach](https://github.com/EricWang1358/dsh-web-studyhub/pull/2546), [Companion](https://github.com/EricWang1358/dsh-web-studyhub/pull/2548), [AudioView](https://github.com/EricWang1358/dsh-web-studyhub/pull/2543) | The five selected split PRs include their entry-point regressions. |
| #2522 Rendering sources and boundaries | [Source matrix](rendering-security.md), [SVG, HTML and MathML policies](rendering-security-diagrams.md), [saved note and export review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2566) | Evidence covers Chromium. The export check distinguishes preview policy from the bytes written by the download. |

The storage-port comparison follows #2509's durability checks. The reader baseline and bundle gate preceded the reader follow-up. The #2519 query replay and cold rebuild studies both touched the Spring READMEs, so the lexical result merged first. The cold profile then rebased, preserving both sections, with the docs audit and Maven tests rerun. The strict-core citation change preceded the scheduling change. CI weights based on measured Linux shard timings merged through the existing strict-core PR, and the identical independent draft closed.

## Phase 3

| Work | Evidence | Disposition |
| --- | --- | --- |
| #2513 Core seams | [Dependency inventory](core-boundary-inventory.md), [standalone seam](https://github.com/EricWang1358/dsh-web-studyhub/pull/2547), [host contract and import graph](https://github.com/EricWang1358/dsh-web-studyhub/pull/2552) | Owner approved the experiment. Standalone store, scheduling and fake-model paths were exercised. A public package or native host rollout needs a separate decision and native verification. |
| #2514 Local sync | [Two-process replay and fake job commands](../experiments/sync/README.md), [prototype review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2542) | Owner approved the local prototype. A service deployment would need a product decision. |
| #2519 Spring retrieval | [10,000-passage report](../packages/studyhub-spring/README.md#2519-候选池对照), [candidate depth](https://github.com/EricWang1358/dsh-web-studyhub/pull/2544), [Chinese lexical experiment](https://github.com/EricWang1358/dsh-web-studyhub/pull/2562), [cold and RSS breakdown](https://github.com/EricWang1358/dsh-web-studyhub/pull/2567) | Owner approved the experiment. Current production ranking and depth are retained. The 10,000-passage recall, latency and RSS goals were missed. Graph persistence and ONNX allocation need distinct experiments before reconsideration. |
| #2520 Runtime positioning | [Evidence and review](https://github.com/EricWang1358/dsh-web-studyhub/pull/2539) | Runtime placement is documented. A package/repository split remains a separate owner decision. |

## Reproduction and review

The English and Chinese engineering highlights point to the same source for four recorded browser figures and the three fast regression cases. On Windows with Node 22.22.3, at `d47517efb`, the following command returned 0 with all three cases passing again. See the [highlight evidence](engineering-highlights.md) for the inputs, result definitions and links.

    node --test tests/perf-nfr-fast.test.mjs

The per-item review receipts above give test commands, reviewed revisions and the available independent findings. Supporting baseline and assembly receipts include [the frozen eval set](https://github.com/EricWang1358/dsh-web-studyhub/pull/2526), [comparison runner](https://github.com/EricWang1358/dsh-web-studyhub/pull/2536), [20-target archive](https://github.com/EricWang1358/dsh-web-studyhub/pull/2560), [strict pilot](https://github.com/EricWang1358/dsh-web-studyhub/pull/2527), [strict leaves and CI weights](https://github.com/EricWang1358/dsh-web-studyhub/pull/2554), [severity fixtures](https://github.com/EricWang1358/dsh-web-studyhub/pull/2529), [offline trace](https://github.com/EricWang1358/dsh-web-studyhub/pull/2537), [rendering map](https://github.com/EricWang1358/dsh-web-studyhub/pull/2531) and [SVG policy](https://github.com/EricWang1358/dsh-web-studyhub/pull/2549).

The pending acceptance items remain visible instead of being credited as passing steps. The Phase 3 experiment approvals apply to the measured scope. The larger-model comparisons, actual release channels and Stage 2 decisions remain distinct.
