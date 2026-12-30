// Picks the next marked-practice item with the exam selector (ADR-0051),
// replaying the learner's stored practice to rebuild what we believe about
// each item. Proposed in ADR-0142.

import type { Edge, Item, ItemId } from "../map/types.js";
import { chanceCorrect, startingAbility, updateAbility, type IrtQuestion } from "../model/irt.js";
import { gradeReview, type DeferralReason, type ReviewEvidence } from "../model/review-grade.js";
import { isFollowedThrough } from "../model/step-evidence.js";
import { sharedAbilities } from "../model/topic-layer.js";
import type { Tunables } from "../tunables/tunables.js";
import {
  DEFAULT_OPTIONS,
  MARKED_PRACTICE_FORMATS,
  scoreCandidates,
  settingsFromTunables,
  type Candidate,
  type CourseItem,
  type ExamTerm,
  type ItemBelief,
  type SelectionLogEntry,
} from "./score.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** One completed practice turn, in the order it was presented. */
export interface PracticeTurn {
  itemId: ItemId;
  /** Share of the marks awarded, 0 to 1. Null when the answer has no part mark: skipped, never 0. */
  score: number | null;
  /** Its difficulty may be null until estimated (C4): such a turn is skipped and logged. */
  question: Omit<IrtQuestion, "difficulty"> & { difficulty: number | null };
  /** What the marking says about retrieval. Without it the FSRS review is deferred (ADR-0077). */
  evidence?: ReviewEvidence;
  answeredAt: Date;
  /**
   * Set when no lesson came before the answer: work imported from before the
   * app or from an exam question (ADR-0169), or a placement question (ADR-0147). Such a turn updates ability and
   * memory from the mark but adds no lesson or practice gain.
   */
  kind?: "import" | "placement";
}

export interface PracticePickInput {
  /** The topic, when set, lets items in it share evidence (B2, ADR-0057). */
  items: readonly Pick<Item, "id" | "topicId">[];
  edges: readonly Pick<Edge, "from" | "to" | "anyOfGroup">[];
  history: readonly PracticeTurn[];
  tunables: Tunables;
  now: Date;
  /** The learner's exam date, if they gave one. */
  examDate?: Date;
  /** Several exams weighted by importance (ADR-0056); overrides `examDate` when given. */
  exams?: readonly ExamTerm[];
  /** Uniform random numbers in [0, 1). Defaults to Math.random. */
  random?: () => number;
  log?: (entry: SelectionLogEntry) => void;
  /** Each tagged past paper's item shares (C36), for exam weights (ADR-0059). */
  papers?: readonly Record<string, number>[];
  /** Leave this item out of this pick, such as one the learner just skipped. */
  exclude?: ItemId;
}

/**
 * The selector's view of the course. Marks at stake follow ADR-0059: an even
 * Dirichlet prior over items worth κ papers (B11), plus each tagged paper's
 * item shares, with no recency decay (C11). Without papers every item has the
 * same marks. Every item starts at the reference difficulty of the cold-start
 * prior (ADR-0057). Only the ratio of marks matters to the ranking.
 */
export function practiceCourse(
  items: readonly Pick<Item, "id">[],
  edges: readonly Pick<Edge, "from" | "to" | "anyOfGroup">[],
  papers: readonly Record<string, number>[] = [],
  kappa = 1,
): Map<ItemId, CourseItem> {
  const counts = new Map(items.map(({ id }) => [id, kappa / items.length]));
  let total = kappa;
  for (const shares of papers)
    for (const [id, share] of Object.entries(shares)) {
      if (!counts.has(id)) continue;
      counts.set(id, counts.get(id)! + share);
      total += share;
    }
  const course = new Map<ItemId, CourseItem>(
    items.map(({ id }) => [
      id,
      { id, marks: counts.get(id)! / total, difficulty: 0, prerequisites: [], dependents: [] },
    ]),
  );
  for (const { from, to, anyOfGroup } of edges) {
    const target = course.get(to);
    const source = course.get(from);
    if (!target || !source || from === to) continue;
    target.prerequisites.push(
      anyOfGroup === undefined ? { itemId: from } : { itemId: from, anyOfGroup },
    );
    source.dependents.push(to);
  }
  return course;
}

