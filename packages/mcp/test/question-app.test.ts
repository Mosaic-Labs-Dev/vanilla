// @vitest-environment jsdom
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

interface Node {
  textContent: string;
  innerHTML: string;
  value: string;
  click(): void;
}
declare const document: {
  body: { innerHTML: string; textContent: string };
  querySelector(selector: string): Node | null;
};

const app = vi.hoisted(() => ({
  connect: vi.fn().mockResolvedValue(undefined),
  callServerTool: vi.fn(),
  getHostContext: vi.fn().mockReturnValue({ theme: "dark" }),
  getHostCapabilities: vi.fn(),
  updateModelContext: vi.fn().mockResolvedValue({}),
  sendMessage: vi.fn().mockResolvedValue({}),
  onhostcontextchanged: (_context: object) => {},
  ontoolresult: async (_result: object) => {},
}));
const applyDocumentTheme = vi.hoisted(() => vi.fn());
vi.mock("@modelcontextprotocol/ext-apps/app-with-deps", () => ({
  App: class {
    constructor() {
      return app;
    }
  },
  applyDocumentTheme,
}));

const passage = "PRIVATE PASSAGE";
const placementStep = {
  kind: "question",
  view: {
    question: "In a few sentences, explain: \\(w > m\\) and <b>labour</b>",
    placement: true,
    placementCheck: { number: 2, of: 10 },
    explainable: false,
  },
};
const reviewStep = {
  kind: "question",
  view: { question: "In a few sentences, explain: Monopsony", placement: false, explainable: true },
};

