# ADR-0025: Propagation fades over 1 to 2 hops

- **Status:** Accepted ([#449](https://github.com/Mosaic-Labs-Dev/vanilla/issues/449), 2026-12-20)
- **Date:** 2026-12-15
- **Deciders:** vishnu72-dev
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [C21](../parameters.md#c21)

## Context

[ADR-0024](0024-local-background-propagation.md) limits updates to nearby items. We need to say how near.

## Decision (proposed)

An answer's effect **fades with each hop** along the map and stops after **1 to 2 hops** ([C21](../parameters.md#c21)).

### How to test propagation

Compare one and two hops with a topic-only control and a learner-wide starting shift. Test duplicate paths separately. Let a source move an untested mean at most once per comparison. Keep its target’s uncertainty intact and exclude already tested targets under [ADR-0038](0038-untested-items-stay-uncertain.md). No particular fade or distance is selected here.

The [sharing study](../research/306-ability-sharing.md) found better forecasts even with independent skills when the starting mean was wrong. Use held-out first answers and exam marks per minute, including a check that averages the possible paper forms. Leave B2, C1 and C21 unresolved until the comparison transfers to representative maps. The accepted topic and locality requirements remain in effect.

## Alternatives considered

- **Direct neighbours only:** simplest, but misses chains.
- **No hop limit, fading only:** can still touch much of the graph.

## Consequences

- The fade rate is a guess and interacts with prerequisite strength ([C1](../parameters.md#c1)).

## Sources

- Team judgement for the proposed distance. [Graph audit](../research/350-ability-correlation.md) and [sharing experiment](../research/306-ability-sharing.md) for the evaluation design and its limits.