/** A turn the replay left out of the ability update, and why. */
export interface SkippedTurn {
  turn: number;
  itemId: ItemId;
  reason: "no-part-mark" | "no-difficulty";
}

/** An FSRS review the replay deferred: the memory was left unchanged. */
export interface DeferredReview {
  turn: number;
  itemId: ItemId;
  reason: DeferralReason;
}

/** A step counted as correct evidence because it followed an earlier wrong value (ADR-0159). */
export interface FollowedThroughTurn {
  turn: number;
  itemId: ItemId;
}

export interface PracticeReplay {
  beliefs: Map<ItemId, ItemBelief>;
  skipped: SkippedTurn[];
  deferred: DeferredReview[];
  followedThrough: FollowedThroughTurn[];
}

/**
 * Replays stored turns into beliefs: the ability update from each mark
 * (ADR-0071), the learning step for items not yet learned (ADR-0051, B9),
 * and FSRS reviews graded by ADR-0077 (B24). The first turn on an item opens
 * with a short lesson from its passage, so an attempted item counts as taught
 * and its first turn gains the lesson gain (ADR-0065).
 *
 * Each turn is one marked step, so the steps of one answer are separate turns:
 * a wrong step moves only its own item, and a step done correctly after an
 * earlier error still gains (ADR-0159).
 *
 * A turn with no part mark, or on a question with no difficulty estimate
 * (C4), is skipped and reported. A review without clear evidence is deferred
 * and reported. Both leave the item's belief as it was (ADR-0155).
 */
export function replayPractice(
  course: ReadonlyMap<ItemId, CourseItem>,
  history: readonly PracticeTurn[],
  tunables: Tunables,
): PracticeReplay {
  const s = settingsFromTunables(tunables);
  const retention = tunables.number("B7");
  const initial = startingAbility(tunables);
  const beliefs = new Map<ItemId, ItemBelief>(
    [...course.keys()].map((id) => [id, { ability: initial, taught: false }]),
  );
  const skipped: SkippedTurn[] = [];
  const deferred: DeferredReview[] = [];
  const followedThrough: FollowedThroughTurn[] = [];
  history.forEach((turn, index) => {
    const belief = beliefs.get(turn.itemId);
    if (!belief) throw new Error(`Practice history names an item not in the course`);
    if (turn.score === null) {
      skipped.push({ turn: index, itemId: turn.itemId, reason: "no-part-mark" });
      return;
    }
    const { difficulty } = turn.question;
    if (difficulty === null) {
      skipped.push({ turn: index, itemId: turn.itemId, reason: "no-difficulty" });
      return;
    }
    const question = { ...turn.question, difficulty };
    // A step done correctly with an earlier wrong value is marked in full, so
    // only the step and topic of the original error are docked. The verdict
    // never changes the mark (ADR-0159); it is only reported here.
    if (turn.score === 1 && isFollowedThrough(turn.evidence))
      followedThrough.push({ turn: index, itemId: turn.itemId });
    let ability = updateAbility(belief.ability, question, turn.score, tunables);
    let memory = belief.memory;
    const graded = gradeReview(turn.evidence);
    if (graded.deferred)
      deferred.push({ turn: index, itemId: turn.itemId, reason: graded.deferred });
    if (memory) {
      if (graded.grade) memory = s.fsrs.review(memory, graded.grade, turn.answeredAt, retention);
    } else {
      const chance = chanceCorrect(belief.ability.mean, {
        difficulty,
        discrimination: s.discrimination,
        guessing: 0,
      });
      // The first turn on an item opens with a text lesson from its passage
      // (ADR-0065, B20, B23, C63); later turns are practice (B9, B22, C62).
      // A turn with no lesson before it is evidence only (ADR-0147).
      const gain = turn.kind
        ? 0
        : belief.taught
          ? s.delta * s.questionGainMultiplier.worded * (chance + (1 - chance) * s.wrongAnswerShare)
          : s.lessonGain *
            s.lessonGainMultiplier.text *
            Math.exp(s.assistance.intercept - s.assistance.slope * chance);
      ability = { ...ability, mean: ability.mean + gain };
      // A memory starts on the first clear unaided recall (C43, still TBD).
      if (graded.grade === "good")
        memory = s.fsrs.review(undefined, "good", turn.answeredAt, retention);
    }
    const taught = belief.taught || !turn.kind;
    beliefs.set(turn.itemId, { ability, taught, ...(memory ? { memory } : {}) });
  });
  return { beliefs, skipped, deferred, followedThrough };
}

