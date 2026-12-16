# Storage adapter experiment

Issue #2510 records the case for retaining the JSON store as the default while measuring an explicitly selected SQLite alternative. The benchmark only uses generated scratch libraries. The app, package manifests, existing library folders and installation path keep their current behavior.

## Rehearse a return to JSON

Run `node experiments/storage/roundtrip.mjs` on Node 22.19 or newer. The example creates 24 synthetic cards in a fresh temporary directory. It accepts no library path and removes its scratch files on exit. The owner chose to keep JSON as the production default and limit SQLite to reversible examples.

| Completed step | Active data | Reviewed cards | Notes | Revision |
| --- | --- | ---: | ---: | ---: |
| Create original | JSON | 12 | 3 | 1 |
| Copy and stop a write before commit | SQLite | 12 | 3 | 1 |
| Save a review and a note | SQLite | 13 | 4 | 2 |
| Stop the first return before the manifest swap | SQLite | 13 | 4 | 2 |
| Restore into another empty directory | New JSON | 13 | 4 | 3 |

Each read starts a new Node process. The example compares complete snapshots including the scheduled review, the note and extra fields. The restored JSON advances its revision once. It also checks every original file name and SHA-256 digest and requires that the failed return published no manifest. The two errors exercise the commit hooks. The process termination tests below cover abrupt writer exit separately. This example only covers generated snapshot data, excluding attachments and external files.

Run `node --test experiments/storage/storage-port.test.mjs` for the regression, including the saved due date at a fixed review time. Production installation, entry points and the driver policy stay unchanged.

## Current JSON contract

| Consumer | Behavior to preserve |
| --- | --- |
| [Runtime and scoped domains](../../lib/runtime.js) | Injected storage can replace Store. Scoped readers and mutations keep field ownership, revision and frozen-cache semantics. |
| [Store read and write paths](../../lib/store.js) | Keep the inexpensive manifest change token, in-flight load and committed cache. Preserve legacy upgrades, unknown fields and failure on newer versions. Commit writes selected shards then installs the manifest atomically. |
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

The first experiment checked JSON round trip, failure rollback, refusal of a newer SQLite schema without rewriting bytes, and recovery by a new reader after terminating a writer before commit. The existing JSON runtime and version suites run alongside the scratch tests.

## Optional snapshot cache

The scratch adapter can keep one deeply frozen snapshot per connection. SQLite's connection-local `PRAGMA data_version` invalidates it on commits made by other connections. The adapter invalidates it after committing its own writes. A refresh reads the header and decks in one transaction and verifies the format again. Readers holding an earlier snapshot keep that immutable view. The cache is off unless the benchmark explicitly requests it.

Windows 11, Node 22.22.3, SQLite 3.51.3, 2026-12-09. Each run used the same seeded 20-deck scratch layout and five repeats at each size. A warm read follows a priming read without an intervening commit. A refresh is the first read after a single, synchronous title update. Times are in milliseconds.

| Cards | JSON warm | SQLite warm, cache off | SQLite warm, cache on | JSON refresh | SQLite refresh, cache on |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 0.271 | 7.889 | 0.012 | 0.300 | 11.083 |
| 5,000 | 0.362 | 43.591 | 0.012 | 0.468 | 57.384 |
| 10,000 | 0.350 | 99.434 | 0.011 | 0.363 | 100.200 |

The runs were sequential, with the cache-off run first. The table uses the second run's JSON control. Both raw reports include cold open, first retained read, write, refresh and dual-writer timings. Fresh read-only workers and write-only workers use the standard adapter without the cache. The cache reduces unchanged-snapshot latency. JSON can construct and reuse its snapshot at commit. At 10,000 cards, the next SQLite read after a commit still parses and freezes the entire snapshot. Keep SQLite scoped to the scratch experiment, pending a way to refresh only changed data and evidence for the runtime contract, migration and packaging. [Cache off](windows-2026-12-09-cache-off.json) · [Cache on](windows-2026-12-09-cache-on.json)

    node experiments/storage/bench.mjs --backend compare --rounds 5
    node experiments/storage/bench.mjs --backend compare --rounds 5 --sqlite-cache
    node --test experiments/storage/storage.test.mjs tests/unified-runtime-store-contract.test.mjs tests/stored-version-checks.test.mjs

The cache tests verify immutable snapshots, own and external commits, and refusal of an unsupported format in an already-open connection. Fresh and retained readers also agree after a writer process is killed immediately before or after commit.

## Opt-in storage contract matrix

