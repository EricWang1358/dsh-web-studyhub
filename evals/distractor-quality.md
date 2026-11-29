# Choice distractor comparison for #1643

Each arm requests eight questions by default from the same statistics notes with the same coverage target, language and model. `scenario` uses current one-pass generation. `blueprint` uses staged generation. `scenario-misconceptions` adds the shared learner-misconception instruction to one-pass writes only and keeps the wrong-options-first instruction. All arms use the normal gates, repair and review steps. Each arm starts with a fresh library and caps model requests at 80.

Run the offline smoke check with the synthetic model.

```powershell
node evals/distractor-quality.mjs --fake --out output/distractor-smoke
```

For data collection, supply an approved model adapter. It must export `complete(system, prompt, execution)`, respect `execution.signal`, report provider usage through `reportUsage`, and may export a string `model` with the route and version. Use one fixed route for all arms. The adapter receives `execution.evalArm` to associate native usage and cost evidence with each arm. Only include the fields the provider reports. The run directory must be new.

```powershell
node evals/distractor-quality.mjs --model-module <approved-adapter.mjs> --out output/distractor-real
```

Use `--sources <file>` to supply a fixed JSON array of authorized synthetic notes, each with a `title` and `text`. The organizer records the SHA-256 of the source file. `--count <n>` sets the request and maximum packet size per arm. Keep the source file and request settings identical across the arms of a round.

Give each course reviewer an independent copy of `reviewer.json` and the notes. Keep `organizer.json` and `organizer-checkpoints/` private. Ask reviewers to identify the correct answer independently and to mark each alternative they consider wrong as plausible (`true`) if it follows a recognizable learner misconception, implausible (`false`) if it can be discarded without the tested knowledge, or unsure (`null`). Record the chosen answer, ambiguous stems and disputed keys separately. The organizer's `correctOptionIndex` is zero-based in the shuffled packet. After review, report the count of rated distractors and the proportion marked plausible per arm, plus ambiguity and disagreement counts. If fewer than 20 usable questions are generated, report the shortfall and collect another fixed set for all arms before drawing conclusions.

The organizer reports the production calls’ recorded review verdict counts, including re-reviews. These count decisions across attempts. The one-pass duplicate check also runs in the review stage and contributes to `reviewCallsWithoutCounts`, since it returns groups rather than verdicts. A missing review count stays unknown. `retainedWithReview` counts final questions with a matching production review fingerprint.

`recordedOmissions` counts entries in the draft’s saved omission list, which can include duplicates. An explicit empty list gives zero. An absent list gives `null`. A target can drop out before a card reaches review. The private `gate.failures` and `gate.auditOmittedIssues` preserve the draft’s failure messages and each part’s audit diagnostics, including reasons given for upstream exclusions. A single exclusion can appear in both places.

Report planned and retained counts separately, alongside provider token buckets, calls with missing usage, elapsed milliseconds and any cost explicitly reported by the provider. A default change requires real generation and blinded human ratings.
