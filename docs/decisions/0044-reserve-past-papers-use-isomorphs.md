# ADR-0044: Reserve past papers for timed practice; drill with isomorphs

- **Status:** Accepted ([#415](https://github.com/Mosaic-Labs-Dev/vanilla/issues/415), [#431](https://github.com/Mosaic-Labs-Dev/vanilla/issues/431), 2026-12-20)
- **Date:** 2026-12-15
- **Deciders:** vishnu72-dev
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C30](../parameters.md#c30), [C31](../parameters.md#c31), [C32](../parameters.md#c32), [C33](../parameters.md#c33)

## Context

Past papers are the strongest source of item weights ([ADR-0021](0021-item-weight-sources-year-aware.md)) and a natural source of questions. Some students may want to sit an unseen paper under timed conditions. Once they see a question in practice, they cannot attempt it unseen. The effect on marks is **unverified**. Earlier practice can also help learning.

## Decision (proposed)

**Reserve past-paper questions** that the student marks for timed conditions (see the toggle below). Use them for weighting and tagging, but don't ask them directly. Practise with **isomorphs** that keep the structure and skills in a new setting with new numbers. Aim for comparable difficulty.

**Isomorph check.** Each isomorph is checked against its original:
- **the same item tags**;
- **comparable demands** ([C32](../parameters.md#c32)). Check the steps, representations, help and response format against the full source. Withhold mismatches and unresolved cases. Give the variant its own [C4](../parameters.md#c4) estimate. Equal difficulty remains unverified ([review #415](https://github.com/Mosaic-Labs-Dev/vanilla/issues/415)).
- **avoid wording that gives away the reserved part** ([C31](../parameters.md#c31)). Allow shared command words and technical terms. Reject copies. Test [source-token coverage including the shared stem](../research/400-isomorph-wording-overlap.md) against labelled examples. No cut-off is validated. Check the setting, diagrams, data, numbers and answer separately. Withhold the variant while protection is unverified ([decision review #415](https://github.com/Mosaic-Labs-Dev/vanilla/issues/415)).

**Timed papers feed the loop.** When a student sits a reserved paper, they upload their answers, or at least their marks per question. This is real exam format under real conditions, so it gives a **strong update** to the tagged items ([C33](../parameters.md#c33)). A future [calendar](0008-architecture-map-loop-calendar.md) could suggest sittings. Reservation needs no planner.

**Student control.** On upload ask for each paper before publication. Neither option is preselected ([C30](../parameters.md#c30)). Ask for a missing year, but give an undated upload the same choice. Do not rank papers by date.

- **Save for timed conditions** (on) keeps the original out of practice and style examples. Only use permitted, checked variants.
- **Allow direct practice** (off) allows the original where separately permitted, for example after a previous attempt.

Withhold unanswered papers. Linked answers and mark schemes inherit protection. Withhold unresolved matches. Only the student changes a confirmed choice with the later toggle. A new upload never switches other flags. Check again before display. Turning protection on cannot undo an earlier disclosure.

## Alternatives considered

- Allowing all papers risks unwanted exposure. Saving all can deny useful practice.
- A count or year span misses prior attempts and tied or unknown years. A planner could estimate capacity but would still need student intent. Asking costs time on the confirmation screen.

## Consequences

- Isomorph generation and checking become part of question generation ([ADR-0027](0027-generate-questions-from-chosen-items.md)).
- A close copy can spoil the original. A misjudged difficulty can skew an [ability update](../research/401-isomorph-difficulty.md#what-the-timed-attempt-can-tell-us). A single later timed result cannot isolate difficulty drift from learning and changed conditions.
- Not storing past-paper questions for practice also sidesteps the open question of whether we may store them ([ADR-0028](0028-search-for-missing-past-papers.md)).

## Sources

- Simon & Hayes (1976). The understanding process: problem isomorphs. *Cognitive Psychology*, 8(2), 165–190. https://doi.org/10.1016/0010-0285(76)90022-0 (historical motivation, **unverified** here).
- [C32 research](../research/401-isomorph-difficulty.md) compares public physics questions and derives a conditional bound from the IRT model. The proposed check is team judgement, **unverified**.
- Morris, Bransford & Franks (1977), transfer-appropriate processing: practice under exam-like conditions matches the test. https://doi.org/10.1016/S0022-5371(77)80016-9
- Roediger & Karpicke (2006), retrieval practice. https://doi.org/10.1111/j.1467-9280.2006.01693.x
- Those two studies are indirect background only. The exam analogy is our inference from matching encoding and retrieval processes. Neither supplies a reservation rule. See the [C30 evidence and implementation notes](../research/405-paper-reservation.md). Requiring a choice is team judgement, **unverified**, pending [review #431](https://github.com/Mosaic-Labs-Dev/vanilla/issues/431).
