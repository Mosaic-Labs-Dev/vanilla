# ADR-0135: Keep study marks consistent with the answered rubric

- **Status:** Accepted ([#647](https://github.com/Mosaic-Labs-Dev/vanilla/issues/647), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [A11](../parameters.md#a11)

## Context

[Ownership checks](0076-attempt-ownership.md) still permit a three-point question to earn 999 points. [Per-item marking](0039-per-item-marking.md) requires distinct evidence for each part. A missing grade must stay distinct from a zero.

## Decision

In [AttemptStore](../../packages/core/src/db/attempt-store.ts), reject blank or padded item IDs. Freeze the rubric after the first answer. Reject writes to closed sessions. If the clock precedes the session start, keep it open and retry the end after clock recovery.

Allow an entirely ungraded answer. For a rubric, any part result, total or marking confidence requires all parts. A supplied total must equal the sum of each score times its available points. Allow [binary rounding](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/EPSILON) of one machine epsilon per part relative to the sum. Zero stays exact. Without a rubric the store cannot verify a whole-answer total. The [marker](0074-marking-result.md) still validates feedback.

[TutorLog](../../packages/core/src/db/tutor-log.ts) reuses the latest matching chat question without a rubric or session answer. Only consecutive chat replies can suppress a retry. Study attempts remain distinct. When code marks a chat question that already has an ungraded answer, it marks on a new question with the same prompt, because the rubric is frozen; a retry still finds the marked chat question. Ordering between simultaneous chat events remains [#238](https://github.com/Mosaic-Labs-Dev/vanilla/issues/238).

## Alternatives considered

Requiring a grade before storage would discard responses during marker outages. Later marking needs a separate transaction and a replay policy for [disputed marks](https://github.com/Mosaic-Labs-Dev/vanilla/issues/146). This API cannot append or replace a grade on a saved answer.

## Consequences

A changed rubric needs a new question. Ungraded answers add no [tested items](../../packages/core/test/tested-share.test.ts). These are application checks. Historical rows and direct SQL are unchanged. To roll back, revert the two writers and their tests together and retain the database and chat receipts.

## Sources

[Reproduction #253](https://github.com/Mosaic-Labs-Dev/vanilla/issues/253) and [in-memory regressions](../../packages/core/test/attempt-consistency.test.ts).
