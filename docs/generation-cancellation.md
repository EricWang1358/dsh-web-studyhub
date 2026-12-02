# Generation cancellation and execution budget

Study jobs belong to `study_workspace`, not the run_code job registry. Use
`job.cancel {jobId}` or `job.cancel {all:true}` for all active/queued jobs in the
current library. An explicit ID from another library is rejected. Repeating a
cancel request is safe. The Study panel offers both stop controls.

Queued cancellation is terminal immediately and prevents worker admission.
Running cancellation reports `cancelling` until the provider has settled and
native child cleanup has completed. Abort propagates into continuable children,
one-shot workers and direct model streams. No subsequent model stage or batch
starts. Approved checkpoint drafts are retained and remain available through
`job.wait`, including after cancellation or timeout. Publication remains fenced
until worker cleanup finishes.

Checkpoint drafts show completed batches against planned batches. If the host
restarts, the in-memory job disappears, but the saved draft stays visible and
is labelled as interrupted; only its saved questions have passed review. New
generation drafts also retain source IDs and the original settings. The learner
can choose **Add questions for the uncovered parts** to run the normal evidence
planning and review pipeline for the sections of the material that have no question
(planned-and-failed ones are written again from their plan), then append approved new
cards to the same draft. This
starts a fresh model job; it does not revive the interrupted model session.
The plain `generate { resumeDraftId, draftVersion }` an agent can send fills the
missing count instead; mixed drafts fill the missing question kinds first.
If another window edits the draft during the job, its optimistic version check stops the checkpoint instead
of overwriting that edit. Older drafts without stored generation settings need
a new generation request.

Each job has an execution budget, starting when its queue slot opens: **Time budget per round (minutes)** in Settings, 20 by default (5–180) (or 0 for no limit).
A plain task has it for the whole task; a coverage plan has it for each round and no limit as a whole. Time held in the queue after a model error does not count.
A selection run and a background draft repair have a fixed 20 minutes.
The existing 10-minute per-phase bound also applies. Reaching the job budget
aborts active work and prevents subsequent batches. Cleanup can extend beyond
the budget; the UI must not claim a worker has stopped until it has. This is a
cost/latency guard, not a promise of a full deck within the budget. Failed work must
not be automatically re-enqueued or bypassed through ingest.

The tests cover cross-library isolation, idempotent cancellation, skipped queued
work, native child cleanup settlement, retained partial drafts and the total
execution deadline. Live model throughput still requires measurement.

Existing processes retain their loaded code and in-memory queue. Editing these
files cannot retrofit cancellation into those closures; this implementation
applies after the backend loads the updated plugin. Do not claim old jobs were
cancelled merely because the source was changed.
