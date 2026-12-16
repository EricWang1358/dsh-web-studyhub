# Architecture Decision Records

This index tracks decisions that shaped StudyHub's architecture. Each accepted record explains the choice, the alternatives that were rejected, the consequences, what was unknown at decision time, and the signal that should reopen the decision.

## Records

| Number | Title | Status | Date |
| --- | --- | --- | --- |
| ADR-001 | [Local-first 而非云端 SaaS](001-local-first-rather-than-cloud-saas.md) | Accepted | 2026-12-09 |
| ADR-002 | [确定性逻辑与 LLM 严格解耦](002-deterministic-logic-and-llm-strict-decoupling.md) | Accepted | 2026-12-09 |
| ADR-003 | [有据生成的容错链与引用锚定](003-grounded-generation-fault-tolerance-and-citation-anchoring.md) | Accepted | 2026-12-09 |
| ADR-004 | [4-TA 复盘的防漂移与熔断](004-4-ta-debrief-anti-drift-and-circuit-breaking.md) | Accepted | 2026-12-09 |
| ADR-005 | [`temml` / 原生 MathML 而非 KaTeX](005-temml-native-mathml-rather-than-katex.md) | Accepted | 2026-12-09 |
| ADR-006 | [门禁控制 AI 协作下的架构熵增](006-quality-gates-against-ai-collaboration-entropy.md) | Accepted | 2026-12-09 |

## Using the decisions in review

When a PR changes one of the boundaries below, cite the relevant ADR in the PR and explain which invariant is preserved or which decision needs reopening. Add or change a behavior regression when the invariant is machine-checkable. Unrelated PRs do not need to touch this index or an ADR.

| ADR | Existing verification on the full Verify route | Review when changing |
| --- | --- | --- |
| 001 | [Crash consistency](../../tests/crash-consistency.test.mjs) and [concurrent writes](../../tests/crash-concurrent.test.mjs) exercise local-store durability. | The storage authority, offline operation, or optional sync. The crash checks do not certify all offline journeys. |
| 002 | [FSRS parity](../../tests/fsrs-parity.test.mjs) covers scheduling; the lint job also runs the [isolated core check](../../experiments/core/check-isolated.mjs) with fake generation. | Whether answering, scheduling, search or triage gains a model dependency. These checks are not a complete offline journey. |
| 003 | [Generation crash recovery](../../tests/generation-run-crash-recovery.test.mjs) and the [fast citation-lookup check](../../tests/perf-nfr-fast.test.mjs) cover recovery and lookup behavior. | A routing, repair, citation or publication-policy change. An anchor match is not proof of semantic support; use the [quality checkpoint](../engineering-hardening-evidence.md) for the separate model comparison and its limits. |
| 004 | [Voice handoff regression](../../tests/voice-handoff-coach-team.test.mjs) covers the handoff contract. | Specialist write authority, deduplication, receipts, and stop conditions. Prompt rules are not runtime permissions or quotas. |
| 005 | [Companion browser regression](../../tests/companion-plot-math-browser.test.mjs) exercises math in the generated lesson. | Conversion, fallback, export dependencies, printing and browser compatibility. The main reader's bundle check is not evidence about exported lessons. |
| 006 | The [Verify workflow](../../.github/workflows/verify.yml) runs lint, type checks, and selected test and build jobs. The full route includes [architecture checks](../../tests/lib-graph.test.mjs) and [bundle-closure checks](../../tests/workspace-closure-katex.test.mjs). | Gates, exceptions and routing. Documentation drift and changed-file size are currently advisory in this workflow; do not treat them as blocking. |

The full route runs the root test shards and aggregates failures into `verify`. Narrower PR routes select different jobs. This table documents the workflow, not the separate GitHub branch-protection configuration.

## Writing a record

Copy [`_template.md`](_template.md) to the next numbered file, replace the bracketed guidance, and update this index with the record's title, status, and decision date. If a planned topic changes scope before delivery, update the issue and this row together; do not silently rewrite an accepted ADR.
