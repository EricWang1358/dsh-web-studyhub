# Core boundary inventory

StudyHub uses the same Bank, scheduler and generation implementations in its plugin runtime and in the local `StudyService` facade. This prototype exercises a caller-owned Bank transaction and clock, then runs a local import, generation, publication and review through the existing facade.

| Surface | Shared implementation | What the caller supplies |
| --- | --- | --- |
| Bank | [Bank operations](../lib/contexts/bank/api.js) already handle validation, cited material, version conflicts and replay receipts. Direct callers and installed contexts execute the same operations. | The runtime supplies library views and transactions. The direct parity test supplies those state and evidence ports in memory, along with a clock and an ID generator. The plugin keeps its default clock and IDs. |
| FSRS | [Batch review](../lib/contexts/study/voice-handoff.js) updates the stored reviews. [The scheduler](../lib/sm2.js) takes an explicit review timestamp, and [FSRS reads](../lib/contexts/study/fsrs-read.js) interpret calendar-local days. | A direct batch caller supplies state, grades and the clock. The installed runtime obtains state from its transaction and uses the default clock. Read-side local-day semantics remain unchanged. |
| Library snapshots | [Snapshot operations](../lib/contexts/library/snapshot-operations.js) compose projections with runtime state. | The composition supplies storage, job services and reads, recovery, routing and coach status, language, and logging. A standalone snapshot API would need an explicit contract for these dependencies. |
| Generation | [Generation helpers](../lib/generation.js) implement the prompts and transformations. [StudyService](../lib/service.js) invokes the existing runtime, which runs the authoring and generation operations. | The runtime needs library storage and request model services. The example injects a deterministic fake model and uses a temporary local library. |

Importing the generation helpers and assembling an ordinary author prompt no longer read the recruitment reference. The synchronous `authorPrompts()` reads and caches it on the first role-based request so existing synchronous callers keep their API. A missing asset surfaces on that request with the filesystem error, and a later request can retry. The reference is still required for role-based generation.

## Run from a fresh checkout

Use Node 22.19 or later and a git checkout. With the lockfile's runtime packages already in the npm cache, the install and the example can run offline.

```sh
npm ci --offline --omit=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund
node --import ./experiments/core/without-dsh.mjs ./experiments/core/example.mjs
node --test tests/core-boundary-parity.test.mjs
node experiments/core/check-isolated.mjs
```

The example's preload rejects DSH module resolution and files resolved outside the checkout. It blocks the Node network entry points used by the experiment. The example imports one text source, generates one quiz card, publishes it to the Bank, answers it in a practice review and checks the persisted FSRS review. It deletes its temporary library on exit.

The parity test runs the same Bank reads, append receipts and conflicts through direct operations and the Host's `call` handler. It checks the Host's public error code, message and details. It compares two fixed-time batch grades against the Host and the scheduler, including a card with legacy review state. At a fixed local clock, it compares shared snapshot projections, unchanged polls and the partial update that occurs when a card becomes due. Each caller uses its own snapshot fingerprint. The existing `tests/fsrs-parity.test.mjs` suite covers the other runtime review surfaces.

Full CI runs the isolated check after the regular install warms the npm cache. The check copies tracked inputs into a temporary directory outside the checkout, installs only locked production dependencies, verifies no DSH peer packages were installed, and records the example's resolved import edges. The Windows run from base `5172fe58dd93e08fdfe881d06057d73a81eb52b4` plus the D changes installed 29 packages, completed one import, generation, publication, review and repetition, and recorded four fake model calls, 3,077 edges and 736 resolved modules. The last two counts describe the observed runtime and can vary with Node and platform.

This graph covers the imports taken by the example, including lazy imports reached in that run. At `589beed7e54bf1c8f6dcba8a0ee6ba8e20c2f79d`, a second Windows run used a physical copy of 29 locked runtime dependencies with the DSH peers omitted. It completed the same flow with four deterministic in-process model replies and recorded 3,130 import edges across 759 resolved modules, including no `lib/host.js`. The experiment calls `StudyService` directly. The 2026-12-16 decision for #2513 keeps the current directories, installation entry points and package boundaries. The offline example stays in the regression suite.

### Reopen a saved review offline

After publishing and reviewing one card, the example disposes its service. A fresh Node process opens the same disposable library and reads the original card by ID through `bank.get`. It must return every saved scheduling field, including `due_at` and `repetitions`. A new process cannot rely on the first process's in-memory Store cache. Both processes install [the offline guard](../experiments/core/without-dsh.mjs). The regression test also attempts a DSH import and a fetch of a local data URL and requires both refusals.

The [clean install check](../experiments/core/check-isolated.mjs) records separate import graphs. The first must reach the service, Bank, FSRS and the injected model. The [reader](../experiments/core/reopen.mjs) must reach the service, Bank and Store without loading the model fixture. Neither graph may load `lib/host.js`.

On Windows with Node 24.15.0, the isolated install used 29 production packages. The run produced one source, one generated and published card, one repetition and one reopened card. The first process used four fake model calls and resolved 768 modules across 3,151 edges. The reader resolved 268 modules across 719 edges. The checks enforce the data and module boundaries without pinning platform-specific graph sizes.

