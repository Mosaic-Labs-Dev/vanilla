# ADR-0130: Follow the system preference for dark paper

- **Status:** Accepted ([#565](https://github.com/Mosaic-Labs-Dev/vanilla/issues/565), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** [ADR-0164](0164-light-by-default-with-a-theme-choice.md) (proposed), for when dark paper is used
- **Parameters:** [A29](../parameters.md#a29) proposed

## Context

[The shared theme](0100-light-theme.md) provides local ink, paper, grain and type. [#184](https://github.com/Mosaic-Labs-Dev/vanilla/issues/184) asks for the same visual language at night.

## Proposal

Keep the light defaults. When the user [prefers a dark scheme](https://www.w3.org/TR/mediaqueries-5/#prefers-color-scheme), exchange [paper and primary ink](../parameters.md#a18). Reflect the remaining colours and the grain around those endpoints. Require all three inks to meet the [normal-text contrast minimum](https://www.w3.org/TR/WCAG22/#contrast-minimum) against the solid and textured surface. Use the existing type roles on both local screens and keep reduced-motion handling unchanged. See the [asset derivation](../../packages/ui/assets/README.md) and [colour tests](../../packages/ui/test/tokens.test.ts).

## Alternatives and consequences

A separate switch could override the device but would need a preference and a way to resolve host conflicts. A flat dark surface would give up the existing texture. A second local tile increases the inline stylesheet size. A contrast test cannot evaluate the visual match, which remains team judgement, **unverified**. Host embedding remains a separate check under [#377](https://github.com/Mosaic-Labs-Dev/vanilla/issues/377).

## Withdrawal

Remove the dark override, derived tile, screen adaptations and their tests together. Restore the previous light stylesheet and withdraw A29 and this proposal. No preference or learner record to migrate.
