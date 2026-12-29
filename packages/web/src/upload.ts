import type { File } from "node:buffer";
import { randomUUID } from "node:crypto";
import { link, mkdir, open, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Hono } from "hono";
import { stream } from "hono/streaming";
import {
  COURSE_NAME,
  CourseInputError,
  courseCopy,
  CourseValidationError,
  DEFAULT_COURSE,
  emptyMap,
  extractMap,
  ExtractionCheckpoints,
  initialCourse,
  localDatabasePath,
  openDatabase,
  TutorLog,
  type CheckpointStore,
  type Embedder,
  type ExtractedCourse,
  type LlmClient,
  type Tunables,
  type UploadedDocument,
} from "@vanilla/core";
import { pdfDocument } from "./pdf.js";

export interface Upload {
  /** Saves a new course under a name. A saved course is never replaced. */
  writer: (course: string) => ReturnType<typeof initialCourse>;
  embedder: Embedder | null;
  reviewDir?: string;
  /** Finished extraction steps, kept apart from the course so a retry resumes (#137). */
  checkpoints?: CheckpointStore;
}

export function localUpload(dir: string): Upload {
  // Open the store on first use, so a status-only visit creates no file.
  let store: Promise<ExtractionCheckpoints> | undefined;
  let db: ReturnType<typeof openDatabase> | undefined;
  const database = () => (db ??= openDatabase(localDatabasePath(dir)));
  const open = () => {
    if (!store) {
      store = mkdir(dir, { recursive: true }).then(() => {
        const opened = database();
        return new ExtractionCheckpoints(opened, new TutorLog(opened).localLearner());
      });
      // Try again on the next use rather than keep a failed open until restart.
      store.catch(() => (store = undefined));
    }
    return store;
  };
  // Reading or writing a checkpoint only saves model calls. If the database is
  // locked by another process or can't be opened, run the step without it
  // rather than fail the upload.
  async function tryStore<T>(use: (s: ExtractionCheckpoints) => Promise<T>, fallback: T) {
    try {
      return await use(await open());
    } catch (error) {
      console.warn("Saved extraction steps are unavailable; continuing without them.", error);
      return fallback;
    }
  }
  // Avoid loading the native embedding runtime on a status-only visit.
  return {
    writer: (course) => initialCourse(dir, course, courseCopy(database, course)),
    reviewDir: dir,
    checkpoints: {
      get: (key) => tryStore((s) => s.get(key), undefined),
      put: (key, value) => tryStore((s) => s.put(key, value), undefined),
      // A failed delete would leave a rejected reply to be replayed on retry,
      // so it fails the upload instead.
      delete: async (key) => (await open()).delete(key),
    },
    embedder: {
      async embed(texts) {
        const { defaultEmbedder } = await import("./embedder-local.js");
        return defaultEmbedder().embed(texts);
      },
    },
  };
}

function selectFiles(files: (string | File)[]) {
  const selected: File[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    if (typeof file === "string" || /[\\/]/.test(file.name))
      throw new CourseInputError("Choose files with plain filenames.");
    if (/\.(pdf|txt)$/i.test(file.name)) selected.push(file);
    else skipped.push(file.name);
  }
  return { selected, skipped };
}

async function document(file: File): Promise<UploadedDocument> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.pdf$/i.test(file.name)) return pdfDocument(file.name, bytes);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return { name: file.name, pages: text.split("\f") };
}

// Keep passages, section titles and model-supplied IDs in the local file.
function coverageReport({ uncoveredSections, papers }: ExtractedCourse): string[] {
  const counts = new Map<string, number>();
  for (const { fileName } of uncoveredSections)
    counts.set(fileName, (counts.get(fileName) ?? 0) + 1);
  const warnings = Array.from(counts, ([name, n]) => `Sections without items in ${name} (${n})`);
  for (const { fileName, unmapped, rejectedTags } of papers) {
    // Kept and flagged, not dropped (ADR-0152).
    if (unmapped.length)
      warnings.push(`Likely off syllabus in ${fileName} (${unmapped.length} parts match no topic)`);
    if (rejectedTags.length) warnings.push(`Rejected tags in ${fileName} (${rejectedTags.length})`);
  }
  return warnings;
}

async function savePaperReview(dir: string, contents: string): Promise<string> {
  // A dot before the UUID keeps this outside the student file namespace.
  const name = `paper-review.${randomUUID()}.json`;
  const path = join(dir, name);
  const temp = path + ".tmp";
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(contents).finally(() => handle.close());
    // Publish only a complete report and never replace an existing file.
    await link(temp, path);
  } finally {
    await unlink(temp);
  }
  return name;
}

