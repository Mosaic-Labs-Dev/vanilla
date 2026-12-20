import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  emptyStudentData,
  exportLearner,
  importLearner,
  utcNow,
  uuidv7,
  loadTunables,
  MemoryStore,
  openDatabase,
  type StudentData,
  TutorLog,
} from "@vanilla/core";
import { statusSummary } from "@vanilla/ui";
import { hostThemedTokenCss, inlineTokenCss } from "@vanilla/ui/inline";
import { createServer } from "../src/server.js";

/** Sends one JSON-RPC request to the handler and returns its result. */
async function call(
  handler: ReturnType<typeof createMcpHandler>,
  method: string,
  params: object = {},
) {
  const response = await handler.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await response.text();
  // Responses may come as a server-sent event; take the JSON from its data line.
  const json = text.startsWith("{")
    ? text
    : text
        .split("\n")
        .find((l) => l.startsWith("data:"))!
        .slice(5);
  return JSON.parse(json).result;
}

/** A synthetic student with distinct counts: 3 items, 2 links, 1 queued question. */
function seededStudent(studentId: string): StudentData {
  const data = emptyStudentData(studentId);
  data.map.items = ["a", "b", "c"].map((id) => ({ id, label: `Item ${id}` }));
  data.map.edges = [
    { from: "a", to: "b", confidence: 1, source: "stated" },
    { from: "b", to: "c", confidence: 1, source: "inferred" },
  ];
  data.queue = [
    {
      id: "q1",
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt: "Explain b.",
      itemIds: ["b"],
      rubric: [{ itemId: "b", marks: 1, criteria: "Explains b." }],
      difficulty: null,
      createdAt: "2026-12-16T00:00:00.000Z",
    },
  ];
  return data;
}

async function setup() {
  const db = openDatabase(":memory:");
  const tutorLog = new TutorLog(db);
  const deps = { store: new MemoryStore(), tunables: await loadTunables(), tutorLog };
  const handler = createMcpHandler(() => createServer(deps));
  const tool = (name: string, args: object = {}) =>
    call(handler, "tools/call", { name, arguments: args });
  return { db, deps, handler, tool, learner: tutorLog.localLearner() };
}

