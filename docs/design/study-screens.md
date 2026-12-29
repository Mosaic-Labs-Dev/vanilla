# Study screens

Mockups of the screens used while studying. See [the status of these drafts](README.md). The kinds of question are listed in [Testing and teaching formats](formats.md).

## Current direction

Keep a fine line around the paper. On the [welcome screen](onboarding.md#current-proposal), use a transparent background for the large Vanilla mark so the paper shows through. After the greeting, keep the small mark visible in the upper left corner on every screen, even when the menu is closed.

In the study area, show only the prompt, the figure or mathematics required to solve it, the answer area and **Next**. Preserve the diagrams and short, code-rendered animations. Give distances on a beam dimension lines from the reference point to the force, with dashed guides. Keep code in a fixed-width block.

Put the answer directly under the question. Let long text grow downwards without moving the prompt up. Use **Enter** to submit, **Shift+Enter** for a new line and **Next** for pointer or touch. Ignore Enter while composing text. Give every text field a microphone, including the introduction and feedback. Keep typing available if dictation is unsupported or permission is refused. Start listening only on request, show when listening and allow correction before submission.

## Worded question

![A quantum mechanics question with typeset maths and a mark allocation, above an answer box with microphone and camera buttons](images/question-worded.jpg)

The question can include an image or diagram where needed. The student can type, speak or photograph an answer. On a separate solution, recall the specific question briefly, then show the reasoning and necessary equations. Use a figure when it explains a step. Keep self-check examples distinct from graded answers.

## Multiple choice

Keep options in a single column. Wrap longer choices below their first word. After submission, retain the question and choices. Identify the correct answer with a green tick and a mistaken selection with a red cross. Name both states for screen readers. Explain the misconception behind the selected distractor.

## Drawing question

Keep the drawing surface available for pen, touch and mouse. A learner working on paper can take or choose a photo, inspect it and remove or replace it. Keep a spoken or typed description available. Let the learner compare the drawing with the worked diagram.

## Memorisation

For a short fact, keep feedback beside the response. A correct answer gets a brief tick. On a miss, show the correction in place and bring the question back for practice. Let the learner see the original response and correction together.

## Telling the tutor what to change

![The logo expanded into a "What would you like to change?" box above a question](images/instructions-flyout.jpg)

Select the corner mark to reveal a single feedback field with a microphone. Show the sound switch in the upper right corner while the menu is open, and briefly when a course opens ([ADR-0166](../decisions/0166-course-music-and-its-switch.md)). Activating the mark again, pressing Escape or leaving the panel hides both controls. Keep the current answer intact. Relate feedback to the question being viewed. “Move on” and “repeat this” are requests for the session. They must not remove a concept or count as evidence that it was mastered.

Decide what feedback the tutor may send to a model before connecting the field to one. [Browser speech recognition](https://github.com/mdn/content/blob/25871546e715779a39a2d962820a35e44b6a6df1/files/en-us/web/api/web_speech_api/using_the_web_speech_api/index.md#L18) can use an online service. Review disclosure and permission before integrating it with the app.

## Open questions

- "Remove this question from my learning" may amount to editing the map, which [ADR-0020](../decisions/0020-no-student-map-editing.md) rules out, including by typing to the chatbot. Supporting it needs either a narrower meaning or a new decision record.
- No decision record covers how a student's requests, such as moving on or repeating a question, change what the [selector](../decisions/0051-score-by-change-in-exam-day-marks.md) picks.
- [ADR-0066](../decisions/0066-prior-learning-gain-per-format.md) describes drawing questions as drawn on paper with a self-check. The mockup has the student submit a photo or a description instead.
- When should a missed fact return for practice, and how should a retry within the session affect the next scheduled review?
- No decision record covers answering by voice or photo yet. Voice processing, image retention and grading policy remain open. [#379](https://github.com/Mosaic-Labs-Dev/vanilla/issues/379) asks whether dictated and photographed answers can be marked reliably.
- Whether chat appears on the study screen is still to be decided ([#124](https://github.com/Mosaic-Labs-Dev/vanilla/issues/124)).
