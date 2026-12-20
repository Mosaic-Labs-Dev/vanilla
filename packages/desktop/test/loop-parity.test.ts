// #127: the desktop app drives the tutoring loop through the same shared core
// as the MCP tools. One answer -> next question cycle runs through each adapter
// on the same course, and both make the same core calls: record the answer
// (PracticeStore.save), update and select with the shared selector
// (pickPracticeItem) and publish the next question (PracticeStore.publish).

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  emptyStudentData,
  FakeLlm,
  JsonFileStore,
  loadTunables,
  localDatabasePath,
  openDatabase,
  pickPracticeItem,
  TutorLog,
  type StudentData,
} from "@vanilla/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PracticeStore } from "../../core/src/db/practice-store.js";
import { createServer } from "../../mcp/src/server.js";
import { desktopApp } from "./support/desktop-app.js";

vi.mock("../../core/src/selector/practice-pick.js", async (original) => {
  const actual = await original<typeof import("../../core/src/selector/practice-pick.js")>();
  return { ...actual, pickPracticeItem: vi.fn(actual.pickPracticeItem) };
});

// The selector samples with Math.random (ADR-0053): pin it so both adapters draw alike.
beforeEach(() => vi.spyOn(Math, "random").mockReturnValue(0.75));
afterEach(() => vi.restoreAllMocks());

function course(): StudentData {
  const data = emptyStudentData("dev");
  data.map.items = [
    {
      id: "area",
      label: "Area of a rectangle",
      sourceQuote: "The area of a rectangle is its length times its width.",
      source: { fileName: "L1.pdf", pages: [2] },
    },
    {
      id: "perimeter",
      label: "Perimeter of a rectangle",
      sourceQuote: "The perimeter of a rectangle is twice the sum of its length and width.",
      source: { fileName: "L1.pdf", pages: [3] },
    },
  ];
  return data;
}

async function folderWithCourse() {
  const dir = mkdtempSync(join(tmpdir(), "vanilla-parity-"));
  await new JsonFileStore(dir).save(course());
  return dir;
}

const draft = (prompt: string) =>
  JSON.stringify({
    difficulty: 0,
    question: {
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt,
      itemIds: ["target"],
      rubric: [{ itemId: "target", marks: 1, criteria: "Private solution" }],
    },
  });
const mark = (score: number) =>
  JSON.stringify({
    parts: [{ itemId: "target", score, feedback: "Right.", markingConfidence: 0.9 }],
  });

/** The core calls one cycle makes, in the terms both adapters share. */
function recordCoreCalls() {
  const save = vi.spyOn(PracticeStore.prototype, "save");
  const publish = vi.spyOn(PracticeStore.prototype, "publish");
  const pick = vi.mocked(pickPracticeItem);
  for (const spy of [save, publish, pick]) spy.mockClear();
  return () => ({
    recorded: save.mock.calls.map(([, , , result]) => ({
      itemId: result.parts[0]!.itemId,
      score: result.parts[0]!.score,
    })),
    selected: [...new Set(pick.mock.results.map((r) => (r.value as { itemId: string }).itemId))],
    published: publish.mock.calls.map(([spec]) => spec.itemIds[0]),
  });
}

async function mcpCycle(score: number) {
  const dir = await folderWithCourse();
  const db = openDatabase(localDatabasePath(dir));
  const deps = {
    store: new JsonFileStore(dir),
    tunables: await loadTunables(),
    tutorLog: new TutorLog(db),
    db,
  };
  const handler = createMcpHandler(() => createServer(deps));
  const tool = async (name: string, args: object = {}) => {
    const response = await handler.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
    );
    const text = await response.text();
    const json = text.startsWith("{")
      ? text
      : text
          .split("\n")
          .find((l) => l.startsWith("data:"))!
          .slice(5);
    return JSON.parse(json).result as { structuredContent: { markId: string } };
  };
  // Past the placement check, as the desktop run below. The panel answers and
  // the chat model marks (ADR-0162).
  await tool("panel_end_placement");
  const calls = recordCoreCalls();
  const { markId } = (
    await tool("panel_answer", { question: "Area of a 3 by 4 rectangle?", answer: "12" })
  ).structuredContent;
  await tool("mark_answer", { markId, score, markingConfidence: 0.9, feedback: "Right." });
  const result = calls();
  db.close();
  return result;
}

async function desktopCycle(score: number) {
  const dir = await folderWithCourse();
  const llm = new FakeLlm([draft("Area of a 3 by 4 rectangle?"), mark(score), draft("Next?")]);
  const { post } = desktopApp(dir, llm);
  expect((await post("example", {})).status).toBe(200);
  expect((await post("end-placement")).status).toBe(200);
  const first = (await (await post("practice")).json()) as { token: string };
  const calls = recordCoreCalls();
  const marked = await post("mark", {
    token: first.token,
    answer: "12",
    responseTimeMs: 2000,
    consent: true,
  });
  expect(marked.status).toBe(200);
  const next = await post("practice");
  expect(next.status).toBe(200);
  return { ...calls(), llmCalls: llm.requests.length };
}

it("records, updates and selects through the same core calls as the MCP study loop", async () => {
  for (const score of [0, 1]) {
    const mcp = await mcpCycle(score);
    const desktop = await desktopCycle(score);
    // One answer recorded, on the same item, with the same mark.
    expect(desktop.recorded).toEqual(mcp.recorded);
    expect(desktop.recorded).toHaveLength(1);
    expect(desktop.recorded[0]!.score).toBe(score);
    // The same shared selector picked the same next item, and it was published.
    expect(desktop.selected).toEqual(mcp.selected);
    expect(desktop.selected).toHaveLength(1);
    expect(desktop.published).toEqual(mcp.published);
    expect(desktop.published).toHaveLength(1);
    // The desktop adapter's model wrote the first question, marked it and wrote the next.
    expect(desktop.llmCalls).toBe(3);
  }
});
