# Engineering highlights evidence

Both READMEs link here for dates, inputs and rerun commands.

StudyHub's engineering highlights span multiple releases. These measurements cover different jobs: opening a deck is not cold-starting the app, and revealing an answer on the host is not timing the browser.

## Opening and scrolling a 10,000-card deck

Opening Manage used to draw all 10,000 cards before the first became visible. Drawing the first 120 and adding more as needed cut the median from **5,797 ms to 725 ms** in three matched Windows Chromium runs per variant. The clock starts at library navigation and stops at the first visible question in Manage. Cold sidebar readiness did not improve in that comparison. [Conditions, full results and rerun command](performance.md#manage-chunking-with-matched-10000-card-libraries).

Faster opening exposed a second cost: rows stayed on the page after scrolling away. Keeping only the nearby rows cut the DOM at about card 6,000 from **60,338 nodes to 2,742**. The separate deep-scroll comparison also covered keyboard navigation and touch; external screen reader testing and restoring a saved row after leaving Manage remain open. [Windowed-scrolling comparison](performance.md#bounded-manage-scrolling-for-large-lists).

## Moving less data during review

In the historical comparison against 2.4.0, the same real library and host harness showed the full state response falling from **8.81 MB to 1.96 MB**. The reveal-answer request fell from **179.8 ms to 25 ms**. The lighter response omitted source text; these are separate host measurements, not browser timings. The historical report does not record an exact run date. [Inputs and results](performance.md#after).

## More durable writes, faster review loop

A later same-machine synthetic-library benchmark compared v5.2.1 with the component-overhaul branch. For some actions, flushing data to disk before rename added **19–36 ms**. But with the follow-up refresh included, review throughput rose from **1.9 to 2.5 actions/s (about 32%)** as snapshot work and memory pressure fell. [Host A/B comparison](performance.md#host-ab-comparison-perf-baselinemjs---seed-600). Separate [Windows and Linux durability checks](durability.md) cover seven injected process-exit boundaries and two concurrent writers; they are not a guarantee against every power-loss scenario.

## Page switch benchmark

Measured on 2026-11-18 and recorded in 0cbfa0f623. The paired runs used the same machine, a 1,440 px headless Chromium viewport, a production bundle, 300 seeded sources, seven pages and three rounds per run (21 switches). The report records one run per variant. See [the measurement and its limitations](performance.md#page-switches-2026-11-18).

Use the corrected production benchmark harness from 0cbfa0f623 with both UI variants. The report does not record their exact SHAs. Run the command on the current revision to record a new baseline:

    node scripts/qa/page-switch-perf.mjs --widths 1440 --rounds 3 --production true --sources 300 --trace true

| Metric | Before | After |
| --- | ---: | ---: |
| Total long-task time | 1,948 ms | 996 ms |
| Forced layout time (trace) | 1,270 ms | 340 ms |
| Worst frame opening Sources | 208 ms | 125 ms |
| Worst frame opening Create deck | 325 ms | 167 ms |

## Fast regression checks

Rerun on 2026-12-09 with Windows 11, Node 22.22.3 and baseline b7c60e580. All three tests passed in 195.2 ms of total wall time. The citation test measures CPU time separately and uses the fastest of three rounds.

    node --test tests/perf-nfr-fast.test.mjs

| Check | Fixture | Passing condition |
| --- | --- | --- |
| FSRS-6 planning | 3,000 overdue cards across 10 decks | At most 1.1 `Math.pow` calls per card |
| Cached citation lookup | Three rounds of 50 iterations with one near match and one miss per iteration | Fastest round under 100 ms CPU |
| App-store boot staging | A store going from null to loaded with a subscriber and a newly mounted child | The child reads staged data and notifications wait for the flush |

See [the test cases](../tests/perf-nfr-fast.test.mjs).

## Other measurements

The [engineering hardening checkpoint](engineering-hardening-evidence.md) links the related experiments, reviews and outstanding acceptance criteria.

The [historical real-library report](performance.md#after) describes the 2.4.0 comparison. Its exact run date is unrecorded. Follow the work on [citation quality](https://github.com/EricWang1358/dsh-web-studyhub/issues/2506), [crash consistency](https://github.com/EricWang1358/dsh-web-studyhub/issues/2509) [10,000-card performance](https://github.com/EricWang1358/dsh-web-studyhub/issues/2511), and [long-PDF performance](https://github.com/EricWang1358/dsh-web-studyhub/issues/2512).
