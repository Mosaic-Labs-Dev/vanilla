# ADR-0103: Draft a text lesson and its worded check together

- **Status:** Accepted ([#418](https://github.com/Mosaic-Labs-Dev/vanilla/issues/418), [#504](https://github.com/Mosaic-Labs-Dev/vanilla/issues/504), [#708](https://github.com/Mosaic-Labs-Dev/vanilla/issues/708), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None added. The check uses [A12](../parameters.md#a12).

## Context

For an item with no recorded lesson, the [selector](0072-selector-v1-working-choices.md)
can choose [text](0066-prior-learning-gain-per-format.md) followed by a worded
question. That question is the lesson's check. [B17](../parameters.md#b17)
estimates teaching time for [scoring](0065-teaching-and-switching-cost-time.md).
It sets no limit on how much text to generate.

## Decision

We will build a private `LessonSpec` v1 in [shared core](0064-share-everything-thin-platform-adapters.md).
Core takes the selected item and its [map](0009-map-prerequisite-web.md). It keeps
every direct incoming prerequisite, preserving alternatives by group ID, and
lists [learn-together partners](0050-extraction-pipeline.md) separately.
The lesson assumes the prerequisites. It requires the item's source quote,
file name and page numbers as evidence for the model.

Ask for the lesson text and reuse the [short-answer generator](../../packages/core/src/questions/short-answer.ts)
for the check. The embedded [free-text question](0080-question-spec.md) tests
[only the selected item](0027-generate-questions-from-chosen-items.md) and has
[one rubric part](0039-per-item-marking.md). Build both requests and validate
their replies independently of the transport ([#354](https://github.com/Mosaic-Labs-Dev/vanilla/issues/354)).
Return a lesson only when both pass.

### Review before display

Added for [#404](https://github.com/Mosaic-Labs-Dev/vanilla/issues/404). A
second model call compares the lesson text with the item's source quote and
source pointer. The map holds no page text, so the quote is the only content
checked unless the caller supplies the cited pages (below). The reviewer flags a contradiction, a different concept, or a
definition, formula, value or rule that differs from the quote. Explanation
beyond the quote is allowed when it agrees with it. These criteria are team
judgement, **unverified**.

An unsupported lesson is dropped and its review is stored per learner in
`lesson_reviews`, including passes. The stored verdicts and rejection reasons can be audited. A pass does not retain the lesson text.
There is no automatic retry: a retry count would be a new value with no
source. The check and rubric are left to the question review
([#154](https://github.com/Mosaic-Labs-Dev/vanilla/issues/154)).

To roll back, call `generateTextLesson` directly; the table can stay unused.

#### Cited pages

Added for [#597](https://github.com/Mosaic-Labs-Dev/vanilla/issues/597). The
quote is a short extract, so a lesson can contradict the rest of the cited
pages and still pass. When the caller has the cited pages' text locally, such
as from the learner's original files, it passes them as `pages` and the
reviewer also checks the lesson against them. Only pages the item cites are
accepted. Without pages, the review checks the quote alone, as above. No
size limit is set on the page text sent: any limit would be a new value, and
reviewer accuracy is still open
([#596](https://github.com/Mosaic-Labs-Dev/vanilla/issues/596)). Since
[#707](https://github.com/Mosaic-Labs-Dev/vanilla/issues/707), the text of
each uploaded page is stored when a course is built, in the learner's own
local SQLite store only (`source_page_texts`, migration 0040; ADR-0006), and
`generateCheckedTextLesson` can read the item's cited pages from it. The
choice is up for review in
[#708](https://github.com/Mosaic-Labs-Dev/vanilla/issues/708).
To roll back, stop passing `pages`.

## Alternatives considered

One model reply for the entire spec would save a call but would also ask the
model to reproduce the map and duplicate the existing question generation path.

## Consequences

Two requests can cost more time and tokens. Keep the rubric private before
an attempt ([#224](https://github.com/Mosaic-Labs-Dev/vanilla/issues/224)).
Structural validation leaves the accuracy of both drafts **unverified**.
The lesson is reviewed before display (above); review
[the question](https://github.com/Mosaic-Labs-Dev/vanilla/issues/154) too. Generation does not record that teaching occurred.

## Sources

- [#101](https://github.com/Mosaic-Labs-Dev/vanilla/issues/101) specifies the text format, version and check.
- [#418](https://github.com/Mosaic-Labs-Dev/vanilla/issues/418) records the design judgement on deriving map fields and requiring source evidence.
