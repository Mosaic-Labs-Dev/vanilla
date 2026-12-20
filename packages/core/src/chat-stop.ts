// The session stop rule (ADR-0054, stop-rule.ts) for the chat study loop.
// Chat tools are stateless between calls, so the session's answers, the
// prediction for the waiting question and the reasons the learner carried on
// past are kept in SQLite (migration 0072).
//
// A chat session starts when the study loop is opened with nothing to save
// (the study panel's first question, ADR-0162). Each answer counts its time
// from the brief (or from the start of the session, for a brief left waiting
// from an earlier one) to the mark as work, and focus starts at 1 for the
// session (ADR-0060).

import type { DatabaseSync } from "node:sqlite";
import { utcNow, uuidv7 } from "./db/ids.js";
import { focusAfterWork } from "./selector/pacing.js";
import type { Candidate } from "./selector/score.js";
import {
  carryOn,
  checkSessionStop,
  dayWorthOfAMinute,
  STOP_REASONS,
  stopRuleSettingsFromTunables,
  type AnsweredQuestion,
  type LogTimeBaseline,
  type SessionStopReason,
} from "./selector/stop-rule.js";
import type { Tunables } from "./tunables/tunables.js";

/** A suggestion to stop, for the chat model to pass on to the learner. */
export interface StopSuggestion {
  reason: SessionStopReason;
  /** The reason in plain words for the learner. */
  message: string;
}

/** The selector's prediction for the question waiting now. */
interface PendingPrediction {
  token: string;
  predictedChance: number;
  predictedMinutes: number;
  /** When the question's time started counting, ISO UTC. */
  since: string;
}

interface SessionRow {
  id: string;
  answers: AnsweredQuestion[];
  pending: PendingPrediction | null;
  carriedOnPast: SessionStopReason[];
  suggestion: SessionStopReason | null;
  worth: number | null;
  worthDay: string | null;
}

const MS_PER_MINUTE = 60_000;

function isReason(value: unknown): value is SessionStopReason {
  return typeof value === "string" && (STOP_REASONS as readonly string[]).includes(value);
}

/** Plain words for each reason, for the learner. */
export function stopMessage(reason: SessionStopReason, tunables: Tunables): string {
  if (reason === "below-worth-of-a-minute") {
    return "More questions today would add little: reviews work better spread out, so this is a good point to stop and come back another day.";
  }
  if (reason === "fatigue") {
    return "Your last few answers have gone less well than expected, which can mean you're tired. This is a good point to stop or take a break.";
  }
  const [, rest] = tunables.get<number[]>("C52");
  return `You've been working for a while. A ${rest}-minute break now should help you learn more than carrying on straight away.`;
}

export class ChatStopRule {
  constructor(
    private readonly db: DatabaseSync,
    private readonly learnerId: string,
    private readonly course: string,
    private readonly tunables: Tunables,
  ) {}

  /**
   * Starts a new session. A prediction for a question still waiting carries
   * over, with its time counted from now.
   */
  start(at: Date): void {
    const previous = this.current();
    const pending = previous?.pending ? { ...previous.pending, since: at.toISOString() } : null;
    const now = utcNow();
    this.db
      .prepare(
        `INSERT INTO chat_study_sessions
           (id, learner_id, course_digest, started_at, answers, pending, carried_on_past,
            suggestion, worth, worth_day, created_at, updated_at)
         VALUES (?, ?, ?, ?, '[]', ?, '[]', NULL, ?, ?, ?, ?)`,
      )
      .run(
        uuidv7(),
        this.learnerId,
        this.course,
        now,
        pending ? JSON.stringify(pending) : null,
        previous?.worth ?? null,
        previous?.worthDay ?? null,
        now,
        now,
      );
  }

  /** The learner chose to keep going after the last suggestion. */
  carryOn(): void {
    const session = this.current();
    if (!session?.suggestion) return;
    const state = carryOn({ carriedOnPast: session.carriedOnPast }, session.suggestion);
    this.update(session.id, {
      ...session,
      carriedOnPast: [...state.carriedOnPast],
      suggestion: null,
    });
  }

  /** Keeps the selector's prediction for a question just published. */
  predict(token: string, pick: Candidate, at: Date): void {
    const session = this.ensure(at);
    this.update(session.id, {
      ...session,
      pending: {
        token,
        predictedChance: pick.chanceRightNow,
        predictedMinutes: pick.minutes,
        since: at.toISOString(),
      },
    });
  }

