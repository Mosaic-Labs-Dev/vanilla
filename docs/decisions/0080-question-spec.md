# ADR-0080: Share a versioned question specification

- **Status:** Accepted ([#224](https://github.com/Mosaic-Labs-Dev/vanilla/issues/224), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [A12](../parameters.md#a12)

## Context

The [queue](../../packages/core/src/queue/types.ts) holds authored content alongside an ID, time and difficulty estimate. The [chat tools](../../packages/mcp/src/tutor-tools.ts) also accept plain questions that have no tags or marks. [ADR-0027](0027-generate-questions-from-chosen-items.md) ties generation to chosen items. [ADR-0039](0039-per-item-marking.md) requires a rubric part for each item.

## Decision

We will validate authored questions with a strict `QuestionSpec` in [shared core](0064-share-everything-thin-platform-adapters.md). Version 1 uses `prompt` for the stem, distinct `itemIds` and one positive-mark rubric part per item, in any order. The `answerType` tells the client how to collect an answer.

| Format | Answer type | Additional author fields |
| --- | --- | --- |
| `free-text` | `text` | None |
| `free-text` | `expression` | `expectedLatex`, a nonblank string containing the answer key |
| `multiple-choice` | `single-choice` | Distinct options and a valid zero-based answer index |
| `free-text` | `numerical` | None at question level. Each rubric part may carry a `numerical` rule ([ADR-0099](0099-numerical-criteria.md)) |

For [#98](https://github.com/Mosaic-Labs-Dev/vanilla/issues/98), keep both worded answers under the same format and [learning gain](0066-prior-learning-gain-per-format.md). The [short-answer generator](../../packages/core/src/questions/short-answer.ts) and [text marker](../../packages/core/src/marking/free-text.ts) accept only `text`. `QuestionSpec` in `@vanilla/core` preserves the author's LaTeX without checking syntax or equivalence.

`QuestionSpec` accepts numerical questions, so the chat tools, the queue and the SQLite stores take them; `NumericalQuestionSpec` validates one on its own for the [numerical marker](../../packages/core/src/marking/numerical.ts). The stored rubric keeps each part's rule (`rubric_parts.numerical`, [#750](https://github.com/Mosaic-Labs-Dev/vanilla/issues/750)). A `numerical` rule records the source, an exact value or an interval with stated endpoints, any precision rule, and the unit: none, required or optional, with accepted conversions and whether SI prefixes count. Values are decimal strings compared exactly. There is no global tolerance. A numerical part without a rule is valid, but then code does not mark the question ([C71](../parameters.md#c71)). Only numerical questions may carry a rule. The rule sits inside the rubric, so it stays out of the displayed question with the rest of the key, and the reserved-field check below also covers `numerical`.

For a learner response, `parseExpressionAnswer(latex)` from `@vanilla/core/expression` returns `{ latex, mathJson }` or throws if parsing fails. [ADR-0107](0107-expression-input.md) covers the learner's input under [#399](https://github.com/Mosaic-Labs-Dev/vanilla/issues/399). [#105](https://github.com/Mosaic-Labs-Dev/vanilla/issues/105) investigates expression marking.

The queue supplies storage metadata. Files from the [previous schema](https://github.com/Mosaic-Labs-Dev/vanilla/blob/34c84cd/packages/core/src/queue/types.ts) have neither `version` nor `answerType`. Keep those records intact, including extra keys, empty rubrics and absent choice fields. Even the old schema requires a nonempty list of item IDs.

[Whole-file saves](../../packages/core/src/store/json-file-store.ts) use the same compatibility check as reads. With both tags absent, a new entry can look like an old one. Authors must validate new content with `QuestionSpec` before queuing it. A single missing tag or an unsupported version fails validation even in a [mixed queue](../../packages/core/test/question-spec.test.ts). Loading or saving a queue does not certify its contents for marking.

The current chat tools accept a spec object or plain text; this describes the implementation, not guidance on what to send. Before an attempt, send only the learner-visible stem and choices (see the pre-attempt boundary below). The server returns and logs just the question text and any numbered choices as the displayed prompt ([ADR-0014](0014-confidence-signals.md)). It records the format separately.

Both [chat tools](../../packages/mcp/src/tutor-tools.ts) check the question before saving anything, including a previous answer or a note.

- Reject a complete JSON object sent as plain text. This check does not make a spec object safe to send before an attempt; the pre-attempt boundary below governs what a call may carry.
- Reject displayed text containing a quoted `rubric`, `correctOption`, `expectedLatex` or `numerical` property followed by a colon, including in the stem or choices of a structured question. Check for those names even in code fences, arrays, quoted JSON and incomplete fragments. Also catch bare names after an opening brace or comma in object-like text. The check recognises [JSON escapes](https://www.rfc-editor.org/rfc/rfc8259#section-7) without rewriting the displayed text.
- Ordinary code such as `What is the key in {"x":1}?` remains usable. A legitimate example using `{"rubric":null}` is ambiguous and will be rejected. Rename the example field. The guard cannot identify arbitrary encodings, misspelled properties or a solution in prose. Authors must keep solutions out of visible text. Existing history stays unchanged.

**MCP clients may show the full tool arguments before the call.** The [MCP tools specification](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/583690ba12fa3fd1c30a316495151226ac37f090/docs/specification/2025-11-25/server/tools.mdx#L517-L522) recommends this, and the [sampling guidance](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/583690ba12fa3fd1c30a316495151226ac37f090/docs/specification/2025-11-25/client/sampling.mdx#L28-L32) recommends presenting generated responses. OpenAI's [MCP server guide](https://developers.openai.com/api/docs/guides/custom-mcp-server) says the full JSON input and output of each tool call can be expanded. A spec contains the key and rubric. The [tool descriptions and instructions](../../packages/mcp/src/tutor-tools.ts) warn callers. Client display behaviour has not been tested in a live host ([#397](https://github.com/Mosaic-Labs-Dev/vanilla/issues/397)).

### Pre-attempt boundary (proposed in #224)

[ADR-0014](0014-confidence-signals.md) requires an attempt before the answer is shown. It does not prescribe a payload. A warning describes a display risk but cannot keep a solution private, so this ADR does not rely on one.

1. **Keep the versioned authoring contract in core.** `QuestionSpec` still validates authored questions, including those generated in core (for example the [short-answer generator](../../packages/core/src/questions/short-answer.ts), which makes no chat tool call). The boundary applies when content enters chat, not when it is authored.
2. **Before the attempt, send only learner-visible content.** The whole call that shows a question, including any `previousAnswer` saved in the same call, carries only the stem and choices. Treat expandable or collapsed inputs as visible.
3. **Generate criteria with the question and defer only their transmission.** The key and rubric are created with the question and stay out of chat until the learner has answered. A rubric written after seeing an answer can bias marking. A later call that supplies them must be bound to the exact attempt, keep the original criteria, reject changes and handle retries ([#150](https://github.com/Mosaic-Labs-Dev/vanilla/issues/150), [#250](https://github.com/Mosaic-Labs-Dev/vanilla/issues/250)). A stored server-side reference helps only if the call that creates it, batch generation and any sampling review also keep solutions private.
4. **Interim convention.** Until a public input is enforced, a caller sends the question and choices as plain text. This cannot stop a caller from supplying a solution. A plain prompt also stores no per-item rubric, so the [chat log](../../packages/core/src/db/tutor-log.ts) cannot rebuild per-item marks ([ADR-0039](0039-per-item-marking.md)).
5. **Keep both guards.** The stringified-object check and the reserved-field check concern returned and stored text. Neither controls what a host previews or what the request itself contains.

The implementation still accepts a full spec in `ask_question`. Changing that is follow-up work, not part of this decision.

Code marking in chat ([#744](https://github.com/Mosaic-Labs-Dev/vanilla/issues/744)) follows point 3. The chat model shows a multiple-choice or numerical question as plain text and keeps its spec, including the misconception label for each distractor ([ADR-0042](0042-misconception-distractors.md)) or each part's numerical rule ([ADR-0099](0099-numerical-criteria.md)). Once the learner has answered, it sends the spec to `record_answer` with the answer and, for a choice, the zero-based `selectedOption`. The server marks it with `markChoice` or `markNumerical` only when the spec's displayed text matches the last question shown, attaches the rubric to that question, and stores the part marks and any misconception with the attempt. A retry with the same answer is not saved twice, and a later rubric for the same question must match the saved one. When code cannot mark the answer, the answer is saved as before and the chat model marks it. This binds the key to the latest question only; full attempt binding stays with [#150](https://github.com/Mosaic-Labs-Dev/vanilla/issues/150) and [#250](https://github.com/Mosaic-Labs-Dev/vanilla/issues/250).

Options considered for chat:

| Approach | Benefit | Cost or unresolved risk |
| --- | --- | --- |
| Public question and choices in `ask_question`; validated key and rubric only after an attempt | Keeps per-item marking under ADR-0039. Preferred direction. | Needs attempt binding, unchanged criteria and retry handling (point 3). |
| Plain text only for now | Smallest change for clients that already send text. | Object callers must change. No per-item rubric is stored. |
| Defer structured chat until [#92](https://github.com/Mosaic-Labs-Dev/vanilla/issues/92) or [#142](https://github.com/Mosaic-Labs-Dev/vanilla/issues/142) | Avoids two transitions; the loop owns the reference. | Delays structured marking. |

**Rollback.** To withdraw structured chat input, use a reviewed PR that makes both MCP inputs plain text and updates the tool instructions, the validation errors (which currently tell callers to resend an object) and this ADR. Keep the core validator, A12, both guards, their tests and the version-aware queue reader. Run `npm run check`, exercise a plain question and answer, check wrapped inputs and round-trip legacy and v1 records. A blind revert to [the old reader](https://github.com/Mosaic-Labs-Dev/vanilla/blob/934f70c/packages/core/src/queue/types.ts) drops `version` and `answerType` on parse and would discard them on a whole-file save. To undo only the reserved-field check, revert [3aae6e5](https://github.com/Mosaic-Labs-Dev/vanilla/commit/3aae6e5) in a separate reviewed PR after confirming the object guard and its tests still work; this reopens [#262](https://github.com/Mosaic-Labs-Dev/vanilla/issues/262).

A structured reply matches the latest question with the same displayed text and format. Plain replies and `previousAnswer` use the displayed text. The [stem shortcut](../../packages/core/src/db/tutor-log.ts) applies only when the last question was logged as `multiple-choice` from a structured spec. Use the full displayed text if options contain numbered lists. A plain question with numbered choices is logged as `free-text`. Repeat its full text in `record_answer`. Sending just the stem can match another question with that text or create a separate one.

## Alternatives considered

- Require a spec for every chat question. This would require old clients to supply tags and marks that they may lack.
- Allow any combination of fields and leave validation to consumers. This would repeat the checks across hosts and allow inconsistent choices or missing rubric parts.
- Allow a full spec in `ask_question` with a warning to callers. Rejected in #224: a warning cannot keep the key or rubric private once a host shows the arguments.

## Consequences

A version 1 queue record preserves the expression key. The [stored question projection](../../packages/core/src/db/stored-question.ts) omits it. The [chat log](../../packages/core/src/db/tutor-log.ts) alone cannot reconstruct a full marking rubric or distinguish text and expression questions with identical prompts. Older consumers that accept only `text` and `single-choice` need an update before receiving expression specs.

[Question storage](https://github.com/Mosaic-Labs-Dev/vanilla/issues/150) and [the new tool sequence](https://github.com/Mosaic-Labs-Dev/vanilla/issues/142) remain separate. Structural checks cannot verify that an author chose the right tags or kept the solution out of the stem. [#154](https://github.com/Mosaic-Labs-Dev/vanilla/issues/154) covers generated content checks.

## Sources

- [Wrapped question reproductions, #262](https://github.com/Mosaic-Labs-Dev/vanilla/issues/262) and the [text boundary under review, #224](https://github.com/Mosaic-Labs-Dev/vanilla/issues/224).
- [Review findings and reproductions](https://github.com/Mosaic-Labs-Dev/vanilla/pull/226#pullrequestreview-6363594263), [chat tests](../../packages/mcp/test/server.test.ts) and [file compatibility test](../../packages/core/test/store.test.ts).
- [Question contract and review criteria, #153](https://github.com/Mosaic-Labs-Dev/vanilla/issues/153).
- [Original storage fields and option indexing](https://github.com/Mosaic-Labs-Dev/vanilla/blob/7b2efad/packages/core/src/queue/types.ts) and [guessing floor A1](../parameters.md#a1).
- Versioning, chat compatibility and the pre-attempt boundary are design judgements under [#224](https://github.com/Mosaic-Labs-Dev/vanilla/issues/224), **unverified** against live hosts until [#397](https://github.com/Mosaic-Labs-Dev/vanilla/issues/397).
