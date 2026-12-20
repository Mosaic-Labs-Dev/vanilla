// Builds the Vanilla MCP server: its tools, on top of core.
// Transports (HTTP and stdio) are wired up in main.ts.

import { McpServer } from "@modelcontextprotocol/server";
import { loadOrCreate, type Store, type Tunables, type TutorLog } from "@vanilla/core";
import { statusSummary } from "@vanilla/ui";
import { inlineTokenCss } from "@vanilla/ui/inline";
import { z } from "zod";
import type { DatabaseSync } from "node:sqlite";
import { StudyServer } from "./question-widget.js";
import { DEFAULT_COURSE } from "./courses.js";
import { COURSE_INSTRUCTIONS, registerCourseTool } from "./course-tool.js";
import { registerStudyTool, STUDY_INSTRUCTIONS } from "./study-tool.js";
import { registerTutorTools, tutorInstructions } from "./tutor-tools.js";

/** What every request's server needs. Created once in main.ts and shared. */
export interface Deps {
  store: Store;
  tunables: Tunables;
  /** Questions, answers and notes, in the SQLite store (ADR-0069). */
  tutorLog: TutorLog;
  /** The same SQLite file, for the study loop. Without it, study_next is not offered. */
  db?: DatabaseSync;
  /** Where a course built in chat is saved. Without it, build_course is not offered. */
  dataDir?: string;
  /**
   * The optional extras: stretch questions, several exams per course and
   * mastery labels. Off unless VANILLA_EXTRAS=1 (ADR-0162).
   */
  extras?: boolean;
}

/** Reads the extras flag: on only for VANILLA_EXTRAS=1 (ADR-0162). */
export function extrasFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VANILLA_EXTRAS === "1";
}

// The JSON store's key for the single student of a local install.
const LOCAL_STUDENT_ID = "local";

// HTTP exposes only the authenticated student's saved record. A caller
// cannot use a course name to address another file or enumerate the folder.
function httpCourse(store: Store, learnerId: string, log: TutorLog): Store {
  const unavailable = async () => {
    throw new Error("HTTP courses are read only");
  };
  return {
    async load(course) {
      if (course !== DEFAULT_COURSE || log.localLearner() !== learnerId) return null;
      const data = await store.load(learnerId);
      return data?.learner.studentId === learnerId ? data : null;
    },
    async paperShares(course) {
      return course === DEFAULT_COURSE ? ((await store.paperShares?.(learnerId)) ?? []) : [];
    },
    async stretchParts(course) {
      return course === DEFAULT_COURSE ? ((await store.stretchParts?.(learnerId)) ?? []) : [];
    },
    async list() {
      return (await this.load(DEFAULT_COURSE)) ? [DEFAULT_COURSE] : [];
    },
    save: unavailable,
    delete: unavailable,
  };
}

export function createServer(
  { store, tunables, tutorLog, db, dataDir, extras = false }: Deps,
  learnerId?: string,
): McpServer {
  // Reading arbitrary folders on the host is a local-only operation.
  const buildDir = learnerId === undefined ? dataDir : undefined;
  const server = new StudyServer(
    { name: "vanilla", version: "0.0.0" },
    {
      instructions: [
        db ? STUDY_INSTRUCTIONS : "",
        db && buildDir ? COURSE_INSTRUCTIONS : "",
        tutorInstructions({ study: Boolean(db), build: Boolean(db && buildDir) }),
      ]
        .filter(Boolean)
        .join(" "),
    },
  );
  if (db)
    registerStudyTool(
      server,
      db,
      learnerId ? httpCourse(store, learnerId, tutorLog) : store,
      tunables,
      learnerId ?? tutorLog.localLearner(),
      extras,
    );
  if (db && buildDir) registerCourseTool(server, db, buildDir, tunables);

  registerTutorTools(server, tutorLog, learnerId ?? tutorLog.localLearner());

  server.registerResource(
    "design-tokens",
    "vanilla://ui/tokens.css",
    { mimeType: "text/css", description: "Shared Vanilla styles with embedded fonts and grain." },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/css", text: inlineTokenCss() }] }),
  );

  // Reports what the server holds, to check the path from the chat to core and back.
  server.registerTool(
    "vanilla_status",
    {
      title: "Vanilla status",
      description:
        "Reports how many map items, queued questions and tunables the server holds for the student.",
      inputSchema: z.object({}),
    },
    async () => {
      const data = await loadOrCreate(store, learnerId ?? LOCAL_STUDENT_ID);
      const status = {
        items: data.map.items.length,
        edges: data.map.edges.length,
        queuedQuestions: data.queue.length,
        tunables: tunables.ids().length,
      };
      return {
        content: [
          // Keep the serialized result first for clients that read JSON from text.
          { type: "text", text: JSON.stringify(status) },
          { type: "text", text: statusSummary(status) },
        ],
        structuredContent: status,
      };
    },
  );

  return server;
}