  /** Adds an answer to the session, when its question had a prediction. */
  answered(token: string, score: number, at: Date): void {
    const session = this.current();
    if (!session?.pending || session.pending.token !== token) return;
    const elapsedMs = Math.max(0, at.getTime() - Date.parse(session.pending.since));
    const answer: AnsweredQuestion = {
      correct: score >= 1,
      predictedChance: session.pending.predictedChance,
      predictedMinutes: session.pending.predictedMinutes,
      minutes: elapsedMs / MS_PER_MINUTE,
    };
    this.update(session.id, { ...session, answers: [...session.answers, answer], pending: null });
  }

  /** Forgets the prediction for a question that was skipped. */
  skipped(token: string): void {
    const session = this.current();
    if (session?.pending?.token === token) this.update(session.id, { ...session, pending: null });
  }

  /**
   * Runs the stop rule after an answer (ADR-0054), with every question on
   * offer now, best first. Reason 1 needs an exam date: without one it is
   * skipped. Returns the suggestion to show, if any.
   */
  check(candidates: readonly Candidate[], now: Date, examDate?: Date): StopSuggestion | undefined {
    const session = this.current();
    const best = candidates[0];
    if (!session || !best) return undefined;
    const settings = stopRuleSettingsFromTunables(this.tunables);

    // The day's worth of a minute is set once a day (A7).
    const today = now.toISOString().slice(0, 10);
    let { worth, worthDay } = session;
    if (examDate && worthDay !== today) {
      worth = dayWorthOfAMinute(candidates, now, examDate, settings.studyTime);
      worthDay = today;
    }
    const minutesSoFar = session.answers.reduce((total, a) => total + a.minutes, 0);
    const baseline = this.baseline(session.id);
    const result = checkSessionStop(
      {
        bestScore: best.score,
        ...(examDate && worth !== null ? { worthOfAMinute: worth } : {}),
        focus: focusAfterWork(1, minutesSoFar, settings.focus),
        answers: session.answers,
        ...(baseline ? { baseline } : {}),
      },
      settings,
      { carriedOnPast: session.carriedOnPast },
    );
    this.update(session.id, {
      ...session,
      worth,
      worthDay,
      carriedOnPast: [...result.state.carriedOnPast],
      suggestion: result.suggestion,
    });
    if (!result.suggestion) return undefined;
    return { reason: result.suggestion, message: stopMessage(result.suggestion, this.tunables) };
  }

  /**
   * The learner's own baseline of log answer time (C50), from answers in
   * earlier chat sessions of this course. None until there are two.
   */
  private baseline(currentId: string): LogTimeBaseline | undefined {
    const rows = this.db
      .prepare(
        "SELECT answers FROM chat_study_sessions WHERE learner_id = ? AND course_digest = ? AND id <> ?",
      )
      .all(this.learnerId, this.course, currentId);
    const logs = rows
      .flatMap((r) => parse<AnsweredQuestion[]>(r.answers, []))
      .map((a) => a.minutes)
      .filter((m) => m > 0)
      .map(Math.log);
    if (logs.length < 2) return undefined;
    const mean = logs.reduce((t, v) => t + v, 0) / logs.length;
    const variance = logs.reduce((t, v) => t + (v - mean) ** 2, 0) / (logs.length - 1);
    return { mean, sd: Math.sqrt(variance) };
  }

  private ensure(at: Date): SessionRow {
    const session = this.current();
    if (session) return session;
    this.start(at);
    return this.current()!;
  }

  private current(): SessionRow | undefined {
    const row = this.db
      .prepare(
        `SELECT id, answers, pending, carried_on_past, suggestion, worth, worth_day
         FROM chat_study_sessions WHERE learner_id = ? AND course_digest = ?
         ORDER BY started_at DESC, id DESC LIMIT 1`,
      )
      .get(this.learnerId, this.course);
    if (!row) return undefined;
    return {
      id: row.id as string,
      answers: parse<AnsweredQuestion[]>(row.answers, []),
      pending: parse<PendingPrediction | null>(row.pending, null),
      carriedOnPast: parse<unknown[]>(row.carried_on_past, []).filter(isReason),
      suggestion: isReason(row.suggestion) ? row.suggestion : null,
      worth: typeof row.worth === "number" ? row.worth : null,
      worthDay: typeof row.worth_day === "string" ? row.worth_day : null,
    };
  }

  private update(id: string, s: SessionRow): void {
    this.db
      .prepare(
        `UPDATE chat_study_sessions SET answers = ?, pending = ?, carried_on_past = ?,
           suggestion = ?, worth = ?, worth_day = ?, updated_at = ?
         WHERE id = ? AND learner_id = ?`,
      )
      .run(
        JSON.stringify(s.answers),
        s.pending ? JSON.stringify(s.pending) : null,
        JSON.stringify(s.carriedOnPast),
        s.suggestion,
        s.worth,
        s.worthDay,
        utcNow(),
        id,
        this.learnerId,
      );
  }
}

function parse<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  return JSON.parse(value) as T;
}
