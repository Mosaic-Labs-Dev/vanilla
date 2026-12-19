// The Explain action and moving on from it (#147, ADR-0160).
import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  emptyStudentData,
  explanationReading,
  gradeReview,
  loadTunables,
  markingResultSchema,
  notReadBelow,
  openChatStudy,
  openDatabase,
  ownMsPerWord,
  PracticeConflict,
  practiceSnapshot,
  TutorLog,
  utcNow,
  uuidv7,
  wordCount,
  type QuestionSpec,
  type StudentData,
} from "../src/index.js";
import { helpSignals, PracticeStore } from "../src/db/practice-store.js";

const single = {
  version: 1,
  format: "free-text",
  answerType: "text",
  prompt: "State the volume formula for a cylinder.",
  itemIds: ["volume"],
  rubric: [{ itemId: "volume", marks: 2, criteria: "pi r squared h" }],
} satisfies QuestionSpec;
const mark = (score: number) =>
  markingResultSchema(single).parse({
    parts: [
      { itemId: "volume", score, markingConfidence: 0.9, feedback: "ok", retrieval: "recalled" },
    ],
  });

function practice() {
  const db = openDatabase(":memory:");
  const learner = new TutorLog(db).localLearner();
  return { db, learner, store: new PracticeStore(db, learner, "course-1") };
}
const publish = (p: ReturnType<typeof practice>) =>
  p.store.publish(single, 0, p.store.history().length);
