import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ContestedMarks,
  emptyStudentData,
  gradeReview,
  loadTunables,
  openChatStudy,
  openDatabase,
  PracticeConflict,
  type StudentData,
} from "../src/index.js";
import { PracticeStore } from "../src/db/practice-store.js";
import { practiceSnapshot, TutorLog } from "../src/index.js";

function course(): StudentData {
  const data = emptyStudentData("dev");
  data.map.items = [
    {
      id: "area",
      label: "Area of a rectangle",
      sourceQuote: "The area of a rectangle is its length times its width.",
      source: { fileName: "L1.pdf", pages: [2] },
    },
    {
      id: "volume",
      label: "Volume of a cuboid",
      sourceQuote: "The volume of a cuboid is its base area times its height.",
      source: { fileName: "L2.pdf", pages: [1] },
    },
  ];
  return data;
}

const mark = (score: number) => ({
  marked: {
    question: "What is the area of a 3 by 4 rectangle?",
    answer: "12",
    score,
    markingConfidence: 0.9,
    feedback: "Right.",
  },
});

async function setup(data: StudentData | null = course()) {
  const db = openDatabase(":memory:");
  const study = await openChatStudy(db, await loadTunables(), async () => data);
  const history = () =>
    new PracticeStore(db, new TutorLog(db).localLearner(), practiceSnapshot(data!)).history();
  return { db, study, history };
}

it("returns a brief, keeps it until answered, and stores the chat model's mark with timing", async () => {
  const { study, history } = await setup();
  const t0 = new Date("2027-01-10T09:00:00Z");
  const first = await study.next(undefined, t0);
  expect(first).toMatchObject({ done: false, fileName: expect.stringMatching(/L[12]\.pdf/u) });
  expect(await study.next(undefined, t0)).toEqual(first);
  const second = await study.next(mark(1), new Date(t0.getTime() + 30_000));
  expect(second).toMatchObject({ done: false });
  const saved = history();
  expect(saved).toHaveLength(1);
  expect(saved[0]!.score).toBe(1);
});

it("records a skip without a mark and leaves the skipped topic out of the next pick", async () => {
  const { study, history, db } = await setup();
  const first = await study.next();
  if (!("topic" in first)) throw new Error("Expected a brief");
  const next = await study.next({ skipped: true });
  if (!("topic" in next)) throw new Error("Expected a brief");
  expect(next.topic).not.toBe(first.topic);
  expect(history()).toHaveLength(0);
  expect(db.prepare("SELECT body FROM notes").all()).toEqual([
    { body: "Skipped a question in chat." },
  ]);
});

it("rejects a mark or skip with no question waiting, and reports a missing course", async () => {
  const { study } = await setup();
  await expect(study.next(mark(1))).rejects.toBeInstanceOf(PracticeConflict);
  await expect(study.next({ skipped: true })).rejects.toBeInstanceOf(PracticeConflict);
  const empty = await setup(null);
  expect(await empty.study.next()).toEqual({ noCourse: true });
});

it("saves the exam date for the course and reports progress weakest first", async () => {
  const { study } = await setup();
  await expect(study.setExamDate("next June")).rejects.toBeInstanceOf(PracticeConflict);
  expect(await study.setExamDate("2027-06-01")).toBe(true);
  // Answers are stamped with the real clock, so read progress at the real time.
  await study.next();
  await study.next(mark(1));
  const progress = (await study.progress())!;
  expect(progress).toMatchObject({ examDate: "2027-06-01", answered: 1 });
  expect(progress.topics).toHaveLength(2);
  expect(progress.topics.at(-1)).toMatchObject({ attempts: 1, learned: false });
  expect(progress.topics[0]!.chanceNow).toBeLessThan(progress.topics[1]!.chanceNow);
});

// Rows are ordered by their save time, so let the clock move between saves.
const tick = () => new Promise((resolve) => setTimeout(resolve, 2));

