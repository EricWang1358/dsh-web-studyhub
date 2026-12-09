# Local sync prototype

This experiment for [#2514](https://github.com/EricWang1358/dsh-web-studyhub/issues/2514) runs with generated cards, two local processes, and a fake generation worker. The application does not import it. It has no remote transport, service configuration, account data, or model calls.

## Run it

From the repository root with Node 22 and the project dependencies:

    node experiments/sync/simulate.mjs
    node experiments/sync/simulate.mjs --snapshots
    node --test tests/sync-prototype.test.mjs

The first command prints the counts and three representative card states for each strategy. The second prints the complete projection and conflict records. The test exercises both replica processes and all three strategies. To reproduce the checkpoint-termination test alone:

    node --test --test-name-pattern "worker process termination" tests/sync-prototype.test.mjs

## Operation semantics

Each replica maintains an in-memory operation journal. After receiving operations it advances its Lamport clock to the greatest observed clock. A local edit increments that clock and issues an operation ID scoped to the replica. The application replays the union in ascending order by Lamport clock, then operation ID using code-unit order. Identical duplicate deliveries have no effect. Reusing an operation ID with different data rejects the entire delivery. A replica can be reconstructed from a retained journal. This implementation replays the full journal and leaves compaction, transport and durable replica storage for a separate decision.

Updates carry both an edited field and the replica's resulting card snapshot. The field edit also records the prior operation ID that the author observed for that field. This prevents the field-merge and queue strategies from treating a sequential edit as an offline conflict.

| Strategy | Same field | Separate fields | Cost |
| --- | --- | --- | --- |
| LWW | The later card snapshot wins. The earlier value remains in the conflict record. | An older snapshot can overwrite or omit another replica's field. The lost value remains in the conflict record. | No manual decision is required. A stale snapshot can replace unrelated edits, and the audit log also includes intentional overwrites. |
| Field merge | The later field value wins. A competing value and both operation IDs remain in the conflict record. | Both fields survive. | Useful when fields are independent. A same-field winner can still be a poor choice, and a combination across fields can be inconsistent. |
| Manual queue | The first applied competing value remains visible until a resolution operation selects one of the candidates. | Both fields survive. | Preserves both options and allows deliberate resolution. Someone must settle each remaining competing field, or accept the earlier value until then. |

A delete keeps the card ID as a tombstone in all strategies. It records the complete previous state. Updates after a tombstone cannot resurrect it and their attempted values are logged. A queue resolution names both candidate operations, and a stale resolution is recorded without overwriting a newer selection. Tombstones have no expiry in the prototype. Queue conflicts are replayed from the same journal as the cards.

### Local evidence

Both processes begin with 1,000 generated cards. Each writes exactly 100 different card operations offline. Forty edits overlap, including 20 same-field changes, 10 separate-field pairs, and 10 delete/update pairs. The parent then exchanges both sets of offline operations with duplicates and different orders over local process messaging. The projections and conflict records agree on both sides.

| Strategy | Unique operations | Active cards | Tombstones | Examples of recorded conflict disposition |
| --- | ---: | ---: | ---: | --- |
| LWW | 1,200 | 990 | 10 | 170 value overwrites (20 competing prompt overwrites), 10 unrelated fields lost from stale snapshots, 10 deletions |
| Field merge | 1,200 | 990 | 10 | 20 competing field values retained in the log, 10 deletions |
| Manual queue | 1,200 | 990 | 10 | 20 pending competing values, 10 deletions |

Card 61 retains A's prompt in LWW and field-merge, and B's first-applied prompt in the queue until a reviewer chooses. Card 81 demonstrates the separate-field difference: A's hint and B's answer both remain with field-merge and the queue, while LWW records B's removed answer. Card 91 is a tombstone, and its delete record retains the last prompt (B's). The fixture tests the ID and field outcomes across all 1,000 cards, and a separate replay demonstrates an actual queue resolution.

### Independent offline verification

An isolated Windows run at `988c613091da809ae52bb9276ab57ec91bfc7506` used Node.js 22.22.3, the locked runtime dependencies, and a network-denying preload inherited by both replica processes and all worker subprocesses. Each replica made 100 edits before exchanging operations. Two full snapshot runs were byte-identical. An independent check matched all 1,000 IDs and card states per strategy and checked each conflict's operation IDs and values. The logs contained 190 entries for LWW (170 value overwrites, 10 unrelated fields overwritten, 10 deletions), 30 for field merge (20 competing values, 10 deletions), and 30 for the queue (20 pending decisions, 10 deletions).

All eight prototype tests passed in the isolated run. The worker termination test reopened the first checkpoint in a fresh process, submitted only the next step, and observed no work on a third invocation. The #2509 crash check at `after-manifest-replace` separately recovered the committed library through an independent reader.

From a clean Windows checkout with the locked runtime dependencies available locally, run the following in a disposable PowerShell session.

```powershell
$guard = ([Uri](Resolve-Path 'experiments/core/without-dsh.mjs').Path).AbsoluteUri
$env:NODE_OPTIONS = "--import=$guard"
node experiments/sync/simulate.mjs --snapshots
node --test tests/sync-prototype.test.mjs
```

## Durable fake generation worker

The queue uses the atomic file and lock primitives used by the local job archive. An immutable ordered list of fake step inputs determines its job ID. Each step has a stable ID derived from the job ID and its index. `advance` takes one step and persists its checkpoint and completion state together, in the explicit fixture directory under `sync-prototype/ledger`. Another process can resume by reading that file. Completed units do not get submitted again. Invalid or newer checkpoint formats fail closed and retain their bytes.

The queue saves the retry policy at submission. A transient failure schedules a bounded exponential delay. Each later `advance` checks the stored time before dispatching. A permanent failure or exhaustion stops the job. Cancellation records a terminal state and signals the active worker in the same process. Across processes the canceled state prevents a late checkpoint from being committed. Immediate cross-process interruption would need an explicit worker control protocol.

The restart test terminates a child process with exit code 77 after its first committed checkpoint. A fresh process runs only the second step. A competing-worker test verifies distinct checkpoints for the same queued job. The cancellation test verifies that a cooperative worker releases its wait. A worker terminated before a checkpoint may repeat an in-flight step with its original ID after the stale lock clears. Before enabling external effects, the recipient must keep an idempotency receipt keyed by that step ID.

## Decision before product use

The local evidence supports field-level merging as a low-loss baseline for independent edits. Same-field competition and delete/update conflicts still need an explicit product decision about when to ask the learner and how to restore a discarded version. The whole-card result shows why LWW alone is a costly default for unrelated offline edits. Asking about every competing field preserves intent but creates real review work.

The owner would need to choose the reconciliation policy and supported hosts, decide whether a second-device workflow warrants maintaining a service, and define tombstone retention, operation compaction, interrupted transport and idempotency for external jobs. The experiment uses a single serialized ledger and full journal replay. It measures convergence in local processes, with no evidence yet for network or hosted behavior.
