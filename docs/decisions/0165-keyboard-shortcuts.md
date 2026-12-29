# ADR-0165: Keyboard shortcuts in the web and desktop apps

- **Status:** Proposed
- **Date:** 2026-12-29
- **Deciders:** pending maintainer review
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None

## Context

Every control can be reached with Tab ([accessibility checklist](../design/accessibility.md)), but studying by keyboard is slow. Enter submits an answer and then does nothing on the mark, so each question needs Tab to reach **Next**. Explain, the menu and the course list have no quick route. The answer field has the focus for most of a session, so a plain letter can't be a shortcut there.

## Decision

1. **Enter carries the study loop.** With no control focused, Enter does what the main button does. While a question waits, it goes to the answer field instead, so it never submits an answer from outside the field. A held Enter is ignored.
2. **Alt and a letter reaches the other actions**, including from the answer field: A answer, E Explain and Move on, S skip the check, P switch practice mode, M menu, U sound, C courses, N add a course, R reopen a changed course, G course progress, B back from Settings or progress. On macOS, Option types characters, so these work only outside text boxes.
3. **Alt+K lists the shortcuts** on every page, and the course menu and course list have a button for it.
4. **The markup declares the keys.** One shared script reads `data-key` attributes, so the list, `aria-keyshortcuts` and the behaviour come from the same place. A shortcut clicks the visible control and does nothing when it is hidden or disabled.
5. Closing the menu returns the focus to where it was. Up and Down move through the course list.
6. The desktop menu gives its pages Ctrl or Cmd with 1, 2, 3 and comma.

The MCP panel is out of scope. It runs inside a host that has shortcuts of its own.

## Alternatives considered

- **Single letters:** they can't work while an answer is being typed, and [WCAG 2.1.4](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html) would require a way to turn off or remap them.
- **Ctrl and a letter:** collides with editing keys and with browser commands a page can't take over, such as Ctrl+N and Ctrl+T.
- **The `accesskey` attribute:** the modifier keys differ between browsers ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/accesskey)), so the app couldn't list them reliably.

## Consequences

Some Alt and letter pairs open browser menus or belong to a desktop environment or screen reader. The page takes a pair only while it has a control for it. The letters are fixed. The choice of letters is team judgement, **unverified**: no learners were asked.
