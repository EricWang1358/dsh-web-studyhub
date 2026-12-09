# ADR-001: Local-first rather than cloud SaaS

Date: 2026-12-09

## Status

Accepted

## Context

StudyHub's library is a local folder. The product promise is that the learner's materials and review history stay on their own computer. This is not only a privacy preference; it is also a deployment constraint. StudyHub runs as a DSH plugin and as a standalone Tauri desktop app, and both must work when the learner is offline.

The existing persistence path already follows that model:

- `lib/store.js` writes a shard library under the learner's chosen directory.
- `lib/store-lock.js` uses `proper-lockfile` plus a process-local serial queue. A nested write to the same library fails with STORE_REENTRANT before trying to acquire another lock.
- `lib/atomic-json.js` uses a temporary file, `fsync`, and an atomic rename.
- The desktop package reuses the same library format and does not require a cloud service.

## Decision

Keep the default library local-first. A cloud backend is not the product default and is not required for normal study.

This means:

- the learner can create, read, and review without a network connection;
- local files are authoritative;
- concurrent writers on the same machine are serialized by the local lock;
- cloud sync, if ever added, must be an explicit optional layer rather than a replacement for the local library.

## Alternatives considered

### Alternative A: Cloud-only SaaS

This would simplify cross-device sync and central backups, but it would break offline study, move learner-owned materials to a third-party service, and require account infrastructure that the product does not currently have.

Rejected because it would replace the current local-first contract rather than extend it.

### Alternative B: Local-first with optional sync

This keeps the local library authoritative while allowing a future sync layer to replicate changes. That direction is closer to the product's promises, but it still needs explicit conflict rules and an offline queue.

Deferred because it is a separate product decision, not a prerequisite for local-first operation.

## Consequences

The benefits are:

- no account or server is required to study;
- the library remains inspectable and portable as a folder;
- offline review and scheduling continue to work;
- backups can remain local and under the learner's control.

The costs are:

- cross-device sync is not built in;
- the local lock only covers one machine, not a distributed system;
- a future sync layer must define conflict resolution without weakening local authority.

## Unknowns at decision time

- Whether a significant number of learners need multi-device sync enough to justify an optional sync layer.
- Whether a future sync engine should use last-writer-wins, per-field merge, or a manual conflict queue.

## Revisit when

Reopen this decision if:

- learners report that multi-device sync is a primary blocker;
- a product channel requires a server-side library;
- the local folder format no longer supports the required scale.


## Evidence

- [Store locking and reentry](../../lib/store-lock.js)
- [Sharded local store](../../lib/store.js)
- [Atomic JSON writes](../../lib/atomic-json.js)
