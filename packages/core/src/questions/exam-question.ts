// A whole exam question in several parts (ADR-0169). The mark layout comes from
// the course's own papers. Their wording is never sent to the model: a paper may
// be saved for timed conditions or have no choice yet (ADR-0044).

import { z } from "zod";
import type { StoredPaper } from "../db/map-store.js";
import { completeJson } from "../llm/json.js";
import type { LlmClient } from "../llm/llm.js";
import type { Edge, Item } from "../map/types.js";
import { loadPrompt } from "../prompts/prompts.js";
import { RubricPart } from "../queue/types.js";
import { containsMarkingField } from "../queue/visible.js";
import { sourceCoverage } from "./wording-overlap.js";

const PROMPT = loadPrompt("exam-question", 1);
const text = z.string().regex(/\S/, "Expected non-blank text");

export const ExamPart = z.strictObject({
  /** The part's marks: what its rubric adds up to. */
  marks: z.number().positive(),
  prompt: text,
  /** The generator's estimate in logits (C4). */
  difficulty: z.number(),
  rubric: z.array(RubricPart).min(1),
});
export const ExamSpec = z.strictObject({
  version: z.literal(1),
  stem: text,
  parts: z.array(ExamPart).min(1),
});
export type ExamSpec = z.infer<typeof ExamSpec>;

/** (a), (b), … as printed beside a part. */
export const partLabel = (index: number) => `(${String.fromCharCode(97 + index)})`;

/**
 * The marks per part of every question in the papers whose parts all have
 * printed marks. Nothing else about a paper is used.
 */
export function examLayouts(papers: readonly StoredPaper[]): number[][] {
  return papers.flatMap((paper) => {
    const questions = new Map<string, (number | null)[]>();
    for (const part of paper.parts)
      questions.set(part.question, [...(questions.get(part.question) ?? []), part.marks ?? null]);
    return [...questions.values()].filter((marks): marks is number[] =>
      marks.every((m) => m !== null && m > 0),
    );
  });
}

/**
 * The topics a question may draw on: one per part, sampled by the marks each
 * carries in the exam (ADR-0059), with the topics directly linked to them. The
 * links give the generator topics that belong together.
 */
export function examTopics<T extends Pick<Item, "id">>(
  items: readonly T[],
  edges: readonly Pick<Edge, "from" | "to">[],
  marks: ReadonlyMap<string, number>,
  parts: number,
  random: () => number,
): T[] {
  const left = items.map((item) => ({ item, weight: marks.get(item.id) ?? 0 }));
  const chosen = new Set<string>();
  while (chosen.size < parts && left.length > 0) {
    let draw = random() * left.reduce((sum, { weight }) => sum + weight, 0);
    const index = left.findIndex(({ weight }) => (draw -= weight) < 0);
    chosen.add(left.splice(index < 0 ? left.length - 1 : index, 1)[0]!.item.id);
  }
  const pool = new Set(chosen);
  for (const { from, to } of edges) {
    if (chosen.has(from)) pool.add(to);
    if (chosen.has(to)) pool.add(from);
  }
  return items.filter((item) => pool.has(item.id));
}

export interface ExamRequest {
  topics: readonly (Pick<Item, "id" | "label"> & { sourceQuote: string })[];
  /** The marks for each part, in order. */
  layout: readonly number[];
  /** Exam questions already set, as shown to the learner. */
  earlier: readonly string[];
  /** The papers' own parts. Compared in code only, never sent. */
  published: readonly string[];
}

const sum = (rubric: readonly { marks: number }[]) => rubric.reduce((n, r) => n + r.marks, 0);

export async function generateExamQuestion(llm: LlmClient, input: ExamRequest): Promise<ExamSpec> {
  // Temporary IDs keep the learner's map identifiers local.
  const ids = new Map(input.topics.map((topic, i) => [`t${i + 1}`, topic.id]));
  const part = z.strictObject({
    prompt: text,
    difficulty: z.number(),
    rubric: z
      .array(z.strictObject({ topic: z.string(), marks: z.number().positive(), criteria: text }))
      .min(1),
  });
  const schema = z
    .strictObject({ stem: text, parts: z.array(part) })
    .refine(
      ({ parts }) => parts.length === input.layout.length,
      "Write exactly one part for each entry of partMarks",
    )
    .refine(
      ({ parts }) =>
        // Thirds and the like don't add up exactly in floating point.
        parts.every((p, i) => Math.abs(sum(p.rubric) - input.layout[i]!) < 1e-9),
      "The marks in each part's rubric must add up to its entry in partMarks",
    )
    .refine(
      ({ parts }) =>
        parts.every(
          ({ rubric }) =>
            rubric.every((r) => ids.has(r.topic)) &&
            new Set(rubric.map((r) => r.topic)).size === rubric.length,
        ),
      "Use only the supplied topic ids, each at most once in a part",
    )
    .refine(
      ({ parts }) =>
        ids.size < 2 || new Set(parts.flatMap((p) => p.rubric.map((r) => r.topic))).size > 1,
      "Combine at least two topics across the question",
    )
    .refine(({ stem, parts }) => {
      const shown = [stem, ...parts.map((p) => p.prompt)].join("\n");
      return (
        !containsMarkingField(shown) &&
        parts.every((p) => p.rubric.every((r) => !shown.includes(r.criteria.trim())))
      );
    }, "Keep the marking criteria private")
    .refine(({ stem, parts }) => {
      const shown = [stem, ...parts.map((p) => p.prompt)].join("\n");
      return input.published.every((source) => {
        const coverage = sourceCoverage(source, shown);
        return !coverage || coverage.matched < coverage.total;
      });
    }, "Write an original question, not a published one");
  const reply = await completeJson(
    llm,
    {
      system: PROMPT.text,
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            topics: input.topics.map(({ label, sourceQuote }, i) => ({
              id: `t${i + 1}`,
              label,
              sourceQuote,
            })),
            partMarks: input.layout,
            earlierQuestions: input.earlier,
          }),
        },
      ],
    },
    schema,
    { wholeReply: true },
  );
  return ExamSpec.parse({
    version: 1,
    stem: reply.stem,
    parts: reply.parts.map(({ prompt, difficulty, rubric }, i) => ({
      marks: input.layout[i]!,
      prompt,
      difficulty,
      rubric: rubric.map(({ topic, marks, criteria }) => ({
        itemId: ids.get(topic)!,
        marks,
        criteria,
      })),
    })),
  });
}

/** The question as the learner reads it. */
export function examText(spec: ExamSpec): string {
  return [spec.stem, ...spec.parts.map((p, i) => `${partLabel(i)} ${p.prompt}`)].join("\n\n");
}
