# ADR-003: Grounded generation fault tolerance and citation anchoring

Date: 2026-12-09

## Status

Accepted. The generation flow retains both staged and one-pass paths.

## Context

StudyHub generates questions from source material. A generated card is only useful if:

1. its citation can be located in the original text;
2. it has one defensible answer;
3. it does not leak the answer;
4. it does not duplicate the same point indefinitely;
5. a failed generation does not corrupt the library.

The current chain uses:

- `schemastery` for external tool and job schemas;
- `jsonrepair` for bounded JSON recovery;
- `approx-string-match` for approximate citation anchoring;
- deterministic local checks before model review;
- an independent review pass before publication.

The November one-pass proposal traded fewer model calls for a simpler generation path. The current scenario preset selects standard density with one-pass depth. Eligible quiz coverage uses the one-pass writer. Other question kinds and ineligible requests keep the applicable staged or fallback route.

## Decision

Keep the tolerant, grounded chain as the production path:

1. validate the model reply locally;
2. parse strict JSON, normalize malformed escapes where possible, then run bounded JSON repair before validating the resulting deck structure.
3. verify citations against source text;
4. run deterministic structural checks;
5. perform one independent review;
6. refuse to publish a card that still fails.

The chain checks that a citation resolves to a passage. Deterministic anchoring alone cannot establish that the passage supports the question or answer.

## Alternatives considered

### Alternative A: One-pass generation

The plan's measurements show lower model-call cost and sometimes better coverage, but also more repeated points, more visible answer leakage in early rounds, and lower blind-review value scores.

Adopted for eligible quiz coverage with additional safeguards. Other routes retain the staged writer pending broader quality evidence.

### Alternative B: No repair, strict JSON only

This would simplify the pipeline, but it would reject every reply with a minor formatting flaw and increase model retries.

Rejected because bounded JSON repair is cheaper and more predictable than another model call.

### Alternative C: Publish without citation verification

This would reduce latency and avoid some retries, but it would break the core product promise that every question can be traced back to its source.

Rejected because it would trade product integrity for throughput.

## Consequences

The benefits are:

- citations are anchored to source text before publication;
- malformed JSON can often be recovered locally;
- duplicate and unsupported cards are rejected;
- the learner still reviews a draft before publication.

The costs are:

- staged routes make more model calls than the one-pass writer.
- the repair path needs explicit limits;
- widening one-pass eligibility requires evidence from the routes it would replace.

## Unknowns at decision time

- Whether one-pass generation can reach the current blind-review quality with stricter deterministic checks.
- Whether a single review pass is enough across more model families.
- Whether citation approximation remains reliable after source text revisions.

## Revisit when

Reopen this decision if:

- a repeatable quality and cost comparison supports widening or narrowing one-pass eligibility;
- model cost becomes the primary product blocker;
- citation anchoring starts failing more than a small, measured share of valid questions.


## Evidence

- [One-pass proposal and recorded decision](../plans/2026-11-21-feat-one-pass-generation-plan.md)
- [Default generation presets](../../lib/contexts/generation/presets.js)
- [One-pass eligibility and routing](../../lib/one-pass/route.js)
- [Generation parsing and deck validation](../../lib/generation.js)
- [Job schema contract](../../lib/jobs/contract-schema.js)
