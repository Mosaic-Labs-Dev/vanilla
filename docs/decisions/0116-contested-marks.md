# ADR-0116: Test blind review of contested rubric parts

- **Status:** Accepted ([#500](https://github.com/Mosaic-Labs-Dev/vanilla/issues/500), [#715](https://github.com/Mosaic-Labs-Dev/vanilla/issues/715), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C80](../parameters.md#c80)

## Context

A learner may identify a grading error. A demand for more credit can also change a correct mark. Selectively withholding genuine failures can raise predicted ability. [#489](https://github.com/Mosaic-Labs-Dev/vanilla/issues/489) asks what evidence the attempt should supply.

## Decision

Test the following procedure offline for [#146](https://github.com/Mosaic-Labs-Dev/vanilla/issues/146). The procedure is team judgement, **unverified**.

1. Preserve the answer and first evaluation. Record the contest, reason and time against the affected rubric parts under [ADR-0039](0039-per-item-marking.md). Include dependent parts if a shared step or key is disputed. If scope is unclear, hold all potentially affected parts for clarification. Keep independent parts. Group repeated objections about the same evidence. They confer no extra votes, practice or automatic retries.
2. Flag pending evidence and defer new updates from it. For free text use a fresh context with the frozen original prompt, full rubric and unchanged response. Hide the objection, dispute flag and the first marker's grade, feedback and rationale. Keep the learner's original reasoning intact. Record the blind result before revealing any of them. Validate the complete result without silently changing unrelated parts. For a deterministic check verify the original key and rule against the scheme. Running the same faulty rule again cannot validate it.
3. An independent reviewer can then consider the objection, both evaluations and the original work against the scheme. Record the basis for upholding or correcting each part. Exclude new work submitted in the objection from credit. Escalate invalid questions or unresolved disagreements for human review. Keep them explicitly unresolved, even if the two markers agree. Never select the most generous result or infer correctness from a vote.
4. Apply settled evidence once at the attempt's original position. For a late contest record whether the old result has already contributed. Test exclusion while pending and restoration or replacement at resolution by replaying subsequent events in order. Preserve historical forecasts and decision times. Until replay is supported, retain the original state and flag it for review. No inverse update or second attempt.
5. Separate belief under proposed [ADR-0071](0071-ability-update-moment-matching.md) from retrieval under proposed [ADR-0077](0077-fsrs-review-grades.md). An independently established failure still counts once for an existing memory. Aided success, partial credit or an option alone cannot establish unaided recall. Keep [C43](../parameters.md#c43) open. Do not assume missing assistance flags mean no help.

## Alternatives considered

Keeping the first judgement avoids selective omission but can retain genuine errors. Showing the objection immediately may reveal a real oversight and may bias the reviewer. Blinding the first pass delays that information. A blanket discount assumes a relationship between contests and errors that has yet to be measured. Keep [ADR-0043](0043-scale-updates-by-marking-confidence.md) separate and C29 unset.

## Consequences

Pending cases can bias selection. Measure omissions, resolution delay, cost and later outcomes alongside corrections. [#253](https://github.com/Mosaic-Labs-Dev/vanilla/issues/253), [#244](https://github.com/Mosaic-Labs-Dev/vanilla/issues/244) and [#169](https://github.com/Mosaic-Labs-Dev/vanilla/issues/169) cover store integrity, retrieval evidence and replay. A versioned record of the original inputs and decisions is also needed. This decision adds no live behaviour. To withdraw it, retire this ADR, its index entry and C80 and withdraw the study recommendation. Keep the evidence and existing rules.

## Sources

[Contested marks study](../research/489-contested-marks.md) with the paired challenge benchmark, appeal evidence, opposing effects of suggestions, replay controls and validation design. None establishes that blind review improves later outcomes.
