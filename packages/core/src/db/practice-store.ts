import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { markingResultSchema, type MarkingResult } from "../marking/result.js";
import type { IrtQuestion } from "../model/irt.js";
import type { ReviewEvidence } from "../model/review-grade.js";
import {
  reviewEvidenceOf,
  type StepEvidence,
  type StepEvidenceInput,
} from "../model/step-evidence.js";
import { QuestionSpec } from "../queue/types.js";
import { AttemptStore } from "./attempt-store.js";
import { utcNow, uuidv7 } from "./ids.js";

type ShortAnswer = Extract<QuestionSpec, { answerType: "text" }>;
type Pending = { token: string; spec: ShortAnswer; difficulty: number; placement?: true };
export type TurnKind = "import" | "placement";
/** What the app knows about a step that the marker cannot (ADR-0159). Absent: not known. */
export type StepSignals = Pick<
  StepEvidenceInput,
  "helped" | "helpOrigin" | "guessed" | "guessOrigin"
>;

/**
 * What is known about help for a turn. A lesson shown first is help, not
 * independent recall; a placement or imported turn is known to have had none.
 */
export function helpSignals(lessonShown: boolean): StepSignals {
  return lessonShown ? { helped: true, helpOrigin: "lesson" } : { helped: false };
}
/**
 * One Explain on a question (ADR-0160). `outcome` is absent while the question
 * still waits. `timeSpentMs` is null when it is not known, which is never the
 * same as a short time or as "not read".
 */
export interface ExplanationRecord {
  itemId: string;
  words: number;
  shownAt: Date;
  outcome?: "skipped" | "answered";
  movedOnAt: Date | null;
  timeSpentMs: number | null;
}
/** A question the learner has answered on a topic, and whether it earned full marks. */
export interface AskedQuestion {
  prompt: string;
  answeredInFull: boolean;
}
type Result = { answer: string; score: number; feedback: string; itemId: string };

export class PracticeConflict extends Error {}

// Stored evidence and any contest, left out when it says nothing, so an answer
// without evidence has none (ADR-0159).
function evidenceOf(
  row: Record<string, unknown>,
  contested: boolean,
): { evidence?: ReviewEvidence } {
  const step = row.verdict
    ? {
        verdict: row.verdict as StepEvidence["verdict"],
        helped: row.helped === null ? null : Boolean(row.helped),
        guessed: row.guessed === null ? null : Boolean(row.guessed),
        carriedFromRubricPartId: (row.carriedFrom as string | null) ?? null,
      }
    : undefined;
  const evidence = reviewEvidenceOf(step, contested);
  return Object.keys(evidence).length ? { evidence } : {};
}

type MarkedPart = MarkingResult["parts"][number];

// The part mark keeps its own columns. Retrieval evidence goes to its own table.
function markFields({ retrieval: _r, carriedFrom: _c, ...fields }: Omit<MarkedPart, "itemId">) {
  return fields;
}

// A single-step question has nothing to follow through from, so carriedFrom is
// dropped here. A marker that names a step to follow on one step is not stored.
function stepEvidenceOf(
  rubricPartId: string,
  part: Omit<MarkedPart, "itemId">,
  signals: StepSignals,
): StepEvidenceInput {
  return { rubricPartId, verdict: part.retrieval ?? "unknown", source: "marker", ...signals };
}

function checkedSpec(input: unknown, difficulty: number): ShortAnswer {
  const parsed = QuestionSpec.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.answerType !== "text" ||
    parsed.data.itemIds.length !== 1 ||
    !Number.isFinite(difficulty)
  ) {
    throw new Error("Expected a single-item free-text question with estimated difficulty");
  }
  return parsed.data;
}

// Pin the original criteria and prompt without duplicating them in the binding.
// QuestionSpec supplies a stable field order on both reads and writes.
function digest(spec: ShortAnswer, difficulty: number): string {
  return createHash("sha256")
    .update(JSON.stringify([spec, difficulty]))
    .digest("hex");
}

// Only the explicitly bound mark counts. A chat answer can share a question.
const completed = `FROM practice_questions p
  JOIN rubric_parts r ON r.learner_id = p.learner_id AND r.id = p.rubric_part_id
  JOIN answer_part_marks m ON m.learner_id = p.learner_id
    AND m.answer_id = p.answer_id AND m.rubric_part_id = r.id`;

export class PracticeStore {
  private readonly attempts: AttemptStore;

