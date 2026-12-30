import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  AttemptStore,
  emptyMap,
  emptyStudentData,
  extractMap,
  FakeLlm,
  loadTunables,
  MemoryStore,
  openDatabase,
  openChatStudy,
  TutorLog,
  type LlmClient,
} from "@vanilla/core";
import { geometryCourse } from "../../core/test/fixtures/geometry/course.js";
import { createApp } from "../src/app.js";

function draft(prompt: string, difficulty: number | null = 0) {
  return JSON.stringify({
    difficulty,
    question: {
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt,
      itemIds: ["target"],
      rubric: [{ itemId: "target", marks: 2, criteria: "Private solution" }],
    },
  });
}
const mark = (score: number) =>
  JSON.stringify({
    parts: [{ itemId: "target", score, feedback: "Check the units.", markingConfidence: 0.8 }],
  });
// The selector samples with Math.random (ADR-0053). cos(2π · 0.75) = 0, so
// every draw sits at the mean and the first pick is the same on every run.
beforeEach(() => vi.spyOn(Math, "random").mockReturnValue(0.75));
afterEach(() => vi.restoreAllMocks());

const next = { consent: true };
const reply = (token: string, answer = "6 m²") => ({
  token,
  answer,
  responseTimeMs: 2510,
  consent: true,
});
async function setup(llm: LlmClient, path = ":memory:", placement = false) {
  const fixture = geometryCourse();
  const data = emptyStudentData("dev");
  data.map = await extractMap(fixture.llm, fixture.documents, emptyMap(), { embedder: null });
  const store = new MemoryStore();
  await store.save(data);
  let db = openDatabase(path);
  const app = createApp({ store, llm, tunables: await loadTunables(), practiceDb: () => db });
  const example = await app.request("/api/course/example", {
    method: "POST",
    headers: { Origin: "http://localhost", "Content-Type": "application/json" },
    body: "{}",
  });
  const snapshot = example.headers.get("X-Vanilla-Course")!;
  expect(snapshot).toBeTruthy();
  if (!placement) {
    // Past the opening placement check (ADR-0147), so the selector picks.
    const ended = await app.request("/api/course/end-placement", {
      method: "POST",
      headers: {
        "X-Vanilla-Course": snapshot,
        Origin: "http://localhost",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ consent: true }),
    });
    expect(ended.status).toBe(200);
  }
  return {
    store,
    data,
    app,
    get db() {
      return db;
    },
    reopen() {
      db.close();
      db = openDatabase(path);
    },
    post: (body: object = next, action = "practice", origin = "http://localhost") =>
      app.request("/api/course/" + action, {
        method: "POST",
        headers: {
          "X-Vanilla-Course": snapshot,
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
  };
}

it("replays the same extracted course after restart and keeps choosing course items", async () => {
  for (const score of [0, 1]) {
    const llm = new FakeLlm([
      draft("First"),
      mark(score),
      draft("Second"),
      mark(0.5),
      draft("Again"),
    ]);
    const s = await setup(
      llm,
      join(mkdtempSync(join(tmpdir(), "vanilla-practice-")), "example.db"),
    );
    try {
      expect((await s.app.request("/")).status).toBe(200);
      expect((await s.post({}, "example")).status).toBe(200);
      expect(llm.requests).toHaveLength(0);
      const first = (await (await s.post()).json()) as { token: string };
      // A first turn on an item opens with its passage as a short lesson.
      expect(first).toEqual({
        prompt: "First",
        token: expect.any(String),
        lesson: expect.stringMatching(
          /^<article class="vanilla-lesson vanilla-lesson-text">\s*<h2>New topic: .+<\/h2>.*<p class="vanilla-lesson-source">L\d\.pdf · p\. \d+<\/p>\s*<\/article>$/su,
        ),
      });
      s.reopen();
      expect(await (await s.post()).json()).toEqual(first);
      expect(llm.requests).toHaveLength(1);
      const result = await (await s.post(reply(first.token), "mark")).json();
      expect(result).toMatchObject({
        score,
        feedback: "Check the units.",
        fileName: "L1.pdf",
        pages: [2],
      });
      s.reopen();
      expect(await (await s.post(reply(first.token), "mark")).json()).toEqual(result);
      expect((await s.post(reply(first.token, "different"), "mark")).status).toBe(409);
      expect(llm.requests).toHaveLength(2);
      const second = (await (await s.post()).json()) as { token: string };
      expect((await s.post(reply(second.token), "mark")).status).toBe(200);
      s.reopen();
      expect((await s.post()).status).toBe(200);
      const learner = new TutorLog(s.db).localLearner();
      const attempts = new AttemptStore(s.db);
      const history = attempts.attemptsWithQuestions(learner);
      expect(history).toHaveLength(2);
      const firstAttempt = history.find(
        (a) => attempts.partMarks(learner, a.id)[0]?.itemId === s.data.map.items[0]!.id,
      )!;
      expect(firstAttempt).toMatchObject({
        response: "6 m²",
        marks: score * 2,
        markingConfidence: 0.8,
        responseTimeMs: 2510,
        question: { difficulty: 0 },
      });
      expect(attempts.partMarks(learner, firstAttempt.id)).toMatchObject([
        { score, feedback: "Check the units." },
      ]);
      const sent = llm.requests.map((r) => r.messages[0]!.content);
      // The selector samples from uncertainty (ADR-0053), so the order is
      // checked in core with a seeded source. Here every draft is a course item.
      for (const i of [0, 2, 4]) expect(sent[i]).toMatch(/rectangle|cuboid/u);
      expect(sent.join(" ")).not.toMatch(/L1\.pdf|L2\.pdf|Exam\.pdf|Outline\.pdf/);
      expect(s.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      s.db.close();
    }
  }
});
it("rejects missing consent, invalid timing, other origins and a changed course before sending data", async () => {
  const llm = new FakeLlm([draft("First")]);
  const s = await setup(llm);
  try {
    expect((await s.post({})).status).toBe(400);
    expect((await s.post({ ...next, note: "private" })).status).toBe(400);
    expect((await s.post(next, "practice", "https://other.invalid")).status).toBe(403);
    expect(llm.requests).toHaveLength(0);
    const { token } = (await (await s.post()).json()) as { token: string };
    for (const input of [
      reply(token, " "),
      { ...reply(token), responseTimeMs: -1 },
      { ...reply(token), consent: false },
    ]) {
      expect((await s.post(input, "mark")).status).toBe(400);
    }
    const replacement = emptyStudentData("dev");
    replacement.map.items = [s.data.map.items[1]!];
    await s.store.save(replacement);
    expect((await s.post()).status).toBe(409);
    expect((await s.post(reply(token), "mark")).status).toBe(409);
    expect(llm.requests).toHaveLength(1);
  } finally {
    s.db.close();
  }
});
it("does not invent difficulty or show a rubric, and retries a failed mark without a partial write", async () => {
  const llm = new FakeLlm([
    draft("First", null),
    draft('{"rubric":[]}'),
    draft("Good"),
    "bad",
    "bad",
    mark(1),
    mark(1),
  ]);
  const s = await setup(llm);
  try {
    expect((await s.post()).status).toBe(503);
    expect(s.db.prepare("SELECT * FROM questions").all()).toEqual([]);
    const { token } = (await (await s.post()).json()) as { token: string };
    expect((await s.post(reply(token), "mark")).status).toBe(503);
    s.db.exec(
      "CREATE TEMP TRIGGER fail_attempt BEFORE UPDATE ON practice_questions BEGIN SELECT RAISE(ABORT,'failed'); END",
    );
    expect((await s.post(reply(token), "mark")).status).toBe(503);
    expect(s.db.prepare("SELECT * FROM answers").all()).toHaveLength(0);
    expect(s.db.prepare("SELECT * FROM answer_part_marks").all()).toHaveLength(0);
    s.db.exec("DROP TRIGGER fail_attempt");
    expect((await s.post(reply(token), "mark")).status).toBe(200);
    expect(s.db.prepare("SELECT * FROM answers").all()).toHaveLength(1);
  } finally {
    s.db.close();
  }
});
it("holds off concurrent submissions and discards a provider result after course replacement", async () => {
  let send!: (reply: { text: string }) => void;
  let begin!: () => void;
  const pending = new Promise<{ text: string }>((resolve) => {
    send = resolve;
  });
  const started = new Promise<void>((resolve) => {
    begin = resolve;
  });
  let calls = 0;
  const s = await setup({
    async complete() {
      if (++calls === 1) return { text: draft("First") };
      begin();
      return pending;
    },
  });
  try {
    const { token } = (await (await s.post()).json()) as { token: string };
    const request = s.post(reply(token), "mark");
    await started;
    expect((await s.post(reply(token), "mark")).status).toBe(503);
    await s.store.save(emptyStudentData("dev"));
    send({ text: mark(1) });
    expect((await request).status).toBe(409);
    expect(calls).toBe(2);
    expect(s.db.prepare("SELECT * FROM answers").all()).toHaveLength(0);
  } finally {
    s.db.close();
  }
});

it("rejects a malformed draft without stranding a pending question or losing a later retry", async () => {
  const llm = new FakeLlm([draft("Broken \ud800"), draft("Good"), mark(1)]);
  const s = await setup(llm);
  try {
    expect((await s.post()).status).toBe(409);
    expect(s.db.prepare("SELECT * FROM practice_questions").all()).toEqual([]);
    expect(s.db.prepare("SELECT * FROM questions").all()).toEqual([]);
    const { token } = (await (await s.post()).json()) as { token: string };
    expect((await s.post(reply(token, "\ud800"), "mark")).status).toBe(409);
    expect(llm.requests).toHaveLength(2);
    expect((await s.post(reply(token), "mark")).status).toBe(200);
  } finally {
    s.db.close();
  }
});

it("does not mix database learners or reveal a pending question on an ambiguous install", async () => {
  const llm = new FakeLlm([draft("First")]);
  const s = await setup(llm);
  try {
    const { token } = (await (await s.post()).json()) as { token: string };
    s.db.exec(
      "INSERT INTO learners (id,created_at,updated_at) SELECT 'other',created_at,updated_at FROM learners",
    );
    expect((await s.post()).status).toBe(409);
    expect((await s.post(reply(token), "mark")).status).toBe(409);
    expect(llm.requests).toHaveLength(1);
  } finally {
    s.db.close();
  }
});

it("shares topic progress and the exam date with chat across restarts", async () => {
  const llm = new FakeLlm([draft("First"), mark(1)]);
  const s = await setup(llm, join(mkdtempSync(join(tmpdir(), "study-")), "study.db"));
  try {
    const initial = await s.post({}, "progress");
    expect(initial.headers.get("cache-control")).toBe("no-store");
    expect(await initial.json()).toMatchObject({ answered: 0, examDate: null });
    const date = "2030-06-15";
    expect((await s.post({ date }, "exam-date")).status).toBe(200);
    expect(llm.requests).toHaveLength(0);
    const { token } = (await (await s.post()).json()) as { token: string };
    expect((await s.post(reply(token), "mark")).status).toBe(200);
    s.reopen();
    const chat = await openChatStudy(s.db, await loadTunables(), () => s.store.load("dev"));
    expect(await chat.progress()).toMatchObject({ examDate: date, answered: 1 });
    await chat.setExamDate("2030-06-16");
    expect(await (await s.post({}, "progress")).json()).toMatchObject({
      examDate: "2030-06-16",
      answered: 1,
      topics: expect.arrayContaining([
        expect.objectContaining({
          attempts: 1,
          topic: expect.any(String),
          chanceNow: expect.any(Number),
        }),
      ]),
    });
  } finally {
    s.db.close();
  }
});

it("rejects invalid dates, other origins and stale progress requests", async () => {
  const s = await setup(new FakeLlm([]));
  try {
    for (const date of [null, "2027-02-29", "tomorrow", "2027-13-01"])
      expect((await s.post({ date }, "exam-date")).status).toBe(400);
    const input = { date: "2028-02-29" };
    expect((await s.post(input, "exam-date", "https://other.invalid")).status).toBe(403);
    await s.store.save(emptyStudentData("dev"));
    expect((await s.post(input, "exam-date")).status).toBe(409);
    expect((await s.post({}, "progress")).status).toBe(409);
    expect(s.db.prepare("SELECT * FROM exam_dates").all()).toHaveLength(0);
  } finally {
    s.db.close();
  }
});

// A photo of working is marked by the student's model and never stored (#705, #730).
const photo = { mediaType: "image/png", data: "aGVsbG8=" };
const photoReply = (token: string, extra: object = {}) => ({
  token,
  answer: "",
  responseTimeMs: 4000,
  consent: true,
  photo,
  ...extra,
});

it("marks a photo of working with a model that reads images, and stores no photo", async () => {
  const llm = new FakeLlm([draft("First"), mark(1)], { supportsImages: true });
  const s = await setup(llm);
  const first = (await (await s.post()).json()) as { token: string };
  const response = await s.post(photoReply(first.token), "mark");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ score: 1, fileName: "L1.pdf" });
  expect(llm.requests.at(-1)!.messages[0]!.images).toEqual([photo]);
  const learner = new TutorLog(s.db).localLearner();
  const [attempt] = new AttemptStore(s.db).attemptsWithQuestions(learner);
  expect(attempt!.response).toBe("(photo of working)");
  const dump = JSON.stringify(
    s.db
      .prepare("SELECT * FROM answers")
      .all()
      .concat(s.db.prepare("SELECT * FROM questions").all()),
  );
  expect(dump).not.toContain(photo.data);
  // A lost reply is replayed without marking again.
  expect(await (await s.post(photoReply(first.token), "mark")).json()).toMatchObject({ score: 1 });
  expect(llm.requests).toHaveLength(2);
});

it("saves nothing and asks for typing when the model can't read photos", async () => {
  const llm = new FakeLlm([draft("First"), mark(1)]);
  const s = await setup(llm);
  const first = (await (await s.post()).json()) as { token: string };
  expect(await (await s.post(photoReply(first.token), "mark")).json()).toEqual({
    unsupported: "Your model can't read photos. Type your answer instead.",
  });
  expect(new AttemptStore(s.db).attemptsWithQuestions(new TutorLog(s.db).localLearner())).toEqual(
    [],
  );
  // The same question can still be answered by typing.
  expect((await s.post(reply(first.token), "mark")).status).toBe(200);
});

it("refuses a malformed photo, or a photo sent with typed text", async () => {
  const llm = new FakeLlm([draft("First")], { supportsImages: true });
  const s = await setup(llm);
  const first = (await (await s.post()).json()) as { token: string };
  for (const extra of [
    { answer: "typed too" },
    { photo: { mediaType: "image/tiff", data: "aGVsbG8=" } },
    { photo: { mediaType: "image/png", data: "" } },
    { photo: { mediaType: "image/png", data: "aGVsbG8=", name: "x.png" } },
    { photo: "aGVsbG8=" },
  ]) {
    expect((await s.post(photoReply(first.token, extra), "mark")).status).toBe(400);
  }
  expect(llm.requests).toHaveLength(1);
});

it("records time on feedback once per answer, and leaves it empty when not reported", async () => {
  const llm = new FakeLlm([draft("First"), mark(0), draft("Second"), mark(1), draft("Third")]);
  const s = await setup(llm);
  const times = () =>
    s.db.prepare("SELECT feedback_time_ms AS ms FROM answers ORDER BY id").all() as {
      ms: number | null;
    }[];
  const first = (await (await s.post()).json()) as { token: string };
  expect(
    (await s.post({ consent: true, token: first.token, feedbackTimeMs: 5 }, "feedback-time"))
      .status,
  ).toBe(409);
  await s.post(reply(first.token), "mark");
  const time = (ms: number) => ({ consent: true, token: first.token, feedbackTimeMs: ms });
  expect(await (await s.post(time(8123.6), "feedback-time")).json()).toEqual({ saved: true });
  // A second report, such as after a re-render, does not restart the timing.
  expect(await (await s.post(time(10), "feedback-time")).json()).toEqual({ saved: false });
  expect((await s.post(time(-1), "feedback-time")).status).toBe(400);
  const second = (await (await s.post()).json()) as { token: string };
  await s.post(reply(second.token), "mark");
  expect(times()).toEqual([{ ms: 8124 }, { ms: null }]);
});

it("opens a new course with the placement check, without a lesson, and lets the learner skip it", async () => {
  const llm = new FakeLlm([draft("Check"), draft("Taught")]);
  const s = await setup(llm, ":memory:", true);
  const check = (await (await s.post()).json()) as { lesson?: string };
  expect(check).toMatchObject({ prompt: "Check", placement: true });
  expect(check.lesson).toBeUndefined();
  expect((await s.post({ consent: true }, "end-placement")).status).toBe(200);
  const taught = await (await s.post()).json();
  expect(taught).toMatchObject({ prompt: "Taught", lesson: expect.any(String) });
  expect(taught).not.toHaveProperty("placement");
  expect((await s.post({ consent: true, carryOn: false })).status).toBe(400);
});

it("suggests a break after a long answer and not again once the learner carries on", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const llm = new FakeLlm([
      draft("First"),
      mark(1),
      draft("Second"),
      mark(1),
      draft("Third"),
      mark(1),
      draft("Fourth"),
    ]);
    const s = await setup(llm);
    const first = (await (await s.post()).json()) as { token: string };
    vi.setSystemTime(Date.now() + 30_000);
    const quick = await (await s.post(reply(first.token), "mark")).json();
    expect(quick).not.toHaveProperty("stopSuggestion");
    const second = (await (await s.post()).json()) as { token: string };
    // An hour on this answer: a break now gives more than carrying on.
    const hour = 60 * 60_000;
    vi.setSystemTime(Date.now() + hour);
    const timed = { ...reply(second.token), responseTimeMs: hour };
    const slow = (await (await s.post(timed, "mark")).json()) as {
      stopSuggestion?: object;
    };
    expect(slow.stopSuggestion).toMatchObject({ reason: "break" });
    const third = (await (await s.post({ consent: true, carryOn: true })).json()) as {
      token: string;
    };
    vi.setSystemTime(Date.now() + 60_000);
    const kept = await (await s.post(reply(third.token), "mark")).json();
    expect(kept).not.toHaveProperty("stopSuggestion");
  } finally {
    vi.useRealTimers();
  }
});
it("does not count a question left waiting overnight as work", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const s = await setup(new FakeLlm([draft("First"), mark(1)]));
    const first = (await (await s.post()).json()) as { token: string };
    vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
    const marked = await (await s.post(reply(first.token), "mark")).json();
    expect(marked).toMatchObject({ score: 1 });
    expect(marked).not.toHaveProperty("stopSuggestion");
  } finally {
    vi.useRealTimers();
  }
});

