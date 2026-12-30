// Exam question mode (ADR-0169) on the fixture course, whose paper has one
// question worth 1 + 2 marks.
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  emptyMap,
  emptyStudentData,
  extractMap,
  FakeLlm,
  loadTunables,
  MapStore,
  openChatStudy,
  openDatabase,
  openExamPractice,
  openPractice,
  practiceSnapshot,
  TutorLog,
  type ExtractedCourse,
  type LlmClient,
  type StudentData,
} from "../src/index.js";
import { examLayouts, examTopics } from "../src/questions/exam-question.js";
import { geometryCourse } from "./fixtures/geometry/course.js";

const SECRET = "Private model answer";
const part = (prompt: string, rubric: [string, number][], difficulty = 0) => ({
  prompt,
  difficulty,
  rubric: rubric.map(([topic, marks]) => ({ topic, marks, criteria: `${SECRET} ${topic}` })),
});
const question = (parts: unknown[], stem = "A crate is packed with tiles.") =>
  JSON.stringify({ stem, parts });
const GOOD = question([
  part("Find the area of one tile.", [["t1", 1]], -1),
  part(
    "Work out how many layers fit.",
    [
      ["t1", 1],
      ["t2", 1],
    ],
    1,
  ),
]);
const mark = (scores: number[]) =>
  JSON.stringify({
    parts: scores.map((score, i) => ({
      itemId: `target${i + 1}`,
      score,
      feedback: "Checked.",
      markingConfidence: 0.8,
      retrieval: score === 1 ? "recalled" : "recall-failure",
    })),
  });

let db: DatabaseSync;
let data: StudentData;
beforeEach(() => {
  db = openDatabase(":memory:");
});
afterEach(() => db.close());

async function open(llm: LlmClient, papers = true) {
  if (!data?.map.items.length) {
    const fixture = geometryCourse();
    await extractMap(fixture.llm, fixture.documents, emptyMap(), {
      async save(course) {
        built = course;
      },
    });
    data = emptyStudentData("dev");
    data.map = built.map;
  }
  if (papers) {
    const store = new MapStore(db, new TutorLog(db).localLearner(), "dev");
    if (!store.read()) await store.save(built);
  }
  return openExamPractice(
    db,
    llm,
    await loadTunables(),
    async () => data,
    async () => [],
    { random: () => 0 },
  );
}
let built: ExtractedCourse;
const history = async () => {
  const study = await openChatStudy(db, await loadTunables(), async () => data);
  return (await study.progress())!.topics;
};
const t0 = new Date("2026-12-30T12:00:00Z");
const later = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);

describe("setting a question", () => {
  it("follows a paper's mark layout and sends none of the paper's wording", async () => {
    const llm = new FakeLlm([GOOD]);
    const exam = await open(llm);
    const sitting = await exam.start(36, () => t0);
    expect(sitting).toMatchObject({ marks: 3, timeLimitMinutes: 36, handedIn: false });
    expect(sitting.parts.map(({ label, marks }) => [label, marks])).toEqual([
      ["(a)", 1],
      ["(b)", 2],
    ]);
    const sent = JSON.stringify(llm.requests);
    expect(JSON.parse(llm.requests[0]!.messages[0]!.content).partMarks).toEqual([1, 2]);
    expect(sent).not.toContain("6 cm long");
    expect(sent).not.toContain("area of its base");
    // Nor does the learner see the rubric before handing in.
    expect(JSON.stringify([sitting, exam.overview(t0)])).not.toContain(SECRET);
  });

  it.each([
    ["the marks don't add up", question([part("A", [["t1", 2]]), part("B", [["t2", 2]])])],
    ["a part is missing", question([part("A", [["t1", 1]])])],
    ["a topic isn't supplied", question([part("A", [["t9", 1]]), part("B", [["t2", 2]])])],
    ["one topic is all it tests", question([part("A", [["t1", 1]]), part("B", [["t1", 2]])])],
    [
      "it gives the answer away",
      question([part(`A ${SECRET} t1`, [["t1", 1]]), part("B", [["t2", 2]])]),
    ],
    [
      "it copies the paper",
      question(
        [part("Find the area of its base. [1 mark]", [["t1", 1]]), part("B", [["t2", 2]])],
        "1. A cuboid measures 6 cm long, 4 cm wide and 3 cm high. (a)",
      ),
    ],
  ])("asks again when %s", async (_, bad) => {
    const llm = new FakeLlm([bad, GOOD]);
    const sitting = await (await open(llm)).start(null, () => t0);
    expect(sitting.stem).toBe("A crate is packed with tiles.");
    expect(llm.requests).toHaveLength(2);
  });

  it("keeps one question open, with its answers and its clock", async () => {
    const llm = new FakeLlm([GOOD]);
    const { token } = await (await open(llm)).start(null, () => t0);
    (await open(llm)).save(token, ["6 cm²", ""]);
    const again = await open(llm);
    expect(await again.start(10, () => later(5))).toMatchObject({
      token,
      elapsedMs: 5 * 60_000,
      timeLimitMinutes: null,
    });
    expect(again.overview(later(5)).sitting!.parts.map((p) => p.answer)).toEqual(["6 cm²", ""]);
    expect(llm.requests).toHaveLength(1);
  });

  it("isn't offered without a past paper", async () => {
    const exam = await open(new FakeLlm([]), false);
    expect(exam.overview().available).toBe(false);
    await expect(exam.start(null)).rejects.toThrow("No past paper");
  });

  it("doesn't set a question again after the learner gives it up", async () => {
    const llm = new FakeLlm([GOOD, question(JSON.parse(GOOD).parts, "Another setting.")]);
    const exam = await open(llm);
    exam.giveUp((await exam.start(null, () => t0)).token, later(1));
    expect(exam.overview(later(1))).toMatchObject({ sitting: null, earlier: [] });
    await exam.start(null, () => later(2));
    const sent = JSON.parse(llm.requests[1]!.messages[0]!.content);
    expect(sent.earlierQuestions[0]).toContain("A crate is packed with tiles.");
    expect((await history()).every((t) => t.attempts === 0)).toBe(true);
  });
});

