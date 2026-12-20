# ADR-0143: The chat study loop takes one tool call per question

- **Status:** Proposed
- **Date:** 2026-12-17
- **Deciders:** vishnu72-dev
- **Supersedes:** None
- **Superseded by:** [ADR-0162](0162-study-in-the-side-panel.md), for hosts with an MCP Apps panel
- **Parameters:** None new; the pick follows [ADR-0142](0142-marked-practice-uses-the-selector.md)

## Context

In a chat host the server cannot call the model ([ADR-0125](0125-mcp-llm-seam.md)), so the chat model writes and marks each question. [#92](https://github.com/Mosaic-Labs-Dev/vanilla/issues/92) asks how the tools split the loop.

## Decision proposed

One tool, `study_next`, per question:

1. With no arguments it returns a brief: the selected item's label and its source passage. The brief is stored as the pending practice question, so the time to answer is measured from it.
2. The chat model writes one question, keeps the passage to itself, and marks the learner's reply against it.
3. The next call carries `previous` (question, answer, score, marking confidence, feedback) or `skipped: true`. A mark is saved through the practice store and updates the beliefs. A skip withdraws the brief without a mark, leaves a note, and excludes that item from the next pick only.

`ask_question` stays for quizzing outside a saved course. Attempts share the practice history with the web app.

## Alternatives

- **Two calls per question** (save the question, then the answer): the question is stored before the reply, at twice the calls. It can be added later without losing data.

## Consequences

The question wording is stored with the answer, not before it. The mark is the chat model's judgement; its confidence is stored as given. Answer time includes the time the chat model takes to write the question.
