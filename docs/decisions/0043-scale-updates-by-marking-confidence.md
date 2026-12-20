# ADR-0043: Scale each update by how confident the marking is

- **Status:** Accepted ([#242](https://github.com/Mosaic-Labs-Dev/vanilla/issues/242), 2026-12-20)
- **Date:** 2026-12-15, revised 2026-12-16
- **Deciders:** vishnu72-dev
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C29](../parameters.md#c29)

## Context

A correct total can hide mistakes on [individual items](0039-per-item-marking.md). The [marking result](0074-marking-result.md) carries a confidence fraction for each part. Its range alone tells us little about the chance of agreement with a human. In a [public score comparison](../research/164-marking-agreement.md), GPT-4o and Claude Opus 4.6 agreed with each other but differed from the reference on 511 of their 1,467 agreements (34.8%). This share ranged from 24.0% to 35.8% across all six commercial model pairs and from 26.6% to 29.4% across the three pairs of additional examiners. Each pair agrees on a different subset. The reference itself can be disputed.

## Decision (proposed)

Keep the goal of giving an uncertain free-text judgement less influence. **Leave the weight unset** until two separate checks support it.

1. For a discrete rubric, ask the marker for its estimated probability that a blinded human will award the same score on this part. On later, unseen questions compare this forecast, consistency across repeated runs and a baseline from [the same learner's earlier reviewed work](0006-per-student-data-only.md). Check both calibration and how well each signal separates matches from mismatches. For continuous credit without a defined increment, report score error and leave exact-match calibration open.
2. Test whether varying the influence of a mark improves predictions of later, independently checked answers. Compare with full updates and deferring uncertain marks. Preserve the [score earned](0071-ability-update-moment-matching.md). Reducing that score would penalise the learner for the grader's uncertainty.

For [multiple choice](https://github.com/Mosaic-Labs-Dev/vanilla/issues/103), full marking confidence is conditional on the supplied key. It describes the deterministic comparison between the selected option and the keyed option. It says nothing about whether the key itself is correct. If the key is missing or fails to identify an option, there is no comparison to score. A disputed key needs [review](https://github.com/Mosaic-Labs-Dev/vanilla/issues/146). The [guessing floor](0010-student-model-irt.md) and [learner response time](0014-confidence-signals.md) concern how informative the answer is about the learner.

## Alternatives considered

- Treat all free-text marks as certain. This gives a grading error the same influence as a reliable mark.
- Require several graders. An extra model call costs time and agreement can still miss the examiner's score. Compare this option in evaluation before making it mandatory.

## Consequences

The [test protocol](../research/164-marking-agreement.md#how-to-test-confidence-in-vanilla) requires independent marks and enough data to check transfer to new questions. The [calibration audit](../research/255-part-confidence.md) found no verified basis for estimating this learner’s chance of a matching part mark. A repeated score may still differ from an independent examiner’s score. No threshold, fallback multiplier or change to the [ability update](../../packages/core/src/model/irt.ts) follows from this proposal. [#242](https://github.com/Mosaic-Labs-Dev/vanilla/issues/242) records the alternatives and rollback.

## Sources

- [Public score comparison, sources and limitations](../research/164-marking-agreement.md#source-assessment) for [#164](https://github.com/Mosaic-Labs-Dev/vanilla/issues/164).
- [Deng et al. (2025)](https://arxiv.org/abs/2601.08843v1) for consensus-based deferral. [Ferrer et al. (2026)](https://arxiv.org/abs/2603.29559v1) and [Cong et al. (2026)](https://arxiv.org/abs/2605.00200v2) for the mixed evidence on confidence methods. See [Deng §4.4 and Appendix B](https://arxiv.org/pdf/2601.08843v1) for differences between paraphrasing and synonym substitution and [Cong Table 1](https://arxiv.org/pdf/2605.00200v2) for disagreement across metrics. The [source assessment](../research/164-marking-agreement.md#source-assessment) distinguishes abstract checks from full-text details that could not be independently verified. All three are preprints. The evaluation design is a proposal.
