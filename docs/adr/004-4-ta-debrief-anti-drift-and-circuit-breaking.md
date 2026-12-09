# ADR-004: 4-TA debrief anti-drift and circuit breaking

Date: 2026-12-09

## Status

Accepted

## Context

The `study-coach-team` skill runs a post-session debrief with four specialist TAs:

1. QA Explainer;
2. Coverage & Gap;
3. Prerequisite Order;
4. Quiz Curator & Mastery Assessor.

The risk with a multi-agent debrief is drift: each assistant can invent its own priorities, repeat the learner's phrasing without evidence, or keep generating after the useful signal has ended.

The skill therefore defines:

- four read-only specialist passes;
- a merged, deduplicated plan;
- explicit verification questions;
- a fixed review lane;
- receipts that distinguish completed writes and confirmed UI navigation from queued work.

## Decision

Keep the 4-TA debrief, but make drift and cost visible and bounded:

- each TA is read-only during its audit;
- findings are merged and deduplicated before any mutation;
- only the main coach path may write;
- the learner receives a one-screen plan before writes unless they asked for direct execution.
- the recap reports exact counts, supplement job IDs, confirmed or queued sidebar navigation, and 5–12 verification questions.

The separate external voice pack uses a progress cursor on every reply. It names the current item, turn out of three and approximate time left. If the learner is still stuck on turn three, it asks for one analogy and one contrast, marks the card for revisit and advances. The pack accepts up to 100 cards and bounds a requested duration to 5–240 minutes. The external assistant follows these prompt instructions. The host does not enforce a token or monetary quota.

This means the 4-TA pass is an evidence-gathering stage, not a separate authority that can mutate the library independently.

## Alternatives considered

### Alternative A: Single omniscient coach

One assistant would be simpler and cheaper, but it is more likely to miss one of the four specialist failure modes: weak explanation, missed coverage, prerequisite disorder, or poor mastery assessment.

Rejected because the four roles are deliberately narrow and easier to verify.

### Alternative B: Let each TA write directly

This would reduce coordination, but it would create four independent writers and make merge conflicts and duplicate mutations likely.

Rejected because it would break the single-writer discipline around the learner's library.

### Alternative C: Unlimited follow-up rounds

More rounds could improve thoroughness, but they would also increase cost and let the conversation drift away from the learner's original goal.

Rejected because the value of a debrief comes from a bounded, high-signal summary.

## Consequences

The benefits are:

- each specialist audit is cheap and independently testable;
- findings are merged before mutation;
- the learner sees a bounded plan rather than endless model output;
- failure and stop states are explicit.

The costs are:

- four model passes are more expensive than one;
- a single-agent host must run them sequentially;
- the merge step must remove duplicates without dropping real findings.

## Unknowns at decision time

- Whether four specialists remain the right split as coaching features grow.
- Whether a cheaper model can handle all four audits without losing recall.
- Whether an external voice assistant reliably respects the three-turn limit when the learner gets stuck.

## Revisit when

Reopen this decision if:

- repeated debriefs show that one specialist consistently contributes no unique finding;
- cost becomes a major blocker;
- the merge step cannot prevent duplicate or contradictory recommendations;
- learners report that the debrief stops before their most important gaps are resolved.


## Evidence

- [Four-TA post-session workflow](../../skills/study-coach-team/SKILL.md)
- [Bilingual voice-pack progress and circuit breaker](../../lib/contexts/study/voice-handoff.js)
