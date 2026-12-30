-- Set when the learner gave the time limit per mark (ADR-0169), to offer it
-- again. time_limit_minutes always holds the whole question's limit.
ALTER TABLE exam_questions ADD COLUMN minutes_per_mark REAL CHECK (minutes_per_mark > 0);
