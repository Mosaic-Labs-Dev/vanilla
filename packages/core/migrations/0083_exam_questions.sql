-- One multi-part, exam-style question a learner sits in one go (ADR-0169).
-- spec holds the whole question with its private rubric, answers one string per
-- part, and marks one marking result per part (null until marked). They are
-- JSON because they are only ever read and written whole.
-- submitted_at is set when the answers are handed in, finished_at once every
-- part is marked, withdrawn_at when the learner gives the question up.
-- time_limit_minutes is the learner's own choice; NULL means no limit.
-- Never edit this file once merged: add a new numbered migration instead.

CREATE TABLE exam_questions (
  id TEXT PRIMARY KEY,
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  course_digest TEXT NOT NULL,
  spec TEXT NOT NULL,
  answers TEXT NOT NULL,
  marks TEXT NOT NULL,
  time_limit_minutes REAL CHECK (time_limit_minutes > 0),
  started_at TEXT NOT NULL,
  submitted_at TEXT CHECK (submitted_at >= started_at),
  finished_at TEXT CHECK (finished_at >= submitted_at),
  withdrawn_at TEXT CHECK (withdrawn_at >= started_at),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (finished_at IS NULL OR submitted_at IS NOT NULL),
  CHECK (finished_at IS NULL OR withdrawn_at IS NULL)
) STRICT;

CREATE INDEX exam_questions_learner_course
  ON exam_questions (learner_id, course_digest, started_at);
-- One question is sat at a time.
CREATE UNIQUE INDEX open_exam_question ON exam_questions (learner_id, course_digest)
  WHERE finished_at IS NULL AND withdrawn_at IS NULL;
