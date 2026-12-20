// How often a prepared next question would be thrown away (#145, ADR-0037).
//
// While the student answers question t, the app can work out the next pick
// under each possible mark without a model call, because selection is code.
// Two ways to decide what to prepare are counted against what the selector
// actually picked next:
//
// - Agree: prepare only when the pick after a right mark and the pick after a
//   wrong mark are the same question.
// - Naive: always prepare the pick after the mark the student is most likely
//   to get (predicted chance right of 0.5 or more counts as right).
//
// Nothing here changes a pick. The values are counts of simulated steps.

import type { Tunables } from "@vanilla/core";
import type { Course } from "./course.js";
import { runCells, type Cell } from "./experiment.js";
import type { Policy } from "./policies.js";
import type { StudentModel, World } from "./students.js";

/** A prepared question: the item and the formats it is written in. */
export interface PickKey {
  itemId: string;
  questionFormat: string;
  lessonFormat?: string | undefined;
}

export function keyOf(pick: PickKey | undefined): string | undefined {
  return pick ? `${pick.itemId}|${pick.questionFormat}|${pick.lessonFormat ?? ""}` : undefined;
}

/** How the selector's random draws are treated when guessing ahead. */
export const DRAW_MODES = ["shared", "mean"] as const;
/**
 * - `shared`: the guess uses the same random draws as the real next pick
 *   (the app fixes the draws for a step ahead of time).
 * - `mean`: the guess uses posterior means with no sampling, so the real
 *   pick's own sampling noise counts as a reason to throw the question away.
 */
export type DrawMode = (typeof DRAW_MODES)[number];

/** Counts for one way of treating the draws. */
export interface StrategyCounts {
  /** Agree: steps where the two guesses were the same question, so one was prepared. */
  agreePrepared: number;
  /** Agree: prepared questions that were not the question shown next. */
  agreeWasted: number;
  /** Naive: steps where a question could be prepared (always, unless nothing is askable). */
  naivePrepared: number;
  /** Naive: prepared questions that were not the question shown next. */
  naiveWasted: number;
}

export interface PrefetchCounts {
  /** Steps whose next question was shown: the denominator for every rate. */
  steps: number;
  /** Steps where the session ended before a next question (prepared work lost, not counted above). */
  sessionEnds: number;
  /** Steps where the student's mark was right. */
  marksRight: number;
  shared: StrategyCounts;
  mean: StrategyCounts;
}

export function emptyStrategyCounts(): StrategyCounts {
  return { agreePrepared: 0, agreeWasted: 0, naivePrepared: 0, naiveWasted: 0 };
}

export function emptyPrefetchCounts(): PrefetchCounts {
  return {
    steps: 0,
    sessionEnds: 0,
    marksRight: 0,
    shared: emptyStrategyCounts(),
    mean: emptyStrategyCounts(),
  };
}

/** The guesses made while one question was being answered. */
export interface StepGuess {
  /** The next pick if the mark is right, and if it is wrong; undefined when nothing can be asked. */
  ifRight: string | undefined;
  ifWrong: string | undefined;
  /** Whether the selector's own chance of a right answer was 0.5 or more. */
  predictedRight: boolean;
}

/** Counts one step's guess against the question that was shown next. */
export function tallyGuess(counts: StrategyCounts, guess: StepGuess, shown: string): void {
  if (guess.ifRight !== undefined && guess.ifRight === guess.ifWrong) {
    counts.agreePrepared++;
    if (guess.ifRight !== shown) counts.agreeWasted++;
  }
  const naive = guess.predictedRight ? guess.ifRight : guess.ifWrong;
  if (naive !== undefined) {
    counts.naivePrepared++;
    if (naive !== shown) counts.naiveWasted++;
  }
}

export function addPrefetchCounts(a: PrefetchCounts, b: PrefetchCounts): PrefetchCounts {
  const add = (x: StrategyCounts, y: StrategyCounts): StrategyCounts => ({
    agreePrepared: x.agreePrepared + y.agreePrepared,
    agreeWasted: x.agreeWasted + y.agreeWasted,
    naivePrepared: x.naivePrepared + y.naivePrepared,
    naiveWasted: x.naiveWasted + y.naiveWasted,
  });
  return {
    steps: a.steps + b.steps,
    sessionEnds: a.sessionEnds + b.sessionEnds,
    marksRight: a.marksRight + b.marksRight,
    shared: add(a.shared, b.shared),
    mean: add(a.mean, b.mean),
  };
}

export interface StrategySummary {
  /** Share of shown questions that were prepared and right: ready the moment they are needed. */
  readyShare: number;
  /** Share of shown questions with a prepared question (right or not). */
  attemptedShare: number;
  /** Of the prepared questions, the share thrown away. */
  wasteRate: number;
  /** Prepared questions thrown away per 100 shown questions (wasted model calls). */
  wastedPer100: number;
  /** Model calls made ahead of time per 100 shown questions. */
  preparedPer100: number;
}

