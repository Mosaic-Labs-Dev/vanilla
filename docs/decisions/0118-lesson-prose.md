# ADR-0118: Check decoded prose in generated text lessons

- **Status:** Accepted ([#504](https://github.com/Mosaic-Labs-Dev/vanilla/issues/504), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None added. The character category is defined by Unicode.

## Context

In [the proposed lesson format](0103-text-lesson.md), an incorrectly escaped maths command can pass JSON parsing and the nonblank check. A missing backslash may change what the learner sees or what a criterion means.

## Decision

In new text lessons check the decoded lesson text, embedded prompt and rubric criteria. Allow LF and CRLF and reject other Unicode control characters. Preserve accepted strings as written. When using the existing correction path, request spaces for indentation and escaped backslashes. Retry only the failed reply. The prepared parser rejects it without I/O. This is a proposed authoring rule. Its value in practice is **unverified**.

## Alternatives considered

Keeping all controls supports literal indentation but leaves demonstrated corruption undetected. Replacing suspicious characters automatically risks changing valid examples. Restricting all stored questions would also change the compatibility boundary in [ADR-0080](0080-question-spec.md).

## Consequences

Legitimate tabs and bare carriage returns require another draft. Accidental line feeds remain ambiguous. Content review is still required. Source quotes, map fields, standalone questions and stored data are unchanged. To withdraw, restore the lesson validators, prompt and request construction at [0ff2389](https://github.com/Mosaic-Labs-Dev/vanilla/blob/0ff2389/packages/core/src/questions/text-lesson.ts), remove the associated regression cases and guide paragraph and retire this entry. Keep ADR-0103 and the evidence.

## Sources

[Lesson escape audit](../research/101-lesson-escapes.md) with the JSON grammar, Unicode category, Node reproduction and examples where indentation matters.
