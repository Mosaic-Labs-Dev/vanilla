# ADR-0168: Ask something new when practice returns to a topic

- **Status:** Proposed
- **Date:** 2026-12-30
- **Deciders:** pending maintainer review
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None new. Uses [C44](../parameters.md#c44) and [C45](../parameters.md#c45)

## Context

Marked practice returns to a topic on purpose. A first question opens with a lesson, so the next one checks recall without it ([ADR-0065](0065-teaching-and-switching-cost-time.md), [ADR-0077](0077-fsrs-review-grades.md)). The generator was given the same passage and instructions each time and was never told what it had already asked. It often wrote the same question with other numbers, sometimes twice in a row, and never moved on from small recall questions.

Marked practice also read the exam date only from the learner record. A date saved for the course was used by chat study and ignored by practice, which then planned for the end of the [C44](../parameters.md#c44) window.

## Decision

1. **The generator gets the earlier questions on the topic**, oldest first, with whether each was answered in full. The learner's answers and the rubrics are left out.
2. **It must ask for something different in substance:** another kind of task, not another wording.
3. **Full marks on the last question call for a more demanding one**, preferring a task where the learner produces working or code. Anything less returns to the same idea from a new angle, no harder.
4. **A draft that only changes the numbers is rejected in code** and asked for again. The check compares the words with every number masked, so it needs no threshold.
5. **The topic order doesn't change.** Returning to a topic, including straight away, stays the selector's choice.
6. **Practice and chat study read the same saved exam dates** ([ADR-0056](0056-several-exams-add-up.md)).

## Alternatives considered

- **Never ask the same topic twice in a row:** a fixed order rule, which ADR-0065 rejected. It would need a simulator comparison first ([ADR-0055](0055-simulate-before-shipping-selection-rules.md)).
- **A similarity limit between questions:** needs a cut-off that nobody has measured, like [C31](../parameters.md#c31).
- **A target difficulty in logits:** the model's estimates aren't calibrated ([C4](../parameters.md#c4)).

## Consequences

- Requests for a repeated topic are longer and include earlier questions. The app's notice says questions are sent.
- Whether a question is really different or harder depends on the model. Code catches only copies with changed numbers.
- In chat the host's model words each question, so this doesn't apply there.
- To roll back, stop passing the earlier questions in [practice.ts](../../packages/core/src/practice.ts). Stored records are unchanged.

## Sources

- Butler, Black-Maier, Raley & Marsh (2017). Retrieving and applying knowledge to different examples promotes transfer of learning. *Journal of Experimental Psychology: Applied*, 23(4), 433–446. https://doi.org/10.1037/xap0000142 (across four experiments, answering different application questions on a concept gave better transfer than repeating one; checked from the abstract only)
- Raising the demand after full marks is team judgement, **unverified**.
