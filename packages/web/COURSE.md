# Reviewing a saved course

Run `npm run dev:web` in the repository root and open [Vanilla](http://127.0.0.1:3000/). Use [the web setup](../../README.md#run-the-web-app) and [upload instructions](UPLOAD.md) for a new course. A saved local course works without an API key. Server diagnostics are at [status](http://127.0.0.1:3000/status).

## Try a sample without a key

With the repository dependencies installed, run this instead of the development server.

```sh
node --conditions=development --import tsx packages/web/test/course-browser.mjs
```

Open [the same web view](http://127.0.0.1:3000/). It uses the [geometry fixture](../core/test/fixtures/geometry/README.md) with scripted extraction and an in-memory store. No credentials, uploads or saved courses are used. Open [the browser check](http://127.0.0.1:3000/check) to check focus, empty input, long answers, literal text, page references and progression through both examples. Only the test server has this route. Stop it with Ctrl+C.

## Try an exam question

With a model configured and a past paper in the course, open the corner logo and choose **Exam question**. It writes one original question with its marks laid out as in the papers. Set a time limit, for the whole question or per mark, or leave it blank. The time limit only shows on the clock: it never stops an answer. Answers are saved as they are typed, so the question is still there after a restart, with its clock running. **Hand in** marks every part and shows the marking criteria. **Change my answers** then lets you edit them and have the changed parts marked again, now or later from the list of earlier questions. The first mark stays, and a retry never affects progress. The model receives course excerpts, earlier exam questions and the answers, never the wording of a past paper. See [ADR-0169](../../docs/decisions/0169-exam-question-mode.md).

## Try marked practice

With a model configured, saved courses open on **Marked practice**. Read the disclosure and press **Next** to start. With a connected model, each new question sends a course label and passage, and the earlier questions on that topic ([ADR-0168](../../docs/decisions/0168-vary-repeated-questions.md)). Submitting sends the question, private rubric and answer. Both can incur charges. No model request occurs just because you reopened a saved course. A pending question can be reopened. Open the corner logo for **Ungraded self-check**, per-topic progress and the exam date. Progress and dates share the local chat history in `.data` by default.

To try both modes with no key or charges on the same local app, start the scripted geometry provider instead of the server above.

```sh
npm run demo
```

With Node 24, run this from the repository root after `npm ci`. Open http://127.0.0.1:3000.

The [scripted provider](test/geometry-practice.mjs) uses two synthetic, single-point questions at equal fixture difficulty. It accepts the requested numeric answer. It has no network access requirements. The demo keeps everything in memory and loses its history when stopped. Answer a few questions right and wrong. An item answered fully right is set aside for spacing; a missed one tends to come back sooner. The selector samples from its uncertainty, so the order can differ between runs.

### Windows

1. Install [Node.js](https://nodejs.org/) 24 or newer with npm. In File Explorer, right-click the source ZIP and select **Extract All**. Open the folder containing both `package.json` and `package-lock.json`.
2. Double-click **Vanilla Demo.cmd**. Press **Y** to download the locked dependencies on the first run. The launcher reuses an existing installation. If setup was interrupted, extract a fresh copy into a new folder.
3. Leave the window open and visit the printed address, normally <http://127.0.0.1:3000/>. Select the corner logo, **Marked practice**, then **Next**. Try `12` for the rectangle and `30` for the box. Stop with Ctrl+C.

For manual setup, type `powershell` in the address bar of that same folder and press Enter. Run these commands in a fresh copy. The first checks the location and the second installs the dependencies.

```powershell
Get-Item .\package-lock.json
npm.cmd ci --include=dev
npm.cmd run demo
```

Stop if any command fails. If the lockfile is missing, open the extracted folder containing it before trying again. The explicit `.cmd` runs without changing PowerShell's execution policy. On later launches, only run `npm.cmd run demo`.

The demo uses scripted examples. To try uploads and model-generated questions instead, stop the demo and follow the [web app setup](../../README.md#run-the-web-app). Live requests can cost money.

## What happens to learner input

- The welcome fades or can be skipped with a click. The optional introduction is discarded on leaving the screen. Selecting files stages them in the browser. Review the disclosure before choosing **Next**. Only this action starts upload and can incur model charges. Confirm the sorted files and any inferred syllabus separately. A cancelled review cannot undo provider calls.
- Open the corner mark to mute the locally packaged music or keep a private note on this page. Escape closes the menu. Alt+K lists the [keyboard shortcuts](../../docs/decisions/0165-keyboard-shortcuts.md). The note disappears on reload. Only the sound preference goes to session storage in this tab, where available. Autoplay may need a gesture. A microphone button appears only where the browser has speech recognition. A tap starts listening, and the status line says the browser's speech service may send audio to its maker ([ADR-0150](../../docs/decisions/0150-browser-dictation.md)). Keyboard input remains available. The introduction and note never go to the server.
- In self-check, Enter or **Next** submits a nonblank attempt to the local web server. Shift+Enter inserts a line break. Compare the attempt to the source excerpt and page. The passage can give a method without solving the entire problem. No grade, learner update or model request follows. On a connection failure, retry on the same page. If the course changes, copy the draft before reopening. Reloading starts from the first example. Preserve the private course file including extraction evidence.
- Marked practice uses [the core drill](../core/src/practice.ts) and [SQLite history](../core/src/db/practice-store.ts) in the same local database as extraction checkpoints. It records the submitted response, elapsed milliseconds in the question view, awarded points, confidence, feedback and any supplied misconception. Time in self-check or waiting for a provider is excluded. Background time with the question open can count. This is not a measure of focus.
- A saved answer can be retried unchanged after a lost acknowledgement without applying it twice. If a provider succeeded but the write failed, a retry can cost another call. An interrupted draft stays on the page only. Check the passage against feedback. A generated question may repeat or be wrong. The app cannot guarantee semantic correctness.
- The [practice policy](../../docs/decisions/0142-marked-practice-uses-the-selector.md) picks each item with the exam selector over the replayed history. Only completed practice marks for the current map and local learner contribute. Full exam scheduling, placement, desktop and MCP study remain separate work. See [#77](https://github.com/Mosaic-Labs-Dev/vanilla/issues/77), [#119](https://github.com/Mosaic-Labs-Dev/vanilla/issues/119) and [#143](https://github.com/Mosaic-Labs-Dev/vanilla/issues/143).

## Adapter contract

[Core](../core/src/map/course-examples.ts) pairs a question with the passage and page pointer on the same saved item. Missing evidence, marking fields and verbatim passage echoes after whitespace and case normalization are skipped. This cannot detect paraphrases, unrelated passages or mistakes in generated examples. The SHA-256 token binds the learner, ordered items and position to detect a changed snapshot between local requests. It grants no permissions. The [web adapter](src/course.ts) accepts same-origin loopback JSON requests for the local development learner. A local program can also call these routes. Use a trusted device.

The [shared UI](../ui/src/course.ts) supplies the markup, styles and controller. A host loads the theme, supplies the logo and audio, and implements `next(after)` and `compare(token, answer)`. Dispose the controller when unmounting. Only the trusted [maths renderer](../ui/src/maths.ts) may supply formatted parts. Delimit equations explicitly with `\(...\)` or `\[...\]`. Surrounding prose, filenames and attempts remain text. Keep original strings available. This follows [ADR-0064](../../docs/decisions/0064-share-everything-thin-platform-adapters.md), [ADR-0068](../../docs/decisions/0068-local-and-self-hosted-only-for-now.md) and [proposed ADR-0104](../../docs/decisions/0104-shared-maths.md).

## Visual settings

[A33](../../docs/parameters.md#a33) groups these provisional presentation choices. They reproduce the owner's [first-run direction](../../docs/decisions/0132-minimal-first-run.md) and [study layout](../../docs/design/study-screens.md). They have no effect on learning parameters. Exact dimensions and icon paths are in the [stylesheet](../ui/assets/course.css) and [markup](../ui/assets/course.html).

- The 1px decorative frame uses 34% ink. Place it at 2.2vw within 0.75–2.25rem plus safe-area clearance. Wash the grain with 80% paper. Use 6vw side padding within 2–6.5rem, a 40rem reading measure, 1rem gaps and 1.5 line spacing. Text is 1.5vw within 1.125–1.375rem, supporting text 1rem. Reserve the top edge plus 5rem, with the prompt at least 34svh down. Leave the bottom edge plus 3rem.
- Keep the reviewed welcome timings of 2700ms with a fade over the last fifth, or 1550ms static with reduced motion. Limit the logo to the smallest of 36vw, 42svh and 21rem. The greeting uses 23vw, 35svh and 17rem. Separate them by 10vw within 2–11rem. Use grayscale at 1.5 contrast with multiply on light paper, inverted screen blending on dark paper. The checkout serves the existing 408px square reference with a text fallback. Reuse and distribution await [#515](https://github.com/Mosaic-Labs-Dev/vanilla/issues/515). *Still room* is the original 31.5-second synthetic keyboard and pad loop from the design exercise, with no external recording.
- Use opaque muted ink for 1px interactive boundaries and primary ink for focus. The outline offset is 3px. Corner mark width is 5vw within 3.25–4.5rem. Keep a 0.5rem gap to the composer, cap it at 28rem and reserve 14rem for controls. Stack at 40rem. The note stops growing at 32svh or 10rem. Use 2.75rem minimum height for sound, microphone and Next, 1.15rem icons on a 24-unit grid, a 1.6-unit stroke and a pill for Next. File tiles take 6rem each. The drop prompt uses 5vw within 2–3rem and review columns wrap below 12rem.

## Verification and withdrawal

Run `npm run check`. The [upload test](test/upload.test.ts) substitutes synthetic page text at the PDF boundary and scripted model replies. It reopens the resulting file without a key and checks that comparison leaves the file byte-for-byte unchanged. The [route tests](test/course.test.ts) cover blank attempts, stale tokens, identity, malformed requests, unavailable files, source disclosure and maths. Check real devices, local speech support, screen readers and real provider output separately.

To withdraw marked practice alone, remove the `practiceDb` dependency from [the web entry](src/main.ts). Retain the migration and existing records. To withdraw [#624](https://github.com/Mosaic-Labs-Dev/vanilla/pull/624), revert its squash on a reviewed branch from dev. Restore the earlier root diagnostics and upload form together. Keep the existing status and upload APIs, the course file, extraction checkpoints and any SQLite records intact. Keep migration 0013 and the SQLite history when restoring the earlier routes.

## Course progress

The logo menu links to **Course progress** (`/courses/<name>/progress`): how many topics have been tested, overall and by section, with estimates for the tested ones only ([ADR-0167](../../docs/decisions/0167-course-progress-page.md)).
