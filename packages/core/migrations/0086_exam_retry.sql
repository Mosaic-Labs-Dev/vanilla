-- The learner's latest go at a finished question's answers (ADR-0169), as JSON:
-- { answers, marks }, one of each per part, like the columns of those names.
-- The answers handed in and their marks never change.
ALTER TABLE exam_questions ADD COLUMN retry TEXT CHECK (retry IS NULL OR finished_at IS NOT NULL);
