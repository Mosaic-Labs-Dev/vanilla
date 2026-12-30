// Exam question mode (ADR-0169): one original question in several parts, with
// the marks laid out as in the course's own papers, sat in one go and marked
// part by part. Each topic an answered part tests then counts as one answer,
// like any other unaided answer, in marked practice and progress.

import type { DatabaseSync } from "node:sqlite";
import { ExamStore, type StoredExam } from "./db/exam-store.js";
import { MapStore } from "./db/map-store.js";
import { PracticeConflict, PracticeStore } from "./db/practice-store.js";
import { TutorLog } from "./db/tutor-log.js";
import type { LlmClient } from "./llm/llm.js";
import type { Item } from "./map/types.js";
import { markFreeText } from "./marking/free-text.js";
import type { MarkingResult } from "./marking/result.js";
import { practiceSnapshot } from "./practice.js";
import {
  examLayouts,
  examText,
  examTopics,
  generateExamQuestion,
  partLabel,
  type ExamSpec,
} from "./questions/exam-question.js";
import { containsMarkingField } from "./queue/visible.js";
import { practiceCourse } from "./selector/practice-pick.js";
import { DEFAULT_COURSE } from "./store/course-name.js";
import type { StudentData } from "./store/store.js";
import { ChatStopRule } from "./chat-stop.js";
import type { Tunables } from "./tunables/tunables.js";

/** A question being sat. It never carries the rubric. */
export interface ExamSitting {
  token: string;
  stem: string;
  parts: { label: string; marks: number; prompt: string; answer: string }[];
  marks: number;
  elapsedMs: number;
  timeLimitMinutes: number | null;
  /** Handed in, with at least one part still to mark after a failed call. */
  handedIn: boolean;
}

export interface ExamResult {
  stem: string;
  awarded: number;
  marks: number;
  minutes: number;
  timeLimitMinutes: number | null;
  parts: {
    label: string;
    prompt: string;
    answer: string;
    awarded: number;
    marks: number;
    /** What each topic's marks were for. Shown only once everything is marked. */
    topics: {
      topic: string;
      awarded: number;
      marks: number;
      criteria: string;
      /** Null for a part left blank. */
      feedback: string | null;
    }[];
  }[];
}

/** Minutes for the whole question or for each mark, or no limit. */
export type TimeLimit = number | { perMark: number } | null;

/** One finished question, for the list of earlier results. */
export interface ExamScore {
  finishedAt: string;
  awarded: number;
  marks: number;
  minutes: number;
}

export interface ExamOverview {
  /** False when no past paper gives a mark layout. */
  available: boolean;
  sitting: ExamSitting | null;
  /** The time limit chosen last, as it was given, to offer again. */
  timeLimit: TimeLimit;
  earlier: ExamScore[];
}

type Sourced = Item & Required<Pick<Item, "source" | "sourceQuote">>;
// The same topics marked practice can ask about, which reads these answers too.
const sourced = (item: Item): item is Sourced =>
  Boolean(
    item.id.trim() &&
    item.label.trim() &&
    item.source?.fileName.trim() &&
    item.source.pages.length &&
    item.sourceQuote?.trim() &&
    !containsMarkingField(item.sourceQuote),
  );

const total = (parts: readonly { marks: number }[]) => parts.reduce((n, p) => n + p.marks, 0);
const share = (mark: MarkingResult | null, itemId: string) =>
  mark?.parts.find((p) => p.itemId === itemId)?.score ?? 0;
const awardedFor = (exam: StoredExam, part: number) =>
  exam.spec.parts[part]!.rubric.reduce(
    (n, r) => n + r.marks * share(exam.marks[part]!, r.itemId),
    0,
  );
const minutesTaken = (exam: StoredExam) =>
  (exam.submittedAt!.getTime() - exam.startedAt.getTime()) / 60_000;

function sitting(exam: StoredExam, now: Date): ExamSitting {
  return {
    token: exam.id,
    stem: exam.spec.stem,
    parts: exam.spec.parts.map(({ marks, prompt }, i) => ({
      label: partLabel(i),
      marks,
      prompt,
      answer: exam.answers[i]!,
    })),
    marks: total(exam.spec.parts),
    elapsedMs: Math.max(0, (exam.submittedAt ?? now).getTime() - exam.startedAt.getTime()),
    timeLimitMinutes: exam.timeLimitMinutes,
    handedIn: exam.submittedAt !== null,
  };
}

function score(exam: StoredExam) {
  return {
    awarded: exam.spec.parts.reduce((n, _, i) => n + awardedFor(exam, i), 0),
    marks: total(exam.spec.parts),
    minutes: minutesTaken(exam),
  };
}

