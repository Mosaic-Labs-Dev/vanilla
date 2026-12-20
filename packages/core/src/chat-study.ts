// The study loop for chat hosts, where the server cannot call the model
// (ADR-0125, ADR-0143). The chat model writes and marks each question; core
// stores the attempt, updates the beliefs and picks the next item.

import { answerTimeOrNull } from "./answer-time.js";
import type { DatabaseSync } from "node:sqlite";
import { ChatStopRule, type StopSuggestion } from "./chat-stop.js";
import { wordCount } from "./model/explanation-reading.js";
import { helpSignals, PracticeConflict, PracticeStore } from "./db/practice-store.js";
import { utcNow, uuidv7 } from "./db/ids.js";
import { TutorLog } from "./db/tutor-log.js";
import { Fsrs } from "./model/fsrs.js";
import { chanceCorrect } from "./model/irt.js";
import type { Item } from "./map/types.js";
import { markInCode } from "./marking/code.js";
import type { MarkingResult } from "./marking/result.js";
import { QuestionSpec } from "./queue/types.js";
import { containsMarkingField } from "./queue/visible.js";
import { examTerms } from "./selector/exams.js";
import { learnerBeliefs, pickPracticeItem } from "./selector/practice-pick.js";
import type { Candidate } from "./selector/score.js";
import { pickStretchPart, type StretchPart } from "./selector/stretch.js";
import { endPlacement, placementNext, placementPosition } from "./practice-placement.js";
import { practiceSnapshot } from "./practice.js";
import type { StudentData } from "./store/store.js";
import type { Tunables } from "./tunables/tunables.js";

type Sourced = Item & Required<Pick<Item, "source" | "sourceQuote">>;
function sourced(item: Item): item is Sourced {
  return Boolean(
    item.label.trim() &&
    item.source?.fileName.trim() &&
    item.source.pages.length &&
    item.sourceQuote?.trim() &&
    !containsMarkingField(item.sourceQuote) &&
    !containsMarkingField(item.label),
  );
}

/** An off-syllabus exam part that can be offered as a stretch question (ADR-0152, ADR-0157). */
export interface StretchCandidate extends StretchPart {
  /** The part's text as printed in the paper. */
  text: string;
}

// A stretch question is stored like any other, under an id that is never a
// course item. History under such an id is left out of every estimate and
// count (ADR-0157): the part has no share (C36), so it moves no topic.
const STRETCH_PREFIX = "stretch:";
function stretchId(part: StretchPart): string {
  return `${STRETCH_PREFIX}${encodeURIComponent(part.fileName)}/${encodeURIComponent(part.partId)}`;
}
function isStretchId(id: string): boolean {
  return id.startsWith(STRETCH_PREFIX);
}

/** Tells the learner a stretch question is likely beyond the syllabus (ADR-0152). */
export const STRETCH_NOTE =
  "This question is likely beyond the syllabus. Say so when you ask it, and treat it as optional stretch practice.";

/** The chat model's mark for the answer to the last brief. */
export interface ChatMark {
  /** The question as the learner saw it. */
  question: string;
  /** The learner's answer, as they gave it. */
  answer: string;
  /** Share of the marks earned, 0 to 1. */
  score: number;
  /** The chat model's confidence in its mark, 0 to 1. */
  markingConfidence: number;
  feedback: string;
  /**
   * For a multiple-choice or numerical question: its question object, sent
   * only after the learner answered (ADR-0080). Code marks it (#744) and the
   * result replaces the score above.
   */
  spec?: QuestionSpec;
  /** For multiple choice: the zero-based index of the option picked. */
  selectedOption?: number;
  /**
   * Milliseconds from the question first shown to the answer sent, measured by
   * a client with a monotonic clock. Left out when no client could see it.
   */
  responseTimeMs?: number;
}

/** What happened to the last brief, if anything. */
export type ChatOutcome =
  | { marked: ChatMark }
  | { skipped: true }
  | { endPlacement: true }
  /** The learner asked for the waiting topic to be explained (ADR-0160). */
  | { explain: true };