`storage-port.mjs` selects the real JSON `Store` by default. It dynamically loads `node:sqlite` when SQLite is selected for a separate temporary directory. The default is exercised in a child with SQLite disabled. Both implementations run the same `StudyRuntime` test operations through its scoped state port. SQLite uses the JSON library's normalizer and course-reference sync, then commits the entire snapshot in one WAL transaction. Its writer uses the existing cross-process store lock and checks the current revision again inside that transaction. The title-only benchmark still uses the earlier, narrower SQLite write path.

| Check | JSON Store | SQLite experiment |
| --- | --- | --- |
| Legacy input | Reads a version 1 file and upgrades it on first successful write. | Explicitly seeds a new database from the same normalized JSON snapshot. The source file retains its original bytes. An existing empty library can seed SQLite. A missing library file leaves both directories untouched. |
| Scoped mutation | Reads the declared fields, returns the same edit receipt and revises the snapshot once. A thrown mutation leaves the prior state intact. | The same operations yield the same state, including the untouched fields and saved extension keys. A revision advanced by another client refuses a stale write. |
| Newer persistence | Refuses a newer JSON version before reading it into the adapter or writing over it. | Refuses both a newer SQLite schema and newer JSON library metadata inside a recognized SQLite schema. The main database file retains its bytes in each case. |
| Simultaneous writers | Two child processes edit different decks and append separate notes. Both changes survive and revision advances twice. | Same result. |
| Process termination | The #2509 manifest hook parks a child before or after the atomic replace so a controller can kill it. | Parks at the matching WAL commit boundary. On both backends, fresh and retained readers see the complete prior snapshot before commit and the complete new snapshot after commit. The test advances the abandoned lease's timestamp to exercise stale-lock recovery, then writes again. |
| Return to JSON | Opens the exported SQLite snapshot with real `Store.restore` in a separate clean directory. Restore advances the revision as usual. | The reopened and restored snapshots agree on all state fields and test records apart from that restore revision. |

Run the matrix and the existing storage and durability checks:

    node --test experiments/storage/storage-port.test.mjs experiments/storage/storage.test.mjs tests/store.test.mjs tests/store-projection.test.mjs tests/store-shard-integrity.test.mjs tests/crash-consistency.test.mjs tests/crash-concurrent.test.mjs tests/unified-runtime-store-contract.test.mjs tests/stored-version-checks.test.mjs

The matrix covers writable JSON-compatible snapshot data in scratch libraries. Production administration, delta projections, registered custom collections and separate receipts, original files, attachments and other sidecars are outside its scope. Conversion requires the explicit scratch import. The app keeps JSON as the default. The round trip restores the current JSON schema. Compatibility with older application releases remains unverified.

### Windows desktop payload

On Windows x64 on 2026-12-09 UTC, the released Desktop 5.7.0 MSI from commit `1a12e4c6c81fcd784483e4eb073fcd348c5fecaa` matched the published SHA-256 `537ab6e499a19f1265b84257d08eb98bd91ea644f60af1fa6a258887d800812f`. An administrative extraction with `msiexec /a <msi> /qn TARGETDIR=<temporary-directory>` returned zero. The extraction kept the existing Desktop installation untouched. The same persistence check also ran against the runtime freshly staged from `95aeb688454aa64946393f0a9fda668ed5580a2b`. The release and current staged payloads each contained 29 production dependencies. The catalog scan found no `experiments/storage`, additional SQLite bindings, or `.node` modules. [Desktop 5.7.0 assets and checksums](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.7.0).

For each payload, the probe set a disposable `USERPROFILE` and `DSH_HOME`, left `STUDYHUB_LIBRARY` unset, and launched the bundled `node.exe` with `packages/studyhub-desktop/entry/sidecar.mjs`. It sent the normal stdin token handshake and used the returned loopback port with `X-Study-Token`. `binding.get` reported the default `Documents\StudyHub` library under the isolated profile and the bundled executable. The authenticated `snapshot`, `desktop.library.confirm`, `deck.import` with `draft: false`, and `export` calls created and read one published flashcard. Revision advanced from 0 to 1. The version 5 `study-workspace.json` referenced a JSON shard with the flashcard text. After clean stdin EOF and a second launch, `export` returned the identical deck, card ID and content at revision 1. The manifest bytes were unchanged by reopening. The released StudyHub executable then opened the same profile in its native WebView2 window. Windows UI Automation found the imported deck title and the one-card progress count. The window used the Node executable from the extracted MSI and left the manifest hash unchanged.