## Native Host activation

A separate Windows rehearsal at the same commit built the StudyHub 5.7.0 Host client from source and registered it as a locally linked bundle in the official DSH `0.2.1-rc.2` Web template. It used a fresh DSH home, a synthetic workspace and library, and a dummy local provider. Clicking StudyHub in Chromium mounted the app. The first run captured 11 panel RPC responses with HTTP 200. One fresh-profile run captured no responses in a two-second window. A repeat with an eight-second window captured 14 HTTP 200 responses, including panel-originated `snapshot`, `board.get` and `binding.get`. The dummy provider received zero connections.

The native `session/list` and `session/create` routes established a session for direct calls to the registered `/api/study-workspace/call` route. Responses echoed the request ID. `runtime.capabilities` returned 19 contexts, `snapshot` returned the synthetic deck and an unchanged response on the next poll, and `bank.get` returned the same payload as direct `StudyService`. A bad session ID returned a `STUDY_ERROR` in the response envelope. The browser check covered panel startup and transport. Rendering the seeded card in Manage remains a separate browser check.

A fresh synthetic library also exercised writes through the registered native route. The first `bank.append` added one cited card and advanced the deck from version 0 to 1. Direct Core returned the same receipt and replay result, and the stale-version and changed-payload requests returned the same conflicts. The native `card.review.batch` graded a legacy review with `due_at`, `interval_days: 20`, `ease_factor: 2.8` and eight repetitions. Grade 4 recorded `fsrs-6` and nine repetitions. The direct Core call used the timestamp persisted by the native review and produced the same receipt and schedule. Both paths deduplicated the retry. After the Host stopped, a fresh store read found the same deck and append receipt, one review attempt and the preserved legacy field. The attempt matched Direct Core apart from the generated ID. The dummy provider received zero connections.

A separate private Web profile installed the locally built StudyHub 5.7.0 tarball through the official offline plugin command. DSH registered the bundle from the package directory in that profile, and Chromium mounted StudyHub. Direct browser calls on the installed bundle repeated the session, capabilities, snapshot and Bank read checks. The panel observation window yielded no panel-originated requests. The dummy provider received zero connections.

Use a disposable checkout at the recorded commit with QA dependencies and Chromium available. Point the existing QA runner at an already installed official CLI and use free loopback ports. The runner builds and packs the plugin, generates a private DSH home from the Web template, and runs a fuller browser walk against its own local fake model.

```powershell
node --test tests/core-boundary-parity.test.mjs tests/host-boot-lazy-browser.test.mjs
node scripts/qa/dsh-e2e.mjs --lang en --dsh-version 0.2.1-rc.2 --dsh-bin $DshBin --port 3190 --model-port 4194
```

To reproduce the offline installation, warm the private pnpm store with the locked dependencies, build with `npm run build` and run `npm pack --offline --ignore-scripts`. From a private DSH Web profile, pass the tarball to `dsh plugin --profile studyhub-e2e add <tarball> --offline --store-dir <private-store> --cache-dir <private-cache>`. Verify that the installed package resolves inside the profile before opening StudyHub.

For a narrower source-linked rehearsal, open a disposable shell and generate a fresh private template with the official CLI. In the resulting profile manifest, add the built checkout as a local dependency and append its package name to `dsh.profile.bundles`. Resolve the dependency from that profile's `node_modules`. Reuse `dshPatch`, `bootDsh` and `openDsh` from [the native QA runner](../scripts/qa/dsh-e2e.mjs) with temporary documents and a loopback-only dummy provider. Set `STUDYHUB_QA_FAKE_KEY` to a synthetic sentinel for the test overlay and point `daily-flashcard` at a temporary `libraryRoot` seeded through `StudyService`.

```powershell
$env:DSH_HOME = Join-Path ([System.IO.Path]::GetTempPath()) ("studyhub-core-" + [guid]::NewGuid())
node $DshBin --profile studyhub-e2e --from-default-profile web --dump-config
node --input-type=module -e "import { buildHostClient } from './scripts/build.mjs'; await buildHostClient()"
```

After opening the private host in Chromium, create a session with `session/create` and `args.request.cwd` set to the synthetic workspace. POST a JSON envelope with `type: "client-request"`, a unique `rpcId`, `method: "study-workspace/call"` and `payload: { sessionId, action, args }` to the registered route. Compare the returned Bank payload to `StudyService.call` for the same ID and verify the snapshot's unchanged response by passing back its fingerprint as `since`. Click StudyHub in the native UI to check panel mount separately. For the write comparison, seed equivalent native and direct fixtures with a version-0 deck and a legacy review. Replay one operation ID, send a stale deck version and a changed payload, and compare the envelopes. After grading the legacy card through `card.review.batch`, use its persisted review timestamp for the direct Core comparison. Stop the isolated Host before checking the persisted records.

## Rollback

Revert the D follow-up to return to `5172fe58dd93e08fdfe881d06057d73a81eb52b4` while keeping the original repo-local example. The follow-up adds CI and test evidence and leaves the production code and stored library schema unchanged. Both the check and the example remove their temporary directories.