const at = (second: number) => new Date(Date.UTC(2027, 0, 10, 9, 0, second));
const count = (db: DatabaseSync, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("Explain on a practice question", () => {
  it("records when the explanation was shown, in UTC, and keeps the first time", () => {
    const p = practice();
    const { token } = publish(p);
    expect(p.store.explained(token)).toBe(false);
    p.store.explain(token, at(5), 40);
    expect(p.store.explain(token, at(50), 40).shownAt).toEqual(at(5));
    expect(p.store.explained(token)).toBe(true);
    expect(p.store.explanations()).toEqual([
      {
        itemId: "volume",
        words: 40,
        shownAt: at(5),
        movedOnAt: null,
        timeSpentMs: null,
      },
    ]);
    const row = p.db.prepare("SELECT shown_at FROM question_explanations").get() as {
      shown_at: string;
    };
    expect(row.shown_at).toBe("2027-01-10T09:00:05.000Z");
  });

  it("stores moving on as a skip with the time spent, never as an answer or a zero score", () => {
    const p = practice();
    const { token } = publish(p);
    p.store.explain(token, at(5), 40);
    p.store.skip(token, at(35));
    expect(p.store.explanations()).toMatchObject([
      { outcome: "skipped", movedOnAt: at(35), timeSpentMs: 30_000 },
    ]);
    expect(count(p.db, "answers")).toBe(0);
    expect(count(p.db, "answer_part_marks")).toBe(0);
    expect(p.store.history()).toEqual([]);
    expect(p.store.pending()).toBeUndefined();
  });

  it("keeps an unknown time distinct from a short one", () => {
    const p = practice();
    const first = publish(p);
    p.store.explain(first.token, at(5), 10);
    p.store.skip(first.token, at(5));
    const second = publish(p);
    p.store.explain(second.token, at(10), 10);
    p.store.skip(second.token);
    const [instant, unknown] = p.store.explanations();
    expect(instant!.timeSpentMs).toBe(0);
    expect(unknown!.timeSpentMs).toBeNull();
    expect(unknown!.movedOnAt).toBeNull();
    expect(unknown!.outcome).toBe("skipped");
  });

  it("stores an answer after Explain as helped by a lesson, not independent recall", () => {
    const p = practice();
    const { token } = publish(p);
    p.store.explain(token, at(5), 40);
    // The caller says no help, but an explanation came first.
    p.store.save(token, "pi r squared h", 4000, mark(1), helpSignals(false));
    const [turn] = p.store.history();
    expect(turn!.evidence).toMatchObject({ retrieval: "recalled", helped: true });
    expect(gradeReview(turn!.evidence).deferred).toBe("assisted-success");
    const evidence = p.db.prepare("SELECT helped, help_origin FROM answer_step_evidence").get() as {
      helped: number;
      help_origin: string;
    };
    expect(evidence).toMatchObject({ helped: 1, help_origin: "lesson" });
    // The time on the explanation includes writing the answer, so it is unknown.
    expect(p.store.explanations()).toMatchObject([{ outcome: "answered", timeSpentMs: null }]);
  });

  it("leaves an answer without an explanation as it was", () => {
    const p = practice();
    const { token } = publish(p);
    p.store.save(token, "pi r squared h", 4000, mark(1), helpSignals(false));
    expect(p.store.history()[0]!.evidence).toMatchObject({ helped: false });
    expect(p.store.explanations()).toEqual([]);
  });

  it("does not explain a placement question or one that is not waiting", () => {
    const p = practice();
    const placement = p.store.publish(single, 0, 0, "placement");
    expect(() => p.store.explain(placement.token, at(1), 5)).toThrow(PracticeConflict);
    expect(() => p.store.explain("not-a-token", at(1), 5)).toThrow(PracticeConflict);
    expect(count(p.db, "question_explanations")).toBe(0);
  });

  it("keeps one learner's explanations apart from another's", () => {
    const p = practice();
    const { token } = publish(p);
    p.store.explain(token, at(5), 40);
    const other = uuidv7();
    p.db
      .prepare("INSERT INTO learners (id, created_at, updated_at) VALUES (?, ?, ?)")
      .run(other, utcNow(), utcNow());
    const otherStore = new PracticeStore(p.db, other, "course-1");
    expect(otherStore.explanations()).toEqual([]);
    expect(otherStore.explained(token)).toBe(false);
    expect(() => otherStore.explain(token, at(6), 5)).toThrow(PracticeConflict);
    expect(p.store.explanations()).toHaveLength(1);
    // A row cannot name another learner's question.
    expect(() =>
      p.db
        .prepare(
          `INSERT INTO question_explanations
             (id, learner_id, course_digest, question_id, item_id, word_count, shown_at, created_at, updated_at)
           SELECT ?, ?, course_digest, question_id, item_id, 1, shown_at, created_at, updated_at
           FROM question_explanations`,
        )
        .run(uuidv7(), other),
    ).toThrow();
  });
});

describe("explanation reading time (ADR-0160)", () => {
  const history = [
    { timeSpentMs: 20_000, words: 100 },
    { timeSpentMs: 40_000, words: 100 },
    { timeSpentMs: null, words: 100 },
  ];

  it("takes the student's own median time per word, ignoring unknown times", () => {
    expect(ownMsPerWord(history)).toBe(300);
    expect(ownMsPerWord([{ timeSpentMs: null, words: 50 }])).toBeNull();
    expect(ownMsPerWord([])).toBeNull();
  });

  it("calls an unrecorded time unknown, not unread", () => {
    expect(explanationReading({ timeSpentMs: null, words: 100 }, 300, 0.5)).toBe("unknown");
  });

  it("does not judge without the student's own pace or a cut-off", () => {
    expect(explanationReading({ timeSpentMs: 100, words: 100 }, null, 0.5)).toBe("unclassified");
    expect(explanationReading({ timeSpentMs: 100, words: 100 }, 300, null)).toBe("unclassified");
  });

  it("compares with the student's own pace once a cut-off is given", () => {
    expect(explanationReading({ timeSpentMs: 10_000, words: 100 }, 300, 0.5)).toBe("not-read");
    expect(explanationReading({ timeSpentMs: 20_000, words: 100 }, 300, 0.5)).toBe("read");
  });

  it("reads the cut-off from C120", async () => {
    expect(notReadBelow(await loadTunables())).toBe(0.5);
    expect(wordCount("  one two\nthree ")).toBe(3);
  });
});

describe("Explain in chat", () => {
  const data = (): StudentData => {
    const d = emptyStudentData("dev");
    d.map.items = [
      {
        id: "area",
        label: "Area of a rectangle",
        sourceQuote: "The area of a rectangle is its length times its width.",
        source: { fileName: "L1.pdf", pages: [2] },
      },
    ];
    return d;
  };
  async function chat() {
    const d = data();
    const db = openDatabase(":memory:");
    const study = await openChatStudy(db, await loadTunables(), async () => d);
    const store = () => new PracticeStore(db, new TutorLog(db).localLearner(), practiceSnapshot(d));
    return { db, study, store };
  }
  const answer = {
    marked: { question: "Q?", answer: "12", score: 1, markingConfidence: 0.9, feedback: "ok" },
  };

  it("explains the waiting topic and stores it with no time, since chat cannot time it", async () => {
    const { study, store } = await chat();
    // The placement check teaches nothing, so end it first.
    await study.next({ endPlacement: true });
    const brief = await study.next({ explain: true });
    expect(brief).toMatchObject({ done: false, explanation: { topic: "Area of a rectangle" } });
    const [explained] = store().explanations();
    expect(explained).toMatchObject({ itemId: "area", timeSpentMs: null, movedOnAt: null });
    expect(explained!.outcome).toBeUndefined();
    // Moving on is the existing skipped flag.
    await study.next({ skipped: true });
    expect(store().explanations()).toMatchObject([{ outcome: "skipped", timeSpentMs: null }]);
    expect(store().history()).toEqual([]);
  });

  it("marks an answer after Explain as helped", async () => {
    const { study, store } = await chat();
    await study.next({ endPlacement: true });
    await study.next({ explain: true });
    await study.next(answer);
    expect(store().history()[0]!.evidence).toMatchObject({ helped: true });
    expect(store().explanations()).toMatchObject([{ outcome: "answered" }]);
  });

  it("still skips without an explanation, and refuses to explain with nothing waiting", async () => {
    const { study, store } = await chat();
    await study.next({ endPlacement: true });
    await study.next(undefined);
    await study.next({ skipped: true });
    expect(store().explanations()).toEqual([]);
    await expect(study.next({ explain: true })).resolves.toMatchObject({ done: false });
    const fresh = await chat();
    await fresh.study.next(undefined);
    await expect(fresh.study.next({ explain: true })).rejects.toThrow(PracticeConflict);
  });
});
