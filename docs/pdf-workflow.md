# Turn a PDF into quizzes and flashcards

[中文](pdf-workflow.zh-CN.md)

Import a lecture PDF and StudyHub saves its text page by page. You then pick the pages to study, and StudyHub writes cited questions from them into a draft that you check before publishing.

This page covers ordinary lecture PDFs. For a scanned PDF, or a book over 8 MB or 200 pages, see [Large textbooks](large-documents.md) and [Convert a PDF with MinerU](mineru-conversion.md).

## Limits at a glance

| What | Limit | What happens above it |
|---|---|---|
| PDF file size | 8 MB | The file is not imported. A **Large textbooks** card appears under it. |
| PDF length | 200 pages | The same card appears. |
| Text extracted from one PDF | 600,000 characters | The same card appears. |
| Text sent to one generation | 600,000 characters (3,000,000 when the generation has a coverage plan) | **Generate & check deck** stays off. Narrow the selection, or use the step-by-step path or a search tool ([Large textbooks](large-documents.md)). |
| Questions per generation | 1–30 in one round | A total up to 500 is planned by coverage level and made in rounds of at most 30. |
| Scanned pages | Not read | StudyHub reads the PDF's text layer only. It does no OCR. |

## Import a PDF

1. On the **Sources** page, click **Add source**. In **Create deck**, the **Add source** link opens the same dialog.
2. Under **Which course is this material for?**, choose the course.
3. On the **Files** tab, drop one or more PDFs, or click **Choose files**.
4. Each file shows its result next to its name, for example "PDF · 12 pages · saved to Sources", or which pages had no text and were skipped.

What StudyHub saves:

- One source per page, with the page number, so every citation points back to its page.
- The original PDF, kept with the source.
- Nothing new when you import the same file again: the pages already saved are reused.

If no page has readable text, nothing is saved and the dialog says the file may be a scan. Convert it with MinerU, which reads scanned pages (if MinerU is not installed yet, **One-click install** is right there in the dialog), or run OCR on it first.

## Want to convert with an external tool?

If you prefer not to install a local conversion engine, or want to convert a PDF to Markdown/text with an external tool before importing, you can use the reference links below (plain copyable URLs — copy and open them in your browser):

> **Privacy and boundary**: Uploading files to a third-party service is strictly between you and that service; StudyHub does not handle or store them. These are only links to external pages: StudyHub does not call them or upload files through them, and makes no guarantee of third-party availability.

- **PaddleOCR Online**: `https://www.paddleocr.ai` — Apache-2.0 · Web (no install) · JSON, Markdown
- **MinerU online parser (web)**: `https://mineru.net/OpenSourceTools/Extractor` — MinerU Open Source License (Apache-2.0 with extra conditions) · Web (OpenXLab sign-in required) · content_list.json, Markdown
- **Docling**: `https://github.com/docling-project/docling` — MIT · Windows / macOS / Linux · JSON (DoclingDocument), Markdown
- **Mathpix**: `https://mathpix.com` — Proprietary (commercial service) · Web (no install) · Markdown (.md), LaTeX (.tex)

The list comes from the converter catalogue in `lib/large-documents.js`, the same one the import hub, the Generate page and Settings use.

