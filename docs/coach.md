# Study coach, personalised questions and autopilot

[中文](coach.zh-CN.md)

The study coach works around practice. You can report a bad question and have it fixed in the background. Each round ends with a summary and one recommended next step. If you agree, the coach also prepares personalised questions from your weak spots. Autopilot moves you through a round without clicking.

Answering a question in practice never calls a model by itself. Everything the coach sends to a model runs on the session model at its lowest reasoning level (see [Model use and tokens](#model-use-and-tokens)).

## At a glance

| Feature | Where | Model calls |
| --- | --- | --- |
| Rate a question | Thumbs-up / thumbs-down in the practice toolbar, or G / B | Recording a rating: none. Fixing a reported problem: one background call per fix |
| Round summary | The **Coach · next step** card on the result page | Numbers and next step: none. Wording: one light call once you have answered 3 or more questions; Settings › Practice and review pace switches it off, and then no model is called |
| Personalised questions | Sidebar entry **Personalised**, the result page, **Study library** | One call per batch, only after you agree |
| Help after a wrong answer | **Help me understand** in the practice toolbar | Only when you click it |
| Autopilot | Key A, or the Autopilot switch in the practice toolbar | None |

## Set up the coach

Open **Settings › Learning profile and guidance** and find the **Study coach** section.

- **Prepare variations and application questions in the background while I practise**: your consent for [personalised questions](#get-personalised-questions). It stays off until you turn it on or say yes on a result page.
- **Learning objective**: Exam preparation, Interview preparation, Apply at work, Explore or Not set. The coach's tone and examples follow this goal.
- **Study preferences**: free-form explanation and practice preferences you write or confirm (up to 12 items of 120 characters each). In the main chat, the assistant saves a long-term preference only when you explicitly ask or confirm, never silently.
- **Profile**: a short summary the coach writes after a round, plus your feedback counts. Your goal, study preferences and live-computed course facts (weak topics, focus-topic progress, exam countdown and explicit formula notation)—plus the profile summary when both preparation consent above and round reviews in **Settings › Practice and review pace** are on—travel inside data fences to the coach, explanation and passage follow-ups, and messages sent to the main chat (and in `library.context`), shaping explanations and focus. Turning off preparation consent or round reviews stops the summary from being sent even if an earlier one is stored. None of these enter question-generation prompts or change spaced-repetition scheduling.
- **Clear profile**: see [Data and privacy](#data-and-privacy).

## Report a problem with a question

1. While practising, click the thumbs-down button (**Question needs work**) or press B. For a good question, click thumbs-up (**Good question**) or press G.
2. A tray of tags opens (**What needs improvement?**). Click one or more tags, or press 1–7 while the tray is open.
3. Pause for 4 seconds (or close the tray). The tags you chose are sent. Sent tags cannot be withdrawn.

Clicking thumbs-down records the thumbs-down immediately; if you choose no tag, it remains recorded as a general "check and fix this question" request (any tags selected later submit after 4 seconds). If the question only asks what the material says, **Only asks what the source says** is already selected. You can unselect it before it is sent.

| Tag | What happens |
| --- | --- |
| **Vague question**, **Weak options**, **Unclear explanation**, **Only asks what the source says**, or no tag | A background repair changes only the criticised parts |
| **Incorrect answer** | The sources are checked first. If they support the original answer, the question stays as it is and the inbox says why |
| **Too easy** | With preparation on, a harder application question is prepared |
| **Too hard** | With preparation on, a simpler prerequisite flashcard is prepared. Once you start practising it, it is linked as a prerequisite of the original question |

Repairs and prepared questions need a model in the session. Without one, your rating is still recorded.

How a repair behaves:

- Any citation the fix adds must be quoted verbatim from the sources. A reply that cannot be read or fails validation gets one more attempt, with the error attached. If the model call itself fails, an empty reply or a brief provider error is retried up to 2 times; a timeout is not retried.
- Each finished fix appears in the **Inbox**. **Revert this question edit** restores the previous version while that fix is still the latest change.
- A fix never changes a result already on screen. If the question is open and unanswered, you answer the version you saw. The fixed version is used from the next attempt, such as the end-of-round retry or a later review.
- Up to 3 questions are repaired at the same time. Repeating a tag on the same question does not start a second repair. More tags on one question within 10 minutes join the same feedback record.

## Questions you keep failing

A question you keep getting wrong is marked **Stubborn** on **Mistakes & weak points**, in both the **To review** and the **Corrected** views. The mark is told from your answer log alone, so it costs no model call, and it does not use the scheduler's `lapses` count (older libraries start that at 0).

- A question is stubborn when it was failed **4 times in all**, or when **3 or more of its latest 5 attempts** failed (60% of 5). The second rule does not wait for 5 attempts: with fewer than 5 so far it counts the same way, so a question missed 3 times in a row is already stubborn. A grade under 3 is a failure. Retries, answers given after the question was opened up again, unverified self-reports and prerequisites that were passed on the way to another question (implicit credits, which you never answered) do not count.
- It recovers: once the latest 5 counted attempts are all right, the mark goes away, however often the question was failed before; with 4 right answers after the failures it still counts. Answering a question right never makes it stubborn.
- Change the numbers in **Settings › Practice and review pace** (**How many wrong answers make a question stubborn**, **What share of the latest attempts failed makes a question stubborn**).
- A collapsed row gains no button, only the mark. Open the row for **This question keeps being missed**, with four ways out that already exist elsewhere: **Report a problem: fix it in the background** (the thumbs-down "needs work" record), **Too hard: add a prerequisite card** (the "too hard" record), **Send to the main chat** (a hand-off about this one question, with its course) and **Suspend question** (the same as on the deck's manage page; the notice after it has **Undo**, and **Resume studying** on the manage page also brings it back). Each runs only when you click it. With a model in the session the first starts the background repair (a light model call, retried up to 2 times on an empty reply or a provider error) and the second prepares a prerequisite card once preparation is on; without a model, or without your agreement to preparation, they only record the feedback and the notice says so. The other two call no model.
- **Stubborn** above the list shows just these questions. When a finished round held some that are still on **To review**, the result page says so in one line, with a link that opens the wrong book on exactly those questions (in every course, parked ones included), so the number in the line is the number of rows you see. **Stubborn in this round** on the page widens it to all stubborn questions. With more than 1,000 weak questions the page loads the first 1,000, and the counts on the chips are of what was loaded.

## Read the round summary

When an ordinary practice round ends, the **Coach · next step** card appears right under your score. Mock exams have their own report instead. Code works out the numbers and the recommendation, so the card works without a model.

The card shows:

- **Objectively correct**: single-choice, multiple-choice and fill-in-the-blank questions you got right.
- **Self-rating passed**: flashcards and open responses you rated 3 or higher.
- How the round splits into **Recall**, **Concepts** and **Application** questions, with the number passed at each level.
- Short notes on the reason, for example a round made mostly of recall and concept questions, or a low pass rate.

The two kinds of result stay separate. A low self-rating is not counted as a wrong answer, and a high objective score does not hide low self-ratings.

The card recommends one next step:

| Situation | Button |
| --- | --- |
| Personalised questions are ready | **Practise N personalised questions** (with your count) |
| You missed a question in this round, or rated one below 3 | **Review weak points first**: retries only this round's low-scoring questions, with no new ones mixed in |
| No low scores and 15 or more answers | A suggestion to rest, with no button |
| No low scores, fewer than 15 answers | **Continue studying** |

When the recommendation is personalised questions or weak points, the page's other main buttons switch to a secondary style, so there is one primary action.

With a model and at least 3 answers, one light call rewrites the headline and reason and updates your profile summary. If the model suggests a different next step from the one code chose, its text is discarded. The summary is saved with the round and reused until the number of answered questions changes; simultaneous requests share one call.

## Get personalised questions

Personalised questions are new questions written from your weak spots, checked against your sources and kept until you practise them. You need a model in the session and your consent.

### Give consent

Any one of these works:

- On a result page, the summary card asks: **Yes, prepare questions** or **Not now**. It stops asking once you answer.
- Turn on the switch in **Settings › Learning profile and guidance** (section **Study coach**).
- On **Mistakes & weak points**, **Generate variants** asks first. **Agree and generate** gives consent and starts.

After **Not now** you can still turn preparation on in Settings.

### What gets prepared

| Trigger | What is prepared |
| --- | --- |
| You turn preparation on, on a result page or in Settings | Variants of up to 4 questions you most recently missed or rated below 3. On a result page, also application questions if that round's summary calls for them |
| A round summary, with consent on | Application questions for up to 4 topics you passed. This happens after a round of 4 or more mostly recall and concept questions that you passed, after you missed most of 2 or more objective application questions, or after you tagged 2 or more questions **Too easy** |
| A **Too easy** or **Too hard** tag | A harder application question, or a simpler prerequisite flashcard |
| A new question under **Ask a follow-up?**, with consent on | A reinforcement question built on your doubt, only if the sources support it |
| **Generate variants** on **Mistakes & weak points** | Variants of the questions you chose, up to 8 per request |

A wrong answer during practice does not prepare anything on its own. To get variants of your mistakes, use **Generate variants** on **Mistakes & weak points**.

### How they are written

- Targets wait up to 20 seconds, or until 3 are waiting, then go out together. Each model call writes up to 4 questions.
- Variants keep multiple-choice, true/false, open-response and hands-on task forms (unless form downgrade is explicitly requested), and otherwise become single-choice questions. A **Too hard** target becomes a flashcard.
- Each question is checked on its own. Its quotes must come verbatim from the cited sources, it must not repeat an existing question, and it must pass normal question validation. A question that fails is dropped, not repaired.
- At most 12 personalised questions wait at a time.

### Practise them

As soon as one is ready, they appear in:

- the sidebar entry **Personalised**, with a count (a dot when the sidebar is collapsed);
- the summary card's button on the result page;
- **Other ways to start** on the **Study library** page;
- a banner on **Mistakes & weak points**.

Starting them moves them into the system deck **Personalised**. From there they follow normal spaced repetition (FSRS-6).

## Use autopilot

- Press A, or use the Autopilot switch in the practice toolbar. The default is in Settings › Practice and review pace and is saved in your library.
- After a correct answer, or a self-rating of 3 or higher, the next question opens after 1.5 seconds. Click anywhere or press any key to stop it. Wrong answers and low self-ratings never advance on their own.
- At the end of an ordinary round, the summary's recommended step runs after a 5-second countdown. Click anywhere, or click **Cancel**, to stop it. A suggestion to rest does nothing automatically.
- There is no countdown on result pages reached from a **Learning flow** or from a detour (a side round that ends with a button back to the earlier question), or on result pages that offer **Return to original question**.

## Ask follow-ups on an explanation

After you reveal an explanation, **Ask a follow-up?** offers suggested questions and a box for your own. See [Follow-up questions](followup.md) for details.

- Answers are saved on the question.
- With preparation on, each new follow-up can produce a reinforcement question, checked like any personalised question. Turning preparation off does not stop follow-ups.
- Asking a saved question again reuses its answer. Identical requests sent at the same time share one model call.

## Keyboard shortcuts

Shortcuts work while the panel has focus and you are not typing in a text field.

### Practice

| Key | Action |
| --- | --- |
| 1–6 | Choose an option |
| 0 / Backspace | Multiple choice: clear selected options |
| 1–7 | Choose a tag while the thumbs-down tray is open |
| 0–5 | Rate a flashcard or open response |
| Z / Ctrl+Z / ⌘Z | Undo the previous question's rating |
| Enter | Next question; submit a multiple-choice or fill-in-the-blank answer; flip a card |
| Space | Flip a card |
| ← / → | Previous / next question (→ after you answer) |
| H | Hint before you answer, explanation after |
| T | Open **Help me understand** pre-selected on **Explain simply** (does not call a model automatically) |
| Shift+T | Toggle inline Socratic tutoring (**Ask about this question**, outside mock exams) |
| G / B | Thumbs-up / thumbs-down |
| A | Turn autopilot on or off |
| K | Skip for now (move to the end of this round) |
| N | Write a note |
| F | Mark or unmark as important |
| O | Open the question's source page |
| Alt+` | Switch focus between the question and the side-by-side source pane |
| W | Mark unfamiliar terms |
| V | Voice answer (flashcard, open, cloze) |
| Shift+V | Voice question to **Help me understand** |

### Mock exam

| Key | Action |
| --- | --- |
| 1–9 / A–I | Choose an option in a written mock exam |
| ← / → | Previous / next question |

### Review book

| Key | Action |
| --- | --- |
| ← / → | Previous / next knowledge point |
| Ctrl+F / ⌘F | Find in the book (`Esc` clears) |
| Esc | Close the slide-out contents or menu |

### Reader and sources

| Key | Action |
| --- | --- |
| P | While reading a source (text view): practise these pages |
| [ / ] | While reading a chaptered source (text view): previous / next chapter |
| Ctrl+F / ⌘F | While reading a source (text view): find in document (`Enter` / `Shift+Enter` next/previous match, `Alt+C` case sensitivity, `Esc` close) |
| Alt+← | While reading a source (text view): return to the previous spot after a jump |
| Alt+T | While reading a source (text view): translate the selected text or current paragraph |
| Alt+Enter | While re-reading a highlighted passage (text or original PDF view): mark as **Re-read done** |
| PageUp / PageDown | Original PDF view or original page peek: previous / next page (in page peek at 100% zoom or below, `←` / `→` also turn pages) |
| + / = / - / 0 | Original page peek or enlarged image preview: zoom in / zoom out / reset zoom |
| F2 | Sources list or reader heading: rename the focused source |

### Global and sidebar

| Key | Action |
| --- | --- |
| S | Resume the last round or start today's study, from any page (outside mock exams) |
| Ctrl K / ⌘K / / | Find a feature (`/` when no text field is focused) |
| Alt+↑ / Alt+↓ | Sidebar: move the focused navigation item up / down |
| Alt+Shift+A | Toggle study ambience soundscape & lighting |
| ? | Show or hide the shortcut sheet |
| Esc | Close a dialog or overlay, or exit unfamiliar-term marking |

## Data and privacy

Coach data is stored in your library, not in the browser.

| Record | File | Contents | Limit |
| --- | --- | --- | --- |
| `learner` | `study-workspace.json` (the library manifest) | Consent, goal, study preferences, profile summary, feedback counts | Preferences up to 12 items (120 characters each); summary up to 400 characters (500 in English) |
| `coach` | `shards/misc/` | Coach notes, such as fix notices | Latest 400 entries |
| `feedback` | `shards/misc/` | Your ratings and tags | Latest 400 records |
| `prepared` | `shards/misc/` | Personalised questions | 12 waiting; the latest 100 used ones are kept |

The Settings › Practice and review pace choices (autopilot, round size, the round review, what counts as a stubborn question) are saved in the library settings too (`settings.practice`), not in the browser.

**Clear profile** in Settings deletes the goal, the study preferences, the profile summary, the feedback counts and any unused personalised questions. It also resets your preparation consent, so the next result page asks again. It keeps your practice records, review progress and feedback records. Follow-up Q&A, suggested follow-ups and EN translations saved on questions are not part of the profile and stay too. Weak topics, focus-topic progress and exam days left are computed fresh from your attempts and course settings each time and are never stored on `learner`; a brand-new library omits the block altogether.

## Model use and tokens

- The coach uses the session model at its lowest reasoning level: off, none or minimal when the model offers one, otherwise low, otherwise the lowest level listed. Your **Reasoning effort** setting for question generation does not apply here.
- Output caps apply only when reasoning is fully off, so reasoning is never cut short: 450 tokens (600 in English) for a hint, 320 (450 in English) for a coach reply, 1,600 for a repair, 4,096 + 1,200 per target for a batch of personalised questions and 650 (750 in English) for a round summary.
- A hint sends only the question with its own answer and explanation, no source text. A repair sends source excerpts around the cited quotes, up to 5,000 characters. A batch of personalised questions sends up to 6,000 characters. Code checks every quote verbatim.
- Cognitive level, metrics, notes and the next step are computed by code.
- The panel polls the host with a fingerprint. When nothing has changed, the host answers `unchanged` instead of sending the library again, source text included. The fingerprint also rolls over every minute, because due counts move with the clock; when that is all that moved (nothing written, the same day), the host answers only the parts that read the clock and came out different (`lib/snapshot-time.js`), and the panel keeps the rest. Polling runs every 2.5 seconds, slows down after many unchanged answers in a row (unless a task is running) and stops while the panel is hidden.
- **Study statistics › Model usage** lists coach calls under **Study coach**. See [Token usage](token-usage.md).

## For developers

- Server actions: `coach.nudge`, `coach.reply`, `coach.feedback`, `coach.consent`, `coach.goal`, `coach.preferences`, `coach.debrief`, `coach.practice`, `coach.revert`, `coach.status`, `coach.profile`, `coach.forget`, `coach.prepare`, `coach.variants`, `coach.rewrite.retry`, `coach.calibration.get`, `coach.calibration.analyze`, `coach.calibration.buildRequest`, `coach.calibration.save`, `coach.calibration.confirm` and `coach.mockPaper.compose`.
- `coach.feedback { vote, tags, rewriteVia }`: a panel that opens its own **Improve question** box for the rewrite tags sends `rewriteVia: "assist"`. The silent coach rewrite is then not started (one visible path to the background assistant), and the result carries `fix`, the rewrite tags the panel should offer as fixes; `scheduled` has no `rewrite`. A client without the flag keeps the background rewrite and gets no `fix`.
- Since 1.0.0 the practice page has no coach column. `coach.nudge` (a hint after an objective miss or a self-rating below 3; not in mock exams) and `coach.reply` (got it, still unclear, or an answer to the hint's check; at most 2 extra explanations per hint) remain on the server, but the panel does not call them. Concurrent identical requests share one call.
- `coach.consent {prep: true, runId}` from a result page also queues that round's application questions.
- `coach.forget` clears `learner` and the waiting `prepared` questions only.
- Design decision: help after a wrong answer starts only when the learner asks ([F-010 in user feedback intake](user-feedback-intake.md)).
- Code: `lib/coach.js`, `lib/contexts/coach/`, `ui/CoachDebrief.jsx`, `ui/ThumbFeedback.jsx`.

## Planned: system-learning coaching (not built)

This is a proposal. None of it is in the current release, and the current automatic behaviour above does not define it.

- The route would reuse examples and follow-ups for a short sequence: minimal diagnosis, then a worked example, then a partial exercise, then an independent check.
- You would enter remediation explicitly. It would take at most 3 local steps within the round's budget and then return you to the original task. A wrong answer would not switch tasks or append another round automatically.
- Seeing a hint or the answer would affect whether an answer counts as evidence. Clicking "understood", finishing an explanation or a high self-rating would not certify independent mastery.
- Saved learning would stay available without a model. Open answers waiting to be graded would keep the submission for a retry.
- Consent to prepare questions would not cover a whole-source audit or running anything outside StudyHub.

See [R5–R9 and U4–U6 of the plan](plans/2026-09-27-1945-feat-evidence-based-learning-plan.md) and the [proposed workflow](study-workflows.md#proposed-system-learning).
