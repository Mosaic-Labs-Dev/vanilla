// Exam questions a learner sits (ADR-0169, migration 0083). One is open at a time.

import type { DatabaseSync } from "node:sqlite";
import type { MarkingResult } from "../marking/result.js";
import { ExamSpec } from "../questions/exam-question.js";
import { utcNow, uuidv7 } from "./ids.js";
import { PracticeConflict } from "./practice-store.js";

/** One answer and one marking result per part. */
export interface ExamAttempt {
  /** As typed. Blank when the learner left it out. */
  answers: string[];
  /** Null until marked, and for a part left blank. */
  marks: (MarkingResult | null)[];
}

export interface StoredExam extends ExamAttempt {
  id: string;
  spec: ExamSpec;
  /** The latest go at changing the answers, once the question is finished. */
  retry: ExamAttempt | null;
  timeLimitMinutes: number | null;
  /** Set when the learner gave the limit per mark. */
  minutesPerMark: number | null;
  startedAt: Date;
  submittedAt: Date | null;
  finishedAt: Date | null;
}

const OPEN = "finished_at IS NULL AND withdrawn_at IS NULL";
const date = (value: unknown) => (typeof value === "string" ? new Date(value) : null);

export class ExamStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly learnerId: string,
    private readonly course: string,
  ) {}

  private rows(where: string): StoredExam[] {
    return this.db
      .prepare(
        `SELECT * FROM exam_questions WHERE learner_id = ? AND course_digest = ? AND ${where}
         ORDER BY started_at, id`,
      )
      .all(this.learnerId, this.course)
      .map((row) => ({
        id: row.id as string,
        spec: ExamSpec.parse(JSON.parse(row.spec as string)),
        answers: JSON.parse(row.answers as string) as string[],
        marks: JSON.parse(row.marks as string) as (MarkingResult | null)[],
        retry: row.retry === null ? null : (JSON.parse(row.retry as string) as ExamAttempt),
        timeLimitMinutes: row.time_limit_minutes as number | null,
        minutesPerMark: row.minutes_per_mark as number | null,
        startedAt: new Date(row.started_at as string),
        submittedAt: date(row.submitted_at),
        finishedAt: date(row.finished_at),
      }));
  }

  /** The question being sat, or handed in and not fully marked. */
  open(): StoredExam | undefined {
    return this.rows(OPEN)[0];
  }

  finished(id: string): StoredExam | undefined {
    return this.rows("finished_at IS NOT NULL").find((exam) => exam.id === id);
  }

  /** Every question set on this course, oldest first, including any given up. */
  all(): StoredExam[] {
    return this.rows("TRUE");
  }

  start(
    spec: ExamSpec,
    limit: Pick<StoredExam, "timeLimitMinutes" | "minutesPerMark">,
    now: Date,
  ): StoredExam {
    const stamp = now.toISOString();
    const blank = spec.parts.map(() => "");
    this.db
      .prepare(
        `INSERT INTO exam_questions (id, learner_id, course_digest, spec, answers, marks,
           time_limit_minutes, minutes_per_mark, started_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        uuidv7(),
        this.learnerId,
        this.course,
        JSON.stringify(spec),
        JSON.stringify(blank),
        JSON.stringify(spec.parts.map(() => null)),
        limit.timeLimitMinutes,
        limit.minutesPerMark,
        stamp,
        stamp,
        stamp,
      );
    return this.open()!;
  }

  /** Changes the open question `id`. Refused when it is no longer the open one. */
  private update(id: string, set: string, values: string[], where = "TRUE"): void {
    const { changes } = this.db
      .prepare(
        `UPDATE exam_questions SET ${set}, updated_at = ?
         WHERE learner_id = ? AND course_digest = ? AND id = ? AND ${OPEN} AND ${where}`,
      )
      .run(...values, utcNow(), this.learnerId, this.course, id);
    if (changes !== 1) throw new PracticeConflict("The exam question changed");
  }

  saveAnswers(id: string, answers: readonly string[]): void {
    this.update(id, "answers = ?", [JSON.stringify(answers)], "submitted_at IS NULL");
  }

  submit(id: string, now: Date): void {
    this.update(id, "submitted_at = ?", [now.toISOString()], "submitted_at IS NULL");
  }

  saveMarks(id: string, marks: readonly (MarkingResult | null)[]): void {
    this.update(id, "marks = ?", [JSON.stringify(marks)], "submitted_at IS NOT NULL");
  }

  finish(id: string, now: Date): void {
    this.update(id, "finished_at = ?", [now.toISOString()], "submitted_at IS NOT NULL");
  }

  saveRetry(id: string, retry: ExamAttempt): void {
    const { changes } = this.db
      .prepare(
        `UPDATE exam_questions SET retry = ?, updated_at = ?
         WHERE learner_id = ? AND course_digest = ? AND id = ? AND finished_at IS NOT NULL`,
      )
      .run(JSON.stringify(retry), utcNow(), this.learnerId, this.course, id);
    if (changes !== 1) throw new PracticeConflict("The exam question changed");
  }

  withdraw(id: string, now: Date): void {
    this.update(id, "withdrawn_at = ?", [now.toISOString()]);
  }
}