  constructor(
    private readonly db: DatabaseSync,
    private readonly learnerId: string,
    private readonly course: string,
  ) {
    this.attempts = new AttemptStore(db);
  }

  history(): {
    itemId: string;
    score: number;
    question: Omit<IrtQuestion, "difficulty"> & { difficulty: number | null };
    /**
     * The step's stored retrieval evidence and any contest (ADR-0159). An
     * answer stored before #244 has none: it reads as unknown, so its review
     * is deferred.
     */
    evidence?: ReviewEvidence;
    answeredAt: Date;
    /** Set when no lesson came before the answer: imported work or a placement question. */
    kind?: TurnKind;
  }[] {
    const rows = this.db
      .prepare(
        `SELECT r.item_id AS itemId, m.score, q.id, q.format, q.difficulty,
           COALESCE(p.answered_at, a.created_at) AS answeredAt, p.kind,
           e.retrieval_verdict AS verdict, e.helped, e.guessed,
           e.carried_from_rubric_part_id AS carriedFrom,
           EXISTS (SELECT 1 FROM contested_marks c
             WHERE c.learner_id = p.learner_id AND c.answer_id = p.answer_id) AS contested
         ${completed}
         JOIN questions q ON q.learner_id = p.learner_id AND q.id = p.question_id
         JOIN answers a ON a.learner_id = p.learner_id AND a.id = p.answer_id
         LEFT JOIN answer_step_evidence e ON e.learner_id = p.learner_id
           AND e.answer_id = p.answer_id AND e.rubric_part_id = r.id
         WHERE p.learner_id = ? AND p.course_digest = ?
         ORDER BY COALESCE(p.answered_at, a.created_at), p.position, r.item_id`,
      )
      .all(this.learnerId, this.course);
    return rows.map((row) => {
      const { itemId, score, id, format, difficulty, answeredAt, kind, contested } = row;
      if (
        typeof itemId !== "string" ||
        typeof score !== "number" ||
        typeof id !== "string" ||
        format !== "free-text" ||
        (difficulty !== null && (typeof difficulty !== "number" || !Number.isFinite(difficulty))) ||
        typeof answeredAt !== "string" ||
        Number.isNaN(Date.parse(answeredAt)) ||
        (kind !== null && kind !== "import" && kind !== "placement")
      ) {
        throw new Error("Invalid practice history");
      }
      return {
        itemId,
        score,
        question: { id, format, difficulty },
        ...evidenceOf(row, Boolean(contested)),
        answeredAt: new Date(answeredAt),
        ...(kind ? { kind } : {}),
      };
    });
  }

  /**
   * The answered questions on one topic, oldest first, so the next one can
   * differ from them (ADR-0168). The learner's answers are left out. A chat
   * brief is an instruction to the chat model, not a question the learner saw:
   * its criteria are the topic's passage itself, `passage`, so it is left out.
   */
  asked(itemId: string, passage: string): AskedQuestion[] {
    return this.db
      .prepare(
        `SELECT q.prompt, m.score
         ${completed}
         JOIN questions q ON q.learner_id = p.learner_id AND q.id = p.question_id
         JOIN answers a ON a.learner_id = p.learner_id AND a.id = p.answer_id
         WHERE p.learner_id = ? AND p.course_digest = ? AND r.item_id = ? AND r.criteria <> ?
         ORDER BY COALESCE(p.answered_at, a.created_at), p.position`,
      )
      .all(this.learnerId, this.course, itemId, passage)
      .map((row) => ({ prompt: row.prompt as string, answeredInFull: row.score === 1 }));
  }

  /** Server only. Rebuild the v1 spec (A12) in a single snapshot. */
  pending(): Pending | undefined {
    return this.current()?.pending;
  }

