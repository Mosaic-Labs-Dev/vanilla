# ADR-0162: Study in the MCP Apps side panel, and keep the chat for setup

- **Status:** Proposed
- **Date:** 2026-12-20
- **Deciders:** vishnu72-dev
- **Supersedes:** [ADR-0143](0143-chat-study-one-call-per-question.md) (the chat model writes and marks each question through `study_next`), for hosts with an MCP Apps panel. Point 7 of [ADR-0160](0160-explain-is-the-only-extra-action.md) ("chat has no buttons") no longer applies to the MCP app: the panel has the Explain and Move on buttons.
- **Superseded by:** None
- **Parameters:** [A36](../parameters.md#a36) (extras off by default). No new number.

## Context

The first test of the chat study loop in Claude Desktop ([#861](https://github.com/Mosaic-Labs-Dev/vanilla/issues/861)) found that the host's reply suggestions offered the correct answer while a question waited. Under ADR-0143 the brief that `study_next` returns carries the course passage the answer is marked against, so the reference is in the conversation before the learner answers. The panel showed only the topic, the question lived in the chat, and the learner typed the answer into the chat box, next to the suggestions. The panel also ignored the host's theme, and the placement check was not labelled.

The maintainer decided on 2026-12-20 that studying happens only in the side panel: the panel shows the question, takes the answer and shows the mark, and the chat model handles only onboarding (an optional exam date), reviewing flagged build files and output, and reporting problems. The same decision switches the extras off by default and asks for no new per-question tool calls for writing questions.

Free-text answers still need a model to mark them, and the server cannot call one itself in the MCP app ([ADR-0125](0125-mcp-llm-seam.md), [ADR-0016](0016-extraction-on-students-own-model.md)). What the installed MCP Apps SDK (`@modelcontextprotocol/ext-apps` 2.2.0) offers a panel, from `dist/src/app.d.ts` and `dist/src/spec.types.d.ts`:

- `callServerTool`: the panel calls the server's tools through the host.
- Tool visibility `_meta.ui.visibility: ["app"]`: "Tool callable by the app from this server only", hidden from the model.
- `createSamplingMessage`: a completion from the host's model, returned to the panel only. The host must advertise `sampling` in its capabilities, and "hosts without this capability will reject the request".
- `updateModelContext`: context "available to the model in future turns, without triggering an immediate model response". Capability `updateModelContext`.
- `sendMessage`: adds a message to the conversation and starts a model turn. Capability `message`.
- `getHostContext().theme` and `onhostcontextchanged`, with `applyDocumentTheme`, for the host's light or dark theme.

## Decision

1. **`study_next` only opens the panel.** Its result says the panel is open and tells the chat model not to write any question, answer, hint or passage. It carries no topic, question or passage: `structuredContent` is `{ panel: true, course }`. The server instructions and tool descriptions tell the chat model to stay silent during study and to handle only setup and problems.
2. **The panel runs the loop through app-only tools.** `panel_question`, `panel_answer`, `panel_mark`, `panel_explain`, `panel_move_on` and `panel_end_placement` are registered with `visibility: ["app"]`. They call the same core study loop (`openChatStudy`) as before, so selection, placement, the stop rule, explanations and storage are unchanged.
3. **The question is written in code**: "In a few sentences, explain: *topic* (*subtopic*)". Neither the question nor its passage passes through the conversation before the answer. The passage is shown in the panel only as a lesson: for a topic not yet taught, and when the learner presses Explain (ADR-0160). A placement or review question shows no passage.
4. **A written answer is marked by the chat model, after the answer.** The panel sends the answer to `panel_answer`, which returns a marking request (topic, question, answer, passage, a server-minted `markId`). This is the first time the passage leaves the server. The panel puts the request in the model's context with `updateModelContext` and sends the short visible message "Mark my answer in the Vanilla study panel." with `sendMessage`. A host without `updateModelContext` gets the request inside that message. The chat model calls `mark_answer` with the `markId`, score, marking confidence and feedback, and core saves it exactly as a chat mark was saved under ADR-0143. The panel's `panel_mark` call waits for that mark on the server and then shows the score, feedback and the next question. A host without `message` cannot mark free text in the panel; the panel says so plainly.
5. **The panel follows the host's theme** from the host context (`data-theme` on the root, set by `applyDocumentTheme`), uses the light tokens when none is given, and has a plain background without grain. Placement questions are labelled "Placement check · *n* of *N*", where *N* is the check's length ([C6](../parameters.md#c6)) or the number of items if smaller.
6. **Extras are off by default** behind one flag, `VANILLA_EXTRAS=1` ([A36](../parameters.md#a36)): stretch questions ([ADR-0157](0157-stretch-question-source-tiers.md)), several named exams per course in `set_exam_date`, and mastery labels in `study_progress`. Past-paper twins and style examples are not used in the MCP app at all while questions are written in code. Nothing is deleted.

## Alternatives considered

- **Sampling from the panel (`createSamplingMessage`)** would keep both the question writing and the marking out of the conversation, and would allow model-written questions. It is not used because no source shows Claude advertising it: a third-party test profile reports that "The Claude profile (checked against production in May 2026) ... omit[s] `sampling`" ([sunpeak](https://sunpeak.ai/blogs/mcp-app-sampling-create-sampling-message/), **unverified** by us). It can be added later behind the host capability check, without changing the tools.
- **Server-side MCP sampling** (`sampling/createMessage`): Claude's connector documentation lists sampling as not supported, and the 2026-07-28 specification deprecates it (sources in ADR-0125).
- **The chat model writes each question** (ADR-0143, or a `show_question` tool as in draft PR #862): the question, and for #862 the topic, stay in the conversation before the answer, and every question costs a model turn. The maintainer ruled out new per-question tool calls for writing questions.
- **Learner marks their own answer against the passage**: no model needed, but the score and its confidence would be invented values.

## Consequences

- Before the learner answers, the conversation holds no question, passage, rubric or model answer. Tests check every result the chat model can see (instructions, tool list, `study_next`, `mark_answer`) for the passage.
- Code-written questions are plainer than model-written ones and do not vary in format. Multiple-choice and numerical questions, which core can mark in code, are not offered in the panel yet.
- Each answer still costs one chat turn for marking, and the visible "Mark my answer" message and the `mark_answer` call appear in the chat after the answer.
- Waiting answers are kept in server memory. After a server restart the panel says the answer is no longer waiting, and the learner answers again.
- **Unverified until tried in Claude Desktop:** that Claude hides app-only tools from the model and keeps their results out of the conversation; that it advertises `message` and `updateModelContext` to the panel; that a long `panel_mark` call is not cut off before the chat model marks (the panel calls again after a timeout); that the chat model follows the marking request without restating it; and that the theme arrives in the host context.

## Rollback

Point the panel back at the ADR-0143 brief (revert this change). Stored attempts are unchanged in shape, so no data needs migrating.

## Sources

- `@modelcontextprotocol/ext-apps` 2.2.0, `dist/src/app.d.ts` (`callServerTool`, `createSamplingMessage`, `updateModelContext`, `sendMessage`) and `dist/src/spec.types.d.ts` (`McpUiHostCapabilities`, `McpUiToolMeta.visibility`), as installed in this repository.
- MCP Apps overview: https://modelcontextprotocol.io/extensions/apps/overview.md
- Sampling support in hosts' profiles (third party, **unverified**): https://sunpeak.ai/blogs/mcp-app-sampling-create-sampling-message/
- First test report: [#861](https://github.com/Mosaic-Labs-Dev/vanilla/issues/861).
