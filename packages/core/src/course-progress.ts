// Progress through a whole course, for the learner to see (ADR-0040, ADR-0167):
// how much has been tested, section by section, in the order of the course.

import type { Item } from "./map/types.js";
import { testedShare, type TestedCount } from "./model/tested-share.js";

/** One item with the evidence behind it. */
export interface ItemStanding {
  item: Pick<Item, "id" | "label" | "topicId" | "subtopic">;
  /** Marked answers on the item. */
  attempts: number;
  /** Estimated chance of a fully right answer now, 0 to 1. */
  chanceNow: number;
}

export interface CourseProgressTopic {
  topic: string;
  attempts: number;
  /** Null until the topic is tested: before that the estimate is only a starting guess (ADR-0038). */
  chanceNow: number | null;
}

export interface CourseProgressSection extends TestedCount {
  /** The section's name, or null for topics the course puts in none. */
  name: string | null;
  topics: CourseProgressTopic[];
}

export interface CourseProgress {
  overall: TestedCount;
  /** Mean estimate over the tested topics only. Null when none is tested. */
  chanceOnTested: number | null;
  /** Share of the expected exam marks on tested topics (ADR-0059). Null without a past paper. */
  marksTested: number | null;
  sections: CourseProgressSection[];
}

export function courseProgress(
  standings: readonly ItemStanding[],
  /** Expected marks per item, when past papers say anything about them. */
  marks?: ReadonlyMap<string, number>,
): CourseProgress {
  // A subtopic belongs to its topic, so the same name in two topics is two sections.
  const keyOf = ({ item }: ItemStanding) =>
    JSON.stringify([item.topicId ?? null, item.subtopic ?? null]);
  const groups = new Map<string, ItemStanding[]>();
  for (const s of standings) groups.set(keyOf(s), [...(groups.get(keyOf(s)) ?? []), s]);
  const tested = standings.filter((s) => s.attempts > 0);
  const { overall, topics: counts } = testedShare(
    standings.map((s) => ({ id: s.item.id, topicId: keyOf(s) })),
    tested.map((s) => s.item.id),
  );
  const sum = (list: readonly ItemStanding[], value: (s: ItemStanding) => number) =>
    list.reduce((total, s) => total + value(s), 0);
  const marksOf = (s: ItemStanding) => marks?.get(s.item.id) ?? 0;
  const allMarks = sum(standings, marksOf);
  return {
    overall,
    chanceOnTested: tested.length ? sum(tested, (s) => s.chanceNow) / tested.length : null,
    marksTested: allMarks > 0 ? sum(tested, marksOf) / allMarks : null,
    sections: counts.map(({ topicId: key, ...count }) => {
      const members = groups.get(key!)!;
      const { subtopic, topicId } = members[0]!.item;
      return {
        name: subtopic ?? topicId ?? null,
        ...count,
        topics: members.map(({ item, attempts, chanceNow }) => ({
          topic: item.label,
          attempts,
          chanceNow: attempts ? chanceNow : null,
        })),
      };
    }),
  };
}
