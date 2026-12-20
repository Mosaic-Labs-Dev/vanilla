// One simulated student studying until the exam under one rule (ADR-0055).
// The selector sees only answers and times; the true student is hidden.

import {
  breakBeatsContinuing,
  chanceCorrect,
  expectedMinutesBeforeExam,
  focusAfterRest,
  focusAfterWork,
  focusEffects,
  hopsFrom,
  PRACTICE_FORMATS,
  scoreCandidates,
  stopSuggestion,
  updateAbilityWith,
  worthOfAMinute,
  type Candidate,
  type CourseItem,
  type FocusSettings,
  type ItemBelief,
  type PickContext,
  type PracticeFormat,
  type SelectorSettings,
  type StudyTimeForecast,
} from "@vanilla/core";
import { emptyBatchStats, validateBatching, type BatchStats, type Batching } from "./batching.js";
import { choose, chooseFrom, optionsFor, type Policy } from "./policies.js";
import {
  emptyPrefetchCounts,
  keyOf,
  tallyGuess,
  type PrefetchCounts,
  type StepGuess,
} from "./prefetch.js";
import { quitChance, validateQuitModel, type QuitModel } from "./quitting.js";
import { mixSeed, normal, pick as pickFrom, seeded } from "./random.js";
import { DAY_MINUTES_LOG_SD, trueExpectedMarks, type TrueStudent } from "./students.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

export type BreakRule = "fixed" | "focus-model" | "none";

/** Chance that marking flips an answer, by direction. */
export interface MarkingErrorRates {
  /** Chance a wrong answer is marked right. */
  falsePositive: number;
  /** Chance a right answer is marked wrong. */
  falseNegative: number;
}

/**
 * Marking errors per practice format (#178). A format left out is marked
 * without error. No rates are built in: research is open (#164, #243), so
 * runs sweep them.
 */
export type MarkingError = Partial<Record<PracticeFormat, MarkingErrorRates>>;

/** Reads the CLI's --marking-error: per-format rates, each a chance from 0 to 1. */
export function parseMarkingError(text: string): MarkingError {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("--marking-error must be a JSON object keyed by practice format");
  }
  const result: MarkingError = {};
  for (const [format, rates] of Object.entries(parsed)) {
    if (!(PRACTICE_FORMATS as readonly string[]).includes(format)) {
      throw new Error(
        `--marking-error: unknown format ${format}; use ${PRACTICE_FORMATS.join(", ")}`,
      );
    }
    const { falsePositive, falseNegative, ...rest } = (rates ?? {}) as Record<string, unknown>;
    if (Object.keys(rest).length > 0) {
      throw new Error(
        `--marking-error: unknown fields for ${format}: ${Object.keys(rest).join(", ")}`,
      );
    }
    for (const [name, value] of [
      ["falsePositive", falsePositive],
      ["falseNegative", falseNegative],
    ] as const) {
      if (typeof value !== "number" || !(value >= 0 && value <= 1)) {
        throw new Error(`--marking-error: ${format}.${name} must be a number from 0 to 1`);
      }
    }
    result[format as keyof MarkingError] = {
      falsePositive: falsePositive as number,
      falseNegative: falseNegative as number,
    };
  }
  return result;
}

export interface RunConfig {
  policy: Policy;
  /** Only changes full-v1 projections. Other policies keep their own options. */
  v1Retention?: number;
  breaks: BreakRule;
  /** Whether the student stops when the app suggests it (ADR-0054). */
  followStopRule: boolean;
  /**
   * End each session on a win (ADR-0005): if the last answer was wrong, ask
   * one more question, the one the student is most likely to get right.
   */
  endOnWin: boolean;
  start: Date;
  examDate: Date;
  /** The course as the selector sees it: extracted links, estimated marks and difficulty. */
  mapItems: readonly CourseItem[];
  /** The marks on the real exam, for scoring. */
  examMarks: ReadonlyMap<string, number>;
  settings: SelectorSettings;
  focus: FocusSettings;
  forecast: StudyTimeForecast;
  /** Starting uncertainty (B1). */
  startingUncertainty: number;
  seed: number;
  /** Mark totals to report minutes-to-reach for. */
  targets: readonly number[];
  /**
   * Model marking errors. Wrong answers earn practice gain only with feedback.
   * The app sees only the mark: the selector's update, reteaching and ending
   * on a win all follow it.
   */
  markingError?: MarkingError;
  /**
   * Batched selection (#469). Left out, the selector picks one question at a
   * time with no delay, which is the same as batches of 1 written at the
   * moment they are needed with no latency.
   */
  batching?: Batching;
  /**
   * Early quitting (#572, C89). Left out, nobody ends a session early. A quit
   * ends the session at once, with no end-on-win question.
   */
  quit?: QuitModel;
  /**
   * Count how often a question prepared during the previous answer would be
   * thrown away (#145). Picks the same way as without it, but each step's pick
   * draws from its own seeded stream, so its draws differ from a run without
   * the count. One-at-a-time runs only.
   */
  prefetch?: boolean;
}