async function uploadError(error: unknown, reviewDir?: string): Promise<string> {
  if (!(error instanceof CourseInputError))
    return "Could not finish this step. Check the files, model and local storage.";
  if (!(error instanceof CourseValidationError) || !reviewDir) return error.message;

  // Keep even these selected fields local. Part and item IDs can contain
  // arbitrary model output, including text copied from the upload.
  const rows = error.problems
    .filter((p) => p.kind === "unmapped" || p.kind === "tag")
    .map((p) => ({
      fileName: p.fileName,
      partId: p.partId,
      problem: p.kind === "tag" ? "Rejected item ID" : "Missing primary or conflicting tags",
      itemId: p.kind === "tag" ? p.itemId : undefined,
    }));
  if (!rows.length) return error.message;

  try {
    const name = await savePaperReview(reviewDir, JSON.stringify(rows, null, 2));
    return `${error.message} See ${name} in the local data directory.`;
  } catch {
    return `${error.message} Could not save the local review report.`;
  }
}

export function mountUpload(
  app: Hono,
  { writer: writerFor, embedder, checkpoints, reviewDir }: Upload,
  llm: LlmClient | null,
  tunables: Tunables,
) {
  const reviews = new Map<string, (answer: unknown) => void>();
  app.use("/api/upload/*", async (c, next) => {
    // The web app is bound to loopback. A different site must not spend the
    // configured key by submitting a cross-origin form to a local server.
    const url = new URL(c.req.url);
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || c.req.header("origin") !== url.origin)
      return c.text("Use the local page to upload.", 403);
    c.header("Cache-Control", "no-store");
    await next();
  });

  app.post("/api/upload/review/:id", async (c) => {
    const id = c.req.param("id");
    const answer: unknown = await c.req.json().catch(() => null);
    const reply = reviews.get(id);
    if (!reply) return c.text("This review is no longer active.", 409);
    reviews.delete(id);
    reply(answer);
    return c.body(null, 204);
  });

  app.post("/api/upload/course", async (c) => {
    if (!llm) return c.text("Configure a model before uploading.", 503);
    const name = c.req.query("course") ?? DEFAULT_COURSE;
    if (!COURSE_NAME.test(name))
      return c.text("Name the course with lower-case letters, digits and hyphens.", 400);
    const writer = writerFor(name);
    try {
      await writer.checkAvailable();
    } catch (error) {
      return error instanceof CourseInputError
        ? c.text(error.message, 409)
        : c.text("Check the local data directory.", 500);
    }
    const form = await c.req.formData().catch(() => null);
    if (!form) return c.text("Choose the course files again.", 400);
    c.header("Content-Type", "application/x-ndjson");
    return stream(c, async (out) => {
      const guard = () => {
        if (out.aborted || c.req.raw.signal.aborted) throw new Error("Disconnected");
      };
      async function send(event: object) {
        guard();
        await out.writeln(JSON.stringify(event));
        guard();
      }
      // A review belongs to this response only. No extracted material or
      // confirmation supplied by a different upload is replayed.
      async function review(data: object) {
        const id = randomUUID();
        let resolve!: (answer: unknown) => void;
        const promise = new Promise<unknown>((done) => {
          resolve = done;
        });
        const cancel = () => resolve(null);
        reviews.set(id, resolve);
        out.onAbort(cancel);
        c.req.raw.signal.addEventListener("abort", cancel);
        try {
          await send({ review: id, ...data });
          const answer = await promise;
          guard();
          if (answer === null) throw new CourseInputError("Upload cancelled.");
          return answer;
        } finally {
          c.req.raw.signal.removeEventListener("abort", cancel);
          reviews.delete(id);
        }
      }
      try {
        const { selected, skipped } = selectFiles(form.getAll("files"));
        await send({ step: "read", skipped });
        if (!selected.length)
          throw new CourseInputError("Choose text-based PDFs or UTF-8 text files.");
        const files = await Promise.all(selected.map(document));
        await extractMap(llm, files, emptyMap(), {
          tunables,
          embedder,
          ...(checkpoints ? { checkpoints } : {}),
          progress: (step) => send({ step }),
          confirmFiles: (choices, gaps) => review({ choices, gaps }),
          confirmInferred: async (syllabus) =>
            (await review({ topics: syllabus.topics.map((t) => t.title) })) === true,
          confirmGuesses: (guesses, items) => review({ guesses, items }),
          async save(course) {
            await send({ step: "save" });
            await writer.save(course);
            await send({ done: true, warnings: coverageReport(course) });
          },
        });
      } catch (error) {
        if (!out.aborted && !c.req.raw.signal.aborted)
          await out.writeln(JSON.stringify({ error: await uploadError(error, reviewDir) }));
      }
    });
  });
}
