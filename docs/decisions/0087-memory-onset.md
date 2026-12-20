# ADR-0087: Compare when to start an item memory

- **Status:** Accepted ([#300](https://github.com/Mosaic-Labs-Dev/vanilla/issues/300), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C43](../parameters.md#c43)

## Context

[ADR-0051](0051-score-by-change-in-exam-day-marks.md) distinguishes learning through practice from reviewing an existing memory. The [simulator](../../packages/sim/src/simulate.ts) starts both the simulated memory and its estimate on the first correct answer. The [controlled comparison](../research/205-memory-onset.md#controlled-examples) reverses the prediction ranking when feedback can create a memory before successful retrieval.

## Decision

We will test the first clear, unaided recall of a directly tested item as the reference for [#167](https://github.com/Mosaic-Labs-Dev/vanilla/issues/167). This is team judgement, **unverified**. Leave C43 unset in production. Retain earlier observations, including failures and assistance, for replay. Require item-level evidence under [#244](https://github.com/Mosaic-Labs-Dev/vanilla/issues/244). Keep grades after onset fixed under [proposed ADR-0077](0077-fsrs-review-grades.md).

## Alternatives considered

- **First graded attempt.** [The reference scheduler](https://github.com/open-spaced-repetition/py-fsrs/blob/v6.3.4/fsrs/scheduler.py#L276-L296) can initialize on Again. This can capture learning after feedback but grants a trace even when feedback taught nothing.
- **First correct score.** Guessing can produce a correct option ([A1](../parameters.md#a1)). A later hint can produce full credit without independent recall.
- **Choose per learner.** Fit on earlier sessions alone. Sparse history can select the worse candidate. The amount of evidence needed is unknown.

## Consequences

The reference can miss genuine forgetting. Check all alternatives on the same later probes, including cases without a memory, then compare actual item choices and exam marks at equal study time as in the [equal-time panel](../research/299-onset-selection.md). Starting on a graded attempt changed which items were studied. With the original hidden onset rule the prediction ranking reversed when the policies were scored on the same histories. Retain both comparisons in the wider simulation. A simulated prediction win alone cannot justify a rollout ([ADR-0055](0055-simulate-before-shipping-selection-rules.md)).

## Sources

- [Research note for #205](../research/205-memory-onset.md) with sources, code audit, limitations and within-learner validation.
- [Reproducible comparison](../../packages/sim/test/memory-onset.test.ts) under two FSRS assumptions and a power-law alternative.