To stage and exercise the current Windows runtime, use `node packages/studyhub-desktop/scripts/stage-runtime.mjs` in a disposable checkout and `node packages/studyhub-desktop/scripts/smoke-staged-runtime.mjs`. The latter passed on the same source and separately exercises build staging, the authenticated Desktop sidecar, its offline draft CLI, and clean shutdown.

This receipt covers the released MSI payload and the default storage path used by both sidecars. The local Windows machine could resolve the locked Rust dependencies offline but could not link even a minimal MSVC-target executable because `link.exe` was unavailable. The hosted check below exercised a separate build-only MSI through its installed sidecar.

### Normal Windows MSI installation and rollback probe

[Windows Desktop storage across MSI installs](../../.github/workflows/desktop-storage-msi.yml) is a manual GitHub-hosted Windows job. It verifies the current build-only installer run, source commit and MSI hash and checks the published v5.6.1 MSI against its pinned SHA-256 and Desktop checksum manifest. It uses the registered product and executable component to distinguish installation from extraction.

The job installs the current MSI, writes a synthetic flashcard to a temporary default JSON library and reopens it through its bundled sidecar. It then installs the v5.6.1 MSI over the current product and requires that release to read the same revision, card and unchanged manifest and shard bytes. Finally it reinstalls the current MSI, checks the same library and uninstalls the remaining product. The pinned older MSI is configured to replace related products. A failed or refused install produces a failing stage with MSI logs and the observed registration. It cannot stand in for a previous-reader result.

On 2026-12-10 Taipei time, the hosted Windows job installed build-only 5.7.0 from `9c917cfe9c246bd091ad078c2475f6932a522374`, replaced it with the published 5.6.1, restored 5.7.0 and uninstalled it. Windows Installer returned zero for all four operations. The registered executable resolved to the default Program Files location on each install. All three reopens matched the original card, schema 5, revision 1 and the SHA-256 digests of the manifest and shard. The final receipt confirmed that the product registration and executable were gone. The job exercised the two installed sidecars with disposable JSON data. Opening the app window and migration from SQLite are outside this check. [Hosted run and MSI receipts](https://github.com/EricWang1358/dsh-web-studyhub/actions/runs/48429523169).

Use the default run, commit and hash while its build artifact is available. When it expires, supply those values from a new successful manual build-only release-desktop run in this repository. The PowerShell probe's `-InspectOnly` mode reads the verified local MSI files and checks their product family and executable component without running Windows Installer actions.

## Full-snapshot performance

Windows x64 build 10.0.26300, Node 22.22.3 and SQLite 3.51.3 ran six paired trials at each scale on 2026-12-09 UTC. Every trial started both ports from the same generated snapshot, and the order alternated. SQLite used WAL, synchronous FULL and its retained snapshot cache. JSON used the default sharded Store and its revision-checked snapshot sharing. Fresh-process timing starts inside a new child and can benefit from the OS file cache. The two-writer wall time includes both child lifetimes.

The unit is milliseconds. Each cell is the median for JSON / SQLite. An update writes a deck title and a new note through the full-snapshot port. Concurrent trials update distinct decks, validate both notes and reopen the full state.

| Cards | Fresh process open + read | Retained unchanged read | Single full update | First retained read after write | Two-writer wall |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 33.49 / 22.35 | 0.361 / 0.014 | 45.11 / 36.89 | 0.26 / 9.12 | 553.42 / 563.50 |
| 5,000 | 74.32 / 67.46 | 0.284 / 0.011 | 108.38 / 217.85 | 0.26 / 43.35 | 924.63 / 1,093.71 |
| 10,000 | 104.38 / 112.80 | 0.329 / 0.012 | 183.04 / 417.68 | 0.23 / 94.80 | 990.97 / 1,663.23 |

Keep JSON as the application default and SQLite as an explicit scratch experiment. At 1,000 cards the SQLite write itself is faster, but the median of write plus next read is 46.80 ms versus 45.40 ms for JSON. At 5,000 and 10,000 cards, SQLite has slower single and concurrent updates and spends more time rebuilding a changed snapshot. Both ports apply the same update to logical state. JSON reuses unchanged shards and this SQLite implementation replaces all deck rows. The data supports no large-library opt-in threshold for this implementation.

[Raw paired trials](windows-2026-12-09-full-snapshot.json) include backend order, fresh-process wall time, retained priming, post-write reopen and both writer timings.

    node experiments/storage/bench.mjs --backend compare --cards 1000,5000,10000 --rounds 6 --workload full-snapshot
