# ADR-0161: Build the course in chat in one go: one recipe, one save

- **Status:** Proposed
- **Date:** 2026-12-20
- **Deciders:** vishnu72-dev
- **Supersedes:** The chat-path parts of [ADR-0144](0144-build-the-course-in-chat-by-replay.md) (steps 3 and 4: one request at a time, replies stored per request)
- **Superseded by:** None
- **Parameters:** C122 (TBD, [#864](https://github.com/Mosaic-Labs-Dev/vanilla/issues/864))

## Context

[ADR-0144](0144-build-the-course-in-chat-by-replay.md) builds a course in a chat host by replaying the extraction pipeline and handing the chat model the first unanswered requests, at most three per call. Every step of [ADR-0050](0050-extraction-pipeline.md) becomes one or more round trips: one classification per file, the syllabus, one request per lecture, duplicate judgements, one link request per lecture, and three requests per past paper. A course of 8 lectures, 1 outline and 5 past papers took about 61 model replies and 20 to 30 minutes in Claude Desktop ([#863](https://github.com/Mosaic-Labs-Dev/vanilla/issues/863)). On the geometry fixture (2 lectures, 1 outline, 1 paper) the replay takes 9 `build_course` calls.

The chat model can do the whole job in one piece of work: it is the same model answering every request, and nothing in a request depends on the server except the item IDs and the shortlists the server computes.

## Decision proposed

In chat, the course is built from one recipe and one save:

1. **`build_course` returns the recipe.** One call reads the folder (without the files in `skip`) and returns every file's page text, numbered as the pipeline numbers it, with each step's guidance taken verbatim from the existing step prompts (classification, syllabus, lecture items, duplicates, links, paper structure, tagging, guesses, inferred syllabus) and the exact shape of the result. Item IDs are fixed in advance (`<file prefix>-<slug>`, the rule the pipeline already uses), so later steps can refer to items without asking the server.
2. **`save_course` takes the course map.** The model sends the whole map in one call, or in a few calls if it is too long for one message. Each save is kept in the database (the `course_build_replies` table, one row per learner and course) and a part sent again replaces the old one; lectures and papers are replaced per file. A build can continue in a new chat.
3. **One list of fixes.** Each save runs every check on what has arrived: the schema; quotes on the cited pages and section ranges (the existing `checkLectureItems` and `lectureProblems`); orphans; duplicate slugs; unknown syllabus topics; unknown item IDs in duplicates, links and paper tags; links whose prerequisite comes from a later lecture; duplicate part IDs; missing exam years; and files that need skipping (a second syllabus, mark schemes, supervision sheets). All problems come back as one numbered list, each naming its file and item. The model sends only the parts named.
4. **The pipeline builds the course.** Once every part has arrived and passes, the unchanged `extractMap` runs with a client that answers each step from the saved map. Merging, link checks, cycles, paper shares, guesses and the final validation are the pipeline's own, so the map is the one the step-by-step path would build from the same answers.
5. **Text size.** If C122 is set, file text past it is left out of the recipe and named; the model reads those files with further `build_course` calls (`read`). Hosts cap tool results differently and Claude Desktop's cap is not documented, so C122 is TBD ([#864](https://github.com/Mosaic-Labs-Dev/vanilla/issues/864)). While unset, all text goes in the one reply.

The step-by-step pipeline used by the web and desktop apps, with the learner's own API key, does not change. `buildCoursePass` stays in core for now; the MCP server no longer uses it.

## Alternatives

- **Keep the replay, ask for more requests per call:** fewer calls, but the requests still depend on earlier answers, so steps cannot all go at once, and each call still repeats the request text.
- **Re-ask a stored reply that fails its checks** ([#860](https://github.com/Mosaic-Labs-Dev/vanilla/pull/860), merged into the replay): removes one failure mode, not the round trips.
- **Let the model send the final map only (items and edges):** loses the checks that run on each step's output, such as citation downgrades, merge records and paper shares.

## Consequences

- A fixture build takes 2 calls (recipe, save) instead of 9. On a real course the count is 2 plus any saves the model splits the map into and any fix rounds; it no longer grows with the number of files.
- The model holds all file text in context at once. For a large course this may approach the host's context or tool-result limits; whether it does in Claude Desktop is **unverified** until tried there (C122, #864).
- Merges are still limited to the pipeline's shortlist: a duplicate the model names that the label shortlist does not propose stays a separate item, as in the step-by-step path ([ADR-0018](0018-merge-cautiously.md)).
- The learner still does not review file choices in chat; guesses and timed papers are reviewed with `review_course` afterwards ([ADR-0151](0151-guess-missing-paper-tags.md)).

## Rollback

Register the replay `build_course` again (it is in git history) and drop `save_course`. Drafts in `course_build_replies` (`draft:` keys) can be deleted; no migration is involved.