it("takes an idle stretch out of a long answer, and refuses one longer than the answer", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const s = await setup(new FakeLlm([draft("First"), mark(1)]));
    const first = (await (await s.post()).json()) as { token: string };
    const hour = 60 * 60_000;
    vi.setSystemTime(Date.now() + hour);
    const timed = { ...reply(first.token), responseTimeMs: hour };
    for (const idleMs of [hour + 1, -1, "1"])
      expect((await s.post({ ...timed, idleMs }, "mark")).status).toBe(400);
    const marked = await (await s.post({ ...timed, idleMs: hour - 60_000 }, "mark")).json();
    expect(marked).toMatchObject({ score: 1 });
    expect(marked).not.toHaveProperty("stopSuggestion");
  } finally {
    vi.useRealTimers();
  }
});

it("explains the topic without the answer, and moving on is a recorded skip, not a wrong answer", async () => {
  const llm = new FakeLlm([draft("First"), draft("Second")]);
  const s = await setup(llm);
  try {
    expect((await s.post({}, "example")).status).toBe(200);
    const first = (await (await s.post()).json()) as { token: string };
    const body = { consent: true, token: first.token };
    // Skipping happens through Explain: there is no move-on before it.
    expect((await s.post(body, "move-on")).status).toBe(409);
    expect((await s.post({ ...body, extra: 1 }, "explain")).status).toBe(400);
    const shown = await s.post(body, "explain");
    expect(shown.status).toBe(200);
    const { lesson } = (await shown.json()) as { lesson: string };
    expect(lesson).toMatch(/^<article class="vanilla-lesson vanilla-lesson-text">/u);
    expect(lesson).not.toContain("Private solution");
    expect((await s.post(body, "explain")).status).toBe(200);
    expect(await (await s.post(body, "move-on")).json()).toEqual({ moved: true });
    const rows = s.db
      .prepare("SELECT outcome, shown_at, moved_on_at FROM question_explanations")
      .all() as { outcome: string; shown_at: string; moved_on_at: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.outcome).toBe("skipped");
    expect(rows[0]!.shown_at).toMatch(/Z$/u);
    expect(Date.parse(rows[0]!.moved_on_at)).toBeGreaterThanOrEqual(Date.parse(rows[0]!.shown_at));
    for (const table of ["answers", "answer_part_marks"])
      expect(s.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    // Only the question that waits can be explained or moved on from.
    expect((await s.post(body, "explain")).status).toBe(409);
    const second = (await (await s.post()).json()) as { token: string; prompt: string };
    expect(second.token).not.toBe(first.token);
    expect(second.prompt).toBe("Second");
  } finally {
    s.db.close();
  }
});
it("does not explain the placement check", async () => {
  const llm = new FakeLlm([draft("Check")]);
  const s = await setup(llm, ":memory:", true);
  try {
    expect((await s.post({}, "example")).status).toBe(200);
    const check = (await (await s.post()).json()) as { token: string; placement?: boolean };
    expect(check.placement).toBe(true);
    expect((await s.post({ consent: true, token: check.token }, "explain")).status).toBe(409);
  } finally {
    s.db.close();
  }
});
it("stores an answer after Explain as helped", async () => {
  const llm = new FakeLlm([draft("First"), mark(1), draft("Second"), mark(1), draft("Third")]);
  const s = await setup(llm);
  try {
    expect((await s.post({}, "example")).status).toBe(200);
    const first = (await (await s.post()).json()) as { token: string };
    expect((await s.post(reply(first.token), "mark")).status).toBe(200);
    const second = (await (await s.post()).json()) as { token: string };
    // Helped either way on this course; the core tests cover a topic seen before.
    expect((await s.post({ consent: true, token: second.token }, "explain")).status).toBe(200);
    expect((await s.post(reply(second.token), "mark")).status).toBe(200);
    const rows = s.db
      .prepare("SELECT helped, help_origin FROM answer_step_evidence ORDER BY rowid")
      .all();
    expect(rows).toEqual([
      { helped: 1, help_origin: "lesson" },
      { helped: 1, help_origin: "lesson" },
    ]);
    expect(s.db.prepare("SELECT outcome FROM question_explanations").all()).toEqual([
      { outcome: "answered" },
    ]);
  } finally {
    s.db.close();
  }
});
