// Studying in a chat host (ADR-0162): study_next opens the side panel, and the
// panel runs the loop through app-only tools (panel-tools.ts). The chat model
// handles setup only: the exam date, a course build's flagged files and output,
// and problems. It sees no question, passage or answer before the learner answers.

import type { McpServer } from "@modelcontextprotocol/server";
import type { DatabaseSync } from "node:sqlite";
import { openChatStudy, PracticeConflict, type Store, type Tunables } from "@vanilla/core";
import { z } from "zod";
import { chooseCourse, chooseText, courseName } from "./courses.js";
import { registerPanelTools, saveMark } from "./panel-tools.js";

const fraction = z.number().min(0).max(1);

export const STUDY_INSTRUCTIONS =
  "Vanilla's study loop runs in its side panel, not in the chat. When the learner wants to revise, study, " +
  "be quizzed or tested on their course, call study_next once: it opens the panel, which asks each question, " +
  "takes the answer and shows the mark. Then stay silent about the study. Do not write questions, answers, " +
  "hints, topics or course passages in the chat, do not quiz the learner yourself, and do not comment on " +
  "their answers. The one exception: when the learner's message asks you to mark an answer from the Vanilla " +
  "panel, follow the marking request in the context exactly and call mark_answer, then reply with one word. " +
  "In the chat, only help with setup: offer once to save the exam date with set_exam_date (it is optional), " +
  "go through a course build's flagged files and output with the learner, and report problems plainly. " +
  "Use study_progress only when the learner asks how they are doing. " +
  "If the learner shares old marked work (supervision or past-paper answers), import it: call list_topics, " +
  "match each question part to the one topic it tests, and call record_past_attempt once per part. " +
  "A learner can keep one course per paper: list_courses names them, and every tool takes `course`.";

/** Opens the chat study loop on a course, with stretch questions only when extras are on. */
function studyOpener(db: DatabaseSync, store: Store, tunables: Tunables, extras: boolean) {
  // Opens the study loop on the chosen course, or says which courses to choose from.
  return async function open(course: string | undefined) {
    const chosen = await chooseCourse(store, course);
    if ("choose" in chosen) return { ok: false as const, error: chooseText(chosen.choose) };
    const id = chosen.id;
    const study = await openChatStudy(
      db,
      tunables,
      () => store.load(id),
      async () => (await store.paperShares?.(id)) ?? [],
      // Stretch questions are an extra (ADR-0162): off unless extras are on.
      async () => (extras ? ((await store.stretchParts?.(id)) ?? []) : []),
    );
    return { ok: true as const, study, course: id };
  };
}

