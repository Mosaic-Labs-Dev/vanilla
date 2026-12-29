# Accessibility

Every shared screen targets [WCAG 2.2](https://www.w3.org/TR/WCAG22/) Level AA. The thresholds, such as contrast ratios and target sizes, come from the standard, so none is set here.

## What CI checks

`npm test` runs these on every pull request:

- **Rules axe-core can test without layout.** [axe-core](https://github.com/dequelabs/axe-core) runs with the WCAG 2.0, 2.1 and 2.2 A and AA rule tags against rendered HTML in jsdom. This covers names for images, buttons and form fields, document language and title, ARIA use and duplicate IDs. Tests:
  - `packages/ui/test/accessibility.test.ts`: shared maths output in prose and on its own line.
  - `packages/web/test/accessibility.test.ts`: the development status and design pages.
- **Colour contrast and target size.** jsdom has no layout, so axe's `color-contrast` and `target-size` rules are turned off: in jsdom they can't measure anything, and `target-size` would pass every target. Target size is in the manual checklist. For text contrast, `packages/ui/test/tokens.test.ts` checks every ink against the light paper and the darkest grain ([A23](../parameters.md#a23)).

Add each new shared screen to one of these tests when it lands. Automated rules find only part of WCAG failures. In the tool vendor's own study of over 2,000 audits covering more than 13,000 first-time page assessments, automated tests fully covered 57% of issues by volume ([Deque](https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/), a company press release). Each screen therefore also needs the manual checks below before release.

## Manual checklist

Run these by hand for each new or changed screen, in both the standalone app and the MCP app widget.

- **Keyboard only.** Every control can be reached and used with Tab, Shift+Tab, Enter, Space and the arrow keys. Shortcuts ([ADR-0165](../decisions/0165-keyboard-shortcuts.md)) are declared with `data-key` in the markup and listed by Alt+K. Nothing traps focus, and the order follows the reading order (2.1.1, 2.1.2, 2.4.3).
- **Focus visible.** The focused control always shows a visible indicator that isn't hidden behind other content (2.4.7, 2.4.11).
- **Screen reader.** With NVDA on Windows or VoiceOver on macOS, the question, answer field, feedback and any maths are read in a sensible order with clear names. A change after an answer (marked, feedback shown) is announced (1.3.1, 4.1.2, 4.1.3).
- **Maths.** Maths in MathML is read by the screen reader. Any fallback text says the same thing (1.1.1).
- **Zoom and reflow.** At 200% zoom, and at a 320 CSS px wide viewport, text stays readable without scrolling in two directions, except wide equations, which scroll on their own (1.4.4, 1.4.10).
- **Contrast the tokens don't cover.** Input borders, focus indicators and the visual states of controls, such as checked or selected, reach 3:1 against the colours next to them. Disabled controls are exempt (1.4.11). Any text colour not taken from the tokens reaches 4.5:1, or 3:1 for large text (1.4.3).
- **Target size.** Pointer targets are at least 24 by 24 CSS px, or have enough space around them (2.5.8).
- **Motion.** With reduced motion turned on, nothing animates ([A26](../parameters.md#a26)). This goes beyond AA: 2.3.3 is Level AAA.
- **Dictation and photo answers.** Each input has a typed alternative (#180).
