// The study loop in chat (ADR-0143, ADR-0161). study_next returns a brief: the
// topic to ask about, with the passage only when Claude is to teach it. Claude
// writes the question and shows it with show_question; once the learner has
// answered, check_answer returns the passage to mark against, and the next
// study_next call saves that mark (or a skip) and returns the next brief.

import type { McpServer } from "@modelcontextprotocol/server";
import type { DatabaseSync } from "node:sqlite";
import {
  type ChatBrief,
  openChatStudy,
  PracticeConflict,
  QuestionSpec,
  type Store,
  type Tunables,
} from "@vanilla/core";
import { z } from "zod";
import { chooseCourse, chooseText, courseName } from "./courses.js";

const fraction = z.number().min(0).max(1);

function noQuestion(next: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: `No question is waiting. ${next}` }],
  };
}

export const STUDY_INSTRUCTIONS =
  "When the learner wants to revise or study their course, use study_next. " +
  "It returns a brief: a topic to ask about, and a passage from their materials only when you are to teach it. " +
  "When the brief says lesson, teach the topic briefly from the passage first. Then write ONE short question " +
  "that tests only that topic, show it in chat, and call show_question with it, which shows it in Vanilla's panel. " +
  "Don't work out or write a model answer before the learner answers. " +
  "When they answer (typed, voice or photo), call check_answer with their answer: it returns the passage to " +
  "mark against. Mark it, give one or two sentences of feedback, then call study_next with `previous` holding " +
  "the question, their answer, your score and feedback. " +
  "If they skip or ask for a different question, call study_next with `skipped: true`. " +
  "Explaining, chatting and teach-me requests are fine between questions; the brief waits. " +
  "If the learner mentions their exam date, save it with set_exam_date. Use study_progress when they ask how they are doing. " +
  "If the learner shares old marked work (supervision or past-paper answers), import it: call list_topics, " +
  "match each question part to the one topic it tests, mark it (keep the " +
  "marker's score when one is written on the work), and call record_past_attempt once per part. " +
  "A new course opens with a short placement check (briefs marked placement, numbered): ask without teaching, " +
  "tell the learner it is the placement check and which question of how many, mark as usual, and if the " +
  "learner wants to skip the check, call study_next with endPlacement: true. " +
  "When a brief suggests stopping, pass the reason on to the learner in your own words, after your feedback; " +
  "it's their choice. If they keep going, add carryOn: true to the next study_next call. " +
  "Multiple-choice and numerical questions are marked in code: when you ask one, keep its question object " +
  "to yourself (for multiple choice: options, correctOption and a misconceptions array labelling what a " +
  "learner who picks each wrong option probably believes, null for the right one; for numerical: each rubric " +
  "part's numerical rule) and, after the learner answers, send it in `previous.spec` with `selectedOption` " +
  "for a choice. The reply then gives the mark code worked out; make your feedback agree with it. " +
  "A learner can keep one course per paper: list_courses names them, and every tool takes `course`.";

/** The tool text for a brief. A question brief names the topic only; see ADR-0161. */
function briefText(brief: Extract<ChatBrief, { done: false }>): string {
  const where = `${brief.fileName}${brief.pages.length ? `, p. ${brief.pages.join(", ")}` : ""}`;
  const show =
    " Then call show_question with the question exactly as you show it. Don't write a model answer; " +
    "after the learner answers, call check_answer for the passage to mark against.";
  const codeMark = brief.codeMark
    ? `Marked in code: ${Math.round(brief.codeMark.score * 100)}%. ${brief.codeMark.feedback}` +
      (brief.codeMark.misconception
        ? ` Likely misconception: ${brief.codeMark.misconception}.`
        : "") +
      " If your feedback said otherwise, correct it for the learner.\n\n"
    : "";
  const topic = `Topic: ${brief.topic}${brief.subtopic ? ` (${brief.subtopic})` : ""}\n`;
  const body = brief.stretch
    ? `Ask the learner this exam question as written (from ${where}):\n"${brief.sourceQuote}"\n\n` +
      brief.stretch.note +
      show
    : brief.sourceQuote !== undefined
      ? `From ${where}:\n"${brief.sourceQuote}"\n\n` +
        (brief.explanation
          ? "The learner asked for an explanation: teach this topic from the passage in a few sentences, " +
            "without giving the answer to any question on it. Then ask the same question again. If they move on " +
            "without answering, call study_next with skipped: true."
          : "This topic is new to the learner. First teach it in a few sentences from the passage, " +
            "then ask one question on it." +
            show)
      : `From ${where}.\n\n` +
        (brief.placement
          ? `Placement check${brief.placementCheck ? `, question ${brief.placementCheck.number} of ${brief.placementCheck.of}` : ""}: ` +
            "the learner hasn't studied this topic in Vanilla yet. Do not teach it. " +
            "Ask one short question to see whether they already know it, and tell them it's the placement check" +
            (brief.placementCheck
              ? ` (question ${brief.placementCheck.number} of up to ${brief.placementCheck.of}).`
              : ".")
          : "Write one question on this topic and show only the question.") +
        show;
  const stop = brief.stopSuggestion
    ? `\n\nSuggest stopping: ${brief.stopSuggestion.message} ` +
      "Tell the learner this after your feedback; it's their choice. If they want to keep going, " +
      "ask the question above and call study_next with carryOn: true next time."
    : "";
  return codeMark + topic + body + stop;
}