it("keeps several named exams, the latest per name, and picks with all of them", async () => {
  const { study } = await setup();
  await expect(study.setExamDate("2027-06-01", { importance: 2 })).rejects.toBeInstanceOf(
    PracticeConflict,
  );
  await expect(
    study.setExamDate("2027-06-01", { name: "Paper 1", importance: -1 }),
  ).rejects.toBeInstanceOf(PracticeConflict);
  expect(await study.setExamDate("2027-05-01", { name: "Paper 1" })).toBe(true);
  await tick();
  expect(await study.setExamDate("2027-06-10", { name: "Paper 2", importance: 2 })).toBe(true);
  await tick();
  expect(await study.setExamDate("2027-05-20", { name: "Paper 1", importance: 1 })).toBe(true);
  const progress = (await study.progress())!;
  expect(progress.exams).toEqual([
    { name: "Paper 1", date: "2027-05-20", importance: 1 },
    { name: "Paper 2", date: "2027-06-10", importance: 2 },
  ]);
  // A past exam is kept but not scored; the pick still works.
  expect(await study.setExamDate("2020-01-01", { name: "Mock" })).toBe(true);
  // Without the placement test, so the selector makes the pick with the exams.
  expect(await study.next({ endPlacement: true })).toMatchObject({ done: false, placement: false });
});

it("keeps one unnamed exam date alongside named exams", async () => {
  const { study } = await setup();
  await study.setExamDate("2027-06-01");
  await tick();
  await study.setExamDate("2027-07-01", { name: "Resit" });
  const progress = (await study.progress())!;
  expect(progress.examDate).toBe("2027-06-01");
  expect(progress.exams.map((e) => e.name)).toEqual([null, "Resit"]);
});

it("marks a never-studied topic as a lesson and later turns as practice", async () => {
  const data = course();
  data.map.items = data.map.items.slice(0, 1);
  const { study } = await setup(data);
  expect(await study.next({ endPlacement: true })).toMatchObject({ done: false, lesson: true });
  expect(await study.next(mark(0))).toMatchObject({ done: false, lesson: false });
});

it("stores a correct answer after a lesson as helped, so it is not graded as unaided recall", async () => {
  const data = course();
  data.map.items = data.map.items.slice(0, 1);
  const { study, history } = await setup(data);
  const t0 = new Date("2027-01-10T09:00:00Z");
  expect(await study.next({ endPlacement: true }, t0)).toMatchObject({ lesson: true });
  // The model marker gives no verdict, so the answer is correct but unverified.
  await study.next(mark(1), t0);
  const [turn] = history();
  expect(turn!.score).toBe(1);
  expect(turn!.evidence).toEqual({ helped: true });
  const graded = gradeReview(turn!.evidence);
  expect(graded.grade).toBeUndefined();
  // Even a recalled verdict after a lesson is deferred, not Good.
  expect(gradeReview({ ...turn!.evidence, retrieval: "recalled" }).deferred).toBe(
    "assisted-success",
  );
});

afterEach(() => vi.restoreAllMocks());

const past = (itemId: string, answeredOn: string, score = 1) => ({
  itemId,
  question: "State the rule.",
  answer: "Length times width.",
  score,
  markingConfidence: 0.9,
  feedback: "",
  answeredOn,
});

it("lists the course topics for matching old work", async () => {
  const { study } = await setup();
  expect(await study.topics()).toEqual([
    { id: "area", label: "Area of a rectangle" },
    { id: "volume", label: "Volume of a cuboid" },
  ]);
});

it("imports old marked answers so the next pick moves on from what is already known", async () => {
  // A middle draw makes Thompson sampling use each belief's mean.
  vi.spyOn(Math, "random").mockReturnValue(0.75);
  const now = new Date();
  const day = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  const fresh = await setup();
  const { study, history } = await setup();
  // An exam tomorrow, so the pick does not hinge on forgetting before it.
  for (const s of [fresh.study, study]) await s.setExamDate(day(1));
  // Without the placement test, so the selector makes the pick.
  const first = await fresh.study.next({ endPlacement: true }, now);
  if (!("topic" in first)) throw new Error("Expected a brief");
  const known = course().map.items.find((i) => i.label === first.topic)!.id;
  // Eight right answers a week apart, as from a term of supervisions.
  for (const n of [-56, -49, -42, -35, -28, -21, -14, -7])
    expect(await study.recordPast(past(known, day(n)), now)).toBe(true);
  expect(history().map((h) => h.itemId)).toEqual(Array(8).fill(known));
  const next = await study.next({ endPlacement: true }, now);
  if (!("topic" in next)) throw new Error("Expected a brief");
  expect(next.topic).not.toBe(first.topic);
});

