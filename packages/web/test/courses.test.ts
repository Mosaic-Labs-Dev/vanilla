import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  emptyMap,
  emptyStudentData,
  extractMap,
  FakeLlm,
  initialCourse,
  JsonFileStore,
  loadTunables,
  openDatabase,
  type CourseProgress,
} from "@vanilla/core";
import { geometryCourse } from "../../core/test/fixtures/geometry/course.js";
import { createApp } from "../src/app.js";
import { COURSE_HEADER } from "../src/course.js";

vi.mock("../src/pdf.js", () => ({
  pdfDocument: async (name: string, bytes: Uint8Array) => ({
    name,
    pages: new TextDecoder().decode(bytes).split("\f"),
  }),
}));

// The same first pick on every run, as in practice.test.ts.
beforeEach(() => vi.spyOn(Math, "random").mockReturnValue(0.75));
afterEach(() => vi.restoreAllMocks());

const draft = (prompt: string) =>
  JSON.stringify({
    difficulty: 0,
    question: {
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt,
      itemIds: ["target"],
      rubric: [{ itemId: "target", marks: 2, criteria: "Private solution" }],
    },
  });
const mark = JSON.stringify({
  parts: [{ itemId: "target", score: 1, feedback: "Good.", markingConfidence: 0.8 }],
});

/** Saves the fixture under each name, as a chat build does (ADR-0146). */
async function setup(names: string[], replies: string[] = []) {
  const dir = await mkdtemp(join(tmpdir(), "vanilla-web-courses-"));
  for (const name of names) {
    const { llm, documents } = geometryCourse();
    await extractMap(llm, documents, emptyMap(), { save: initialCourse(dir, name).save });
  }
  const db = openDatabase(":memory:");
  const llm = new FakeLlm(replies);
  const app = createApp({
    store: new JsonFileStore(dir),
    tunables: await loadTunables(),
    llm,
    practiceDb: () => db,
    upload: { writer: (name) => initialCourse(dir, name), embedder: null },
  });
  /** One course's page: it sends the course's name and digest with each request. */
  async function open(name: string) {
    let digest = "";
    const post = async (action: string, body: object, as = name) => {
      const response = await app.request("/api/course/" + action, {
        method: "POST",
        headers: {
          Origin: "http://localhost",
          "Content-Type": "application/json",
          [COURSE_HEADER]: as,
          ...(digest ? { "X-Vanilla-Course": digest } : {}),
        },
        body: JSON.stringify(body),
      });
      digest ||= response.headers.get("X-Vanilla-Course") ?? "";
      return response;
    };
    expect((await post("example", {})).status).toBe(200);
    return post;
  }
  return { dir, app, db, llm, open };
}

it("opens the only course straight away, whatever its name", async () => {
  const { app } = await setup(["databases"]);
  const page = await (await app.request("/")).text();
  expect(page).toMatch(/data-course="?saved"?\s+data-name="?databases"?/);
});

it("lists several courses and opens each on its own page", async () => {
  const { app, dir } = await setup(["databases", "oop"]);
  await writeFile(join(dir, "broken.json"), "{");
  const list = await (await app.request("/")).text();
  expect(list).toContain('href="/courses/databases"');
  expect(list).toContain('href="/courses/oop"');
  expect(list).toContain("broken: can’t be read");
  const page = await app.request("/courses/oop");
  expect(page.status).toBe(200);
  const body = await page.text();
  expect(body).toMatch(/data-name="?oop"?/);
  // The page's own script parses and names the course on every request.
  const script = body.match(/<script type="module">([\s\S]*?)<\/script>/)![1]!;
  expect(() => new Function(script.replace(/^\s*import .*$/gmu, ""))).not.toThrow();
  expect(script).toContain(`{ "${COURSE_HEADER}": name }`);
  expect((await app.request("/courses/missing")).status).toBe(404);
  expect((await app.request("/courses/..%2Fsecret")).status).toBe(404);
});

it("keeps each course's questions, answers and exam date apart", async () => {
  const { open, db } = await setup(
    ["databases", "oop"],
    [draft("About databases"), draft("About objects"), mark],
  );
  try {
    const databases = await open("databases");
    const oop = await open("oop");
    const consent = { consent: true };
    for (const post of [databases, oop])
      expect((await post("end-placement", consent)).status).toBe(200);
    expect(await (await databases("practice", consent)).json()).toMatchObject({
      prompt: "About databases",
    });
    const question = (await (await oop("practice", consent)).json()) as { token: string };
    expect(question).toMatchObject({ prompt: "About objects" });
    const answer = { ...consent, token: question.token, answer: "42", responseTimeMs: 1000 };
    // An answer can't be recorded against another course.
    expect((await oop("mark", answer, "databases")).status).toBe(409);
    expect((await oop("mark", answer)).status).toBe(200);
    // The other course's question is still waiting, with no new model call.
    expect(await (await databases("practice", consent)).json()).toMatchObject({
      prompt: "About databases",
    });

    expect((await oop("exam-date", { date: "2027-06-07" })).status).toBe(200);
    expect(await (await oop("progress", {})).json()).toMatchObject({ examDate: "2027-06-07" });
    expect(await (await databases("progress", {})).json()).toMatchObject({ examDate: null });
  } finally {
    db.close();
  }
});

