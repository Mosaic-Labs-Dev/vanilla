// The study panel's own tools (ADR-0162). They are app-only in MCP Apps terms
// (`_meta.ui.visibility: ["app"]`): the panel calls them, and the host does not
// offer them to the chat model. Before the learner answers, only the panel sees
// the question. A written answer is marked by the chat model afterwards: the
// panel hands it the marking request, the model calls mark_answer, and the
// panel's waiting call returns the mark.

import type { McpServer } from "@modelcontextprotocol/server";
import {
  MARK_PROMPT,
  markingRequest,
  PracticeConflict,
  panelQuestion,
  uuidv7,
  type ChatBrief,
  type ChatOutcome,
  type openChatStudy,
  type PanelQuestion,
} from "@vanilla/core";
import { z } from "zod";
import { courseName } from "./courses.js";

type Study = Awaited<ReturnType<typeof openChatStudy>>;
type Open = (
  course: string | undefined,
) => Promise<
  | { ok: true; study: Study; course: string }
  | { ok: false; error: { isError: true; content: { type: "text"; text: string }[] } }
>;

/** What the panel gets back for a question step. */
export type PanelStep =
  { kind: "question"; view: PanelQuestion } | { kind: "done" } | { kind: "no-course" };

/** The mark the panel shows once the chat model has marked. */
export interface PanelMark {
  score: number;
  feedback: string;
  next: PanelStep;
}

interface Waiting {
  learner: string;
  course: string;
  question: string;
  answer: string;
  responseTimeMs?: number;
  carryOn: boolean;
  mark?: PanelMark;
  settle: (mark: PanelMark) => void;
  marked: Promise<PanelMark>;
}

// Answers waiting for the chat model's mark, by markId. Kept in memory: the
// HTTP transport builds a server per request, so this lives at module level.
// After a restart the panel is told the answer is no longer waiting.
const waiting = new Map<string, Waiting>();

const APP_ONLY = { ui: { visibility: ["app"] } };

function step(brief: ChatBrief | { noCourse: true }): PanelStep {
  if ("noCourse" in brief) return { kind: "no-course" };
  if (brief.done) return { kind: "done" };
  return { kind: "question", view: panelQuestion(brief) };
}

function result(
  value: PanelStep | PanelMark | { markId: string; request: string; prompt: string },
) {
  return {
    // The panel reads structuredContent; the text is for hosts that show it.
    content: [{ type: "text" as const, text: "Shown in the study panel." }],
    structuredContent: value as unknown as Record<string, unknown>,
  };
}

