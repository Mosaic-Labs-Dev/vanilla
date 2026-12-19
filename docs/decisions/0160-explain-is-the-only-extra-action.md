# ADR-0160: Explain is the one extra action, and moving on from it is the skip

- **Status:** Proposed
- **Date:** 2026-12-19
- **Deciders:** Pending maintainer review
- **Supersedes:** None. It settles what "skip and explain" means for [#147](https://github.com/Mosaic-Labs-Dev/vanilla/issues/147), within [ADR-0014](0014-confidence-signals.md) and [ADR-0159](0159-diagnose-the-faulty-step-only.md).
- **Superseded by:** None
- **Parameters:** C120 (proposed 0.5, [research note](../research/851-852-explain-signals.md)), C121 (TBD)

## Context

A student sometimes cannot or does not want to answer. Two quiet controls (Skip, Explain) would add a button to every question. A skip with no other trace also says nothing about whether the student looked at the topic at all. How a skip or an explanation should change the student model and the selector is not sourced: it is tracked in [#331](https://github.com/Mosaic-Labs-Dev/vanilla/issues/331) and [#498](https://github.com/Mosaic-Labs-Dev/vanilla/issues/498).

## Decision

1. **One extra action: Explain.** The question screen has one button beside the answer, "Explain". There is no Skip button. Explain shows a lesson on the question's topic, built from the course passage with the existing lesson screen, and never the answer, rubric or key ([ADR-0014](0014-confidence-signals.md)). The same control then reads "Move on". It is not offered on the opening placement check ([ADR-0147](0147-placement-in-chat-and-untaught-turns.md)), which teaches nothing and has its own way to end.
2. **Moving on is the skip.** Moving on from an explanation without answering withdraws the question and is stored as a skip: no answer, no mark, never a zero score. It says something about that question's topic only ([ADR-0159](0159-diagnose-the-faulty-step-only.md)). Moving on before Explain is refused in the apps.
3. **Recorded with the attempt** in `question_explanations` (migration 0082), per learner and question: the topic, the words shown, the UTC time the explanation was shown, the outcome (`skipped` or `answered`) and, for a skip, the UTC time the student moved on. Asking again keeps the first shown time.
4. **An answer after Explain is helped.** The step is stored as helped with origin `lesson`, as for a lesson shown first, so its review grade is deferred ([ADR-0077](0077-fsrs-review-grades.md), [ADR-0159](0159-diagnose-the-faulty-step-only.md)) and it is not independent recall. The store applies this itself, whichever app saved the answer.
5. **Time spent is the signal for reading, and unknown stays unknown.** Time spent is moved-on minus shown. It is null, never zero, when it was not measured: in chat, where model latency and waiting make any gap meaningless, and when the student answered from the explanation, where the time includes writing the answer. Whether an explanation was read is judged against the student's own median time per word on their other explanations, not a fixed reading speed, and only once a cut-off share (C120) is set. While C120 or the student's own pace is missing the reading is "unclassified"; a missing time is "unknown"; neither is "not read".
6. **Recorded, not used.** No ability update ([ADR-0071](0071-ability-update-moment-matching.md)), review grade, onset or selector score changes because of a skip or an explanation, apart from the existing help rule above. How strongly a skip counts as weak evidence of not knowing is open ([#851](https://github.com/Mosaic-Labs-Dev/vanilla/issues/851)); the reading cut-off is open ([#852](https://github.com/Mosaic-Labs-Dev/vanilla/issues/852)).
7. **Chat has no buttons.** `study_next` keeps `skipped`, and gains an optional `explain` flag backed by the same core rules: the brief asks the chat model to teach the topic without revealing an answer, and the next call either marks an answer (helped) or sets `skipped` (a skip). No new tool. A skip with no explanation first remains possible in chat and is not stored as an explanation.

## Alternatives considered

- **Separate Skip and Explain buttons:** more controls on every question, and a bare skip carries no signal of whether the topic was looked at.
- **A fixed reading speed or minimum time:** an invented value. The student's own pace is data we already have.
- **Treat a skip as a wrong answer or a low mark:** it would dock a topic on no evidence, against ADR-0159.

## Consequences

- A student can leave any taught question in two taps, and the stored time shows whether they stayed on the explanation.
- The reading signal and the skip are inputs only until #851 and #852 are researched.
- Explaining before any attempt gives up the attempt that pretesting relies on (see the alternatives in [ADR-0014](0014-confidence-signals.md)). The answer is therefore stored as helped. Whether students use Explain in place of trying is **unverified** and can be read from the stored times.
- An explanation after a first-turn lesson shows the same passage again. That is accepted for now.

## Rollback

Hide the Explain button and stop calling `explain` and `moveOn`. Answers already stored as helped stay as they are. The table can stay; a later migration can drop it.
