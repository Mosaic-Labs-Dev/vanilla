// The exams saved for a course, read the same way by chat study and marked
// practice, so both plan towards the same date (ADR-0056, ADR-0168).

import type { DatabaseSync } from "node:sqlite";
import { examTerms } from "./selector/exams.js";
import type { ExamTerm } from "./selector/score.js";
import type { Tunables } from "./tunables/tunables.js";

/** One exam the course counts towards (ADR-0056). */
export interface CourseExam {
  /** The learner's name for it; null for a date saved without a name. */
  name: string | null;
  /** YYYY-MM-DD */
  date: string;
  /** How much it counts; null uses the default (C45). */
  importance: number | null;
}

/** An exam's date as the selector reads it: 09:00 UTC on the day. */
function examDay(date: string): Date {
  return new Date(`${date}T09:00:00Z`);
}

/**
 * The course's exams: the unnamed date, if there is one, then the named ones.
 * The latest saved row counts. `fallback` is the date in the learner record,
 * used when none is saved for the course.
 */
export function courseExams(
  db: DatabaseSync,
  learner: string,
  digest: string,
  fallback?: string,
): { examDate?: string; exams: CourseExam[] } {
  const row = db
    .prepare(
      `SELECT exam_date FROM exam_dates WHERE learner_id = ? AND course_digest = ?
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .get(learner, digest);
  const examDate = typeof row?.exam_date === "string" ? row.exam_date : fallback;
  // Named exams: the latest row per name counts (migration 0074).
  const named = new Map<string, CourseExam>();
  for (const r of db
    .prepare(
      `SELECT name, exam_date, importance FROM course_exams
       WHERE learner_id = ? AND course_digest = ? ORDER BY created_at, id`,
    )
    .all(learner, digest)) {
    const name = String(r.name);
    named.set(name, {
      name,
      date: String(r.exam_date),
      importance: typeof r.importance === "number" ? r.importance : null,
    });
  }
  return {
    ...(examDate ? { examDate } : {}),
    exams: [
      ...(examDate ? [{ name: null, date: examDate, importance: null }] : []),
      ...named.values(),
    ],
  };
}

/**
 * The selector's exam inputs. One exam keeps the single exam date; with
 * several, each is scored with its importance (ADR-0056) and the nearest
 * upcoming one is the date the stop rule reads.
 */
export function examInputs(
  exams: readonly CourseExam[],
  now: Date,
  tunables: Tunables,
): { examDate?: Date; exams?: ExamTerm[] } {
  if (exams.length === 0) return {};
  if (exams.length === 1) return { examDate: examDay(exams[0]!.date) };
  const terms = examTerms(
    exams.map((e) => ({
      date: examDay(e.date),
      ...(e.importance === null ? {} : { importance: e.importance }),
    })),
    tunables,
  );
  const upcoming = terms
    .map((t) => t.date)
    .filter((d) => d.getTime() > now.getTime())
    .sort((a, b) => a.getTime() - b.getTime());
  return { ...(upcoming[0] ? { examDate: upcoming[0] } : {}), exams: terms };
}