function failure(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

/** Saves the chat model's mark for a waiting answer and wakes the panel. */
export async function saveMark(
  open: Open,
  learner: string,
  mark: { markId: string; score: number; markingConfidence: number; feedback: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const entry = waiting.get(mark.markId);
  if (!entry || entry.learner !== learner)
    return { ok: false, error: "No panel answer is waiting under that markId." };
  if (entry.mark) return { ok: false, error: "That answer is already marked." };
  const opened = await open(entry.course);
  if (!opened.ok) return { ok: false, error: opened.error.content[0]!.text };
  let next;
  try {
    next = await opened.study.next(
      {
        marked: {
          question: entry.question,
          answer: entry.answer,
          score: mark.score,
          markingConfidence: mark.markingConfidence,
          feedback: mark.feedback,
          ...(entry.responseTimeMs === undefined ? {} : { responseTimeMs: entry.responseTimeMs }),
        },
      },
      new Date(),
      entry.carryOn,
    );
  } catch (error) {
    if (!(error instanceof PracticeConflict)) throw error;
    waiting.delete(mark.markId);
    return { ok: false, error: "The panel's question is no longer waiting for an answer." };
  }
  const shown = { score: mark.score, feedback: mark.feedback.trim(), next: step(next) };
  entry.mark = shown;
  entry.settle(shown);
  return { ok: true };
}

export function registerPanelTools(server: McpServer, open: Open, learner: string): void {
  // Runs one study step for the panel. Errors the learner can act on come back as text.
  async function run(course: string | undefined, outcome?: ChatOutcome, carryOn = false) {
    const opened = await open(course);
    if (!opened.ok) return opened.error;
    try {
      return result(step(await opened.study.next(outcome, new Date(), carryOn)));
    } catch (error) {
      if (!(error instanceof PracticeConflict)) throw error;
      return failure("No question is waiting. Close the panel and open it again.");
    }
  }

  server.registerTool(
    "panel_question",
    {
      title: "Study panel: current question",
      description:
        "For the study panel only. Returns the waiting question, or starts the session's first one.",
      inputSchema: z.object({ course: courseName }),
      _meta: APP_ONLY,
    },
    async ({ course }) => run(course),
  );

  server.registerTool(
    "panel_explain",
    {
      title: "Study panel: explain",
      description: "For the study panel only. Explains the waiting question's topic (ADR-0160).",
      inputSchema: z.object({ course: courseName }),
      _meta: APP_ONLY,
    },
    async ({ course }) => run(course, { explain: true }),
  );

  server.registerTool(
    "panel_move_on",
    {
      title: "Study panel: move on",
      description:
        "For the study panel only. Moves on from the waiting question without an answer.",
      inputSchema: z.object({ course: courseName, carryOn: z.boolean().optional() }),
      _meta: APP_ONLY,
    },
    async ({ course, carryOn }) => run(course, { skipped: true }, carryOn ?? false),
  );

  server.registerTool(
    "panel_end_placement",
    {
      title: "Study panel: end the placement check",
      description: "For the study panel only. Ends the opening placement check (ADR-0147).",
      inputSchema: z.object({ course: courseName }),
      _meta: APP_ONLY,
    },
    async ({ course }) => run(course, { endPlacement: true }),
  );

  server.registerTool(
    "panel_answer",
    {
      title: "Study panel: submit an answer",
      description:
        "For the study panel only. Takes the learner's answer and returns the marking request the panel " +
        "hands to the chat model. The passage leaves the server only now, after the answer.",
      inputSchema: z.object({
        course: courseName,
        question: z.string().regex(/\S/),
        answer: z.string().regex(/\S/),
        responseTimeMs: z.number().nonnegative().optional(),
        carryOn: z.boolean().optional(),
      }),
      _meta: APP_ONLY,
    },
    async ({ course, question, answer, responseTimeMs, carryOn }) => {
      const opened = await open(course);
      if (!opened.ok) return opened.error;
      const reference = await opened.study.waiting();
      if (!reference) return failure("No question is waiting. Close the panel and open it again.");
      const markId = uuidv7();
      let settle!: (mark: PanelMark) => void;
      const marked = new Promise<PanelMark>((resolve) => (settle = resolve));
      // One answer waits per learner: an earlier one is replaced.
      for (const [id, entry] of waiting) if (entry.learner === learner) waiting.delete(id);
      waiting.set(markId, {
        learner,
        course: opened.course,
        question,
        answer,
        ...(responseTimeMs === undefined ? {} : { responseTimeMs }),
        carryOn: carryOn ?? false,
        settle,
        marked,
      });
      const request = markingRequest({
        markId,
        topic: reference.topic,
        question,
        answer,
        passage: reference.passage,
      });
      return result({ markId, request, prompt: MARK_PROMPT });
    },
  );

  server.registerTool(
    "panel_mark",
    {
      title: "Study panel: wait for the mark",
      description:
        "For the study panel only. Returns once the chat model has marked the answer with mark_answer.",
      inputSchema: z.object({ markId: z.string().regex(/\S/) }),
      _meta: APP_ONLY,
    },
    async ({ markId }) => {
      const entry = waiting.get(markId);
      if (!entry || entry.learner !== learner)
        return failure("This answer is no longer waiting for a mark. Answer the question again.");
      // Kept until the next answer replaces it, so a retried wait still gets the mark.
      return result(entry.mark ?? (await entry.marked));
    },
  );
}
