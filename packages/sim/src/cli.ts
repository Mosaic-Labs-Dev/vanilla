// Command line for the selector simulator (ADR-0055).
//
//   npm run sim -- run --map <review map .md> --papers <extraction report .md> \
//     [--students 20] [--days 3,21,90] [--models all] [--policies all] \
//     [--breaks fixed] [--stop-rule] [--sweep '{"lessonGain":1}'] [--difficulty-noise 0.5] [--difficulty-bias 0.5] [--starting-accuracy 0.16] [--sweep-name name] [--world evidence|run-001] \
//     [--marking-error '{"worded":{"falsePositive":0.1,"falseNegative":0.05}}'] \
//     [--batch-sizes 1,3 --refill-at 0,1 --batch-mode write-time,show-time \
//      --latency '{"1":[0.2,0.3],"3":[0.4,0.6]}'] \
//     [--quit-chance 0,0.02 --quit-after-wrong 0,1 --quit-difficulty 0,0.5] \
//     [--seed 1] --out results.jsonl
//   npm run sim -- report results.jsonl [more.jsonl ...] > report.md
//
// Course files are read from wherever they are; they are never copied into the repo.

import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadTunables } from "@vanilla/core";
import { batchingGrid, parseLatency, type Batching } from "./batching.js";
import { parsePapers, parseReviewMap } from "./course.js";
import { quitGrid, type QuitModel } from "./quitting.js";
import { runCells, type Cell, type Row } from "./experiment.js";
import { renderPrefetchReport, runPrefetchStudy, syntheticCourse } from "./prefetch.js";
import { POLICIES, type Policy } from "./policies.js";
import { renderReport } from "./report.js";
import { parseMarkingError, type BreakRule } from "./simulate.js";
import { STUDENT_MODELS, WORLDS, type StudentModel, type World } from "./students.js";

const TARGETS = [10, 20];

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === "report") {
    const rows = rest.flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Row),
    );
    process.stdout.write(renderReport(rows, TARGETS));
    return;
  }
  if (command === "prefetch") {
    await prefetchCommand(rest);
    return;
  }
  if (command !== "run")
    throw new Error("Usage: sim run ... | sim report <files> | sim prefetch ...");

  const { values } = parseArgs({
    args: rest,
    options: {
      map: { type: "string" },
      papers: { type: "string" },
      students: { type: "string", default: "20" },
      days: { type: "string", default: "3,21,90" },
      models: { type: "string", default: "all" },
      policies: { type: "string", default: "all" },
      breaks: { type: "string", default: "fixed" },
      "stop-rule": { type: "boolean", default: false },
      "end-on-win": { type: "boolean", default: false },
      sweep: { type: "string" },
      "sweep-name": { type: "string", default: "none" },
      seed: { type: "string", default: "1" },
      world: { type: "string", default: "evidence" },
      "marking-error": { type: "string" },
      "batch-sizes": { type: "string" },
      "refill-at": { type: "string" },
      "batch-mode": { type: "string" },
      latency: { type: "string" },
      "quit-chance": { type: "string" },
      "quit-after-wrong": { type: "string" },
      "quit-difficulty": { type: "string" },
      "difficulty-noise": { type: "string" },
      "difficulty-bias": { type: "string" },
      "starting-accuracy": { type: "string" },
      out: { type: "string" },
    },
  });
  if (!values.map || !values.papers || !values.out) {
    throw new Error("--map, --papers and --out are required");
  }
  if (!(WORLDS as readonly string[]).includes(values.world)) {
    throw new Error(`--world must be one of ${WORLDS.join(", ")}`);
  }
  const markingError = values["marking-error"]
    ? parseMarkingError(values["marking-error"])
    : undefined;
  const batchFlags = ["batch-sizes", "refill-at", "batch-mode", "latency"] as const;
  const given = batchFlags.filter((flag) => values[flag] !== undefined);
  if (given.length > 0 && given.length < batchFlags.length) {
    throw new Error(`Batched runs need all of ${batchFlags.map((f) => `--${f}`).join(", ")}`);
  }
  // No batching values are built in (C27, C28 and latency are measured by #383).
  const batchings: (Batching | undefined)[] =
    given.length === 0
      ? [undefined]
      : batchingGrid(
          values["batch-mode"]!.split(","),
          values["batch-sizes"]!.split(",").map(Number),
          values["refill-at"]!.split(",").map(Number),
          parseLatency(values.latency!),
        );
  // Early quitting (C89): no built-in values. The terms default to no effect.
  const numbers = (text: string | undefined) => (text ?? "0").split(",").map(Number);
  if (
    values["quit-chance"] === undefined &&
    (values["quit-after-wrong"] !== undefined || values["quit-difficulty"] !== undefined)
  ) {
    throw new Error("--quit-after-wrong and --quit-difficulty need --quit-chance");
  }
  const quits: (QuitModel | undefined)[] =
    values["quit-chance"] === undefined
      ? [undefined]
      : quitGrid(
          numbers(values["quit-chance"]),
          numbers(values["quit-after-wrong"]),
          numbers(values["quit-difficulty"]),
        );
  const map = parseReviewMap(readFileSync(values.map, "utf8"));
  const papers = parsePapers(readFileSync(values.papers, "utf8"), map.items);
  const models = (
    values.models === "all" ? STUDENT_MODELS : values.models.split(",")
  ) as StudentModel[];
  const policies = (values.policies === "all" ? POLICIES : values.policies.split(",")) as Policy[];
  const cells: Cell[] = [];
  for (const model of models) {
    for (const days of values.days.split(",").map(Number)) {
      for (const policy of policies) {
        for (const batching of batchings) {
          for (const quit of quits) {
            cells.push({
              model,
              daysToExam: days,
              policy,
              breaks: values.breaks as BreakRule,
              followStopRule: values["stop-rule"],
              endOnWin: values["end-on-win"],
              sweepName: values["sweep-name"],
              ...(values.sweep ? { sweep: JSON.parse(values.sweep) } : {}),
              ...(markingError ? { markingError } : {}),
              ...(batching ? { batching } : {}),
              ...(quit ? { quit } : {}),
            });
          }
        }
      }
    }
  }
  const out = values.out;
  let done = 0;
  const total = cells.length * Number(values.students);
  runCells(
    {
      course: { ...map, papers },
      tunables: await loadTunables(),
      students: Number(values.students),
      seed: Number(values.seed),
      kappa: 1,
      targets: TARGETS,
      ...(values["difficulty-noise"] !== undefined || values["difficulty-bias"] !== undefined
        ? {
            difficultyEstimate: {
              ...(values["difficulty-noise"] !== undefined
                ? { noiseSd: Number(values["difficulty-noise"]) }
                : {}),
              ...(values["difficulty-bias"] !== undefined
                ? { bias: Number(values["difficulty-bias"]) }
                : {}),
            },
          }
        : {}),
      ...(values["starting-accuracy"] !== undefined
        ? { startingAccuracy: Number(values["starting-accuracy"]) }
        : {}),
      world: values.world as World,
    },
    cells,
    (row) => {
      appendFileSync(out, JSON.stringify(row) + "\n");
      done++;
      if (done % 10 === 0) process.stderr.write(`${done}/${total}\n`);
    },
  );
}

