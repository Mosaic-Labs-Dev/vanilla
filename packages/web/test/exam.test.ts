import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  emptyMap,
  emptyStudentData,
  extractMap,
  FakeLlm,
  loadTunables,
  MapStore,
  MemoryStore,
  openDatabase,
  TutorLog,
  type ExtractedCourse,
  type LlmClient,
} from "@vanilla/core";
import { geometryCourse } from "../../core/test/fixtures/geometry/course.js";
import { createApp } from "../src/app.js";

const SECRET = "Private model answer";
const rubric = (topic: string, marks: number) => [{ topic, marks, criteria: SECRET }];
const QUESTION = JSON.stringify({
  stem: "Use `area` here.\n```ocaml\nlet area = 6\n```\nThen \\(x^2\\).",
  parts: [
    { prompt: "First", difficulty: 0, rubric: rubric("t1", 1) },
    { prompt: "Second", difficulty: 0, rubric: rubric("t2", 2) },
  ],
});
const MARK = JSON.stringify({
  parts: [{ itemId: "target1", score: 1, feedback: "Right.", markingConfidence: 0.9 }],
});
beforeEach(() => vi.spyOn(Math, "random").mockReturnValue(0));
afterEach(() => vi.restoreAllMocks());

async function setup(llm: LlmClient | null) {
  const fixture = geometryCourse();
  let course!: ExtractedCourse;
  await extractMap(fixture.llm, fixture.documents, emptyMap(), {
    async save(result) {
      course = result;
    },
  });
  const db = openDatabase(":memory:");
  await new MapStore(db, new TutorLog(db).localLearner(), "dev").save(course);
  const store = new MemoryStore();
  await store.save({ ...emptyStudentData("dev"), map: course.map });
  const app = createApp({ store, llm, tunables: await loadTunables(), practiceDb: () => db });
  const overview = await post(app, "overview", {});
  return { app, overview, snapshot: overview.headers.get("X-Vanilla-Course") ?? "" };
}
const post = (
  app: ReturnType<typeof createApp>,
  action: string,
  body: object,
  snapshot = "",
  origin = "http://localhost",
) =>
  app.request("/api/course/exam/" + action, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...(snapshot ? { "X-Vanilla-Course": snapshot } : {}),
    },
    body: JSON.stringify(body),
  });
const START = { consent: true, timeLimit: 36 };

it("sets, saves and marks a question without showing the rubric first", async () => {
  const { app, overview, snapshot } = await setup(new FakeLlm([QUESTION, MARK, MARK, MARK]));
  expect(await overview.json()).toMatchObject({ available: true, sitting: null });
  const started = await post(app, "start", START, snapshot);
  const body = await started.text();
  expect(body).not.toContain(SECRET);
  const sitting = JSON.parse(body);
  expect(sitting.stem).toEqual([
    "Use ",
    { inlineCode: "area" },
    " here.",
    { code: "let area = 6" },
    "Then ",
    { maths: expect.stringContaining("<math") },
    ".",
  ]);
  const { token } = sitting;
  expect((await post(app, "save", { token, answers: ["6", ""] }, snapshot)).status).toBe(200);
  const again = JSON.parse(await (await post(app, "overview", {})).text());
  expect(again.sitting.parts[0].answer).toBe("6");
  const marked = await post(
    app,
    "hand-in",
    { consent: true, token, answers: ["6", "7"] },
    snapshot,
  );
  expect(await marked.json()).toMatchObject({
    awarded: 3,
    marks: 3,
    parts: [{ topics: [{ criteria: [SECRET], feedback: ["Right."] }] }, {}],
  });

  const changed = { token, answers: ["6", "8"] };
  expect((await post(app, "retry", changed, snapshot)).status).toBe(400);
  expect((await post(app, "save-retry", changed, snapshot)).status).toBe(200);
  const kept = await (await post(app, "result", { token }, snapshot)).json();
  expect(kept).toMatchObject({ parts: [{ marked: true }, { answer: "8", marked: false }] });
  const retried = await post(app, "retry", { consent: true, ...changed }, snapshot);
  expect(await retried.json()).toMatchObject({ awarded: 3, firstAwarded: 3 });
});

it("refuses a changed course, another origin, no consent and a bad limit", async () => {
  const llm = new FakeLlm([]);
  const { app, snapshot } = await setup(llm);
  expect((await post(app, "start", START, "old")).status).toBe(409);
  expect((await post(app, "start", START, snapshot, "https://example.com")).status).toBe(403);
  expect((await post(app, "start", { timeLimit: 36 }, snapshot)).status).toBe(400);
  for (const timeLimit of [0, -1, "36", undefined, {}, { perMark: 0 }])
    expect((await post(app, "start", { consent: true, timeLimit }, snapshot)).status).toBe(400);
  expect((await post(app, "give-up", { token: "none" }, snapshot)).status).toBe(409);
  expect(llm.requests).toHaveLength(0);
});

it("has a page for a saved course that holds no course contents, and needs a model", async () => {
  const { app } = await setup(new FakeLlm([]));
  const page = await app.request("/courses/dev/exam");
  expect(page.headers.get("cache-control")).toBe("no-store");
  expect(await page.text()).not.toContain("rectangle");
  expect((await app.request("/exam.mjs")).headers.get("content-type")).toContain("javascript");
  expect((await app.request("/courses/other/exam")).status).toBe(404);
  const offline = await setup(null);
  expect((await offline.app.request("/courses/dev/exam")).status).toBe(404);
});
