import { expect, it } from "vitest";
import {
  emptyStudentData,
  loadTunables,
  markingRequest,
  openChatStudy,
  openDatabase,
  panelQuestion,
  panelQuestionText,
  type StudentData,
} from "../src/index.js";

const passage = "The area of a rectangle is its length times its width.";

function course(): StudentData {
  const data = emptyStudentData("dev");
  data.map.items = [
    {
      id: "area",
      label: "Area of a rectangle",
      sourceQuote: passage,
      source: { fileName: "L1.pdf", pages: [2] },
    },
    {
      id: "volume",
      label: "Volume of a cuboid",
      subtopic: "Units",
      sourceQuote: "The volume of a cuboid is its base area times its height.",
      source: { fileName: "L2.pdf", pages: [1] },
    },
  ];
  return data;
}

async function setup() {
  const db = openDatabase(":memory:");
  const data = course();
  return openChatStudy(db, await loadTunables(), async () => data);
}

type Brief = Extract<
  Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["next"]>>,
  { done: false }
>;
function brief(value: unknown): Brief {
  if (!value || typeof value !== "object" || !("done" in value) || value.done !== false)
    throw new Error("Expected a brief");
  return value as Brief;
}

const answered = {
  marked: { question: "Q?", answer: "A", score: 1, markingConfidence: 0.9, feedback: "Right." },
};

it("numbers placement questions and keeps the passage out of their panel view", async () => {
  const study = await setup();
  const first = brief(await study.next());
  expect(first).toMatchObject({ placement: true, placementCheck: { number: 1, of: 2 } });
  const view = panelQuestion(first);
  expect(view).toMatchObject({ placement: true, explainable: false });
  expect(JSON.stringify(view)).not.toContain(first.sourceQuote);
  const second = brief(await study.next(answered));
  expect(second.placementCheck).toEqual({ number: 2, of: 2 });
});

it("shows the passage only as a lesson, and reports the waiting reference without changing it", async () => {
  const study = await setup();
  await study.next({ endPlacement: true });
  const shown = brief(await study.next());
  expect(shown.placementCheck).toBeUndefined();
  const lesson = panelQuestion(shown);
  expect(lesson).toMatchObject({
    explainable: true,
    lesson: { passage: shown.sourceQuote, asked: false },
    question: panelQuestionText(shown.topic, shown.subtopic),
  });
  const waiting = await study.waiting();
  expect(waiting).toEqual({ topic: shown.topic, passage: shown.sourceQuote, placement: false });
  // Reading it twice changes nothing.
  expect(await study.waiting()).toEqual(waiting);
  // Once taught, the next question on a topic has no lesson.
  const next = brief(await study.next(answered));
  if (!next.lesson) expect(JSON.stringify(panelQuestion(next))).not.toContain(next.sourceQuote);
});

it("words the question in code and builds the marking request with the passage", () => {
  expect(panelQuestionText("Volume", "Units")).toBe("In a few sentences, explain: Volume (Units)");
  const request = markingRequest({
    markId: "m1",
    topic: "Area",
    question: "Q?",
    answer: "lw",
    passage,
  });
  expect(request).toContain(passage);
  expect(request).toContain('markId "m1"');
  expect(request).toContain("Learner's answer: lw");
});

it("has nothing waiting before the first question", async () => {
  const study = await setup();
  expect(await study.waiting()).toBeUndefined();
});
