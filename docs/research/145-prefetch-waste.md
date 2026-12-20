# How often a prepared next question would be thrown away (#145)

Part of the background question preparation in [ADR-0037](../decisions/0037-runtime-model-bursts.md). Before building it, this note measures in the simulator how often a question prepared during the previous answer would be discarded. Simulated students only; none of this is verified on real students.

## Method

Selection is code, so while the student answers question *t* the app can compute the next pick under each possible mark with no model call. At each step the simulator (`packages/sim/src/prefetch.ts`, `sim prefetch`) records:

- the next pick if the answer is marked right, and if it is marked wrong (after the same belief update the real loop applies);
- the selector's own chance of a right answer for the question being answered.

It then compares those guesses with the question the real loop showed next. A prepared question counts as the same if item, question format and lesson format all match.

- **Agree**: prepare only when the right and wrong guesses are the same question. *Prepared* is the share of shown questions with something prepared; *waste rate* is the share of those that was not the question shown.
- **Naive**: always prepare the guess for the predicted mark (chance right of 0.5 or more counts as right). *Ready* is the share of shown questions that were prepared and correct.
- **Wasted per 100** is prepared questions not shown, per 100 questions shown. Each is one model call that was thrown away.

The guess cannot know the answer's time, so it uses the question's expected minutes for the clock and focus, and leaves the speed estimate as it is. Breaks, and sessions ending, are not predicted. Steps whose session ended before a next question (no question shown) are excluded from the rates and counted as `sessionEnds` in the code.

### The selector's random draws

The selector samples abilities (Thompson sampling, [ADR-0053](../decisions/0053-pick-by-sampling-uncertainty.md)), so two picks from the same state can differ. Two treatments are reported:

- **shared**: the guess uses the same random draws as the real next pick. The app would do this by fixing the draws for a step before the student answers. In the count, each step's pick draws from a stream seeded by the run seed and question number; this changes which random numbers are used but not the rule.
- **mean**: the guess uses posterior means with no sampling, and the real pick still samples. The sampling noise then counts as a reason to throw the question away. This is what happens if the draws are not fixed.

Selection behaviour is not changed. No new values.

## Run

```sh
npm run sim -- prefetch --synthetic 8,8,4 --students 8 --seeds 1,2,3,4,5 --days 21
```

- Rule: `full-v1`, the core selector with its default options.
- Course: made-up (8 topics of 8 chained items, 4 papers), because course files are not kept in the repo. The size is an input, not an estimate.
- Worlds: `evidence` and `run-001`. All six student models, including fast and slow forgetters and the matched student.
- Seeds 1 to 5, 8 students per model, 21 days to the exam, fixed breaks. 160,450 steps in total.
- Marks are binary in the simulator (right or wrong, with no marking error). Partial scores are not produced.

## Results

Headline, all groups, shared draws:

| Strategy | Prepared | Ready instantly | Waste rate | Wasted calls per 100 questions |
| --- | ---: | ---: | ---: | ---: |
| Agree | 74.2% | 72.9% | 1.8% | 1.3 |
| Naive | 100% | 89.6% | 10.4% | 10.4 |

Same, with draws not fixed (mean):

| Strategy | Prepared | Ready instantly | Waste rate | Wasted calls per 100 questions |
| --- | ---: | ---: | ---: | ---: |
| Agree | 60.2% | 35.9% | 40.4% | 24.3 |
| Naive | 100% | 48.6% | 51.4% | 51.4 |

By world and student model:

### Draws: shared

| Group | Steps | Agree: prepared | Agree: ready | Agree: waste rate | Agree: wasted per 100 | Naive: ready | Naive: waste rate | Naive: wasted per 100 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| evidence / matched | 14294 | 77.9% | 76.3% | 2.1% | 1.6 | 88.2% | 11.8% | 11.8 |
| evidence / fast-forgetter | 14099 | 76.4% | 74.8% | 2.2% | 1.6 | 88.6% | 11.4% | 11.4 |
| evidence / slow-forgetter | 15349 | 76.4% | 75.0% | 1.9% | 1.4 | 89.1% | 10.9% | 10.9 |
| evidence / power-law-memory | 14060 | 69.8% | 68.1% | 2.4% | 1.7 | 87.2% | 12.8% | 12.8 |
| evidence / wrong-prerequisites | 15184 | 77.1% | 75.6% | 2.0% | 1.5 | 89.3% | 10.7% | 10.7 |
| evidence / different-learner | 15867 | 78.8% | 77.0% | 2.3% | 1.8 | 89.2% | 10.8% | 10.8 |
| run-001 / matched | 11341 | 70.9% | 70.1% | 1.2% | 0.8 | 91.2% | 8.8% | 8.8 |
| run-001 / fast-forgetter | 11413 | 69.8% | 68.8% | 1.3% | 0.9 | 90.5% | 9.5% | 9.5 |
| run-001 / slow-forgetter | 11470 | 73.0% | 72.0% | 1.4% | 1.0 | 90.8% | 9.2% | 9.2 |
| run-001 / power-law-memory | 12985 | 72.8% | 71.7% | 1.6% | 1.1 | 90.8% | 9.2% | 9.2 |
| run-001 / wrong-prerequisites | 11491 | 67.7% | 66.9% | 1.3% | 0.9 | 89.8% | 10.2% | 10.2 |
| run-001 / different-learner | 12897 | 76.0% | 74.9% | 1.4% | 1.1 | 91.3% | 8.7% | 8.7 |
| all | 160450 | 74.2% | 72.9% | 1.8% | 1.3 | 89.6% | 10.4% | 10.4 |

