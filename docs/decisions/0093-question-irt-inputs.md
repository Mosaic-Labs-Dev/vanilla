# ADR-0093: Read question difficulty and options with attempts

- **Status:** Accepted ([#322](https://github.com/Mosaic-Labs-Dev/vanilla/issues/322), [#447](https://github.com/Mosaic-Labs-Dev/vanilla/issues/447), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** Uses [A1](../parameters.md#a1), [A12](../parameters.md#a12), [C4](../parameters.md#c4) and [C13](../parameters.md#c13) unchanged

## Context

The [ability update](https://github.com/Mosaic-Labs-Dev/vanilla/issues/165) needs the original question's difficulty and guessing floor for each marked item. A [versioned spec](0080-question-spec.md) supplies choices. The [queue](../../packages/core/src/queue/types.ts) carries a separate, nullable difficulty estimate. [Existing rows](../../packages/core/migrations/0001_learners_questions_answers_notes.sql) can contain only the displayed text and format for a question.

## Decision

We will record a generated question when it is shown. [AttemptStore](../../packages/core/src/db/attempt-store.ts) validates the spec and estimate, saves the displayed prompt, and registers all rubric parts in one savepoint. [Migration 0007](../../packages/core/migrations/0007_question_irt_inputs.sql) adds a nullable REAL estimate and a nullable TEXT field for ordered JSON options as permitted by [ADR-0069](0069-sqlite-store-portable-to-postgres.md). Preserve zero logits. Leave both fields null for existing rows and plain chat writes.

We will offer a [separate history read](../../packages/core/src/db/generated-questions.md) that pairs attempts with their questions using learner and question IDs. Both queries share a snapshot and preserve the order from `attempts`. The read adds only the question ID, format, difficulty and available choices for [the model](../../packages/core/src/model/irt.ts). Read C13 from the learner's tunables when applying the update. Skip missing C4 before calling the model.

### Reusing generated questions (proposed)

For [#150](https://github.com/Mosaic-Labs-Dev/vanilla/issues/150), serve prepared questions and isomorphs as new exercises only while unseen by that learner. Keep practising the same skills. A generation key finds candidates. A question ID identifies a presentation. Neither proves novelty. Check displayed content across entries, versions and available learner history, including unanswered questions. Record exposure atomically with each new presentation before returning its prompt. If delivery fails, a matching [retry](0092-chat-request-id.md) of the same turn keeps the original ID and adds no attempt.

Use another eligible unseen question, generate and check a replacement, or defer. Rereading a lesson or history adds no assessment or model credit. Do not use lessons to replay exposed questions as new exercises. [Reserved originals](0044-reserve-past-papers-use-isomorphs.md) remain protected. No expiry, minimum gap or repeat adjustment is proposed.

This may cost extra calls or deny useful retrieval practice. A remembered answer could also change the score without comparable transfer. The [evidence, model probe and proposed cache tests](../research/430-repeat-identical-questions.md) do not establish how large either effect is. The rule is team judgement, **unverified**, pending [#447](https://github.com/Mosaic-Labs-Dev/vanilla/issues/447).

## Alternatives considered

- A count saves space. Storing the options lets the existing A1 calculation read the same array before and after storage.
- Adding choices to every history read changes the result shape and makes all callers decode them.
- Inferring the choices from chat text is ambiguous when a choice contains a numbered list ([ADR-0080](0080-question-spec.md)).

## Consequences

Multiple-choice text appears in the displayed prompt and the options array. Repeated attempts decode the array each time. The read reflects the question row, so changing an old row would affect every attempt on it. Keep a new question ID for each new presentation. The write leaves answer keys and cache implementation to [#150](https://github.com/Mosaic-Labs-Dev/vanilla/issues/150). Chat and marked submissions share history. [#253](https://github.com/Mosaic-Labs-Dev/vanilla/issues/253) tracks their interaction.

To withdraw the API, keep the nullable fields, migration ledger and all saved history. Restore the previous named-column reads and writes as described in [#322](https://github.com/Mosaic-Labs-Dev/vanilla/issues/322).

## Sources

- [Storage and reload tests](../../packages/core/test/question-storage.test.ts) and [the issue review](https://github.com/Mosaic-Labs-Dev/vanilla/issues/291#issuecomment-7757484468).
- [ADR-0010](0010-student-model-irt.md) and [the difficulty evidence review](../research/155-question-difficulty.md). C4 calibration remains **unverified**.
- The opt-in read and savepoint boundary are design judgements pending review.
