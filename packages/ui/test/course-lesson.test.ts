// Marked practice shows a first-turn passage on the shared lesson screen (#181).
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import { courseView } from "../src/course.js";
import { lessonHtml } from "../src/lesson.js";
// @ts-expect-error The browser module ships without type declarations.
import { mountCourse } from "../assets/course.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("shows a new topic's lesson before its question, never beside it", async () => {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><body><main data-course="saved">${courseView.html}</main></body></html>`,
  );
  const window = dom.window as any;
  window.scrollTo = () => {};
  window.matchMedia = () => ({ matches: true });
  const lesson = lessonHtml({
    kind: "text",
    topic: "New topic: Area",
    text: "Area is \\(l \\times w\\). <b>not bold</b>",
    source: { fileName: "L1.pdf", pages: [2] },
  });
  const turns = [
    { token: "t1", prompt: "First", lesson },
    { token: "t2", prompt: "Second" },
  ];
  const root = window.document.querySelector("main");
  mountCourse(root, {
    logo: "",
    audio: { pause() {}, play: async () => {}, addEventListener() {} },
    soundEnabled: () => false,
    setSoundEnabled() {},
    next: async () => ({ token: "e1", prompt: "Example" }),
    compare: async () => ({}),
    practice: async () => turns.shift(),
    explain: async () => ({ lesson }),
    moveOn: async () => ({}),
    mark: async () => ({ score: 1, feedback: "", quote: "q", fileName: "L1.pdf", pages: [2] }),
  });
  await settle();
  const get = (id: string) => root.querySelector("#" + id);
  // Opening the course switches to marked practice; the first Next asks for a question.
  get("next").click();
  await settle();
  expect(get("question").hidden).toBe(true);
  expect(get("response").hidden).toBe(true);
  expect(get("explain").hidden).toBe(true);
  expect(get("lesson").hidden).toBe(false);
  expect(get("lesson").querySelector("h2").textContent).toBe("New topic: Area");
  expect(get("lesson").querySelector(".vanilla-maths")).not.toBeNull();
  expect(get("lesson").querySelector("b")).toBeNull();
  expect(get("lesson").textContent).toContain("L1.pdf · p. 2");
  expect(window.document.activeElement).toBe(get("lesson"));

  // Next hides the lesson and asks the question, without submitting anything.
  get("next").click();
  await settle();
  expect(get("question").hidden).toBe(false);
  expect(get("question").textContent).toBe("First");
  expect(get("lesson").hidden).toBe(true);
  expect(get("lesson").childNodes.length).toBe(0);
  expect(window.document.activeElement).toBe(get("answer"));
  expect(turns).toHaveLength(1);

  // Explain brings the lesson back when it's needed.
  get("explain").click();
  await settle();
  expect(get("lesson").hidden).toBe(false);
  expect(get("question").hidden).toBe(false);

  get("answer").value = "6";
  get("next").click();
  await settle();
  get("next").click();
  await settle();
  expect(get("question").textContent).toBe("Second");
  expect(get("lesson").hidden).toBe(true);
  expect(get("lesson").childNodes.length).toBe(0);
  dom.window.close();
});
