import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { JsonFileStore, loadTunables, MapStore, openDatabase, TutorLog } from "@vanilla/core";
import { geometryCourse } from "../../core/test/fixtures/geometry/course.js";
import { geometrySubmission } from "../../core/test/fixtures/geometry/submission.js";
import { createServer } from "../src/server.js";

// The fixture begins at page text. Replace only PDF decoding.
vi.mock("unpdf", () => ({
  getDocumentProxy: async (bytes: Uint8Array) => bytes,
  extractText: async (bytes: Uint8Array) => ({
    text: new TextDecoder().decode(bytes).split("\f"),
  }),
}));

// Keep the fixture's file order, so the recipe lists files as the fixture does.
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

async function setup(extra: Record<string, string> = {}) {
  const fixture = geometryCourse();
  const folder = mkdtempSync(join(tmpdir(), "vanilla-course-"));
  for (const doc of fixture.documents) writeFileSync(join(folder, doc.name), doc.pages.join("\f"));
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(folder, name), text);
  const dataDir = mkdtempSync(join(tmpdir(), "vanilla-data-"));
  const db = openDatabase(":memory:");
  const deps = {
    store: new JsonFileStore(dataDir),
    tunables: await loadTunables(),
    tutorLog: new TutorLog(db),
    db,
    dataDir,
  };
  return { folder, dataDir, db, deps, handler: createMcpHandler(() => createServer(deps)) };
}

it("builds a course in chat with one recipe and one save, then studies it", async () => {
  const { folder, handler } = await setup();
  // Call 1: the whole recipe, with every file's text.
  const recipe = await call(handler, "build_course", { folder });
  expect(recipe.content[0].text).toContain("# Build the course in one go");
  expect(recipe.content[0].text).toContain("--- page 2 ---\nArea\nThe area of a rectangle");
  expect(recipe.structuredContent).toEqual({
    included: ["L2.pdf", "Exam.pdf", "Outline.pdf", "L1.pdf"],
    deferred: [],
  });
  // Call 2: the whole course map.
  const built = await call(handler, "save_course", { folder, ...geometrySubmission() });
  expect(built.content[0].text).toContain(
    "The course dev is built: 2 topics and 1 prerequisite links",
  );
  expect(built.structuredContent).toEqual({ status: "built", items: 2, edges: 1 });

  const opened = await call(handler, "study_next", {});
  expect(opened.structuredContent).toMatchObject({ panel: true });
  expect((await call(handler, "panel_question", {})).structuredContent).toMatchObject({
    kind: "question",
  });
  const again = await call(handler, "build_course", { folder });
  expect(again.content[0].text).toContain("already saved");

  // A second course under its own name.
  await call(handler, "build_course", { course: "paper-2", folder });
  const second = await call(handler, "save_course", {
    course: "paper-2",
    folder,
    ...geometrySubmission(),
  });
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

it("lists every fix in one reply and builds once the corrected part is sent", async () => {
  const { folder, handler } = await setup();
  const bad = geometrySubmission();
  bad.lectures![1]!.items[0]!.sourceQuote = "To find an area of a rectangle.";
  bad.papers![0]!.questions[0]!.parts[1]!.primary = ["l2-volumes"];
  const first = await call(handler, "save_course", { folder, ...bad });
  expect(first.structuredContent.status).toBe("fix");
  const text: string = first.content[0].text;
  expect(text).toContain("Send only the corrected parts:");
  expect(text).toContain(`1. L2.pdf, item "base": sourceQuote not found on its pages (2)`);
  expect(text).toContain(`2. Exam.pdf, part Q1(b): "l2-volumes" is not an item ID.`);

  const good = geometrySubmission();
  const fixed = await call(handler, "save_course", {
    folder,
    lectures: good.lectures,
    papers: good.papers,
  });
  expect(fixed.content[0].text).toContain("is built");
});

it("continues a build in a new chat from the saved parts", async () => {
  const { folder, deps } = await setup();
  const chat = () => createMcpHandler(() => createServer(deps));
  const { links, papers, ...rest } = geometrySubmission();
  const first = chat();
  await call(first, "build_course", { folder });
  const part = await call(first, "save_course", { folder, ...rest });
  expect(part.content[0].text).toContain("Saved. Still to send: links");

  const second = chat();
  const resumed = await call(second, "build_course", { folder });
  expect(resumed.content[0].text).toContain("Earlier saves for this course are kept.");
  expect(resumed.content[0].text).toContain("papers: Exam.pdf");
  const done = await call(second, "save_course", { folder, links, papers });
  expect(done.content[0].text).toContain("is built");
});

it("reviews guessed topics and timed-paper choices after a chat build (#539)", async () => {
  const { folder, dataDir, db, handler } = await setup();
  // Q1(a) has no primary item, so its topic is the model's guess.
  const submission = geometrySubmission();
  const part = submission.papers![0]!.questions[0]!.parts[0]!;
  part.primary = [];
  part.guess = "l1-area";
  const result = await call(handler, "save_course", { folder, ...submission });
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
  const { folder, handler } = await setup({
    "Outline2.pdf": "Faculty course outline\fLectures and assessment.",
    "Marks.pdf": "Mark scheme for the 2025 paper\fQ1 answers.",
  });
  const recipe = await call(handler, "build_course", { folder });
  expect(recipe.structuredContent.included).toContain("Marks.pdf");
  const submission = geometrySubmission();
  const files = submission.files!;
  const first = await call(handler, "save_course", {
    folder,
    ...submission,
    files: [
      ...files,
      { fileName: "Outline2.pdf", kind: "syllabus", number: null, year: null },
      { fileName: "Marks.pdf", kind: "mark-scheme", number: null, year: 2025 },
    ],
  });
  const fixes: string = first.content[0].text;
  expect(fixes).toContain("only one syllabus is supported (found Outline.pdf, Outline2.pdf)");
  expect(fixes).toContain("Add Marks.pdf to `skip`");

  const built = await call(handler, "save_course", {
    folder,
    skip: ["Outline2.pdf", "Marks.pdf", "Missing.pdf"],
    files,
  });
  expect(built.content[0].text).toContain("Left out as asked: Outline2.pdf, Marks.pdf.");
  expect(built.content[0].text).toContain("No file named Missing.pdf was found to skip.");
  expect(built.content[0].text).toContain("is built");
});
