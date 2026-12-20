# ADR-0079: Test a learner-specific correction to generated question difficulty

- **Status:** Accepted ([#223](https://github.com/Mosaic-Labs-Dev/vanilla/issues/223), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C4](../parameters.md#c4)

## Context

[ADR-0010](0010-student-model-irt.md) starts each generated question with an LLM difficulty estimate. [The selector](../../packages/core/src/selector/score.ts) needs a separate reference for a typical exam question before generation. [The evidence review](../research/155-question-difficulty.md) found some support for ordering questions, with uncertain calibration and transfer. A learner's answer depends on the gap between ability and difficulty in the [IRT model](../../packages/core/src/model/irt.ts). A single answer cannot identify both independently.

## Decision

Test whether difficulty estimates improve forecasts across later questions for [one learner](0006-per-student-data-only.md). Compare unmodified C4 with a format-specific offset and a slope plus offset fitted on earlier attempts. Include a constant difficulty without a question rating and a simple success-rate baseline. Use the same later unaided answers and [the same pre-answer IRT state](../../packages/core/src/model/irt.ts) for each difficulty comparison.

Follow the [evaluation protocol](../research/155-question-difficulty.md#proposed-comparison). Keep the exam reference and production C4 unchanged. The logit mapping is unverified. Discard failed, unbounded and non-unique fits. Treat results as exploratory. In [the simulated history study](../research/246-difficulty-history.md), the same earlier successes could arise from a stable offset or from changing ability. These gave opposite results in later sessions. Check uncertainty across question families and planned analyses. The minimum useful improvement and sufficient independent history remain open under [#223](https://github.com/Mosaic-Labs-Dev/vanilla/issues/223).

## Alternatives considered

- Keep only the baseline and hand checks. This is cheaper but leaves recurring errors in predicted success untested.
- Try only an offset. It needs less data, but cannot address wrong spread. A slope adds flexibility at the risk of overfitting. The constant and simple success-rate comparisons test whether the question rating or the full forecast adds value.
- Infer each question's difficulty from a single answer. Ability and difficulty are confounded, even with a guessing floor.
- Substitute a rank for a logit estimate. Shifting every estimate preserves rank while changing predicted success.

## Consequences

There is no runtime change. Apparent improvements can reflect ability drift, forgetting, selection or marking. Before adoption, check calibration on later attempts and test the effect on exam marks at matched study time under [ADR-0055](0055-simulate-before-shipping-selection-rules.md).

## Sources

- Kolesnikova et al. (2026), [Estimating Item Difficulty with Large Language Models as Experts](https://arxiv.org/abs/2605.18562v1), and Brant et al. (2026), [Estimating Exam Item Difficulty with LLMs](https://arxiv.org/abs/2602.06631v1). See [#155 research](../research/155-question-difficulty.md#sources-and-limits) for citations, counterevidence, access limits and the simulation audit.
- The choice of comparisons is team judgement, **unverified**. No learner-level benefit is assumed.
