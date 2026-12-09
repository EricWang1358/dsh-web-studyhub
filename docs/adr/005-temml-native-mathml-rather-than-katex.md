# ADR-005: Temml native MathML rather than KaTeX

Date: 2026-12-09

## Status

Accepted

## Context

Interactive Companion lessons are compiled into self-contained HTML files. Those files are meant to work offline, print cleanly, and avoid a heavy runtime dependency.

The current implementation uses:

- `temml` to render LaTeX to MathML at compile time;
- a small CSS layer for layout;
- a browser-native MathML renderer;
- no KaTeX runtime in the generated companion.

If conversion fails or emits invalid MathML, the Companion template displays the escaped original TeX as MathML text. Legacy KaTeX macros remain a compatibility trade-off.

## Decision

Use Temml and native MathML for Interactive Companion lessons.

This means:

- formula rendering happens at compile time;
- the generated HTML does not require a large JavaScript math runtime;
- printing and zooming follow the browser's MathML implementation;
- the lesson file stays smaller and easier to distribute offline.

## Alternatives considered

### Alternative A: KaTeX in Companion HTML

KaTeX has a mature macro ecosystem and very consistent cross-browser rendering, but it would add a substantial runtime and stylesheet to every Companion file.

Rejected because it would undermine the self-contained, offline-first lesson format.

### Alternative B: Ship formulas as images

Images would make rendering visually uniform, but they would increase file size, lose text selection and accessibility, and make print scaling worse.

Rejected because MathML remains inspectable and accessible.

### Alternative C: Require a web renderer

This would allow a rich external math library, but it would make lessons depend on a network service or a bundled runtime.

Rejected because the product promise is an offline, self-contained lesson.

## Consequences

The benefits are:

- smaller self-contained lessons;
- no runtime math dependency in the generated file;
- better accessibility and text-level handling than images;
- printing and scaling remain browser-native.

The costs are:

- MathML rendering quality varies across browsers;
- some advanced KaTeX macros are unavailable;
- visual parity with the main UI is less exact.

## Unknowns at decision time

- Whether all target browsers have reached acceptable MathML rendering quality for the formulas StudyHub actually generates.
- Whether advanced macro coverage becomes a frequent learner request.

## Revisit when

Reopen this decision if:

- a supported browser renders generated MathML incorrectly often enough to hurt learners;
- advanced macro support becomes a primary Companion requirement;
- native MathML performance becomes worse than a bundled runtime at the required scale.


## Evidence

- [Companion rendering and export](../companions.md)
- [MathML conversion and fallback](../../lib/companion-template/mathml.js)
