# ADR-0110: Evaluate placement against immediate study

- **Status:** Accepted ([#478](https://github.com/Mosaic-Labs-Dev/vanilla/issues/478), [#714](https://github.com/Mosaic-Labs-Dev/vanilla/issues/714), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C6](../parameters.md#c6), [C16](../parameters.md#c16)

## Context

[ADR-0012](0012-placement-diagnostic.md) starts with uncertain, connected items. A tighter estimate after asking more questions can come at the expense of study. [#307](https://github.com/Mosaic-Labs-Dev/vanilla/issues/307) asks whether targeting and stopping improve the result for the same time budget.

## Proposal

Compare each candidate with immediate study. Measure direct forecasts on common probes and count time spent on the diagnostic against the same exam. Keep continuous estimates available as a comparator for any classification rule.

## Alternatives and evidence

The [placement study](../research/307-placement.md) found that better direct forecasts could coincide with lower expected exam marks. Keep the accepted C6 range as a comparator and C16 unset. A fixed length is easy to schedule but ignores available information. A stop based on one proposed question can miss better questions. Immediate practice can teach more while leaving uncertainty high. Retain all three as experimental arms.

Use direct checks on prerequisites. Before changing ADR-0012, compare the best remaining question with practice, include actual feedback time, report missed precision targets and test across student models. No production rule changes here.

## Withdrawal

Withhold the proposal or retire this record and restore C6 and C16 from 0afa790. Preserve the evidence. Removing the pilot should leave the earlier placement diagnostics and B1 experiment intact.
