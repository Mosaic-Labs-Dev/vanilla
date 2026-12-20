# ADR-0083: Wait for a competing SQLite writer before applying migrations

- **Status:** Accepted ([#258](https://github.com/Mosaic-Labs-Dev/vanilla/issues/258), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [A13](../parameters.md#a13), [C70](../parameters.md#c70)

## Context

Two local processes can open the same file through the [shared store](0069-sqlite-store-portable-to-postgres.md). On [the earlier implementation](https://github.com/Mosaic-Labs-Dev/vanilla/blob/97b8475/packages/core/src/db/database.ts), concurrent opens of a fresh file hit a busy lock while setting up WAL. Two upgrades of a populated 0001 database both tried to create the same index in migration 0002. See [#254](https://github.com/Mosaic-Labs-Dev/vanilla/issues/254) and the [regression tests](../../packages/core/test/db-concurrency.test.ts).

## Decision

Use a finite SQLite busy timeout for each named file connection. Read C70 from the installation defaults before any learner is available. The [5,000 ms used by better-sqlite3](https://github.com/WiseLibs/better-sqlite3/blob/e6f92bfec30f843d9b48f6e68dba9ab170361e7f/docs/api.md#L39) is a starting point for the [Node store](0070-node-sqlite-library.md). Its suitability here is **team judgement, unverified**. Measure contention and latency under [#260](https://github.com/Mosaic-Labs-Dev/vanilla/issues/260).

Retry a busy WAL switch within a bounded wait. Use [the first SQLite busy delay](https://github.com/sqlite/sqlite/blob/79cb568b7712566fecc287dbf8a2ad515578cc5c/src/main.c#L1770-L1771) between attempts. Apply the native timeout only after the switch, so those two budgets cannot stack for WAL setup. SQLite can skip its busy handler when promoting a lock would risk deadlock. Reserve the writer with `BEGIN IMMEDIATE` before checking whether a migration still needs to run. Commit each file and its ledger entry together. Propagate hard errors and close the connection on failed startup.

Keep the [empty filename](https://github.com/sqlite/sqlite/blob/79cb568b7712566fecc287dbf8a2ad515578cc5c/src/sqlite.h.in#L3909-L3911) for a private temporary database. Like `:memory:`, it skips shared-file WAL setup. [Both paths still migrate with foreign keys enabled](../../packages/core/src/db/database.ts).

## Alternatives considered

- Fail immediately and require external coordination. An ordinary concurrent open can then prevent startup.
- Set a timeout alone. A waiting process could still apply a version that the other process just committed.
- Retry arbitrary statements. Replaying a write can repeat side effects.

## Consequences

The synchronous wait can stall the application's calling thread. Each wait is bounded individually. The total opening time also includes I/O, SQL execution and any other lock waits. Prolonged contention can still fail. Application operations spanning several statements still require their own transaction when the steps must be atomic.

The migration lock ends before the application looks up the local learner. For shared startup, first integrate [#235](https://github.com/Mosaic-Labs-Dev/vanilla/pull/235), whose [conditional insert](https://github.com/Mosaic-Labs-Dev/vanilla/blob/03e971c/packages/core/src/db/tutor-log.ts#L19-L37) checks for an existing learner in the write itself. A lock wait alone leaves a [race between the lookup and creation](https://github.com/Mosaic-Labs-Dev/vanilla/pull/261#pullrequestreview-6365705194).

There is no schema change. To roll back, stop concurrent opens and writes, keep the files and migration ledger intact, and revert the implementation in a tested topic PR as described in [#258](https://github.com/Mosaic-Labs-Dev/vanilla/issues/258).

## Sources

- [SQLite transactions](https://www.sqlite.org/lang_transaction.html#deferred_immediate_and_exclusive_transactions) and [busy handler](https://www.sqlite.org/c3ref/busy_handler.html). The [callback contract](https://github.com/sqlite/sqlite/blob/79cb568b7712566fecc287dbf8a2ad515578cc5c/src/sqlite.h.in#L3064-L3079) describes the lock promotion exception.
- [Node SQLite documentation](https://github.com/nodejs/node/blob/v24.22.3/doc/api/sqlite.md#L180-L184) and [SQLite busy timeout](https://www.sqlite.org/c3ref/busy_timeout.html).
