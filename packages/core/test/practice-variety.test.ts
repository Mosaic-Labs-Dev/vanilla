// Marked practice asks something new about a topic it returns to, and plans
// towards the exam date saved for the course (ADR-0168).
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  emptyStudentData,
  FakeLlm,
  loadTunables,
  openChatStudy,
  openDatabase,
  openPractice,
  practiceSnapshot,
} from "../src/index.js";
import { loadPrompt } from "../src/prompts/prompts.js";
import * as picker from "../src/selector/practice-pick.js";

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
const mark = (score: number) =>
  JSON.stringify({
    parts: [{ itemId: "target", score, feedback: "Checked.", markingConfidence: 0.8 }],
  });
const RULES = loadPrompt("earlier-questions", 1).text;
const now = new Date("2026-12-30T12:00:00Z");

let db: DatabaseSync;
beforeEach(() => {
  vi.spyOn(Math, "random").mockReturnValue(0.75);
  db = openDatabase(":memory:");
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

/** One topic, so every question returns to it. */
function course() {
  const data = emptyStudentData("dev");
  data.map.items = [
    {
      id: "cons",
      label: "The cons operator",
      source: { fileName: "lists.pdf", pages: [2] },
      sourceQuote: "The operator :: puts an element on the front of a list.",
    },
  ];
  return data;
}

async function open(replies: string[], data = course()) {
  const llm = new FakeLlm(replies);
  const practice = await openPractice(
    db,
    llm,
    await loadTunables(),
    async () => data,
    practiceSnapshot(data),
  );
  await practice.endPlacement();
  async function ask() {
    const question = await practice.next(now);
    if ("done" in question) throw new Error("Expected a question");
    return question;
  }
  return {
    llm,
    ask,
    async answer(token: string) {
      await practice.submit(token, "My private answer", 1000, undefined, now);
    },
  };
}
const FIRST = "What are the head and tail of 4 :: [7, 9]?";

it("tells the generator what was asked on the topic, and never the answers", async () => {
  const s = await open([
    draft(FIRST),
    mark(1),
    draft("Write a function."),
    mark(0.5),
    draft("New"),
  ]);
  await s.answer((await s.ask()).token);
  expect(s.llm.requests[0]!.system).not.toContain(RULES);

  await s.answer((await s.ask()).token);
  const second = s.llm.requests[2]!;
  expect(second.system).toContain(RULES);
  expect(JSON.parse(second.messages[0]!.content as string).earlierQuestions).toEqual([
    { prompt: FIRST, answeredInFull: true },
  ]);

  await s.ask();
  const third = s.llm.requests[4]!;
  expect(JSON.parse(third.messages[0]!.content as string).earlierQuestions).toEqual([
    { prompt: FIRST, answeredInFull: true },
    { prompt: "Write a function.", answeredInFull: false },
  ]);
  expect(JSON.stringify(third)).not.toContain("My private answer");
  expect(JSON.stringify(third)).not.toContain("Private solution");
});

it("rejects an earlier question with only its numbers changed", async () => {
  const copy = "What are the head and tail of 7 :: [2, 50]?";
  const s = await open([draft(FIRST), mark(1), draft(copy), draft("Write a function.")]);
  await s.answer((await s.ask()).token);
  expect((await s.ask()).prompt).toBe("Write a function.");
  expect(s.llm.requests).toHaveLength(4);
});

it("leaves out chat briefs, which the learner never saw as questions", async () => {
  const data = course();
  const chat = await openChatStudy(db, await loadTunables(), async () => data);
  await chat.next({ endPlacement: true }, now);
  const after = await chat.next(
    {
      marked: {
        question: "Asked in chat",
        answer: "An answer",
        score: 1,
        markingConfidence: 0.8,
        feedback: "Checked.",
      },
    },
    now,
  );
  // The chat answer counts as a turn on the topic, so its lesson is over.
  expect(after).toMatchObject({ done: false, lesson: false });
  // Chat leaves its next brief waiting; practice picks its own question.
  db.exec("DELETE FROM practice_questions WHERE answer_id IS NULL");
  const s = await open([draft(FIRST)], data);
  await s.ask();
  expect(s.llm.requests[0]!.system).not.toContain(RULES);
});

it("plans towards the exam date saved for the course", async () => {
  const data = course();
  data.learner.examDate = "2027-06-01";
  const pick = vi.spyOn(picker, "pickPracticeItem");
  const s = await open([draft(FIRST)], data);
  const chat = await openChatStudy(db, await loadTunables(), async () => data);
  await chat.setExamDate("2027-01-19");
  await s.ask();
  expect(pick.mock.lastCall![0].examDate).toEqual(new Date("2027-01-19T09:00:00Z"));
});
