// Builds the learner's course from a local folder inside the chat (ADR-0144).
// The server reads the files; the chat model answers each extraction request.

import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/server";
import type { DatabaseSync } from "node:sqlite";
import {
  buildCoursePass,
  CourseBuildReplies,
  CourseFilesError,
  CourseInputError,
  courseCopy,
  initialCourse,
  JsonFileStore,
  TutorLog,
  type CourseReview,
  type Tunables,
  type UploadedDocument,
} from "@vanilla/core";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod";
import { chooseCourse, chooseText, courseName, DEFAULT_COURSE } from "./courses.js";

async function readFolder(folder: string): Promise<UploadedDocument[]> {
  // Directory order is stable for an unchanged folder, which keeps each
  // request, and so each stored reply, the same from one pass to the next.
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
  "To build the learner's course, call build_course with the folder of their lecture PDFs, syllabus and past papers. " +
  "It returns model requests: answer each one exactly as its system text asks (usually only JSON), " +
  "then call build_course again with the same folder and your replies. Repeat until it says the course is built. " +
  "If it says some files cannot be used (a second syllabus, mark schemes, supervision sheets), call it again " +
  "with their names in `skip`; the learner does not need to move any files. " +
  "Do not show the requests to the learner; tell them briefly that the course is being built. " +
  "For a second course (another paper), give it a new `course` name and keep that name on every call. " +
  "Every reply is saved as soon as it is sent, so a build can continue in a new chat: if this chat is " +
  "getting long, tell the learner to open a new chat and ask to continue building, then call build_course " +
  "with the same folder and course name. " +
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
  server.registerTool(
    "build_course",
    {
      title: "Build the course from a folder",
      description:
        "Build the learner's course map from a folder of lecture PDFs (and optionally a syllabus and past papers) " +
        "on this computer. Returns model requests to answer; call again with replies until the course is built.",
      inputSchema: z.object({
        course: courseName,
        folder: z
          .string()
          .regex(/\S/)
          .describe("Absolute path of the folder holding the course files"),
        replies: z
          .array(
            z.object({
              id: z.string().regex(/^[0-9a-f]{32}$/u),
              text: z.string().describe("Your full reply to that request"),
            }),
          )
          .optional()
          .describe("Your replies to the requests from the last call"),
        skip: z
          .array(z.string())
          .optional()
          .describe(
            "File names in the folder to leave out, such as a second syllabus or a mark scheme. " +
              "Keep the same list on every call.",
          ),
      }),
    },
    async ({ course, folder, replies, skip }) => {
      const store = new CourseBuildReplies(db, new TutorLog(db).localLearner());
      for (const r of replies ?? []) store.put(r.id, r.text);
      const name = course ?? DEFAULT_COURSE;
      const writer = initialCourse(
        dataDir,
        name,
        courseCopy(() => db, name),
      );
      const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
      try {
        try {
          await writer.checkAvailable();
        } catch (error) {
          if (!(error instanceof CourseInputError)) throw error;
          return text(
            `A course named ${name} is already saved and was not replaced. ` +
              "To build another course, call build_course with a new `course` name.",
          );
        }
        const skipped = new Set(skip ?? []);
        const all = await readFolder(folder);
        const documents = all.filter((d) => !skipped.has(d.name));
        const unknown = [...skipped].filter((n) => !all.some((d) => d.name === n));
        const note =
          (skipped.size > unknown.length
            ? `Left out as asked: ${[...skipped].filter((n) => !unknown.includes(n)).join(", ")}. `
            : "") +
          (unknown.length ? `No file named ${unknown.join(", ")} was found to skip. ` : "");
        if (!documents.length) return text("No PDF or text files were found in that folder.");
        const pass = await buildCoursePass(documents, store, writer.save, { tunables });
        if (pass.status === "built")
          return text(
            `${note}The course ${name} is built: ${pass.items} topics and ${pass.edges} prerequisite links. ` +
              "Call review_course to check it with the learner; they can start revising with study_next.",
          );
        return {
          content: [
            {
              type: "text" as const,
              text:
                note +
                `${pass.answered} requests answered so far (all saved; the build can continue in a new chat). ` +
                "Answer these and call build_course again with the same folder and your replies:\n\n" +
                pass.pending
                  .map(
                    (p) =>
                      `### Request ${p.id}\n` +
                      (p.problems?.length
                        ? "Your earlier reply to this request failed checks. Answer it again and fix: " +
                          `${p.problems.join(" ")}\n`
                        : "") +
                      `[system]\n${p.request.system ?? ""}\n` +
                      p.request.messages.map((m) => `[${m.role}]\n${m.content}`).join("\n"),
                  )
                  .join("\n\n"),
            },
          ],
          structuredContent: { answered: pass.answered, pending: pass.pending },
        };
      } catch (error) {
        if (error instanceof CourseFilesError)
          return text(
            `${error.message} To go on without them, call build_course again with the same folder ` +
              `and \`skip\` set to the file names to leave out (${error.files.map((f) => JSON.stringify(f)).join(", ")} ` +
              "are the files involved; for a second syllabus keep one of them).",
          );
        if (error instanceof CourseInputError) return text(error.message);
        throw error;
      }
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
