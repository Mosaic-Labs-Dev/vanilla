import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  emptyMap,
  extractMap,
  FakeLlm,
  initialCourse,
  JsonFileStore,
  TutorLog,
  openDatabase,
  MapStore,
  localDatabasePath,
  LECTURE_ITEMS_SYSTEM,
  LlmOutputError,
  loadTunables,
  PAPER_GUESS_SYSTEM,
  type LlmClient,
} from "@vanilla/core";
import * as links from "../../core/src/extraction/links.js";
import { geometryCourse } from "../../core/test/fixtures/geometry/course.js";
import { createApp } from "../src/app.js";
import { localUpload } from "../src/upload.js";

vi.mock("node:crypto", async (original) => {
  const crypto = await original<typeof import("node:crypto")>();
  return { ...crypto, randomUUID: vi.fn(crypto.randomUUID) };
});

// The fixture begins at page text. Replace only PDF decoding at this boundary.
vi.mock("../src/pdf.js", () => ({
  pdfDocument: async (name: string, bytes: Uint8Array) => ({
    name,
    pages: new TextDecoder().decode(bytes).split("\f"),
  }),
}));

const origin = "http://localhost";
async function setup(llm: LlmClient | null, resumable = false) {
  const dir = await mkdtemp(join(tmpdir(), "vanilla-web-upload-"));
  const store = new JsonFileStore(dir);
  const writers: Record<string, ReturnType<typeof initialCourse>> = {};
  const upload = {
    writer: (course: string) => (writers[course] ??= initialCourse(dir, course)),
    reviewDir: dir,
    embedder: null,
    ...(resumable ? { checkpoints: localUpload(dir).checkpoints! } : {}),
  };
  const app = createApp({ llm, store, tunables: await loadTunables(), upload });
  const submit = (data: FormData, from = origin) =>
    app.request("/api/upload/course", { method: "POST", headers: { Origin: from }, body: data });
  const review = (id: string, answer: unknown) =>
    app.request("/api/upload/review/" + id, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(answer),
    });
  return { dir, app, submit, review, writer: upload.writer("dev") };
}

function uploadData() {
  const data = new FormData();
  for (const doc of geometryCourse().documents)
    data.append("files", new Blob([doc.pages.join("\f")]), doc.name);
  return data;
}