/** The beliefs of {@link replayPractice}, for callers that need no report. */
export function practiceBeliefs(
  course: ReadonlyMap<ItemId, CourseItem>,
  history: readonly PracticeTurn[],
  tunables: Tunables,
): Map<ItemId, ItemBelief> {
  return replayPractice(course, history, tunables).beliefs;
}

/**
 * Replaces each item's replayed ability with its estimate from the topic
 * layer (ADR-0010, ADR-0057): items in a topic share evidence (B2) and tested
 * prerequisites shift an untested item's start (C1). The replay of each
 * tested item is its direct evidence. While B2 and C1 are unset every
 * estimate is the replayed one, so the beliefs come back unchanged.
 */
export function withTopicLayer(
  beliefs: ReadonlyMap<ItemId, ItemBelief>,
  items: readonly Pick<Item, "id" | "topicId">[],
  edges: readonly Pick<Edge, "from" | "to">[],
  history: readonly PracticeTurn[],
  tunables: Tunables,
): Map<ItemId, ItemBelief> {
  const tested = new Set(
    history
      .filter((turn) => turn.score !== null && turn.question.difficulty !== null)
      .map((turn) => turn.itemId),
  );
  const direct = Object.fromEntries(
    [...tested].map((id) => [id, beliefs.get(id)!.ability] as const),
  );
  const shared = sharedAbilities(
    items.filter((item) => beliefs.has(item.id)),
    edges,
    direct,
    tunables,
  ).items;
  return new Map(
    [...beliefs].map(([id, belief]) => [id, { ...belief, ability: shared[id] ?? belief.ability }]),
  );
}

/**
 * The best next item by expected exam marks per minute, or undefined when
 * nothing can be asked. Without an exam date, the end of the C44 window
 * stands in for one until the rolling-window objective of ADR-0046 is built.
 */
/**
 * Each item's belief as the learner's history supports it: the replay, then
 * the topic layer (ADR-0057). Use this wherever an estimate is shown or used,
 * so picks, abilities and progress all read the same numbers.
 */
export function learnerBeliefs(
  items: readonly Pick<Item, "id" | "topicId">[],
  edges: readonly Pick<Edge, "from" | "to">[],
  history: readonly PracticeTurn[],
  tunables: Tunables,
): Map<ItemId, ItemBelief> {
  return withTopicLayer(
    practiceBeliefs(practiceCourse(items, []), history, tunables),
    items,
    edges,
    history,
    tunables,
  );
}

export function pickPracticeItem(input: PracticePickInput): Candidate | undefined {
  const course = practiceCourse(
    input.items,
    input.edges,
    input.papers ?? [],
    input.tunables.number("B11"),
  );
  if (course.size === 0) return undefined;
  const beliefs = withTopicLayer(
    practiceBeliefs(course, input.history, input.tunables),
    input.items,
    input.edges,
    input.history,
    input.tunables,
  );
  const examDate =
    input.examDate ?? new Date(input.now.getTime() + input.tunables.number("C44") * MS_PER_DAY);
  const ctx = {
    now: input.now,
    examDate,
    items: course,
    beliefs,
    speedFactor: 1,
    focus: { gain: 1, accuracy: 1 },
    settings: settingsFromTunables(input.tunables),
    options: DEFAULT_OPTIONS,
    // Rank only what practice can show, so an item is not raised by a video
    // or drawing format it never gets (#171).
    formats: MARKED_PRACTICE_FORMATS,
    random: input.random ?? Math.random,
    ...(input.exams ? { exams: input.exams } : {}),
  };
  const candidates = scoreCandidates(ctx);
  // A lone item is still asked after a skip.
  const picked = candidates.find((c) => c.itemId !== input.exclude) ?? candidates[0];
  input.log?.({ at: input.now.toISOString(), picked, candidates });
  return picked;
}
