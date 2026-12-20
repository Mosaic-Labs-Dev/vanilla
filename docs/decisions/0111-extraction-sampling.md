# ADR-0111: Count missed links outside extraction results

- **Status:** Accepted ([#480](https://github.com/Mosaic-Labs-Dev/vanilla/issues/480), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** C76 and C77 proposed

## Context

[An extraction comparison](https://github.com/Mosaic-Labs-Dev/vanilla/issues/139) needs a reference independent of both outputs. Inspecting only proposed links leaves links missed by both versions invisible.

## Proposal

Start with a complete reference for a bounded course section. Separate the uncertainty from checking labels from variation between repeated extractions of the same material. Decide the smallest improvement that matters before committing to a confirmation sample.

## Alternatives and consequences

For the [pilot and conditional calculations](../research/472-extraction-sampling.md), check the entire reference for a preselected double lecture and every prediction. Apply the [two-run stability check](0050-extraction-pipeline.md) to each version. This gives descriptive scores with a fixed key. The number of pair judgements grows quadratically. A probability sample outside the union saves labour at the cost of uncertain recall. Checking only proposals cannot find omissions shared by both versions.

[C76](../parameters.md#c76) and [C77](../parameters.md#c77) are proposals. The human choice of workload, outcome and worthwhile gain remains [open in #480](https://github.com/Mosaic-Labs-Dev/vanilla/issues/480). No budget, comparison threshold or model calls are authorised. No change to scoring or extraction.

## Withdrawal

Retire these two proposed rows and this ADR, remove the pilot recommendation and retain the arithmetic as an audit. Continue the stability check under ADR-0050. No data migration.
