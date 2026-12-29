// Practice with and without past-paper style examples on the fixture course
// (#158), and the reserved-paper rule in the study loop (#100, ADR-0044).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emptyMap,
  emptyStudentData,
  extractMap,
  FakeLlm,
  loadTunables,
  MapStore,
  openDatabase,
  openPractice,
  practiceSnapshot,
  sourceCoverage,
  TutorLog,
  type ExtractedCourse,
  type IsomorphHooks,
  type PaperReservation,
  type PracticeOptions,
} from "../src/index.js";
import { geometryCourse } from "./fixtures/geometry/course.js";

const draft = (prompt: string) =>
  JSON.stringify({
    difficulty: 0,
    question: {
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt,
      itemIds: ["target"],
      rubric: [{ itemId: "target", marks: 2, criteria: "Private solution" }],
    },
  });
// Synthetic replies: a fresh question, and one that restates the fixture's Q1.
const FRESH = "A water tank is 2 m long, 1 m wide and 0.5 m deep. Work out how much it holds.";
const COPY =
  "A cuboid measures 6 cm long, 4 cm wide and 3 cm high. (a) Find the area of its base. [1 mark]";

afterEach(() => vi.restoreAllMocks());

async function built(): Promise<ExtractedCourse> {
  const { llm, documents } = geometryCourse();
  let course!: ExtractedCourse;
  await extractMap(llm, documents, emptyMap(), {
    async save(result) {
      course = result;
    },
  });
  return course;
}

/**
 * Opens practice on the fixture course with the paper's choice set and the
 * given test values for C107, C115 and C31, then asks one question.
 */
async function ask(
  replies: string[],
  reservation: PaperReservation | null,
  values: Record<string, number>,
  options: PracticeOptions = {},
) {
  // Pin the selector's draws so the trace is repeatable.
  vi.spyOn(Math, "random").mockImplementation(() => 0.75);
  const course = await built();
  const db = openDatabase(":memory:");
  try {
    const learner = new TutorLog(db).localLearner();
    const store = new MapStore(db, learner, "dev");
    await store.save(course);
    if (reservation) store.setPaperReservation("Exam.pdf", reservation);
    const tunables = await loadTunables();
    const data = emptyStudentData("dev");
    data.map = course.map;
    for (const [id, value] of Object.entries(values)) {
      data.learner.tunableOverrides = tunables.withOverride(
        data.learner.tunableOverrides,
        id,
        "manual",
        value,
        "test value",
      );
    }
    const llm = new FakeLlm(replies);
    const practice = await openPractice(
      db,
      llm,
      tunables,
      async () => data,
      practiceSnapshot(data),
      async () => [],
      options,
    );
    await practice.endPlacement();
    const question = await practice.next();
    if ("done" in question) throw new Error("Expected a question");
    const parts = store.paperParts()[0]!.parts;
    const sent = llm.requests.map((r) => JSON.parse(r.messages[0]!.content));
    return { question, requests: llm.requests, sent, parts };
  } finally {
    db.close();
  }
}

// Test values only, to switch the route on. The real ones are TBD (#825, #400).
const STYLE = { C107: 1, C115: 0.5 };

describe("practice with and without style examples (fixture course)", () => {
  it("sends no examples while C107 and C115 are TBD, as before", async () => {
    const { question, requests, sent } = await ask([draft(FRESH)], "practice", {});
    expect(question.prompt).toBe(FRESH);
    expect(requests).toHaveLength(1);
    expect(Array.isArray(sent[0])).toBe(true);
    expect(requests[0]!.system).not.toContain("styleExamples");
  });

  it("compares the same draft with and without an example from an allowed paper", async () => {
    const without = await ask([draft(FRESH)], "practice", {});
    const withExamples = await ask([draft(FRESH)], "practice", STYLE);
    expect(withExamples.question.prompt).toBe(FRESH);
    expect(withExamples.requests).toHaveLength(1);
    expect(withExamples.requests[0]!.system).toContain("styleExamples");
    const examples: string[] = withExamples.sent[0].styleExamples;
    expect(examples).toHaveLength(1);
    expect(withExamples.parts.map((p) => p.fullText)).toContain(examples[0]);
    // The served question shares too little wording with the example to fail C115.
    const coverage = sourceCoverage(examples[0]!, withExamples.question.prompt)!;
    expect(coverage.matched / coverage.total).toBeLessThan(STYLE.C115);
    // Without examples the request is the plain one, item for item.
    expect(without.sent[0]).toEqual(withExamples.sent[0].items);
  });

  it("drops a styled draft that copies its example and asks the plain generator", async () => {
    const { question, requests } = await ask([draft(COPY), draft(FRESH)], "practice", STYLE);
    expect(requests).toHaveLength(2);
    expect(requests[0]!.system).toContain("styleExamples");
    expect(requests[1]!.system).not.toContain("styleExamples");
    expect(question.prompt).toBe(FRESH);
  });

  it.each([["timed" as const], [null]])(
    "never sends parts of a paper whose choice is %s",
    async (reservation) => {
      const { requests } = await ask([draft(FRESH)], reservation, STYLE);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.system).not.toContain("styleExamples");
      expect(requests[0]!.messages[0]!.content).not.toContain("cuboid measures");
    },
  );
});

describe("isomorphs in practice", () => {
  const isomorphReply = (prompt: string) =>
    JSON.stringify({
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt,
      itemIds: ["target"],
      rubric: [{ itemId: "target", marks: 1, criteria: "Private solution" }],
    });
  const pass = async () => true;
  const hooks: IsomorphHooks = {
    tags: pass,
    difficulty: pass,
    estimateDifficulty: async () => 0.25,
  };

  it("makes no isomorph call while C31 and the checks are missing", async () => {
    const { requests } = await ask([draft(FRESH)], "practice", {});
    expect(requests).toHaveLength(1);
    expect(requests[0]!.messages[0]!.content).not.toContain("printedMarks");
  });

  // With the pinned draws the selector picks the area item, Q1(a)'s primary item.
  const RUG = "A rug is 3 m by 2 m. What floor space does it cover?";

  it("serves an isomorph of an allowed part when every check passes", async () => {
    const out = await ask([isomorphReply(RUG)], "practice", { C31: 0.5 }, { isomorph: hooks });
    expect(out.requests).toHaveLength(1);
    expect(out.sent[0]).toEqual({
      part: "(a) Find the area of its base. [1 mark]",
      printedMarks: 1,
      items: [expect.objectContaining({ id: "target", label: "Area of a rectangle" })],
    });
    expect(out.question.prompt).toBe(RUG);
  });

  it("drops an isomorph that copies its source and asks the plain generator", async () => {
    const copy = isomorphReply("(a) Find the area of its base, please.");
    const out = await ask([copy, draft(FRESH)], "practice", { C31: 0.5 }, { isomorph: hooks });
    expect(out.requests).toHaveLength(2);
    expect(out.question.prompt).toBe(FRESH);
  });

  it("drops an isomorph whose difficulty check fails", async () => {
    const out = await ask(
      [isomorphReply(RUG), draft(FRESH)],
      "practice",
      { C31: 0.5 },
      {
        isomorph: { ...hooks, difficulty: async () => false },
      },
    );
    expect(out.question.prompt).toBe(FRESH);
  });

  it("never drafts an isomorph from a paper saved for timed conditions", async () => {
    const { requests } = await ask([draft(FRESH)], "timed", { C31: 0.5 }, { isomorph: hooks });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.messages[0]!.content).not.toContain("printedMarks");
  });
});