function tools(responses: Record<string, unknown[]>) {
  app.callServerTool.mockImplementation(async ({ name }: { name: string }) => {
    const next = responses[name]?.shift();
    if (next instanceof Error) throw next;
    return { structuredContent: next };
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let themeAtConnect: unknown[][] = [];
beforeAll(async () => {
  document.body.innerHTML = "<main></main>";
  await import("../src/question-app.js");
  await vi.waitFor(() => expect(applyDocumentTheme).toHaveBeenCalled());
  themeAtConnect = [...applyDocumentTheme.mock.calls];
});

beforeEach(() => {
  app.callServerTool.mockReset();
  app.updateModelContext.mockClear();
  app.sendMessage.mockClear();
});

it("follows the host's theme and ignores unknown values", async () => {
  expect(themeAtConnect).toEqual([["dark"]]);
  app.onhostcontextchanged({ theme: "light" });
  expect(applyDocumentTheme).toHaveBeenLastCalledWith("light");
  applyDocumentTheme.mockClear();
  app.onhostcontextchanged({ theme: "sepia" });
  app.onhostcontextchanged({});
  expect(applyDocumentTheme).not.toHaveBeenCalled();
});

it("shows the full labelled question with an answer box and no separate title", async () => {
  tools({ panel_question: [placementStep] });
  await app.ontoolresult({ structuredContent: { panel: true, course: "labour" } });
  expect(app.callServerTool).toHaveBeenCalledWith({
    name: "panel_question",
    arguments: { course: "labour" },
  });
  expect(document.querySelector(".vanilla-question-label")?.textContent).toBe(
    "Placement check · 2 of 10",
  );
  const prompt = document.querySelector(".vanilla-question-prompt")!;
  expect(prompt.textContent).toContain("<b>labour</b>");
  expect(prompt.innerHTML).toContain("<math");
  expect(document.querySelector("h2,h1,b")).toBeNull();
  expect(document.querySelector("textarea")).not.toBeNull();
  expect(document.querySelector('[data-action="explain"]')).toBeNull();
  expect(document.querySelector('[data-action="end-placement"]')).not.toBeNull();
  // Nothing reaches the conversation while the question waits.
  expect(app.sendMessage).not.toHaveBeenCalled();
  expect(app.updateModelContext).not.toHaveBeenCalled();
});

it("submits the answer to the server, hands marking over afterwards and shows the mark", async () => {
  tools({
    panel_question: [placementStep],
    panel_answer: [{ markId: "m1", request: `Mark against ${passage}`, prompt: "Mark my answer." }],
    // The host timed out the first wait; the panel simply waits again.
    panel_mark: [
      Object.assign(new Error("Request timed out"), { code: -32001 }),
      { score: 0.5, feedback: "Half right.", next: reviewStep },
    ],
  });
  app.getHostCapabilities.mockReturnValue({ message: {}, updateModelContext: {} });
  await app.ontoolresult({ structuredContent: { panel: true, course: "labour" } });
  document.querySelector("textarea")!.value = "My answer";
  document.querySelector('[data-action="submit"]')!.click();
  await vi.waitFor(() =>
    expect(document.querySelector(".vanilla-question-score")?.textContent).toBe("50%"),
  );
  expect(app.callServerTool).toHaveBeenCalledWith({
    name: "panel_answer",
    arguments: expect.objectContaining({
      course: "labour",
      question: placementStep.view.question,
      answer: "My answer",
      responseTimeMs: expect.any(Number),
    }),
  });
  expect(app.updateModelContext).toHaveBeenCalledWith({
    content: [{ type: "text", text: `Mark against ${passage}` }],
  });
  // The visible message is only the short prompt.
  expect(app.sendMessage).toHaveBeenCalledWith({
    role: "user",
    content: [{ type: "text", text: "Mark my answer." }],
  });
  expect(document.body.textContent).toContain("Half right.");
  document.querySelector('[data-action="next"]')!.click();
  await flush();
  expect(document.querySelector(".vanilla-question-prompt")?.textContent).toBe(
    reviewStep.view.question,
  );
  expect(document.querySelector(".vanilla-question-label")).toBeNull();
  expect(document.querySelector('[data-action="explain"]')).not.toBeNull();
});

it("puts the marking request in the message when the host takes no model context", async () => {
  tools({
    panel_question: [reviewStep],
    panel_answer: [{ markId: "m2", request: "REQUEST", prompt: "Mark my answer." }],
    panel_mark: [{ score: 1, feedback: "Right.", next: { kind: "done" } }],
  });
  app.getHostCapabilities.mockReturnValue({ message: {} });
  await app.ontoolresult({ structuredContent: { panel: true } });
  document.querySelector("textarea")!.value = "An answer";
  document.querySelector('[data-action="submit"]')!.click();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Right."));
  expect(app.updateModelContext).not.toHaveBeenCalled();
  expect(app.sendMessage).toHaveBeenCalledWith({
    role: "user",
    content: [{ type: "text", text: "Mark my answer.\n\nREQUEST" }],
  });
  expect(document.body.textContent).toContain("Nothing is left to ask right now.");
});

it("says plainly when the host cannot pass an answer to its model", async () => {
  tools({
    panel_question: [reviewStep],
    panel_answer: [{ markId: "m3", request: "REQUEST", prompt: "Mark my answer." }],
  });
  app.getHostCapabilities.mockReturnValue({});
  await app.ontoolresult({ structuredContent: { panel: true } });
  document.querySelector("textarea")!.value = "An answer";
  document.querySelector('[data-action="submit"]')!.click();
  await vi.waitFor(() => expect(document.body.textContent).toContain("can't be marked"));
  expect(app.sendMessage).not.toHaveBeenCalled();
});

it("explains, then offers Move on", async () => {
  tools({
    panel_question: [reviewStep],
    panel_explain: [
      {
        kind: "question",
        view: {
          ...reviewStep.view,
          explainable: false,
          lesson: { passage: "Lesson text", fileName: "L1.pdf", pages: [3], asked: true },
        },
      },
    ],
  });
  await app.ontoolresult({ structuredContent: { panel: true } });
  document.querySelector('[data-action="explain"]')!.click();
  await vi.waitFor(() =>
    expect(document.querySelector(".vanilla-question-lesson")?.textContent).toBe("Lesson text"),
  );
  expect(document.querySelector(".vanilla-question-source")?.textContent).toBe("L1.pdf, p. 3");
  expect(document.querySelector('[data-action="move-on"]')).not.toBeNull();
  expect(document.querySelector('[data-action="explain"]')).toBeNull();
});

it("points to the chat when the panel was not opened by study_next", async () => {
  await app.ontoolresult({ isError: true, content: [{ type: "text", text: "Choose a course" }] });
  expect(document.body.textContent).toBe("Check the chat for the next step.");
  expect(app.callServerTool).not.toHaveBeenCalled();
});