describe("handing in", () => {
  it("marks each part, then counts each topic once", async () => {
    const llm = new FakeLlm([GOOD, mark([1]), mark([0, 1])]);
    const exam = await open(llm);
    const { token } = await exam.start(36, () => t0);
    const result = await exam.handIn(token, ["6 cm²", "3 layers"], later(30));
    expect(result).toMatchObject({ awarded: 2, marks: 3, minutes: 30 });
    expect(result.parts.map((p) => p.awarded)).toEqual([1, 1]);
    expect(result.parts[1]!.topics[0]!.criteria).toContain(SECRET);

    // A later part is marked with the earlier answers beside it.
    const second = JSON.parse(llm.requests[2]!.messages[0]!.content);
    expect(second.answer).toContain("(a) 6 cm²");
    expect(second.prompt).toContain("Mark part (b) only.");

    expect((await history()).map((t) => t.attempts).sort()).toEqual([1, 1]);
    // One mark of the two on the topic both parts test.
    const { score, difficulty } = db
      .prepare(
        `SELECT m.score, q.difficulty FROM answer_part_marks m
         JOIN rubric_parts r ON r.id = m.rubric_part_id JOIN questions q ON q.id = r.question_id
         WHERE r.marks = 2`,
      )
      .get()!;
    expect([score, difficulty]).toEqual([0.5, 0]);
    expect(exam.overview().earlier).toEqual([
      { token, finishedAt: later(30).toISOString(), awarded: 2, marks: 3, minutes: 30 },
    ]);
  });

  it("gives a blank part no marks, without a model call or a turn on its topics", async () => {
    const llm = new FakeLlm([GOOD, mark([1])]);
    const exam = await open(llm);
    const { token } = await exam.start(null, () => t0);
    const result = await exam.handIn(token, ["6 cm²", "  "], later(1));
    expect(result.parts.map((p) => p.awarded)).toEqual([1, 0]);
    expect(result.parts[1]!.topics[0]!.feedback).toBeNull();
    expect(llm.requests).toHaveLength(2);
    expect((await history()).map((t) => t.attempts).sort()).toEqual([0, 1]);
  });

  it("keeps the parts already marked when a call fails, and fixes the answers", async () => {
    let calls = 0;
    const replies = [GOOD, mark([1]), null, mark([1, 1])];
    const llm: LlmClient = {
      async complete() {
        const text = replies[calls++];
        if (!text) throw new Error("offline");
        return { text };
      },
    };
    const exam = await open(llm);
    const { token } = await exam.start(null, () => t0);
    await expect(exam.handIn(token, ["6 cm²", "3"], later(10))).rejects.toThrow("offline");
    expect(exam.overview(later(20)).sitting).toMatchObject({
      handedIn: true,
      elapsedMs: 10 * 60_000,
    });
    expect((await history()).every((t) => t.attempts === 0)).toBe(true);
    expect(() => exam.save(token, ["changed", ""])).toThrow();
    const result = await exam.handIn(token, ["changed", "changed"], later(20));
    expect(result).toMatchObject({ awarded: 3, minutes: 10 });
    expect(result.parts[0]!.answer).toBe("6 cm²");
    expect(calls).toBe(4);
    await expect(exam.handIn(token, ["", ""])).rejects.toThrow();
  });

  it("leaves marked practice able to carry on", async () => {
    const exam = await open(new FakeLlm([GOOD, mark([1]), mark([1, 1])]));
    const { token } = await exam.start(null, () => t0);
    await exam.handIn(token, ["6 cm²", "3"], later(10));
    const llm = new FakeLlm([
      JSON.stringify({
        difficulty: 0,
        question: {
          version: 1,
          format: "free-text",
          answerType: "text",
          prompt: "Something new",
          itemIds: ["target"],
          rubric: [{ itemId: "target", marks: 1, criteria: SECRET }],
        },
      }),
    ]);
    const practice = await openPractice(
      db,
      llm,
      await loadTunables(),
      async () => data,
      practiceSnapshot(data),
    );
    await practice.endPlacement();
    expect(await practice.next(later(11))).toMatchObject({ prompt: "Something new" });
  });
});