it("streams the whole upload and pauses for one confirmation before creating a readable course", async () => {
  const { llm, replyCount } = geometryCourse();
  const { app, submit, review, dir } = await setup(llm);
  const page = await (await app.request("/")).text();
  expect(page).toContain("Sort files");
  expect(page).toMatch(/body\s*\{[^}]*font-family: var\(--font-interface\)/);
  expect(page).toMatch(/input,\s*button,\s*select,\s*textarea\s*\{\s*font: inherit;/);
  expect(page).toMatch(/input::file-selector-button\s*\{\s*font: inherit;/);
  expect(page).toContain(':root[data-theme="dark"]');
  expect(page).toMatch(/input,\s*select\s*\{[^}]*background: var\(--paper\)/);
  expect(page).toMatch(/input::file-selector-button\s*\{[^}]*background: var\(--ink\)/);
  expect(page).toMatch(/button:disabled,[^}]*background: var\(--ink-muted\)/);
  expect(page).toContain("does not search online for a syllabus");
  // Each past paper gets its own timed-revision choice, with neither option preselected.
  expect(page).toContain('import { renderReview } from "/review.mjs"');
  const reviewModule = await app.request("/review.mjs");
  expect(reviewModule.headers.get("content-type")).toMatch(/^text\/javascript/);
  const reviewText = await reviewModule.text();
  expect(reviewText).toContain("Save for timed conditions");
  expect(reviewText).toContain("Allow direct practice");
  expect(page).toContain('role="status"');
  const response = await submit(uploadData());
  expect(response.status).toBe(200);
  const steps: string[] = [];
  let finished = false;
  const stream = response.body!.getReader();
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    const event = JSON.parse(new TextDecoder().decode(value));
    expect(event.error).toBeUndefined();
    if (event.step) steps.push(event.step);
    if (event.review) {
      expect(steps).toEqual(["read", "classify"]);
      expect(llm.requests).toHaveLength(event.choices.length);
      expect(await readdir(dir)).toEqual([]);
      expect(event.gaps).toEqual([]);
      expect((await review("wrong", event.choices)).status).toBe(409);
      event.choices[1].year = 2024;
      expect(event.choices.every((c: object) => !("reservation" in c))).toBe(true);
      event.choices[1].reservation = "timed";
      expect((await review(event.review, event.choices)).status).toBe(204);
      expect((await review(event.review, event.choices)).status).toBe(409);
    }
    if (event.done) {
      expect(event.warnings).toEqual([]);
      finished = true;
    }
  }
  expect(finished).toBe(true);
  expect(steps).toEqual([
    "read",
    "classify",
    "syllabus",
    "items",
    "merge",
    "links",
    "validate",
    "papers",
    "save",
  ]);
  expect(await (await app.request("/api/students/dev/status")).json()).toMatchObject({
    items: 2,
    edges: 1,
    queuedQuestions: 0,
  });
  expect(await (await app.request("/")).text()).not.toContain("Sort files");
  const path = join(dir, "dev.json");
  const saved = await readFile(path, "utf8");
  expect(JSON.parse(saved).extraction.papers[0].year).toBe(2024);
  expect(JSON.parse(saved).extraction.files[1]).toMatchObject({
    kind: "past-paper",
    reservation: "timed",
  });

  // Reopen the published file without the upload writer or a configured model.
  const reopened = createApp({
    store: new JsonFileStore(dir),
    llm: null,
    tunables: await loadTunables(),
  });
  const post = (route: string, body: unknown) =>
    reopened.request("/api/course/" + route, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const example = (await (await post("example", {})).json()) as { token: string };
  expect(example).toEqual({
    prompt: "What is the area of a rectangle measuring 2 m by 5 m?",
    token: expect.any(String),
  });
  const reference = await post("compare", { token: example.token, answer: "10 m²" });
  expect(await reference.json()).toEqual({
    quote: "The area of a rectangle is its length times its width.",
    fileName: "L1.pdf",
    pages: [2],
  });
  const next = (await (await post("example", { after: example.token })).json()) as {
    token: string;
  };
  expect(next).toEqual({
    prompt: "A cuboid has a base area of 5 cm² and a height of 2 cm. What is its volume?",
    token: expect.any(String),
  });
  expect(next.token).not.toBe(example.token);
  const volume = await post("compare", { token: next.token, answer: "10 cm³" });
  expect(await volume.json()).toEqual({
    quote:
      "To calculate a cuboid's volume, first find the area of its rectangular base. Multiply that area by the height.",
    fileName: "L2.pdf",
    pages: [3],
  });
  expect(await (await post("example", { after: next.token })).json()).toEqual({ done: true });

  expect((await submit(uploadData())).status).toBe(409);
  expect(llm.requests).toHaveLength(replyCount);
  expect(await readFile(path, "utf8")).toBe(saved);
});

it("skips unrelated files and reports saved coverage gaps without exposing passages or IDs", async () => {
  const { llm, documents, replyCount } = geometryCourse();
  const { submit, review, dir } = await setup({
    async complete(request) {
      if (request.system === PAPER_GUESS_SYSTEM)
        return { text: JSON.stringify({ parts: [{ partId: "Q1(a)", itemId: "l1-area" }] }) };
      const reply = JSON.parse((await llm.complete(request)).text);
      if (reply.items?.[0].slug === "area") {
        reply.sections.push({ title: "Private summary", firstPage: 2, lastPage: 2 });
      }
      if (reply.parts) {
        reply.parts[0].primary = [];
        reply.parts[1].secondary.push("private-id");
      }
      return { text: JSON.stringify(reply) };
    },
  });
  const data = uploadData();
  const extras = [".DS_Store", "notes.png"];
  for (const name of extras) data.append("files", new Blob(["private unrelated file"]), name);
  const response = await submit(data);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const stream = response.body!.getReader();
  const notices = [];
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    const text = new TextDecoder().decode(value);
    expect(text).not.toMatch(/private|Calculate its volume/i);
    const event = JSON.parse(text);
    expect(event.error).toBeUndefined();
    if (event.skipped) notices.push(...event.skipped);
    if (event.review && event.choices) {
      expect(event.choices.map((file: { fileName: string }) => file.fileName)).toEqual(
        documents.map((d) => d.name),
      );
      expect((await review(event.review, event.choices)).status).toBe(204);
    }
    // #539: the guessed tag is shown for review; "No item fits" leaves a gap.
    if (event.review && event.guesses) {
      expect(event.guesses).toEqual([
        {
          fileName: "Exam.pdf",
          partId: "Q1(a)",
          text: "Find the area of its base.",
          itemId: "l1-area",
        },
      ]);
      expect(event.items.map((i: { id: string }) => i.id)).toContain("l1-area");
      expect((await review(event.review, [null])).status).toBe(204);
    }
    if (event.done) notices.push(...event.warnings);
  }
  expect(notices).toEqual([
    ...extras,
    "Sections without items in L1.pdf (1)",
    "Likely off syllabus in Exam.pdf (1 parts match no topic)",
    "Rejected tags in Exam.pdf (1)",
  ]);
  expect(llm.requests).toHaveLength(replyCount);
  expect(JSON.stringify(llm.requests)).not.toMatch(/DS_Store|notes.png|private unrelated file/);
  const { extraction, map } = JSON.parse(await readFile(join(dir, "dev.json"), "utf8"));
  expect(map.items).toHaveLength(2);
  expect(extraction.uncoveredSections).toEqual([
    { fileName: "L1.pdf", title: "Private summary", firstPage: 2, lastPage: 2 },
  ]);
  const paper = extraction.papers[0];
  expect(paper.unmapped).toEqual(["Q1(a)"]);
  expect(paper.rejectedTags).toEqual([{ partId: "Q1(b)", itemId: "private-id" }]);
  expect(paper.tags[1].secondary).toEqual(["l1-area"]);
  expect(paper.itemShares).toEqual({ "l2-volume": 2 / 3 });
});

