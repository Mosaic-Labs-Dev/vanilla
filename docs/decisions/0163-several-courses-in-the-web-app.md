# ADR-0163: Choose between several courses in the web app

- **Status:** Proposed
- **Date:** 2026-12-28
- **Deciders:** Pending
- **Supersedes:** None. Extends [ADR-0146](0146-several-courses-in-chat.md) from the chat app to the web app.
- **Superseded by:** None
- **Parameters:** None

## Context

The chat app saves one record per course ([ADR-0146](0146-several-courses-in-chat.md)) in the data folder it shares with the web app. The web app opened only the record named `dev`, so a course built in chat under another name could not be studied there, and a second course could not be uploaded without a second data folder. Practice also read stored past papers under an empty course name, while courses are saved under their own name ([ADR-0154](0154-course-copy-in-database.md)), so it never found them.

## Decision

1. The web app opens any saved course at `/courses/<name>`. `/` opens the only course, or lists them when there are several. `/courses` always lists them.
2. The page sends the course's name with each request, next to the digest of the record it already sends. A request whose name and digest don't match is refused. Without a name, the course is `dev`, as before.
3. `/new-course` uploads a further course under a name that follows the chat app's rule. A saved course is never replaced.
4. Practice reads past papers under the course's own name.

The desktop app serves the same pages, so it gets the same list.

## Alternatives considered

- **A "current course" setting on the server:** two open tabs would change each other's course.
- **One combined course for every paper:** one plan across papers, but it needs per-exam weights and one very large build ([#175](https://github.com/Mosaic-Labs-Dev/vanilla/issues/175)).

## Consequences

- A course can be built in chat with the learner's own chat model and studied in the web app with an API key.
- The course's name appears in the page address and browser history. It is the learner's own short label, not course content.
- Courses are still planned separately: nothing suggests which course to study next.
- The first-open screen still applies to the `dev` record only.

## Rollback

Revert the change. Records keep their names, and `dev` still opens.

## Sources

Team judgement, no source.
