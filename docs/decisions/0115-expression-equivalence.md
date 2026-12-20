# ADR-0115: Require domain evidence before accepting equivalent expressions

- **Status:** Accepted ([#497](https://github.com/Mosaic-Labs-Dev/vanilla/issues/497), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** C79 proposed

## Context

[An expression check](https://github.com/Mosaic-Labs-Dev/vanilla/issues/105) can affect the [item mark](0039-per-item-marking.md). Agreement at sampled points can hide a missing domain point. An absolute tolerance can hide a sign error at a small scale.

## Proposal

Check the requested domain and the meaning of the criterion first. Use exact reasoning where supported and any numerical allowance given by the scheme. Leave unsupported comparisons inconclusive.

For a specified set, require definition and agreement throughout that set. When the task requires the same natural domain, compare the original domain restrictions before simplification. Preserve alternative answers, units, explicit rounding requirements and follow-through credit. If the domain is unclear and the distinction changes credit, withhold a decision before emitting a [complete result](0074-marking-result.md).

## Alternatives and evidence

In the [published-criterion controls](../research/444-expression-equivalence.md), a fixed absolute comparison hid large proportional errors. A relative comparison with a near-zero exception also accepted nonzero answers to an exact zero question. Neither point rule reproduced the printed interval. Finite probing can refute an identity with a valid counterexample. It can miss a domain hole. An exact restricted check needs a supported expression class and may abstain. Asking for human review on every answer preserves flexibility but delays feedback.

[C79](../parameters.md#c79) proposes no universal threshold or sampling count. The audit covers constructed cases. Evaluate coverage and errors against independent awards before any deployment. Confidence remains [a separate question](https://github.com/Mosaic-Labs-Dev/vanilla/issues/445).

## Withdrawal

[Review #497](https://github.com/Mosaic-Labs-Dev/vanilla/issues/497) covers this choice. Retire C79 and this proposal, remove the corresponding decision index entry and withdraw the recommendation from the research index. Preserve the evidence, raw answers and all existing marks. No runtime or parser change.
