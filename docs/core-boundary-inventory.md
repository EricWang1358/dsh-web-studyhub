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

Use Node 22.19 or later. With the lockfile's runtime packages already in the npm cache, the install and the example can run offline.

```sh
npm ci --offline --omit=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund
node --import ./experiments/core/without-dsh.mjs ./experiments/core/example.mjs
node --test tests/core-boundary-parity.test.mjs
```

The example's preload rejects DSH module resolution and blocks the network entry points used by the Node process. The example imports one text source, generates one quiz card, publishes it to the Bank, answers it in a practice review and checks the persisted FSRS review. It reports one import, generation, publication, review and repetition, with four fake model calls. It deletes its temporary library on exit.

The parity test compares direct Bank reads, append receipts and conflicts with the same calls through the installed Bank context. It compares two fixed-time batch grades against the installed Study context and the scheduler, including a card with legacy review state. The [existing FSRS parity suite](../tests/fsrs-parity.test.mjs) continues to cover the other runtime review surfaces.

The prototype uses the current checkout and its runtime dependencies. A separately installable core, a standalone snapshot contract, and automated comparison with the DSH plugin and its UI RPC surfaces remain open.