/** What the chat model needs to write the next question. */
export type ChatBrief =
  | { done: true }
  | {
      done: false;
      topic: string;
      subtopic?: string;
      /** True for an item never taught: teach it briefly from the passage first. */
      lesson: boolean;
      /**
       * True during the placement test (ADR-0147): ask without teaching first,
       * to find out what the learner already knows.
       */
      placement: boolean;
      /**
       * During the placement test: this question's number and the most the
       * check asks, so the learner can see a check is running.
       */
      placementCheck?: { number: number; of: number };
      /**
       * The source passage, sent only when the learner is meant to read its
       * content first: a lesson or an explanation. Otherwise it is the
       * reference answer and stays on the server until the learner has
       * answered (ADR-0161): `reference()` returns it then. For a stretch
       * question it is the exam question itself, which has no reference.
       */
      sourceQuote?: string;
      fileName: string;
      pages: number[];
      /**
       * Set for a stretch question: an exam part outside the syllabus map
       * (ADR-0157). Ask `sourceQuote` as written and tell the learner it is
       * likely beyond the syllabus. It counts towards no topic.
       */
      stretch?: { note: string };
      /** Set when the session stop rule suggests stopping (ADR-0054). */
      stopSuggestion?: StopSuggestion;
      /**
       * Set when code marked the last answer (#744): its score replaces the
       * chat model's, and the feedback should agree with it.
       */
      codeMark?: { score: number; feedback: string; misconception?: string };
      /**
       * Set when the learner asked for an explanation (ADR-0160): teach the
       * topic from the passage, never reveal an answer, then let them answer
       * the same question or move on (skipped). Chat cannot time the reading.
       */
      explanation?: { topic: string };
    };

/**
 * What the chat model marks a free-text answer against, returned only after
 * the learner has answered (ADR-0161).
 */
export interface ChatReference {
  topic: string;
  subtopic?: string;
  /** The source passage; absent for a stretch question, which has no reference. */
  passage?: string;
  fileName: string;
  pages: number[];
  /** Set for a stretch question: mark it on the subject's own terms. */
  stretch?: true;
}

/** An answer the learner gave before, outside the app, with its mark. */
export interface PastAttempt extends ChatMark {
  itemId: string;
  /** The day it was answered, YYYY-MM-DD. */
  answeredOn: string;
}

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

/** One item's standing, for the learner to see. */
export interface TopicProgress {
  topic: string;
  attempts: number;
  /** Estimated chance of a fully right answer now, 0 to 1 (ability times recall). */
  chanceNow: number;
  /** Whether the item counts as learned (C43). */
  learned: boolean;
}

/**
 * Opens the chat study loop for the local learner. The course comes from
 * `load`; attempts go to SQLite through the practice store (ADR-0133), so the
 * web app and chat share one history.
 */
