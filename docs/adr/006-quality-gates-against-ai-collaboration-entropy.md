# ADR-006: Quality gates against AI-collaboration entropy

Date: 2026-12-09

## Status

Accepted

## Context

StudyHub is developed with AI assistance. That increases implementation speed, but it also increases the risk of:

- accidental cross-layer imports;
- large monolithic files;
- silent dependency creep;
- performance regressions that tests do not notice;
- UI bundles that grow with every feature.

The repository already uses several gates:

- root ESLint with `--max-warnings=0`;
- architecture boundary tests;
- bundle closure and dependency-budget tests;
- performance budget tests;
- package-level type checks for the terminal UI;
- the changed-file guard with an 800-line default and an advisory CI observation period through 2026-12-13.

## Decision

Keep architecture, dependency and performance checks automated. Local verify runs lint, tests and build. Local verify:fast includes a root type check. GitHub Actions runs the root type check as a separate step on the full, DSH and UI-CSS routes. The full and TUI routes also run the terminal package's own lint and type checks.

This means:

- architecture boundaries are checked, not only described;
- heavy dependencies must stay lazy where the UI requires it;
- performance regressions use deterministic counters where possible;
- file-size growth is reported before it becomes a hard blocker;
- the QA scripts exercise individual journeys. Visual fit, live host behavior and real provider output still require the corresponding environment and a targeted run.

## Alternatives considered

### Alternative A: Rely on code review only

Review can catch many issues, but repeated AI-assisted changes make manual review the bottleneck and let structural drift accumulate silently.

Rejected because it does not scale with the current development style.

### Alternative B: Turn every threshold into a hard failure immediately

Hard gates are useful for proven invariants, but premature hard limits would block unrelated work before the codebase can be brought under control.

The changed-file check is advisory during the observation period while its baseline stabilizes.

### Alternative C: Move all checks to a release audit

Release-time audits catch regressions late, when they are expensive to unwind.

Rejected because AI-assisted changes need feedback in the working tree and in CI.

## Consequences

The benefits are:

- cross-layer regressions are caught early;
- bundle growth is visible;
- deterministic performance paths can be protected;
- large files are tracked before they become unmanageable.

The costs are:

- more tests and scripts to maintain;
- some checks are advisory and need follow-up;
- gates require evidence, not just a green build.

## Unknowns at decision time

- Which performance thresholds should become hard gates rather than advisory.
- Whether the current 800-line limit is the right long-term ceiling.
- Whether additional type coverage should be enforced incrementally or through a stricter default.

## Revisit when

Reopen this decision if:

- a gate repeatedly blocks valuable work without catching real regressions;
- a bypassed gate causes a user-visible regression;
- the repository adds a new architecture boundary that the current tests do not model.


## Evidence

- [Local verification scripts](../../package.json)
- [GitHub Actions routing and advisory step](../../.github/workflows/verify.yml)
- [Changed-file policy and exemptions](../../scripts/qa/file-size-guardrail.mjs)
