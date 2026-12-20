# ADR-0050: How extraction turns a folder of course files into the map

- **Status:** Accepted ([#294](https://github.com/Mosaic-Labs-Dev/vanilla/issues/294), 2026-12-20)
- **Date:** 2026-12-15
- **Deciders:** vishnu72-dev
- **Supersedes:** Part of [ADR-0009](0009-map-prerequisite-web.md): typing items at extraction, and breaking cycles by dropping the weakest edge. Changes register value [C9](../parameters.md#c9).
- **Superseded by:** None
- **Parameters:** [C7](../parameters.md#c7), [C8](../parameters.md#c8), [C9](../parameters.md#c9) (changed), [C20](../parameters.md#c20), [C30](../parameters.md#c30), and new rows [A5](../parameters.md#a5), [A6](../parameters.md#a6), [C34](../parameters.md#c34), [C35](../parameters.md#c35), [C36](../parameters.md#c36)

## Context

[ADR-0009](0009-map-prerequisite-web.md) says what the map is: testable items, direct prerequisite links, and questions tagged to items. Related ADRs settle parts of how it is built:

- extraction runs on the student's own model ([ADR-0016](0016-extraction-on-students-own-model.md));
- inferred links are the default ([ADR-0017](0017-inferred-links-default-stated-links-boosted.md));
- merges are cautious ([ADR-0018](0018-merge-cautiously.md)) and use an embeddings shortlist ([ADR-0026](0026-embeddings-shortlist-then-llm-judge.md));
- a missing syllabus or missing past papers are searched for online ([ADR-0023](0023-find-missing-syllabus-online.md), [ADR-0028](0028-search-for-missing-past-papers.md));
- past papers can be saved for timed conditions ([ADR-0044](0044-reserve-past-papers-use-isomorphs.md)).

Nothing yet says how these fit together, in what order, or what the student sees. Students will not sort their files, so extraction starts from **one unsorted folder**. Extraction is the first thing to build (#4), so the steps need agreeing first.

## Decision (proposed)

Extraction runs in the steps below. **The student never sees the map and never hand-checks anything.** They see one confirmation screen (step 0), plus a plain message when something fails, such as an unreadable file or a missing syllabus.

### Step 0: sort the files

- The student drops everything into one folder. The model **classifies each file** as lecture, supervision, past paper, **mark scheme or answers**, syllabus or other. It also reads off details such as the **year** of a past paper ([ADR-0021](0021-item-weight-sources-year-aware.md)) and the **lecture number**.
- A **confirmation screen** shows one row per file, with dropdowns to fix the type and details.
  - It **flags files the model is unsure about** ([C34](../parameters.md#c34)).
  - It **flags gaps**, for example "no syllabus" or "lecture 6 missing".
- For each new paper, ask **“Save for timed conditions”** or **“Allow direct practice”** on this screen. Neither is preselected ([C30](../parameters.md#c30)). Ask for missing years. An uploaded paper whose year stays unknown gets the same choice. Keep earlier choices on later uploads.
- Only publish a paper once the student chooses. Withhold undecided papers and their answers. This adds time to confirmation ([ADR-0044](0044-reserve-past-papers-use-isomorphs.md), [evidence](../research/405-paper-reservation.md), [review #431](https://github.com/Mosaic-Labs-Dev/vanilla/issues/431)).
- **Year** suggests a match for answers or a mark scheme. Verify the paper and form before using the link to split marks in step 6. Missing or shared years alone cannot establish a match. Withhold unresolved answers from practice.
- **In testing, score classification first.** Every later step depends on it.
- **Why a mark-scheme type:** the first run on the test course sorted four "study aid" files, which are abridged answers to the 2022 to 2025 papers, as "other". There was no type for them, though step 6 needs mark schemes (#29, decided by V on 2026-12-15).

### Step 1: the syllabus

The syllabus sets the **topic outline** and the **scope** (what can be examined).

1. If the student uploaded a syllabus, use it.
2. If not, search online and have the student confirm it ([ADR-0023](0023-find-missing-syllabus-online.md)).
3. If that fails too, **build the syllabus from the bottom up**. Each **lecture starts as one topic**, and the LLM may join neighbouring lectures that teach one topic, using the links between them as evidence. Within a lecture, items are clustered into **sections** with Louvain community detection ([C67](../parameters.md#c67); [Blondel et al. 2008](https://doi.org/10.1088/1742-5468/2008/10/P10008)), using their links, their subtopics and their order in the lecture. The extraction's subtopics sit below the sections. The LLM only names things. The student confirms the result, and it is marked **"inferred"**. Why lectures first: on labour economics, clustering items without lecture structure gave 25 groups for its 4 real topics, one per lecture (decided by V on 2026-12-15). Past-paper coverage can refine it once step 6 exists.

An inferred syllabus is weaker at spotting topics that have been **dropped** from the course, because old past papers still cover them. The syllabus gate on item weight ([A4](../parameters.md#a4)) is less reliable as a result.

### Step 2: lectures to items

- **Chunk each lecture** into sections, each with a pointer back to its place in the source file ([C35](../parameters.md#c35)).
- From each chunk, **extract items**. Each item has a **source quote** and **one example question** that tests only that item, as [ADR-0009](0009-map-prerequisite-web.md) already requires.
- **Items are atomic:** one idea that one short question can test on its own. If several different questions could be asked about it, it is a **subtopic**, and is split into items. Items are grouped under subtopics, then sections. V judged that an idea like "the discrimination coefficient", which several different exam questions test, is a subtopic, not an item (decided by V on 2026-12-15, after reviewing the first run on the test course). Grouping items back together, where that helps, is left to question selection.
- **Items are not given a type** (fact, method or application) at extraction. This replaces that part of ADR-0009. The selector picks the question format from the situation ([ADR-0008](0008-architecture-map-loop-calendar.md)), so a fixed type adds nothing and is one more thing to get wrong.
- **Slides with diagrams** are read as images by the model. Text extraction alone loses the diagram.

**Checks in the product, on every run:**

- **Grounding:** every item cites a source quote, and code checks the quote appears in the source.
- **Coverage, both ways:**
  - every lecture section produces at least one item ([A5](../parameters.md#a5));
  - every past-paper part maps to at least one item (step 6, [A6](../parameters.md#a6)).

  Gaps are flagged for re-extraction, never silently kept.
- **The split rule:** for each item A that another item B depends on, ask "does B need *all* of A?" If not, split A ([ADR-0009](0009-map-prerequisite-web.md)'s granularity rule).

**Checks in testing only:**

- **Stability:** run extraction twice on the same files and compare the items.
- **Hand-check:** a maintainer checks a sample of items and links by hand.

**Items are never split automatically from answer data.** A student failing part of an item looks the same as a student forgetting it, so answer data can't tell us an item is too coarse.

### Step 3: merge into the existing map

New items are merged into the map, never re-extracted from scratch, so IDs stay stable ([ADR-0008](0008-architecture-map-loop-calendar.md)):

1. **Embeddings shortlist** candidate matches ([C8](../parameters.md#c8), [ADR-0026](0026-embeddings-shortlist-then-llm-judge.md)).
2. **The LLM judges** each pair as same, similar or different.
3. Only "same" merges ([C20](../parameters.md#c20)). Merges are **cautious, logged and reversible** ([ADR-0018](0018-merge-cautiously.md)).

Before the embeddings, a **free first pass** makes no API calls. Items with exactly the same label merge. Labels sharing enough words ([C48](../parameters.md#c48)) join the candidates for the LLM judge. Labels that differ only in a number never match. Lectures are merged in course order, so the earliest copy keeps its ID. The log keeps each merged item, so a merge can be undone. Re-runs skip lectures whose content hasn't changed, and the map file is never overwritten with a smaller one. These follow [graphify](https://github.com/Graphify-Labs/graphify)'s deduplication and update guards (decided by V on 2026-12-15).

### Step 4: prerequisite links

The LLM proposes direct prerequisite links. Each carries a **confidence** and is tagged as **stated** or **inferred** ([ADR-0017](0017-inferred-links-default-stated-links-boosted.md)).

- **Confidence comes from a fixed scale** of five levels ([C47](../parameters.md#c47)), not any number from 0 to 1. On the first run on the test course, every link scored between 0.77 and 1, so confidence couldn't separate links. Graphify reports the same collapse and uses a fixed scale: [Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify), extraction spec.
- **Links the model is unsure about are kept and flagged "ambiguous"** instead of being left out. They go first in the hand-check list (decided by V on 2026-12-15).

### Step 5: validate links in code

Code checks the schema and removes indirect links ([A3](../parameters.md#a3)). **Cycles are resolved this way, instead of by dropping the weakest edge** (this replaces that part of ADR-0009):

- If **each item has a basic part the other needs**, split both into a **basic** and an **advanced** version. Basic A and basic B come first. Advanced A then needs basic B, and advanced B needs basic A, so there is no cycle.
- Otherwise, mark the items as **"learn together"**:
  - they stay separate items, tracked separately;
  - there is no order between them;
  - they are introduced side by side.
- **Never merge or drop items to break a cycle.**
- **Log every resolution**, so it can be hand-checked in testing.

There are still no prerequisite cycles in the map ([A2](../parameters.md#a2)). "Learn together" is a separate relation, not a prerequisite.

### Step 6: past papers and supervision sheets

- **Split each paper into questions and parts**, with the marks for each part. Each question's share of the paper comes from the rubric (for example "answer four, equally weighted"), and printed part marks split it. Where parts carry no marks, as on the labour economics papers, they share the question equally ([C68](../parameters.md#c68)). Sections with a choice ("answer two of three") are recorded, for weighting later.
- **Tag each part** with the items it needs:
  - there is **no cap** on the number of items per part (this changes [C9](../parameters.md#c9));
  - the **primary** items, the ones the part is mainly testing, are marked as such.
- **Give a part's marks to its primary items.** Follow the mark scheme if there is one; otherwise split the marks equally across the primary items ([C36](../parameters.md#c36)). The other tagged items get no marks directly. They earn value as prerequisites, through the marks they help unlock (proposed in [PR 20](https://github.com/Mosaic-Labs-Dev/vanilla/pull/20)), so counting them here as well would count them twice.
- Ideas needed across many questions **accumulate weight** from all of them ([ADR-0021](0021-item-weight-sources-year-aware.md)).
- **Parts that map to no item are flagged.** This is the coverage check from step 2.
- Papers **saved for timed conditions** keep their tags and weights. Withhold their questions and linked answers from practice and style examples ([ADR-0044](0044-reserve-past-papers-use-isomorphs.md)).

### Step 7: outputs

- **For the product:** the map, as stored in the data store, and the confirmation screen from step 0.
- **For developers and testing only:**
  - the map as a readable file;
  - a **review list** for hand-checking: flagged files, flagged gaps, unmapped parts, merge decisions and cycle resolutions.

## Testing and build order

Decided on 2026-12-15:

- **Where extraction runs in testing:** through the API in the web app, with a developer's key. This is faster to iterate on. The product still runs extraction on the student's own model ([ADR-0016](0016-extraction-on-students-own-model.md)).
- **Batch, then lecture by lecture.** Test both modes:
  1. First, process every file at once.
  2. Then feed lectures one at a time, which tests merging (step 3).

  Students are likely to follow the same order: they upload what they have, then add each new lecture as the term goes on.
- **Build order:**
  1. **File classification** and the confirmation screen's data (step 0). Test it first, against a hand sorting of the test course.
  2. **The syllabus**, or an inferred one (step 1).
  3. **Lectures to items** (step 2), with the grounding and coverage checks, on a few lectures. Hand-check the items.
  4. **Prerequisite links and validation in code** (steps 4 and 5), including the cycle rule.
  5. **Past papers** (step 6): splitting into questions, tagging and weights.
  6. **Merging lecture by lecture** (step 3).

## Open questions

None.

## Alternatives considered

- **Ask the student to sort files into folders:** less for the model to get wrong, but students won't do it reliably, and the confirmation screen catches most mistakes in one step.
- **Type items at extraction (ADR-0009):** gives the selector a hint, but the right question format depends on the student's state, not the item.
- **Break cycles by dropping the weakest edge (ADR-0009):** simple, but it throws away a real dependency and imposes an arbitrary order. Mutual dependence usually means the items are too coarse, or are learned together.
- **Cap tags at 1 to 3 per question (C9):** keeps marks concentrated, but real exam parts often need more items, and a cap would drop real dependencies. Marking primary items keeps the focus without losing them.
- **Split a part's marks equally across all its tagged items:** simple, but it spreads marks thinly over supporting items that already earn value as prerequisites, and hides the skill the part is mainly testing.
- **Give primary items a bigger share, such as 2 to 1:** keeps some direct weight on supporting items, but the ratio would be a new guess with nothing behind it.
- **Split items from answer data:** would adapt the map to the student, but forgetting confounds the signal (step 2).
- **Let students edit the map:** already rejected in [ADR-0020](0020-no-student-map-editing.md).

## Consequences

- **The confirmation screen is the only place students touch extraction,** so it must be quick to get through.
- **Classification accuracy is a new thing to measure,** and comes first in testing.
- **Changes to the core data model** if this is accepted (#4):
  - remove the required item `kind`;
  - add a "learn together" relation between items;
  - add a source pointer per item;
  - add a primary flag and a mark share per tag.
- **Needs the student's model to read images,** for slides with diagrams. Check this works in Claude and ChatGPT ([ADR-0036](0036-target-platforms.md)).
- **An inferred syllabus is weaker at spotting dropped topics,** so weights may favour topics no longer examined. Marking it "inferred" lets us measure this.
- **Only primary items carry a part's marks,** so uncapped tags don't spread marks thinly. The primary flag now matters more: an item wrongly left unflagged gets no direct marks. Hand-check the flags in testing.
- **Depends on prerequisites carrying value** ([PR 20](https://github.com/Mosaic-Labs-Dev/vanilla/pull/20)). If that is not accepted, revisit this split, because supporting items would then get no value from past papers at all.

## Register changes

Added to the [parameter register](../parameters.md) in the same PR: A5 and A6 (coverage rules), C34 (classification flag threshold), C35 (lecture chunk size) and C36 (marks split across primary items). C9 is changed to no cap, with primary items marked.

## Sources

- Yang, Yang et al. (2024). Graphusion. https://arxiv.org/abs/2407.10794 (LLMs are better at listing concepts than linking them, so links get the strictest checks)
- Tamboli, Maddala et al. (2026). Curriculum Brain. https://arxiv.org/abs/2610.05860 (agent loops produce mutual-prerequisite pairs, so cycles must be handled in code)
- The file sorting, cycle rule, uncapped tagging and coverage checks: team judgement from a design walkthrough on 2026-12-15, no source.
- Giving a part's marks to its primary items only ([C36](../parameters.md#c36)): team judgement from 2026-12-15, no source. **Unverified**: we found no study of how to split marks across the skills a question tests. The reason is internal to this design, to avoid counting supporting items twice once prerequisites carry value (proposed as ADR-0052 in [PR 20](https://github.com/Mosaic-Labs-Dev/vanilla/pull/20)).
