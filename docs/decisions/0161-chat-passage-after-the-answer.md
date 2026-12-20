# ADR-0161: In chat, the passage reaches the client only after the learner answers

- **Status:** Proposed
- **Date:** 2026-12-20
- **Deciders:** Pending review
- **Supersedes:** None. It changes step 1 of [ADR-0143](0143-chat-study-one-call-per-question.md) ("it returns a brief: the selected item's label and its source passage") and takes the "two calls per question" alternative listed there.
- **Superseded by:** None
- **Parameters:** None new; the placement count reads C6 ([ADR-0147](0147-placement-in-chat-and-untaught-turns.md))

## Context

In the chat study loop ([ADR-0143](0143-chat-study-one-call-per-question.md)) the server cannot call the model ([ADR-0125](0125-mcp-llm-seam.md)), so the chat model writes and marks each question. The brief returned by `study_next` carried the item's source passage in its text and `structuredContent`. That passage is the reference the answer is marked against, so it reached the chat client before the learner answered. In a first test in a desktop chat host, the host's reply suggestions in the message box offered the correct answer to the question being asked. The host builds those suggestions from the conversation it holds, which includes tool results (**unverified**: the host does not document what its suggestions read). The MCP Apps specification documents no way for a server to turn suggestions off for a tool result ([ext-apps](https://github.com/modelcontextprotocol/ext-apps)), so the reference has to stay on the server until the learner has answered.

The same test found that the MCP Apps panel showed only the topic, because the server never had the question's wording, and that it did not say when a question was part of the placement check ([ADR-0147](0147-placement-in-chat-and-untaught-turns.md)).

## Decision

1. **A question brief names the topic, not the passage.** For a placement, review or stretch question, `study_next` returns the topic, subtopic, file and pages, and no passage. The chat model writes the question from the topic.
2. **Teaching briefs keep the passage.** A lesson or an explanation ([ADR-0160](0160-explain-is-the-only-extra-action.md)) teaches from the passage, and the learner reads that content before answering, so those briefs carry it as before. A stretch question carries its exam question as written, which has no reference answer ([ADR-0157](0157-stretch-question-source-tiers.md)).
3. **`check_answer` returns the passage after the answer.** It takes the learner's answer and returns the waiting item's passage to mark against. The chat model then sends the mark with `study_next` as before.
4. **`show_question` shows the question in the panel.** The chat model sends the question exactly as it showed it in chat. The result echoes only learner-facing fields: the topic, the question, and the placement position. The MCP Apps panel is attached to this tool, not to `study_next`.
5. **Placement questions are labelled with their position.** A placement brief carries its number and the most questions the check asks: [C6](../parameters.md#c6) (placement length), or the number of items when that is smaller. Imported work counts as answers already given, as in ADR-0147. The check can still end earlier when the learner ends it.
6. **The panel follows the host's theme.** It reads `theme` from the MCP Apps host context, uses the light paper and ink when none is given, and has a plain background without grain. The local apps keep [ADR-0130](0130-dark-theme.md).

## Alternatives considered

- **Keep one call per question:** the passage stays in the conversation before the answer, which is the leak.
- **Return the passage in `_meta` or only to the widget:** the chat model needs the passage to mark free text, and anything sent to the client can be read by the host.
- **Mark free text on the server:** needs a model call the chat host does not give the server (ADR-0125).

## Consequences

A question now takes three calls in chat instead of one (`study_next`, `show_question`, `check_answer`), which adds latency per question. A question written from the topic alone may fit the passage less closely than one written from the passage. The chat model is told not to call `check_answer` or write a model answer before the learner answers, but the server cannot verify when the learner answered. Hosts without MCP Apps still work: `show_question` returns text only. Answers after a lesson or explanation stay helped, as before, since the passage was taught.

## Sources

- The leak was observed in a manual test in a desktop chat host; what the host's suggestions read is **unverified**.
- MCP Apps host context and theme: [`@modelcontextprotocol/ext-apps`](https://github.com/modelcontextprotocol/ext-apps) 2.2.0, `McpUiHostContext.theme` and `applyDocumentTheme`.
- The order of calls is team judgement, no source.
