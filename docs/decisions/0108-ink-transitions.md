# ADR-0108: Keep ink transitions optional

- **Status:** Accepted ([#468](https://github.com/Mosaic-Labs-Dev/vanilla/issues/468), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [A26](../parameters.md#a26)

## Context

[Motion helpers](https://github.com/Mosaic-Labs-Dev/vanilla/issues/123) belong in [shared UI](0064-share-everything-thin-platform-adapters.md). In the [light theme](0100-light-theme.md), the ink can change shade as soon as the student points to a link. Keyboard focus, the next action and the content must always be available immediately.

## Proposal

Use opt-in CSS classes for ink and border colour. Apply final styles independently. Enable transitions only under `prefers-reduced-motion: no-preference`. Keep reduced motion and unknown media support static. Never wait for animation events.

The [shared stylesheet](../../packages/ui/assets/tokens.css) ships to both hosts through the existing light theme paths. The ink helper affects text colour and the rule helper affects border colour. Neither moves content. Keep the ordinary link target, label and focus outline in place. With no preference set, the browser can interpolate the ink as a student focuses the development page link. If the preference changes, the final colour should be immediate.

## Alternatives

A fully static theme is the simplest fallback. It would give up the requested optional feedback. Per-screen transitions would duplicate the preference checks. A global animation reset could change unrelated host content. Scope these rules to the shared classes and review new components and third-party widgets separately.

## Evidence and limits

- [W3C technique C39](https://www.w3.org/WAI/WCAG22/Techniques/css/C39) describes the reduced-motion media feature. Use a positive opt-in query so browsers without support also get static styles.
- [IBM Carbon fast-01](https://github.com/carbon-design-system/carbon/blob/c7999bc3aef6181325a117f1c84b63fcdc239e69/packages/motion/tokens/motion.tokens.json#L4-L10) defines a 70 ms micro-interaction for controls. A26 copies this exact design token for consistency. Its suitability for this theme is a design judgement pending review. There is no claim about learning or response time.

## Withdrawal

Remove the declarations and opt-in classes in a reviewed change. Keep the final colours and native keyboard behaviour, update the [checks](../../packages/ui/README.md#optional-ink-transitions) and retire A26. The static theme, MCP resource and learner records remain intact.