  private current() {
    const rows = this.db
      .prepare(
        `SELECT p.id AS token, p.session_id, p.question_id, p.rubric_part_id, p.spec_digest, p.kind,
           q.prompt, q.format, q.source, q.difficulty, r.id, r.item_id, r.marks, r.criteria
         FROM practice_questions p
         JOIN questions q ON q.learner_id = p.learner_id AND q.id = p.question_id
         JOIN rubric_parts r ON r.learner_id = p.learner_id AND r.question_id = q.id
         WHERE p.learner_id = ? AND p.course_digest = ? AND p.answer_id IS NULL`,
      )
      .all(this.learnerId, this.course);
    const row = rows[0];
    if (!row) return undefined;
    if (rows.length !== 1 || row.id !== row.rubric_part_id || row.source !== "generated") {
      throw new PracticeConflict("Practice rubric changed");
    }
    const difficulty = row.difficulty as number;
    const spec = checkedSpec(
      {
        version: 1,
        format: row.format,
        answerType: "text",
        prompt: row.prompt,
        itemIds: [row.item_id],
        rubric: [{ itemId: row.item_id, marks: row.marks, criteria: row.criteria }],
      },
      difficulty,
    );
    if (digest(spec, difficulty) !== row.spec_digest) {
      throw new PracticeConflict("Practice question changed");
    }
    return {
      pending: {
        token: row.token as string,
        spec,
        difficulty,
        ...(row.kind === "placement" ? { placement: true as const } : {}),
      },
      sessionId: row.session_id as string,
      questionId: row.question_id as string,
      rubricPartId: row.rubric_part_id as string,
    };
  }

