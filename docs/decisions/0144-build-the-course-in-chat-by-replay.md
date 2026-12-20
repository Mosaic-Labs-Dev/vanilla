# ADR-0144: Build the course in chat by replaying extraction with stored replies

- **Status:** Proposed
- **Date:** 2026-12-17
- **Deciders:** vishnu72-dev
- **Supersedes:** None
- **Superseded by:** [ADR-0161](0161-build-the-course-in-chat-in-one-go.md), for the chat path (steps 3 and 4)
- **Parameters:** None

## Context

In a chat host the server cannot call the model ([ADR-0125](0125-mcp-llm-seam.md)). [ADR-0125](0125-mcp-llm-seam.md) proposes splitting every extraction step into prompt and parse functions, which touches every step.

## Decision proposed

Keep extraction unchanged and drive it from the MCP tool `build_course`:

1. The server reads the course files from a local folder.
2. Each call reruns `extractMap` with a client that answers from replies stored in SQLite (migration 0017), keyed by a hash of the exact request.
3. The first unanswered requests (at most three) stop the pass and go to the chat model as the tool result. Its replies come back on the next call and are stored.
4. When every request has a reply, the course is saved as the web upload saves it. File choices and an inferred syllabus are accepted as proposed.

Prompts are built deterministically from the files, so stored replies are found again on each pass. If both tries of one request are unusable, those two replies are forgotten and asked again once.

## Alternatives

- **Prompt and parse split** (ADR-0125): no reruns, but a change to every step. This replay can be replaced by it later without changing the tool.
- **The web upload with the learner's own API key:** still available.

## Consequences

Each pass repeats the local work of earlier steps; model work is not repeated. A course takes several dozen calls, on the learner's own plan. The learner does not review file choices in chat. Renaming, adding or removing a file in the folder changes the requests, so earlier replies stop matching.
