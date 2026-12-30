# Question generation and quality checks

[中文](assessment-quality.zh-CN.md)

This page explains which checks run when StudyHub writes questions from your sources, what publishing a draft does and does not check, and where the limits are.

In short:

- **Generate from sources** (on the **Create deck** page) runs every question through evidence extraction, answer preparation, writing with a self-check and one independent review. Only questions that pass reach the draft.
- **Publish and practise** on the draft page publishes at once with structural checks only. It does not wait for a model review. Questions without a current review record are marked **Not automatically reviewed**.
- [JSON decks you import](json-import.md) and questions saved through `ingest` do not go through this pipeline.
- A passed review does not prove a question is factually correct. Check the sources before you rely on it.

## How generation works

The pipeline covers **Quiz + flashcards**, **Single choice**, **Multiple choice**, **True/False**, **Flashcard**, **Open response** and **Fill in the blank**, including questions written from converted PDFs. **Case paper** has its own workflow, which this pipeline does not change. For **Single choice** coverage runs, StudyHub defaults to the one-pass strategy (`strategy: 'one-pass'`); other question types, non-coverage runs and staged mode use the four-stage pipeline below.

StudyHub splits a request into batches of up to 5 questions by default. Knowledge extraction runs once for each group of selected pages. After that, up to 4 batches run at the same time by default (you can set 1–8). Adjust [question defaults and generation pace](generation-agents-sidebar.md#what-a-generation-task-does) in **Settings › Question and note preferences**.

1. **Extract knowledge points.** The model finds valuable facts, rules, mechanisms or boundaries and quotes the passages that support them, word for word. It does not design questions, scenarios or distractors at this stage. Code confirms that every quote exists in the selected sources before any later stage uses it. If the sources support fewer points than you asked for, the valid ones are kept: the requested count is a ceiling, not a quota.
2. **Prepare answers.** For each verified point, the model first gives a concrete answer and a derivation that can be checked. Then it adds the scenario conditions the question needs, plus the options, rubric or blanks for the question type. A constructed scenario must state its assumptions and must not invent subject-matter facts. If an application is not supported, it is narrowed to a supported recall question or dropped. Code checks the answer structure before writing starts.
3. **Write and self-check.** One author call writes the stem, hint and explanation and revises them. Each question must name the verified point it tests. Code then copies that point's objective, citations, answer and scoring fields onto the question; a missing, unknown or duplicate link fails. Code also checks structure, citation locations, answer leakage and whether the learner can see all the context the question needs.
4. **Review independently.** A separate call sees the material, the knowledge points, the answer plans and the candidate questions. It checks each question for self-contained context, answer leakage, option quality, learning value, evidence support and explanation quality. It also checks that the cited passage really supports the answer and the decisive scenario conditions. An explanation must show how the conditions lead to the answer and where the common mistakes lie. Restating the answer, or option notes that only say true or false, fails. A question without a complete check record, or with any failed dimension, does not pass.
5. **Keep what passed.** Only accepted questions stay. Reasons for omitted points and rejected candidates are recorded.

Answer preparation, writing and independent review share clear-expression guidance for Chinese, English and bilingual content. They prefer short, direct sentences, explicit conditions, stable technical terms and comparable option wording. Explanations connect the conclusion to the cited rule, scenario conditions and relevant mistakes. Negation, exceptions, units and necessary reasoning take priority over brevity. Quotes stay verbatim, and writing or reviewing cannot replace verified answer fields. This borrows clarity principles from controlled technical writing; it does not impose the ASD-STE100 English dictionary or hard word limits. It adds no model call and does not guarantee factual correctness or a higher acceptance rate.

Rules that hold across these stages:

- The author's self-check is never an approval. Only the independent review approves a question.
- A defect counts against the question it belongs to. A batch-level problem that cannot be pinned on a question is not ignored.
- If the author's JSON is damaged, complete questions recovered from it still need the independent review.
- Neither normal generation nor [supplementation](supplementation.md) repairs questions automatically, reviews them a second time or writes extra questions to reach the requested count. An unreadable or incomplete review is a protocol failure, not a reason to review again.
- If you turned on the experimental Jev review replacement (off by default), Jev may judge some candidates in place of the model review, and the draft records which ones. See [Jev](jev-experimental.md).


### Structured review replies (version 2)

The independent question editor now requests `schemaVersion: 2`, a short `summary`, one entry per requested card in `checks`, and a `findings` array. Each check keeps the six existing dimensions and an explanation. A pass needs no finding. Only option quality for a card without options can use `na`. Each failed or suggested dimension needs at least one finding with a matching card ID, dimension, severity, code and nonempty text.

| Severity | Check status | Code and dimension |
| --- | --- | --- |
| blocker | fail | FACT_ERROR or QUOTE_FORMAT for sourceSupport, ANSWER_LEAK for answerLeak, MISSING_CONTEXT for selfContained, BAD_OPTION for optionQuality, LOW_VALUE for learningValue, EXPLANATION for explanationQuality |
| suggestion | suggest | WORDING for the dimension to improve |

Only a group consisting entirely of QUOTE_FORMAT findings for one card's sourceSupport can be softened, and only if every citation is locally verified. A missing source or concurrent factual error keeps the block. Changing the tone or mentioning another card in the text cannot move a finding to it.

The reader rejects unknown versions, mixed formats, incomplete checks, duplicate card IDs and contradictory statuses. A malformed versioned reply can use one correction inside the existing retry budget. If it still fails, generation keeps the authored candidates for retry and a reviewed publication keeps the batch unchecked. Old unversioned replies still use the compatible reader and may salvage complete checks after truncation. The stored audit stays at version 3. To roll back the producer, request the original unversioned checks, issues and suggestions in the independent editor and its re-ask. No library migration is required.

The bilingual legacy replay below covers the unversioned reader. `node --test tests/structured-review.test.mjs tests/draft-publish.test.mjs tests/draft-publish.runtime.test.mjs` exercises the structured reader with a deterministic model, including a mixed legacy/structured recovery. Model-specific behavior and independent human agreement remain unmeasured.

In a small local Qwen3 4B Instruct 2507 Q4_K_M exercise (temperature 0), a concrete reply example improved initial schema acceptance from 0/6 to 4/6. All six replies decoded within the correction budget. The final prompt caught both reversed answers and the English hint leak but the model missed the Chinese hint leak. Both publication implementations rejected the copied hint before making a model call. The six cases are two language versions of three synthetic FIFO questions used during tuning, without independent adjudication. The example lengthens a review prompt by 792 characters in the recorded generation fixtures. The foreground publication fixture still makes one call, with 575 simulated cache-read tokens instead of 395.

### Review severity replay

The [fixed fixture](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/evals/assessment-quality/cases.mjs) for [#2517](https://github.com/EricWang1358/dsh-web-studyhub/issues/2517) exercises the current [review parser](../lib/assessment-quality.js) without model calls. It uses 14 hand-labeled review patterns against 10 [synthetic source topics](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/evals/assessment-quality/topics.mjs) in English and Chinese. These combinations produce 280 records. The labels describe the evidence in the source, question and review, independent of the parser's answer. The patterns draw on the existing [review severity tests](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/tests/generation-review-severity.test.mjs) and the [review rubric](../lib/prompt-order.js). The text is original synthetic material with no learner records, model logs or personal data.

The ID `review-<topic>-<language>-<pattern>` identifies each row. Eight topics form the 224-record development split. Two whole topics form the 56-record holdout in both languages. The holdout shares review patterns with development and is available for independent spot checking. It cannot estimate performance on unfamiliar wording or real model output.

Read a row's source, question and answer first, then classify the consequence. An unsupported answer, a hint that gives the answer away, an unlocated quote or unverifiable source evidence is a blocker. Prose improvements on an otherwise usable card are optional, even when the reviewer put them in `issues` or used `fail`. A punctuation complaint with an otherwise identifiable source quote is a format finding. An omitted check or malformed `issues` field is invalid and must fail closed. For disputed classifications, compare the paired cases that hold review wording fixed while changing the quote or removing its source. A short quote fails the citation evidence requirement even if its text appears in the source. The fixture's expected labels and rationales are provisional until independently checked.

Run from a checkout with the project dependencies installed:

    node evals/assessment-quality/replay.mjs --fixtures
    node evals/assessment-quality/replay.mjs --details
    node evals/assessment-quality/replay.mjs

The first command recreates the anonymized specimen list from the versioned templates. No cleaning or log export is needed for these inputs. The second gives each acceptable or blocked result, the original parser findings and the gold rationale. The third summarizes both languages and both splits. A downgrade is a true blocker returned as a suggestion or format finding without any blocker. The denominator is all true blockers. Omitted findings, false blockers on valid non-blockers and invalid replies are separate counts.

On baseline `b7c60e580` with Node 22.22.3 on Windows, this synthetic replay observed:

| Layer | Cases | True blockers | Downgraded to suggestion | Non-blockers reported as blockers | Invalid replies accepted |
| --- | ---: | ---: | ---: | ---: | ---: |
| Development | 224 | 112 | 32 | 16 | 0 of 32 |
| Holdout | 56 | 28 | 8 | 4 | 0 of 8 |
| Total | 280 | 140 | 40 | 20 | 0 of 40 |

In both languages, the parser downgraded 20 blockers written as polite corrections with all dimensions marked pass and 20 leaked answers presented with a concession. It blocked 20 optional improvements without a recognized suggestion cue. It treated 20 verified punctuation differences as format findings. The same complaints with a false quote, no source, or too short a quote blocked all 60 cases. These constructed rates measure replay behavior on named cases and give no estimate of model or production error rates.

In 5.9.6, a polite opening alone no longer lowers the severity of an issue. Only clear editing requests qualify. A conceded hint still blocks when the card itself reveals the answer. Each failed check needs its own evidence, so a punctuation note cannot clear a separate finding. The review format and retry policy are unchanged. Replaying the same 280 examples on Windows with Node 26.15.1 downgraded 0 of 140 blockers, blocked 0 of 100 valid non-blockers and accepted 0 of 40 invalid replies. The holdout reuses the development wording patterns. This is a regression check only. Real-model false positives and false negatives still need independent labels.

To measure supplied review receipts offline, run `node evals/assessment-quality/measure.mjs <receipts.json>` from a checkout with project dependencies installed. Use data already authorized and anonymized for evaluation. The manifest defines the evidence, targets and available responses.

- `schemaVersion` is `1`. Set `evidence` to `synthetic` for constructed labels or `human-labeled` for independently adjudicated labels.
- `models` lists unique model versions. `cases` lists the same preselected inputs for each model. Each case has an opaque `id`, `language` (`en` or `zh`), a `deck` with one candidate card, its `sources` with IDs and text, and `label` (`blocker`, `suggestion`, `format`, `pass` or `null` for unresolved labels). Keep the card ID, kind, citations and source IDs consistent with the supplied review so local quote checks evaluate the same evidence.
- `receipts` holds at most one first response per `{model, caseId}` as a `response` string. A missing row or a null response counts as unavailable. The generation path's parser reads each supplied response once, and a response that would need a re-ask counts as invalid. The command makes no model calls.

The JSON report contains aggregate counts by model and language, with no case IDs, raw review text, source text or prompts. Downgrade and false blocker rates use the full planned true-blocker and true-non-blocker denominators respectively. The report lists missing, invalid and unlabelled cases separately and returns null when no case in a denominator was assessed. For incomplete runs, the rates measure observed errors per planned case and remain lower bounds. A blocker with no returned finding has its own count. Reason codes describe the existing parser's findings, such as a verified quote or a reclassified failed dimension, and several reasons may apply to one case.

A still needs authorized review samples, a documented sanitization procedure for those samples and independent label adjudication. B needs three approved model versions and a budget, with unproduced or unlabelable outputs counted separately. Record the owner's choice about a stricter schema and whether to pay for one retry after measuring parse failures and costs. C applies that decision with explicit legacy-output behavior and a rollback point. D requires a separate review of the fixtures and, if the schema changes, an independent 100-case model check before deployment.

### True/false questions

A **True/False** question is one statement the learner judges true or false. It is stored as a choice question with exactly two options, `true` and `false`, in a fixed order, so practice, exams and the mistakes list grade it like a single-choice question. The rules for writing one are a single constant (`TRUE_FALSE_RULE` in `lib/assessment-quality.js`), given to answer preparation, writing and the independent review:

- One idea per statement.
- A false statement is a believable misconception or a confusion between neighbouring ideas from the sources. It is never a true sentence with "not" inserted and never an absurd claim.
- No absolute words (always, never, all) used only to signal that a statement is false, and no double negatives.
- True and false roughly balanced within a batch. When answer preparation returns 4 or more statements that are all true or all false, the program asks once for the later half to be rewritten the other way; it never drops a statement for this.
- The explanation quotes the evidence; for a false statement it gives the true statement.

### Course generation rules

A course can keep up to 12 **generation rules** of its own, one sentence of at most 200 characters each. Every generation for that course carries them: knowledge extraction, answer preparation, writing and the independent review receive them in the same requirements brief as the other generation settings. With sources longer than 4,000 characters the brief comes after the sources, so the cached part of the prompt does not change; with shorter sources the brief comes before them, so a change of rules also changes that short cached part. Questions written from a selected passage into a deck take the rules of that deck's course. A rule never overrides the evidence, the JSON protocol or the checks. Case papers do not take rules.

- **See them before a run.** “Preview what this run will ask for” (More options › Customise › This run only › Extra requirements; a local summary, no model call) lists the course rules on a row of their own, they count in the requirements the draft records, and the cost estimate before a run includes them.
- **Add one while practising.** Type a sentence in the **Improve question** box, or pick tags on the 👎 tray, then press **Make it a course rule**. The confirmation names the course and shows the exact rules before anything is saved. A text that is already a rule, is longer than 200 characters, or would make a 13th rule is not added, and the confirmation says why.
- **Change or delete them** on Create a deck under **More options › Customise › Always for this course** (saved with **Save course rules**), or in the course settings under **More settings › Generation rules**. Both edit the same list.
- **Which rules a run takes.** The effective rules for the course the run is for, as they are when the run starts. A parent course passes its rules down to its chapters, while a chapter's own rules do not pass up to its parent: a rule added while practising a chapter's questions is saved only to that chapter, and runs for that chapter use both its parent courses' rules and its own (up to 12 in total).
- **After a change**, the review of a draft reviewed under the old rules no longer counts, and the draft page says so. Reviewed publication reviews every question again against the rules as they are now. Quick publication asks no model, so it publishes those questions as **Not automatically reviewed**.

### Model calls

| Stage | Calls | Retries |
| --- | --- | --- |
| Extract knowledge points | 1 per page group | 1 correction; valid points are kept |
| Prepare answers | 1 per batch | 1 correction; valid items are kept |
| Write and self-check | 1 per batch | 1 retry for malformed JSON; complete questions are recovered from damaged output |
| Independent review | 1 per batch | None |

Extraction and answer preparation also re-ask once when a reply is not JSON at all.

### What the draft records

- The knowledge points, answer plans, reasons for omissions, the author's revisions and each question's review record.
- **Source coverage**: for each selected source, how many targets were planned and how many questions passed. Questions from a source do not mean the whole page or every point on it is covered.
- A batch that fails does not discard the questions from batches that passed.

### Progress and notifications

The job record shows each stage. Where DSH supports native subagents, the stages appear as subagents; otherwise the record shows the direct model calls (see [Background tasks](generation-agents-sidebar.md)). Stage output stays inside StudyHub. The main chat gets one final notification instead of stage JSON.

### Time limits

- Each generation-stage call: 10 minutes, whether it runs as a direct call, a one-shot subagent or a communicating subagent. Ordinary teaching calls keep their own limits.
- A whole generation job: 20 minutes of running time by default, adjustable to 5–180 minutes (or 0 for no limit) in **Settings › Question and note preferences** (for a coverage plan this is the limit of each round, and the plan as a whole has none). Time waiting in the queue does not count. Questions that already passed are kept.
- A timeout is not a quality rejection, and it does not guarantee the requested count.

In supplementation, when the time budget runs out, saved questions whose review records are still valid can be published without another model call. The job reports the shortfall. Cancellation, version conflicts, an archived target deck and later edits still block publishing the affected questions.

## Publish a draft

Each generated question stores a fingerprint of the content that was reviewed. Editing the question invalidates that review, and the draft shows **Not automatically reviewed** for it. Incomplete questions can stay in the draft; **Save & validate** saves without publishing.

### Quick publication (the default)

The draft page's main button is **Publish and practise**. It reads **Save & update deck** when you edit a deck, and **Save & add to original deck** after a repair. Clicking it:

1. saves the draft and checks its structure question by question;
2. publishes every question, without a model review;
3. marks questions without a current review record **Not automatically reviewed** (a review made before the course's [generation rules](#course-generation-rules) changed is not current);
4. opens a practice round of new questions from the deck (up to the new-question limit in **Settings › Practice and review pace**, 10 by default).

Questions with structural problems still publish. During practice they carry a **Needs verification** mark that lists the problems and offers **Send for background repair**. A question with nothing to grade can be skipped without recording a result.

### Reviewed publication

[Supplementation](supplementation.md) always publishes this way, and the main chat can use it for a draft (`draft.publish`). It runs these checks:

- **Local checks first**: structure, duplicates within the draft and against the target deck, dependence on slides or notes the learner cannot see, stems that ask what the source says, explanations that only repeat the answer, and answers leaked in the topic or hint.
- **Then an independent review** of every question that is new, edited or has no review record, in groups of 5. If a group's review raises a problem it cannot pin on one question, or the group request fails, the questions are reviewed one at a time, so one question cannot hold back the rest.
- If the course's [generation rules](#course-generation-rules) changed after the draft was reviewed, every question is reviewed again, against the rules as they are now.
- Accepted questions publish. Questions with confirmed defects stay behind in a draft of pending questions, linked to the published deck.
- If one question's review request fails, its review is incomplete. A structurally valid question then publishes with **Not automatically reviewed**. In supplementation it is not added; it stays in the draft.
- Without a model, publication still works. The number of unreviewed questions is shown and kept. Running reviewed publication again once a model is available completes the review.

### Background repair

A draft with pending questions offers **Send for background repair**. It fixes the questions one at a time:

- Each question gets a repair call that uses only its sources, then the local checks, then an independent review. If either finds a problem, the question gets one more attempt with those specific problems, and the second version also needs the review. A question that still fails stays in the draft.
- Sources come from the question's own citations. Without citations, the repair uses the sources the draft was generated from or, if your library has only one source, that source. If none applies, add a citation first.
- The repair sees the target deck's existing questions and must not duplicate an objective or a stem.
- Save first: the button is disabled while the draft has unsaved edits. Saving a pending question you edited by hand clears its earlier failure; the new content is checked when you publish.
- **Stop repairs & keep draft** stops the job and keeps the questions already fixed. Repairs have the same 20-minute limit.
- When it finishes, click **Save & add to original deck** (or **Save & update deck** for an edited deck) to publish the accepted questions.

Reviewed publication and repair are separate from the one-round generation policy above. Quick publication does not wait for either.

## What the checks look for

The rules come from real failures:

- distractors on a different axis from the correct answer, or plainly absurd ones;
- answers given away in the stem, topic or hint;
- questions that depend on a slide, diagram, recording or notes the learner cannot see;
- questions about where something sits on a diagram;
- stems that ask what the material, text or notes say instead of testing the concept;
- distinctions the source does not support, dressed up as application questions;
- explanations that only restate the answer.

A short foundational flashcard can stay a simple recall question; it does not need an invented scenario. PDF text positions do not prove what a diagram means.

## Answer hiding and imported questions

- Before you answer, the question data sent to the panel leaves out the learning objective and rubric, because they could reveal the answer. Both stay stored; the rubric is shown after you reveal the answer.
- `ingest` keeps the wording of existing questions and does not rewrite them. Do not write questions in the conversation and save them with `ingest` to skip these checks.
- Updating StudyHub never rewrites questions you already have. Fix them one by one if needed.

## Explain more clearly

After you reveal an explanation, **Explain more clearly** next to **Ask a follow-up?** asks for a fuller explanation and saves it on the question as a follow-up answer. It does not wait for suggested follow-ups and does not change your review progress. If the evidence is thin or the original question is wrong, the new explanation must say so instead of inventing reasons for the answer. See [Follow-up questions](followup.md).

## What has been verified

Automated tests cover stage order, quote checks limited to the selected sources, stable target binding, answer preparation, context checks, per-question review records, explanation quality, keeping accepted subsets, protocol failures, cancellation and answer hiding. The model outputs in these tests are scripted. Browser tests cover the explanation and retry interactions.

No first-pass success rate with a real model has been measured for this workflow. Neither the tests nor the independent review prove factual correctness or real teaching effectiveness.

## History

- **2026-09-14.** Three generation runs had stopped at about 180 seconds, each time from the generation stage's own timeout. Generation calls now have a 10-minute limit, the same for one-shot subagents, communicating subagents and direct calls; ordinary teaching calls are unchanged. A timeout is not treated as a quality failure. At that time, reviewing a repaired subset cost at most one extra model call and still did not guarantee the requested count.
- **2026-09-20.** A repairer's own approval stopped counting; review records moved to version 3 and must include `explanationQuality`. Generation started rejecting explanations that only repeat the answer. The independent review now receives the requested role, difficulty and focus. Old questions are not rewritten automatically; after revealing an explanation, **Explain more clearly** writes and saves a supplementary explanation. Verification at the time: two regression tests failed before the fix and passed after it; 218 automated tests, the build and ESLint on the changed files passed; a 360 px browser check covered direct re-explanation, error messages, a successful retry and no horizontal overflow, using stubbed replies rather than real teaching samples. No blocking defect was found; teaching quality with real models and real weak questions had not been evaluated. These changes shipped in 0.9.0.

The Chinese page keeps the full verification record.

## Planned: curriculum coverage and learning evidence (not built)

A valid question, complete coverage of the material and a learner's competence are three separate conclusions. A question that passed review does not prove the course has no gaps, or that you can transfer the knowledge.

The proposed evidence system is not built. It would:

- bind tasks to stable concepts and objective versions, required rubric criteria and task families;
- record when a hint or the answer was shown, and credit only the dimensions you actually demonstrated;
- not let self-ratings, repeats of the same question, keyword-based "application" labels, indirect prerequisite credit or generated notes certify a concept on their own;
- record missing or insufficient model results as not assessed, never as a default pass or fail;
- compare real-model samples with a human standard and count false passes and false rejections separately. A substantive false pass confirmed by blind human review would have to be fixed and rechecked on the original failure and on independent samples; until then, the affected grading path could give only candidate or supporting feedback, never certified evidence;
- check delayed recall against the concept's latest teaching, hint or practice across questions, so a correct answer right after relearning does not count as retention.

See the [Evidence Policy and implementation units](plans/2026-09-27-1945-feat-evidence-based-learning-plan.md) (U1, U5, U6 and U8; coverage in R2–R4 and U3; pilot thresholds in R16 and the Verification Contract) and the [proposed workflow](study-workflows.md#proposed-system-learning).
