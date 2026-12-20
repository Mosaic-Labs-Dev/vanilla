import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  JsonFileStore,
  loadTunables,
  MapStore,
  openDatabase,
  PAPER_GUESS_SYSTEM,
  TutorLog,
} from "@vanilla/core";
import { geometryCourse } from "../../core/test/fixtures/geometry/course.js";
import { createServer } from "../src/server.js";

// The fixture begins at page text. Replace only PDF decoding.
vi.mock("unpdf", () => ({
  getDocumentProxy: async (bytes: Uint8Array) => bytes,
  extractText: async (bytes: Uint8Array) => ({
    text: new TextDecoder().decode(bytes).split("\f"),
  }),
}));

// Keep the fixture's file order, which its scripted replies follow.
const order = geometryCourse().documents.map((d) => d.name);
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    readdir: async (path: string) =>
      (await fs.readdir(path)).sort((a, b) => order.indexOf(a) - order.indexOf(b)),
  };
});

async function call(handler: ReturnType<typeof createMcpHandler>, name: string, args: object) {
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
  return JSON.parse(json).result;
}

it("builds a course from a folder in chat, then studies it", async () => {
  const fixture = geometryCourse();
  const folder = mkdtempSync(join(tmpdir(), "vanilla-course-"));
  for (const doc of fixture.documents) writeFileSync(join(folder, doc.name), doc.pages.join("\f"));
  const dataDir = mkdtempSync(join(tmpdir(), "vanilla-data-"));
  const db = openDatabase(":memory:");
  const deps = {
    store: new JsonFileStore(dataDir),
    tunables: await loadTunables(),
    tutorLog: new TutorLog(db),
    db,
    dataDir,
  };
  const handler = createMcpHandler(() => createServer(deps));

  let replies: { id: string; text: string }[] = [];
  let result;
  for (let round = 0; round < 100; round++) {
    result = await call(handler, "build_course", { folder, replies });
    if (!result.structuredContent) break;
    replies = [];
    for (const { id, request } of result.structuredContent.pending)
      replies.push({ id, text: (await fixture.llm.complete(request)).text });
  }
  expect(result.content[0].text).toContain("is built");
  const opened = await call(handler, "study_next", {});
  expect(opened.structuredContent).toMatchObject({ panel: true });
  expect((await call(handler, "panel_question", {})).structuredContent).toMatchObject({
    kind: "question",
  });
  const again = await call(handler, "build_course", { folder });
  expect(again.content[0].text).toContain("already saved");

  // A second course under its own name. The same files make the same
  // requests, so the stored replies build it in one pass.
  const second = await call(handler, "build_course", { course: "paper-2", folder });
  expect(second.content[0].text).toContain("The course paper-2 is built");
  expect((await call(handler, "list_courses", {})).structuredContent).toEqual({
    courses: ["dev", "paper-2"],
  });
  const unnamed = await call(handler, "study_next", {});
  expect(unnamed.isError).toBe(true);
  expect(unnamed.content[0].text).toContain("dev, paper-2");
  expect(await call(handler, "study_next", { course: "paper-2" })).toMatchObject({
    structuredContent: { panel: true, course: "paper-2" },
  });
  await call(handler, "set_exam_date", { course: "paper-2", date: "2027-06-01" });
  const progress = async (course: string) =>
    (await call(handler, "study_progress", { course })).structuredContent;
  expect(await progress("paper-2")).toMatchObject({ examDate: "2027-06-01", answered: 0 });
  expect(await progress("dev")).toMatchObject({ examDate: null, answered: 0 });
});

