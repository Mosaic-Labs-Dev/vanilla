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

  // Stop at the first request for a model reply. Study the seeded course.
  const build = await call("build_course", { folder: dir, course: "new-course" });
  expect(build.data).toMatchObject({ answered: 0, pending: [{ id: expect.any(String) }] });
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
  expect((await call("study_next")).data).toMatchObject({ done: false, topic: topic.label });
  const question = "Area of a 2 by 5 rectangle?";
  expect((await call("show_question", { question })).data).toMatchObject({ question });
  expect((await call("check_answer", { answer: "10" })).text).toContain(topic.sourceQuote);
  expect([...called].sort()).toEqual(tools.map((tool) => tool.name).sort());
});
