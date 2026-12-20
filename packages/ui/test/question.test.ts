// @vitest-environment jsdom
import { expect, it } from "vitest";
import { placementLabel, questionHtml } from "../src/question.js";

declare const document: {
  createElement(tag: "div"): {
    innerHTML: string;
    querySelector(selector: string): { textContent: string; innerHTML: string } | null;
  };
};

function render(view: Parameters<typeof questionHtml>[0]) {
  const host = document.createElement("div");
  host.innerHTML = questionHtml(view);
  return host;
}

it("shows the full question as text with opt-in maths, and a label when given", () => {
  const host = render({
    label: placementLabel({ number: 2, of: 10 }),
    topic: "Labour <supply>",
    question: "Why does \\(w > m\\) matter?\n<script>alert(1)</script>",
    instruction: "Reply in chat.",
  });
  expect(host.querySelector(".vanilla-question-label")?.textContent).toBe(
    "Placement check · 2 of 10",
  );
  expect(host.querySelector("h2")?.textContent).toBe("Labour <supply>");
  const prompt = host.querySelector(".vanilla-question-prompt")!;
  expect(prompt.innerHTML).toContain("<math");
  expect(prompt.textContent).toContain("<script>alert(1)</script>");
  expect(host.querySelector("script")).toBeNull();
});

it("labels a placement question without a count as a placement check", () => {
  expect(placementLabel()).toBe("Placement check");
  const host = render({ topic: "Area", instruction: "Reply in chat." });
  expect(host.querySelector(".vanilla-question-label")).toBeNull();
  expect(host.querySelector(".vanilla-question-prompt")).toBeNull();
});