export function registerStudyTool(
  server: McpServer,
  db: DatabaseSync,
  store: Store,
  tunables: Tunables,
): void {
  // Opens the study loop on the chosen course, or says which courses to choose from.
  async function open(course: string | undefined) {
    const chosen = await chooseCourse(store, course);
    if ("choose" in chosen) return { ok: false as const, error: chooseText(chosen.choose) };
    const id = chosen.id;
    const study = await openChatStudy(
      db,
      tunables,
      () => store.load(id),
      async () => (await store.paperShares?.(id)) ?? [],
      async () => (await store.stretchParts?.(id)) ?? [],
    );
    return { ok: true as const, study };
  }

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
      title: "Next revision question",
      description:
        "Revise the learner's own course. Saves the mark for the last question (or that it was skipped), " +
        "updates what Vanilla knows about the learner and returns the next topic to ask about, chosen for " +
        "the most exam marks per minute. Call with no arguments to start or to see the waiting topic.",
      inputSchema: z.object({
        course: courseName,
        previous: z
          .object({
            question: z.string().regex(/\S/).describe("The question exactly as you showed it"),
            answer: z
              .string()
              .regex(/\S/)
              .describe("The learner's answer as given; for a photo, what they wrote"),
            score: fraction.describe("Share of the marks earned, 0 to 1"),
            markingConfidence: fraction.describe("How sure you are of the mark, 0 to 1"),
            feedback: z.string().describe("The feedback you gave, in one or two sentences"),
            spec: QuestionSpec.optional().describe(
              "For a multiple-choice or numerical question: its question object, sent only now, after the answer",
            ),
            responseTimeMs: z
              .number()
              .nonnegative()
              .optional()
              .describe(
                "Only if a widget measured it: milliseconds from the question first shown to the answer sent. Never estimate it",
              ),
            selectedOption: z
              .number()
              .int()
              .nonnegative()
              .optional()
              .describe(
                "For multiple choice: the zero-based index of the option the learner picked",
              ),
          })
          .optional()
          .describe("Your mark for the learner's answer to the last question"),
        skipped: z
          .boolean()
          .optional()
          .describe("True if the learner skipped the last question without answering"),
        explain: z
          .boolean()
          .optional()
          .describe(
            "True if the learner asked for an explanation of the last question's topic instead of answering. " +
              "Teach it from the passage without giving the answer, then ask the same question again. " +
              "If they then move on without answering, call study_next with skipped: true",
          ),
        endPlacement: z
          .boolean()
          .optional()
          .describe(
            "True if the learner wants to stop the opening placement check and start studying",
          ),
        carryOn: z
          .boolean()
          .optional()
          .describe(
            "True if the learner chose to keep going after the last suggestion to stop; it is not suggested again for the same reason",
          ),
      }),
    },
    async ({ course, previous, skipped, explain, endPlacement, carryOn }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      const { study } = opened;
      let brief;
      try {
        brief = await study.next(
          previous
            ? { marked: previous }
            : explain
              ? { explain: true }
              : skipped
                ? { skipped: true }
                : endPlacement
                  ? { endPlacement: true }
                  : undefined,
          new Date(),
          carryOn ?? false,
        );
      } catch (error) {
        if (!(error instanceof PracticeConflict)) throw error;
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "No question is waiting. Call study_next with no arguments to get the current topic.",
            },
          ],
        };
      }
      if ("noCourse" in brief) {
        return {
          content: [
            {
              type: "text" as const,
              text: "No course is saved yet. Build one with build_course from the folder of course files on this computer, or in the Vanilla web app.",
            },
          ],
        };
      }
      if (brief.done) {
        return { content: [{ type: "text" as const, text: "Nothing is left to ask right now." }] };
      }
      return {
        content: [{ type: "text" as const, text: briefText(brief) }],
        structuredContent: brief,
      };
    },
  );

  server.registerTool(
    "show_question",
    {
      title: "Show the question",
      description:
        "Show the question you wrote for the waiting study_next brief in Vanilla's panel, exactly as you " +
        "showed it in chat. Call it once per question, before the learner answers.",
      inputSchema: z.object({
        course: courseName,
        question: z.string().regex(/\S/).describe("The question exactly as you showed it"),
      }),
    },
    async ({ course, question }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      const waiting = await opened.study.waiting();
      if (!waiting) return noQuestion("Call study_next first to get a topic.");
      // Learner-facing fields only: never the passage (ADR-0161).
      const shown = {
        topic: waiting.topic,
        ...(waiting.subtopic ? { subtopic: waiting.subtopic } : {}),
        question,
        placement: waiting.placement,
        ...(waiting.placementCheck ? { placementCheck: waiting.placementCheck } : {}),
        stretch: Boolean(waiting.stretch),
      };
      return {
        content: [
          {
            type: "text" as const,
            text: "Shown. Wait for the learner's answer, then call check_answer with it.",
          },
        ],
        structuredContent: shown,
      };
    },
  );

  server.registerTool(
    "check_answer",
    {
      title: "Passage to mark against",
      description:
        "After the learner has answered the waiting question, return the passage from their materials " +
        "to mark the answer against. Never call it before they answer. Then mark the answer and send " +
        "the mark with study_next.",
      inputSchema: z.object({
        course: courseName,
        answer: z
          .string()
          .regex(/\S/)
          .describe("The learner's answer as given; for a photo, what they wrote"),
      }),
    },
    async ({ course }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      let reference;
      try {
        reference = await opened.study.reference();
      } catch (error) {
        if (!(error instanceof PracticeConflict)) throw error;
        return noQuestion("Call study_next with no arguments to get the current topic.");
      }
      const where = `${reference.fileName}${reference.pages.length ? `, p. ${reference.pages.join(", ")}` : ""}`;
      const then =
        "Give one or two sentences of feedback, then call study_next with `previous` holding the question, " +
        "the answer, your score, your marking confidence and the feedback.";
      return {
        content: [
          {
            type: "text" as const,
            text:
              reference.passage === undefined
                ? `This stretch question from ${where} has no reference passage: mark the answer on the subject's own terms. ${then}`
                : `Mark the learner's answer against this passage from ${where}:\n"${reference.passage}"\n\n${then}`,
          },
        ],
        structuredContent: reference,
      };
    },
  );

  server.registerTool(
    "set_exam_date",
    {
      title: "Set the exam date",
      description:
        "Save the date of the learner's exam for this course, so questions are chosen for marks on that day. " +
        "If the course counts towards several exams (say two papers), call this once per exam with a name; " +
        "importance says how much each counts, such as its share of the final grade. Calling again with the " +
        "same name updates that exam.",
      inputSchema: z.object({
        course: courseName,
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/u)
          .describe("The exam date as YYYY-MM-DD"),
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
      }),
    },
    async ({ course, date, name, importance }) => {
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
        "Show how the learner stands on each topic of their course: attempts, whether it is learned, and " +
        "the estimated chance of getting it right now. Weakest topics come first.",
      inputSchema: z.object({ course: courseName }),
    },
    async ({ course }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      const { study } = opened;
      const progress = await study.progress();
      if (!progress)
        return { content: [{ type: "text" as const, text: "No course is loaded yet." }] };
      const lines = progress.topics.map(
        (t) =>
          `- ${t.topic}: ${Math.round(t.chanceNow * 100)}% now, ${t.attempts} attempt${t.attempts === 1 ? "" : "s"}${t.learned ? ", learned" : ""}`,
      );
      return {
        content: [
          {
            type: "text" as const,
            text:
              (progress.exams.length > 1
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
        structuredContent: progress,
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
