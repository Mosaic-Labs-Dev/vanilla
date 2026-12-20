# ADR-0105: Test when to fade worked solution steps within a lesson

- **Status:** Accepted ([#423](https://github.com/Mosaic-Labs-Dev/vanilla/issues/423), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [B25](../parameters.md#b25), [B26](../parameters.md#b26), [B27](../parameters.md#b27), all TBD

## Context

[ADR-0066](0066-prior-learning-gain-per-format.md) leaves the schedule open. The [selector](../../packages/core/src/selector/score.ts) offers a lesson on an untaught item and a worded check follows it. The evidence for withdrawing help comes from sequences of problems with different durations, feedback and measures of knowledge.

## Decision

We will test a complete demonstration followed by comparable tasks within one lesson. Try hiding the last dependent step first, retaining the preceding reasoning. Compare the learner’s pre-lesson probability of success, earlier independently marked steps for that principle and their combination. With no memory, recall is one and the probability reduces to ability-based success. Keep support where evidence is missing or unreliable. Test restoring help after failure. Start without explanation prompts and test them separately.

This is an **unverified** study design. No threshold, rate of withdrawal or step count is selected. A learner's current answer cannot determine whether that answer was requested.

## Alternatives considered

- Full examples followed by independent practice give a control with no withdrawal decisions.
- Forward, easiest-first and principle-specific fading may fit other solution structures. Compare them with feedback held constant.
- Brief diagnostics can supply evidence at a time cost. Across-lesson fading requires a way to revisit a taught item with a lesson.

## Consequences

Time the full lesson once against [B17](../parameters.md#b17), with separate time for the final check. Count the lesson gain once. Internal steps do not each earn a question gain. [#424](https://github.com/Mosaic-Labs-Dev/vanilla/issues/424) covers the simulator comparison before any change. [#423](https://github.com/Mosaic-Labs-Dev/vanilla/issues/423) describes reversal. The accepted lesson rules remain in force.

## Sources

- Renkl, Atkinson & Maier (2000), [From studying examples to solving problems](https://escholarship.org/uc/item/81b9j9hs), *CogSci* 22, 393–398. The experiments changed setting along with direction.
- Salden, Aleven, Renkl & Schwonke (2008), [Worked examples and tutored problem solving](https://escholarship.org/uc/item/7sh872dd), *CogSci* 30, 589–594. The adaptive tutor tracked explanation correctness.
- [Research note for #403](../research/403-fading-schedule.md) for archived texts, conflicting evidence, limits of secondary access and the [simulator comparison](../research/403-fading-schedule.md#simulator-comparison). Prioritising this within-lesson comparison is a design judgement.