export interface RunResult {
  examMarks: number;
  /** Expected marks 30 days after the exam, reported only. */
  marksAfter30Days: number;
  minutesStudied: number;
  /** Minutes until expected exam marks first reached each target, or null. */
  minutesToTarget: (number | null)[];
  sessions: number;
  sessionsEndingOnWin: number;
  questions: number;
  lessons: number;
  reviews: number;
  /** Mean map hops between consecutive questions in a session. */
  meanHops: number;
  breaksTaken: number;
  stopsSuggested: number;
  /** Mean |predicted − true| chance right, a calibration check. */
  calibrationError: number;
  /** Answers whose mark disagreed with the true answer. */
  misMarked: number;
  /** Calendar days from start to exam, skipped days included. */
  calendarDays: number;
  /** Answers to an item the student had not answered before in this run. */
  firstAnswers: number;
  /** Of those, the answers that were truly right (before marking error). */
  firstAnswersCorrect: number;
  /** Waiting, refills and staleness; only for batched runs (#469). */
  batchStats?: BatchStats;
  /** Sessions the student ended early; only for runs with quitting on (#572). */
  earlyQuits?: number;
  /** Counts of prepared-question waste; only for runs with `prefetch` on (#145). */
  prefetch?: PrefetchCounts;
}

/** Runs one student under one rule. The student object is copied, not changed. */
export function runStudent(original: TrueStudent, config: RunConfig): RunResult {
  const student = cloneStudent(original);
  const p = student.params;
  const s = config.settings;
  const options = optionsFor(config.policy, config.v1Retention);
  const items = new Map(config.mapItems.map((i) => [i.id, i]));
  const beliefs = new Map<string, ItemBelief>(
    config.mapItems.map((i) => [
      i.id,
      { ability: { mean: 0, uncertainty: config.startingUncertainty }, taught: false },
    ]),
  );
  let logSpeed = { mean: 0, variance: 0.25 };

  // Separate streams: the day's minutes are the same for every rule.
  const dayRandom = seeded(mixSeed(config.seed, 1));
  const answerRandom = seeded(mixSeed(config.seed, 2));
  const pickRandom = seeded(mixSeed(config.seed, 3));
  // Its own stream, so runs without marking errors are unchanged.
  const markRandom = seeded(mixSeed(config.seed, 4));
  // Batching draws on its own streams, so it never changes the other draws.
  const latencyRandom = seeded(mixSeed(config.seed, 5));
  const staleRandom = seeded(mixSeed(config.seed, 6));
  // Its own stream, so runs without quitting are unchanged.
  const quitRandom = seeded(mixSeed(config.seed, 7));
  if (config.quit) validateQuitModel(config.quit);
  let earlyQuits = 0;
  const batching = config.batching;
  if (batching) validateBatching(batching);
  const refillAt = batching?.refillAt ?? 0;
  const batchSize = batching?.size ?? 1;
  const showTime = batching?.mode === "show-time";
  const batchStats = batching ? emptyBatchStats() : undefined;
  if (config.prefetch && batching) {
    throw new Error("prefetch counts one-at-a-time runs only; leave batching off");
  }
  const prefetch = config.prefetch ? emptyPrefetchCounts() : undefined;
  // The guesses made during the last answer, and the draws every pick of a step shares.
  let guess: { shared: StepGuess; mean: StepGuess } | undefined;
  let stepRandom: (() => number) | undefined;

  const result: RunResult = {
    examMarks: 0,
    marksAfter30Days: 0,
    minutesStudied: 0,
    minutesToTarget: config.targets.map(() => null),
    sessions: 0,
    sessionsEndingOnWin: 0,
    questions: 0,
    lessons: 0,
    reviews: 0,
    meanHops: 0,
    breaksTaken: 0,
    stopsSuggested: 0,
    calibrationError: 0,
    misMarked: 0,
    calendarDays: 0,
    firstAnswers: 0,
    firstAnswersCorrect: 0,
  };
  const answeredBefore = new Set<string>();
  let hopCount = 0;
  let hopTotal = 0;
  let calibrationTotal = 0;

  const totalDays = Math.round((config.examDate.getTime() - config.start.getTime()) / MS_PER_DAY);
  result.calendarDays = totalDays;
  for (let day = 0; day < totalDays; day++) {
    const dayStart = new Date(config.start.getTime() + day * MS_PER_DAY);
    const daysToExam = totalDays - day;
    const skip = dayRandom() < p.skipChance;
    const ramp = 1 + config.forecast.ramp.size * Math.exp(-daysToExam / config.forecast.ramp.days);
    const available = p.minutesPerDay * ramp * Math.exp(normal(dayRandom, 0, DAY_MINUTES_LOG_SD));
    if (skip) continue;

    // Nightly: the worth of a minute for today (A7).
    const nightly = context(dayStart, undefined, 1);
    const worth = worthOfAMinute(
      scoreCandidates(nightly),
      expectedMinutesBeforeExam(dayStart, config.examDate, config.forecast),
    );

    let used = 0;
    let workSinceBreak = 0;
    let trueFocus = 1;
    let believedFocus = 1;
    let previous: string | undefined;
    let lastCorrect = false;
    let asked = 0;
    // Prepared questions: shown in order (write time) or a pool to pick from
    // (show time). Each session starts empty, so its first batch waits too.
    let prepared: Candidate[] = [];
    let pending: { readyAt: number; batch: Candidate[] } | undefined;
    let quitEarly = false;

    while (used < available) {
      if (prefetch) stepRandom = seeded(mixSeed(config.seed, 8, result.questions));
      // Breaks (ADR-0060).
      const wantBreak =
        config.breaks === "fixed"
          ? workSinceBreak >= config.focus.defaultStretch.work
          : config.breaks === "focus-model"
            ? workSinceBreak > 0 && breakBeatsContinuing(believedFocus, config.focus)
            : false;
      if (wantBreak) {
        const rest = config.focus.defaultStretch.rest;
        used += rest;
        trueFocus = focusAfterRest(trueFocus, rest, p.focus);
        believedFocus = focusAfterRest(believedFocus, rest, config.focus);
        workSinceBreak = 0;
        result.breaksTaken++;
        continue;
      }

      // A refill starts once few enough prepared questions are left. Its
      // clock keeps running through breaks.
      if (!pending && prepared.length <= refillAt) {
        const now = new Date(dayStart.getTime() + (9 * 60 + used) * MINUTE);
        const after = showTime ? previous : (prepared.at(-1)?.itemId ?? previous);
        const batch = writeBatch(now, after, believedFocus, prepared);
        if (batch.length > 0) {
          pending = { readyAt: used + latency(), batch };
          if (batchStats) {
            batchStats.refills++;
            batchStats.prepared += batch.length;
          }
        }
      }
      let landed = false;
      if (pending && prepared.length === 0 && pending.readyAt > used) {
        // Nothing to answer: the student waits. Waiting is neither work nor
        // rest for focus, and the student always waits (untested assumptions).
        const wait = Math.min(pending.readyAt, available) - used;
        used += wait;
        if (batchStats) batchStats.waitingMinutes += wait;
        if (used >= available) break;
      }
      if (pending && pending.readyAt <= used) {
        prepared = [...prepared, ...pending.batch];
        pending = undefined;
        landed = true;
      }
      if (prepared.length === 0) break;

      const now = new Date(dayStart.getTime() + (9 * 60 + used) * MINUTE);
      const pick = showTime ? pickFromPool(now, previous, believedFocus, prepared) : prepared[0];
      if (!pick) {
        // No prepared item can be asked now: discard them and refill.
        if (batchStats) batchStats.unshown += prepared.length;
        prepared = [];
        if (landed) break;
        continue;
      }
      prepared = prepared.filter((c) => c.itemId !== pick.itemId);
      if (batchStats) {
        batchStats.shown++;
        if (stalePick(now, previous, believedFocus, pick)) batchStats.stale++;
      }

      if (stopSuggestion(pick.score, worth, 1, config.focus) === "below-worth-of-a-minute") {
        result.stopsSuggested++;
        if (config.followStopRule && asked > 0) break;
      }

      if (prefetch && guess) {
        prefetch.steps++;
        const shown = keyOf(pick)!;
        tallyGuess(prefetch.shared, guess.shared, shown);
        tallyGuess(prefetch.mean, guess.mean, shown);
        guess = undefined;
      }
      if (prefetch) guess = guessAhead(pick, now, believedFocus);

      if (previous !== undefined) {
        const hops = hopsFrom(previous, items, s.hopCap).get(pick.itemId) ?? s.hopCap;
        hopTotal += hops;
        hopCount++;
      }
      const outcome = answer(pick, now, trueFocus, previous);
      calibrationTotal += Math.abs(pick.chanceRightNow - outcome.trueChance);
      used += outcome.minutes;
      workSinceBreak += outcome.minutes;
      trueFocus = focusAfterWork(trueFocus, outcome.minutes, p.focus);
      believedFocus = focusAfterWork(believedFocus, outcome.minutes, config.focus);
      learnFromAnswer(pick, outcome, now);
      previous = pick.itemId;
      lastCorrect = outcome.marked;
      if (prefetch && outcome.marked) prefetch.marksRight++;
      asked++;
      result.questions++;
      if (pick.lessonFormat) result.lessons++;
      if (beliefs.get(pick.itemId)!.memory && !pick.lessonFormat) result.reviews++;

      // Early quitting (#572): one draw per answer; it counts only if time is left.
      if (config.quit) {
        const chance = quitChance(
          config.quit,
          !outcome.marked,
          student.difficulty.get(pick.itemId)!,
        );
        if (quitRandom() < chance && used < available) {
          quitEarly = true;
          earlyQuits++;
          break;
        }
      }
    }

    if (prefetch && guess) prefetch.sessionEnds++;
    guess = undefined;
    stepRandom = undefined;

    // Prepared questions left at the end of a session are discarded.
    if (batchStats) batchStats.unshown += prepared.length + (pending?.batch.length ?? 0);

    if (config.endOnWin && asked > 0 && !lastCorrect && !quitEarly) {
      const now = new Date(dayStart.getTime() + (9 * 60 + used) * MINUTE);
      const easiest = scoreCandidates(context(now, previous, believedFocus))
        .filter((c) => !c.lessonFormat)
        .sort((a, b) => b.chanceRightNow - a.chanceRightNow)[0];
      if (easiest) {
        const outcome = answer(easiest, now, trueFocus, previous);
        calibrationTotal += Math.abs(easiest.chanceRightNow - outcome.trueChance);
        used += outcome.minutes;
        learnFromAnswer(easiest, outcome, now);
        lastCorrect = outcome.marked;
        result.questions++;
        if (beliefs.get(easiest.itemId)!.memory) result.reviews++;
      }
    }

    if (asked > 0) {
      result.sessions++;
      if (lastCorrect) result.sessionsEndingOnWin++;
    }
    result.minutesStudied += used;

    // Track expected exam marks as study time accumulates.
    const marksNow = trueExpectedMarks(
      student,
      config.examMarks,
      config.examDate,
      s.discrimination,
    );
    config.targets.forEach((target, i) => {
      if (result.minutesToTarget[i] === null && marksNow >= target) {
        result.minutesToTarget[i] = result.minutesStudied;
      }
    });
  }

  result.examMarks = trueExpectedMarks(
    student,
    config.examMarks,
    config.examDate,
    s.discrimination,
  );
  result.marksAfter30Days = trueExpectedMarks(
    student,
    config.examMarks,
    new Date(config.examDate.getTime() + 30 * MS_PER_DAY),
    s.discrimination,
  );
  result.meanHops = hopCount > 0 ? hopTotal / hopCount : 0;
  result.calibrationError = result.questions > 0 ? calibrationTotal / result.questions : 0;
  if (batchStats) result.batchStats = batchStats;
  if (config.quit) result.earlyQuits = earlyQuits;
  if (prefetch) result.prefetch = prefetch;
  return result;

  /**
   * While `pick` is being answered: the next pick after a right mark and after
   * a wrong mark, as the app could work them out before the answer arrives.
   * The answer's own time and the speed estimate's update are unknown then, so
   * the question's expected minutes stand in for the time and the speed
   * estimate stays as it is. Beliefs are put back afterwards.
   */
  function guessAhead(pick: Candidate, now: Date, focus: number) {
    const later = new Date(now.getTime() + pick.minutes * MINUTE);
    const laterFocus = focusAfterWork(focus, pick.minutes, config.focus);
    const predicted =
      s.questionMinutes[pick.questionFormat] *
      Math.exp(s.difficultySlope * items.get(pick.itemId)!.difficulty);
    const savedBelief = beliefs.get(pick.itemId)!;
    const savedSpeed = logSpeed;
    const next = (marked: boolean, mode: "shared" | "mean") => {
      learnFromAnswer(pick, { marked, answerMinutes: predicted }, later);
      logSpeed = savedSpeed;
      const ctx = context(later, pick.itemId, laterFocus);
      const picked = choose(config.policy, {
        ...ctx,
        options: mode === "mean" ? { ...ctx.options, sampling: "mean" } : ctx.options,
        // The same draws the real next pick will use, or none (posterior means).
        random: seeded(mixSeed(config.seed, 8, result.questions + 1)),
      });
      beliefs.set(pick.itemId, savedBelief);
      return keyOf(picked);
    };
    const predictedRight = pick.chanceRightNow >= 0.5;
    const make = (mode: "shared" | "mean"): StepGuess => ({
      ifRight: next(true, mode),
      ifWrong: next(false, mode),
      predictedRight,
    });
    return { shared: make("shared"), mean: make("mean") };
  }

  /**
   * The items of the next batch, from one scoring call: each pick is the
   * rule's choice among items not already prepared, with no answers between
   * picks. A batch of 1 is the one-at-a-time pick.
   */
  function writeBatch(
    now: Date,
    after: string | undefined,
    focus: number,
    queued: readonly Candidate[],
  ) {
    const ctx = context(now, after, focus);
    const scored = scoreCandidates(ctx);
    const taken = new Set(queued.map((c) => c.itemId));
    const batch: Candidate[] = [];
    while (batch.length < batchSize) {
      const next = chooseFrom(
        config.policy,
        ctx,
        taken.size > 0 ? scored.filter((c) => !taken.has(c.itemId)) : scored,
      );
      if (!next) break;
      batch.push(next);
      taken.add(next.itemId);
    }
    return batch;
  }

  /** Show time: the rule's pick among prepared items, with fresh scores. */
  function pickFromPool(
    now: Date,
    after: string | undefined,
    focus: number,
    pool: readonly Candidate[],
  ) {
    const ctx = context(now, after, focus);
    const ids = new Set(pool.map((c) => c.itemId));
    return chooseFrom(
      config.policy,
      ctx,
      scoreCandidates(ctx).filter((c) => ids.has(c.itemId)),
    );
  }

  /**
   * Whether the shown item differs from the rule's pick now on posterior
   * means. Draws only from its own stream, so the run is unchanged.
   */
  function stalePick(
    now: Date,
    after: string | undefined,
    focus: number,
    shown: Candidate,
  ): boolean {
    const ctx: PickContext = {
      ...context(now, after, focus),
      options: { ...options, sampling: "mean" },
      random: staleRandom,
    };
    const best = choose(config.policy, ctx);
    return best !== undefined && best.itemId !== shown.itemId;
  }

  /** Minutes until a batch is ready; no draw when batching is off. */
  function latency(): number {
    return batching ? pickFrom(latencyRandom, batching.latencyMinutes) : 0;
  }

  function context(now: Date, previous: string | undefined, focus: number): PickContext {
    const effects = focusEffects(focus, config.focus);
    return {
      now,
      examDate: config.examDate,
      items,
      beliefs,
      ...(previous ? { hopsFromPrevious: hopsFrom(previous, items, s.hopCap) } : {}),
      speedFactor: Math.exp(logSpeed.mean),
      focus: effects,
      settings: s,
      options,
      random: stepRandom ?? pickRandom,
    };
  }

  /** The hidden student answers; their ability and memory change. */
  function answer(pick: Candidate, now: Date, focus: number, previous: string | undefined) {
    const id = pick.itemId;
    const effects = focusEffects(focus, p.focus);
    const difficulty = student.difficulty.get(id)!;
    const guessing = pick.questionFormat === "multiple-choice" ? 0.25 : 0;
    const memory = student.memories.get(id);
    const recall = memory ? student.memory.recall(memory, now) : 1;
    const ability = (theta: number) =>
      chanceCorrect(theta, { difficulty, discrimination: s.discrimination, guessing });

    // A lesson first, if any (ADR-0065, ADR-0066).
    let minutes = 0;
    if (pick.lessonFormat) {
      const theta = student.theta.get(id)!;
      let gain: number;
      if (p.lessonTargetLogit !== undefined) {
        // Evidence world: a text lesson brings first-try odds up to the
        // student's post-instruction level (Koedinger et al. 2023). Students
        // already above it gain nothing, so expertise reversal falls out.
        const target = difficulty + p.lessonTargetLogit / s.discrimination;
        gain = Math.max(0, target - theta) * p.lessonGainMultiplier[pick.lessonFormat];
      } else {
        const before = ability(theta) * recall;
        const a = Math.exp(p.assistance.intercept - p.assistance.slope * before);
        gain = p.lessonGain * p.lessonGainMultiplier[pick.lessonFormat] * a;
      }
      student.theta.set(id, theta + gain * effects.gain);
      student.taught.add(id);
      minutes += s.lessonMinutes[pick.lessonFormat] * p.speed;
    }

    const prereq = practicePrerequisiteFactor(id, now);
    const trueChance = ability(student.theta.get(id)!) * recall * prereq * effects.accuracy;
    const correct = answerRandom() < trueChance;
    const marked = mark(pick.questionFormat, correct);
    if (marked !== correct) result.misMarked++;
    const firstAnswer = !answeredBefore.has(id);
    answeredBefore.add(id);
    if (firstAnswer) {
      result.firstAnswers++;
      if (correct) result.firstAnswersCorrect++;
    }

    // Learning (ADR-0051): a learned item's memory changes; otherwise ability grows.
    if (memory) {
      student.memories.set(id, student.memory.review(memory, correct ? "good" : "again", now));
    } else {
      // ADR-0065: after a lesson, the lesson gain replaces the step δ (#228).
      if (!pick.lessonFormat) {
        const gain =
          p.delta *
          p.questionGainMultiplier[pick.questionFormat] *
          expectedPracticeGain(
            trueChance,
            p.wrongAnswerShare,
            config.markingError?.[pick.questionFormat]?.falsePositive ?? 0,
          ) *
          effects.gain;
        student.theta.set(id, student.theta.get(id)! + gain);
      }
      if (correct) student.memories.set(id, student.memory.start(now));
    }

    // Time (ADR-0058, ADR-0065), with noise.
    // A first answer uses its own spread; the multiplier's mean exp(σ²/2) is
    // divided out when the world holds the mean time fixed.
    const timeSd = firstAnswer ? (p.firstTimeNoise ?? p.timeNoise) : p.timeNoise;
    const answerMinutes =
      s.questionMinutes[pick.questionFormat] *
      Math.exp(p.difficultySlope * difficulty) *
      p.speed *
      answerTimeMultiplier(answerRandom, timeSd, p.holdTimeMean);
    minutes += answerMinutes;
    if (!marked) minutes += s.reteachMinutes[pick.questionFormat] * p.speed;
    if (previous !== undefined) {
      const hops = Math.min(
        hopsFrom(previous, student.items, s.hopCap).get(id) ?? s.hopCap,
        s.hopCap,
      );
      minutes += hops * p.minutesPerHop;
    }
    return { correct, marked, minutes, answerMinutes, trueChance };
  }

  /** The mark the app records for an answer. */
  function mark(format: PracticeFormat, correct: boolean): boolean {
    const rates = config.markingError?.[format];
    if (!rates) return correct;
    const flip = markRandom() < (correct ? rates.falseNegative : rates.falsePositive);
    return flip ? !correct : correct;
  }

  /** Practice needs prerequisites too, but an unlearned one counts by ability alone. */
  function practicePrerequisiteFactor(id: string, now: Date): number {
    const item = student.items.get(id)!;
    let factor = 1;
    const groups = new Map<string, number>();
    for (const { itemId, anyOfGroup } of item.prerequisites) {
      const memory = student.memories.get(itemId);
      const ability = chanceCorrect(student.theta.get(itemId)!, {
        difficulty: student.difficulty.get(itemId)!,
        discrimination: s.discrimination,
        guessing: 0,
      });
      const chance = ability * (memory ? student.memory.recall(memory, now) : 1);
      if (anyOfGroup === undefined) factor *= chance;
      else groups.set(anyOfGroup, (groups.get(anyOfGroup) ?? 1) * (1 - chance));
    }
    for (const allFail of groups.values()) factor *= 1 - allFail;
    return factor;
  }

  /** The selector updates its beliefs from the answer alone (ADR-0071, ADR-0051, ADR-0058). */
  function learnFromAnswer(
    pick: Candidate,
    outcome: { marked: boolean; answerMinutes: number },
    now: Date,
  ) {
    const item = items.get(pick.itemId)!;
    const belief = beliefs.get(pick.itemId)!;
    const ability = abilityAfterAnswer(
      belief.ability,
      item.difficulty,
      pick,
      outcome.marked,
      belief.memory !== undefined,
      s,
      options.formatGains,
    );
    let memory = belief.memory;
    if (memory) {
      memory = s.fsrs.review(memory, outcome.marked ? "good" : "again", now, 0.9);
    } else {
      // C43 (guess): an item counts as learned on its first correct answer.
      if (outcome.marked) memory = s.fsrs.review(undefined, "good", now, 0.9);
    }
    beliefs.set(pick.itemId, {
      ability,
      taught: belief.taught || pick.lessonFormat !== undefined,
      ...(memory ? { memory } : {}),
    });

    // Speed factor (B10): normal update of log(actual / predicted), noise 0.3 (guess).
    const predicted =
      s.questionMinutes[pick.questionFormat] * Math.exp(s.difficultySlope * item.difficulty);
    const y = Math.log(outcome.answerMinutes / predicted);
    const noise = 0.09;
    const variance = 1 / (1 / logSpeed.variance + 1 / noise);
    logSpeed = { mean: variance * (logSpeed.mean / logSpeed.variance + y / noise), variance };
  }
}