it("skips unrelated files and reports uncovered sections without exposing passages or IDs", async () => {
  const { llm, documents, replyCount } = geometryCourse();
  const { submit, review, dir } = await setup({
    async complete(request) {
      const reply = JSON.parse((await llm.complete(request)).text);
      if (reply.items?.[0].slug === "area") {
        reply.sections.push({ title: "Private summary", firstPage: 2, lastPage: 2 });
      }
      return { text: JSON.stringify(reply) };
    },
  });
  const data = uploadData();
  const extras = [".DS_Store", "notes.png"];
  for (const name of extras) data.append("files", new Blob(["private unrelated file"]), name);
  const response = await submit(data);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const stream = response.body!.getReader();
  const notices = [];
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    const text = new TextDecoder().decode(value);
    expect(text).not.toMatch(/private|Calculate its volume|l1-area|l2-volume|Q1\(/i);
    const event = JSON.parse(text);
    expect(event.error).toBeUndefined();
    if (event.skipped) notices.push(...event.skipped);
    if (event.review) {
      expect(event.choices.map((file: { fileName: string }) => file.fileName)).toEqual(
        documents.map((d) => d.name),
      );
      expect((await review(event.review, event.choices)).status).toBe(204);
    }
    if (event.done) notices.push(...event.warnings);
  }
  expect(notices).toEqual([...extras, "Sections without items in L1.pdf (1)"]);
  expect(await readdir(dir)).toEqual(["dev.json"]);
  expect(llm.requests).toHaveLength(replyCount);
  expect(JSON.stringify(llm.requests)).not.toMatch(/DS_Store|notes.png|private unrelated file/);
  const { extraction, map } = JSON.parse(await readFile(join(dir, "dev.json"), "utf8"));
  expect(map.items).toHaveLength(2);
  expect(extraction.uncoveredSections).toEqual([
    { fileName: "L1.pdf", title: "Private summary", firstPage: 2, lastPage: 2 },
  ]);
  const paper = extraction.papers[0];
  expect(paper.unmapped).toEqual([]);
  expect(paper.rejectedTags).toEqual([]);
  expect(paper.tags[1].secondary).toEqual(["l1-area"]);
  expect(paper.itemShares).toEqual({ "l1-area": 1 / 3, "l2-volume": 2 / 3 });
});

