// Builds a course in a chat host, where the server cannot call the model
// (ADR-0125, ADR-0144). Each pass reruns the whole extraction against the
// replies gathered so far. The first request without a reply stops the pass
// and is handed to the chat model; its reply is stored and the next pass goes
// further. Prompts are deterministic, so earlier replies are found again.

import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { utcNow, uuidv7 } from "../db/ids.js";
import { LlmOutputError } from "../llm/json.js";
import type { LlmClient, LlmRequest } from "../llm/llm.js";
import { emptyMap } from "../map/types.js";
import type { Tunables } from "../tunables/tunables.js";
import type { UploadedDocument } from "./document.js";
import {
  CourseInputError,
  CourseValidationError,
  extractMap,
  type ExtractedCourse,
} from "./extract.js";
import { isLectureItemsRequest } from "./lecture-items.js";

/** A model request the chat model should answer. */
export interface PendingRequest {
  id: string;
  request: LlmRequest;
  /** Set when the last reply to this request failed its checks: what to correct. */
  problems?: string[];
}

export type BuildPass =
  | { status: "needs-model"; pending: PendingRequest[]; answered: number }
  | { status: "built"; items: number; edges: number };

class NeedsModel extends Error {}

/** Prefix of the note kept for a request that was asked again. Real ids are hex. */
const REJECTED = "rejected:";

export function requestId(request: LlmRequest): string {
  return createHash("sha256").update(JSON.stringify(request)).digest("hex").slice(0, 32);
}

/** Replies stored per learner, keyed by request. */
export class CourseBuildReplies {
  constructor(
    private readonly db: DatabaseSync,
    private readonly learnerId: string,
  ) {}

  get(id: string): string | undefined {
    const row = this.db
      .prepare("SELECT reply FROM course_build_replies WHERE learner_id = ? AND request_hash = ?")
      .get(this.learnerId, id);
    return typeof row?.reply === "string" ? row.reply : undefined;
  }

  /** Saves a reply. A request answered before keeps its first reply. */
  put(id: string, reply: string): void {
    const now = utcNow();
    this.db
      .prepare(
        `INSERT INTO course_build_replies (id, learner_id, request_hash, reply, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (learner_id, request_hash) DO NOTHING`,
      )
      .run(uuidv7(), this.learnerId, id, reply, now, now);
  }

  /** Forgets replies, so their requests are asked again. */
  forget(ids: string[]): void {
    const remove = this.db.prepare(
      "DELETE FROM course_build_replies WHERE learner_id = ? AND request_hash = ?",
    );
    for (const id of ids) remove.run(this.learnerId, id);
  }

  /** Remembers that a request was asked again after its reply failed its checks. */
  markRejected(id: string): void {
    this.put(`${REJECTED}${id}`, "rejected");
  }

  wasRejected(id: string): boolean {
    return this.get(`${REJECTED}${id}`) !== undefined;
  }

  clearRejected(ids: string[]): void {
    this.forget(ids.map((id) => `${REJECTED}${id}`));
  }

  count(): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM course_build_replies WHERE learner_id = ? AND request_hash NOT LIKE ? AND request_hash NOT LIKE 'draft:%'",
      )
      .get(this.learnerId, `${REJECTED}%`);
    return Number(row?.n ?? 0);
  }
}

/**
 * Runs one pass. Returns the requests still waiting for the chat model, at
 * most `limit`, or saves the course through `save` when every step is done.
 * File choices and an inferred syllabus are accepted as proposed.
 */
export async function buildCoursePass(
  documents: UploadedDocument[],
  replies: CourseBuildReplies,
  save: (course: ExtractedCourse) => Promise<void>,
  options: { tunables?: Tunables; limit?: number } = {},
  retried = false,
  corrections = new Map<string, string[]>(),
): Promise<BuildPass> {
  const pending = new Map<string, PendingRequest>();
  const served: { id: string; request: LlmRequest }[] = [];
  const llm: LlmClient = {
    async complete(request) {
      const id = requestId(request);
      const reply = replies.get(id);
      if (reply !== undefined) {
        served.push({ id, request });
        return { text: reply };
      }
      const problems = corrections.get(id);
      pending.set(id, { id, request, ...(problems ? { problems } : {}) });
      throw new NeedsModel();
    },
  };
  try {
    const map = await extractMap(llm, documents, emptyMap(), {
      embedder: null,
      ...(options.tunables ? { tunables: options.tunables } : {}),
      confirmFiles: async (choices) => choices,
      confirmInferred: async () => true,
      save,
    });
    return { status: "built", items: map.items.length, edges: map.edges.length };
  } catch (error) {
    if (!pending.size && error instanceof LlmOutputError && !retried) {
      // Both tries of one request were unusable. Forget them and ask again.
      replies.forget(served.slice(-2).map((s) => s.id));
      return buildCoursePass(documents, replies, save, options, true);
    }
    if (!pending.size && error instanceof CourseValidationError && error.fileName) {
      // A saved reply failed its own checks. Lectures run in parallel, so find
      // its requests by lecture rather than by order.
      const fileName = error.fileName;
      const culprits = served
        .filter((s) => isLectureItemsRequest(s.request, fileName))
        .map((s) => s.id);
      if (culprits.length && !retried) {
        if (culprits.some((id) => replies.wasRejected(id))) {
          // Asked again once already and still wrong. Reset so a fresh attempt is possible.
          replies.forget(culprits);
          replies.clearRejected(culprits);
          throw new CourseInputError(
            `The model's reply for ${fileName} failed the source check again after it was asked to correct it. ` +
              "Its saved replies were cleared. Call build_course again to start that file over, " +
              "and copy passages exactly from the lecture text.",
          );
        }
        for (const id of culprits) replies.markRejected(id);
        replies.forget(culprits);
        for (const id of culprits) corrections.set(id, error.details);
        return buildCoursePass(documents, replies, save, options, true, corrections);
      }
    }
    if (!pending.size) throw error;
    // Let requests started in parallel with the first one register too.
    await new Promise((resolve) => setTimeout(resolve, 0));
    return {
      status: "needs-model",
      pending: [...pending.values()].slice(0, options.limit ?? 3),
      answered: replies.count(),
    };
  }
}
