# Native DSH terms budget for #1219 and #1220

On 2026-11-29, DSH 0.2.2-rc.5 submitted the same synthetic Chinese topography card through the panel’s `study-workspace/call` RPC and `assist.start`. Each job started in a fresh course with one source, zero candidate cards and an empty followup history. The only upstream route was `opencode-go/hy4-flash-free`. The loopback recorder captured the selected model, request limit, response text, finish reason and provider usage. DSH performed its normal validation and saved the results.

## Measurements

Output includes reasoning. Time runs from submission until the panel reported a terminal result, including polling. The raw character count covers the visible reply, including the JSON wrapper. Each row used one model call.

| Prompt and budget | Marked terms | Input tokens | Output tokens | Reasoning tokens | Raw characters | Seconds | Finish | Saved check cards / followups |
|---|---:|---:|---:|---:|---:|---:|---|---:|
| Original, 10,000 | 3 | 2210 | 10000 | 8721 | 3098 | 49.94 | length | 0 / 0 |
| Original, 10,000 | 6 | 2224 | 10000 | 8843 | 2672 | 59.65 | length | 0 / 0 |
| Original, 10,000, fresh repeat | 3 | 2211 | 10000 | 10000 | 0 | 71.42 | length | 0 / 0 |
| Compact, 10,000 | 3 | 1522 | 10000 | 9001 | 2307 | 58.39 | length | 0 / 0 |
| Compact, 10,000 | 6 | 1536 | 10000 | 10000 | 0 | 59.67 | length | 0 / 0 |
| Original, 16,000 | 3 | 2219 | 10645 | 8868 | 4029 | 62.58 | stop | 7 / 1 |
| Original, 16,000 | 6 | 2233 | 10612 | 8895 | 3952 | 59.43 | stop | 7 / 1 |
| Original, 16,000, final route check | 3 | 2221 | 8150 | 6742 | 3426 | 54.78 | stop | 4 / 1 |
| Original, 16,000, final route check | 6 | 2235 | 13262 | 11202 | 5183 | 78.78 | stop | 7 / 1 |

## Selection and repair

With the original prompt, both jobs used more than 10,600 output tokens in the first 16,000-token trial. The compact prompt cut about 700 input tokens but neither job finished at 10,000. On six terms, reasoning used the entire allowance before any JSON appeared. The original prompt at 16,000 also preserves the existing teaching instructions. The trials establish a working allowance for this sample. The minimum and the long-run success rate remain unknown.

The normal terms job reads the provider and model selected for the attempt. Only the initial terms request on this exact route receives 16,000. The isolated DSH profile specifies a 131,072-token context and exposes no adjustable reasoning effort for this model. The endpoint accepted a 16,000-token request. Its hard output ceiling remains unknown, so the change uses the allowance verified on this route.

The native child reports a length stop before the application receives a complete reply. DSH therefore never saved the partial ladders or attempted a format repair on them. A completed reply rejected by the validator still gets at most one repair at 10,000 tokens, within the existing eight-minute job deadline.

## Saved ladders and teaching quality

On the final code, every marked term appeared exactly once at layer 1. The three-term ladder added 高程 as a foundation. The six-term ladder added 水平距离. Every declared prerequisite came earlier and every check card cited at least 12 literal source characters. All 11 generated cards were reachable from their original cards. Reading the manifest-selected deck files independently confirmed the saved card contents, prerequisite links and one followup per job. Both replies passed as complete JSON on their first attempt.

The final check questions tested definitions and relationships. For example, the slope card asks which distance belongs in the denominator. Most questions tested recall. The six-term plain explanation used 同高线 for the previously defined 等高线. An earlier accepted sample also described adjacent contours ambiguously as equally high, although its formal definition and saved answer were correct. The glossary comparison in the original acceptance report still provides the ask-mode evidence. Its glossary answer explained all five marked terms before its calculation.

## Reproduction and verification

The fixture is `$env:TEMP/dsh-1219-1220-fixture.json`. Under `$env:TEMP/dsh-open45-live-terms`, `acceptance.md`, `host-sYVUVv` and `repeat3-y0DGeU` contain the original baseline and partial replies. Under `native-candidates-v2`, the three fresh run directories are `compact-10000-ehe15p`, `budget-16000-xRxyey` and `selected-route-16000-wlZa3E`. Each contains its code diff, provider counters, raw replies and app records. The recorder kept the visible prefix of each interrupted stream. The runner used the panel RPC directly.

From this worktree, the following PowerShell command creates a fresh profile, runs both final cases and checks the resulting cards. It uses the same approved OpenCode Go credential as the original sample.

```powershell
node (Join-Path $env:TEMP 'dsh-open45-live-terms/native-candidates-v2/host.mjs') verify-16000 3,6
```

All 57 tests passed across `assist-terms`, `course-terms`, `prerequisite-count`, `assist-request`, `terms-assist-job-subagent` and `unified-runtime-assist`. The request-level checks covered the selected route, provider and model mismatches, direct fallback, each other assist mode and the repair limit. Restoring the original budget broke the positive tests. Removing the route restriction broke the mismatch test. Lint, typecheck, the library dependency graph and changelog validation passed.
