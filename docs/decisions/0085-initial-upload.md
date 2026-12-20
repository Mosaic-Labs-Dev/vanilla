# ADR-0085: Save the first completed course from a local web upload

- **Status:** Accepted ([#271](https://github.com/Mosaic-Labs-Dev/vanilla/issues/271), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None added. The [pipeline](0050-extraction-pipeline.md) supplies the stages and checks.

## Context

The development app can [read a course](../../packages/web/src/app.ts). The [offline example](../../packages/core/test/course-fixture.test.ts) shows the individual calls for all the extraction stages. [SQLite map storage](https://github.com/Mosaic-Labs-Dev/vanilla/issues/148) and [incremental updates](https://github.com/Mosaic-Labs-Dev/vanilla/issues/140) are separate work.

## Decision

We will offer a first upload on the local development page. Name skipped files and show the supported files' classifications for confirmation before extraction. Use the [configured model](0016-extraction-on-students-own-model.md) and [local embeddings](0073-local-embedding-model.md). Process incoming file bytes in memory.

The development adapter has no web search. Disclose this before upload. Without an uploaded syllabus, ask the student to confirm an inferred outline after link validation. Keep its source as `inferred`. The [official syllabus search and confirmation](0023-find-missing-syllabus-online.md) still require a search-capable client.

[Shared core](0064-share-everything-thin-platform-adapters.md) will assemble the map and the evidence for it, including [reversible merges](0018-merge-cautiously.md), link checks and paper tags. Publish the complete result once, in the development store's existing format, only if the destination is absent. Never replace an earlier file. The empty learner and queue satisfy the [development reader](../../packages/core/src/store/json-file-store.ts). The [SQLite transition](https://github.com/Mosaic-Labs-Dev/vanilla/issues/233) reads only the map and queue from this file.

See [running the development upload](../../packages/web/UPLOAD.md) for supported file types, limitations and offline checks.

Before merging items, [check each lecture](../../packages/core/src/extraction/validate.ts) for invalid sections, items outside a section and unverified quotations. Before saving, check the surviving items for source evidence and the directed prerequisites for cycles ([#138](https://github.com/Mosaic-Labs-Dev/vanilla/issues/138), [A2](../parameters.md#a2)). An empty section remains a coverage warning in the development app ([A5](../parameters.md#a5)).

Follow [ADR-0151](0151-guess-missing-paper-tags.md) for incomplete paper tags. Equivalent rows count once. Conflicting assignments enter the same guess and review step as missing tags. Save remaining gaps and rejected tags with the course and show counts by filename ([A6](../parameters.md#a6)). If a separate map error prevents saving, the [local app](../../packages/web/src/upload.ts) retains paper diagnostics in a private report. See the [upload tests](../../packages/web/test/upload.test.ts) for both paths.

## Alternatives considered

- Wait for SQLite map storage. This avoids a transition format but keeps the upload workflow untested.
- Update an existing file. That would need a policy for reconciling identifiers and learner history, plus protection against concurrent writes.

## Consequences

The web action is for a fresh local development directory. Derived text including passages and paper parts stays there. Protect it like the original course. The [extractor](../../packages/core/src/extraction/extract.ts) reuses completed steps on retry and discards checkpoints implicated in a failed check. Disable the action by removing the upload route and its page controls. Keep any completed files for inspection or explicit import.

## Sources

- [Extraction stages and review criteria](0050-extraction-pipeline.md) and the [geometry replay](../../packages/core/test/fixtures/geometry/README.md).
- The first-upload boundary and transition format are design judgements pending review. The replay cannot establish [extraction accuracy](https://github.com/Mosaic-Labs-Dev/vanilla/issues/139).