it("replays imports in date order and leaves a waiting brief in place", async () => {
  const { study, history } = await setup();
  const brief = await study.next();
  await study.recordPast(past("volume", "2026-11-02", 0));
  await study.recordPast(past("area", "2026-11-01", 1));
  expect(history().map((h) => [h.itemId, h.answeredAt.toISOString()])).toEqual([
    ["area", "2026-11-01T00:00:00.000Z"],
    ["volume", "2026-11-02T00:00:00.000Z"],
  ]);
  // The same brief waits; it is no longer a lesson once its topic has history.
  expect(await study.next()).toMatchObject({ topic: (brief as { topic: string }).topic });
  await study.next(mark(1));
  expect(history()).toHaveLength(3);
});

it("rejects an unknown topic, a bad date and a future date", async () => {
  const { study, history } = await setup();
  await expect(study.recordPast(past("nope", "2026-11-01"))).rejects.toBeInstanceOf(
    PracticeConflict,
  );
  await expect(study.recordPast(past("area", "1 Nov"))).rejects.toBeInstanceOf(PracticeConflict);
  await expect(
    study.recordPast(past("area", "2027-01-02"), new Date("2027-01-01T12:00:00Z")),
  ).rejects.toBeInstanceOf(PracticeConflict);
  expect(history()).toHaveLength(0);
  expect(await (await setup(null)).study.recordPast(past("area", "2026-11-01"))).toBe(false);
});

it("runs a placement test first: asks without teaching, then teaches what was missed", async () => {
  const { study, history } = await setup();
  const first = await study.next();
  expect(first).toMatchObject({ done: false, placement: true, lesson: false });
  const second = await study.next(mark(0));
  expect(second).toMatchObject({ done: false, placement: true, lesson: false });
  if (!("topic" in first) || !("topic" in second)) throw new Error("Expected briefs");
  expect(second.topic).not.toBe(first.topic);
  // Both items asked, so placement ends and practice starts with a lesson.
  const third = await study.next(mark(1));
  expect(third).toMatchObject({ done: false, placement: false, lesson: true });
  expect(history().map((h) => h.kind)).toEqual(["placement", "placement"]);
});

it("numbers placement questions and sends the passage only to teach or after the answer", async () => {
  const { study } = await setup();
  const first = await study.next();
  // Two items, fewer than the check's length (C6), so the check asks at most two.
  expect(first).toMatchObject({ placement: true, placementCheck: { number: 1, of: 2 } });
  expect(first).not.toHaveProperty("sourceQuote");
  expect(await study.waiting()).toEqual(first);
  const reference = await study.reference();
  if (!("topic" in first)) throw new Error("Expected a brief");
  expect(reference).toMatchObject({
    topic: first.topic,
    passage: expect.stringMatching(/area|volume/u),
  });
  // Looking at the reference changes nothing: the same question still waits.
  expect(await study.next()).toEqual(first);
  const second = await study.next(mark(0));
  expect(second).toMatchObject({ placement: true, placementCheck: { number: 2, of: 2 } });
  expect(second).not.toHaveProperty("sourceQuote");
  // Practice opens with a lesson, which teaches from the passage.
  const lesson = await study.next(mark(1));
  expect(lesson).toMatchObject({ lesson: true, sourceQuote: expect.any(String) });
  expect(lesson).not.toHaveProperty("placementCheck");
  // Once taught, a question on the same item carries no passage.
  const briefs = [];
  for (let i = 0; i < 4; i++) briefs.push(await study.next(mark(1)));
  const reviews = briefs.filter((b) => "lesson" in b && !b.lesson);
  expect(reviews.length).toBeGreaterThan(0);
  for (const review of reviews) {
    expect(review).toMatchObject({ placement: false });
    expect(review).not.toHaveProperty("sourceQuote");
  }
});

