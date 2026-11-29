# Navigation and question-flow audit, 2026-11-29

The tracker still has unchecked boxes for closed children. This audit records the individual issue states and the scope of the local navigation work. [Tracker #1190](https://github.com/EricWang1358/dsh-web-studyhub/issues/1190)

| Work | Evidence and disposition |
| --- | --- |
| #1201 usage data | Closed on November 28. The owner approved looking at actual clicks first. The posted sample spans 57 days, with activity on 44. The owner used Mistakes on 25 days (78 clicks), Stats on 24 (54), and Mock exam on 23 (49). A single developer using two sidebar layouts cannot establish typical student use. [Data and collection limitations](https://github.com/EricWang1358/dsh-web-studyhub/issues/1198#issuecomment-7239572552) |
| #1191–#1197, #1202–#1204 | All closed. #1194 was folded into #1197. #1196 delivered opening the matching book section and returning to the question. Reading that section beside the question was explicitly deferred. [Book-section implementation](https://github.com/EricWang1358/dsh-web-studyhub/pull/1209) |
| #1212–#1218, #1221–#1226, #1240–#1243 | All closed, as is the flashcard auto-advance follow-up #1246. D7 was implemented in #1245. Filling an already-known term reuses its live check card. [Check-card reuse](https://github.com/EricWang1358/dsh-web-studyhub/pull/1245) |
| #1198–#1200 (D1–D3) | This branch implements the requested three default main entries, a single exam entry, and the first course-overview step with the chapter tree as the entry. Existing custom pins keep their destinations. An installation with no saved order receives the new defaults. The larger proposal for reading book passages directly on tree nodes and rendering alternative trees in place remains follow-up work. [Course-overview stages](https://github.com/EricWang1358/dsh-web-studyhub/issues/1200) |
| #1220 and #1219 | Their owners have user authorization to exercise the real model in a parallel lane. #1231 delivered the first half of #1219. The remaining limit decision depends on the six-term run’s observed output length and truncation. Only that lane can report the actual outputs, glossary-aware explanations and resulting limit decision. [Real-model acceptance](https://github.com/EricWang1358/dsh-web-studyhub/issues/1220) · [Limit decision](https://github.com/EricWang1358/dsh-web-studyhub/issues/1219) |

The owner review of the question-screen details listed under “写规格时定的，等过目” remains unrecorded in #1190. D4 (the board RFC in #1160), D5 (merging equivalent term spellings after representative glossaries exist) and D6 (which opt-in capabilities gain a new default) are separate product decisions. #1162 documents the switch rollout. This navigation change supplies no evidence for changing those defaults. [Board proposal](https://github.com/EricWang1358/dsh-web-studyhub/issues/1160) · [Existing switch rollout](https://github.com/EricWang1358/dsh-web-studyhub/issues/1162)

The requested delivery ends at local commits. Merge, release, installation and owner acceptance require separate evidence. The existing QA baseline counts the steps in three specific learning journeys. [Click baseline](click-baseline.md)

## Exam reminder verification

The local Chromium preview used two active courses in a temporary library with no review book. The selected course had an exam in three days. The other course had an exam today. In Chinese and English, at both 1280 and 420 pixels, the closed More row named the selected course and its date in the tooltip. On the phone the menu button carried the reminder until the drawer opened. Expanding More exposed the marked Exam row. Opening Exam cleared the reminder and left the mock-exam action visible.

`node --test tests/nav-alert.test.mjs tests/next-step.test.mjs` covered the last eligible day, competing alerts, absent mock capability, uncategorized and all-course scopes, the child pages, translations and the book requirement on the home card.

## Grouped routes and compatibility

The fresh sidebar showed Study library, Sources and Create deck. Separate Chromium profiles with six existing pins kept their order after opening a child and reloading. The eight profiles covered Chinese in light mode and English in dark mode, each at 420 and 1280 pixels. The storage regression also compares the original v2 bytes after mounting the sidebar. Older pre-v2 layouts keep their previous six-pin migration.

In each language and width, the course outline opened the review book, skeleton and graph and returned to the outline. The Exam page opened calibration, gap filling and mock exam and returned to Exam. The gap-filling action followed the host’s blueprint switch. Opening a book section from a question still offered a return to that question. Separate Chromium runs exercised five destinations using the previous UI bundle and the new one, for 20 landings. The feature finder also opened the graph in Chinese and the book in English and put focus at the destination.

Local evidence is under `.local/qa/navigation/{sidebar,exam,course}`, `.local/qa/navigation/legacy-shortcut-qa.json`, `.local/qa/navigation/finder-course.json` and `output/qa/navigation-1190`.

The packaged plugin also ran on DSH 0.2.1-rc.2. At 1280 × 900 in Chinese, a seeded course reached all six tools and returned to the corresponding entry. The browser reported zero page errors and the host recorded zero model calls. The local evidence is in `.local/qa/navigation/mounted-host/result.json`.

The workspace loader still meets its six-wave limit. It loads 3,849,848 shipped JavaScript bytes before displaying the workspace. The loader test checks that the Exam page has its own deferred chunk.

On the same installed host, the stock `qa:dsh` run passed its first 12 steps, including the Stats selector and both hand-offs. The first preset-chat tool turn timed out waiting for Send. The fake model treats the host’s per-turn time annotation as the latest learner request. The unchanged baseline fixture reproduced that response. The complete baseline host replay also timed out waiting for Send during preset chat. A supplemental fixture that ignored the annotation still encountered a disabled Send button, so the annotation alone cannot explain that timeout. Both stock runs stopped before the two child-session steps. See `.local/qa/navigation/dsh-retry/summary.json`, `.local/qa/navigation/baseline-preset/result/summary.json` and `.local/qa/navigation/baseline-fake-time-control.json`.
