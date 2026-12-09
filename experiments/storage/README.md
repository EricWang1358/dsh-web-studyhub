# Storage adapter experiment

Issue #2510 records the case for retaining the JSON store as the default while measuring an explicitly selected SQLite alternative. The benchmark only uses generated scratch libraries. The app, package manifests, existing library folders and installation path keep their current behavior.

## Current JSON contract

| Consumer | Behavior to preserve |
| --- | --- |
| [Runtime and scoped domains](../../lib/runtime.js) | Injected storage can replace Store. Scoped readers and mutations keep field ownership, revision and frozen-cache semantics. |
| [Store read and write paths](../../lib/store.js) | Original synchronous shape for a manifest stamp, in-flight load and committed cache. Preserve legacy upgrades, unknown fields and failure on newer versions. Commit writes selected shards then installs the manifest atomically. |
| [Store lock](../../lib/store-lock.js) | Serialize same-library writes across processes, refuse reentrancy and leave a valid old manifest after failures. |
| [Job persistence contract](../../tests/unified-runtime-store-contract.test.mjs) | Versioning and revision conflicts must fail without replacing an existing checkpoint or writing over a different job. |
| [Restore paths](../../lib/store.js) | Validate input, save a backup, refuse unreadable sources and preserve a readable prior library if restore fails. |

The prototype stores each deck in its own row and places other snapshot fields in one metadata row. It uses WAL, synchronous FULL, a bounded connection-local busy wait and one transaction for each edit and version advance. The SQLite driver loads only when the benchmark explicitly selects SQLite. There is no conversion of live libraries. A new SQLite database uses its own format markers. Opening an unknown format fails before any version or data updates.

## Measured comparison

Measured on Windows 11, Node 22.22.3 and SQLite 3.51.3 on 2026-12-09. Both stores received the same seeded library with 20 decks and the same synthetic sources. Each size ran three times. Cold means a new Node process with a newly opened store and possibly warm OS file cache. A warm snapshot reads the whole state in a retained store instance. Single writes change one deck title. Dual writes start separate Node processes and edit different decks. Those times include both processes, and recovery checks verify that both writes committed.

| Cards | Backend | Cold open and read | Warm snapshot | Single write | Dual writers total |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1,000 | JSON | 36.38 ms | 0.36 ms | 28.33 ms | 571.56 ms |
| 1,000 | SQLite | 16.18 ms | 13.10 ms | 1.53 ms | 332.28 ms |
| 5,000 | JSON | 78.01 ms | 0.38 ms | 149.75 ms | 699.46 ms |
| 5,000 | SQLite | 52.54 ms | 61.63 ms | 3.90 ms | 303.02 ms |
| 10,000 | JSON | 121.20 ms | 0.29 ms | 199.19 ms | 1,273.63 ms |
| 10,000 | SQLite | 103.12 ms | 150.35 ms | 12.55 ms | 451.00 ms |

These are medians from the [raw measurements](windows-2026-12-09.json). The JSON warm read uses the existing shared cache. The prototype reads and parses SQLite rows each time. Its faster writes alone do not justify replacing a backend that supports frequent warm reads. Keep SQLite as a CLI experiment until it has comparable cache behavior, complete migration and receipt compatibility, and verified Desktop packaging and rollback. Node 22 prints an experimental-driver warning. The CLI adds no npm dependency or product bundle weight.

Run from a checkout with dependencies:

    node experiments/storage/bench.mjs --backend compare --rounds 3
    node --test experiments/storage/storage.test.mjs tests/unified-runtime-store-contract.test.mjs tests/stored-version-checks.test.mjs

The separate tests check JSON round trip, failure rollback, refusal of a newer SQLite schema without rewriting bytes, and recovery by a new reader after terminating a writer before commit. The existing JSON runtime and version suites run alongside them. The experiment does not yet implement the full runtime Store port, historic SQLite migrations, installed Desktop integration or recovery after a committed SQLite write.