describe("MCP server", () => {
  it("lists the tutor tools and the status tool, with no screen", async () => {
    const { handler } = await setup();
    const { tools } = await call(handler, "tools/list");
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
      "get_learner_record",
      "save_learner_note",
      "vanilla_status",
    ]);
    for (const t of tools) expect(t._meta?.ui).toBeUndefined();
  });

  it("sends quizzing to study_next, and to list_courses and build_course without a course", async () => {
    const { db, deps } = await setup();
    onTestFinished(() => db.close());
    const handler = createMcpHandler(() => createServer({ ...deps, db, dataDir: "/tmp" }));
    const init = await call(handler, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.instructions).toMatch(/instead of searching memory/);
    expect(init.instructions).toMatch(/quizzed.*use study_next/);
    expect(init.instructions).toMatch(/list_courses and offer build_course/);
  });

  it("names no study tool when the server offers none", async () => {
    const { handler } = await setup();
    const init = await call(handler, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.instructions).not.toMatch(/study_next|build_course/);
  });

  it("no longer offers or mentions ask_question or record_answer", async () => {
    const { db, deps } = await setup();
    onTestFinished(() => db.close());
    const handler = createMcpHandler(() => createServer({ ...deps, db, dataDir: "/tmp" }));
    const { tools } = await call(handler, "tools/list");
    const names = tools.map((t: { name: string }) => t.name);
    expect(names).toContain("study_next");
    expect(names).not.toContain("ask_question");
    expect(names).not.toContain("record_answer");
    const init = await call(handler, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(JSON.stringify([init.instructions, tools])).not.toMatch(/ask_question|record_answer/);
  });

  it("reads the record back", async () => {
    const { tool, deps, learner } = await setup();
    const log = deps.tutorLog;
    expect((await tool("get_learner_record")).content[0].text).toMatch(/new learner/);
    // Written by the retired ask_question tool: it must stay readable.
    log.addAnswer(learner, "What is RMS?", "Root mean square", "free-text");
    await tool("save_learner_note", { note: "Knows the RMS definition." });
    const text = (await tool("get_learner_record")).content[0].text;
    expect(text).toContain("Root mean square");
    expect(text).toContain("Knows the RMS definition.");
  });

  it("lists the stylesheet and sends its assets only on an explicit resource read", async () => {
    const { handler } = await setup();
    const uri = "vanilla://ui/tokens.css";
    const listing = await call(handler, "resources/list");
    expect(listing.resources).toContainEqual(
      expect.objectContaining({ uri, mimeType: "text/css" }),
    );
    expect(JSON.stringify(listing)).not.toContain("base64,");
    const result = await call(handler, "resources/read", { uri });
    expect(result.contents).toEqual([{ uri, mimeType: "text/css", text: inlineTokenCss() }]);
  });

  it("reports status from core", async () => {
    const { deps, tool } = await setup();
    const result = await tool("vanilla_status");
    expect(result.structuredContent).toMatchObject({
      items: 0,
      edges: 0,
      queuedQuestions: 0,
      tunables: deps.tunables.ids().length,
    });
    expect(result.content).toEqual([
      { type: "text", text: JSON.stringify(result.structuredContent) },
      { type: "text", text: statusSummary(result.structuredContent) },
    ]);
  });

  it("reports distinct item, link and queue counts in the right places", async () => {
    const { deps, tool } = await setup();
    // The chat server keeps one local student in the JSON store.
    await deps.store.save(seededStudent("local"));
    const result = await tool("vanilla_status");
    const status = { items: 3, edges: 2, queuedQuestions: 1, tunables: deps.tunables.ids().length };
    expect(result.structuredContent).toEqual(status);
    expect(JSON.parse(result.content[0].text)).toEqual(status);
    const summary = result.content[1].text;
    expect(summary).toContain("The map has 3 items and 2 links.");
    expect(summary).toContain("The queue holds 1 question.");
    for (const swapped of [
      { ...status, items: status.edges, edges: status.items },
      { ...status, items: status.queuedQuestions, queuedQuestions: status.items },
      { ...status, edges: status.queuedQuestions, queuedQuestions: status.edges },
    ]) {
      expect(summary).not.toBe(statusSummary(swapped));
    }
  });
});

