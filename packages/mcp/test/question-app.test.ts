// @vitest-environment jsdom
import { expect, it, vi } from "vitest";

declare const document: {
  body: { innerHTML: string; textContent: string };
  querySelector(selector: string): { textContent: string; innerHTML: string } | null;
};

const app = vi.hoisted(() => ({
  connect: vi.fn().mockResolvedValue(undefined),
  callServerTool: vi.fn(),
  getHostContext: vi.fn().mockReturnValue({ theme: "dark" }),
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

it("shows the full question, the placement position and available progress", async () => {
  document.body.innerHTML = "<main></main>";
  await import("../src/question-app.js");
  // The host's theme at connection applies before any result.
  await vi.waitFor(() => expect(applyDocumentTheme).toHaveBeenCalledWith("dark"));
  app.callServerTool.mockResolvedValueOnce({ structuredContent: { answered: 1 } });
  const shown = {
    structuredContent: {
      topic: "<img>Geometry",
      question: "What is the area when \\(a = 2\\) and <b>b</b> = 3?",
      placement: true,
      placementCheck: { number: 2, of: 10 },
    },
    content: [{ type: "text", text: "Shown." }],
  };
  await app.ontoolresult(shown);
  expect(app.callServerTool).toHaveBeenCalledWith({ name: "study_progress", arguments: {} });
  expect(document.querySelector(".vanilla-question-label")?.textContent).toBe(
    "Placement check · 2 of 10",
  );
  expect(document.querySelector("h2")?.textContent).toBe("<img>Geometry");
  const prompt = document.querySelector(".vanilla-question-prompt");
  expect(prompt?.textContent).toContain("<b>b</b> = 3?");
  expect(prompt?.innerHTML).toContain("<math");
  expect(document.querySelector("footer")?.textContent).toBe("Questions answered: 1");
  expect(document.querySelector("img,b,input,textarea,form")).toBeNull();

  // A question after the check has no label.
  app.callServerTool.mockRejectedValueOnce(new Error("declined"));
  await app.ontoolresult({
    structuredContent: { topic: "Geometry", question: "Area?", placement: false },
  });
  expect(document.querySelector(".vanilla-question-label")).toBeNull();
  expect(document.querySelector(".vanilla-question-prompt")?.textContent).toBe("Area?");
  expect(document.querySelector("footer")?.textContent).toBe("");

  await app.ontoolresult({ isError: true, content: shown.content });
  expect(document.body.textContent).toBe("Check the chat for the next step.");
});

it("follows the host's theme as it changes and ignores unknown values", async () => {
  await import("../src/question-app.js");
  app.onhostcontextchanged({ theme: "light" });
  expect(applyDocumentTheme).toHaveBeenLastCalledWith("light");
  applyDocumentTheme.mockClear();
  app.onhostcontextchanged({ theme: "sepia" });
  app.onhostcontextchanged({});
  expect(applyDocumentTheme).not.toHaveBeenCalled();
});