describe("changing the answers afterwards", () => {
  async function finished(...replies: string[]) {
    const llm = new FakeLlm([GOOD, mark([1]), mark([0, 1]), ...replies]);
    const exam = await open(llm);
    const { token } = await exam.start(null, () => t0);
    await exam.handIn(token, ["6 cm²", "3"], later(10));
    return { llm, exam, token };
  }

  it("marks only the changed parts, and leaves the first marks and the estimates alone", async () => {
    const { llm, exam, token } = await finished(mark([1, 1]));
    const recorded = () => db.prepare("SELECT * FROM answer_part_marks ORDER BY id").all();
    const before = recorded();
    const result = await exam.markRetry(token, ["6 cm²", "12"], later(20));
    expect(result).toMatchObject({ awarded: 3, firstAwarded: 2, minutes: 10 });
    expect(result.parts[0]!.first).toBeNull();
    expect(result.parts[1]).toMatchObject({ answer: "12", first: { answer: "3", awarded: 1 } });
    expect(llm.requests).toHaveLength(4);
    expect(recorded()).toEqual(before);
    expect(exam.overview().earlier).toMatchObject([{ token, awarded: 2 }]);
    expect(exam.result(token)).toEqual(result);

    // Changing it back brings the first mark back, with no call.
    expect(await exam.markRetry(token, ["6 cm²", "3"], later(30))).toMatchObject({
      awarded: 2,
      firstAwarded: null,
    });
    expect(llm.requests).toHaveLength(4);
  });

  it("keeps changes that aren't marked yet", async () => {
    const { exam, token } = await finished();
    exam.saveRetry(token, ["6 cm²", "12"], later(20));
    expect(exam.result(token).parts.map((p) => [p.answer, p.marked])).toEqual([
      ["6 cm²", true],
      ["12", false],
    ]);
    await expect(exam.markRetry(token, ["6 cm²", "12"], later(21))).rejects.toThrow();
    expect(exam.result(token).parts[1]).toMatchObject({ answer: "12", marked: false });
  });

  it("is refused until the question is finished", async () => {
    const exam = await open(new FakeLlm([GOOD]));
    const { token } = await exam.start(null, () => t0);
    expect(() => exam.result(token)).toThrow();
    expect(() => exam.saveRetry(token, ["", ""])).toThrow();
    await expect(exam.markRetry(token, ["", ""])).rejects.toThrow();
  });
});

it("works out a limit given per mark once the question's marks are known", async () => {
  const exam = await open(new FakeLlm([GOOD]));
  await expect(exam.start({ perMark: 0 })).rejects.toThrow();
  const { marks, timeLimitMinutes } = await exam.start({ perMark: 1.8 }, () => t0);
  expect(timeLimitMinutes).toBeCloseTo(1.8 * marks);
  expect(exam.overview(t0).timeLimit).toEqual({ perMark: 1.8 });
});

it("counts sitting a question as work in the study session", async () => {
  const exam = await open(new FakeLlm([GOOD, mark([1]), mark([0, 1])]));
  const { token } = await exam.start(null, () => t0);
  exam.save(token, ["6 cm²", ""], later(4));
  await exam.handIn(token, ["6 cm²", "3 layers"], later(8));
  const { focus } = db.prepare("SELECT focus FROM chat_study_sessions").get()!;
  expect(focus).toBeCloseTo(Math.exp(-8 / (await loadTunables()).number("B14")));
});

it("reads a layout only from questions whose parts all have printed marks", () => {
  const paper = (parts: [string, number | null][]) =>
    ({ parts: parts.map(([question, marks]) => ({ question, marks })) }) as never;
  expect(
    examLayouts([
      paper([
        ["1", 6],
        ["1", 14],
        ["2", 5],
        ["2", null],
      ]),
      paper([["1", 20]]),
    ]),
  ).toEqual([[6, 14], [20]]);
});

it("samples topics by their marks and adds the ones linked to them", () => {
  const items = ["a", "b", "c", "d"].map((id) => ({ id }));
  const marks = new Map([
    ["a", 0],
    ["b", 0.9],
    ["c", 0.1],
    ["d", 0],
  ]);
  const pick = (parts: number) =>
    examTopics(items, [{ from: "b", to: "d" }], marks, parts, () => 0.5).map((i) => i.id);
  expect(pick(1)).toEqual(["b", "d"]);
  expect(pick(2)).toEqual(["b", "c", "d"]);
  expect(pick(9)).toHaveLength(4);
});
