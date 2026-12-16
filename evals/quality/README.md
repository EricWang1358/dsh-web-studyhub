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

The fixed sample measures scorer behavior. Human review of 30 model outputs is still required to calibrate the 0.5 threshold and estimate false rejection of supportable paraphrases. Question and answer correctness remain part of the human evaluation in #1547.

## Calibrate with an independent reviewer

Use one unabridged `runner.json` from the comparison below or an authorized nightly run. The counts in the published smoke report, a disabled nightly receipt and the synthetic baseline cannot supply the original cards. These steps run offline and never start generation. Use a fresh output path.

    node evals/quality/calibration.mjs prepare runner.json review.html

Give only `review.html` to the reviewer. It contains the public excerpts and generated text. Keep the raw report with the coordinator. Open the file locally and judge each proposed citation against the excerpt, answer and explanation. A faithful direct quote must support the claim. A faithful restatement is a paraphrase. Mark missing, unrelated or insufficient evidence unsupported. Save a draft before closing and import it into the same file to resume. Export the final JSON once every reference is labelled.

    node evals/quality/calibration.mjs score runner.json decisions.json

Use the actual download path in place of `decisions.json`. Scoring recomputes the packet from the original file, verifies the frozen source hashes and ordered target prefix, and rejects incomplete, duplicate, unknown or mismatched decisions. Changing the report requires a new packet. The summary leaves out source text and model output.

- The pool covers the common completed prefix of the arms. Count the one-pass reply once even when the hard filter was run. A hard-only run uses its retained cards. Drop cards without a question and an unambiguous answer. Keep the first occurrence of each normalized question and answer pair. Take the first 30 distinct pairs in SHA-256 order. Fewer than 30 stops preparation. This sample describes reviewable outputs. Refusals and balanced per-arm comparisons require the full runner report.
- Judge each citation separately. A card with no citation contributes one missing reference. The normal coordinate checks and intersection-over-union rule run at 0.5. The same votes are also summarized at 0.25 and 0.75 for comparison. The runner threshold stays unchanged.
- `missRate` divides missed direct support and paraphrases by all reviewer-supported references. `paraphraseMissRate` uses only paraphrases. `falsePositiveRate` divides accepted unsupported citations by all reviewer rejections. Empty denominators give null. The disagreements list uses one-based card and citation numbers with the best eligible span overlap, or null when unlocated.
- Archive the report revision, packet ID, review date, counts, disagreements and threshold rationale alongside the review. Have the reviewer check boundary cases against the original sheet before publishing anonymized examples. Fixture tests establish the arithmetic only. A real 30-card calibration is still pending.

## Compare the generation strategies

Run the zero-call plan first:

    node evals/quality/run.mjs --config all

The default smoke set freezes 20 target IDs, including four isolated negative headings. `--subset full` uses all 120 manifest targets. `--limit N` chooses a fixed prefix for a paid-call pilot. All arms receive the same isolated source excerpt for each target and a one-question quota. The plan records the source hashes and repository revision. It refuses changed source bytes before any model call. These excerpts are a controlled fixture, so the result does not estimate full-document coverage or question usefulness.

- **Batch** invokes the production staged assessment generator with its planner, answer blueprint, writer and independent editor.
- **One pass** invokes the production one-pass writing prompt once. The evaluation reads its candidate payload without the production portion's subsequent editorial review and rewrite steps.
- **One pass with hard checks** evaluates the same one-pass reply, filters missing citations and invalid single-choice options, rejects repeated normalized objectives or quotes across the run, and observes the one-question quota. The original authoring call is shared between the two one-pass arms. Both arms attribute its receipts for comparison. The total usage ledger counts it once.

The report scores citation coordinates and the provisional anchor-overlap rule separately from local usability. Early-stage or final output failures remain unresolved unless the batch planner explicitly says that evidence is insufficient or the one-pass author returns an empty cards array. Cards rejected by filtering are not model refusals. The two schema rates count author replies only and compare the parser before and after enabling its JSON repair fallback. The schema probe checks the author envelope and required card and option fields. The runtime still makes its own acceptance decision. p95 is the nearest-rank elapsed attempt time on the matched sample, including actual network and allowance checks. For a partial run, summary metrics use the common completed prefix. Per-row results and the usage totals still record work outside that prefix.

## Live Go pilot and budget

Use Node 22 with the project dependencies. Set the existing `OPENCODE_GO_API_KEY_2` environment variable before opting in. A missing key produces a skipped report with exit status 2. Use OpenCode Go with extra usage disabled when the run must stay within the subscription. The following example bounds one matched target and at most six inference requests:

    node evals/quality/run.mjs --live --config all --limit 1 --budget-usd 0.10 --input-usd-per-million 1 --output-usd-per-million 1 --max-input-tokens 32768 --max-output-tokens 8192 --request-cap 6

