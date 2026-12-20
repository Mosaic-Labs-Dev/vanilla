# ADR-0074: Validate marking results against the question rubric

- **Status:** Accepted ([#202](https://github.com/Mosaic-Labs-Dev/vanilla/issues/202), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [A10](../parameters.md#a10)

## Context

[ADR-0039](0039-per-item-marking.md) requires one rubric part per tested item. A reply
can have the right number of valid scores and still mark one item twice while skipping
another. The [queue schema](../../packages/core/src/queue/types.ts) checks individual
parts but allows the rubric and the question's item list to disagree.

## Decision

We will expose `markingResultSchema(question)` in [shared core](0064-share-everything-thin-platform-adapters.md).
The caller supplies the question's `itemIds` and `rubric` before marking. A missing,
duplicate or unrelated rubric item fails at this point. The returned schema validates
a result with one `parts` entry for each item, in any order. Match by `itemId`.

Each entry carries the fraction of that part's marks earned (`score`), a supplied
`markingConfidence` fraction, non-blank `feedback` and an optional non-blank
`misconception`. Zero is valid for either fraction. There is no default.

Every part needs feedback, including a correct answer. The [multiple-choice
marker](https://github.com/Mosaic-Labs-Dev/vanilla/issues/103) and [numerical
marker](https://github.com/Mosaic-Labs-Dev/vanilla/issues/161) can supply a short
verdict from the check itself, such as “Correct.” or “Outside tolerance.”
[Generated explanations](https://github.com/Mosaic-Labs-Dev/vanilla/issues/163)
can describe what was missed and why. A programmatic marker needs no model call.

The [free-text marker](https://github.com/Mosaic-Labs-Dev/vanilla/issues/104)
can omit `misconception` or supply JSON `null` when it detects none. The validator
omits the field in either case. Blank text still fails validation.

## Alternatives considered

- A fixed schema plus a separate coverage check would let a caller omit that check.
- Pairing entries by position could apply feedback to the wrong item after reordering.
- Requiring a model to omit an absent diagnosis can exhaust the [JSON retry](../../packages/core/src/llm/json.ts) on two otherwise valid replies with `null`.

## Consequences

Use `markingResultSchema(question).parse(reply)` for a programmatic marker, or pass
the schema to [completeJson](../../packages/core/src/llm/json.ts) for a model reply.
The model can retry a malformed result. A broken question must be corrected upstream.
The caller still owns the question and attempt identity. Two questions can test
the same items.

Confidence describes the marker's judgement, separate from [learner response
time](0014-confidence-signals.md). Its calibration is **unverified** ([#255](https://github.com/Mosaic-Labs-Dev/vanilla/issues/255)).
The [score comparison](../research/164-marking-agreement.md) contains no confidence forecasts.
[C29](../parameters.md#c29) and [ADR-0043](0043-scale-updates-by-marking-confidence.md) remain proposed.

## Sources

- [#160 acceptance criteria](https://github.com/Mosaic-Labs-Dev/vanilla/issues/160) and [C5](../parameters.md#c5) for per-item credit.
- [Existing ability update](../../packages/core/src/model/irt.ts) for score units.
- [Schema tests](../../packages/core/test/marking-result.test.ts) for coverage and retry behaviour. The API shape is a design judgement.