export async function openChatStudy(
  db: DatabaseSync,
  tunables: Tunables,
  load: () => Promise<StudentData | null>,
  /** Tagged past papers' item shares, for exam weights (ADR-0059). */
  papers: () => Promise<Record<string, number>[]> = async () => [],
  /** Off-syllabus exam parts that may be offered as stretch questions (ADR-0157). */
  stretchParts: () => Promise<StretchCandidate[]> = async () => [],
  /** Draws in [0, 1) for the picks; tests pass a seeded one. Defaults to Math.random. */
  random?: () => number,
) {
  async function course() {
    const data = await load();
    if (!data) return undefined;
    const items = data.map.items.filter(sourced);
    if (new Set(items.map((i) => i.id)).size !== items.length) throw new PracticeConflict();
    const log = new TutorLog(db);
    const learner = log.localLearner();
    const digest = practiceSnapshot(data);
    const store = new PracticeStore(db, learner, digest);
    const row = db
      .prepare(
        `SELECT exam_date FROM exam_dates WHERE learner_id = ? AND course_digest = ?
         ORDER BY created_at DESC, id DESC LIMIT 1`,
      )
      .get(learner, digest);
    const examDate = typeof row?.exam_date === "string" ? row.exam_date : data.learner.examDate;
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
    const exams: CourseExam[] = [
      ...(examDate ? [{ name: null, date: examDate, importance: null }] : []),
      ...named.values(),
    ];
    const studentTunables = tunables.forStudent(data.learner.tunableOverrides);
    return {
      digest,
      examDate,
      exams,
      data,
      items,
      log,
      learner,
      store,
      tunables: studentTunables,
      stop: new ChatStopRule(db, learner, digest, studentTunables),
    };
  }

  type Course = NonNullable<Awaited<ReturnType<typeof course>>>;

  /** The history that estimates and counts read: stretch answers are left out. */
  function syllabusHistory(c: Course) {
    return c.store.history().filter((h) => !isStretchId(h.itemId));
  }

  /**
   * Mark a multiple-choice or numerical answer in code (#744), bound to the
   * brief's item. Undefined when there is no question object, it tests more
   * than one item, or code cannot mark it: the chat model's mark stands.
   */
  function markedInCode(mark: ChatMark, itemId: string): MarkingResult | undefined {
    if (!mark.spec) return undefined;
    const parsed = QuestionSpec.safeParse(mark.spec);
    if (!parsed.success) throw new PracticeConflict("The question object is not valid");
    const spec = parsed.data;
    if (spec.itemIds.length !== 1 || spec.rubric.length !== 1) return undefined;
    const bound = {
      ...spec,
      itemIds: [itemId],
      rubric: [{ ...spec.rubric[0]!, itemId }],
    } as QuestionSpec;
    let outcome;
    try {
      outcome = markInCode(bound, {
        response: mark.answer,
        ...(mark.selectedOption === undefined ? {} : { selectedOption: mark.selectedOption }),
      });
    } catch (error) {
      throw new PracticeConflict(error instanceof Error ? error.message : "Invalid answer");
    }
    return outcome.status === "marked" ? outcome.result : undefined;
  }

  /**
   * The selector's exam inputs. One exam keeps the single exam date; with
   * several, each is scored with its importance (ADR-0056) and the nearest
   * upcoming one is the date the stop rule reads.
   */
  function examsFor(
    c: Course,
    now: Date,
  ): { examDate?: Date; exams?: ReturnType<typeof examTerms> } {
    if (c.exams.length === 0) return {};
    if (c.exams.length === 1) return { examDate: examDay(c.exams[0]!.date) };
    const terms = examTerms(
      c.exams.map((e) => ({
        date: examDay(e.date),
        ...(e.importance === null ? {} : { importance: e.importance }),
      })),
      c.tunables,
    );
    const upcoming = terms
      .map((t) => t.date)
      .filter((d) => d.getTime() > now.getTime())
      .sort((a, b) => a.getTime() - b.getTime());
    return { ...(upcoming[0] ? { examDate: upcoming[0] } : {}), exams: terms };
  }
  /** The next placement item, while the placement test runs (ADR-0147). */
  function placementNextFor(
    c: Course,
    history: ReturnType<PracticeStore["history"]>,
    skip?: string,
  ) {
    return placementNext(
      { db, learner: c.learner, digest: c.digest },
      c.items,
      c.data.map.edges,
      history,
      c.tunables,
      skip,
    );
  }

  /** The brief for a waiting question. Only a lesson or explanation carries the passage. */
  function briefFor(
    c: Course,
    pending: NonNullable<ReturnType<PracticeStore["pending"]>>,
    parts: readonly StretchCandidate[],
    extra: {
      stopSuggestion?: StopSuggestion;
      explained?: boolean;
      codeMark?: { score: number; feedback: string; misconception?: string };
    },
  ): Extract<ChatBrief, { done: false }> {
    const { explained, ...rest } = extra;
    const waiting = pending.spec.itemIds[0]!;
    if (isStretchId(waiting)) {
      const part = parts.find((p) => stretchId(p) === waiting)!;
      return {
        done: false,
        lesson: false,
        placement: false,
        topic: "Stretch question",
        sourceQuote: part.text,
        fileName: part.fileName,
        pages: [],
        stretch: { note: STRETCH_NOTE },
        ...(rest.codeMark ? { codeMark: rest.codeMark } : {}),
      };
    }
    const item = c.items.find((i) => i.id === waiting)!;
    const placement = Boolean(pending.placement);
    // Taught once a turn with a lesson has been answered (ADR-0147).
    const taught = c.store.history().some((h) => h.itemId === item.id && !h.kind);
    const lesson = !placement && !taught;
    return {
      done: false,
      lesson,
      placement,
      ...(placement
        ? {
            placementCheck: placementPosition(
              c.items,
              c.data.map.edges,
              syllabusHistory(c),
              c.tunables,
            ),
          }
        : {}),
      topic: item.label,
      ...(item.subtopic ? { subtopic: item.subtopic } : {}),
      ...(lesson || explained ? { sourceQuote: item.sourceQuote } : {}),
      fileName: item.source.fileName,
      pages: item.source.pages,
      ...rest,
      ...(explained ? { explanation: { topic: item.label } } : {}),
    };
  }

  return {
    /**
     * Saves the mark for the pending brief, or records that it was skipped,
     * then returns the next brief. With no outcome, a pending brief is
     * returned again, and a new session starts unless the learner carries on.
     * With `carryOn`, the learner keeps going after a suggestion to stop, and
     * that reason is not suggested again until it clears and comes back.
     */
    async next(
      outcome?: ChatOutcome,
      now = new Date(),
      carryOn = false,
    ): Promise<ChatBrief | { noCourse: true }> {
      const c = await course();
      if (!c) return { noCourse: true };
      if (carryOn) c.stop.carryOn();
      else if (!outcome) c.stop.start(now);
      let pending = c.store.pending();
      let skippedItem: string | undefined;
      let explained = false;
      let marked = false;
      let codeMark: MarkingResult["parts"][number] | undefined;
      if (outcome && "endPlacement" in outcome) {
        if (pending?.placement) {
          c.stop.skipped(pending.token);
          c.store.skip(pending.token);
          pending = undefined;
        }
        endPlacement({ db, learner: c.learner, digest: c.digest });
      } else if (outcome && "explain" in outcome) {
        const waiting = pending?.spec.itemIds[0];
        const item = c.items.find((i) => i.id === waiting);
        if (!pending || pending.placement || !item)
          throw new PracticeConflict("No taught question is waiting to be explained");
        // The time spent is not known in chat: the gap includes model latency.
        c.store.explain(pending.token, now, wordCount(item.sourceQuote));
        explained = true;
      } else if (outcome && "skipped" in outcome) {
        if (!pending) throw new PracticeConflict("No question is waiting to be skipped");
        skippedItem = pending.spec.itemIds[0]!;
        c.stop.skipped(pending.token);
        c.store.skip(pending.token);
        c.log.addNote(
          c.learner,
          "Skipped a question in chat.",
          isStretchId(skippedItem) ? null : skippedItem,
        );
        pending = undefined;
      } else if (outcome) {
        const mark = outcome.marked;
        if (!pending) throw new PracticeConflict("No question is waiting for an answer");
        if (!mark.answer.trim() || !mark.question.trim()) throw new PracticeConflict();
        // The server gap includes model latency and waiting, so it is never used.
        const elapsed = answerTimeOrNull(mark.responseTimeMs);
        const itemId = pending.spec.itemIds[0]!;
        const inCode = markedInCode(mark, itemId);
        const result = inCode ?? {
          parts: [
            {
              itemId,
              score: mark.score,
              markingConfidence: mark.markingConfidence,
              feedback: mark.feedback.trim() || "Marked in chat.",
            },
          ],
        };
        // A first turn on an item opens with a lesson, so the answer is helped.
        const lessonShown =
          !pending.placement &&
          c.items.some((i) => i.id === itemId) &&
          !c.store.history().some((h) => h.itemId === itemId && !h.kind);
        c.store.save(pending.token, mark.answer, elapsed, result, helpSignals(lessonShown));
        // Keep the wording the learner saw beside the brief it came from.
        c.log.addAnswer(
          c.learner,
          mark.question,
          mark.answer,
          mark.spec?.format === "multiple-choice" ? "multiple-choice" : "free-text",
        );
        const part = result.parts[0]!;
        if (inCode) codeMark = part;
        c.stop.answered(pending.token, part.score, now);
        marked = true;
        pending = undefined;
      }
      const parts = await stretchParts();
      // A waiting stretch question whose part is gone from the course is withdrawn.
      if (pending && isStretchId(pending.spec.itemIds[0]!)) {
        const waiting = pending.spec.itemIds[0]!;
        if (!parts.some((p) => stretchId(p) === waiting)) {
          c.stop.skipped(pending.token);
          c.store.skip(pending.token);
          pending = undefined;
        }
      }
      if (!pending) {
        const history = syllabusHistory(c);
        const placementItem = placementNextFor(c, history, skippedItem);
        if (placementItem) {
          pending = c.store.publish(
            {
              version: 1,
              format: "free-text",
              answerType: "text",
              prompt: `Write one short question to check whether the learner already knows: ${placementItem.label}`,
              itemIds: [placementItem.id],
              rubric: [
                {
                  itemId: placementItem.id,
                  marks: 1,
                  criteria: placementItem.sourceQuote,
                },
              ],
            },
            0,
            c.store.history().length,
            "placement",
          );
        }
      }
      let stopSuggestion: StopSuggestion | undefined;
      if (!pending) {
        const history = syllabusHistory(c);
        const published = c.store.history().length;
        // Occasionally offer a stretch part. Off while C109 is unset or 0, or
        // while a gate's value is TBD: then this returns nothing and the pick
        // below is exactly the on-syllabus pick.
        const stretch =
          parts.length > 0
            ? pickStretchPart({
                parts: parts.filter((p) => stretchId(p) !== skippedItem),
                items: c.items,
                beliefs: learnerBeliefs(c.items, c.data.map.edges, history, c.tunables),
                tunables: c.tunables,
                ...(random ? { random } : {}),
              })
            : undefined;
        if (stretch) {
          const id = stretchId(stretch);
          pending = c.store.publish(
            {
              version: 1,
              format: "free-text",
              answerType: "text",
              prompt: `Ask the learner this exam question as written: ${stretch.text}`,
              itemIds: [id],
              rubric: [{ itemId: id, marks: 1, criteria: stretch.text }],
            },
            0,
            published,
          );
        }
        if (!pending) {
          let candidates: readonly Candidate[] = [];
          const { examDate, exams } = examsFor(c, now);
          const pick = pickPracticeItem({
            items: c.items,
            edges: c.data.map.edges,
            history,
            tunables: c.tunables,
            now,
            ...(examDate ? { examDate } : {}),
            ...(exams ? { exams } : {}),
            ...(skippedItem ? { exclude: skippedItem } : {}),
            papers: await papers(),
            ...(random ? { random } : {}),
            log: (entry) => (candidates = entry.candidates),
          });
          if (!pick) return { done: true };
          const item = c.items.find((i) => i.id === pick.itemId)!;
          // The brief is the stored question: the chat model words it. Difficulty
          // starts at the reference of ADR-0142.
          pending = c.store.publish(
            {
              version: 1,
              format: "free-text",
              answerType: "text",
              prompt: `Write one question on: ${item.label}`,
              itemIds: [item.id],
              rubric: [{ itemId: item.id, marks: 1, criteria: item.sourceQuote }],
            },
            0,
            published,
          );
          c.stop.predict(pending.token, pick, now);
          // After each marked answer, the session stop rule may suggest stopping.
          if (marked) stopSuggestion = c.stop.check(candidates, now, examDate);
        }
      }
      const codeMarkField = codeMark
        ? {
            codeMark: {
              score: codeMark.score,
              feedback: codeMark.feedback,
              ...(codeMark.misconception ? { misconception: codeMark.misconception } : {}),
            },
          }
        : {};
      return briefFor(c, pending, parts, {
        ...(stopSuggestion ? { stopSuggestion } : {}),
        ...(explained ? { explained } : {}),
        ...codeMarkField,
      });
    },

    /**
     * The waiting brief without starting a session or changing anything, for
     * showing the question the chat model wrote. Undefined when none waits.
     */
    async waiting(): Promise<Extract<ChatBrief, { done: false }> | undefined> {
      const c = await course();
      const pending = c?.store.pending();
      if (!c || !pending) return undefined;
      return briefFor(c, pending, await stretchParts(), {});
    },

    /**
     * The reference for the waiting question: the source passage to mark the
     * learner's answer against (ADR-0161). Call it only once the learner has
     * answered; nothing before then carries the passage.
     */
    async reference(): Promise<ChatReference> {
      const c = await course();
      const pending = c?.store.pending();
      if (!c || !pending) throw new PracticeConflict("No question is waiting for an answer");
      const waiting = pending.spec.itemIds[0]!;
      if (isStretchId(waiting)) {
        const part = (await stretchParts()).find((p) => stretchId(p) === waiting);
        if (!part) throw new PracticeConflict("No question is waiting for an answer");
        return { topic: "Stretch question", fileName: part.fileName, pages: [], stretch: true };
      }
      const item = c.items.find((i) => i.id === waiting);
      if (!item) throw new PracticeConflict("No question is waiting for an answer");
      return {
        topic: item.label,
        ...(item.subtopic ? { subtopic: item.subtopic } : {}),
        passage: item.sourceQuote,
        fileName: item.source.fileName,
        pages: item.source.pages,
      };
    },

    /** The course items an imported answer can be matched to. */
    async topics() {
      const c = await course();
      if (!c) return undefined;
      return c.items.map((item) => ({
        id: item.id,
        label: item.label,
        ...(item.subtopic ? { subtopic: item.subtopic } : {}),
      }));
    },

    /**
     * Stores an answer marked before, outside the app, as a completed turn
     * (ADR-0145). A pending brief stays as it is.
     */
    async recordPast(past: PastAttempt, now = new Date()): Promise<boolean> {
      const c = await course();
      if (!c) return false;
      const item = c.items.find((i) => i.id === past.itemId);
      if (!item) throw new PracticeConflict(`Unknown item: ${past.itemId}`);
      if (!past.answer.trim() || !past.question.trim())
        throw new PracticeConflict("Expected the question and the answer");
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(past.answeredOn))
        throw new PracticeConflict("Expected the date answered as YYYY-MM-DD");
      const answeredAt = new Date(`${past.answeredOn}T00:00:00Z`);
      if (Number.isNaN(answeredAt.getTime()) || answeredAt.getTime() > now.getTime())
        throw new PracticeConflict("The date answered must be a real day, not in the future");
      c.store.record(
        {
          version: 1,
          format: "free-text",
          answerType: "text",
          prompt: past.question,
          itemIds: [item.id],
          rubric: [{ itemId: item.id, marks: 1, criteria: item.sourceQuote }],
        },
        0,
        past.answer,
        {
          parts: [
            {
              itemId: item.id,
              score: past.score,
              markingConfidence: past.markingConfidence,
              feedback: past.feedback.trim() || "Imported past work.",
            },
          ],
        },
        answeredAt,
      );
      return true;
    },

    /** Records the exam date (YYYY-MM-DD) for this course. */
    /**
     * Saves an exam date for the course. Without a name it replaces the one
     * unnamed date; with a name it adds or updates that exam, so a course can
     * count towards several exams with their own importance (ADR-0056).
     */
    async setExamDate(
      date: string,
      exam: { name?: string; importance?: number } = {},
    ): Promise<boolean> {
      const c = await course();
      if (!c) return false;
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || Number.isNaN(Date.parse(date)))
        throw new PracticeConflict("Expected a date as YYYY-MM-DD");
      const name = exam.name?.trim();
      if (exam.importance !== undefined && !name)
        throw new PracticeConflict("Give the exam a name to set how much it counts");
      if (
        exam.importance !== undefined &&
        !(Number.isFinite(exam.importance) && exam.importance >= 0)
      )
        throw new PracticeConflict("Importance must be a number of 0 or more");
      const now = utcNow();
      if (name) {
        db.prepare(
          `INSERT INTO course_exams
             (id, learner_id, course_digest, name, exam_date, importance, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(uuidv7(), c.learner, c.digest, name, date, exam.importance ?? null, now, now);
        return true;
      }
      db.prepare(
        `INSERT INTO exam_dates (id, learner_id, course_digest, exam_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(uuidv7(), c.learner, c.digest, date, now, now);
      return true;
    },

    /** Each item's standing from the stored history, weakest first. */
    async progress(now = new Date()) {
      const c = await course();
      if (!c) return undefined;
      const history = syllabusHistory(c);
      const beliefs = learnerBeliefs(c.items, c.data.map.edges, history, c.tunables);
      const fsrs = Fsrs.fromTunables(c.tunables);
      const discrimination = c.tunables.number("C13");
      const topics: TopicProgress[] = c.items.map((item) => {
        const b = beliefs.get(item.id)!;
        const ability = chanceCorrect(b.ability.mean, {
          difficulty: 0,
          discrimination,
          guessing: 0,
        });
        const recall = b.memory ? fsrs.recallAt(b.memory, now) : 1;
        return {
          topic: item.label,
          attempts: history.filter((h) => h.itemId === item.id).length,
          chanceNow: ability * recall,
          learned: Boolean(b.memory),
        };
      });
      return {
        examDate: c.examDate ?? null,
        exams: c.exams,
        answered: history.length,
        topics: topics.sort((a, b) => a.chanceNow - b.chanceNow),
      };
    },
  };
}
