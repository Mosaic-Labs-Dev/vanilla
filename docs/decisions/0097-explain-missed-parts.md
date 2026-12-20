# ADR-0097: Explain missed rubric parts after marking

- **Status:** Accepted ([#310](https://github.com/Mosaic-Labs-Dev/vanilla/issues/310), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None added. Uses [A10](../parameters.md#a10) and [A12](../parameters.md#a12).

## Context

[ADR-0039](0039-per-item-marking.md) ties each mark and misconception to an item.
The [marking result](0074-marking-result.md) can already give immediate feedback
such as “Incorrect.” [#163](https://github.com/Mosaic-Labs-Dev/vanilla/issues/163)
asks for an explanation of what the answer missed and why, including when code
marked the answer.

## Decision

We will offer `generateFeedback(llm, question, answer, result)` in
[shared core](0064-share-everything-thin-platform-adapters.md). Call it after
marking with the same question and answer. Supply text including any units,
or a number. For a question with options, a number is the zero-based choice
index under [A12](../parameters.md#a12). The caller keeps the attempt identity.

After validating the result against the question, ask the
[student's model](0016-extraction-on-students-own-model.md) to compare the answer
with each missed part's criteria and address any recorded misconception. Group
all parts below full credit in one request. Skip the call for a perfect result.

For a missed choice, send the options and selected text. When the question
includes `correctOption`, validate the index and distinct options, then send the
keyed text as `correctOptionText` in the feedback request. This lets the model
explain the [existing verdict](https://github.com/Mosaic-Labs-Dev/vanilla/pull/270)
even when the rubric describes a method without naming the answer. The model
does not mark the attempt again. Omit this field if no key was supplied.
The [question display](0080-question-spec.md) stays unchanged.

Require one non-blank explanation per requested item. Match by exact `itemId`
and replace only its `feedback` in a copy of the marking result. Keep full-credit
parts intact. Reject extra fields, duplicate items and changes to the set of items.
Validate the result with the same [schema](../../packages/core/src/marking/result.ts).

## Alternatives considered

- Combining the prompts would save a request for free text. Programmatic markers
  would still need their own explanation step.
- Rewriting feedback on every part would cost a request even for a perfect answer
  and could displace useful feedback the marker already supplied.

## Consequences

The extra request can add latency and cost. The amount is **unverified**.
[completeJson](../../packages/core/src/llm/json.ts) can retry an invalid reply.
If generation fails, the caller still has the original verdicts. Avoid logging
model errors or replies that might contain the student's answer.

The ID and field checks reject duplicate items in a parsed array. Detecting
duplicate keys inside a single object belongs to the shared JSON parser
([#337](https://github.com/Mosaic-Labs-Dev/vanilla/issues/337)). A reply wrapped in one
JSON code fence parses, and a test covers it. An explanation that itself contains
a code fence may still fail ([#237](https://github.com/Mosaic-Labs-Dev/vanilla/issues/237)).

A valid explanation can still rely on a wrong key, repeat a mistaken diagnosis or
follow an instruction in the answer. Accuracy, useful detail and effects on
learning are **unverified** here. [#309](https://github.com/Mosaic-Labs-Dev/vanilla/issues/309)
tracks the evidence needed. We set no length or reading level. Retrieval of
lecture passages remains separate under [ADR-0026](0026-embeddings-shortlist-then-llm-judge.md).

## Sources

- The [key omission review](https://github.com/Mosaic-Labs-Dev/vanilla/pull/333#pullrequestreview-6365701709)
  and [feedback tests](../../packages/core/test/feedback.test.ts) cover the choice inputs.
- [#310](https://github.com/Mosaic-Labs-Dev/vanilla/issues/310) records the scope
  and alternatives. The separate step and its API are design judgements.
- Van der Kleij, Feskens & Eggen (2015). [Effects of feedback in a computer-based
  learning environment on students' learning outcomes](https://doi.org/10.3102/0034654314564881).
  *Review of Educational Research*, 85(4). The [issue review](https://github.com/Mosaic-Labs-Dev/vanilla/issues/163)
  cites the abstract's comparison of elaborated feedback with verdicts. Full text
  and applicability to generated explanations are **unverified**.
