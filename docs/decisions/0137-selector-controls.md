# ADR-0137: Flag changes in matched simulator outcomes for review

- **Status:** Accepted ([#651](https://github.com/Mosaic-Labs-Dev/vanilla/issues/651), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C95](../parameters.md#c95), [C96](../parameters.md#c96)

## Context

[The comparison](../research/517-selector-controls.md) found a lower-ranked choice at every decision, yet one cell gained exam marks with substantially more study time. A loss threshold would miss that case.

## Decision

For a future short check we will compare complete, canonical behavioural outcomes from matched seeds, student models, conditions, students and held-out papers. Flag exact changes for inspection. Reject incomplete evidence. Record the toolchain alongside each reviewed reference. Verify that reordering leaves outcomes alone and that deliberate rank reversal changes them.

Time expiry is inconclusive. [C96](../parameters.md#c96) proposes a provisional comparison budget only. Collect hosted timings before adopting it.

## Alternatives considered

A tolerance on mean marks can miss compensating changes. Repeating the same code can detect nondeterminism but cannot detect consistent changes between revisions.

## Consequences

Intentional changes may need a fresh reference and explanation. Retain [ADR-0055](0055-simulate-before-shipping-selection-rules.md) for deciding which rule to ship. Workflow changes remain with maintainers in [#177](https://github.com/Mosaic-Labs-Dev/vanilla/issues/177).

## Sources

[Manual controls, runtime observations and limitations](../research/517-selector-controls.md) for [#517](https://github.com/Mosaic-Labs-Dev/vanilla/issues/517).
