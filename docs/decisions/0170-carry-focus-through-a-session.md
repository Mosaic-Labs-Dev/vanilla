# ADR-0170: Carry focus through a study session and count time away as rest

- **Status:** Proposed
- **Date:** 2026-12-30
- **Deciders:** pending maintainer review
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None new. Uses [B14](../parameters.md#b14), [B15](../parameters.md#b15) and [C52](../parameters.md#c52)

## Context

[ADR-0060](0060-detect-fatigue-from-own-baseline.md) lets focus fall with work and recover in a break. The apps started a new session with every question, so work never added up and neither a break nor fatigue could be suggested in ordinary practice. They also counted all the time since a question was set as work, so one left overnight brought a break suggestion on the first answer.

## Decision

1. **Focus is kept with the session** and carries on from one question, and one session, to the next.
2. **Time between two requests is work, unless it is long enough to be a break.** Reading a lesson or feedback and waiting for the model count as work. Time at least as long as the default break (C52) counts as rest.
3. **The same test applies with a question open.** The page sends the longest stretch without typing, pointer or scrolling. If it is as long as a break, it counts as rest and not as answering time in the stop rule. The stored response time is unchanged. It isn't sent with a photo, since working on paper is quiet too.
4. **The apps start a new session after a break.** The answers used for fatigue and the suggestions already carried on past start again.
5. **Exam questions count as work** ([ADR-0169](0169-exam-question-mode.md)).

## Alternatives considered

- **Start a session when the page opens:** an app left open for days would stay in one session, and reopening it would wipe the work so far.
- **Count only answering time:** misses reading and feedback, so breaks come late.
- **A separate idle threshold:** another value with no evidence behind it.

## Consequences

- Thinking for as long as a break without touching the page counts as rest, so a suggestion can come late.
- Being away for less than a break counts as work, so one can come early.
- Focus is kept per course. Changing course looks like time away from the first one.
- Chat study without a measured time still counts all the time since the question as work.
- Migration 0084 adds two columns. To roll back, stop reading them.

## Sources

- Team judgement, no source. The focus model's evidence is in [ADR-0060](0060-detect-fatigue-from-own-baseline.md).