function resultOf(exam: StoredExam, items: readonly Item[]): ExamResult {
  const label = new Map(items.map((i) => [i.id, i.label]));
  return {
    ...score(exam),
    stem: exam.spec.stem,
    timeLimitMinutes: exam.timeLimitMinutes,
    parts: exam.spec.parts.map((part, i) => ({
      label: partLabel(i),
      prompt: part.prompt,
      answer: exam.answers[i]!,
      awarded: awardedFor(exam, i),
      marks: part.marks,
      topics: part.rubric.map(({ itemId, marks, criteria }) => ({
        topic: label.get(itemId) ?? "",
        marks,
        awarded: marks * share(exam.marks[i]!, itemId),
        criteria,
        feedback: exam.marks[i]?.parts.find((p) => p.itemId === itemId)?.feedback ?? null,
      })),
    })),
  };
}

/** Marks one part, with the earlier parts beside it because it may build on them. */
async function markPart(llm: LlmClient, spec: ExamSpec, answers: readonly string[], index: number) {
  const part = spec.parts[index]!;
  const shown = examText({ ...spec, parts: spec.parts.slice(0, index + 1) });
  const earlier = answers
    .slice(0, index)
    .flatMap((a, i) => (a.trim() ? [`${partLabel(i)} ${a}`] : []));
  const marked = await markFreeText(
    llm,
    {
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt: `${shown}\n\nMark part ${partLabel(index)} only.`,
      itemIds: part.rubric.map((_, i) => `target${i + 1}`),
      rubric: part.rubric.map((r, i) => ({ ...r, itemId: `target${i + 1}` })),
    },
    earlier.length
      ? `Answers to earlier parts, for reference only:\n${earlier.join("\n\n")}\n\n` +
          `Answer to part ${partLabel(index)}, the one to mark:\n${answers[index]}`
      : answers[index]!,
  );
  return {
    parts: marked.parts.map(({ carriedFrom: _, ...mark }) => ({
      ...mark,
      itemId: part.rubric[Number(mark.itemId.slice("target".length)) - 1]!.itemId,
    })),
  } as MarkingResult;
}

/**
 * One turn per topic, from the parts the learner answered: a blank part says
 * nothing about a topic, so it costs marks and leaves the estimates alone. A
 * topic tested in several parts counts once, by its share of their marks.
 */
function topicTurns(exam: StoredExam) {
  const byItem = new Map<string, number[]>();
  exam.spec.parts.forEach((part, i) => {
    if (!exam.marks[i]) return;
    for (const { itemId } of part.rubric) byItem.set(itemId, [...(byItem.get(itemId) ?? []), i]);
  });
  return [...byItem].map(([itemId, indexes]) => {
    const steps = indexes.map((i) => ({
      part: exam.spec.parts[i]!,
      rubric: exam.spec.parts[i]!.rubric.find((r) => r.itemId === itemId)!,
      mark: exam.marks[i]!.parts.find((p) => p.itemId === itemId)!,
      answer: exam.answers[i]!,
      label: partLabel(i),
    }));
    const marks = total(steps.map((s) => s.rubric));
    const verdicts = new Set(steps.map((s) => s.mark.retrieval ?? "unknown"));
    const weighted = (value: (step: (typeof steps)[number]) => number) =>
      steps.reduce((n, s) => n + value(s) * s.rubric.marks, 0) / marks;
    return {
      spec: {
        version: 1 as const,
        format: "free-text" as const,
        answerType: "text" as const,
        prompt: [exam.spec.stem, ...steps.map((s) => `${s.label} ${s.part.prompt}`)].join("\n\n"),
        itemIds: [itemId],
        rubric: [{ itemId, marks, criteria: steps.map((s) => s.rubric.criteria).join("\n\n") }],
      },
      difficulty: weighted((s) => s.part.difficulty),
      answer: steps.map((s) => s.answer).join("\n\n"),
      mark: {
        parts: [
          {
            itemId,
            // Rounding can carry a weighted mean of full marks past 1.
            score: steps.every((s) => s.mark.score === 1)
              ? 1
              : Math.min(
                  1,
                  weighted((s) => s.mark.score),
                ),
            markingConfidence: Math.min(...steps.map((s) => s.mark.markingConfidence)),
            feedback: steps.map((s) => s.mark.feedback).join(" "),
            // Steps that disagree about recall show nothing clear about it (ADR-0159).
            retrieval: verdicts.size === 1 ? [...verdicts][0]! : ("unknown" as const),
          },
        ],
      } satisfies MarkingResult,
    };
  });
}

