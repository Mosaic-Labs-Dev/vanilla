# ADR-0077: Test binary FSRS grades for marked reviews

- **Status:** Accepted ([#209](https://github.com/Mosaic-Labs-Dev/vanilla/issues/209), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [B24](../parameters.md#b24)

## Context

Vanilla marks each tested item separately ([ADR-0039](0039-per-item-marking.md)). For an item with an existing memory, FSRS needs a retrieval rating ([ADR-0010](0010-student-model-irt.md)). The reference implementation treats Hard as a success. The same partial mark could indicate missing knowledge or a slip after successful recall.

## Decision

Test **Good for clear, unassisted recall and Again for clear failure** in [#167](https://github.com/Mosaic-Labs-Dev/vanilla/issues/167). Both the conversion of automatic marks to ratings and the deferrals below are team judgement, **unverified**.

- Use Again when a direct rubric establishes failed retrieval, including failure despite a hint. A later assisted success cannot erase an independent earlier failure. Count that failure once.
- A correct multiple-choice option by itself cannot establish recall. A blind guess can succeed with probability 1/k ([A1](../parameters.md#a1)). Require separate evidence of unassisted recall for Good. Partial credit also needs a separate retrieval verdict.
- Defer a missing or disputed mark, ambiguous evidence, success only after help, or a guessed response of either sign. Keep the observation and reason. Leave the prior memory and last review timestamp unchanged. A separately established failed retrieval still counts.

Missing duration alone does not disqualify an otherwise clear verdict. Test a rapid-guess detector against the learner's own pace under [ADR-0014](0014-confidence-signals.md) and [ADR-0006](0006-per-student-data-only.md). The candidate defers flagged responses, including wrong ones, because a hurried click may reveal little about memory. Keep [B4](../parameters.md#b4) unset pending [#168](https://github.com/Mosaic-Labs-Dev/vanilla/issues/168). The first memory event remains open under [C43](../parameters.md#c43).

## Alternatives considered

- **Count every wrong guess as Again.** This avoids missing genuine failures but could penalize disengagement as forgetting. Compare both options on later unaided trials.
- **Map all partial credit to Hard.** A failure would then follow the success branch.
- **Assign Hard and Easy from speed.** Task demands, guesses and interruptions can affect elapsed time. The transfer from flashcard self-ratings to timed exam answers is **unverified**.
- **Ask for a rating on every answer.** This conflicts with [ADR-0014](0014-confidence-signals.md).

## Consequences

The [current marker](0074-marking-result.md) and [attempt store](../../packages/core/migrations/0002_sessions_attempts_marks.sql) lack a separate retrieval verdict, per-item assistance and the reason for deferral. [#244](https://github.com/Mosaic-Labs-Dev/vanilla/issues/244) tracks these inputs for replay. Do not assume a missing flag means no help. Until #244 supplies these observations, keep the proposed mapping out of live updates in #167. Synthetic comparisons can proceed with explicitly supplied verdicts.

[Holding failures fixed](../research/340-deferral-bias.md#what-if-only-failures-count), withholding assisted successes lowered the simulated forecast relative to grading those successes Good. Against known simulated recall, the resulting forecast could be too high, too low or exactly right. The direction for students remains **unverified**.

Deferral may leave recall too high after a missed failure. It can also leave the same item attractive to the selector. Compare update coverage, repeated picks and prediction error on identical later tests, including outcomes after skipped updates. The [benchmark](../research/166-fsrs-grades.md#evidence-against-assuming-two-grades-lose-nothing) suggests that four self-ratings may carry additional information. This proposal changes no runtime behaviour.

## Sources

- Anki contributors (2025). [Anki Manual, Studying, answer buttons](https://github.com/ankitects/anki-manual/blob/deee69c857fd6d5f55c12939d0797ddb2a36aced/src/studying.md#L61-L77). The manual allows a binary choice.
- Open Spaced Repetition contributors (2026). [py-fsrs v6.3.4, Scheduler](https://github.com/open-spaced-repetition/py-fsrs/blob/v6.3.4/fsrs/scheduler.py#L738-L764). Rating semantics.
- [Research note for #166](../research/166-fsrs-grades.md) for the benchmark reanalysis, conflicting evidence on timing, reproducible model outputs and proposed validation.
- [Research note for #340](../research/340-deferral-bias.md) for matched probes, coverage and immediate picks under both selector projections.