The runner fixes `hy4-flash` and high reasoning effort for every stage and keeps the provider defaults for temperature and seed. The two rate flags set conservative USD-per-million shadow-accounting rates. They are neither the actual bill nor provider pricing metadata. Every live run requires an explicit ceiling, rates, token limits and request cap. Before an inference, the client checks the remaining budget against the full per-request reserve and refuses prompts whose UTF-8 byte bound plus protocol allowance would exceed the input reserve. The provider receives a completion token limit. The client checks rolling, weekly and monthly Go allowance before each inference. All three windows must be healthy and below 95%. Usage and billing status are checked again from the inference receipt, and measurement stops on missing usage, an unexpected billing source, a positive provider-reported charge or an exceeded reserve. The allowance check and inference are separate provider operations.

Receipt costs distinguish the provider's reported charge, list cost and allowance. A missing charge is recorded as unknown. A request sent without a valid receipt retains its reserve as unknown liability. No HTTP failure is retried. The staged generator may request a bounded protocol correction, which passes through the same request and budget checks as its first call. Ctrl+C aborts the pending request and emits the partial JSON report. Running again without `--resume` starts a new measurement. Redirect standard output to retain a report and leave standard error visible for progress.

In a smoke run, a one-pass reply with empty content counts as unresolved when Go reports a zero charge and a length stop with both output and reasoning tokens at the request's completion limit. The receipt counts once, and both one-pass arms record an invalid schema check before the comparison continues. Ordinary empty replies, incomplete receipts, billing errors, HTTP failures and empty batch replies retain their stop behavior.

For a stopped smoke with an already completed batch row and a fully receipted one-pass reasoning-length stop on the same target, append `--resume <stopped-report.json>` to the original arguments. Omit `--live` first to validate the checkpoint and see the next sample index without inference. The live continuation carries forward the old receipts and consumes only the remaining portion of the original USD and request caps. It preserves existing cards, timings and outcomes, and treats the spent empty reply as unresolved using its receipt latency. It requires reported zero Go charges and preserves the existing allowance and transport stops. Save the combined report to a new path. A successful inference leaves a local claim file beside the input to prevent accidental reuse of that checkpoint. A stop before any new inference releases the claim.

New batch schema checks use the staged author's quiz envelope and author-owned fields, with strict JSON before repair. Earlier batch reports only kept booleans from a probe for the wrong shape. Earlier original checks in both arms already performed some repairs. A resumed report excludes those old checks from the relevant denominators and records the counts in `resumedFrom`. Earlier one-pass repaired checks and the historical citation and usage records remain available.

Offline verification:

    node --test tests/quality-runner.test.mjs tests/quality-judge.test.mjs

See the [first matched live pilot](report-2026-12-09.md) and the [20-target live smoke](report-2026-12-09-smoke20.md). Human calibration on 30 outputs remains open.

## Nightly smoke and archive

The `citation-quality-nightly` workflow runs on `main` at 03:23 UTC or on manual dispatch. It uses all 20 frozen smoke targets and all three arms. It produces a job summary and an artifact named `citation-quality-<run-id>-<attempt>` with `nightly.md`, `nightly.json` and, when the live runner starts, `runner.json`. The runner report includes revision, model, samples, per-arm scores, the raw generated cards from the public fixtures, and usage receipts. GitHub keeps artifacts for 14 days.

The workflow starts disabled. The repository owner can enable it with these Actions settings:

- Variable `QUALITY_NIGHTLY_ENABLED` set to `true` and an authorized variable `QUALITY_NIGHTLY_BUDGET_USD` holding the per-run USD shadow ceiling. The fixed input and output reserve rates are each $1 per million tokens. A single request reserves up to $0.04096.
- Variable `QUALITY_NIGHTLY_REQUEST_CAP` holding a positive maximum number of inference requests per run. The workflow also interrupts the live command after 45 minutes and terminates it 15 seconds later if it has not exited. GitHub serializes runs for this workflow. A manual rerun starts a new measurement under the same bounds.
- Variable `QUALITY_NIGHTLY_MIN_RATES` holding a JSON object with `precision`, `recall`, `originalValidRate`, `repairedValidRate`, and `negativeRefusalRate` as numbers from 0 through 1. Choose floors using comparable live measurements with the full smoke set. Every arm is evaluated against the floors. The one-target pilot does not establish these thresholds.
- Secret `QUALITY_NIGHTLY_GO_API_KEY` containing a credential explicitly authorized for hosted CI. Use a Go account with extra usage disabled for subscription-only runs. The workflow maps it to the runner's key variable only for preflight and inference.

Disabled runs publish a status without inference. Enabled runs fail on missing configuration, incomplete or stopped measurement, timeout, missing Go receipts, an unavailable rate, or a rate below its floor. The gate treats a measured zero as a value and a rate without a denominator as unavailable. Check the job summary for the gate outcome and the runner report for spend and partial metrics. Full runs remain manual. Use the same live flags with `--config all --subset full --budget-usd <authorized-amount>` and an explicitly authorized larger request cap if needed.