it("refuses a course name that isn't a record name", async () => {
  const { app } = await setup(["oop"]);
  const response = await app.request("/api/course/example", {
    method: "POST",
    headers: {
      Origin: "http://localhost",
      "Content-Type": "application/json",
      [COURSE_HEADER]: "../oop",
    },
    body: "{}",
  });
  expect(response.status).toBe(400);
});

it("uploads a further course under its own name and never replaces one", async () => {
  const { app, dir } = await setup(["oop"]);
  const page = await (await app.request("/new-course")).text();
  expect(page).toMatch(/id="course-name"[^>]*required/);
  expect(page).toContain('pattern="[a-z0-9][a-z0-9\\-]{0,39}"');
  const upload = (course: string) =>
    app.request("/api/upload/course?course=" + encodeURIComponent(course), {
      method: "POST",
      headers: { Origin: "http://localhost" },
      body: new FormData(),
    });
  expect((await upload("oop")).status).toBe(409);
  expect((await upload("../oop")).status).toBe(400);
  // A new name passes both checks and reaches the file step.
  const fresh = await upload("databases");
  expect(fresh.status).toBe(200);
  expect(await fresh.text()).toContain("Choose text-based PDFs");
  expect(await readdir(dir)).toEqual(["oop.json"]);
});

it("saves an uploaded course under the chosen name", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vanilla-web-courses-"));
  const { llm, documents } = geometryCourse();
  const app = createApp({
    store: new JsonFileStore(dir),
    tunables: await loadTunables(),
    llm,
    upload: { writer: (name) => initialCourse(dir, name), embedder: null },
  });
  const data = new FormData();
  for (const doc of documents) data.append("files", new Blob([doc.pages.join("\f")]), doc.name);
  const response = await app.request("/api/upload/course?course=geometry", {
    method: "POST",
    headers: { Origin: "http://localhost" },
    body: data,
  });
  let done = false;
  const stream = response.body!.getReader();
  for (;;) {
    const chunk = await stream.read();
    if (chunk.done) break;
    for (const line of new TextDecoder().decode(chunk.value).trim().split("\n")) {
      const event = JSON.parse(line);
      expect(event.error).toBeUndefined();
      if (event.done) done = true;
      if (!event.review) continue;
      if (event.choices) event.choices[1].year = 2024;
      await app.request("/api/upload/review/" + event.review, {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify(event.choices ?? true),
      });
    }
  }
  expect(done).toBe(true);
  const saved = await new JsonFileStore(dir).load("geometry");
  expect(saved?.map.items.length).toBeGreaterThan(0);
  expect(saved?.learner).toEqual(emptyStudentData("geometry").learner);
});

it("gives the course list and Add a course their keys", async () => {
  const { app } = await setup(["algorithms", "databases"]);
  const page = await (await app.request("/courses")).text();
  expect(page).toContain("data-key-list");
  expect(page).toMatch(/href="\/new-course" data-key="n"/u);
});

it("shows progress through one course, with no course contents in the page source", async () => {
  const { app, open, db } = await setup(["databases", "oop"], [draft("About objects"), mark]);
  try {
    const page = await app.request("/courses/oop/progress");
    expect(page.status).toBe(200);
    const body = await page.text();
    const script = body.match(/<script type="module">([\s\S]*?)<\/script>/)![1]!;
    expect(() => new Function(script.replace(/^\s*import .*$/gmu, ""))).not.toThrow();
    expect(script).toContain(COURSE_HEADER);
    expect((await app.request("/progress.mjs")).status).toBe(200);
    expect((await app.request("/courses/missing/progress")).status).toBe(404);
    expect((await app.request("/courses/..%2Foop/progress")).status).toBe(404);

    const oop = await open("oop");
    const consent = { consent: true };
    await oop("end-placement", consent);
    const { token } = (await (await oop("practice", consent)).json()) as { token: string };
    await oop("mark", { ...consent, token, answer: "42", responseTimeMs: 1000 });
    const overview = (await (await oop("overview", {})).json()) as CourseProgress;
    expect(overview).toMatchObject({ answered: 1, overall: { tested: 1 } });
    const topics = overview.sections.flatMap((s) => s.topics);
    expect(topics).toHaveLength(overview.overall.total);
    expect(topics.filter((t) => t.chanceNow !== null)).toHaveLength(1);
    for (const { topic } of topics) expect(body).not.toContain(topic);
    // Another course's answers don't count here.
    const other = await (await oop("overview", {}, "databases")).json();
    expect(other).toMatchObject({ answered: 0, overall: { tested: 0 }, chanceOnTested: null });
    expect((await oop("overview", {}, "missing")).status).toBe(409);
  } finally {
    db.close();
  }
});
