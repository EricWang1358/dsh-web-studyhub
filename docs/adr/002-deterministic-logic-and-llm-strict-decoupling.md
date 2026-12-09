# ADR-002: Deterministic logic and LLM strict decoupling

Date: 2026-12-09

## Status

Accepted

## Context

StudyHub has two very different kinds of work:

1. **Deterministic study operations** that must always give the same result for the same input.
2. **Probabilistic generation and coaching** that depend on a model provider.

The deterministic side includes:

- FSRS-6 scheduling uses ts-fsrs in `lib/sm2.js`;
- retrieval and local search in the materials context;
- mistake triage and mastery calculations;
- snapshot and library projection.

The probabilistic side includes:

- question generation;
- independent review;
- coaching replies;
- audio proofreading and translation.

The product already separates these paths operationally. Read-only study actions do not require a model call, and generation declares that it does.

## Decision

Keep deterministic study logic local and model-free. Only generation, review, coaching, and other explicitly model-assisted features call an LLM.

This means:

- answering, scheduling, searching, and mistake triage remain reproducible and free;
- a missing model key still permits local review, scheduling, and lexical search;
- deterministic code paths do not depend on provider availability or latency;
- model-assisted paths are clearly labeled and separately tested.

## Alternatives considered

### Alternative A: Let the model decide routing and scheduling

This would simplify some prompt design, but it would make review scheduling and mistake triage less predictable, harder to test, and dependent on a paid service.

Rejected because the learner's daily study loop must stay reliable and offline-capable.

### Alternative B: Put every operation behind a model call

This would create a single uniform interface, but it would make the product unusable without a model and would make deterministic regressions harder to isolate.

Rejected because it collapses two different reliability classes into one.

## Consequences

The benefits are:

- deterministic regressions can be tested without a model;
- review and study remain free and predictable;
- model-provider failures do not break local study;
- tests can pin exact scheduling and triage behavior.

The costs are:

- more code must be maintained locally;
- some edge cases require explicit deterministic rules;
- model-assisted quality still needs separate evaluation.

## Unknowns at decision time

- Whether future coaching features can remain sufficiently useful without moving more decision-making into the model.
- Whether some local rules need richer structured model output to avoid overfitting to prompt phrasing.

## Revisit when

Reopen this decision if:

- a deterministic rule becomes too brittle for real learner behavior;
- the model can provide a substantially better triage or scheduling result that justifies a new cost and dependency;
- offline study becomes impossible to maintain with the current rules.


## Evidence

- [FSRS-6 scheduling](../../lib/sm2.js)
- [Local retrieval implementation](../../packages/studyhub-retrieval)