it("has no waiting brief or reference without a pending question", async () => {
  const { study } = await setup();
  expect(await study.waiting()).toBeUndefined();
  await expect(study.reference()).rejects.toBeInstanceOf(PracticeConflict);
  const empty = await setup(null);
  expect(await empty.study.waiting()).toBeUndefined();
  await expect(empty.study.reference()).rejects.toBeInstanceOf(PracticeConflict);
});

it("ends the placement test when the learner asks, and keeps it ended", async () => {
  const { study } = await setup();
  expect(await study.next()).toMatchObject({ placement: true });
  expect(await study.next({ endPlacement: true })).toMatchObject({
    placement: false,
    lesson: true,
  });
  await study.next(mark(1));
  expect(await study.next()).toMatchObject({ placement: false });
});

describe("the session stop rule in chat (ADR-0054)", () => {
  const MINUTE = 60_000;
  // Briefs are stamped with the real clock, so answer times count from now.
  const after = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

  async function practising() {
    const setupResult = await setup();
    // Skip the placement check, so the selector picks and predicts each turn.
    await setupResult.study.next({ endPlacement: true });
    return setupResult;
  }

  it("leaves a quick session without a suggestion", async () => {
    const { study } = await practising();
    const next = await study.next(mark(1), after(0.5));
    expect(next).toMatchObject({ done: false });
    expect(next).not.toHaveProperty("stopSuggestion");
  });

  it("suggests a break after a long stretch of work, in plain words", async () => {
    const { study, db } = await practising();
    // An hour on one answer lowers focus until a break beats carrying on.
    const next = await study.next(mark(1), after(60));
    expect(next).toMatchObject({
      done: false,
      stopSuggestion: { reason: "break", message: expect.stringMatching(/break/u) },
    });
    // The session's state is kept for the next tool call.
    const row = db.prepare("SELECT suggestion, answers FROM chat_study_sessions").get()!;
    expect(row.suggestion).toBe("break");
    expect(JSON.parse(row.answers as string)).toHaveLength(1);
  });

  it("carries on past a suggestion and does not repeat it while it holds", async () => {
    const { study } = await practising();
    await study.next(mark(1), after(60));
    // Without carrying on, the next answer suggests it again.
    expect(await study.next(mark(1), after(61))).toHaveProperty("stopSuggestion.reason", "break");
    // The learner keeps going: the waiting brief comes back with no suggestion...
    const kept = await study.next(undefined, after(61), true);
    expect(kept).toMatchObject({ done: false });
    expect(kept).not.toHaveProperty("stopSuggestion");
    // ...and the same reason is not suggested again while it still holds.
    const later = await study.next(mark(1), after(62));
    expect(later).toMatchObject({ done: false });
    expect(later).not.toHaveProperty("stopSuggestion");
  });

  it("starts a fresh session when called with nothing to save, timing a waiting brief from then", async () => {
    const { study } = await practising();
    await study.next(mark(1), after(60));
    await study.next(undefined, after(120));
    const next = await study.next(mark(1), after(120.5));
    expect(next).not.toHaveProperty("stopSuggestion");
  });
});

