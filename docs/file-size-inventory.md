# Source file size and change frequency

Run the full inventory from a Git checkout.

```sh
npm run qa:file-size
```

The inventory reads regular source files from the selected commit (HEAD by default). It uses the same physical-line count, 800-line threshold, source extensions and path exclusions as the [changed-file guardrail](../scripts/qa/file-size-guardrail.mjs). Blank lines count. An empty file has zero lines and a final newline adds no extra line. The inventory includes tracked tests and styles covered by the guardrail and omits names flagged as generated artifacts. It sorts all files over the limit by line count, with path order breaking ties.

Churn is the number of non-merge commits reachable from the selected commit that touch the exact path in the preceding 30 days, based on Git committer timestamps. A renamed file's current path starts counting at the rename commit. In a shallow clone, file sizes are available and churn is marked unknown until the full history is fetched. The command exits zero when it finds oversized files.

The [Verify workflow](../.github/workflows/verify.yml) runs its existing changed-file guardrail on pull requests as a non-blocking check. Use that check for files added, grown across the threshold, or grown while already over it. Use the inventory to find large files anywhere in the tree, including unchanged ones. The [exception notes](../scripts/qa/file-size-allow.txt) record a reason and review date for deferred work. They annotate the inventory without suppressing its rows or changing the CI policy. Review them when due and remove a note after the file is split or the reason expires.

## December 9, 2026 baseline

The report counted 5,287 eligible files, including 170 over 800 lines. Reproduce the full ordering and 30-day counts with the commit and timestamp used for this snapshot.

```sh
npm run qa:file-size -- --ref f59f0a396877013bb75063f2ed69a6cf510f705b --as-of 2026-12-09T09:00:00Z
```

| Largest files in the full inventory | Lines | 30-day commits |
| --- | ---: | ---: |
| `tests/question-term-marks-browser.test.mjs` | 2,753 | 24 |
| `packages/studyhub-tui/tests/domain-tasks-audio.test.mjs` | 2,733 | 2 |
| `packages/studyhub-tui/tests/domain-library-decks.test.mjs` | 2,472 | 3 |
| `packages/studyhub-tui/tests/legacy-rounds-23-35.test.mjs` | 2,455 | 3 |
| `tests/course-method-s3.test.mjs` | 2,311 | 2 |

| [Issue #2521](https://github.com/EricWang1358/dsh-web-studyhub/issues/2521) targets | Lines | 30-day commits | Follow-up |
| --- | ---: | ---: | --- |
| `packages/studyhub-tui/src/views/library/CourseSettingsModal.tsx` | 2,243 | 4 | B |
| `ui/WrongBook.jsx` | 2,141 | 37 | B |
| `packages/studyhub-tui/src/views/audio/AudioView.tsx` | 2,050 | 11 | D candidate, pending owner selection |
| `lib/companion/companion-lesson.js` | 1,919 | 6 | C |
| `lib/exam-coach.js` | 1,656 | 10 | C |
