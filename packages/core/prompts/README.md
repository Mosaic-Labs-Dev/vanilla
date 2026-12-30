# Prompts

The text of each question-generation prompt, one file per version, named
`<name>.v<version>.txt`. Code loads a file with `loadPrompt(name, version)` from
`src/prompts/prompts.ts`. The file's final newline is not part of the prompt.

| File | Used by |
|---|---|
| `short-answer.v1.txt` | `generateShortAnswer`, and the worded check in a text lesson |
| `text-lesson.v1.txt` | `generateTextLesson`, `prepareTextLesson` |
| `figures.v1.txt` | Added after `short-answer.v1.txt` by `generateShortAnswerWithFigures` (#159) |
| `worked-example.v1.txt` | `generateWorkedExample`, `prepareWorkedExample` (#99) |
| `isomorph.v1.txt` | `generateIsomorph`, `prepareIsomorph` (#100) |
| `style-examples.v1.txt` | Added after `short-answer.v1.txt` when `generateShortAnswer` gets past-paper style examples (#158) |
| `earlier-questions.v1.txt` | Added to the marked-practice prompt when the learner has already had questions on the topic (ADR-0168) |
| `exam-question.v1.txt` | `generateExamQuestion`, the multi-part question of exam question mode (ADR-0169) |
| `eval-reference-answer.v1.txt` | The judge in the model quality evaluation (`runModelEval`, #831). Never shown to a student |

To change a prompt, add the next version's file and point the caller at it.
Keep the old file, so a stored question can be traced to the text that produced
it. `test/prompts.test.ts` snapshots every file here, so editing a file in place
fails the tests; a new file needs its snapshot written with `npx vitest run -u`.

Each generated question and lesson stores the name and version of the prompt
files that wrote it (`SHORT_ANSWER_PROMPTS`, `TEXT_LESSON_PROMPTS`), in the
`prompts` column of `content_cache` and `questions`. Read it back with
`ContentCache.prompts` or `AttemptStore.questionPrompts`. Removing a released
file fails `test/prompt-provenance.test.ts`.

Extraction and marking prompts are still in their modules.
