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

This graph covers the imports taken by the example, including lazy imports reached in that run. The Host comparison uses its production handler with an in-process session, so native DSH activation, the registered panel transport and browser UI still need an end-to-end comparison. A separate package and a portable snapshot contract remain open.

## Rollback

Revert the D follow-up to return to `5172fe58dd93e08fdfe881d06057d73a81eb52b4` while keeping the original repo-local example. The follow-up adds CI and test evidence and leaves the production code and stored library schema unchanged. Both the check and the example remove their temporary directories.