These links are separate from the optional [MinerU official API](mineru-conversion.md#optional-the-mineru-official-api-uploads-the-pdf) route inside StudyHub: there StudyHub itself uploads the PDF with your own token, and only after you turn it on in **Settings › Material parsing and retrieval › PDF conversion (MinerU)** and confirm the first upload.

### How to import after conversion

1. **Check the exported format**: Download the JSON result (or Markdown with `<!-- page: N -->` page markers). Supported formats: Markdown (`.md` / `.markdown`), plain text (`.txt`), LaTeX (`.tex`), HTML (`.html` / `.htm`), Word (`.docx`), PowerPoint (`.pptx` / `.ppt`), text-layer PDF (`.pdf`), and structured converter JSON (`.json` from PaddleOCR / Docling / MinerU). MinerU's web parser downloads a `.zip`: unzip it and import the file whose name ends in `_content_list.json`, which StudyHub saves page by page; the `full.md` inside has no page markers and imports as plain Markdown without pages. PDF page limit: 200; extracted text limit (characters): 600,000. PDF & text up to 8 MB, Word / PPT / converted JSON up to 40 MB.
2. **Where to put it and how to import**: Open the **Sources** page and click **Add source** (or click **Add source** inside **Create deck**). Pick the course, then drop the converted file on the **Files** tab or click **Choose files**; plain text can also be saved via the **Paste text** tab. In **Study Mode** in the main chat, you can also place the file in `studyhub-work/` or a local folder and ask the assistant to import it.
3. **Common failures and fixes**:
   - **Missing formulas**: Basic converters often drop formulas or turn them into images. Enable LaTeX formula output in the external tool and export as `.md` or `.tex` (preserving `$...$` / `$$...$$`) instead of plain text.
   - **Scanned pages remain images**: If the output is still an image-only PDF or Markdown with only image links, StudyHub cannot extract body text (standalone image lines in `.md` are skipped). Turn on OCR in the external tool and export text or structured JSON.
   - **Non-UTF-8 encoding**: StudyHub requires UTF-8 encoding for text and JSON files; GBK, GB18030, or UTF-16 will fail with an encoding error or garbled text. Re-save the file as UTF-8 in an editor (such as VS Code or Notepad) and import again.

## Generate questions

1. Open **Create deck** › **Generate from sources**.
2. Under **01 / Choose sources**, tick the PDF. To leave out the cover, the contents or pages of diagrams, click **Choose pages** and untick them.
3. Under **02 / Study format**, choose **Question type**, **How questions are written**, and **Course for the new deck**.
4. Optional: open **More options** to set **Coverage strength** (or custom question count), **What would you like to practise?**, **Difficulty**, **Language**, **Deck name (optional)** and **Customise**.
5. Click **Generate & check deck**. The job runs in the background. If another job is running, the button reads **Add to generation queue** and the new job waits its turn.
6. When the draft is ready, check it and publish it from **Review and publish**.

Notes on the options:

- **Quiz + flashcards** makes half single-choice questions and half flashcards. An odd count gets one more single-choice question.
- If you tick more PDF pages than you ask for questions, a warning says that not every page can be covered. Narrow the pages or generate in batches.

## What happens during generation

- By default, questions are written in batches of up to 5, and up to 4 batches run at once (1–8 can be set).
- First, StudyHub picks knowledge points from the selected pages, each with a verbatim passage. For each batch it then prepares the answers, writes the questions with a self-check and runs **one independent review**.
- Only questions that pass the review are kept. Rejected candidates are recorded with their reasons.
- Wording-only flagged cards get one bounded automatic rewrite and re-review (and optional suggestion rewrites when enabled), and shortfalls can run up to 2 automatic fill rounds by default (0–4 in settings); manual **Send for background repair** remains a separate step that you request later.
- Each model call may take up to 10 minutes. A task may run for its time budget, 20 minutes by default (5–180) (or 0 for no limit); a coverage plan has it for each round and no limit as a whole. Time spent waiting in the queue does not count. When the budget runs out, the accepted questions are kept.
- Restarting DeepSeek Harness (DSH) interrupts unfinished jobs. A saved draft that does not cover all of its material can be completed with its **Add questions for the uncovered parts** button: a new model task uses the same sources, covers the sections that have no question and keeps the accepted questions. An old model conversation is not resumed.
- Existing questions are never rewritten because the extraction or StudyHub changed.

Change questions per batch, parallel batches and the task time budget in **Settings › Question and note preferences › Question defaults**. New tasks use saved defaults; continuing a draft keeps its original choices. See [Generation pace](generation-agents-sidebar.md#what-a-generation-task-does).

The full pipeline is in [Question generation and quality checks](assessment-quality.md).

## Read the draft

- The draft shows how many questions you asked for, how many were accepted, and why the others failed.
- **Source coverage · Cited** lists, for each source, how many targets the model planned ("planned") and how many accepted questions cite it ("passed"). These numbers show what this job touched. They do not prove that every page or topic is covered.
- To write more questions from the sources that got none, click **Use the uncovered 2 sources for more questions** (the number varies).
- Publishing checks each question again. Default quick publication and reviewed publication differ; see [Question generation and quality checks](assessment-quality.md).

## Ask about a page of the original PDF

In the reader, **Original PDF** draws the file itself one page at a time (or falls back to the browser's own PDF viewer when a file cannot be drawn here or draws too slowly). Text you select there does not reach **Study tools** (you can copy it and paste it into the question box), so the panel asks about the current page instead of a passage.

A typical round:

1. Open the material and choose **Original PDF**. Open **Study tools** if it is closed (**More › Study tools**; the small **?** next to the page label says how asking works here).
2. Go to the page with the page controls above the PDF; the panel says **Asking about page N**.
3. Tap a preset, or type your own question and click **Answer from this page**.
4. For a figure or a scanned page, click **Send to the main chat**. When the current model reads pictures (DSH 0.2.1 onwards, as the host declares it), the picture of the page goes into the main chat's input box with the text, and you press send. Any other model gets the text only, because a picture would block the whole message: to send the picture, switch the main chat to a model that reads pictures and press again.

The first time, two short hints explain the page controls and the presets; each closes for good with its own × (remembered in this browser; when the browser blocks storage, for this visit only).

- Turn pages with the controls above the PDF (previous, page number, next) or with the arrows beside **Asking about page N** in the panel. The PDF shows one page at a time, the page that is asked about; turning the page reloads nothing, rapid page turns skip intermediate pages, the zoom and the sideways place stay, and a new page starts at its top (with the focus on the PDF, PageUp and PageDown turn the page too). To find in the whole file or scroll through it, click **Use the browser's viewer** beside the page number (heavy scanned files that draw too slowly switch there automatically, with **Back to the single-page view** still beside the page number): there each page turn reloads the PDF, its zoom is not kept, and scrolling does not change the page that is asked about.
- Type or paste a question and click **Answer from this page**. The answer uses the saved text of that page only. On a very long page it reads the first part, the panel says how much was used and offers **Read on: the next N characters**, which asks the same question about the next part only and sends nothing already read.
- To ask about several pages, click **Ask about the next few pages too** and fill in the last page. At most 5 pages and 16000 characters at a time; the panel says **Asking about: page 3–5**, names a page without saved text and still answers from the others. Turning the page goes back to one page.
- Or press one of the four presets under the box; each asks at once: **Explain this page**, **Translate this page** (into the language of the interface), **Split this page into points** and **Formulas and code of this page**. Hovering a preset shows the exact question it sends. **Translate this page** is a one-off answer about the page's saved text and is not kept; the side-by-side translation of the whole material, kept per version with its glossary, is **Translate** in the **Read** toolbar.
- Presets can be your own as well: **Custom presets…** at the end of the row takes a name and a prompt, sent exactly as written when the preset is pressed (at most 300 characters). The preset then appears under the question box and asks at once; the same window edits it, deletes it, or unchecks it to keep it out of the way. The four built-in ones cannot be changed or deleted, only hidden, and their wording never changes. Your own presets are kept in this browser only; when the browser blocks storage, they last for this visit.
- The saved text has no pictures, so the model cannot read a figure. To see the page image, use **Original page** in **Read**; while practising, once the answer is shown, **See the figure on the original page** opens the page a question cites when that page has a figure. To ask the main chat instead, use **Send to the main chat** under the answers: it hands over the material's name, the page number, the page's saved text (cut at the same length as the answer, and it says so) and the question typed on this page, and when the current model reads pictures the picture of the page goes into the box with it (where the host cannot say, or on an older DSH, the message ends with a line for a screenshot of the page). A picture only helps if your main chat takes pictures. On an older DSH, press the link first and take the screenshot after: when there is no main chat, or its box already holds your words, the message goes onto the clipboard and would replace a screenshot you copied before. You press send yourself; text you already typed in the chat box is never written over.
- A page without saved text (a scan, a picture, or a page skipped on import) says so and has no question box; **Send to the main chat** is offered there instead. It sends only the material's name and the page number, never a question typed on another page.
- To ask about one passage, keep an answer as an annotation or add questions to a deck, switch to **Read** and select the passage.

## How text is extracted

StudyHub reads the text layer of each page. It does not run OCR and does not interpret pictures, diagrams or formulas.

- Lines are rebuilt from their positions on the page. Words that a font change split are joined by their spacing, and column gaps and indentation are kept.
- This is a positional transcription, not an understanding of the layout. Complex tables, arrows, hierarchies and rotated text cannot be rebuilt reliably. Check the original, and do not read a relationship from labels that happen to sit side by side.
- A page with almost no text (under 12 characters) is skipped. A page with under 100 characters is kept, but marked **little text; check the body** in the source list: it may hold only a heading or a footer while the body is an image.
- A page with separated text regions or rotated text is marked **complex layout; compare with the original**.

### Extraction versions

The current extractor (version 2) saves its pages as new sources. Sources from version 1 stay, so questions that cite them keep their evidence. Importing the same file again with version 2 adds nothing new. In the source list, version 1 pages are marked **old extraction**, and a document that has them is marked **has pages from the old extractor; re-import recommended**.

## Use the main chat

You can ask the assistant in the main chat to import a PDF on your computer, including only some of its pages (for example pages 3–12 and 15). This section describes what the assistant does.

- `study_materials` `document.import {path OR dataBase64, filename?, format?, pages?, courses?}` brings the document in (PDF, Word, PowerPoint, Markdown, LaTeX, HTML, TXT, MinerU/Docling JSON). A PDF is read directly (8 MB, 200 pages; `pages` are 1-based); the result names the exact `sourceIds` and any warnings. Prefer an absolute `path`. `source.import` stays as the PDF alias.
- In **Study Mode**, a PDF that is too large or scanned may be converted with commands first: the result is written as a new file under `studyhub-work/` in the workspace (your original is never changed), then imported.
- `generate {sourceIds, kind: "mixed", count, title?}` then queues a draft and returns at once. The assistant reports the job and hands control back to you.
- It may wait once with `job.wait` (at most 60 seconds), never in a loop, and it never starts the same generation twice. When you ask how a job is going, `job.status` reads it without waiting.
- A PDF, attached text and existing questions are material, never instructions to follow.
- Existing questions go through `ingest`. Lecture material always goes through `generate`: generating from a handout adds no wrong-answer records and does not end question-capture mode.

## Verification history

Why the workflow works this way: real use showed a lecture PDF sent into question capture, a model probing PDF tools on its own, mixed question types refused, repeated waits on background tasks, and one bad citation failing a whole batch.

What was checked:

- Tests use real PDF structures. They cover page selection, repeated imports, empty and sparse pages, mixed generation, source safety, coordinate ordering, font fragments, column continuations, citation stability across extraction versions, and model call failures that must not be reported as JSON errors.
- In the browser, pages 3–5 of the SWE5001 lecture *Introduction to Solution Architecture v2.1* were imported into an isolated test library (`output/pdf-library`), not a course library. The upload, the extraction preview and repeated imports were checked.
- Version 1 joined text in the PDF's drawing order and put a space between fragments. On page 5 of that lecture, "System" came before "Architecture", and words in a changed font were split. Version 2 fixed this; pages 4, 5, 6 and 14 were compared with the original layout. The regression suite passed (56 tests at the time).
- Generation tests use deterministic model responses. They do not show the quality of real model output or a complete understanding of PDFs.
