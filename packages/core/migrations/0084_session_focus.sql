-- Focus carried through a study session, and when the learner was last seen, so
-- work adds up across questions and time away counts as rest (ADR-0170).
ALTER TABLE chat_study_sessions ADD COLUMN focus REAL NOT NULL DEFAULT 1
  CHECK (focus BETWEEN 0 AND 1);
ALTER TABLE chat_study_sessions ADD COLUMN seen_at TEXT;