/**
 * The selector's belief about an item's ability after one answer (ADR-0071,
 * ADR-0051, ADR-0065). A lesson comes before its question, so the lesson gain
 * shifts the prior that the answer is scored against, and replaces the step δ
 * (#228). Without a lesson, the answer is scored first and δ follows it. A
 * learned item's memory changes instead, so it gains no step.
 */
export function abilityAfterAnswer(
  before: ItemBelief["ability"],
  difficulty: number,
  pick: Pick<Candidate, "questionFormat" | "lessonFormat">,
  correct: boolean,
  learned: boolean,
  s: SelectorSettings,
  formatGains: boolean,
): ItemBelief["ability"] {
  const guessing = pick.questionFormat === "multiple-choice" ? 0.25 : 0;
  const params = { difficulty, discrimination: s.discrimination, guessing };
  // The selector's own model of learning: the expected gain it scored with.
  const chance = chanceCorrect(before.mean, {
    difficulty,
    discrimination: s.discrimination,
    guessing: 0,
  });
  const lessonGain = pick.lessonFormat
    ? s.lessonGain *
      (formatGains ? s.lessonGainMultiplier[pick.lessonFormat] : 1) *
      Math.exp(s.assistance.intercept - s.assistance.slope * chance)
    : 0;
  const after = updateAbilityWith(
    { ...before, mean: before.mean + lessonGain },
    params,
    correct ? 1 : 0,
  );
  if (learned || pick.lessonFormat) return after;
  const step =
    s.delta *
    (formatGains ? s.questionGainMultiplier[pick.questionFormat] : 1) *
    (chance + (1 - chance) * s.wrongAnswerShare);
  return { ...after, mean: after.mean + step };
}

function cloneStudent(student: TrueStudent): TrueStudent {
  return {
    ...student,
    theta: new Map(student.theta),
    memories: new Map(student.memories),
    taught: new Set(student.taught),
  };
}

/**
 * The random factor on an answer's expected time: exp(N(0, σ²)), whose mean is
 * exp(σ²/2). With `holdMean` it is divided by that mean, so the mean factor is
 * 1 at every spread. One draw either way.
 */
export function answerTimeMultiplier(random: () => number, sd: number, holdMean: boolean): number {
  return Math.exp(normal(random, 0, sd) - (holdMean ? sd ** 2 / 2 : 0));
}

/** Expected share of practice gain before memory onset. */
export function expectedPracticeGain(
  chance: number,
  wrongAnswerShare: number,
  falsePositive: number,
) {
  // False positives skip reteaching, so they lack the feedback behind C62.
  return chance + (1 - chance) * wrongAnswerShare * (1 - falsePositive);
}