const paperFailures = [
  "untagged part",
  "secondary only",
  "unknown secondary",
  "course text in identifiers",
  "conflicting tags",
  "report collision",
];
it.each(paperFailures)(
  "blocks a prerequisite cycle and keeps paper diagnostics local (%s)",
  async (problem) => {
    const { llm, replyCount } = geometryCourse();
    // Simulate a prerequisite cycle surviving link repair. Only the cycle
    // blocks saving. Paper diagnostics must still be available on failure.
    const check = links.checkLinks;
    vi.spyOn(links, "checkLinks").mockImplementationOnce((...args) => {
      const result = check(...args);
      const edge = result.edges[0]!;
      result.edges.push({ ...edge, from: edge.to, to: edge.from });
      return result;
    });
    const existingId = randomUUID();
    const textInIds = problem === "course text in identifiers";
    const rejectedId = textInIds ? "Calculate its volume." : "private-id";
    const badSecondary = problem === "unknown secondary" || textInIds;
    const { submit, review, dir, writer } = await setup({
      async complete(request) {
        if (request.system === PAPER_GUESS_SYSTEM) return { text: JSON.stringify({ parts: [] }) };
        const reply = JSON.parse((await llm.complete(request)).text);
        if (textInIds && reply.questions) reply.questions[0].parts[1].label = "private label";
        if (reply.parts) {
          const [area, volume] = reply.parts;
          if (problem === "untagged part" || problem === "report collision") area.primary = [];
          if (problem === "secondary only") volume.primary = [];
          if (textInIds) volume.partId = "Q1(private label)";
          if (badSecondary) volume.secondary.push(rejectedId);
          if (problem === "conflicting tags") reply.parts.push({ ...volume, primary: ["l1-area"] });
          if (problem === "report collision") vi.mocked(randomUUID).mockReturnValueOnce(existingId);
        }
        return { text: JSON.stringify(reply) };
      },
    });
    const existing = `paper-review.${existingId}.json`;
    if (problem === "report collision")
      await writeFile(join(dir, existing), "private earlier report");
    const save = vi.spyOn(writer, "save");
    const response = await submit(uploadData());
    expect(response.headers.get("cache-control")).toBe("no-store");
    const stream = response.body!.getReader();
    const results = [];
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      const text = new TextDecoder().decode(value);
      expect(text).not.toMatch(/private|Calculate its volume|l1-area|l2-volume|Q1\(/i);
      expect(text).not.toContain(dir);
      const event = JSON.parse(text);
      if (event.review) expect((await review(event.review, event.choices)).status).toBe(204);
      expect(event.step).not.toBe("save");
      expect(event.warnings).toBeUndefined();
      if (event.error || event.done) results.push(event);
    }
    expect(llm.requests).toHaveLength(replyCount);
    expect(save).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    const message = "The extracted map contains a prerequisite cycle. Check the files and retry.";
    const names = await readdir(dir);
    expect(names).toHaveLength(1);
    const name = names[0]!;
    expect(name).toMatch(/^paper-review\.[a-f0-9-]+\.json$/);
    const path = join(dir, name);
    const contents = await readFile(path, "utf8");
    if (problem === "report collision") {
      expect(name).toBe(existing);
      expect(contents).toBe("private earlier report");
      expect(results).toEqual([{ error: `${message} Could not save the local review report.` }]);
      return;
    }
    expect(results).toEqual([{ error: `${message} See ${name} in the local data directory.` }]);
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(contents)).toEqual([
      badSecondary
        ? {
            fileName: "Exam.pdf",
            partId: textInIds ? "Q1(private label)" : "Q1(b)",
            problem: "Rejected item ID",
            itemId: rejectedId,
          }
        : {
            fileName: "Exam.pdf",
            partId: problem === "untagged part" ? "Q1(a)" : "Q1(b)",
            problem: "Missing primary or conflicting tags",
          },
    ]);
  },
);

