import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { emptyStudentData, JsonFileStore } from "@vanilla/core";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";

it("discovers and calls every local tool through the stdio entry point", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vanilla-stdio-"));
  const client = new Client({ name: "test-host", version: "1" });
  onTestFinished(async () => {
    try {
      await client.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  const course = emptyStudentData("geometry");
  const topic = {
    id: "area",
    label: "Area of a rectangle",
    sourceQuote: "Multiply length by width.",
    source: { fileName: "example.txt", pages: [1] },
  };
  course.map.items = [topic];
  await new JsonFileStore(dir).save(course);
  await writeFile(join(dir, topic.source.fileName), topic.sourceQuote);

  // Run from source so npm test also works before the first build.
  const entry = fileURLToPath(new URL("../src/main.ts", import.meta.url));
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--conditions=development", "--import", "tsx", entry, "--stdio"],
      env: { VANILLA_DATA_DIR: dir },
    }),
  );
  expect(client.getServerVersion()?.name).toBe("vanilla");
  const { tools } = await client.listTools();
  const called = new Set<string>();
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, name).toBeFalsy();
    called.add(name);
    const first = result.content[0];
    if (first?.type !== "text") throw new Error(`Missing text for ${name}`);
    return { text: first.text, data: result.structuredContent };
  }

  const status = await call("vanilla_status");
  expect(JSON.parse(status.text)).toEqual(status.data);
  const note = "Knows the symbol for ohms.";
  expect(tools.map((tool) => tool.name)).not.toContain("ask_question");
  expect((await call("save_learner_note", { note })).text).toBe("Note saved.");
  const record = await call("get_learner_record");
  expect(JSON.parse(record.text)).toMatchObject({
    answers: [],
    notes: [{ note }],
  });

  // Start a build and send only its first part. Study the seeded course.
  const build = await call("build_course", { folder: dir, course: "new-course" });
  expect(build.data).toEqual({ included: ["example.txt"], deferred: [] });
  const part = await call("save_course", {
    folder: dir,
    course: "new-course",
    files: [{ fileName: "example.txt", kind: "lecture", number: 1, year: null }],
  });
  expect(part.data).toMatchObject({ status: "incomplete" });
  expect((await call("list_courses")).data).toEqual({ courses: ["geometry"] });
  expect((await call("review_course")).text).toContain("Nothing is left to review");
  expect((await call("list_topics")).data).toMatchObject({
    topics: [{ id: topic.id, label: topic.label }],
  });
  const date = "2027-06-01";
  expect((await call("set_exam_date", { date })).text).toContain(date);
  const past = await call("record_past_attempt", {
    itemId: topic.id,
    question: "Area of a 3 by 4 rectangle?",
    answer: "12",
    score: 1,
    markingConfidence: 1,
    feedback: "Correct.",
    answeredOn: "2026-01-01",
  });
  expect(past.text).toBe("Recorded.");
  expect((await call("study_progress")).data).toMatchObject({
    examDate: date,
    topics: [{ topic: topic.label, attempts: 1 }],
  });
  expect((await call("study_next")).data).toEqual({ panel: true, course: "geometry" });
  // The panel's own tools: the imported answer ended placement, so this is a review question.
  const question = (await call("panel_question")).data as { view: { question: string } };
  expect(question).toMatchObject({ kind: "question", view: { placement: false } });
  expect((await call("panel_explain")).data).toMatchObject({
    view: { lesson: { passage: topic.sourceQuote, asked: true } },
  });
  const handoff = (await call("panel_answer", { question: question.view.question, answer: "lw" }))
    .data as { markId: string; request: string };
  expect(handoff.request).toContain(topic.sourceQuote);
  const marked = { markId: handoff.markId, score: 1, markingConfidence: 1, feedback: "Right." };
  expect((await call("mark_answer", marked)).text).toContain("Saved");
  expect((await call("panel_mark", { markId: handoff.markId })).data).toMatchObject({
    score: 1,
    feedback: "Right.",
    next: { kind: "question" },
  });
  expect((await call("panel_move_on")).data).toMatchObject({ kind: "question" });
  expect((await call("panel_end_placement")).data).toMatchObject({ kind: "question" });
  expect([...called].sort()).toEqual(tools.map((tool) => tool.name).sort());
});