function summarise(prepared: number, wasted: number, steps: number): StrategySummary {
  return {
    readyShare: steps > 0 ? (prepared - wasted) / steps : NaN,
    attemptedShare: steps > 0 ? prepared / steps : NaN,
    wasteRate: prepared > 0 ? wasted / prepared : NaN,
    wastedPer100: steps > 0 ? (100 * wasted) / steps : NaN,
    preparedPer100: steps > 0 ? (100 * prepared) / steps : NaN,
  };
}

export function summariseStrategies(counts: StrategyCounts, steps: number) {
  return {
    agree: summarise(counts.agreePrepared, counts.agreeWasted, steps),
    naive: summarise(counts.naivePrepared, counts.naiveWasted, steps),
  };
}

// ---------------------------------------------------------------------------
// The study: run the simulator's students with the count on and add it up.
// ---------------------------------------------------------------------------

export interface PrefetchStudyConfig {
  course: Course;
  tunables: Tunables;
  models: readonly StudentModel[];
  worlds: readonly World[];
  seeds: readonly number[];
  days: readonly number[];
  students: number;
  policy: Policy;
}

export interface PrefetchGroup {
  world: World;
  model: StudentModel;
  counts: PrefetchCounts;
}

/** Counts per world and student model, summed over seeds, horizons and students. */
export function runPrefetchStudy(config: PrefetchStudyConfig): PrefetchGroup[] {
  const groups = new Map<string, PrefetchGroup>();
  for (const world of config.worlds) {
    for (const seed of config.seeds) {
      const cells: Cell[] = config.models.flatMap((model) =>
        config.days.map((daysToExam) => ({
          model,
          daysToExam,
          policy: config.policy,
          breaks: "fixed" as const,
          followStopRule: false,
          sweepName: "prefetch",
          prefetch: true,
        })),
      );
      const rows = runCells(
        {
          course: config.course,
          tunables: config.tunables,
          students: config.students,
          seed,
          kappa: 1,
          targets: [],
          world,
        },
        cells,
      );
      for (const row of rows) {
        const key = `${world}/${row.model}`;
        const group = groups.get(key) ?? {
          world,
          model: row.model,
          counts: emptyPrefetchCounts(),
        };
        group.counts = addPrefetchCounts(group.counts, row.prefetch!);
        groups.set(key, group);
      }
    }
  }
  return [...groups.values()];
}

const pct = (x: number) => (Number.isNaN(x) ? "n/a" : `${(100 * x).toFixed(1)}%`);
const num = (x: number) => (Number.isNaN(x) ? "n/a" : x.toFixed(1));

/** Markdown tables of the study: one per way of treating the draws. */
export function renderPrefetchReport(groups: readonly PrefetchGroup[]): string {
  const total = groups.reduce((sum, g) => addPrefetchCounts(sum, g.counts), emptyPrefetchCounts());
  const rows: [string, PrefetchCounts][] = [
    ...groups.map((g): [string, PrefetchCounts] => [`${g.world} / ${g.model}`, g.counts]),
    ["all", total],
  ];
  const out: string[] = [];
  for (const mode of DRAW_MODES) {
    out.push(
      `### Draws: ${mode}`,
      "",
      "| Group | Steps | Agree: prepared | Agree: ready | Agree: waste rate | Agree: wasted per 100 | Naive: ready | Naive: waste rate | Naive: wasted per 100 |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const [name, counts] of rows) {
      const s = summariseStrategies(counts[mode], counts.steps);
      out.push(
        `| ${name} | ${counts.steps} | ${pct(s.agree.attemptedShare)} | ${pct(s.agree.readyShare)} | ${pct(s.agree.wasteRate)} | ${num(s.agree.wastedPer100)} | ${pct(s.naive.readyShare)} | ${pct(s.naive.wasteRate)} | ${num(s.naive.wastedPer100)} |`,
      );
    }
    out.push("");
  }
  return out.join("\n");
}

/**
 * A made-up course for runs when no extracted course is at hand: topics of
 * chained items, a link from each topic's start to the previous topic, and
 * papers that weight a few items each. Sizes are inputs, not estimates.
 */
export function syntheticCourse(topics: number, itemsPerTopic: number, papers: number): Course {
  const items: Course["items"] = [];
  const links: Course["links"] = [];
  for (let t = 1; t <= topics; t++) {
    for (let i = 1; i <= itemsPerTopic; i++) {
      items.push({ id: `${t}.1.${i}`, label: `Topic ${t} item ${i}`, topic: String(t) });
      if (i > 1) {
        links.push({
          from: `${t}.1.${i - 1}`,
          to: `${t}.1.${i}`,
          confidence: 0.95,
          ambiguous: false,
        });
      } else if (t > 1) {
        links.push({ from: `${t - 1}.1.2`, to: `${t}.1.1`, confidence: 0.9, ambiguous: false });
      }
    }
  }
  const paperList: Course["papers"] = [];
  for (let p = 0; p < papers; p++) {
    const parts = Array.from({ length: topics }, (_, k) => ({
      share: 1 / topics,
      primary: [items[(k * itemsPerTopic + ((p + k) % itemsPerTopic)) % items.length]!.id],
    }));
    paperList.push({ name: `paper-${p + 1}.pdf`, year: 2020 + p, parts });
  }
  return { items, links, papers: paperList };
}
