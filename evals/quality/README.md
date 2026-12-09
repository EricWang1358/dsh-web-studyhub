# Offline citation quality baseline

The scorer evaluates anchors in the fixed #2506 fixture. An anchor must name the source and specify an in-bounds interval whose pages agree with the source manifest. Matching uses the intersection divided by the union of the predicted and gold intervals on that source, with a provisional threshold of 0.5.

- Precision divides matching eligible predictions by all eligible predictions. Invalid coordinates and generated answers to a negative probe count as misses.
- Recall divides unique matched gold anchors by all eligible gold anchors in the selected sample.
- Negative refusal divides inputs that received an explicit refusal by negative inputs with a recorded attempt. Each attempt for that input must be an explicit refusal. A failed or unresolved attempt cannot count as a refusal. Record the probe's target ID even if its response cites a different source.
- Original and repaired schema rates divide successful checks by checks recorded as true or false at each stage. A missing check stays outside that stage's denominator.

A metric with no denominator is null. The JSON response includes denominator counts to expose missing attempts and schema checks.

Run the offline checks:

    node evals/golden/validate.mjs
    node --test tests/quality-judge.test.mjs
    node evals/quality/offline-baseline.mjs

The baseline uses 30 fixed IDs, exact gold spans and synthetic refusals. Changing just the declared pages of a cross-page anchor drops precision and recall from 27/27 to 26/27. Unit cases also cover a supported partial span and invalid source, offset and refusal inputs.

The fixed sample measures scorer behavior. Human review of 30 model outputs is still required to calibrate the 0.5 threshold and estimate false rejection of supportable paraphrases. Question and answer correctness remain part of the human evaluation in #1547. C and D require real batch and one-pass adapters, hard checks for the third group, budget enforcement, the Markdown/JSON comparison and a scheduled smoke run.
