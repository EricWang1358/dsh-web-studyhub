# Golden citation set

The #2506 offline fixture contains 12 Wikipedia excerpts, 108 eligible citation targets and 12 negative targets across computing, humanities, math and physics. Each excerpt is adapted from the revision in [sources.json](sources.json). That manifest records the article title, revision link with access to the edit history, and CC BY-SA 4.0 license. The local excerpts and derived target text are distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Edits include excerpting, flattening formulas and one table into text, and inserting a synthetic page break at the start of line six. The adapted text also clarifies the Renaissance period and Newton's first law. Negative samples are headings presented in isolation.

Offsets are absolute UTF-16 code units into the LF-normalized fixture file, with an exclusive end. Pages start at 1, and `pageEnd` is inclusive. The source manifest stores the SHA-256 of the exact file bytes, the UTF-16 length and the page boundary offsets.

Run `node evals/golden/validate.mjs` to verify hashes, offsets, fixture counts, page ranges and unique IDs. `node evals/golden/build.mjs` regenerates the manifests from the local source files and the fixed target layout. A clean checkout should produce the same manifests.

Inspect a cross-page formula, a single-page formula and a negative heading:

    node evals/golden/validate.mjs --sample math-limit-005
    node evals/golden/validate.mjs --sample physics-ohms-law-003
    node evals/golden/validate.mjs --sample math-limit-010

This fixture exercises the A-step artifact and validator. Lecture-note samples, original page boundaries and a manual adjudication of the labels remain follow-up evidence for #2506.