it("names skipped files even when no readable format was selected", async () => {
  const llm = new FakeLlm();
  const { submit, dir } = await setup(llm);
  const data = new FormData();
  data.append("files", new Blob(["private bytes"]), ".DS_Store");
  const text = await (await submit(data)).text();
  expect(text).toContain(".DS_Store");
  expect(text).toContain("Choose text-based PDFs");
  expect(text).not.toContain("private bytes");
  expect(llm.requests).toEqual([]);
  expect(await readdir(dir)).toEqual([]);
});

it("keeps crossed origins and unconfigured uploads away from the model", async () => {
  const offline = await setup(null);
  expect((await offline.submit(uploadData())).status).toBe(503);
  expect(await (await offline.app.request("/")).text()).not.toContain("Sort files");
  const llm = new FakeLlm();
  const { submit, app } = await setup(llm);
  expect((await submit(uploadData(), "https://other.invalid")).status).toBe(403);
  // Even a matching Origin is insufficient when the host isn't loopback.
  const remote = "http://other.invalid";
  for (const path of ["/api/upload/course", "/api/upload/review/test"]) {
    const response = await app.request(remote + path, {
      method: "POST",
      headers: { Origin: remote, Host: "other.invalid" },
    });
    expect(response.status).toBe(403);
    expect((await app.request(path, { method: "POST" })).status).toBe(403);
  }
  expect(llm.requests).toEqual([]);
});

it("keeps provider failure details out of the response and does not save a partial course", async () => {
  const { dir, submit } = await setup({
    async complete() {
      throw new Error("Private provider details");
    },
  });
  const data = new FormData();
  data.append("files", new Blob(["Private text"]), "lecture.txt");
  const reply = await (await submit(data)).text();
  expect(reply).toContain("Could not finish");
  expect(reply).not.toContain("Private");
  expect(await readdir(dir)).toEqual([]);
});

it("cancels an upload at file review without further model calls", async () => {
  const { llm, documents } = geometryCourse();
  const { dir, submit, review } = await setup(llm);
  const stream = (await submit(uploadData())).body!.getReader();
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    const event = JSON.parse(new TextDecoder().decode(value));
    if (event.review) expect((await review(event.review, null)).status).toBe(204);
    if (event.error) expect(event.error).toContain("cancelled");
  }
  expect(llm.requests).toHaveLength(documents.length);
  expect(await readdir(dir)).toEqual([]);
});

async function recordCourse() {
  // Record the fixture's reply to each request, so replies can come in any order.
  const fixture = geometryCourse();
  const replies = new Map<string, string>();
  await extractMap(
    {
      async complete(request) {
        const reply = await fixture.llm.complete(request);
        replies.set(JSON.stringify(request), reply.text);
        return reply;
      },
    },
    fixture.documents,
    emptyMap(),
  );
  return { fixture, replies };
}

async function uploadCourse({ submit, review }: Awaited<ReturnType<typeof setup>>) {
  const data = uploadData();
  data.append("files", new Blob(["skipped"]), "unrelated.bin");
  const stream = (await submit(data)).body!.getReader();
  const events = [];
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    const event = JSON.parse(new TextDecoder().decode(value));
    if (event.review) await review(event.review, event.choices);
    events.push(event);
  }
  return events;
}

it.each([
  ["json", "The model’s reply could not be read.", 2],
  ["schema", "The model returned incomplete or invalid ideas.", 2],
  ["quote", "The source passages could not be verified.", 1],
  ["section", "The section references could not be verified.", 1],
] as const)(
  "identifies a failed %s check and retries just the affected lecture",
  async (problem, message, attempts) => {
    const { replies } = await recordCourse();
    const requested: string[] = [];
    let reject = true;
    let rejected = 0;
    const session = await setup(
      {
        async complete(request) {
          const key = JSON.stringify(request);
          const text = replies.get(key);
          // L1 is first in teaching order but fourth in the imported documents.
          if (
            reject &&
            request.system === LECTURE_ITEMS_SYSTEM &&
            key.includes("Lecture file: L1.pdf")
          ) {
            rejected++;
            if (problem === "json") return { text: "private diagnostic" };
            if (problem === "schema") return { text: '{"items":"private diagnostic"}' };
            const data = JSON.parse(text!);
            if (problem === "quote") data.items[0].sourceQuote = "private diagnostic";
            else data.items[0].section = data.sections.length;
            return { text: JSON.stringify(data) };
          }
          if (text === undefined) throw new Error("Unexpected request");
          requested.push(key);
          return { text };
        },
      },
      true,
    );
    expect((await uploadCourse(session)).at(-1)).toEqual({
      error: `File 4 of 4. ${message} Retry with the same files.`,
    });
    expect(rejected).toBe(attempts);
    expect(await readdir(session.dir)).not.toContain("dev.json");
    expect(requested.some((key) => key.includes("Lecture file: L2.pdf"))).toBe(true);
    reject = false;
    expect((await uploadCourse(session)).at(-1).done).toBe(true);
    expect(requested.sort()).toEqual([...replies.keys()].sort());
    expect(await readdir(session.dir)).toContain("dev.json");
  },
);

