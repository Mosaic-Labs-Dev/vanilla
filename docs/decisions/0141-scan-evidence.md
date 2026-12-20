# ADR-0141: Preserve the origin of scanned page evidence

- **Status:** Accepted ([#661](https://github.com/Mosaic-Labs-Dev/vanilla/issues/661), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None

## Context

[Step 2 of ADR-0050](0050-extraction-pipeline.md#step-2-lectures-to-items) needs diagrams as well as text. [ADR-0081](0081-stated-link-evidence.md) requires checked passages for stated prerequisites. Two renders of the same synthetic page led the same reader to replace ≤ with <. A quoted transcript can repeat that error. See the [comparison and sources](../research/360-scanned-page-input.md).

## Proposal

In [#44](https://github.com/Mosaic-Labs-Dev/vanilla/issues/44), keep the original physical page number and origin of each passage through reading, extraction and retries. Separate embedded text, OCR, model transcripts and descriptions of figures. Preserve disagreements. Treat missing origin as unknown. A quote found only in a transcript remains provisional. It cannot by itself establish a stated prerequisite. Keep unsupported links inferred at their existing confidence. Require no routine student verification.

Check document and image capabilities separately. Keep provider payloads in adapters under [ADR-0064](0064-share-everything-thin-platform-adapters.md). Never widen consent on fallback. Test the student's own supported PDF reader first for mixed pages. Detect missing, duplicate or reordered page records before use. Keep separate evidence when a local renderer supplies a selected page.

## Alternatives and limits

Combining readings into one string makes it difficult to tell which source matched. Discarding every scan excludes material that may be essential. The proposed distinction preserves material while withholding unsupported claims. It does not resolve contradictory readings, validate the diagram or prove a source supports the lesson. Which readings suffice for teaching and grading remains open in #661.

This is a design proposal only. No reader, gate, migration, parameter or existing mark changes. To withdraw, reject this ADR and remove its index entry and cross-references. Retain the study and existing learner records.
