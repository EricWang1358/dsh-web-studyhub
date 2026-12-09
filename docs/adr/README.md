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

## Writing a record

Copy [`_template.md`](_template.md) to the next numbered file, replace the bracketed guidance, and update this index with the record's title, status, and decision date. If a planned topic changes scope before delivery, update the issue and this row together; do not silently rewrite an accepted ADR.
