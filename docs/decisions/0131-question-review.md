# ADR-0131: Review generated questions before display

- **Status:** Accepted ([#581](https://github.com/Mosaic-Labs-Dev/vanilla/issues/581), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None

## Context

The [question schema](0080-question-spec.md) can validate a draft that tests the wrong skill or admits multiple choices. [#154](https://github.com/Mosaic-Labs-Dev/vanilla/issues/154) asks for a second content check. The [map check](0027-generate-questions-from-chosen-items.md) remains separate.

## Proposal

Pass the question and selected item evidence through a separate review call before using the draft. Require answerability, a usable rubric, no disclosed answer and all and only the intended skills. For single choice, withhold the key and require the reviewer to identify exactly the keyed option. Drop failed or inconclusive reviews and store a learner-scoped reason in [SQLite](0069-sqlite-store-portable-to-postgres.md). A failed write must never release a question. Keep discarded work out of learner attempts.

## Alternatives and consequences

Accepting any structurally valid reply misses content errors. Automatic regeneration adds cost and would require a retry policy. A separate call can repeat the author's error, especially with the same model. [Accuracy and false rejections](https://github.com/Mosaic-Labs-Dev/vanilla/issues/525) remain **unverified**. A review pass alone cannot establish item validity.

## Withdrawal

Stop using the checked entry point, withhold dependent screens and withdraw the proposal. Preserve applied SQL, private reasons and the ledger. Remove an installed table only through a separately reviewed forward migration.