it.each([undefined, "schema"] as const)(
  "does not present a client error (%s) as a failed item check",
  async (failure) => {
    const { llm } = geometryCourse();
    const session = await setup({
      async complete(request) {
        if (request.system === LECTURE_ITEMS_SYSTEM)
          throw new LlmOutputError("private message", "private reply", failure);
        return llm.complete(request);
      },
    });
    const error = (await uploadCourse(session)).at(-1).error;
    expect(error).toContain("Could not finish");
    expect(error).not.toMatch(/private|File [0-9]/);
  },
);

it("resumes a failed upload from its finished steps", async () => {
  const { fixture, replies } = await recordCourse();
  const requests: string[] = [];
  let failAfter = Infinity;
  const llm: LlmClient = {
    async complete(request) {
      if (requests.length >= failAfter) throw new Error("Network down");
      requests.push(JSON.stringify(request));
      return { text: replies.get(JSON.stringify(request))! };
    },
  };
  const session = await setup(llm, true);
  const { dir } = session;
  const upload = () => uploadCourse(session);
  // Fail after the classifications, the syllabus and both lectures.
  failAfter = fixture.documents.length + 3;
  expect((await upload()).at(-1).error).toMatch(/Could not finish/);
  // Finished steps are in the store; no course was published.
  expect(await readdir(dir)).toContain("vanilla.db");
  expect(await readdir(dir)).not.toContain("dev.json");
  failAfter = Infinity;
  expect((await upload()).at(-1).done).toBe(true);
  // Every model call happened exactly once across both attempts.
  expect(requests).toHaveLength(replies.size);
  expect(new Set(requests).size).toBe(replies.size);
  expect(await readdir(dir)).toContain("dev.json");
});

it("runs without checkpoints when the database can't be used, and tries again next time", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vanilla-web-upload-"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    // A path in a missing folder can't be opened.
    vi.stubEnv("VANILLA_DB_PATH", join(dir, "missing", "vanilla.db"));
    const checkpoints = localUpload(dir).checkpoints!;
    await expect(checkpoints.put("k", { done: true })).resolves.toBeUndefined();
    await expect(checkpoints.get("k")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    // A failed delete would leave a rejected reply to replay, so it is not hidden.
    await expect(checkpoints.delete("k")).rejects.toThrow();

    // The failed open is not kept, so the next use opens the store.
    vi.stubEnv("VANILLA_DB_PATH", join(dir, "vanilla.db"));
    await checkpoints.put("k", { done: true });
    expect(await checkpoints.get("k")).toEqual({ done: true });
  } finally {
    vi.unstubAllEnvs();
    warn.mockRestore();
  }
});

it("copies the saved course into the local database under its name (ADR-0154)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vanilla-web-copy-"));
  const { llm, documents } = geometryCourse();
  const writer = localUpload(dir).writer("dev");
  await extractMap(llm, documents, emptyMap(), { save: writer.save });
  const db = openDatabase(localDatabasePath(dir));
  try {
    const file = JSON.parse(await readFile(join(dir, "dev.json"), "utf8"));
    expect(new MapStore(db, new TutorLog(db).localLearner(), "dev").readMap()).toEqual(file.map);
  } finally {
    db.close();
  }
});
