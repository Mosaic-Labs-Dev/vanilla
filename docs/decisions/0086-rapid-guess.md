# ADR-0086: Test rapid guesses against the learner’s earlier pace

- **Status:** Accepted ([#296](https://github.com/Mosaic-Labs-Dev/vanilla/issues/296), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [B4](../parameters.md#b4), threshold TBD

## Context

[ADR-0014](0014-confidence-signals.md) calls for a smaller update for a rapid guess. [ADR-0058](0058-expected-time-per-question.md) predicts duration. A prediction alone cannot distinguish fluent retrieval from guessing. [The timing audit](../research/168-rapid-guess.md) shows that published implementations give different meanings to the same threshold name.

## Decision

We will test whether correctness and unusually short times relative to this learner’s earlier pace improve on correctness alone. Use comparable format and difficulty, with a prediction made before each attempt. Evaluate on later sessions, using separate evidence of guessing and later unaided performance. This is a study proposal under [#168](https://github.com/Mosaic-Labs-Dev/vanilla/issues/168), **unverified** for exam tutoring. Keep the cutoff, minimum history and effect on updates unset.

## Alternatives considered

- A fixed timer would ignore format, difficulty and fluency.
- A cohort threshold would need comparable items across students and conflict with [ADR-0006](0006-per-student-data-only.md).
- Keep the current baseline without a detector. Retain this as the control and fallback whenever evidence is missing or ambiguous.

## Consequences

A false flag could suppress evidence of real knowledge or hide a failure. A missed guess could overstate recall. Keep the original time and source of each flag for replay under [#144](https://github.com/Mosaic-Labs-Dev/vanilla/issues/144) and [#244](https://github.com/Mosaic-Labs-Dev/vanilla/issues/244). No live marks, speed estimates, review grades or stored observations change. [#209](https://github.com/Mosaic-Labs-Dev/vanilla/issues/209) covers the separate choice of FSRS rating.

## Sources

- Gorney and Deng (2025), [aberrance 0.3.0, threshold computation](https://github.com/cran/aberrance/blob/fe2046b2d1b9526c40a7b799c2b9b3b91efb8ffa/R/detect-rg.R#L350-L393).
- [Research note](../research/168-rapid-guess.md) for the contrasting implementations, aggregate checks, transfer limits and validation design.
