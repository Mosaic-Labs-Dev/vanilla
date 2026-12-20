// Builds the learner's course from a local folder inside the chat (ADR-0161).
// The server reads the files and hands the chat model one recipe; the model
// sends the whole course map back with save_course, and the server checks it.

import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/server";
import type { DatabaseSync } from "node:sqlite";
import {
  CourseDrafts,
  CourseInputError,
  courseCopy,
  courseRecipe,
  CourseSubmission,
  fileTexts,
  initialCourse,
  JsonFileStore,
  missingParts,
  saveCoursePart,
  TutorLog,
  type CourseReview,
  type Tunables,
  type UploadedDocument,
} from "@vanilla/core";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod";
import { chooseCourse, chooseText, courseName, DEFAULT_COURSE } from "./courses.js";

async function readFolder(folder: string): Promise<UploadedDocument[]> {
  // Directory order is stable for an unchanged folder, so the recipe lists
  // files the same way on every call.
  const names = (await readdir(folder)).filter((n) => !n.startsWith("."));
  const docs: UploadedDocument[] = [];
  for (const name of names) {
    const ext = extname(name).toLowerCase();
    if (ext === ".pdf") {
      const pdf = await getDocumentProxy(new Uint8Array(await readFile(join(folder, name))));
      const { text } = await extractText(pdf, { mergePages: false });
      docs.push({ name, pages: text });
    } else if (ext === ".txt") {
      docs.push({ name, pages: (await readFile(join(folder, name), "utf8")).split("\f") });
    }
  }
  return docs;
}

export const COURSE_INSTRUCTIONS =
  "To build the learner's course, call build_course once with the folder of their lecture PDFs, syllabus and past papers. " +
  "It returns the whole recipe: every file's text, the steps and the shape of the result. Work through it yourself, " +
  "then send the course map with save_course (in one call, or a few if it is too long for one message). " +
  "If save_course lists fixes, correct exactly those parts and send only them again. " +
  "If a file cannot be used (a second syllabus, a mark scheme, a supervision sheet), put its name in `skip` on every " +
  "call; the learner does not need to move any files. " +
  "Do not show the recipe or the map to the learner; tell them briefly that the course is being built. " +
  "For a second course (another paper), give it a new `course` name and keep that name on every call. " +
  "Every save is kept, so a build can continue in a new chat: call build_course again and send only what is missing. " +
  "Once a course is built, call review_course and go through it with the learner: for each exam part " +
  "whose topic was guessed, ask whether the guess is right, another topic fits, or no topic fits; for " +
  "each past paper, ask whether to save it for timed conditions or allow direct practice (suggest " +
  "neither). Then call review_course with their answers.";

/** The review as text for the chat model (ADR-0151). Names and part text are the learner's own. */
function reviewText(name: string, review: CourseReview): string {
  const label = new Map(review.items.map((i) => [i.id, i.label]));
  const open = review.papers.filter((p) => p.reservation === null);
  const lines =
    review.guesses.length === 0 && open.length === 0
      ? [`Nothing is left to review in the course ${name}.`]
      : [`Review for the course ${name}.`];
  if (review.guesses.length) {
    lines.push(
      "",
      "Exam parts whose topic was guessed (ask the learner: keep, another topic, or no topic fits):",
    );
    for (const g of review.guesses)
      lines.push(
        `- ${g.fileName} ${g.partId}: "${g.text}". Guessed: ${label.get(g.itemId) ?? g.itemId} (${g.itemId})`,
      );
    lines.push("", "Topics (id: label):", ...review.items.map((i) => `- ${i.id}: ${i.label}`));
  }
  if (open.length) {
    lines.push(
      "",
      "Past papers with no timed-conditions choice yet (kept out of practice until chosen; suggest neither):",
      ...open.map((p) => `- ${p.fileName}${p.year === null ? "" : ` (${p.year})`}`),
    );
  }
  if (review.offSyllabus.length) {
    lines.push(
      "",
      "Exam parts that match no topic, flagged as likely off syllabus (kept, no answer needed; they may " +
        "still use course knowledge, so treat them as stretch questions):",
      ...review.offSyllabus.map((p) => `- ${p.fileName} ${p.partId}: "${p.text}"`),
    );
  }
  return lines.join("\n");
}