export function registerStudyTool(
  server: McpServer,
  db: DatabaseSync,
  store: Store,
  tunables: Tunables,
  /** Who the panel's waiting answers belong to: the HTTP learner, or the local one. */
  learner: string,
  /** The optional extras (ADR-0162). Off by default. */
  extras: boolean,
): void {
  const open = studyOpener(db, store, tunables, extras);

  server.registerTool(
    "list_courses",
    {
      title: "Saved courses",
      description:
        "List the learner's saved courses by name. Each has its own exam date and history.",
      inputSchema: z.object({}),
    },
    async () => {
      const saved = (await store.list?.()) ?? [];
      return {
        content: [
          {
            type: "text" as const,
            text: saved.length ? saved.map((c) => `- ${c}`).join("\n") : "No course is saved yet.",
          },
        ],
        structuredContent: { courses: saved },
      };
    },
  );
  server.registerTool(
    "study_next",
    {
      title: "Open the study panel",
      description:
        "Open Vanilla's study panel on the learner's course. The panel asks each question, takes the answer " +
        "and shows the mark, choosing topics for the most exam marks per minute. Call it once when the learner " +
        "wants to study; afterwards say nothing about questions or answers in the chat.",
      inputSchema: z.object({ course: courseName }),
    },
    async ({ course }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      // Nothing about the question goes in this result: the panel fetches it
      // through app-only tools, so the conversation never holds it (ADR-0162).
      if (!(await opened.study.topics())) {
        return {
          content: [
            {
              type: "text" as const,
              text: "No course is saved yet. Build one with build_course from the folder of course files on this computer, or in the Vanilla web app.",
            },
          ],
        };
      }
      return {
        content: [
          {
            type: "text" as const,
            text:
              "The study panel is open. The learner answers there. Do not write any question, answer, hint " +
              "or course passage in the chat; reply in one short line at most.",
          },
        ],
        structuredContent: { panel: true, course: opened.course },
      };
    },
  );

  registerPanelTools(server, open, learner);

  server.registerTool(
    "mark_answer",
    {
      title: "Mark an answer from the study panel",
      description:
        "Send your mark for an answer the learner gave in the Vanilla study panel. Call it only when a " +
        "Vanilla marking request asks you to, with its markId. The panel shows your feedback; do not repeat it.",
      inputSchema: z.object({
        markId: z.string().regex(/\S/).describe("The markId from the marking request"),
        score: fraction.describe("Share of the marks earned, 0 to 1"),
        markingConfidence: fraction.describe("How sure you are of the mark, 0 to 1"),
        feedback: z.string().describe("One or two sentences of feedback addressed to the learner"),
      }),
    },
    async (mark) => {
      const saved = await saveMark(open, learner, mark);
      return saved.ok
        ? {
            content: [
              {
                type: "text" as const,
                text: "Saved. The panel shows the mark and feedback. Reply with one word, such as 'Marked.'",
              },
            ],
          }
        : { isError: true, content: [{ type: "text" as const, text: saved.error }] };
    },
  );

  const examFields = {
    course: courseName,
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .describe("The exam date as YYYY-MM-DD"),
  };
  // Several exams per course is an extra (ADR-0162).
  const namedExam = {
    name: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe("The exam's name, when the course counts towards more than one exam"),
    importance: z
      .number()
      .min(0)
      .optional()
      .describe("How much this exam counts relative to the others; needs a name"),
  };
  server.registerTool(
    "set_exam_date",
    {
      title: "Set the exam date",
      description:
        "Save the date of the learner's exam for this course, so questions are chosen for marks on that day. " +
        "It is optional: ask once during setup, and save it only if the learner gives one." +
        (extras
          ? " If the course counts towards several exams (say two papers), call this once per exam with a " +
            "name; importance says how much each counts, such as its share of the final grade. Calling again " +
            "with the same name updates that exam."
          : ""),
      inputSchema: extras ? z.object({ ...examFields, ...namedExam }) : z.object(examFields),
    },
    async (args: { course?: string; date: string; name?: string; importance?: number }) => {
      const { course, date } = args;
      const name = extras ? args.name : undefined;
      const importance = extras ? args.importance : undefined;
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      const { study } = opened;
      const saved = await study.setExamDate(date, {
        ...(name === undefined ? {} : { name }),
        ...(importance === undefined ? {} : { importance }),
      });
      return {
        content: [
          {
            type: "text" as const,
            text: saved
              ? `Exam date saved: ${name ? `${name}, ` : ""}${date}.`
              : "No course is loaded yet.",
          },
        ],
      };
    },
  );

  server.registerTool(
    "study_progress",
    {
      title: "Revision progress",
      description:
        "Show how the learner stands on each topic of their course: attempts and the estimated chance of " +
        "getting it right now. Weakest topics come first. Use it only when the learner asks.",
      inputSchema: z.object({ course: courseName }),
    },
    async ({ course }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      const { study } = opened;
      const progress = await study.progress();
      if (!progress)
        return { content: [{ type: "text" as const, text: "No course is loaded yet." }] };
      // Mastery labels are an extra (ADR-0162).
      const topics = extras
        ? progress.topics
        : progress.topics.map(({ learned: _learned, ...rest }) => rest);
      const lines = progress.topics.map(
        (t) =>
          `- ${t.topic}: ${Math.round(t.chanceNow * 100)}% now, ${t.attempts} attempt${t.attempts === 1 ? "" : "s"}${extras && t.learned ? ", learned" : ""}`,
      );
      return {
        content: [
          {
            type: "text" as const,
            text:
              (extras && progress.exams.length > 1
                ? `Exams: ${progress.exams
                    .map(
                      (e) =>
                        `${e.name ?? "exam"} ${e.date}${e.importance === null ? "" : ` (counts ${e.importance})`}`,
                    )
                    .join("; ")}. `
                : `Exam date: ${progress.exams[0]?.date ?? "not set"}. `) +
              `Questions answered: ${progress.answered}.\n` +
              lines.join("\n"),
          },
        ],
        structuredContent: { ...progress, topics },
      };
    },
  );

  server.registerTool(
    "list_topics",
    {
      title: "Course topics",
      description:
        "List the topics of the learner's course with their ids, to match old marked work to topics before " +
        "recording it with record_past_attempt.",
      inputSchema: z.object({ course: courseName }),
    },
    async ({ course }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      const { study } = opened;
      const topics = await study.topics();
      if (!topics)
        return { content: [{ type: "text" as const, text: "No course is loaded yet." }] };
      return {
        content: [
          {
            type: "text" as const,
            text: topics
              .map((t) => `- ${t.id}: ${t.label}${t.subtopic ? ` (${t.subtopic})` : ""}`)
              .join("\n"),
          },
        ],
        structuredContent: { topics },
      };
    },
  );

  server.registerTool(
    "record_past_attempt",
    {
      title: "Import an old marked answer",
      description:
        "Record one part of the learner's old marked work (answered before, outside Vanilla) against one " +
        "course topic, so what they already know counts. Call once per question part.",
      inputSchema: z.object({
        course: courseName,
        itemId: z.string().regex(/\S/).describe("The topic id from list_topics"),
        question: z.string().regex(/\S/).describe("The question part as it was set"),
        answer: z.string().regex(/\S/).describe("The learner's answer to that part"),
        score: fraction.describe("Share of the marks earned, 0 to 1"),
        markingConfidence: fraction.describe("How sure the mark is, 0 to 1"),
        feedback: z.string().describe("The marker's or your feedback, in a sentence; may be empty"),
        answeredOn: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/u)
          .describe("The day it was answered, YYYY-MM-DD"),
      }),
    },
    async ({ course, ...past }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      const { study } = opened;
      let saved;
      try {
        saved = await study.recordPast(past);
      } catch (error) {
        if (!(error instanceof PracticeConflict)) throw error;
        return { isError: true, content: [{ type: "text" as const, text: error.message }] };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: saved ? "Recorded." : "No course is loaded yet.",
          },
        ],
      };
    },
  );
}
