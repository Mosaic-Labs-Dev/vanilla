// Marked practice reports the time on feedback (B18) when the learner continues.
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import { courseView } from "../src/course.js";
// @ts-expect-error The browser module ships without type declarations.
import { mountCourse } from "../assets/course.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("times the feedback from the mark arriving to Next, once per answer", async () => {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><body><main data-course="saved">${courseView.html}</main></body></html>`,
  );
  const window = dom.window as any;
  window.scrollTo = () => {};
  window.matchMedia = () => ({ matches: true });
  let clock = 1000;
  window.performance.now = () => clock;
  const turns = [
    { token: "t1", prompt: "First" },
    { token: "t2", prompt: "Second" },
  ];
  const reported: [string, number][] = [];
  const root = window.document.querySelector("main");
  mountCourse(root, {
    logo: "",
    audio: { pause() {}, play: async () => {}, addEventListener() {} },
    soundEnabled: () => false,
    setSoundEnabled() {},
    next: async () => ({ token: "e1", prompt: "Example" }),
    compare: async () => ({}),
    practice: async () => turns.shift(),
    mark: async () => ({ score: 0, feedback: "", quote: "q", fileName: "L1.pdf", pages: [2] }),
    feedbackTime: async (token: string, ms: number) => {
      reported.push([token, ms]);
      return { saved: true };
    },
  });
  await settle();
  const get = (id: string) => root.querySelector("#" + id);
  get("next").click();
  await settle();
  get("answer").value = "6";
  get("next").click();
  await settle();
  clock += 4200;
  get("next").click();
  await settle();
  expect(get("question").textContent).toBe("Second");
  expect(reported).toEqual([["t1", 4200]]);
  dom.window.close();
});

it("sends the longest quiet stretch with the question open", async () => {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><body><main data-course="saved">${courseView.html}</main></body></html>`,
  );
  const window = dom.window as any;
  window.scrollTo = () => {};
  window.matchMedia = () => ({ matches: true });
  let clock = 1000;
  window.performance.now = () => clock;
  const sent: unknown[][] = [];
  const root = window.document.querySelector("main");
  mountCourse(root, {
    logo: "",
    audio: { pause() {}, play: async () => {}, addEventListener() {} },
    soundEnabled: () => false,
    setSoundEnabled() {},
    next: async () => ({ token: "e1", prompt: "Example" }),
    compare: async () => ({}),
    practice: async () => ({ token: "t1", prompt: "First" }),
    mark: async (...args: unknown[]) => {
      sent.push(args);
      return { score: 0, feedback: "", quote: "q", fileName: "L1.pdf", pages: [2] };
    },
  });
  await settle();
  const get = (id: string) => root.querySelector("#" + id);
  clock += 9000; // Before the question opens, so not counted.
  get("next").click();
  await settle();
  clock += 7000;
  get("answer").value = "6";
  get("answer").dispatchEvent(new window.Event("input", { bubbles: true }));
  clock += 2000;
  get("next").click();
  await settle();
  expect(sent).toEqual([["t1", "6", 9000, 7000]]);
  dom.window.close();
});