it("continues a build in a new chat from the saved replies", async () => {
  const fixture = geometryCourse();
  const folder = mkdtempSync(join(tmpdir(), "vanilla-course-"));
  for (const doc of fixture.documents) writeFileSync(join(folder, doc.name), doc.pages.join("\f"));
  const dataDir = mkdtempSync(join(tmpdir(), "vanilla-data-"));
  const db = openDatabase(":memory:");
  const deps = {
    store: new JsonFileStore(dataDir),
    tunables: await loadTunables(),
    tutorLog: new TutorLog(db),
    db,
    dataDir,
  };
  // Each chat is a new server session over the same data folder and database.
  const chat = () => createMcpHandler(() => createServer(deps));
  const answer = async (result: {
    structuredContent: { pending: { id: string; request: never }[] };
  }) =>
    Promise.all(
      result.structuredContent.pending.map(async ({ id, request }) => ({
        id,
        text: (await fixture.llm.complete(request)).text,
      })),
    );
  const first = chat();
  const opened = await call(first, "build_course", { folder });
  await call(first, "build_course", { folder, replies: await answer(opened) });

  const second = chat();
  let result = await call(second, "build_course", { folder });
  expect(result.structuredContent.answered).toBeGreaterThan(0);
  expect(result.content[0].text).toContain("can continue in a new chat");
  for (let round = 0; round < 100 && result.structuredContent; round++)
    result = await call(second, "build_course", { folder, replies: await answer(result) });
  expect(result.content[0].text).toContain("is built");
});

it("reviews guessed topics and timed-paper choices after a chat build (#539)", async () => {
  const fixture = geometryCourse();
  const folder = mkdtempSync(join(tmpdir(), "vanilla-course-"));
  for (const doc of fixture.documents) writeFileSync(join(folder, doc.name), doc.pages.join("\f"));
  const dataDir = mkdtempSync(join(tmpdir(), "vanilla-data-"));
  const db = openDatabase(":memory:");
  const deps = {
    store: new JsonFileStore(dataDir),
    tunables: await loadTunables(),
    tutorLog: new TutorLog(db),
    db,
    dataDir,
  };
  const handler = createMcpHandler(() => createServer(deps));
  // The tagging reply leaves Q1(a) untagged, so the build asks for a guess.
  const reply = async (request: { system?: string }) => {
    if (request.system === PAPER_GUESS_SYSTEM)
      return JSON.stringify({ parts: [{ partId: "Q1(a)", itemId: "l1-area" }] });
    const data = JSON.parse((await fixture.llm.complete(request as never)).text);
    if (data.parts && !data.questions) data.parts[0].primary = [];
    return JSON.stringify(data);
  };
  let replies: { id: string; text: string }[] = [];
  let result;
  for (let round = 0; round < 100; round++) {
    result = await call(handler, "build_course", { folder, replies });
    if (!result.structuredContent) break;
    replies = [];
    for (const { id, request } of result.structuredContent.pending)
      replies.push({ id, text: await reply(request) });
  }
  expect(result.content[0].text).toContain("review_course");
  // The built course is copied into the database under its name (ADR-0154).
  const copy = new MapStore(db, new TutorLog(db).localLearner(), "dev");
  expect(copy.readMap()).toEqual(JSON.parse(readFileSync(join(dataDir, "dev.json"), "utf8")).map);

  const review = await call(handler, "review_course", {});
  expect(review.structuredContent).toEqual({
    guesses: [
      {
        fileName: "Exam.pdf",
        partId: "Q1(a)",
        text: "Find the area of its base.",
        itemId: "l1-area",
      },
    ],
    papers: [{ fileName: "Exam.pdf", year: expect.any(Number), reservation: null }],
    offSyllabus: [],
  });
  expect(review.content[0].text).toContain("Guessed: ");
  expect(review.content[0].text).toContain("l2-volume: ");

  const file = join(dataDir, "dev.json");
  const before = readFileSync(file, "utf8");
  const wrong = await call(handler, "review_course", {
    tags: [{ fileName: "Exam.pdf", partId: "Q1(b)", itemId: null }],
  });
  expect(wrong.isError).toBe(true);
  expect(readFileSync(file, "utf8")).toBe(before);

  const saved = await call(handler, "review_course", {
    tags: [{ fileName: "Exam.pdf", partId: "Q1(a)", itemId: null }],
    reservations: [{ fileName: "Exam.pdf", reservation: "practice" }],
  });
  expect(saved.content[0].text).toContain("Nothing is left to review");
  expect(saved.content[0].text).toContain("likely off syllabus");
  expect(saved.structuredContent!.offSyllabus).toEqual([
    { fileName: "Exam.pdf", partId: "Q1(a)", text: "Find the area of its base." },
  ]);
  const { extraction, learner } = JSON.parse(readFileSync(file, "utf8"));
  expect(learner).toBeDefined();
  expect(extraction.papers[0].unmapped).toEqual(["Q1(a)"]);
  expect(extraction.papers[0].tags[0]).toEqual({ partId: "Q1(a)", primary: [], secondary: [] });
  expect(extraction.papers[0].itemShares).toEqual({ "l2-volume": 2 / 3 });
  expect(
    extraction.files.find((f: { fileName: string }) => f.fileName === "Exam.pdf"),
  ).toMatchObject({
    reservation: "practice",
  });
  expect(await call(handler, "panel_question", {})).toMatchObject({
    structuredContent: { kind: "question" },
  });
});

