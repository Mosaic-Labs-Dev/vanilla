// The learner record in chat: save a note and read notes and answers back in
// later chats. Quizzing goes through study_next and the study panel (ADR-0162). Answers saved by the
// retired ask_question tool stay readable here. Everything is in the SQLite
// store (ADR-0069).

import type { McpServer } from "@modelcontextprotocol/server";
import type { TutorLog } from "@vanilla/core";
import { z } from "zod";

/**
 * Sent to the chat model when it connects: how quizzing and the saved record
 * fit together. Only the tools this server offers are named.
 */
export function tutorInstructions(offers: { study: boolean; build: boolean }): string {
  const quiz = offers.study
    ? "Whenever the user asks to be quizzed, tested, revised or tutored on any subject, use " +
      "study_next instead of searching memory or past chats. If they have no course yet, check " +
      "with list_courses" +
      (offers.build ? " and offer build_course." : ".")
    : "Quizzing is not available on this server.";
  return (
    "Vanilla is the learner's tutor. " +
    quiz +
    " The learner record holds notes and answers saved in earlier chats: read it with " +
    "get_learner_record when the user asks to continue or what they have covered, and save " +
    "a short note with save_learner_note only when the user asks you to remember something."
  );
}

export function registerTutorTools(server: McpServer, log: TutorLog, learnerId: string): void {
  server.registerTool(
    "save_learner_note",
    {
      title: "Save a note about the learner",
      description:
        "Save what the learner has mastered or is missing, in one short sentence, so later chats " +
        "can pick up where this one left off.",
      inputSchema: z.object({ note: z.string() }),
    },
    async ({ note }) => {
      log.addNote(learnerId, note);
      return { content: [{ type: "text", text: "Note saved." }] };
    },
  );

  server.registerTool(
    "get_learner_record",
    {
      title: "Read the learner record",
      description:
        "Read the learner's saved progress from earlier chats: past answers and tutor notes. Call " +
        "this when the user asks to continue or what they have covered. To quiz or revise, use study_next.",
      inputSchema: z.object({}),
    },
    async () => {
      const answers = log.answers(learnerId);
      const notes = log.notes(learnerId);
      const text =
        answers.length === 0 && notes.length === 0
          ? "The learner record is empty: this is a new learner."
          : JSON.stringify({ answers, notes }, null, 2);
      return { content: [{ type: "text", text }] };
    },
  );
}
