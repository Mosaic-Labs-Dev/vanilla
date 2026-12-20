# ADR-0101: Compare selector rules with paired intervals over complete paper rotations

- **Status:** Accepted ([#390](https://github.com/Mosaic-Labs-Dev/vanilla/issues/390), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C72](../parameters.md#c72), [C73](../parameters.md#c73)

## Context

[ADR-0055](0055-simulate-before-shipping-selection-rules.md) requires improvement under every student model. The [experiment](../../packages/sim/src/experiment.ts) rotates a fixed bank of papers. The [archive audit](../research/320-simulator-intervals.md) shows that even changing only the critical value removes a reported pass.

## Decision

We will name the incumbent, contrasts and required scenarios before simulation. For one contrast, average matched exam-mark differences over each complete paper rotation. Use a two-sided 95% Student t interval across independent rotations within each cell. Require a strictly positive lower bound in **every** planned model × horizon cell at equal study time. This sets a nominal one-sided 2.5% false-pass budget for one joint claim. Adjust separately if any of several contrasts can qualify a rule.

We will size a fixed confirmation run from a separate pilot and a prespecified worthwhile gain. Divide a joint miss budget of 2.5% across required cells and solve for complete rotations using noncentral t power. Both budgets, the scope and equal paper weighting are team judgement, **unverified**. The [minimum worthwhile gain](https://github.com/Mosaic-Labs-Dev/vanilla/issues/389) remains open.

## Alternatives considered

- Pooling horizons could conceal a loss near the exam.
- Allowing intervals that cross zero rewards low precision. Non-inferiority needs a justified loss margin.
- Treating all pairs as identically distributed ignores the paper rotation. Grouping costs degrees of freedom but permits different paper means and variances.

## Consequences

The [conditional replication count](../research/320-simulator-intervals.md) could be expensive. Incomplete grids, unverified precision or circular tests leave validation pending. This proposal changes no current report, default or selector decision.

## Sources

- Mosaic Labs (2026). [Simulator interval research and calculations for #320](../research/320-simulator-intervals.md), including the design choices and their limitations.
- R Core Team (2026 snapshot). R, package *stats*, [t.test](https://github.com/wch/r-source/blob/aff2bb1f427340182138da7d2fe5f5add8e38a64/src/library/stats/R/t.test.R) and [power.t.test](https://github.com/wch/r-source/blob/aff2bb1f427340182138da7d2fe5f5add8e38a64/src/library/stats/R/power.R). Paired interval and power calculations.
