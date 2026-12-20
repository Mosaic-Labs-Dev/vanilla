# ADR-0132: End the first run when the learner drops their material

- **Status:** Accepted ([#599](https://github.com/Mosaic-Labs-Dev/vanilla/issues/599), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None while proposed. Would replace the timing of the questions in [ADR-0033](0033-onboarding-lesson-richness.md) and [ADR-0067](0067-model-quality-cost-picker.md).
- **Superseded by:** None
- **Parameters:** None

## Context

The owner wants an introduction that asks almost nothing. The [earlier mockups](../design/onboarding.md) mix introductions, course review and settings. Lesson richness affects usage. A model tier can affect cost. Neither choice can be inferred from free text.

## Decision

If approved, we will end onboarding after three screens.

1. Show the large Vanilla mark beside **hi.** Fade into the introduction. Respect reduced motion. Sound can start when playback is permitted. The sequence must work in silence.
2. Show **tell us about yourself, it’s okay to ramble.** Provide one optional field and **Next**. Accept an empty answer.
3. Show **drop content** with a keyboard-accessible file target. Finish the introduction here.

Keep the [exam date optional](0045-exam-date-optional.md). Leave unknown settings unset and preserve earlier choices. Offer lesson richness and API tiers in settings. Resolve missing choices before work that requires them. Keep placement at the [start of study](0012-placement-diagnostic.md).

A drop stages material locally. It cannot authorise paid processing, sending files to a model or online search. Keep outstanding decisions in course review, including [syllabus confirmation](0023-find-missing-syllabus-online.md). The [current disclosure](../../packages/web/src/upload-panel.ts) and [extraction checks](../../packages/core/src/extraction/extract.ts) still apply. How a learner resumes a pending review and how long unsent material is retained remain open in [#599](https://github.com/Mosaic-Labs-Dev/vanilla/issues/599). No storage of personal introductions is authorised by this proposal.

## Alternatives considered

- **Collect settings at startup.** This settles cost choices early and adds interruptions before the learner can provide material.
- **Assume defaults.** This could consume an unwanted share of a plan. [#471](https://github.com/Mosaic-Labs-Dev/vanilla/issues/471) and [#323](https://github.com/Mosaic-Labs-Dev/vanilla/issues/323) remain open questions.

## Consequences

The introduction gets shorter. A learner may encounter a pending review later. Test keyboard-only use, reduced motion, blocked audio, empty text, cancelled selection, returning learners and missing authorisation before release. Check that no unapproved processing, model request or course publication follows a drop. A learning benefit is **unverified**.
