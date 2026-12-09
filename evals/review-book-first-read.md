# Review book first-read acceptance cases

A learner opens the review book before studying the course or doing practice questions. The section should teach how to reach the first answer and give the learner a chance to make the next judgment independently.

| Input or action | What to check |
| --- | --- |
| One historical case with several sources | Explain which claim each source supports. Trace copied accounts to their common origin. Show how to judge whether a second account supplies independent evidence. |
| Two comparable billing cases | Work through the first bill and teach the monthly reset before asking about the second. Keep the second answer after its question. Show how different monthly splits can yield different bills for the same total. |
| A learner checks a conclusion | Point to the source and the facts that fix the result. An unresolved condition should remain visible in the answer and the term card. |
| A reviewer receives a short, correct derivation | Check the calculation against the pages. Report a genuine missing teaching step as reading feedback. A footnote normalized by the application can be checked against the pages. |
| An incorrect result appears in both the text and a card | Flag the claim, identify the supporting fact and repair both occurrences. |

## Evaluation

The [two source packs](fixtures/review-book-first-read.json) include the original pages, the required concepts and the four criteria fixed before the blind reading. Supply pages and concepts to the writer; reserve the rubric for the reader. Use the same sources, model settings and number of attempts for every prompt. Hide model and variant identity when grading the resulting prose. Score each criterion 0 (absent or incorrect), 1 (partial) or 2 (met). Record a misleading sentence separately from a point where a learner could use more explanation.

On 2026-12-09, the two Go models each wrote both held-out lessons twice per finalist. The experiment used temperature 0.3, disabled reasoning and allowed 6,400 output tokens per request. The initial high-reasoning stress run exhausted the budget on all eight attempts. The following figures cover the same eight section builds for the original and selected prompts. They include the actual writing, review and up to two repairs with re-review.

| Measure | Original | Selected |
| --- | ---: | ---: |
| Blind first-draft points, HY4 Flash | 31/32 | 30/32 |
| Blind first-draft points, DeepSeek V4.1 Flash | 30/32 | 30/32 |
| First drafts with a misleading conclusion flagged by the blind reader | 3/8 | 0/8 |
| Sections passing product checks by the stopping point | 4/8 | 7/8 |
| Calls | 36 | 20 |
| Uncached input tokens | 77,380 | 38,928 |
| Total tokens | 148,623 | 67,994 |

An intermediate prompt scored 32/32 with HY and 26/32 with DeepSeek. The selected prompt balanced the two models. One DeepSeek billing section still reached the repair limit. Both models caught the implanted throughput error and corrected it in both the text and the card. DeepSeek also rejected a correct short derivation. Blind reading was model-assisted. Learning gains for real beginning students remain unmeasured.

This note records the acceptance cases and observations for future changes. The local comparison protocol and scoring rubric preceded held-out evaluation. This repository note was assembled after the experiment.
