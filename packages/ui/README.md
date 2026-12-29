# @vanilla/ui

Shared presentation for Vanilla, following [ADR-0064](../../docs/decisions/0064-share-everything-thin-platform-adapters.md).
The default entry point stays host-independent. Its `statusSummary` takes counts for
map items, links, queued questions and tunables. The development page and MCP status
tool show the same text.

## Course sound

Music is on when a course opens, and the switch shows briefly
([ADR-0166](../../docs/decisions/0166-course-music-and-its-switch.md)).
The [sound switch](assets/course.html) keeps the accessible name **Sound**.
Its visible text and `aria-checked` reflect actual playback, including when the
browser blocks audio. This follows the [W3C switch pattern](https://github.com/w3c/aria-practices/blob/58ad8278dcda846ba4c47781a0886cab6392ddad/content/patterns/switch/switch-pattern.html#L37).

## Empty, working and error states

`stateText` and `stateHtml` render the three shared states for both apps
([#182](https://github.com/Mosaic-Labs-Dev/vanilla/issues/182)):

- `{ kind: "empty" }`: no course yet, pointing to the upload.
- `{ kind: "working", step }`: work in progress, announced politely (`role="status"`). The fragment does not set
  `aria-busy`, since a busy region may not be announced; a host can set it on a region it is rebuilding.
- `{ kind: "error", reason, retry? }`: a fixed message per reason (`model`, `storage`, `files`,
  `connection`), announced at once (`role="alert"`). There is no field for a raw error, because
  provider and storage errors can echo request details such as the student's key. A retry button
  carries `data-action="retry"` for the host to handle.

Use the HTML only in element content. It has classes (`vanilla-state`, `vanilla-state-<kind>`,
`vanilla-state-title`, `vanilla-state-detail`) and no inline style, so it takes the host's tokens.
Nothing animates, so the states look the same with reduced motion.

## Lessons and worked examples

`lessonHtml` and `lessonText` render a short text lesson or a worked example step
by step ([#181](https://github.com/Mosaic-Labs-Dev/vanilla/issues/181)). A worked
example takes its steps in order, each `shown` (with its text) or `faded` (with an
optional hint). The screen decides nothing about which steps fade; that comes from
the caller ([#99](https://github.com/Mosaic-Labs-Dev/vanilla/issues/99),
[#403](https://github.com/Mosaic-Labs-Dev/vanilla/issues/403)). A faded step has no
text field in its type, so its answer is never in the page. Each faded step gets a
labelled text field (`data-step`) and a `data-action="reveal-step"` button for the
host to handle. Lesson text is plain prose: blank lines separate paragraphs.
## Upload review

`renderReview(rows, event)` in [review.mjs](assets/review.mjs) renders the upload's
review step for either app ([#121](https://github.com/Mosaic-Labs-Dev/vanilla/issues/121)):
how each file was sorted, with corrections to type, exam year and lecture number,
and a separate timed-revision choice for each past paper
([ADR-0044](../../docs/decisions/0044-reserve-past-papers-use-isomorphs.md)). Neither
choice is preselected ([C30](../../docs/parameters.md#c30)); an unanswered paper stays
out of practice. A `{ guesses, items }` event lists the past-paper parts the model
could only guess a topic for, each starting on its guess, with "No item fits" as a
choice ([ADR-0151](../../docs/decisions/0151-guess-missing-paper-tags.md)). It returns `{ title, read }`; the host shows the title, sends
`read()` back to extraction and handles files, progress and cancelling.

## Answer area

`mountAnswerInput(root, options)` in [study.mjs](assets/study.mjs) is the standalone
app's answer area ([#180](https://github.com/Mosaic-Labs-Dev/vanilla/issues/180)).
In the MCP app the student answers through the host's chat box (#129), so it is not
used there. It takes typed text (Enter submits, Shift+Enter adds a line, Enter while
composing is ignored) and an optional photo of working that the student can inspect,
replace or remove. `onSubmit({ text, photo })` receives the trimmed text and the photo
as a `File`, or `null`. The module never uploads, stores or sends the photo: where it
goes is the host's decision. Pass `labelledBy` with the prompt's ID, and
`photo: false` to hide the photo button.

Dictation uses the browser's built-in speech recognition where it exists
([ADR-0150](../../docs/decisions/0150-browser-dictation.md)). The microphone button
appears only where the browser has `SpeechRecognition`, and a line under the answer
area says the browser's speech service may send audio to its maker. A tap starts
listening; words go in at the caret for the student to correct. `addDictation(field)`
adds the same button to any text field, and `dictation: false` turns it off.

## Maths

Import the renderer and its small [stylesheet](assets/maths.css) in the screen bundle.
Pass one expression without dollar signs or surrounding prose. Use the original
LaTeX (`mathField.value` for [#98](https://github.com/Mosaic-Labs-Dev/vanilla/issues/98)).
MathJSON belongs to marking. Keep the source for editing and text-only clients.

```ts
import { renderMaths } from "@vanilla/ui/maths";
import "@vanilla/ui/maths.css";

const fraction = String.raw`\frac{1}{2}`;
const sentence = `Take ${renderMaths(fraction, "inline")} of the remaining distance.`;
const equation = renderMaths(fraction, "display");
```

Use the returned HTML **only in element content**. Insert the inline span in
prose and the display block between paragraphs. Escape variable prose separately.
The parser refuses commands requesting links, images or HTML attributes.
The MathLive shortcuts `\differentialD`, `\exponentialE` and `\imaginaryI`
produce upright letters. Malformed expressions and unsupported commands appear
as literal text. The same fallback preserves meaning for variants such as
`\mathbb{R}` and `\mathbf{x}`, enclosures such as `\cancel` and `\boxed`,
ruled arrays and `\rule` blanks that could otherwise disappear.
Keep the parser’s macro expansion guard. For long or complex material the host
still needs to manage rendering cost.

Native MathML uses the browser’s maths fonts and spacing. The stylesheet keeps
the host’s ink, scrolls wide display equations locally and aligns the two columns
of `\begin{aligned}x^2+2x+1&=(x+1)^2\\x&=1\end{aligned}`.
It needs no KaTeX stylesheet or web fonts. When distributing a browser bundle
include the [KaTeX MIT notice](https://github.com/KaTeX/KaTeX/blob/8000fbd4e29cca2c0cb1e88b745af3ed2f436b66/LICENSE).

For a visual check, place the sentence and equation above between paragraphs
using the light theme. Compare the text baseline on both sides, the centred
display fraction and the equals signs in the two-row example. Try with web
fonts blocked. The [offline check](https://github.com/Mosaic-Labs-Dev/vanilla/pull/421)
used the fraction returned by MathLive 0.111.4 in Chromium 156. This checks one
example, with other dialects and target screen readers still to verify.

From the repository root, generate the [browser regression check](test/maths-browser.mjs)
with `node --conditions=development packages/ui/test/maths-browser.mjs > /tmp/maths.html`.
Open the file offline in Chromium in both colour schemes. It reports **PASS** after checking inherited ink, stacked
fractions, vertical overflow, both sides of the equality column, horizontal
scrolling and visible source fallbacks. See [proposed ADR-0104](../../docs/decisions/0104-shared-maths.md).

## Light theme

The shared stylesheet starts with light paper. The [dark theme](#dark-theme)
uses the same property names and applies when the root element has `data-theme="dark"`.

Run `npm run dev:web` and visit [the token preview](http://localhost:3000/design).
The [stylesheet](assets/tokens.css) defines seven custom properties. Import
`@vanilla/ui/tokens.css` in a CSS build that packages relative assets. Use
`inlineTokenCss()` from `@vanilla/ui/inline` in Node to get the same stylesheet
with font notices, local OpenType faces and paper grain embedded. This helper reads
only the package assets on first use. Restart the dev server after editing them.

```css
body {
  background: var(--paper) var(--grain);
  color: var(--ink);
  font-family: var(--font-interface);
}
h1 {
  font-family: var(--font-heading);
  font-weight: normal;
}
```

Both roles use Latin Modern Roman. Use `<em>` for italic and `<strong>` for bold.
Inherit the page font on native controls, including `input::file-selector-button`.
The [web app](../web/src/page-theme.ts) uses `"Latin Modern Mono", monospace`
for raw diagnostics and code. The shared CSS embeds the face and leaves
selection to the host. Keep native MathML fonts available for operators and
stretchy symbols.
 Use `--ink-soft` or `--ink-muted` at full
opacity for secondary text. If images or fonts are blocked, the paper colour and
system font stacks remain. The [sampling and licence notes](assets/README.md)
cover the assets.

MCP clients can request `vanilla://ui/tokens.css` through `resources/read`.
This static resource has no student data and no tool references. Rendering in
a [widget](https://github.com/Mosaic-Labs-Dev/vanilla/issues/129) remains open. The
[desktop app](../desktop/README.md) exists but doesn't apply the tokens yet
([#87](https://github.com/Mosaic-Labs-Dev/vanilla/issues/87)).
See [proposed ADR-0100](../../docs/decisions/0100-light-theme.md).

## Standalone expression input

Load `@vanilla/ui/expression` only on the browser screen that needs it.
Serve the files in MathLive's `fonts/` at the same origin's `/fonts/`.
The field uses that directory and disables sounds for all MathLive instances on the page.

```ts
import { createExpressionInput } from "@vanilla/ui/expression";

const { field, read } = createExpressionInput("Your answer");
form.append(field);
// On submit, call read() and let the student edit again if it throws.
```

A successful read returns the field's current LaTeX and raw MathJSON.
Use `parseExpressionAnswer` from `@vanilla/core/expression` for literal chat LaTeX.
Write percentages as `50\%` and decimals as `1.5`. The parser rejects unescaped
`%` and common braced decimal commas such as `1{,}5` and `1\relax{,}5`.
These checks do not cover arbitrary TeX macros.
Keep the original message if conversion fails. The input accepts no marking key.
See [proposed ADR-0107](../../docs/decisions/0107-expression-input.md).

The Node tests cover conversion and field errors. To test the custom element and
keyboard in Chromium, run this local smoke test from the repository root after
`npm ci` (esbuild comes with the development tools).

```sh
site=$(mktemp -d)
ln -s "$PWD/node_modules/mathlive/fonts" "$site/fonts"
node_modules/.bin/esbuild packages/ui/test/expression.browser.mjs --bundle --conditions=development --platform=browser --format=esm --outfile="$site/field.js"
printf '%s\n' '<script type="module" src="/field.js"></script>' > "$site/index.html"
python3 -m http.server --bind 127.0.0.1 --directory "$site"
```

Open the local page. Expect “Passed” after the label, fraction, placeholder and edit
checks. Select all inside the field and type `6/`. Expect “Incomplete”. Type `4`.
The result must contain `["Divide",6,4]`. The smoke page shows the current value
for inspection. In an app, convert on submission.

## Build and test

Run `npm ci` at the repository root to link the workspace. Run `npm run build -w @vanilla/ui`
to compile the package and `npm test -- packages/ui/test` to test it.

## Dark theme

When the root element has `data-theme="dark"`, the shared stylesheet changes the paper, grain and three inks.
The [`color-scheme` property](https://www.w3.org/TR/css-color-adjust-1/#color-scheme-prop)
lets native controls follow the page. The [dark palette](assets/README.md#dark-paper)
reuses the light samples. The fonts and motion preferences stay the same.
See [ADR-0130](../../docs/decisions/0130-dark-theme.md).

An MCP Apps host sets the attribute. The web and desktop pages set it with
`themeScript()`, a classic script for the page head, and offer Light, Dark and
System with `themeSwitchHtml()`. Both come from `@vanilla/ui/inline`. The choice
starts at light and is kept in the page's local storage. See
[proposed ADR-0164](../../docs/decisions/0164-light-by-default-with-a-theme-choice.md).

To check both schemes, choose a theme in the course menu, then open
`/design` in another tab and change it again. The heading label and both paper samples should switch without a
reload. On `/`, inspect status, open the diagnostics and check the upload
form when available. Check that file inputs, disabled buttons and review
fields remain legible. Use the [offline maths check](#maths) for MathML and
source fallbacks. Block images and fonts to check the solid paper and system
faces. Display inside third-party hosts remains unverified.

## Optional ink transitions

Use `.vanilla-motion-ink` on a control whose text changes colour and
`.vanilla-motion-rule` for a border. Style the final hover and keyboard states
independently of motion. Keep the focus outline visible. Never wait for
`transitionend` before showing content, enabling an action or recording an answer.

Both helpers come with the theme, including the inline MCP stylesheet. Only an
explicit match for `prefers-reduced-motion: no-preference` enables transitions.
Other user preferences and unsupported media queries give the final state immediately.

On [the development preview](http://localhost:3000/design), tab to the Vanilla
link. With reduced motion, the ink and rule should change immediately. With
no preference, pause the transition in browser developer tools. Enter must
still follow the link. Switch to reduced motion during the effect and check
that the final colours appear without an active animation. See
[proposed ADR-0108](../../docs/decisions/0108-ink-transitions.md).

## Learner screens

See [the learner screen guide](STUDY.md) for the shared frame, corner controls, local web example and offline browser check.
