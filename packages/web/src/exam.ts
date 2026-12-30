// Exam question mode (ADR-0169): the page, and the local API behind it. The page
// source holds no course contents, as on the course page.

import type { DatabaseSync } from "node:sqlite";
import {
  openExamPractice,
  PracticeConflict,
  type ExamOverview,
  type ExamResult,
  type ExamSitting,
  type TimeLimit,
  type LlmClient,
  type Store,
  type Tunables,
} from "@vanilla/core";
import { courseParts, courseView } from "@vanilla/ui/course";
import type { Hono } from "hono";
import { html, raw } from "hono/html";
import { requestedCourse } from "./course.js";
import { pageKeys, pageTheme } from "./page-theme.js";

/** Minutes in all, `{ perMark }` minutes, or null for no limit. */
function isTimeLimit(value: unknown): value is TimeLimit {
  if (value === null) return true;
  const minutes =
    typeof value === "object" && "perMark" in value ? (value.perMark as unknown) : value;
  return typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0;
}

type Shown = string | { maths: string } | { code: string } | { inlineCode: string };

/** Text for the page: prose, maths ready to insert, and code kept as it is. */
function shown(text: string): Shown[] {
  // With one capture group, every second piece is the code itself.
  return text
    .split(/\n*```[^\n`]*\n([\s\S]*?)```\n*/u)
    .flatMap<Shown>((block, i) =>
      i % 2
        ? [{ code: block.trimEnd() }]
        : block
            .split(/`([^`\n]+)`/u)
            .flatMap<Shown>((piece, j) =>
              j % 2 ? [{ inlineCode: piece }] : (courseParts(piece) ?? [piece]),
            ),
    );
}
const sittingView = (exam: ExamSitting) => ({
  ...exam,
  stem: shown(exam.stem),
  parts: exam.parts.map((part) => ({ ...part, prompt: shown(part.prompt) })),
});
const overviewView = (overview: ExamOverview) => ({
  ...overview,
  sitting: overview.sitting && sittingView(overview.sitting),
});
const resultView = (result: ExamResult) => ({
  ...result,
  stem: shown(result.stem),
  parts: result.parts.map((part) => ({
    ...part,
    prompt: shown(part.prompt),
    topics: part.topics.map((topic) => ({
      ...topic,
      criteria: shown(topic.criteria),
      feedback: topic.feedback === null ? null : shown(topic.feedback),
    })),
  })),
});

const isAnswers = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((answer) => typeof answer === "string");

/** Shares the course middleware: local, same-origin JSON requests only. */
export function mountExam(
  app: Hono,
  store: Store,
  llm: LlmClient,
  tunables: Tunables,
  database: () => DatabaseSync,
) {
  // Never start a second paid call on a double press.
  let busy = false;
  for (const action of [
    "overview",
    "start",
    "save",
    "hand-in",
    "give-up",
    "result",
    "save-retry",
    "retry",
  ] as const) {
    app.post("/api/course/exam/" + action, async (c) => {
      const input: unknown = await c.req.json().catch(() => null);
      const invalid = () => c.text("Invalid exam request.", 400);
      if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
      const { token, answers, timeLimit, consent } = input as Record<string, unknown>;
      const paid = action === "start" || action === "hand-in" || action === "retry";
      if (paid && consent !== true) return invalid();
      if (paid && busy) return c.text("Already working on it.", 503);
      if (paid) busy = true;
      try {
        const name = requestedCourse(c);
        const exam = await openExamPractice(
          database(),
          llm,
          tunables,
          async () => {
            const data = await store.load(name);
            return data?.learner.studentId === name ? data : null;
          },
          async () => (await store.paperShares?.(name)) ?? [],
          { course: name },
        );
        c.header("X-Vanilla-Course", exam.digest);
        if (action === "overview") return c.json(overviewView(exam.overview()));
        if (c.req.header("X-Vanilla-Course") !== exam.digest) return c.text("Course changed.", 409);
        if (action === "start") {
          if (!isTimeLimit(timeLimit)) return invalid();
          return c.json(sittingView(await exam.start(timeLimit)));
        }
        if (typeof token !== "string") return invalid();
        if (action === "give-up") {
          exam.giveUp(token);
          return c.json({ ended: true });
        }
        if (action === "result") return c.json(resultView(exam.result(token)));
        if (!isAnswers(answers)) return invalid();
        if (action === "save-retry") {
          exam.saveRetry(token, answers);
          return c.json({ saved: true });
        }
        if (action === "retry") return c.json(resultView(await exam.markRetry(token, answers)));
        if (action === "save") {
          exam.save(token, answers);
          return c.json({ saved: true });
        }
        return c.json(resultView(await exam.handIn(token, answers)));
      } catch (error) {
        if (error instanceof PracticeConflict) return c.text("Course or question changed.", 409);
        return c.text("Could not complete this. Try again.", 503);
      } finally {
        if (paid) busy = false;
      }
    });
  }
}

export function examPage(name: string) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Exam question · Vanilla</title>
        ${pageTheme()} ${pageKeys()}
        <style>
          ${raw(courseView.examCss)}
        </style>
      </head>
      <body>
        <main>
          <p><a href="/courses/${name}" data-key="b">Back to the course</a></p>
          <h1>Exam question</h1>
          <div id="exam" data-name="${name}"><p role="status">Loading…</p></div>
          <noscript>Enable JavaScript to answer an exam question.</noscript>
          <p><button type="button" data-key-help>Keyboard shortcuts</button></p>
        </main>
        <script type="module">
          import { mountExam } from "/exam.mjs";
          const root = document.getElementById("exam");
          let snapshot;
          async function post(action, data) {
            const response = await fetch("/api/course/exam/" + action, {
              method: "POST",
              keepalive: action.startsWith("save"),
              headers: {
                "Content-Type": "application/json",
                "X-Vanilla-Course-Name": root.dataset.name,
                ...(snapshot ? { "X-Vanilla-Course": snapshot } : {}),
              },
              body: JSON.stringify(data),
            });
            if (!response.ok)
              throw Object.assign(new Error("Exam request failed"), {
                changed: response.status === 409,
              });
            if (action === "overview") snapshot = response.headers.get("X-Vanilla-Course");
            return response.json();
          }
          mountExam(root, {
            overview: () => post("overview", {}),
            start: (timeLimit) => post("start", { consent: true, timeLimit }),
            save: (token, answers) => post("save", { token, answers }),
            handIn: (token, answers) => post("hand-in", { consent: true, token, answers }),
            result: (token) => post("result", { token }),
            saveRetry: (token, answers) => post("save-retry", { token, answers }),
            markRetry: (token, answers) => post("retry", { consent: true, token, answers }),
            giveUp: (token) => post("give-up", { token }),
          });
        </script>
      </body>
    </html>`;
}
