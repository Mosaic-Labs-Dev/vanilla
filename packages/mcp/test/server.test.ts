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
import { createServer, extrasFromEnv } from "../src/server.js";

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
    // Study happens in the panel; the chat model stays out of it (ADR-0162).
    expect(init.instructions).toMatch(/stay silent about the study/);
    expect(init.instructions).toMatch(/do not quiz the learner yourself/);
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

describe("study in the side panel (ADR-0162)", () => {
  const passage = "The area of a rectangle is its length times its width.";
  const appOnly = [
    "panel_answer",
    "panel_end_placement",
    "panel_explain",
    "panel_mark",
    "panel_move_on",
    "panel_question",
  ];

  async function studySetup(options: { extras?: boolean; store?: MemoryStore } = {}) {
    const db = openDatabase(":memory:");
    onTestFinished(() => db.close());
    const store = options.store ?? new MemoryStore();
    const data = emptyStudentData("dev");
    data.map.items = [
      {
        id: "area",
        label: "Area of a rectangle",
        sourceQuote: passage,
        source: { fileName: "L1.pdf", pages: [2] },
      },
    ];
    await store.save(data);
    const deps = {
      store,
      tunables: await loadTunables(),
      tutorLog: new TutorLog(db),
      db,
      ...(options.extras === undefined ? {} : { extras: options.extras }),
    };
    const handler = createMcpHandler(() => createServer(deps));
    const tool = (name: string, args: object = {}) =>
      call(handler, "tools/call", { name, arguments: args });
    // The panel's answer, then the chat model's mark, then the panel's wait.
    // Opening the panel starts a session; later questions come with each mark.
    let question: string | undefined;
    async function answer(mark: { score: number; carryOn?: boolean }) {
      question ??= (await tool("panel_question")).structuredContent.view.question;
      const handoff = (
        await tool("panel_answer", {
          question,
          answer: "length times width",
          ...(mark.carryOn ? { carryOn: true } : {}),
        })
      ).structuredContent;
      const saved = await tool("mark_answer", {
        markId: handoff.markId,
        score: mark.score,
        markingConfidence: 0.9,
        feedback: "Right.",
      });
      const shown = (await tool("panel_mark", { markId: handoff.markId })).structuredContent;
      question = shown.next.view?.question;
      return { handoff, saved, shown };
    }
    return { db, handler, tool, answer };
  }

  it("links the panel from study_next and keeps the panel's tools app-only", async () => {
    const { handler } = await studySetup();
    const uri = "ui://vanilla/question.html";
    const mimeType = "text/html;profile=mcp-app";
    const { resources } = await call(handler, "resources/list");
    expect(resources).toContainEqual(expect.objectContaining({ uri, mimeType }));
    const { tools } = await call(handler, "tools/list");
    const byName = new Map(tools.map((t: { name: string }) => [t.name, t]));
    expect(byName.get("study_next")).toMatchObject({ _meta: { ui: { resourceUri: uri } } });
    for (const name of appOnly)
      expect(byName.get(name), name).toMatchObject({ _meta: { ui: { visibility: ["app"] } } });
    for (const name of ["study_next", "mark_answer", "set_exam_date", "study_progress"])
      expect(
        (byName.get(name) as { _meta?: { ui?: { visibility?: string[] } } })._meta?.ui?.visibility,
        name,
      ).toBeUndefined();
    const { contents } = await call(handler, "resources/read", { uri });
    expect(contents[0]).toMatchObject({ uri, mimeType });
    // The widget answers through the server tool, never through the chat box.
    expect(contents[0].text).toContain("panel_answer");
    expect(contents[0].text).toContain("panel_mark");
  });

  it("follows the host's theme on a plain background", async () => {
    const { handler } = await studySetup();
    const uri = "ui://vanilla/question.html";
    const { contents } = await call(handler, "resources/read", { uri });
    const html: string = contents[0].text;
    expect(html).toContain(hostThemedTokenCss());
    expect(html).not.toContain("prefers-color-scheme");
    expect(html).toContain("body { background: var(--paper);");
    expect(html).not.toContain("var(--paper) var(--grain)");
  });

  it("keeps the passage out of everything the chat model sees until the answer is in", async () => {
    const { handler, tool, answer } = await studySetup();
    const init = await call(handler, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    const { tools } = await call(handler, "tools/list");
    const opened = await tool("study_next");
    expect(opened.structuredContent).toEqual({ panel: true, course: "dev" });
    expect(opened.content[0].text).toMatch(/Do not write any question, answer, hint/u);
    // A placement question and, after the check, a review question.
    const placement = await tool("panel_question");
    expect(placement.structuredContent.view.placement).toBe(true);
    const seen = JSON.stringify([init, tools, opened, placement]);
    expect(seen).not.toContain(passage);
    expect(seen).not.toMatch(/criteria|rubric"|model answer/iu);
    const first = await answer({ score: 1 });
    // The marking request is made only once the answer is in, and carries it.
    expect(first.handoff.request).toContain(passage);
    expect(first.handoff.request).toContain("length times width");
    expect(first.saved.content[0].text).not.toContain(passage);
    // A new topic is taught first, in the panel only: the passage is a lesson there.
    expect(first.shown.next).toMatchObject({
      kind: "question",
      view: { placement: false, lesson: { passage } },
    });
    // Once taught, a review question carries no passage at all.
    const second = await answer({ score: 1 });
    expect(second.shown.next).toMatchObject({ kind: "question", view: { placement: false } });
    expect(JSON.stringify(second.shown.next)).not.toContain(passage);
  });

  it("labels placement questions with their position", async () => {
    const { tool } = await studySetup();
    await tool("study_next");
    const shown = (await tool("panel_question")).structuredContent;
    expect(shown).toMatchObject({
      kind: "question",
      view: {
        placement: true,
        placementCheck: { number: 1, of: 1 },
        explainable: false,
        question: "In a few sentences, explain: Area of a rectangle",
      },
    });
  });

  it("saves the chat model's mark with the panel's wording and shows it in the panel", async () => {
    const { db, tool, answer } = await studySetup();
    await tool("panel_end_placement");
    const { shown } = await answer({ score: 1 });
    expect(shown).toMatchObject({ score: 1, feedback: "Right.", next: { kind: "question" } });
    const progress = (await tool("study_progress")).structuredContent;
    expect(progress.answered).toBe(1);
    const log = new TutorLog(db);
    expect(log.answers(log.localLearner())).toContainEqual(
      expect.objectContaining({
        question: "In a few sentences, explain: Area of a rectangle",
        answer: "length times width",
      }),
    );
  });

  it("refuses a mark with an unknown markId, and a repeated mark", async () => {
    const { tool, answer } = await studySetup();
    const unknown = await tool("mark_answer", {
      markId: "nope",
      score: 1,
      markingConfidence: 1,
      feedback: "x",
    });
    expect(unknown.isError).toBe(true);
    const { handoff } = await answer({ score: 1 });
    const again = await tool("mark_answer", {
      markId: handoff.markId,
      score: 0,
      markingConfidence: 1,
      feedback: "x",
    });
    expect(again.isError).toBe(true);
  });

  it("shows a suggestion to stop in the panel, and carries on when the learner chooses", async () => {
    const { tool, answer } = await studySetup();
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    await tool("panel_end_placement");
    vi.setSystemTime(Date.now() + 30_000);
    expect((await answer({ score: 1 })).shown.next.view.stopSuggestion).toBeUndefined();
    vi.setSystemTime(Date.now() + 60 * 60_000);
    const long = await answer({ score: 1 });
    expect(long.shown.next.view.stopSuggestion).toMatchObject({ reason: "break" });
    vi.setSystemTime(Date.now() + 60_000);
    const kept = await answer({ score: 1, carryOn: true });
    expect(kept.shown.next.view.stopSuggestion).toBeUndefined();
  });

  it("explains a taught question from the passage, then lets the learner move on", async () => {
    const { tool } = await studySetup();
    // Not on the placement check.
    expect((await tool("panel_explain")).isError).toBe(true);
    await tool("panel_end_placement");
    const lesson = (await tool("panel_question")).structuredContent.view;
    expect(lesson).toMatchObject({ explainable: true, lesson: { passage, asked: false } });
    const explained = (await tool("panel_explain")).structuredContent.view;
    expect(explained).toMatchObject({ explainable: false, lesson: { passage, asked: true } });
    const moved = await tool("panel_move_on");
    expect(moved.isError).toBeUndefined();
    expect(moved.structuredContent.kind).toBe("question");
  });

  it("says when no course is saved", async () => {
    const db = openDatabase(":memory:");
    onTestFinished(() => db.close());
    const deps = {
      store: new MemoryStore(),
      tunables: await loadTunables(),
      tutorLog: new TutorLog(db),
      db,
    };
    const handler = createMcpHandler(() => createServer(deps));
    const opened = await call(handler, "tools/call", { name: "study_next", arguments: {} });
    expect(opened.content[0].text).toContain("No course is saved yet");
    expect(opened.structuredContent).toBeUndefined();
  });

  it("keeps the extras off by default and gates each one", async () => {
    expect(extrasFromEnv({})).toBe(false);
    expect(extrasFromEnv({ VANILLA_EXTRAS: "0" })).toBe(false);
    expect(extrasFromEnv({ VANILLA_EXTRAS: "1" })).toBe(true);
    for (const extras of [false, true]) {
      const store = new MemoryStore();
      const stretch = vi.fn(async () => []);
      Object.assign(store, { stretchParts: stretch });
      const { handler, tool, answer } = await studySetup({ store, extras });
      const { tools } = await call(handler, "tools/list");
      const examTool = tools.find((t: { name: string }) => t.name === "set_exam_date");
      // Several exams per course.
      expect(Object.keys(examTool.inputSchema.properties).includes("name")).toBe(extras);
      // Stretch questions: the course's off-syllabus parts are not even read.
      await tool("panel_end_placement");
      await answer({ score: 1 });
      expect(stretch.mock.calls.length > 0).toBe(extras);
      // Mastery labels.
      const progress = await tool("study_progress");
      expect("learned" in progress.structuredContent.topics[0]).toBe(extras);
      if (!extras) expect(progress.content[0].text).not.toContain("learned");
    }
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

  it("saves several named exams with their importance when extras are on", async () => {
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
    const deps = {
      store,
      tunables: await loadTunables(),
      tutorLog: new TutorLog(db),
      db,
      extras: true,
    };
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
