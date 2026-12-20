# ADR-0084: Mark a choice only when the key identifies the item score

- **Status:** Accepted ([#267](https://github.com/Mosaic-Labs-Dev/vanilla/issues/267), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [A14](../parameters.md#a14)

## Context

The [v1 question](0080-question-spec.md) has one correct option index. A question can test several items, each with a [separate rubric part](0039-per-item-marking.md). In the [square example](../../packages/core/test/question-spec.test.ts), “6 m²” uses the right unit but gives the wrong area. The key has no field for how much of each part that option earns.

## Decision

We will use `markChoice(question, selectedOption)` in [shared core](0064-share-everything-thin-platform-adapters.md) for a v1 multiple-choice spec testing one item. Both indices start at zero. Adapters must convert any displayed numbering before the call. Reject malformed specs, other formats, out-of-range or non-integer selections and questions with several items. Reject the latter for every selection so eligibility is independent of the response.

A match earns the full fraction of the item's marks. A mismatch earns zero. Both get [full confidence](0043-scale-updates-by-marking-confidence.md) in the comparison and a [short verdict](0074-marking-result.md). The key itself may be wrong ([#154](https://github.com/Mosaic-Labs-Dev/vanilla/issues/154)) and a student can guess ([A1](../parameters.md#a1)). The marker cannot diagnose a misconception or establish [unaided recall](0077-fsrs-review-grades.md).

## Alternatives considered

- Copy the result to every part. This can erase credit for the unit in the example.
- Mark only correct multi-item answers. This would omit wrong answers from the scored sample.
- Supply explicit option-by-item credit. This needs a richer contract. A [distractor label](0042-misconception-distractors.md) alone cannot specify every part's score.

## Consequences

Callers should check eligibility before presenting a question for automatic marking. A failed check supplies no result and must never count as a wrong answer. Other formats, the queue and chat display keep their existing contracts. Using several items to [confirm knowledge](0041-multi-item-to-confirm-single-to-diagnose.md) remains possible with other markers.

## Sources

- [#103](https://github.com/Mosaic-Labs-Dev/vanilla/issues/103) and [C29](../parameters.md#c29) for full marker confidence.
- [QuestionSpec](../../packages/core/src/queue/types.ts), [A12](../parameters.md#a12) and [A10](../parameters.md#a10) for the key and score units. Restricting this marker to unambiguous keys is a design judgement under [#267](https://github.com/Mosaic-Labs-Dev/vanilla/issues/267).
