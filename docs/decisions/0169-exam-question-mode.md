# ADR-0169: Sit original exam questions laid out like the course's papers

- **Status:** Proposed
- **Date:** 2026-12-30
- **Deciders:** pending maintainer review
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None new. Uses [B11](../parameters.md#b11) and [C4](../parameters.md#c4)

## Context

Marked practice asks one short question on one topic at a time. Many written exams ask for longer answers that combine topics. [ADR-0044](0044-reserve-past-papers-use-isomorphs.md) keeps past papers for timed sittings and withholds isomorphs until their checks exist, so nothing between a short question and a real paper was available.

## Decision

1. **Exam question mode sets one question in several parts**, at `/courses/<name>/exam`. The learner answers every part, hands them in together, and only then sees marks, feedback and the marking criteria.
2. **The layout comes from the course's papers.** The number of parts and the marks for each are those of a randomly chosen paper question whose parts all have printed marks. Without one, the mode isn't offered. No total or part count is set by us.
3. **No paper wording is used.** Only printed marks and the topic weights ([ADR-0059](0059-topic-weights-bayesian-update.md)) reach the generator, so this is an original question and not an isomorph. A draft that contains every word of a paper's part is rejected in code.
4. **Topics are sampled by the marks they carry**, one per part, with the topics directly linked to them. The generator uses the ones that fit one situation.
5. **The learner sets the time limit, or none.** It is given for the whole question or per mark, since the marks aren't known until the question appears. The clock keeps running if the app is closed. Reaching the limit is announced and never stops an answer.
6. **Each part is marked on its own** against a rubric fixed when the question was written ([ADR-0039](0039-per-item-marking.md)), with the earlier answers beside it. If a call fails, the parts already marked are kept.
7. **Each topic then counts as one unaided answer**, by its share of the marks in the parts that were answered. It isn't given the extra weight of a timed past paper ([C33](../parameters.md#c33)). A blank part scores no marks and leaves its topics' estimates alone.
8. **One question is open at a time.** Answers are saved as they are typed. A question given up is never marked, and the generator is told not to set it again.

9. **A finished question can be reopened and its answers changed.** Only the changed parts are marked again. The learner has seen the marking criteria by then, so the first marks stand and the retry doesn't count towards the estimates. The latest retry is kept.

## Alternatives considered

- **Show the course's own past questions:** spoils papers saved for a timed sitting.
- **Give the generator a paper question to vary:** this is an isomorph, withheld until [C31](../parameters.md#c31) and [C32](../parameters.md#c32) have checks.
- **A default time limit:** papers rarely say how long one question should take, and any default would be a guess.
- **Count a blank part as wrong in the estimates:** it may mean the learner ran out of time.

- **Count a retry in the estimates:** it shows that a correction was understood, not that the topic can be recalled unaided.

## Consequences

- The question, its difficulty and its marks all come from the learner's model. The mark is an estimate, and nobody has compared it with a human marker. The page says so.
- A model may still produce something close to a published question it knows. Only full copies of the stored papers are caught.
- A question costs one long call, and one call for each part answered.
- The parts of one question share a situation, so their marks are not fully independent evidence.
- A part that wasn't changed keeps its mark, even when an earlier part it builds on was changed.
- Answers are typed. Photos of working aren't supported here yet.
- The MCP app doesn't offer this: the mode needs a model the app can call. The core and the screen are shared for when it can.
- Migration 0083 adds one table, and 0085 and 0086 a column each to it. To roll back, remove the route. The table can stay.

## Sources

- Team judgement, no source. [ADR-0044](0044-reserve-past-papers-use-isomorphs.md) gives indirect background on practising under exam conditions.