### Draws: mean

| Group | Steps | Agree: prepared | Agree: ready | Agree: waste rate | Agree: wasted per 100 | Naive: ready | Naive: waste rate | Naive: wasted per 100 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| evidence / matched | 14294 | 70.1% | 49.2% | 29.8% | 20.9 | 57.4% | 42.6% | 42.6 |
| evidence / fast-forgetter | 14099 | 68.3% | 46.7% | 31.7% | 21.7 | 57.0% | 43.0% | 43.0 |
| evidence / slow-forgetter | 15349 | 68.5% | 48.9% | 28.6% | 19.6 | 59.8% | 40.2% | 40.2 |
| evidence / power-law-memory | 14060 | 56.0% | 28.3% | 49.4% | 27.7 | 44.4% | 55.6% | 55.6 |
| evidence / wrong-prerequisites | 15184 | 70.1% | 49.7% | 29.1% | 20.4 | 60.1% | 39.9% | 39.9 |
| evidence / different-learner | 15867 | 72.2% | 51.9% | 28.1% | 20.3 | 60.7% | 39.3% | 39.3 |
| run-001 / matched | 11341 | 48.5% | 22.1% | 54.4% | 26.4 | 38.3% | 61.7% | 61.7 |
| run-001 / fast-forgetter | 11413 | 46.3% | 18.5% | 60.0% | 27.8 | 35.6% | 64.4% | 64.4 |
| run-001 / slow-forgetter | 11470 | 51.6% | 22.3% | 56.7% | 29.2 | 36.4% | 63.6% | 63.6 |
| run-001 / power-law-memory | 12985 | 53.7% | 24.4% | 54.4% | 29.2 | 38.4% | 61.6% | 61.6 |
| run-001 / wrong-prerequisites | 11491 | 46.3% | 18.2% | 60.8% | 28.1 | 36.2% | 63.8% | 63.8 |
| run-001 / different-learner | 12897 | 58.1% | 33.2% | 42.8% | 24.8 | 45.3% | 54.7% | 54.7 |
| all | 160450 | 60.2% | 35.9% | 40.4% | 24.3 | 48.6% | 51.4% | 51.4 |

## Reading the numbers

- With the draws fixed ahead of time, Agree prepares about three questions in four and discards about 2 in 100 of those. Naive prepares every question and discards about 1 in 10. Agree wastes about 8 times fewer calls; Naive has about 17 points more questions ready instantly.
- Without fixed draws, about half the guesses are thrown away under either strategy, so preparation would waste many calls. Fixing the draws is what makes preparation worthwhile in this simulation.
- Fast and slow forgetters and the matched student differ by about 3 points or less on every shared-draw measure, so the result does not depend on the forgetting rate here. The power-law-memory student, whose forgetting the selector models least well, has the lowest Agree coverage in the evidence world.
- Under shared draws Agree's waste comes only from the unknown answer time, speed update and focus. With binary marks, two agreeing guesses leave nothing else to differ.

## Caveats

- Simulated students and a made-up course. Nothing here is verified on real students or a real course; rerun with `--map` and `--papers` for a real one.
- Marks are binary. A real marker gives partial scores. A partial score lies between the two extremes, so Agree is likely, but not guaranteed, to hold up; this is untested.
- The count assumes picks use shared draws. Any real implementation must store the draws or the seed with each prepared question; otherwise use the `mean` rates.
- Breaks, the end-on-win question, the stop rule and early quitting are not predicted ahead, so a prepared question before a break is a likely waste. Their effect is inside the numbers only as far as the simulator takes them (fixed breaks here).
- The simulated student never waits for a model call, so the cost of a miss (waiting for an on-demand call) is not measured, only how often it happens.
- Prepared questions here are keyed by item and format. A real prepared question also depends on what the model writes, which can differ between runs.
