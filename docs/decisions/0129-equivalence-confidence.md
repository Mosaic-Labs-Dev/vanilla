# ADR-0129: Separate expression verdicts from confidence in a mark

- **Status:** Accepted ([#556](https://github.com/Mosaic-Labs-Dev/vanilla/issues/556), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** C86 and C87 proposed. C29 unchanged.

## Context

[ADR-0115](0115-expression-equivalence.md) proposes how to check the domain. The [marking contract](0074-marking-result.md) requires both a score and a confidence for every item. The [engine](https://github.com/cortex-js/compute-engine/blob/f47da3a078a8c3d789289ef58e8b78ff909d434a/src/compute-engine/boxed-expression/compare.ts#L1002-L1020) can report a difference without returning a witness. A verdict on a comparison alone establishes neither the rubric credit nor how often the credited mark will be correct.

## Proposal

Keep comparison evidence with the original work. Allow a supported proof or a verified disproof to settle a wholly binary criterion only after checking the question, domain, alternatives and rubric. Hold the complete result if any required score or confidence lacks support. Offer repair for invalid input before submission. Preserve submitted work for review if evidence is missing or conflicts.

## Alternatives and evidence

Automatic credit on agreement, automatic zero on failure and unconditional model fallback can all change credit without sufficient evidence. [The controls](../research/444-expression-equivalence.md) illustrate why. Independent adjudication would cost more time. It would allow us to measure errors separately by outcome before assigning confidence. See the [outcome audit and routing table](../research/445-equivalence-confidence.md).

## Consequences

A learner may have to wait. Preserve verified item evidence without sending a partial result or updating learner state. This proposal adds no marker, fallback path or confidence value.

## Withdrawal

Withdraw the proposed rows and this proposal together. Retain the observations. Leave A10, C29, the current markers and stored results unchanged.