describe("study_next", () => {
  it("lists a self-contained MCP Apps resource linked from show_question", async () => {
    const { db, deps } = await setup();
    onTestFinished(() => db.close());
    const handler = createMcpHandler(() => createServer({ ...deps, db }));
    const uri = "ui://vanilla/question.html";
    const mimeType = "text/html;profile=mcp-app";
    const { resources } = await call(handler, "resources/list");
    expect(resources).toContainEqual(expect.objectContaining({ uri, mimeType }));
    const { tools } = await call(handler, "tools/list");
    expect(tools).toContainEqual(
      expect.objectContaining({
        name: "show_question",
        _meta: expect.objectContaining({ ui: { resourceUri: uri } }),
      }),
    );
    const study = tools.find((tool: { name: string }) => tool.name === "study_next");
    expect(study._meta?.ui).toBeUndefined();
    const { contents } = await call(handler, "resources/read", { uri });
    expect(contents[0]).toMatchObject({ uri, mimeType });
    // Follows the host's theme on a plain background, not the system's.
    expect(contents[0].text).toContain(hostThemedTokenCss());
    expect(contents[0].text).not.toContain("prefers-color-scheme");
    expect(contents[0].text).not.toMatch(/background:[^;]*var\(--grain\)/);
    expect(contents[0].text).toContain("study_progress");
    expect(contents[0].text).not.toContain("<input");
  });

  async function studySetup() {
    const db = openDatabase(":memory:");
    const store = new MemoryStore();
    const data = emptyStudentData("dev");
    data.map.items = [
      {
        id: "area",
        label: "Area of a rectangle",
        sourceQuote: "The area of a rectangle is its length times its width.",
        source: { fileName: "L1.pdf", pages: [2] },
      },
    ];
    await store.save(data);
    const deps = { store, tunables: await loadTunables(), tutorLog: new TutorLog(db), db };
    const handler = createMcpHandler(() => createServer(deps));
    return Object.assign(
      (args: object = {}) => call(handler, "tools/call", { name: "study_next", arguments: args }),
      { handler },
    );
  }

  it("returns a brief from the saved course and saves the chat model's mark", async () => {
    const study = await studySetup();
    const brief = await study();
    expect(brief.structuredContent).toMatchObject({ done: false, topic: "Area of a rectangle" });
    const next = await study({
      previous: {
        question: "Area of a 3 by 4 rectangle?",
        answer: "12",
        score: 1,
        markingConfidence: 0.9,
        feedback: "Right.",
      },
    });
    expect(next.structuredContent).toMatchObject({ done: false, topic: "Area of a rectangle" });
  });

  it("passes a suggestion to stop on in the tool text, and carries on when asked", async () => {
    const study = await studySetup();
    const answer = {
      previous: {
        question: "Area of a 3 by 4 rectangle?",
        answer: "12",
        score: 1,
        markingConfidence: 0.9,
        feedback: "Right.",
      },
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    // Past the placement check, so the selector picks the question.
    await study({ endPlacement: true });
    vi.setSystemTime(Date.now() + 30_000);
    const quick = await study(answer);
    expect(quick.content[0].text).not.toContain("Suggest stopping");
    // An hour on the next answer: a break now gives more than carrying on.
    vi.setSystemTime(Date.now() + 60 * 60_000);
    const long = await study(answer);
    expect(long.content[0].text).toMatch(/Suggest stopping: .*break/u);
    expect(long.content[0].text).toContain("carryOn: true");
    expect(long.structuredContent.stopSuggestion).toMatchObject({ reason: "break" });
    // The learner keeps going: the same reason is not suggested again.
    vi.setSystemTime(Date.now() + 60_000);
    const kept = await study({ ...answer, carryOn: true });
    expect(kept.content[0].text).not.toContain("Suggest stopping");
    expect(kept.structuredContent).toMatchObject({ done: false, topic: "Area of a rectangle" });
  });

  it("marks a multiple-choice answer in code from the question object sent after it", async () => {
    const study = await studySetup();
    await study({ endPlacement: true });
    const next = await study({
      previous: {
        question: "Area of a 2 by 3 rectangle? (a) 5 (b) 6 (c) 10",
        answer: "(a) 5",
        score: 1,
        markingConfidence: 0.9,
        feedback: "Right.",
        spec: {
          version: 1,
          format: "multiple-choice",
          answerType: "single-choice",
          prompt: "Area of a 2 by 3 rectangle?",
          itemIds: ["area"],
          rubric: [{ itemId: "area", criteria: "Multiply the sides", marks: 1 }],
          options: ["5", "6", "10"],
          correctOption: 1,
          misconceptions: ["Adds the sides instead of multiplying", null, null],
        },
        selectedOption: 0,
      },
    });
    expect(next.content[0].text).toContain("Marked in code: 0%.");
    expect(next.content[0].text).toContain("Adds the sides instead of multiplying");
  });

  it("saves the answer before choosing the next topic, even when the same one wins again", async () => {
    const { db, deps } = await setup();
    onTestFinished(() => db.close());
    const data = emptyStudentData("dev");
    data.map.items = [
      {
        id: "area",
        label: "Area of a rectangle",
        sourceQuote: "Length times width.",
        source: { fileName: "L1.pdf", pages: [2] },
      },
    ];
    await deps.store.save(data);
    const handler = createMcpHandler(() => createServer({ ...deps, db }));
    const study = (args: object = {}) =>
      call(handler, "tools/call", { name: "study_next", arguments: args });
    const attempts = async () =>
      (await call(handler, "tools/call", { name: "study_progress", arguments: {} }))
        .structuredContent.topics[0].attempts;
    // First question: a brief and nothing saved yet.
    expect((await study()).structuredContent).toMatchObject({ topic: "Area of a rectangle" });
    expect(await attempts()).toBe(0);
    // The only topic wins again, and the answer is saved first.
    const next = await study({
      previous: {
        question: "Area?",
        answer: "12",
        score: 1,
        markingConfidence: 0.9,
        feedback: "Right.",
      },
    });
    expect(next.structuredContent).toMatchObject({ done: false, topic: "Area of a rectangle" });
    expect(await attempts()).toBe(1);
    // A final answer is saved by the same call; the learner can simply stop.
    await study({
      previous: {
        question: "Area?",
        answer: "12",
        score: 0,
        markingConfidence: 0.9,
        feedback: "No.",
      },
    });
    expect(await attempts()).toBe(2);
  });

  it("explains the waiting topic on request and lets the learner answer or move on", async () => {
    const study = await studySetup();
    await study({ endPlacement: true });
    const explained = await study({ explain: true });
    expect(explained.structuredContent).toMatchObject({
      done: false,
      explanation: { topic: "Area of a rectangle" },
    });
    expect(explained.content[0].text).toContain("asked for an explanation");
    expect(explained.content[0].text).toContain("skipped: true");
    // Moving on is the existing skipped flag, and no new tool is needed.
    const moved = await study({ skipped: true });
    expect(moved.isError).toBeUndefined();
    expect(moved.structuredContent).not.toHaveProperty("explanation");
  });

  it("keeps the passage out of every result until the learner has answered", async () => {
    const passage = "The area of a rectangle is its length times its width.";
    const study = await studySetup();
    const handler = study.handler;
    const tool = (name: string, args: object = {}) =>
      call(handler, "tools/call", { name, arguments: args });
    // Text, structuredContent and _meta: the whole result as the client gets it.
    const leaks = (result: object) => JSON.stringify(result).includes(passage);
    const answer = {
      question: "Area of a 3 by 4 rectangle?",
      answer: "12",
      score: 1,
      markingConfidence: 0.9,
      feedback: "Right.",
    };

    // Placement: the brief and the shown question carry no passage.
    const placement = await study();
    expect(placement.structuredContent).toMatchObject({
      placement: true,
      placementCheck: { number: 1, of: 1 },
    });
    expect(placement.content[0].text).toContain("question 1 of up to 1");
    expect(leaks(placement)).toBe(false);
    const shown = await tool("show_question", { question: answer.question });
    expect(shown.structuredContent).toMatchObject({
      topic: "Area of a rectangle",
      question: answer.question,
      placement: true,
      placementCheck: { number: 1, of: 1 },
    });
    expect(leaks(shown)).toBe(false);
    // Only the call that carries the answer returns the passage.
    const checked = await tool("check_answer", { answer: "12" });
    expect(checked.content[0].text).toContain(passage);
    expect(checked.structuredContent).toMatchObject({ passage });

    // The lesson teaches from the passage; the review question after it does not.
    const lesson = await study({ previous: answer });
    expect(lesson.structuredContent).toMatchObject({ lesson: true, sourceQuote: passage });
    expect(leaks(await tool("show_question", { question: answer.question }))).toBe(false);
    const review = await study({ previous: answer });
    expect(review.structuredContent).toMatchObject({ lesson: false, placement: false });
    expect(leaks(review)).toBe(false);
    expect(leaks(await tool("show_question", { question: answer.question }))).toBe(false);
    expect((await tool("check_answer", { answer: "12" })).content[0].text).toContain(passage);
  });

  it("refuses to show or check a question when none is waiting", async () => {
    const study = await studySetup();
    const tool = (name: string, args: object) =>
      call(study.handler, "tools/call", { name, arguments: args });
    const shown = await tool("show_question", { question: "Area?" });
    expect(shown.isError).toBe(true);
    expect(shown.content[0].text).toContain("Call study_next first");
    const checked = await tool("check_answer", { answer: "12" });
    expect(checked.isError).toBe(true);
    expect(checked.content[0].text).toContain("No question is waiting");
  });

  it("explains a mark sent with no question waiting", async () => {
    const study = await studySetup();
    const result = await study({ skipped: true });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("No question is waiting");
  });
});

describe("set_exam_date and study_progress", () => {
  it("saves the date and reports it with each topic", async () => {
    const db = openDatabase(":memory:");
    const store = new MemoryStore();
    const data = emptyStudentData("dev");
    data.map.items = [
      {
        id: "area",
        label: "Area of a rectangle",
        sourceQuote: "The area of a rectangle is its length times its width.",
        source: { fileName: "L1.pdf", pages: [2] },
      },
    ];
    await store.save(data);
    const deps = { store, tunables: await loadTunables(), tutorLog: new TutorLog(db), db };
    const handler = createMcpHandler(() => createServer(deps));
    const tool = (name: string, args: object = {}) =>
      call(handler, "tools/call", { name, arguments: args });
    expect((await tool("set_exam_date", { date: "2027-06-01" })).content[0].text).toContain(
      "2027-06-01",
    );
    const progress = await tool("study_progress");
    expect(progress.content[0].text).toContain("Exam date: 2027-06-01");
    expect(progress.content[0].text).toContain("Area of a rectangle");
  });

  it("saves several named exams with their importance", async () => {
    const db = openDatabase(":memory:");
    const store = new MemoryStore();
    const data = emptyStudentData("dev");
    data.map.items = [
      {
        id: "area",
        label: "Area of a rectangle",
        sourceQuote: "The area of a rectangle is its length times its width.",
        source: { fileName: "L1.pdf", pages: [2] },
      },
    ];
    await store.save(data);
    const deps = { store, tunables: await loadTunables(), tutorLog: new TutorLog(db), db };
    const handler = createMcpHandler(() => createServer(deps));
    const tool = (name: string, args: object = {}) =>
      call(handler, "tools/call", { name, arguments: args });
    expect(
      (await tool("set_exam_date", { date: "2027-06-01", name: "Paper 1" })).content[0].text,
    ).toContain("Paper 1, 2027-06-01");
    await new Promise((resolve) => setTimeout(resolve, 2));
    await tool("set_exam_date", { date: "2027-06-08", name: "Paper 2", importance: 2 });
    const text = (await tool("study_progress")).content[0].text;
    expect(text).toContain("Exams: Paper 1 2027-06-01; Paper 2 2027-06-08 (counts 2).");
  });
});

describe("list_topics and record_past_attempt", () => {
  it("lists topic ids and records an old marked answer against one", async () => {
    const db = openDatabase(":memory:");
    const store = new MemoryStore();
    const data = emptyStudentData("dev");
    data.map.items = [
      {
        id: "area",
        label: "Area of a rectangle",
        sourceQuote: "The area of a rectangle is its length times its width.",
        source: { fileName: "L1.pdf", pages: [2] },
      },
    ];
    await store.save(data);
    const deps = { store, tunables: await loadTunables(), tutorLog: new TutorLog(db), db };
    const handler = createMcpHandler(() => createServer(deps));
    const tool = (name: string, args: object = {}) =>
      call(handler, "tools/call", { name, arguments: args });
    expect((await tool("list_topics")).content[0].text).toBe("- area: Area of a rectangle");
    const attempt = {
      itemId: "area",
      question: "Find the area of a 3 by 4 rectangle.",
      answer: "12",
      score: 1,
      markingConfidence: 0.8,
      feedback: "Correct.",
      answeredOn: "2026-11-01",
    };
    expect((await tool("record_past_attempt", attempt)).content[0].text).toBe("Recorded.");
    const unknown = await tool("record_past_attempt", { ...attempt, itemId: "volume" });
    expect(unknown.isError).toBe(true);
    expect((await tool("study_progress")).content[0].text).toContain("1 attempt");
  });
});

it("serves the selected learner after importing an older record into a used store", async () => {
  const { db, deps, learner, tool } = await setup();
  const source = openDatabase(":memory:");
  onTestFinished(() => {
    vi.unstubAllEnvs();
    source.close();
    db.close();
  });
  const older = uuidv7(0);
  source
    .prepare("INSERT INTO learners (id,created_at,updated_at) VALUES (?,?,?)")
    .run(older, utcNow(), utcNow());
  new TutorLog(source).addNote(older, "imported note");
  deps.tutorLog.addNote(learner, "resident note");
  importLearner(db, exportLearner(source, older));
  expect(() => createServer(deps)).toThrow(/VANILLA_LOCAL_LEARNER_ID/);
  vi.stubEnv("VANILLA_LOCAL_LEARNER_ID", learner);
  const resident = (await tool("get_learner_record")).content[0].text;
  expect(resident).toContain("resident note");
  expect(resident).not.toContain("imported note");
  vi.stubEnv("VANILLA_LOCAL_LEARNER_ID", older);
  const imported = (await tool("get_learner_record")).content[0].text;
  expect(imported).toContain("imported note");
  expect(imported).not.toContain("resident note");
  await tool("save_learner_note", { note: "after import" });
  expect(deps.tutorLog.notes(older)).toHaveLength(2);
  expect(deps.tutorLog.notes(learner)).toHaveLength(1);
});
