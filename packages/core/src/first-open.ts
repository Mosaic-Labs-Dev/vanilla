// Saving the answers of the first-open screen (#122, ADR-0033, ADR-0045).
// Both are optional. A skipped exam date stays absent; a skipped richness
// falls back to the default and is marked as a fallback.

import type { DatabaseSync } from "node:sqlite";
import { utcNow } from "./db/ids.js";
import {
  LessonPreferences,
  type LessonPreference,
  type LessonRichness,
} from "./db/lesson-preferences.js";
import type { Store } from "./store/store.js";

export interface FirstOpenAnswers {
  /** ISO date (YYYY-MM-DD), or undefined if skipped. */
  examDate?: string | undefined;
  /** The learner's choice, or undefined if skipped. */
  richness?: LessonRichness | undefined;
}

export function isIsoDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
    new Date(value).toISOString().startsWith(value)
  );
}

/**
 * Saves the answers for one learner and returns the lesson preference now in
 * force. `record` names the course record that also keeps the exam date; it is
 * the learner's ID unless the host keeps records under another name.
 */
export async function saveFirstOpen(
  store: Store,
  db: DatabaseSync,
  learnerId: string,
  answers: FirstOpenAnswers,
  record = learnerId,
): Promise<LessonPreference> {
  if (answers.examDate !== undefined && !isIsoDate(answers.examDate))
    throw new Error("Expected the exam date as YYYY-MM-DD");
  const preferences = new LessonPreferences(db);
  // Make sure the learner row exists before the preference refers to it.
  const now = utcNow();
  db.prepare("INSERT OR IGNORE INTO learners (id, created_at, updated_at) VALUES (?, ?, ?)").run(
    learnerId,
    now,
    now,
  );
  if (answers.richness) preferences.choose(learnerId, answers.richness);
  const saved = answers.richness
    ? { richness: answers.richness, source: "chosen" as const }
    : preferences.skip(learnerId);
  if (answers.examDate !== undefined) {
    preferences.setExamDate(learnerId, answers.examDate);
    // Also keep it on the learner record, once the course has made one.
    const data = await store.load(record);
    if (data)
      await store.save({ ...data, learner: { ...data.learner, examDate: answers.examDate } });
  }
  return saved;
}
