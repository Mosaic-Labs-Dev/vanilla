# ADR-0124: Key the content cache by items, format, origin and a generator digest

- **Status:** Accepted ([#580](https://github.com/Mosaic-Labs-Dev/vanilla/issues/580), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** vishnu72-dev
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None

## Context

#150 keeps generated questions and lessons per learner so the student's model doesn't pay to generate them twice ([ADR-0016](0016-extraction-on-students-own-model.md)). The issue fixes the key's parts (learner, sorted distinct item IDs per [ADR-0027](0027-generate-questions-from-chosen-items.md), format, origin per [ADR-0044](0044-reserve-past-papers-use-isomorphs.md), generator version) and asks the change to say how the generator version is computed and whether item content and target difficulty are part of it. Whether shown content may be shown again is researched in [#430](https://github.com/Mosaic-Labs-Dev/vanilla/issues/430) and awaits human review in [#447](https://github.com/Mosaic-Labs-Dev/vanilla/issues/447).

## Decision

We will (proposed):

- Compute the generator version as a SHA-256 digest of the exact instructions sent to the model, the spec schema version, the student's model ID and **the item content as sent to the model**. If extraction revises an item's wording under the same ID, entries generated from the old wording stop matching.
- Leave **target difficulty out** of the key. Each entry stores its own C4 estimate ([ADR-0093](0093-question-irt-inputs.md)), returned with every hit. `list` returns all unshown entries for a key, so the selector can choose one by difficulty before showing it. Putting it in the key would turn every small change in the requested difficulty into a miss and a new paid generation.
- Store the full spec, answer key included, in one row. The display read copies only the fields a learner may see, so the rubric, the correct option and any answer-key field added later stay out ([ADR-0080](0080-question-spec.md)); a separate read returns the key for the marker.
- Showing an entry records a new question row with a new ID (for a lesson, its worded check, [ADR-0103](0103-text-lesson.md)) and marks the entry shown in the same transaction. A shown entry is never served again. An entry stays until its learner is deleted; there is no eviction, expiry or size limit, so no value is needed.

## Alternatives considered

- **A hand-maintained version string:** simpler to read, but easy to forget to bump when the instructions change, which would serve stale content.
- **Target difficulty in the key:** guarantees the requested difficulty, at the cost of misses on near-identical requests. Not picked; the stored estimate serves the same purpose without forcing a new generation.
- **Item IDs only, no item content:** fewer misses, but content written for an item's old wording could be served after the item changes.
- **Check novelty by displayed text across entries** (the stricter rule proposed in #430): left to #447. This change only stops the same entry from being served twice.

## Consequences

- Callers must pass the same instructions, model ID and item content they send to the model, or the cache never hits. A digest is opaque, so a debugging view has to show its inputs separately.
- Two `prepare` calls for the same key that overlap while generating both call the model and both store an entry; [#604](https://github.com/Mosaic-Labs-Dev/vanilla/issues/604) tracks whether to prevent that.
- An MCP host may not tell the server which chat model it runs, which the generator version expects. What to pass then is open under [#580](https://github.com/Mosaic-Labs-Dev/vanilla/issues/580).
- Learner export is not implemented in the store yet; [#590](https://github.com/Mosaic-Labs-Dev/vanilla/issues/590) builds it and must include `content_cache` rows.
- Rollback: the table is new and nothing else reads it. Withdraw the code through a reviewed PR and add a migration that drops `content_cache`; merged migrations stay as they are.

## Sources

- Issue #150 and its red-team table for the key parts and the tests.
- [Research note for #430](../research/430-repeat-identical-questions.md) for not serving shown content again.
- Including item content and leaving out target difficulty is team judgement, no source.