/** Exam question mode for one course. No transaction spans a model call. */
export async function openExamPractice(
  db: DatabaseSync,
  llm: LlmClient,
  defaults: Tunables,
  load: () => Promise<StudentData | null>,
  /** Tagged past papers' item shares, for exam weights (ADR-0059). */
  shares: () => Promise<Record<string, number>[]>,
  options: { course?: string; random?: () => number } = {},
) {
  const name = options.course ?? DEFAULT_COURSE;
  const data = await load();
  if (!data || data.learner.studentId !== name) throw new PracticeConflict();
  const digest = practiceSnapshot(data);
  const tunables = defaults.forStudent(data.learner.tunableOverrides);
  const learner = new TutorLog(db).localLearner();
  const store = new ExamStore(db, learner, digest);
  // Sitting a question is work too, so practice after it knows about it (ADR-0170).
  const session = new ChatStopRule(db, learner, digest, tunables);
  const papers = new MapStore(db, learner, name).paperParts();
  const layouts = examLayouts(papers);
  const items = data.map.items.filter(sourced);
  const random = options.random ?? Math.random;

  async function verify() {
    const current = await load();
    if (!current || practiceSnapshot(current) !== digest) throw new PracticeConflict();
  }
  function opened(token: string): StoredExam {
    const exam = store.open();
    if (!exam || exam.id !== token) throw new PracticeConflict("The exam question changed");
    return exam;
  }
  function checked(exam: StoredExam, answers: readonly string[]) {
    if (answers.length !== exam.spec.parts.length) throw new PracticeConflict();
    // SQLite can't keep these unchanged, as in marked practice.
    if (answers.some((a) => /[\uD800-\uDFFF]/u.test(a) || a.includes("\0")))
      throw new PracticeConflict();
    return answers;
  }

  return {
    /** The course as it is now. Send it back with each request, so a changed course is refused. */
    digest,
    overview(now = new Date()): ExamOverview {
      const all = store.all();
      const current = store.open();
      const last = all.at(-1);
      return {
        available: layouts.length > 0 && items.length > 0,
        sitting: current ? sitting(current, now) : null,
        timeLimit: last?.minutesPerMark
          ? { perMark: last.minutesPerMark }
          : (last?.timeLimitMinutes ?? null),
        earlier: all
          .filter((exam) => exam.finishedAt)
          .map((exam) => ({ finishedAt: exam.finishedAt!.toISOString(), ...score(exam) })),
      };
    },
    /** Writes a question and starts its clock. An open question is returned as it is. */
    async start(timeLimit: TimeLimit, now = () => new Date()): Promise<ExamSitting> {
      const minutesPerMark = typeof timeLimit === "object" ? (timeLimit?.perMark ?? null) : null;
      const given = minutesPerMark ?? timeLimit;
      if (given !== null && !(Number.isFinite(given) && Number(given) > 0))
        throw new PracticeConflict();
      const current = store.open();
      if (current) return sitting(current, now());
      if (!layouts.length || !items.length) throw new PracticeConflict("No past paper to follow");
      const layout = layouts[Math.floor(random() * layouts.length)]!;
      const course = practiceCourse(items, [], await shares(), tunables.number("B11"));
      const spec = await generateExamQuestion(llm, {
        topics: examTopics(
          items,
          data!.map.edges,
          new Map([...course].map(([id, { marks }]) => [id, marks])),
          layout.length,
          random,
        ),
        layout,
        earlier: store.all().map((exam) => examText(exam.spec)),
        published: papers.flatMap((paper) => paper.parts.map((p) => p.fullText ?? p.text)),
      });
      await verify();
      const raced = store.open();
      const at = now();
      session.touch(at);
      const limit = {
        minutesPerMark,
        timeLimitMinutes:
          typeof timeLimit === "number"
            ? timeLimit
            : minutesPerMark && minutesPerMark * total(spec.parts),
      };
      return sitting(raced ?? store.start(spec, limit, at), at);
    },
    /** Keeps the answers so far, so closing the app loses nothing. */
    save(token: string, answers: readonly string[], now = new Date()): void {
      const exam = opened(token);
      session.touch(now);
      store.saveAnswers(exam.id, checked(exam, answers));
    },
    /**
     * Hands the answers in and marks each part. If a call fails, the parts
     * already marked are kept: hand in again to mark the rest. The answers
     * can't change after the first time.
     */
    async handIn(token: string, answers: readonly string[], now = new Date()): Promise<ExamResult> {
      let exam = opened(token);
      if (!exam.submittedAt) {
        store.saveAnswers(exam.id, checked(exam, answers));
        store.submit(exam.id, now);
        session.touch(now);
        exam = opened(token);
      }
      const { spec, answers: given } = exam;
      const marks = [...exam.marks];
      const calls = await Promise.allSettled(
        spec.parts.map(async (_, i) => {
          if (!marks[i] && given[i]!.trim()) marks[i] = await markPart(llm, spec, given, i);
        }),
      );
      await verify();
      store.saveMarks(exam.id, marks);
      const failed = calls.find((call) => call.status === "rejected");
      if (failed) throw failed.reason;
      const done = opened(token);
      const practice = new PracticeStore(db, learner, digest);
      db.exec("SAVEPOINT exam_question");
      try {
        for (const turn of topicTurns(done))
          practice.record(turn.spec, turn.difficulty, turn.answer, turn.mark, done.submittedAt!);
        store.finish(done.id, now);
        db.exec("RELEASE exam_question");
      } catch (error) {
        db.exec("ROLLBACK TO exam_question; RELEASE exam_question");
        throw error;
      }
      return resultOf(done, data!.map.items);
    },
    /** Gives the question up. It is never marked, and its situation isn't set again. */
    giveUp(token: string, now = new Date()): void {
      store.withdraw(opened(token).id, now);
    },
  };
}