it("names files that cannot be used and builds without them when asked to skip them", async () => {
  const fixture = geometryCourse();
  const folder = mkdtempSync(join(tmpdir(), "vanilla-course-"));
  for (const doc of fixture.documents) writeFileSync(join(folder, doc.name), doc.pages.join("\f"));
  writeFileSync(join(folder, "Outline2.pdf"), "Faculty course outline\fLectures and assessment.");
  writeFileSync(join(folder, "Marks.pdf"), "Mark scheme for the 2025 paper\fQ1 answers.");
  const dataDir = mkdtempSync(join(tmpdir(), "vanilla-data-"));
  const db = openDatabase(":memory:");
  const deps = {
    store: new JsonFileStore(dataDir),
    tunables: await loadTunables(),
    tutorLog: new TutorLog(db),
    db,
    dataDir,
  };
  const handler = createMcpHandler(() => createServer(deps));
  const extra = (kind: string) =>
    JSON.stringify({
      kind,
      title: "Extra",
      description: "Extra file",
      year: null,
      number: null,
      numberEnd: null,
      confidence: 1,
      reason: "Test file.",
    });
  const run = async (skip?: string[]) => {
    let replies: { id: string; text: string }[] = [];
    let result;
    for (let round = 0; round < 100; round++) {
      result = await call(handler, "build_course", { folder, replies, ...(skip ? { skip } : {}) });
      if (!result.structuredContent) break;
      replies = [];
      for (const { id, request } of result.structuredContent.pending) {
        const content = JSON.stringify(request.messages);
        const text = content.includes("Outline2.pdf")
          ? extra("syllabus")
          : content.includes("Marks.pdf")
            ? extra("mark-scheme")
            : (await fixture.llm.complete(request)).text;
        replies.push({ id, text });
      }
    }
    return result.content[0].text as string;
  };

  const twoSyllabi = await run();
  expect(twoSyllabi).toContain("Select only one syllabus");
  expect(twoSyllabi).toContain("Outline.pdf");
  expect(twoSyllabi).toContain("Outline2.pdf");
  expect(twoSyllabi).toContain("`skip`");

  const markScheme = await run(["Outline2.pdf"]);
  expect(markScheme).toContain("Mark schemes and supervision sheets are not supported yet");
  expect(markScheme).toContain("Marks.pdf");
  expect(markScheme).toContain("`skip`");

  const built = await run(["Outline2.pdf", "Marks.pdf", "Missing.pdf"]);
  expect(built).toContain("Left out as asked: Outline2.pdf, Marks.pdf.");
  expect(built).toContain("No file named Missing.pdf was found to skip.");
  expect(built).toContain("is built");
});
