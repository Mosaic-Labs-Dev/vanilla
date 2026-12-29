import { expect, it } from "vitest";
import { courseProgress, type ItemStanding } from "../src/index.js";

const standing = (
  id: string,
  subtopic: string | undefined,
  attempts: number,
  chanceNow: number,
  topicId = "t",
): ItemStanding => ({
  item: { id, label: id.toUpperCase(), topicId, ...(subtopic ? { subtopic } : {}) },
  attempts,
  chanceNow,
});

it("counts tested topics by section in course order, and estimates only tested ones", () => {
  const progress = courseProgress([
    standing("a", "Lists", 2, 0.75),
    standing("b", "Trees", 0, 0.5),
    // A section picked up again later in the course is still one section.
    standing("c", "Lists", 0, 0.5),
    standing("d", "Trees", 1, 0.25),
  ]);
  expect(progress.overall).toEqual({ tested: 2, total: 4, share: 0.5 });
  expect(progress.chanceOnTested).toBe(0.5);
  expect(progress.marksTested).toBeNull();
  expect(progress.sections).toEqual([
    {
      name: "Lists",
      tested: 1,
      total: 2,
      share: 0.5,
      topics: [
        { topic: "A", attempts: 2, chanceNow: 0.75 },
        { topic: "C", attempts: 0, chanceNow: null },
      ],
    },
    {
      name: "Trees",
      tested: 1,
      total: 2,
      share: 0.5,
      topics: [
        { topic: "B", attempts: 0, chanceNow: null },
        { topic: "D", attempts: 1, chanceNow: 0.25 },
      ],
    },
  ]);
});

it("weighs the tested share by expected marks when papers give them", () => {
  const standings = [standing("a", "Lists", 1, 0.5), standing("b", "Lists", 0, 0.5)];
  const marks = new Map([
    ["a", 0.75],
    ["b", 0.25],
  ]);
  expect(courseProgress(standings, marks).marksTested).toBe(0.75);
});

it("keeps the same section name in two topics apart, and falls back to the topic", () => {
  const { sections } = courseProgress([
    standing("a", "Basics", 0, 0.5, "one"),
    standing("b", "Basics", 0, 0.5, "two"),
    standing("c", undefined, 0, 0.5, "two"),
  ]);
  expect(sections.map((s) => s.name)).toEqual(["Basics", "Basics", "two"]);
});

it("has nothing to show for an empty course", () => {
  expect(courseProgress([])).toEqual({
    overall: { tested: 0, total: 0, share: null },
    chanceOnTested: null,
    marksTested: null,
    sections: [],
  });
});