describe("marking in code in the study loop (#744)", () => {
  // The model's question object may name its own item; it is bound to the brief.
  const choice = {
    version: 1,
    format: "multiple-choice",
    answerType: "single-choice",
    prompt: "What is the area of a 2 by 3 rectangle?",
    itemIds: ["whatever"],
    rubric: [{ itemId: "whatever", criteria: "Multiply the sides", marks: 1 }],
    options: ["5", "6", "10"],
    correctOption: 1,
    misconceptions: ["Adds the sides instead of multiplying", null, null],
  } as const;
  const numerical = {
    version: 1,
    format: "free-text",
    answerType: "numerical",
    prompt: "Find the area of a 2 by 3 rectangle.",
    itemIds: ["whatever"],
    rubric: [
      {
        itemId: "whatever",
        criteria: "Multiply the sides",
        marks: 1,
        numerical: {
          source: "Derived: 2 × 3",
          value: { equals: "6" },
          precision: null,
          unit: { kind: "none" },
        },
      },
    ],
  } as const;
  const answered = (spec: object, answer: string, selectedOption?: number) => ({
    marked: {
      question: "Q",
      answer,
      // The model's own mark, which code overrides.
      score: 1,
      markingConfidence: 0.5,
      feedback: "Looks right.",
      spec,
      ...(selectedOption === undefined ? {} : { selectedOption }),
    },
  });

  it("replaces the model's mark with code's for a wrong choice and keeps the misconception", async () => {
    const { study, history } = await setup();
    await study.next({ endPlacement: true });
    const brief = await study.next(answered(choice, "5", 0) as never);
    expect(brief).toMatchObject({
      done: false,
      codeMark: { score: 0, misconception: "Adds the sides instead of multiplying" },
    });
    expect(history().at(-1)).toMatchObject({ score: 0 });
  });

  it("marks a numerical answer in code", async () => {
    const { study, history } = await setup();
    await study.next({ endPlacement: true });
    const brief = await study.next(answered(numerical, "6") as never);
    expect(brief).toMatchObject({ codeMark: { score: 1 } });
    expect(history().at(-1)).toMatchObject({ score: 1 });
  });

  it("keeps the model's mark when there is no question object", async () => {
    const { study } = await setup();
    await study.next({ endPlacement: true });
    const brief = await study.next(mark(0.5));
    expect(brief).not.toHaveProperty("codeMark");
  });
});

// B2 and C1 are unset in tunables.yaml (#306). The values below are synthetic
// test inputs that switch the topic layer on, not proposed settings.
it("reports progress through the topic layer", async () => {
  const tunables = await loadTunables();
  const progressWith = async (overrides: Record<string, number>) => {
    const data = course();
    data.map.items[0]!.topicId = "rectangles";
    data.map.items[1]!.topicId = "cuboids";
    data.map.edges = [{ from: "area", to: "volume", confidence: 1, source: "stated" }];
    let set = {};
    for (const [id, value] of Object.entries(overrides))
      set = tunables.withOverride(set, id, "manual", value);
    data.learner.tunableOverrides = set;
    const study = await openChatStudy(openDatabase(":memory:"), tunables, async () => data);
    await study.recordPast(past("area", "2026-11-01", 1), new Date("2026-11-01T10:00:00Z"));
    const p = (await study.progress(new Date("2026-11-02T09:00:00Z")))!;
    return p.topics.find((t) => t.topic === "Volume of a cuboid")!.chanceNow;
  };
  const unset = await progressWith({});
  const shifted = await progressWith({ B2: 0.5, C1: 0.5 });
  // A right answer on the prerequisite raises the untested item's estimate.
  expect(shifted).toBeGreaterThan(unset);
});

it("reads a contested answer as contested evidence and a missing difficulty as null", async () => {
  const { study, history, db } = await setup();
  await study.next();
  await study.next(mark(1));
  // A placement turn has no lesson before it, so it is known to be unhelped.
  expect(history()[0]!.evidence).toEqual({ helped: false });
  // Contest the answer behind the first history row. Other answers may share its millisecond.
  const answer = db
    .prepare(
      `SELECT p.answer_id AS id FROM practice_questions p
       JOIN answers a ON a.learner_id = p.learner_id AND a.id = p.answer_id
       WHERE p.answer_id IS NOT NULL
       ORDER BY COALESCE(p.answered_at, a.created_at), p.position LIMIT 1`,
    )
    .get() as { id: string };
  new ContestedMarks(db).contest(new TutorLog(db).localLearner(), answer.id);
  expect(history()[0]!.evidence).toEqual({ helped: false, contested: true });
  db.exec("UPDATE questions SET difficulty = NULL");
  expect(history()[0]!.question.difficulty).toBeNull();
});