  publish(
    input: ShortAnswer,
    difficulty: number,
    expectedCount: number,
    kind?: "placement",
  ): Pending {
    return this.write(() => {
      const progress = this.db
        .prepare(
          `SELECT COUNT(answer_id) AS count, COALESCE(MAX(position) + 1, 0) AS position
           FROM practice_questions WHERE learner_id = ? AND course_digest = ?`,
        )
        .get(this.learnerId, this.course)!;
      if (progress.count !== expectedCount) throw new PracticeConflict("Practice history changed");
      const existing = this.pending();
      if (existing) return existing;

      const spec = checkedSpec(input, difficulty);
      const sessionId = this.attempts.startSession(this.learnerId);
      const questionId = this.attempts.addGeneratedQuestion(this.learnerId, { spec, difficulty });
      const [part] = this.attempts.rubricParts(this.learnerId, questionId);
      const token = uuidv7();
      const now = utcNow();
      this.db
        .prepare(
          `INSERT INTO practice_questions
             (id, learner_id, course_digest, position, session_id, question_id,
              rubric_part_id, spec_digest, kind, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          token,
          this.learnerId,
          this.course,
          progress.position!,
          sessionId,
          questionId,
          part!.id,
          digest(spec, difficulty),
          kind ?? null,
          now,
          now,
        );
      // SQLite text round trips can change malformed Unicode. Roll back before
      // leaving an unreadable pending turn in the learner's course.
      const stored = this.pending();
      if (!stored || stored.token !== token) throw new PracticeConflict();
      return stored;
    });
  }

  /**
   * Stores an answer given before, outside the app, as a completed turn
   * (ADR-0145). It replays in date order with every other answer and leaves
   * any pending turn as it is.
   */
  record(
    input: ShortAnswer,
    difficulty: number,
    answer: string,
    mark: MarkingResult,
    answeredAt: Date,
  ): void {
    this.write(() => {
      const spec = checkedSpec(input, difficulty);
      const parsed = markingResultSchema(spec).safeParse(mark);
      if (!parsed.success) throw new Error("Invalid practice mark");
      if (typeof answer !== "string" || !answer.trim() || Number.isNaN(answeredAt.getTime())) {
        throw new Error("Invalid practice response");
      }
      const sessionId = this.attempts.startSession(this.learnerId);
      const questionId = this.attempts.addGeneratedQuestion(this.learnerId, { spec, difficulty });
      const [rubricPart] = this.attempts.rubricParts(this.learnerId, questionId);
      const { itemId: _itemId, ...part } = parsed.data.parts[0]!;
      // Response time is unknown for work done elsewhere, so it stays null.
      const answerId = this.attempts.addAttempt(this.learnerId, {
        sessionId,
        questionId,
        response: answer,
        marks: part.score * spec.rubric[0]!.marks,
        markingConfidence: part.markingConfidence,
        partMarks: [{ rubricPartId: rubricPart!.id, ...markFields(part) }],
        stepEvidence: [stepEvidenceOf(rubricPart!.id, part, helpSignals(false))],
      });
      this.attempts.endSession(this.learnerId, sessionId);
      const { position } = this.db
        .prepare(
          `SELECT COALESCE(MAX(position) + 1, 0) AS position
           FROM practice_questions WHERE learner_id = ? AND course_digest = ?`,
        )
        .get(this.learnerId, this.course)!;
      const now = utcNow();
      this.db
        .prepare(
          `INSERT INTO practice_questions
             (id, learner_id, course_digest, position, session_id, question_id,
              rubric_part_id, spec_digest, answer_id, answered_at, kind, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?)`,
        )
        .run(
          uuidv7(),
          this.learnerId,
          this.course,
          position!,
          sessionId,
          questionId,
          rubricPart!.id,
          digest(spec, difficulty),
          answerId,
          answeredAt.toISOString(),
          now,
          now,
        );
    });
  }

  /**
   * Records that the learner asked to have the waiting question's topic
   * explained (ADR-0160). The first call counts: asking again keeps the first
   * shown-at time. Not for a placement question, which teaches nothing yet.
   */
  explain(token: string, now: Date, words: number): { itemId: string; shownAt: Date } {
    return this.write(() => {
      const current = this.current();
      if (!current || current.pending.token !== token) throw new PracticeConflict();
      if (current.pending.placement)
        throw new PracticeConflict("A placement check teaches nothing");
      if (!Number.isInteger(words) || words < 0) throw new PracticeConflict();
      const itemId = current.pending.spec.itemIds[0]!;
      const stamp = now.toISOString();
      this.db
        .prepare(
          `INSERT INTO question_explanations
             (id, learner_id, course_digest, question_id, item_id, word_count, shown_at,
              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (learner_id, question_id) DO NOTHING`,
        )
        .run(
          uuidv7(),
          this.learnerId,
          this.course,
          current.questionId,
          itemId,
          words,
          stamp,
          utcNow(),
          utcNow(),
        );
      const row = this.db
        .prepare(
          "SELECT shown_at FROM question_explanations WHERE learner_id = ? AND question_id = ?",
        )
        .get(this.learnerId, current.questionId)!;
      return { itemId, shownAt: new Date(row.shown_at as string) };
    });
  }

  /** Whether the waiting question has been explained. */
  explained(token: string): boolean {
    const current = this.current();
    if (!current || current.pending.token !== token) return false;
    return Boolean(
      this.db
        .prepare("SELECT 1 FROM question_explanations WHERE learner_id = ? AND question_id = ?")
        .get(this.learnerId, current.questionId),
    );
  }

  /** Every Explain of this learner's questions in this course, oldest first. */
  explanations(): ExplanationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT e.item_id, e.word_count, e.shown_at, e.moved_on_at, e.outcome
         FROM question_explanations e
         WHERE e.learner_id = ? AND e.course_digest = ?
         ORDER BY e.shown_at, e.id`,
      )
      .all(this.learnerId, this.course);
    return rows.map((row) => {
      const shownAt = new Date(row.shown_at as string);
      const movedOnAt = row.moved_on_at === null ? null : new Date(row.moved_on_at as string);
      return {
        itemId: row.item_id as string,
        words: row.word_count as number,
        shownAt,
        ...(row.outcome ? { outcome: row.outcome as "skipped" | "answered" } : {}),
        movedOnAt,
        timeSpentMs: movedOnAt ? movedOnAt.getTime() - shownAt.getTime() : null,
      };
    });
  }

  /**
   * Withdraws the pending turn without an answer. Its question and session
   * rows stay as the record that it was shown; nothing is marked. If the
   * question had been explained, the explanation is closed as a skip, with
   * the time the learner moved on, or none where that time is not known.
   */
  skip(token: string, movedOnAt?: Date): void {
    this.write(() => {
      const row = this.db
        .prepare(
          `SELECT question_id FROM practice_questions
           WHERE learner_id = ? AND course_digest = ? AND id = ? AND answer_id IS NULL`,
        )
        .get(this.learnerId, this.course, token);
      if (row) {
        this.db
          .prepare(
            `UPDATE question_explanations SET outcome = 'skipped', moved_on_at = MAX(?, shown_at), updated_at = ?
             WHERE learner_id = ? AND question_id = ? AND outcome IS NULL`,
          )
          .run(
            movedOnAt?.toISOString() ?? null,
            utcNow(),
            this.learnerId,
            row.question_id as string,
          );
      }
      this.db
        .prepare(
          `DELETE FROM practice_questions
           WHERE learner_id = ? AND course_digest = ? AND id = ? AND answer_id IS NULL`,
        )
        .run(this.learnerId, this.course, token);
    });
  }

  /** When a pending or answered turn was published, as UTC. */
  publishedAt(token: string): Date | undefined {
    const row = this.db
      .prepare(
        "SELECT created_at FROM practice_questions WHERE learner_id = ? AND course_digest = ? AND id = ?",
      )
      .get(this.learnerId, this.course, token);
    return typeof row?.created_at === "string" ? new Date(row.created_at) : undefined;
  }

  result(token: string): Result | undefined {
    const row = this.db
      .prepare(
        `SELECT a.response AS answer, m.score, m.feedback, r.item_id AS itemId
         ${completed}
         JOIN answers a ON a.learner_id = p.learner_id AND a.id = p.answer_id
         WHERE p.learner_id = ? AND p.course_digest = ? AND p.id = ?`,
      )
      .get(this.learnerId, this.course, token) as Result | undefined;
    return row && { ...row };
  }

  /**
   * Record the time on feedback for an answered practice question (B18). The
   * first value counts. Throws when the question has no answer.
   */
  feedbackTime(token: string, feedbackTimeMs: number): boolean {
    const row = this.db
      .prepare(
        `SELECT answer_id FROM practice_questions
         WHERE learner_id = ? AND course_digest = ? AND id = ? AND answer_id IS NOT NULL`,
      )
      .get(this.learnerId, this.course, token) as { answer_id: string } | undefined;
    if (!row) throw new PracticeConflict("No answered practice question");
    return this.attempts.setFeedbackTime(this.learnerId, row.answer_id, feedbackTimeMs);
  }

  save(
    token: string,
    answer: string,
    responseTimeMs: number | null,
    mark: MarkingResult,
    signals: StepSignals,
  ): Result {
    return this.write(() => {
      const saved = this.result(token);
      if (saved) {
        if (saved.answer !== answer) throw new PracticeConflict("Answer already submitted");
        return saved;
      }
      const current = this.current();
      if (!current || current.pending.token !== token) {
        throw new PracticeConflict("No matching practice question");
      }
      const {
        sessionId,
        questionId,
        rubricPartId,
        pending: { spec },
      } = current;
      const parsed = markingResultSchema(spec).safeParse(mark);
      if (!parsed.success) throw new Error("Invalid practice mark");
      // An explanation first is a lesson first: the answer is helped (ADR-0160).
      const explained = Boolean(
        this.db
          .prepare("SELECT 1 FROM question_explanations WHERE learner_id = ? AND question_id = ?")
          .get(this.learnerId, questionId),
      );
      const known = explained ? helpSignals(true) : signals;
      if (
        typeof answer !== "string" ||
        !answer.trim() ||
        (responseTimeMs !== null && !(Number.isFinite(responseTimeMs) && responseTimeMs >= 0))
      ) {
        throw new Error("Invalid practice response");
      }

      // A11 stores awarded points on the answer and the earned share on its part.
      const { itemId, ...part } = parsed.data.parts[0]!;
      const answerId = this.attempts.addAttempt(this.learnerId, {
        sessionId,
        questionId,
        response: answer,
        ...(responseTimeMs === null ? {} : { responseTimeMs }),
        marks: part.score * spec.rubric[0]!.marks,
        markingConfidence: part.markingConfidence,
        partMarks: [{ rubricPartId, ...markFields(part) }],
        stepEvidence: [stepEvidenceOf(rubricPartId, part, known)],
      });
      const linked = this.db
        .prepare(
          `UPDATE practice_questions SET answer_id = ?, updated_at = ?
           WHERE learner_id = ? AND course_digest = ? AND id = ? AND answer_id IS NULL`,
        )
        .run(answerId, utcNow(), this.learnerId, this.course, token);
      if (!linked.changes) throw new PracticeConflict("Practice question already answered");
      // The time on the explanation is not known here: the learner answered
      // from it, so the time includes writing the answer.
      this.db
        .prepare(
          `UPDATE question_explanations SET outcome = 'answered', answer_id = ?, updated_at = ?
           WHERE learner_id = ? AND question_id = ? AND outcome IS NULL`,
        )
        .run(answerId, utcNow(), this.learnerId, questionId);
      this.attempts.endSession(this.learnerId, sessionId);
      const result = this.result(token);
      if (
        !result ||
        result.answer !== answer ||
        result.feedback !== part.feedback ||
        result.itemId !== itemId
      )
        throw new Error("Invalid stored practice response");
      return result;
    });
  }

  // Reserve the writer before checking for races. No model call holds a lock.
  private write<T>(work: () => T): T {
    const nested = this.db.isTransaction;
    this.db.exec(nested ? "SAVEPOINT practice" : "BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec(nested ? "RELEASE practice" : "COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec(nested ? "ROLLBACK TO practice; RELEASE practice" : "ROLLBACK");
      }
      throw error;
    }
  }
}
