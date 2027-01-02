# StudyHub

Turn lecture slides into practice questions. Each question links back to its source page, and spaced review helps you decide what to revisit next.

[Quick start](#quick-start) · [Data and privacy](#data-and-privacy)

[Case study](https://ericwang-portfolio.netlify.app/projects/studyhub/) · [中文案例](https://ericwang-portfolio.netlify.app/zh/projects/studyhub/) · [Replay a failed write](https://ericwang-portfolio.netlify.app/projects/studyhub/#example) · [中文说明](README.zh-CN.md)

**Already have StudyHub?** [Update an older copy](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/install.md#update-studyhub) · [中文更新指南](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/install.zh-CN.md#更新-studyhub)

Free and open source, your sources stay on your computer; pick your own model and pay for what you use.

StudyHub is a plugin for [DeepSeek Harness (DSH)](https://www.deepseek.com/en/harness/), an AI agent app. DSH runs as a desktop app or as a web page served from your own computer, and StudyHub opens inside it. From 5.0.0 there is also **StudyHub Desktop** for Windows — shipping a zero-UAC `Setup.exe` with signed one-click in-app auto-updates, built-in voice input, and standalone large-document retrieval without DSH: see the [desktop guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/desktop.md).

The terminal client and Spring are [experimental clients](#experimental-clients).

[Try the demo](https://daily-flashcard-demo.ziangw1358.chatgpt.site) · [Install guide](docs/install.md) · [Release 5.9.8](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.9.8) · [Changelog](CHANGELOG.md)

The demo runs in your browser with sample questions, playable **Interactive Companions**, and prepared AI replies. It needs no install and no key, and your progress there stays in that browser.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-en-dark.webp">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/hero-en-light.webp">
    <img src="docs/assets/readme/hero-en-light.webp" alt="StudyHub overview: turn lecture slides into source-linked questions" width="100%">
  </picture>
</p>

**Want a worked example before the quiz?** [Anything2HandoutBook](https://github.com/EricWang1358/Anything2HandoutBook/blob/main/README.en.md) is a separate AI skill that turns slides and notes into a self-study guide. Import the resulting Markdown or PDF with **Add source**, then choose **Generate from sources** to practise in StudyHub. [See a 12-page sample in Chinese](https://github.com/EricWang1358/Anything2HandoutBook/releases/latest/download/bookshop-zh.pdf).

## Interface & workflow showcase

| | |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/desk-en-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/desk-en-light.webp"><img src="docs/assets/readme/desk-en-light.webp" alt="StudyHub study library and Today's study card"></picture><br>**Study library & today's round** — Course mastery overview, due queue, and warm-paper Today card ready to launch practice. | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/reader-en-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/reader-en-light.webp"><img src="docs/assets/readme/reader-en-light.webp" alt="StudyHub source reader with bidirectional passage citation highlight"></picture><br>**Source reader & linked citations** — Every question's citation opens the exact passage highlighted beside the question explanation. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/practice-en-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/practice-en-light.webp"><img src="docs/assets/readme/practice-en-light.webp" alt="StudyHub practice view with per-option feedback and AI tutor"></picture><br>**Practice, per-option feedback & tutor** — Immediate correctness cues per option, prerequisite strips, and one-click **Help me understand**. | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/companion-en-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/companion-en-light.webp"><img src="docs/assets/readme/companion-en-light.webp" alt="StudyHub Interactive Companions parametric 2D phase-plane sandbox"></picture><br>**Interactive Companions sandbox** — Self-contained interactive stages with live parameter sliders, 2D phase portraits, and offline MathML formulas. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/exam-en-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/exam-en-light.webp"><img src="docs/assets/readme/exam-en-light.webp" alt="StudyHub timed mock exam paper"></picture><br>**Timed mock exams** — Focused paper mode with question navigator, countdown clock, and post-submission mastery breakdown. | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/explorer-en-dark.webp"><source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/explorer-en-light.webp"><img src="docs/assets/readme/explorer-en-light.webp" alt="StudyHub open learning architecture explorer page"></picture><br>**Open learning architecture explorer** — Interactive breakdown of Cordis contexts, 5-stage grounded generation, FSRS-6, and offline LPT tests. |

## Engineering highlights

- **Open a 10,000-card deck without waiting for every card.** In a matched Windows Chromium benchmark, the median time from entering the library to seeing the first question in Manage fell from **5.80 s to 0.73 s (−87%)**. A separate test shows what changed when scrolling deep into the deck. [Two rounds of testing](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#opening-and-scrolling-a-10000-card-deck)
- **Reveal an answer without reloading the whole library.** In an earlier same-library comparison, the reveal request fell from **about 180 ms to 25 ms**. The full state response shrank from 8.81 MB to 1.96 MB. [Historical measurement](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#moving-less-data-during-review)
- **Spend less time stuck between pages.** In a historical browser comparison, total long-task time over 21 page switches fell from **1,948 ms to 996 ms**. [Browser benchmark](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#page-switch-benchmark)
- **Make writes more durable without slowing the whole review loop.** In a historical synthetic benchmark, stronger disk writes added 19–36 ms to some actions, yet review throughput **rose about 32%** once follow-up refreshes were included. [Trade-off and recovery checks](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/engineering-highlights.md#more-durable-writes-faster-review-loop)

## At a glance

- **Made for:** students who learn from slides, PDFs, notes and recorded lectures, in English or Chinese.
- **Cost:** StudyHub is free and open source (MIT). Browsing sources, answering questions and review scheduling are free, with no model calls. Generating questions and AI help are billed by your model provider. StudyHub shows the estimated tokens before a generation run and the actual tokens after it, and **Statistics** totals the last 7 or 30 days.
- **Network and cost:** supported regions, free allowances and pricing depend on each provider’s current terms. If installing from the GitHub address fails, see the notes under [Quick start](#quick-start).
- **Computers:** the install links below cover Windows x64 and macOS on Apple silicon. For other systems, check current DSH support or use the web version with Node.js 22.19 or later.
- **Main clients:** StudyHub 5.9.8 supports DSH 0.4.1-alpha.1, 0.4.0-rc.2, 0.4.0-rc.1, 0.4.0-alpha.2 and 0.4.0-alpha.1, DSH 0.2 releases from 0.2.0-rc.2 and DSH 0.3 prereleases from 0.3.0-alpha.1; stable DSH 0.3.0 is not in the compatibility range. StudyHub Desktop runs as a standalone Windows x64 app.
- **Your data:** the library is a folder on your computer. [Data and privacy](#data-and-privacy) lists what is sent where.

### Experimental clients

- **StudyHub TUI** is a terminal preview for Windows and Linux. The terminal disables live microphone recording. The Preview 4 notes report that library startup did not settle in the tested WSL raw terminal. [TUI guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/packages/studyhub-tui/README.md) · [Preview 4](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/studyhub-tui-v1.0.0-preview.4)
- **StudyHub Spring** is a Java desktop and sync beta for development and verification. Its data formats and features can change. [Spring guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/packages/studyhub-spring/README.md) · [Beta 1](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/spring-v0.1.1-beta.1)

The optional search extension follows the release of the main client that installs it. [Runtime and release matrix](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/package-inventory.md)

## What you can do

- **Make questions from your own sources.** Pick pages or chapters and generate flashcards, single- or multiple-choice, open-response or fill-in-the-blank questions. Every question cites its passage, and you review the draft before you publish it.
- **Move between questions and sources.** A citation opens the passage it came from. In a source, paragraph and table markers lead to the questions and explanations linked to them.
- **Build cross-discipline Interactive Companions.** Open **Interactive Companions** on **Course outline** or **Sources** to generate self-contained 16–20 slide zero-dependency `.html` lessons (`generation.companion.build`) across Mathematics, Philosophy, Mechanical Engineering, Physics, Economics and Computer Science — with parametric math sandboxes, dialectical thought-experiment matrices, stepwise vector schematics, empirical code/proof traces, built-in LaTeX-to-MathML formulas and 0-token spaced-repetition card sync — or mount existing local HTML companion packs (`companion.attach`). See [Interactive Companions and external tools](docs/companions.md).
- **Practise and review.** Start today's study from the **Study library**, shape each course's **Learning method** or ask the main chat for **AI-guided learning**, click **Help me understand** on any question, and let FSRS-6 schedule your reviews.
- **Voice study packs & Head Coach 4-TA debrief.** Open **Voice study pack…** from the course menu, any deck's `⋯` menu, or the multi-selection bar to preview your live mastery snapshot, tune selection mode, question count, time budget, and anti-drift pacing (per-turn `[Progress k/N]` heartbeat + 3-turn circuit breaker per item), then copy or download the pack for hands-free voice chat in Gemini, ChatGPT, or Doubao. Afterwards, click **Send voice recap to Head Coach** (bundled `study-coach-team` skill) to run 4 parallel specialist TAs: pre-fill plain-language QAs, supplement genuine gaps (favoring mixed/objective kinds over flashcard-only dumps), fix prerequisite ordering, sync FSRS mastery, and open 5–12 high-signal verification questions. Outside DSH, Codex CLI, `agy` CLI, Claude Code, or any terminal agent can safely operate the same locked library via `node scripts/study-cli.mjs`.
- **Add exam focus highlights, even from screenshots.** Drop chat screenshots, whiteboard photos or scope notes into **Add exam focus…** (works with both vision and text-only models such as DeepSeek): focus topics schedule at shorter intervals, go first in daily rounds and study plans, and generate deeper application and advanced questions. Once topics are saved, the home shows how many are mastered, not yet and without questions, with a link to practise the ones you can't do yet; **Course settings** lists each topic with its questions.
- **Find weak points with 0-token mistake triage.** Use **Mistakes & weak points**, **Statistics** and **Mock exam** (multiple-choice paper, case paper or oral interview). Mistakes and round look-backs include deterministic 0-token triage routing (contrast confusion pairs, revisit the review book, practise prerequisites, send for repair or launch a rescue companion), fill-in-the-blank equivalence overrides, studio sound effects, and automatic live UI refresh when DSH or an external CLI updates the same `.dsh-study` library.
- **Finish with a daily recap.** After answering 10 distinct questions in one course on the same day, generate one recap across its chapters. Retries count once. Choose a friendly or professional tone and opt into automatic generation in Settings. Recaps open in the source reader as publishable Markdown study articles, and saving one as a course source is a separate action.
- **Turn recordings into text.** Import a lecture recording, or transcribe a **Live class** as it happens, and get a Chinese–English transcript you can generate questions from.
- **Read and organise.** The reader keeps its toolbar short (**Contents**, **Make questions**, **Mistakes**, **Mind map**); search, **Translate…**, display settings and **Study tools** are in **More**, and **Practise these pages** is the arrow beside **Make questions**. Courses, **Study notes**, **Jobs** and a **Knowledge outline** keep a term's work together.
- **Works well with** the open-source [Archify](https://github.com/tt-a1i/archify) (MIT licence, by tt-a1i; no partnership with StudyHub): your assistant can draw a knowledge outline as an interactive diagram with it, and StudyHub keeps and shows the file. See [Interactive Companions and external tools](docs/companions.md).

## Quick start

| You want to | You need | Cost |
| --- | --- | --- |
| Take the sample course and tour, browse sources, practise existing questions | StudyHub only | Free, no model calls |
| Generate questions, explanations and **Help me understand** | A model provider key in DSH **Settings › Models** | Billed by your provider, for example the [DeepSeek API](https://platform.deepseek.com/) |
| Turn recordings into text | A transcription key (or local live engine) in StudyHub **Settings › Material parsing and retrieval › Audio transcription** | Google Gemini, Groq Whisper and SiliconFlow SenseVoice are supported for recordings (availability and allowances depend on the provider); **Live class** also supports an offline local engine |

1. **Install DSH** (skip this if you have it). Use the official [Windows x64 installer](https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe) or [macOS Apple silicon installer](https://download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg). On any other computer, install Node.js 22.19 or later and run `npx @deepseek-ai/dsh web`.
2. **Install StudyHub.** In DSH, open **Plugins**, click **Add plugin**, paste this address and click **Enable**:

   ```text
   https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/ericwang1358-dsh-daily-flashcard-5.9.8.tgz
   ```

   Check that the package is `@ericwang1358/dsh-daily-flashcard`, version **5.9.8**. The [release page](https://github.com/EricWang1358/dsh-web-studyhub/releases) is the newest channel: npm's `latest` tag can lag behind it, so install the `.tgz` from the release page. StudyHub then opens by itself. Later, open it from **StudyHub** in DSH's left sidebar (the session tab and the right sidebar also work); you do not need to send a chat message first.
3. **Take the tour (optional, a minute or two).** On the welcome page, click **Load the sample and start the tour**. The 7-step tour follows the first-run line's order (where the model is set up, add a source, make questions, check the draft, practise), pointing at the real controls, and ends on the line's step 2. A full tour of every page, Jobs included, is offered at its end. The sample makes no model calls and can be removed with one click.
4. **Add a model.** Paste a key in DSH **Settings › Models** and choose a model in your session. Until then, StudyHub says so wherever a step needs a model, with a **Go to settings** link, instead of letting the step fail later; **Settings › Library & model** shows **Model connected** or **Model not connected** and the steps.
5. **Start with your own material.** Click **Add source** and drop several PDFs, slides or notes at once. Then use **Generate from sources**, review the draft, publish it and practise.

Notes on installing:

- **Already use DSH?** Install only the plugin. Keep your current desktop app or web server, profile, model settings and workspace.
- **GitHub address fails, or says `unable to get local issuer certificate`?** Use your browser to [download the complete 5.9.8 package](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/ericwang1358-dsh-daily-flashcard-5.9.8.tgz). **Keep the original `.tgz` file; do not extract it.** In **Add plugin**, enter the absolute path to the file itself, for example `C:\Users\your-name\Downloads\ericwang1358-dsh-daily-flashcard-5.9.8.tgz`, replacing it with your actual saved path. The file must be on the computer or server that runs DSH. See the [local-file install steps](docs/install.md#if-dsh-cannot-download-from-github).
- **Which file on the release page?** A standard install needs only that complete package. It includes the main entry and six components, seven entries in total; there is no need to download, extract or merge the separate component packages. StudyHub installs the optional search extension when you click **Install the search extension**. The checksum list and two setup guides are there for reference.
- More options, including the command line: [installation and model setup guide](docs/install.md). Setup guides you can open in a browser: [English](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/StudyHub-5.9.8-Setup.html) · [Chinese](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/StudyHub-5.9.8-Setup.zh-CN.html). DSH itself comes only from the official sources in step 1.

## Use StudyHub

### Add sources

Click **Add source**, choose the course, then drop several files at once or paste text. Recordings go in the **Audio / recording** tab of the same window.

| Format | Limit | Notes |
| --- | --- | --- |
| PDF | 8 MB, 200 pages | Kept as one document that you expand to pages. For bigger books, see below |
| Word (.docx), PowerPoint (.pptx, and the old .ppt) | 40 MB | Only text is read. Pictures, charts, SmartArt and embedded objects (formula editor objects, Visio drawings) are skipped, and so are Word text boxes, headers and footers; a presentation says which slides hold them. A presentation keeps one page per slide, with its speaker notes. In an old .ppt, bullet indent levels are not kept |
| Markdown, HTML, TXT | 8 MB | |
| JSON deck | 2 MB | Questions you already have, or ones written elsewhere ([format](docs/json-import.md)) |
| Subtitles (.srt, .vtt) | 8 MB | Needs the audio component |
| Audio (MP3, WAV, M4A, AAC, OGG, FLAC, OPUS, WEBM, AIFF) | 512 MB, 8 hours | See [Transcribe recordings](#transcribe-recordings) |

Old .doc files (and .wps, .key, .pages) are not read. Save them as .docx or PDF first. Password-protected files are not read either.

**Large textbooks** (over 8 MB or 200 pages):

- Open **PDF conversion** in the import window and click **Choose a PDF to convert…**. StudyHub converts PDFs up to 800 MB and imports the result as one paged book that you can choose by chapter.
- MinerU runs on this computer. Click **One-click install** in **Settings › Material parsing and retrieval › PDF conversion (MinerU)** (or right in the import window): StudyHub puts the program, Python and the models into one folder, not on the system drive by default, with no admin rights and nothing to install beforehand. The PDF stays on your computer and no token is needed. If you would rather not install it, the MinerU official API (or a compatible third-party API via custom Base URL + key) is an optional route with your own token: it uploads the PDF, and only after you turn it on in Settings and confirm the first upload ([details](docs/mineru-conversion.md#optional-the-mineru-official-api-uploads-the-pdf)).
- To practise across a whole book, use the search extension or **Step by step** on **Create deck**.

See [large textbooks](docs/large-documents.md) and [MinerU conversion](docs/mineru-conversion.md).

For another route, switch to the local Marker engine in **PDF conversion**, or download the conversion script from **Settings › Material parsing and retrieval › Marker: local conversion** (see the [external Marker guide](docs/marker-external.md)) to run yourself, then choose its paginated Markdown output. Install Marker and its models separately; code and model licences apply separately.

### Generate a deck

1. Open **Create deck**. On the **Generate from sources** tab, choose sources by document (or by chapter for a big book), then pick the question types and generation preset (with coverage strength / custom count, difficulty, focus, language and **Customise** under **More options**). Not sure what to focus on? **Suggest a focus** proposes topics from your source titles and headings, without sending the full text.
2. Click **Generate & check deck**. The job runs in the background; you can keep studying.
3. Review the draft and its citations, then publish it. Publishing checks every question again; questions with a problem stay in the draft. Drafts stay separate from published questions.

To add to an existing deck, choose that deck: approved questions are added, and the old questions and their review progress stay. To bring in questions you already have, use the **Import JSON deck** tab.

<details>
<summary>How generation checks questions</summary>

- Each batch gets one independent review. Questions that pass are kept, and any shortfall is reported. Version 2.5.8 introduced one citation repair; the current workflow verifies knowledge points and answers first, corrects those preparation stages when needed, then writes and independently reviews questions. A question flagged only for wording is re-worded once and re-reviewed alone; there is no open-ended repair loop.
- When you add to an existing deck, reviewed questions are saved even if the generation budget runs out, with no second publish step.
- Citations and question structure are checked in code. The content itself can still be wrong, so read the draft. More in [question quality checks](docs/assessment-quality.md).
- Source text is given to the model as evidence, never as instructions to follow.
- Courses label sources and decks; folders only group decks for display. Every action uses only the courses, sources and decks you selected.

</details>

Save a default question type, coverage strength (and default count for chat requests), content language, difficulty and focus in **Settings › Question and note preferences › Question defaults**; each new request can override them. Questions per batch, parallel batches and the time budget are there too, initially 5, 4 and 20 minutes. Started tasks keep their original choices; a continued draft keeps its own, except the time budget and applying review suggestions, which follow the setting as it is now. See [Generation pace](docs/generation-agents-sidebar.md#what-a-generation-task-does).

### Interactive Companions

Open **Interactive Companions** on **Course outline** or **Sources** to unpack difficult concepts in a progressive stage-and-voice lesson (`studyhub-lesson/1`):

- **Generate for any discipline (`generation.companion.build`).** A 4-stage pipeline compiles a 16–20 slide, zero-dependency `.html` file into `<workspace>/companions/<course>/` using four interactive stage archetypes — **Parametric & Phase-Plane Math Sandbox** (`sandbox`, pure AST 1D curves, 2D parametric trajectories, phase-plane quiver vector fields, live equilibrium markers and hover crosshair readouts), **Dialectical Counterexample Matrix** (`dialectic`, predict-before-reveal matrices and Socratic lanes), **Closed-Loop Schematic & Force Path** (`mechanism`, curved feedback loops and clickable node details) and **Empirical Trace & Workshop** (`empirical`, `spot`, `try`) — with offline built-in zero-dependency W3C MathML rendering, `?` keyboard shortcut help and `@media print` multi-slide study-sheet export. Grounded builds cite selected materials; free-topic builds work without materials and are honestly marked **AI-drafted**.
- **Mount local packs, live-compile JSON & sync cards (`companion.attach`, `companion.sync`).** Point StudyHub at a single `.html` lesson or a folder of companion pages (`pages/*.html` or unbuilt `lessons/*.json` compiled live): existing courses link matching questions to exact `#slide` anchors (**Enrich existing**), while blank courses deterministically compile takeaway flashcards, boundary quizzes and oral/task drills at **0 model tokens** (**Full pack**, granting **First-Pass Credit** on walkthrough completion). Inside the sandboxed viewer, jump slides, sync dark/light themes, 1-click **Sync disk changes**, or highlight text to look up terms, ask the tutor (`companion.ask`), save cards to **Companion Catch-ups**, and sync `<pack>/feedback/questions.json`. See [Interactive Companions and external tools](docs/companions.md).

### Practise and review

Today's learning plan connects tasks to the library home. Ask AI for a plan based on real due reviews, weak areas, available materials and accepted tasks. Give feedback to revise it, or accept. Each action has a reason and estimated duration; suggestions become board tasks only after acceptance, with direct start and resume controls.

Today's time budget is separate from your saved weekday/weekend pace; zero minutes supports a rest day. Unfinished actions are allocated within the budget, and completed actions still count toward today's workload. Record actual time after completion. After at least five comparable completed-day records, the median estimates your usual pace; explicitly saved preferences always take priority.

Practice progress counts actual answers, flows use completed steps, and you explicitly mark a reading block complete. Opening content or skipping questions does not count, and completing an action does not establish mastery. AI sees compact titles, progress and exam dates, not full materials. Invalid or unavailable AI results are clearly labelled as local suggestions. Plans are saved by library and date, alongside ordinary board tasks.

- Answer, then read the explanation. **Help me understand** asks a tutor about the current question.
- Rate flashcards and open answers from 0 to 5; FSRS-6 picks the next review date from your rating and the days that really passed since the last review. Each rating button shows the gap it would give. Answering and scheduling make no model calls.
- **Mistakes & weak points** groups wrong answers by deck (or by topic), filters them by deck, status and keyword, and can **Generate variants**. **Mock exam** and **Statistics** show what still needs work.

<details>
<summary>How Help me understand keeps context</summary>

When DSH supports local subagents, repeated **Help me understand** on the same question keeps the same tutor and its conversation, and follow-ups sent together are answered in order. Moving to another question, editing the question or switching model starts a new tutor. A tutor is released after 2 idle minutes or 8 rounds; a new one receives the last 3 answered exchanges. Earlier answers stay saved with the question.

</details>

### Read your sources

- Sources keep their original file and earlier versions, and open full screen.
- **Original page** shows the PDF page behind a citation, **More › Translate…** adds a translation, and **Practise these pages** (the arrow beside **Make questions**, shortcut P) quizzes you on the pages you are reading.
- Select a passage to ask about it, or to generate candidate questions that you review and add to an existing deck.
- A source imported as text only can get its original back with **Add the original file**, with no reimport.
- When a source changes and a linked position is no longer certain, StudyHub asks you to relocate it instead of guessing.
- Explanations, notes, **Jobs** and the **Inbox** link back to the question or source they are about. The reader and question links help you return to the current question.
- Press `?` to see every keyboard shortcut.

## Choose a model

Generation, explanations and learning help use the model selected in your DSH session. To use a different model for StudyHub, open **Settings › Library & model** and change **Generation model** from **Follow current session**. DSH stores the model credentials.

- **Everyday use:** the [official DeepSeek API](https://platform.deepseek.com/).
- **Heavy use:** a Coding Plan, but only if it gives you an API key and allows DSH and your actual study use. Before you buy, check its supported tools, endpoint, models, concurrency and quota rules.
- **Subscriptions are not keys:** Claude Pro/Max and ChatGPT/Codex subscriptions do not provide a general API key for DSH. Separately billed Anthropic or OpenAI APIs can be added as third-party providers.

Setup steps: [configure a model provider](docs/install.md#configure-a-model-provider). For how many tokens each feature uses, see [token usage and estimates](docs/token-usage.md).

## Transcribe recordings

1. Open **Settings › Material parsing and retrieval › Audio transcription** and add a key for **Google Gemini** (AI Studio), **Groq** (Whisper) or **SiliconFlow** (SenseVoice, convenient in mainland China).
2. Open **Audio transcription**, click **Add audio** and then **Start import**. Nothing is uploaded until a provider is set up.
3. The transcript is saved as a source. Generate questions from it like any other source.

Only transcription uses these keys. Proofreading and translation use your DSH model by default, so their tokens are billed by your model provider and appear under **Model usage** in **Statistics**. **Live class** transcribes lectures in real time (producing bilingual transcripts) using either **Google Gemini** or the **offline local engine** (SenseVoice / Whisper, installed locally with no transcription key).

<details>
<summary>More about audio</summary>

- With several keys, StudyHub tries Gemini free, then SiliconFlow, Groq and Gemini paid. A single import can be set to use paid keys only.
- MP3, WAV, M4A and Ogg recordings over 45 minutes are split losslessly on import.
- Recordings are processed one at a time; within a recording, up to 3 proofreading and translation windows run in parallel by default (configurable 1–6, stepping down automatically on rate limits). Finished windows are checkpointed, and a retry reuses them.
- The **Reasoning strength of proofreading and translation** panel sets the reasoning level for each step from the levels the current model offers plus **Model default**. Higher levels take longer and do not guarantee better accuracy. When a model lacks a saved level, StudyHub uses the nearest level it offers (or **Model default** when the model has no adjustable levels). Only high-confidence corrections that pass the source-location check rewrite the text; the rest are left as suggestions for you to check.
- The **Usage console** on the audio page records this plugin's requests to the transcription providers (failures and retries included), tokens and audio minutes. It shows free and paid keys separately, with a 7-day trend, and keeps 31 days. Groq's remaining daily quota comes from its responses; for Gemini, you can enter the daily limit shown in AI Studio to get an estimate. Requests from other apps, live-class streams and DSH model tokens are not counted there.
- Keys are stored in `study/audio.json` in your DSH home (by default `~/.dsh/study/audio.json`), outside the library. The interface shows only whether a key is set and its last 4 characters. Keys never enter library exports or chats. The environment variables `GEMINI_FREE_API_KEY`, `GEMINI_PAID_API_KEY`, `GROQ_API_KEY` and `SILICONFLOW_API_KEY` fill in a key that is not saved.

</details>

See [audio import](docs/audio-import.md) and [live class](docs/live-class.md).

## Use StudyHub from the DSH chat

- **Study mode preset.** In a new session on DSH 0.4.1-alpha.1, open **Agent Mode** above the message box and select **StudyHub · Study Mode (学习模式)**. The assistant then takes "materials", "my notes" or "this lecture" to mean your StudyHub library, replies in your language, and asks when a request is ambiguous. Study mode can also run commands and edit files to prepare material before import. It writes results under `studyhub-work/` in the workspace, leaves your originals untouched, and asks before installing anything.
- **Ask about your library** in the main chat: see [query sources and decks from the main chat](docs/main-session-queries.md).
- **Save a question you could not answer.** Type `/study-spar <your question>` in a DSH chat. StudyHub files it in your question bank as a flashcard. Add `--mq` (or `as MCQ`) for single choice, `--multi` (or `as multi-select`) for multiple choice, or `--open` (or `as open question`); start with `--pre` (or `prerequisite:`) to file it as a prerequisite of the question you are working on.
- **Follow background tasks** in DSH's sidebar: see [background tasks and the sidebar](docs/generation-agents-sidebar.md).

## Update StudyHub

DSH plugins do not update themselves, and restarting DSH alone keeps the old version.

In DSH, open **Plugins › StudyHub**. Select **Check for updates** at the top of the page, then review and confirm the upgrade.

**No button?** Older installations still show their original description. Open StudyHub’s own **Settings › Backup, import and updates › About & updates › Check for updates**. If that option is missing or StudyHub won’t open, follow the manual steps below.

**StudyHub missing from the sidebar after an npm or dsh-market install?** Open `@ericwang1358/dsh-daily-flashcard` in DSH’s **Plugins** list. Even if it says **Not running** or reports a version conflict, let DSH finish checking. If you see **Update to 5.9.8** or a later version in the upper right, let background tasks finish, select it and confirm with **Update**. Only reinstall manually if no compatible update appears or the update fails.

A package name alone can resolve to an older release. For npm, enter the name and exact version in **Package name or address**, for example `@ericwang1358/dsh-daily-flashcard@VERSION`. Replace VERSION with a version published on npm. For DSH 0.4.1-alpha.1, use the full GitHub package above.

- **2.1.2 and later:** StudyHub asks GitHub for a new release at most every 6 hours. When there is one, a **Version x.y.z available** chip appears in its sidebar, where x.y.z is the new version. Click it, then **Upgrade to x.y.z** and **Upgrade now**. StudyHub downloads the package, checks it against the release's `SHA256SUMS-x.y.z.txt` and hands it to DSH's plugin manager. If background tasks are running, **Stop tasks and upgrade** stops them and keeps their finished parts. DSH may close the StudyHub page while it installs: open StudyHub again after a moment. The first time the new version opens, it says **Upgraded to x.y.z**, once. The check sends no study data; switch it off in **Settings › Backup, import and updates › About & updates**.
- **Manual upgrade** (including versions before 2.1.2). Download the complete `ericwang1358-dsh-daily-flashcard-VERSION.tgz` from the [latest release](https://github.com/EricWang1358/dsh-web-studyhub/releases/latest). Keep it packed. Let background tasks finish. Uninstall the old StudyHub in **Plugins**. Select **Add plugin**, then **Install a third-party plugin** if prompted. In **Package name or address**, enter the full file path or download URL. Select **Install**, then **Enable now** or **Enable**.

Some DSH versions (as seen on 0.2.2-rc.5) load the new version at once after a one-click upgrade. StudyHub asks for a restart when the upgrade window is titled **StudyHub x.y.z is waiting for a restart** (the sidebar chip then says **Restart DSH to finish the upgrade**); a window titled **StudyHub x.y.z has been upgraded** needs none. After a manual upgrade, and when StudyHub asks, restart DSH: quit the desktop app fully (including the tray icon) and reopen it, or restart the web service with its original profile and reload the page. A browser refresh alone does not load new plugin code. Your library and settings are kept.

## Data and privacy

**Stays on your computer**

- The library: sources and their original files, decks, answers and review schedules, saved in shards. By default it is in the DSH session's workspace folder; choose another folder in **Settings › Library & model**.
- Transcription keys, in `study/` in your DSH home (by default `~/.dsh/study/`). They never enter the library, exports or backups. DSH keeps the model keys. The MinerU token, if you use the optional MinerU official API, is kept the same way in `study/mineru.json`.
- The usage frequency record, if you turn it on in **Settings › Usage and experiments › Usage frequency record**. It is off by default, and StudyHub never sends it anywhere ([details](docs/usage-frequency.md)).

**Leaves your computer only when you use the feature**

- Generating questions or asking for help sends the selected source text to your model provider through DSH. **Suggest a focus** sends only titles and headings.
- Recordings go to your transcription provider. PDF conversion with MinerU runs on this computer by default; installing it downloads the program and its models (from mainland mirrors or the official sources) and uploads nothing. Only if you turn on the optional MinerU official API (with your own token, after confirming the first upload) is the PDF uploaded, to the endpoint that dialog names (mineru.net unless you set another).
- The update check asks GitHub for the latest version and sends no study data.

**Backups and older libraries**

- In **Settings › Backup, import and updates**, **Backup & restore** exports one JSON file with your sources, decks, review progress and answers. Original files that were copied into the library are included; originals attached by reference are only listed.
- A restore first saves the current library under `backups/`. It is refused while a generation job is running.
- An older library is migrated on its first write, and its original file is backed up. Libraries missing newer optional fields stay usable, and data from a plugin that is not installed is kept.
- To import a library from the older `study-lib-spar` tool, use the same Settings category and choose the folder that holds `study-lib.json`, `nodes/` and `quizzes/` (not the tool's source code). The import only reads those files, keeps the due dates, intervals and sources it can parse, and importing again does not overwrite existing progress.
- Clearing finished task cards keeps the sources and questions they produced. Audio usage records and keys are not part of library backups.

## Interface language

The interface starts in Chinese when your browser's first preferred language is Chinese, and in English otherwise. Switch it in **Settings › Interface** (where you can also pick the three-tier **Interface mode**: Full / Concise / Minimal); StudyHub remembers your choice. Buttons, errors, background progress, notifications, messages handed to the chat and new AI explanations follow it.

Switching does not translate what you saved: sources, file names, questions, notes and provider replies stay in their original language. New questions use the interface language unless you choose another in the **Language** field of **Create deck**. To read English under a Chinese question while you practise, open **More › Show English** on the practice toolbar ([details](docs/translate-en.md)). Audio transcripts keep their own source and translation languages.

## Choose components

The complete package installs seven components. DSH's own plugin manager lists them as **StudyHub** (the main package), **StudyHub · Core**, **StudyHub · Materials**, **StudyHub · Question bank**, **StudyHub · Question generation**, **StudyHub · Practice & review** and **StudyHub · Audio**. Turn each one on or off there. Saved data is kept while a component is off.

- **Create deck** needs Materials, Question bank and Question generation. Practice, **Mistakes & weak points**, **Mock exam** and **Statistics** need Question bank and Practice & review.
- A component that is off hides its pages or says that it is turned off.
- If several installed packages provide the same component, turn all of them off to switch it off.
- The release page also has each component as a separate package.

Details and safe source deletion: [customise components](docs/install.md#customise-components). Command-line installs: [install from the command line](docs/install.md#install-from-the-command-line).

## Development

StudyHub is an ES-module DSH plugin built on Cordis, with a React interface bundled by esbuild. Its seven components work together through public plugin APIs; see [architecture](docs/architecture.md). The package is named `@ericwang1358/dsh-daily-flashcard`; the product name is StudyHub.

```sh
npm install --legacy-peer-deps
npm run verify         # lint, tests and build
npm run test:fast      # the tests without browser, ffmpeg and program-starting files, for quick iteration
npm run dev            # preview at http://127.0.0.1:4178 (after a build)
npm run build:demo     # static demo in output/static-demo-site/dist
npm run release:pack   # release packages and SHA256SUMS-<version>.txt in output/release-<version>
```

- `npm run dev` needs `npm run build` (or `npm run verify`) first, because it serves `dist/`. It uses a throwaway library in `output/preview-library` and keeps global study files in `output/preview-home`, never in `~/.dsh`. Add `-- --library=<dir>` to open another library, and set `STUDY_FAKE_MODEL=1` for a deterministic fake model.
- `npm run release:pack` does not build; run `npm run verify` first.
- `npm test` (and so `npm run verify` and CI) always runs every test file, starting the longest first from the durations of the last run (cached in `node_modules/.cache/studyhub-tests/`; a machine with no timings of its own, such as a CI runner, orders by `tests/test-weights.json`). Full runs on one machine take turns through a lock file in `~/.cache/studyhub-tests/`: a second run prints one line and waits (at most 20 minutes, then it goes ahead with fewer workers); set `STUDY_TEST_NO_LOCK=1` to skip the queue. `npm test -- tests/<file>.test.mjs` runs just those files without queueing.
- `npm run test:fast` skips the files named in `tests/slow-tests.json`: those that launch a browser, run ffmpeg or start another program. `tests/slow-tests-list.test.mjs` fails when a new test file does one of these and is not listed, so the fast tier stays fast; run `npm run verify` before a pull request.
- `npm test -- --plugin=audio` (add `--list --explain` to see the choice and why) runs what the changes since the merge base with `origin/main` need when the audio plugin owns them: its tests, slow ones included, also the consumers' tests for a change of its public surface, and the full suite for any shared or unknown path. Ownership is in `tests/plugin-tests.json`. It does not run the tests under `packages/`, and CI still runs everything.
- The host supplies the DSH SDKs `@deepseek-ai/dsh-tools` and `@deepseek-ai/dsh-llm` (optional peers; DSH 0.4.1-alpha.1, 0.4.0-rc.2, 0.4.0-rc.1, 0.4.0-alpha.2 and 0.4.0-alpha.1, supported DSH 0.2 releases and 0.3 prereleases from 0.3.0-alpha.1). Stable DSH 0.3.0 is not in the compatibility range. Tests that need a missing SDK report an explicit skip.
- Every PR runs the full root suite on Linux with Chromium, Windows smoke and affected fast tests, the terminal suites, browser smoke, lint, builds, and the applicable Spring checks. Pushes to main also run the full Windows suite. The aggregate verify check also measures total wall time including queueing against a 10-minute target (report-only warning). The shard matrix is in [.github/workflows/verify.yml](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/.github/workflows/verify.yml). To reproduce a shard, use the fraction from its job name with `node scripts/test.mjs --shard=2/12`. The durations artifacts supply the per-file weights for subsequent runs.
- The [static demo](docs/static-demo.md) runs the real interface with public examples and prepared replies instead of a live model.

## Documentation

- **Install:** [installation and model setup](docs/install.md)
- **Sources:** [PDF to quizzes and flashcards](docs/pdf-workflow.md) · [large textbooks](docs/large-documents.md) · [MinerU conversion](docs/mineru-conversion.md) · [JSON deck import](docs/json-import.md)
- **Science tools and media:** [display settings and local tools](docs/science-settings.md) · [images and formulas](docs/images-latex.md) · [calculation guidance](docs/calculation-guidance.md)
- **Questions:** [quality checks](docs/assessment-quality.md) · [your own reference questions](docs/reference-questions.md) · [adding questions to a deck](docs/supplementation.md) · [retiring a question](docs/slay.md) · [showing questions in English](docs/translate-en.md) · [token usage](docs/token-usage.md)
- **Studying:** [course study, archived learning flows and study notes](docs/study-workflows.md) · [coaching and personalised questions](docs/coach.md) · [follow-up questions](docs/followup.md)
- **Audio:** [audio import](docs/audio-import.md) · [live class](docs/live-class.md)
- **Chat and tasks:** [main chat queries](docs/main-session-queries.md) · [background tasks and the sidebar](docs/generation-agents-sidebar.md)
- **Interactive Companions & external tools:** [cross-discipline HTML lessons, companion packs and Archify](docs/companions.md)
- **Optional:** [usage frequency record](docs/usage-frequency.md) · [Jev decision layer (experimental)](docs/jev-experimental.md)
- **Developers:** [architecture](docs/architecture.md) · [architecture case study](https://github.com/EricWang1358/dsh-web-studyhub/tree/main/docs/case-study) · [verification records](docs/verification.md) · [voice and tone for interface text](docs/voice-and-tone.md) · [FSRS-6 review scheduling](references/sm2-scheduling.md) · [legacy study-lib-spar format](references/library-schema.md)

## Join the project

Contributions of code, bug reports, testing and documentation are welcome:

- Open an issue or feature discussion in [GitHub Issues](https://github.com/EricWang1358/dsh-web-studyhub/issues), or send a pull request after running `npm run verify`.
- Chinese-speaking contributors can also join the StudyHub QQ group listed in [README.zh-CN.md](README.zh-CN.md).

## Feedback and license

Report a bug or ask a question in [GitHub Issues](https://github.com/EricWang1358/dsh-web-studyhub/issues).

MIT License; see [LICENSE](LICENSE). The learning-quality and scheduling references are in [`references/`](references/).
