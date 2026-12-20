// @vitest-environment jsdom
import { expect, it } from "vitest";
import { panelFeedbackHtml, panelQuestionHtml, placementLabel } from "../src/question.js";

declare const document: {
  createElement(tag: "div"): {
    innerHTML: string;
    querySelector(selector: string): {
      textContent: string;
      innerHTML: string;
      getAttribute(name: string): string | null;
    } | null;
  };
};

function render(html: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
}

const base = { explainable: false, moveOn: false, endPlacement: false };

it("shows the full question as text with opt-in maths, a label and an answer box", () => {
  const host = render(
    panelQuestionHtml({
      ...base,
      label: placementLabel({ number: 2, of: 10 }),
      question: "Why does \\(w > m\\) matter?\n<script>alert(1)</script>",
      endPlacement: true,
    }),
  );
  expect(host.querySelector(".vanilla-question-label")?.textContent).toBe(
    "Placement check · 2 of 10",
  );
  const prompt = host.querySelector(".vanilla-question-prompt")!;
  expect(prompt.innerHTML).toContain("<math");
  expect(prompt.textContent).toContain("<script>alert(1)</script>");
  expect(host.querySelector("script,h1,h2")).toBeNull();
  const box = host.querySelector("textarea")!;
  expect(box.getAttribute("autocomplete")).toBe("off");
  expect(host.querySelector('[data-action="end-placement"]')).not.toBeNull();
  expect(host.querySelector('[data-action="explain"]')).toBeNull();
});

it("labels a placement question without a count, and shows a lesson only when given", () => {
  expect(placementLabel()).toBe("Placement check");
  const plain = render(panelQuestionHtml({ ...base, question: "Area?", explainable: true }));
  expect(plain.querySelector(".vanilla-question-label")).toBeNull();
  expect(plain.querySelector(".vanilla-question-lesson")).toBeNull();
  expect(plain.querySelector('[data-action="explain"]')).not.toBeNull();
  const taught = render(
    panelQuestionHtml({
      ...base,
      question: "Area?",
      moveOn: true,
      lesson: { passage: "Length <times> width.", source: "L1.pdf, p. 2" },
    }),
  );
  expect(taught.querySelector(".vanilla-question-lesson")?.textContent).toBe(
    "Length <times> width.",
  );
  expect(taught.querySelector('[data-action="move-on"]')).not.toBeNull();
});

it("shows the mark, the feedback and the next step", () => {
  const host = render(panelFeedbackHtml({ score: 0.75, feedback: "Close.", hasNext: true }));
  expect(host.querySelector(".vanilla-question-score")?.textContent).toBe("75%");
  expect(host.querySelector('[data-action="next"]')?.textContent).toBe("Next question");
  const stop = render(
    panelFeedbackHtml({ score: 1, feedback: "", stop: "Take a break.", hasNext: true }),
  );
  expect(stop.querySelector('[data-action="next"]')?.textContent).toBe("Keep going");
  const done = render(panelFeedbackHtml({ score: 1, feedback: "Right.", hasNext: false }));
  expect(done.querySelector('[data-action="next"]')).toBeNull();
});
