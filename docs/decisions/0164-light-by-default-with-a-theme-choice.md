# ADR-0164: Light paper by default, with a theme choice

- **Status:** Proposed
- **Date:** 2026-12-28
- **Deciders:** pending maintainer review
- **Supersedes:** [ADR-0130](0130-dark-theme.md), for when dark paper is used. Its palette and grain stay.
- **Superseded by:** None
- **Parameters:** [A37](../parameters.md#a37) new, [A29](../parameters.md#a29) reworded

## Context

[ADR-0130](0130-dark-theme.md) follows the system's colour preference and offers no switch. A learner whose desktop prefers dark therefore never sees the light paper of [ADR-0100](0100-light-theme.md), and cannot change that inside either app. ADR-0130 left the look of the dark palette, a reflection of the light one, as unverified team judgement. Feedback in [#869](https://github.com/Mosaic-Labs-Dev/vanilla/issues/869) is that the paper look does not work well in dark.

## Decision

1. The web and desktop apps will open on light paper, whatever the system prefers.
2. The course menu and the desktop Settings page will offer **Light**, **Dark** and **System**. System follows the [system preference](https://www.w3.org/TR/mediaqueries-5/#prefers-color-scheme), including changes while the page is open.
3. The choice will be kept in the page's [local storage](https://html.spec.whatwg.org/multipage/webstorage.html) on that device. It is a display setting, so it does not go in the learner record. If storage is blocked, the choice lasts for the page.
4. Every host will select dark paper the same way, with `data-theme="dark"` on the root element. One shared script sets it for the web and desktop apps. MCP Apps hosts already set it, so the panel keeps following its host ([ADR-0162](0162-study-in-the-side-panel.md)).

## Alternatives considered

- **Keep following the system by default and only add a switch:** learners with a dark desktop would still meet the weaker palette first.
- **Remove dark paper:** simpler, but takes it away from learners who prefer it.
- **Redesign the dark palette:** worth considering separately. It would not give the learner a choice.
- **Store the choice in SQLite or the desktop settings file:** it would follow the data folder, but needs a route or IPC channel per host, and the page would need the value before its first paint.

## Consequences

A learner who relied on the system preference must choose System once. The choice is per device and per address, so the web and desktop apps each remember their own. A page without JavaScript stays light. The `vanilla://ui/tokens.css` MCP resource no longer reacts to the system preference by itself: its reader sets `data-theme`.

## Sources

The default is team judgement, **unverified**: no study of which theme helps learners was consulted.
