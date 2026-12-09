# Crash and concurrency durability

This page records process-kill and concurrent-write checks for the shard store. The current fixture was introduced in `27f912c83dc689d3ab6b84e9530ae8c147fc23ed` on 2026-12-09.

## Commit-stage matrix

Command:

```sh
node --test tests/crash-consistency.test.mjs
```

Verified outcomes:

| Stage | Success mode | Crash mode | Notes |
| --- | --- | --- | --- |
| `after-temp-write` | revision 2, note count 1 | revision 1, note count 0 | shard temp has been written, before the sync call |
| `after-fsync` | revision 2, note count 1 | revision 1, note count 0 | shard sync has returned successfully, before close and rename |
| `during-shard-write` | revision 2, note count 1 | revision 1, note count 0 | shard temp has been written, synced and closed, before rename |
| `between-shard-replaces` | revision 2, note count 1 | revision 1, note count 0 | one fresh shard has been published and at least one other is held before rename |
| `before-manifest-write` | revision 2, note count 1 | revision 1, note count 0 | killed before manifest write |
| `before-manifest-replace` | revision 2, note count 1 | revision 1, note count 0 | killed before manifest replace |
| `after-manifest-replace` | revision 2, note count 1 | revision 2, note count 1 | killed after commit |

The writer reports its actual stage over IPC and remains parked there until termination. At the three shard-temp stages, the controller verifies the interrupted temp file exists and its target is still absent. At `between-shard-replaces` the first rename proceeds, every other rename waits, and the controller checks the first published JSON and a different shard's pending temp and missing target before the independent recovery read.

The same test also injects an `EIO` failure during `during-shard-write`. The worker exits nonzero, the baseline library remains revision 1 with zero notes, and the parent reports `failed`. A worker parked before manifest replacement also reports a configured timeout and recovers the baseline. The controller waits for the worker to close before reading or cleaning up.

`tests/store-orphan-files.test.mjs` verifies that a residual manifest temp file and an unreferenced `shards/misc/*.json` file are ignored by a fresh `Store.read()`. The committed note remains the only note, and a subsequent write still succeeds. `tests/store-manifest-before-shard.test.mjs` verifies that a manifest referencing a missing shard reports a storage issue and the next write is refused.

For the commit-order negative control, the actual fresh-shard write loop was temporarily moved after manifest replacement in a test checkout. The following command exited 1 because the independent reader found three missing committed shards. Restoring the order and rerunning it exited 0 with revision 2, one note and a complete digest.

```sh
node scripts/qa/crash-consistency.mjs --stage after-manifest-replace --mode crash
```

## Two-process writes

Command:

```sh
node scripts/qa/crash-consistency-concurrent.mjs
node --test tests/crash-concurrent.test.mjs tests/store-lock-timeout.test.mjs
```

Verified behavior:

- two real Node processes write to the same temporary library;
- each process reports 1,000 successful card writes and zero failed writes in its own deck;
- an independent reader verifies all 2,000 card IDs in the expected decks;
- final revision is 2,001 after the baseline commit;
- no write is silently lost.

Both [Windows](evidence/storage-durability/2026-12-09-concurrent-windows.json) and [Linux](evidence/storage-durability/2026-12-09-concurrent-linux.json) reported the full per-worker counts on 2026-12-09.

`tests/store-lock-timeout.test.mjs` verifies the lock-refusal path directly. While `proper-lockfile` holds the library lock, a zero-retry `withStoreLock` writer returns `ELOCKED`. After lock release, the same library accepts another write.

## 2,000-card crash runs

`node scripts/qa/crash-consistency.mjs --rounds 1000` uses a temporary library with 2,000 cards across 20 decks. Each worker changes two deck titles and adds a note in one transaction. The parent terminates only that worker, waits for it to close, and starts a separate recovery reader to compare the full transaction digest. The digest excludes `settings` because unpersisted defaults can differ between processes. A dead writer's empty test-only lock is cleared after recovery so the same fixture can be reused in the next round. The scheduled Windows and Ubuntu workflow archives each platform's JSON report.

### Current seven-boundary runs

Measured on 2026-12-09 at `27f912c83dc689d3ab6b84e9530ae8c147fc23ed`. Per-stage attempts and distributions are in the linked reports.

| Platform | Termination | Rounds | Old state | New state | Failures | Elapsed | Report |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Windows, NTFS, Node 22.22.3 | `taskkill /F` | 1,000 | 858 | 142 | 0 | 1,071,502 ms | [Windows JSON](evidence/storage-durability/2026-12-09-seven-boundaries-windows.json) |
| Ubuntu 22.04 (WSL2), ext4, Node 22.23.2 | `SIGKILL` | 1,000 | 858 | 142 | 0 | 384,531 ms | [Linux JSON](evidence/storage-durability/2026-12-09-seven-boundaries-linux.json) |

Each platform recovered the complete old state in all 143 trials at each of the six pre-commit boundaries. The 142 trials after manifest replacement all recovered the complete new state.

### Historical four-boundary runs

The following reports were collected on 2026-12-09 with the previous fixture built on `80a66db0985257806228197ebb1808ac7c92cb5a`. They cover `during-shard-write`, `before-manifest-write`, `before-manifest-replace` and `after-manifest-replace`.

| Platform | Termination | Rounds | Old state | New state | Failures | Elapsed |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Windows, Node 22.22.3 | `taskkill /F` | 1,000 | 750 | 250 | 0 | 1,163,738 ms |
| Linux, Ubuntu 22.04 / ext4, Node 22.23.2 | `SIGKILL` | 1,000 | 750 | 250 | 0 | 3,682,417 ms |

Both runs hit each boundary 250 times. The original reports are archived for [Windows](evidence/storage-durability/2026-12-09-four-boundaries-windows.json) and [Linux](evidence/storage-durability/2026-12-09-four-boundaries-linux.json).
