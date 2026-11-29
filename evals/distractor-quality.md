# Choice distractor comparison for #1643

Each arm generates up to eight questions from the same statistics notes with the same coverage target, language and model. `scenario` uses current one-pass generation. `blueprint` uses staged generation. `scenario-misconceptions` adds the shared learner-misconception instruction to one-pass writes only and keeps the wrong-options-first instruction. All arms use the normal gates, repair and review steps. Each arm starts with a fresh library and caps model requests at 80.

Run the offline smoke check with the synthetic model.

```powershell
node evals/distractor-quality.mjs --fake --out output/distractor-smoke
```

For data collection, supply an approved model adapter outside the repository. It must export `complete(system, prompt, execution)`, respect `execution.signal`, report provider usage through `reportUsage`, and may export a string `model` with the route and version. Use one fixed route for all arms. The run directory must be new.

```powershell
node evals/distractor-quality.mjs --model-module <approved-adapter.mjs> --out output/distractor-real
```

Give `reviewer.json` and the notes to a course reviewer. Keep `organizer.json` private until scoring is complete. For each wrong option, fill `plausibleWrongAnswer` with `true` when it follows a recognizable learner misconception, `false` when a learner could discard it without the tested knowledge, or `null` when the reviewer is unsure. Record invalid keys or ambiguous stems separately. Give each reviewer an independent copy. Report the count of rated distractors and the proportion marked plausible per arm, plus ambiguity and disagreement counts. If fewer than 20 usable questions are generated, report the shortfall and collect another fixed set for all arms before drawing conclusions.

Compare retained questions per planned question, model calls, and token buckets per retained question. Use the provider's prices for the run date to convert token buckets to cost and report missing usage as missing. The offline smoke check validates routing and output structure only. A default change requires real generation and blinded human ratings.