export function registerCourseTool(
  server: McpServer,
  db: DatabaseSync,
  dataDir: string,
  tunables: Tunables,
): void {
  const learner = () => new TutorLog(db).localLearner();
  const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
  const skipInput = z
    .array(z.string())
    .optional()
    .describe(
      "File names in the folder to leave out, such as a second syllabus or a mark scheme. " +
        "Keep the same list on every call.",
    );
  const folderInput = z
    .string()
    .regex(/\S/)
    .describe("Absolute path of the folder holding the course files");

  /** The folder's files without the skipped ones, and a note on the skip list. */
  async function courseFiles(folder: string, skip: string[] | undefined) {
    const skipped = new Set(skip ?? []);
    const all = await readFolder(folder);
    const documents = all.filter((d) => !skipped.has(d.name));
    const unknown = [...skipped].filter((n) => !all.some((d) => d.name === n));
    const note =
      (skipped.size > unknown.length
        ? `Left out as asked: ${[...skipped].filter((n) => !unknown.includes(n)).join(", ")}. `
        : "") + (unknown.length ? `No file named ${unknown.join(", ")} was found to skip. ` : "");
    return { documents, note };
  }

  /** The course writer, or a message when a course of that name is already saved. */
  async function writerFor(name: string) {
    const writer = initialCourse(
      dataDir,
      name,
      courseCopy(() => db, name),
    );
    try {
      await writer.checkAvailable();
      return { writer };
    } catch (error) {
      if (!(error instanceof CourseInputError)) throw error;
      return {
        taken:
          `A course named ${name} is already saved and was not replaced. ` +
          "To build another course, use a new `course` name.",
      };
    }
  }

  // One call gives the whole recipe (ADR-0161). The text budget is TBD (C122).
  const budget = tunables.sourceOf("C122") === "unset" ? null : tunables.number("C122");
  server.registerTool(
    "build_course",
    {
      title: "Build the course from a folder",
      description:
        "Start building the learner's course map from a folder of lecture PDFs (and optionally a syllabus and past " +
        "papers) on this computer. Returns the files' text and the full recipe; send the result with save_course.",
      inputSchema: z.object({
        course: courseName,
        folder: folderInput,
        skip: skipInput,
        read: z
          .array(z.string())
          .optional()
          .describe("Only when the recipe lists files to read: their names, to get their text"),
      }),
    },
    async ({ course, folder, skip, read }) => {
      const name = course ?? DEFAULT_COURSE;
      const { taken } = await writerFor(name);
      if (taken) return text(taken);
      const { documents, note } = await courseFiles(folder, skip);
      if (!documents.length) return text("No PDF or text files were found in that folder.");
      if (read?.length) {
        const wanted = documents.filter((d) => read.includes(d.name));
        const files = fileTexts(wanted, budget);
        const unknown = read.filter((n) => !documents.some((d) => d.name === n));
        return text(
          (unknown.length ? `No file named ${unknown.join(", ")} is in the course. ` : "") +
            (files.deferred.length
              ? `These did not fit and need another call: ${files.deferred.join(", ")}.\n\n`
              : "") +
            files.text,
        );
      }
      const drafts = new CourseDrafts(db, learner());
      const sent = missingParts(documents, drafts.get(name, folder));
      const resume =
        drafts.get(name, folder).files !== undefined
          ? `Earlier saves for this course are kept. Still to send: ${sent.join("; ") || "nothing"}.\n\n`
          : "";
      const recipe = courseRecipe(documents, budget);
      return {
        ...text(note + resume + recipe.text),
        structuredContent: { included: recipe.included, deferred: recipe.deferred },
      };
    },
  );

  server.registerTool(
    "save_course",
    {
      title: "Save the built course map",
      description:
        "Send the course map made from build_course's recipe: all of it, or some parts at a time. Earlier saves " +
        "are kept and a part sent again replaces the old one. Returns one list of fixes if a check fails, or " +
        "what is still to send, or that the course is built.",
      inputSchema: CourseSubmission.extend({
        course: courseName,
        folder: folderInput,
        skip: skipInput,
      }),
    },
    async ({ course, folder, skip, ...update }) => {
      const name = course ?? DEFAULT_COURSE;
      const { writer, taken } = await writerFor(name);
      if (taken || !writer) return text(taken ?? "");
      const { documents, note } = await courseFiles(folder, skip);
      if (!documents.length) return text("No PDF or text files were found in that folder.");
      const drafts = new CourseDrafts(db, learner());
      const outcome = await saveCoursePart(
        documents,
        drafts,
        { course: name, folder },
        update,
        writer.save,
        { tunables },
      );
      if (outcome.status === "built")
        return {
          ...text(
            `${note}The course ${name} is built: ${outcome.items} topics and ${outcome.edges} prerequisite links. ` +
              "Call review_course to check it with the learner; they can start revising with study_next.",
          ),
          structuredContent: outcome,
        };
      const still = outcome.missing.length ? `Still to send: ${outcome.missing.join("; ")}.` : "";
      if (outcome.status === "incomplete")
        return { ...text(`${note}Saved. ${still}`), structuredContent: outcome };
      return {
        ...text(
          `${note}Saved, but these need fixing. Send only the corrected parts:\n` +
            outcome.fixes.map((fix, i) => `${i + 1}. ${fix}`).join("\n") +
            (still ? `\n${still}` : ""),
        ),
        structuredContent: outcome,
      };
    },
  );

  // The chat build has no review step while extracting, so the learner reviews
  // the saved course afterwards (#539, ADR-0151).
  const courses = new JsonFileStore(dataDir);
  server.registerTool(
    "review_course",
    {
      title: "Review the built course",
      description:
        "List what the learner should check in a built course: exam parts whose topic was guessed, and past " +
        "papers with no timed-conditions choice. Call again with the learner's answers to save them.",
      inputSchema: z.object({
        course: courseName,
        tags: z
          .array(
            z.object({
              fileName: z.string(),
              partId: z.string(),
              itemId: z
                .string()
                .nullable()
                .describe("The topic id the learner chose, or null when no topic fits"),
            }),
          )
          .optional()
          .describe("The learner's answer for each guessed exam part they reviewed"),
        reservations: z
          .array(
            z.object({
              fileName: z.string(),
              reservation: z
                .enum(["timed", "practice"])
                .describe("timed: save for timed conditions; practice: allow direct practice"),
            }),
          )
          .optional()
          .describe("The learner's choice for each past paper they answered"),
      }),
    },
    async ({ course, tags, reservations }) => {
      const text = (t: string, isError = false) => ({
        ...(isError ? { isError: true as const } : {}),
        content: [{ type: "text" as const, text: t }],
      });
      const chosen = await chooseCourse(courses, course);
      if ("choose" in chosen) return chooseText(chosen.choose);
      const name = chosen.id;
      if (tags?.length || reservations?.length) {
        const saved = await courses.recordCourseReview(name, {
          ...(tags ? { tags } : {}),
          ...(reservations ? { reservations } : {}),
        });
        if (!saved)
          return text(
            "Nothing was saved: an answer did not match this course. Call review_course without answers " +
              "to see the current guesses, topic ids and papers.",
            true,
          );
      }
      const review = await courses.courseReview(name);
      if (!review) return text(`No built course named ${name} was found.`, true);
      return {
        ...text((tags?.length || reservations?.length ? "Saved. " : "") + reviewText(name, review)),
        structuredContent: {
          guesses: review.guesses,
          papers: review.papers,
          offSyllabus: review.offSyllabus,
        },
      };
    },
  );
}