/**
 * `sim prefetch`: how often a question prepared during the previous answer
 * would be thrown away (#145). Prints markdown. Use `--map` and `--papers`, or
 * `--synthetic topics,items,papers` for a made-up course.
 */
async function prefetchCommand(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      map: { type: "string" },
      papers: { type: "string" },
      synthetic: { type: "string" },
      students: { type: "string", default: "8" },
      days: { type: "string", default: "21" },
      models: { type: "string", default: "all" },
      worlds: { type: "string", default: "evidence,run-001" },
      seeds: { type: "string", default: "1,2,3" },
      policy: { type: "string", default: "full-v1" },
    },
  });
  let course;
  if (values.synthetic) {
    const [topics, perTopic, papers] = values.synthetic.split(",").map(Number);
    course = syntheticCourse(topics!, perTopic!, papers!);
  } else if (values.map && values.papers) {
    const map = parseReviewMap(readFileSync(values.map, "utf8"));
    course = { ...map, papers: parsePapers(readFileSync(values.papers, "utf8"), map.items) };
  } else {
    throw new Error("prefetch needs --map and --papers, or --synthetic topics,items,papers");
  }
  const worlds = values.worlds.split(",");
  for (const w of worlds) {
    if (!(WORLDS as readonly string[]).includes(w)) throw new Error(`unknown world ${w}`);
  }
  if (!(POLICIES as readonly string[]).includes(values.policy)) {
    throw new Error(`--policy must be one of ${POLICIES.join(", ")}`);
  }
  const models = (
    values.models === "all" ? STUDENT_MODELS : values.models.split(",")
  ) as StudentModel[];
  const groups = runPrefetchStudy({
    course,
    tunables: await loadTunables(),
    models,
    worlds: worlds as World[],
    seeds: values.seeds.split(",").map(Number),
    days: values.days.split(",").map(Number),
    students: Number(values.students),
    policy: values.policy as Policy,
  });
  process.stdout.write(renderPrefetchReport(groups));
}

await main(process.argv.slice(2));
