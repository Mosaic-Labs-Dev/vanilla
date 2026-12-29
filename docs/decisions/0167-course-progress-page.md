# ADR-0167: Show progress through a course by what has been tested

- **Status:** Proposed
- **Date:** 2026-12-29
- **Deciders:** pending maintainer review
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None new. Uses [B11](../parameters.md#b11) and [C13](../parameters.md#c13)

## Context

The course menu lists every topic with an estimate, weakest first. It has no totals and no order a student would recognise, so it doesn't answer "how far through this module am I?".

An untested topic has only a starting guess ([ADR-0038](0038-untested-items-stay-uncertain.md)), so an average over the whole course would mostly report that guess. [ADR-0040](0040-show-share-of-items-tested.md) proposes showing the share of items tested instead.

## Decision

1. **Each course has a progress page** at `/courses/<name>/progress`, linked from the course menu.
2. **It leads with topics tested out of all topics**, as ADR-0040 proposes. A topic counts once it has a marked answer.
3. **Estimates cover tested topics only.** The average chance of a right answer and each topic's chance leave out untested topics, which read "Not tested yet".
4. **With past papers, it gives the share of expected marks on tested topics**, from the weights the selector uses ([ADR-0059](0059-topic-weights-bayesian-update.md)). Without a paper every topic weighs the same, so the line is left out.
5. **Sections follow the course's order.** A section is an item's subtopic, or its topic when it has none.
6. **The page source holds no course contents.** They come from the local API, as on the course page. The numbers are computed in the core and drawn by a shared UI module.

## Alternatives considered

- **One readiness score or predicted mark:** with most topics untested it would mostly be a guess, and no forecast has been validated ([#312](https://github.com/Mosaic-Labs-Dev/vanilla/issues/312)).
- **Counting mastered topics:** mastery labels are an extra that is off by default ([A36](../parameters.md#a36)).
- **Totals in the menu:** a long course has too many sections for it.

## Consequences

- A low share early on may discourage some students, as ADR-0040 notes. The wording is team judgement, **unverified**.
- "Tested" doesn't mean known: one wrong answer counts. The page shows the estimate beside it.
- The MCP app doesn't show this yet. The core function and the UI module are ready for it.

## Sources

- Team judgement, no source.
