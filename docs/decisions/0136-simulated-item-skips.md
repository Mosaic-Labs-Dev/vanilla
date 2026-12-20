# ADR-0136: Separate a simulated pass from a wrong answer

- **Status:** Accepted ([#649](https://github.com/Mosaic-Labs-Dev/vanilla/issues/649), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C91](../parameters.md#c91), [C92](../parameters.md#c92), [C93](../parameters.md#c93), [C94](../parameters.md#c94)

## Context

The [simulator](../../packages/sim/src/simulate.ts) can skip a day but answers each displayed question. [#498](https://github.com/Mosaic-Labs-Dev/vanilla/issues/498) needs a way to test when to offer a skipped question again. [The evidence](../research/501-item-skips.md) cannot establish rates for this tutor.

## Decision

For a simulator comparison, we will model explicit passes after any teaching and before the answer draw. Preserve time spent and teaching already delivered. A pass reveals no solution under [ADR-0014](0014-confidence-signals.md) and supplies no grade. Require explicit scenario inputs for the rate, difficulty effect, repeat dependence and positive time cost. Preserve runs without passes.

We will first compare two controlled presentations with a fixed lag. Then compare policies at matched study budgets under [ADR-0055](0055-simulate-before-shipping-selection-rules.md). Separate repeat selection from a change in the same pair's behaviour.

## Alternatives considered

A constant independent probability is a useful control but omits learner and item differences. Waiting for [#147](https://github.com/Mosaic-Labs-Dev/vanilla/issues/147) to calibrate the first comparison creates a dependency cycle through #498.

## Consequences

This proposal changes no simulator behaviour or learner interface. It selects no re-offer policy. Future estimates must use [each learner's own history](0006-per-student-data-only.md). To withdraw the proposal retain the existing day model and mark these rows rejected.

## Sources

[Study populations, event definitions, contrary evidence and reproducible arithmetic](../research/501-item-skips.md) for [#501](https://github.com/Mosaic-Labs-Dev/vanilla/issues/501).
