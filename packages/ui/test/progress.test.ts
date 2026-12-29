import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
// @ts-expect-error The packaged browser module has no type declarations.
import { mountCourseProgress } from "../assets/progress.mjs";

const progress = {
  examDate: "2027-06-07",
  answered: 3,
  papers: 1,
  overall: { tested: 1, total: 2, share: 0.5 },
  chanceOnTested: 0.75,
  marksTested: 0.4,
  sections: [
    {
      name: "<b>Lists</b>",
      tested: 1,
      total: 2,
      share: 0.5,
      topics: [
        { topic: "<img src=x>", attempts: 3, chanceNow: 0.75 },
        { topic: "Append", attempts: 0, chanceNow: null },
      ],
    },
  ],
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the jsdom stub leaves the document untyped
const root = () => (new JSDOM("<div></div>").window.document as any).querySelector("div");

it("leads with what was tested and gives no estimate for an untested topic", async () => {
  const el = root();
  await mountCourseProgress(el, async () => progress);
  expect(el.querySelector(".progress-headline").textContent).toBe("1 of 2 topics tested");
  expect(el.textContent).toContain("Going by 1 past paper,");
  expect(el.textContent).toMatch(/about 40\s?% of the marks/u);
  const rows = ["li:first-child", "li:last-child"].map((li) => el.querySelector(li).textContent);
  expect(rows[0]).toMatch(/75\s?% chance now, 3 answers/u);
  expect(rows[1]).toBe("Append Not tested yet");
  // Course labels are text, never markup.
  expect(el.querySelector("img, b")).toBeNull();
});

it("leaves out the marks without a past paper, and the average before any answer", async () => {
  const el = root();
  await mountCourseProgress(el, async () => ({
    ...progress,
    answered: 0,
    papers: 0,
    marksTested: null,
    chanceOnTested: null,
  }));
  expect(el.textContent).not.toContain("of the marks");
  expect(el.textContent).not.toContain("averages");
});

it("offers a retry when the progress can't be read", async () => {
  const el = root();
  let calls = 0;
  await mountCourseProgress(el, async () => {
    if (!calls++) throw new Error("offline");
    return progress;
  });
  expect(el.querySelector("[role=alert]")).not.toBeNull();
  el.querySelector("button").click();
  await expect.poll(() => el.querySelector(".progress-headline")).not.toBeNull();
});
