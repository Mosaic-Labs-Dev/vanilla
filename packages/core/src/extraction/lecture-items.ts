// Extraction step 2: turn a lecture into items (ADR-0050).
//
// One request per lecture (tunable C35). The model returns the lecture's
// sections and the items in each, every item with the pages it came from, a
// quote from them and one example question. Code then checks:
// - grounding: the quote really appears on the cited pages;
// - coverage: every section produced at least one item (A5).
// Problems are flagged for re-extraction and hand-checking, never silently kept.

import { z } from "zod";
import { completeJson, type InvalidReply } from "../llm/json.js";
import type { LlmClient, LlmRequest } from "../llm/llm.js";
import type { Item } from "../map/types.js";
import type { UploadedDocument } from "./document.js";
import type { SyllabusTopic } from "./syllabus.js";

const ExtractedSection = z.object({
  title: z.string().min(1),
  firstPage: z.number().int().positive(),
  lastPage: z.number().int().positive(),
});

const ExtractedItem = z.object({
  /** Short lowercase-hyphenated name; code makes it unique. */
  slug: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string().min(1),
  /** Index into `sections`. */
  section: z.number().int().nonnegative(),
  /** The subtopic the item belongs to: a named idea that has several items in it. */
  subtopic: z.string().min(1),
  pages: z.array(z.number().int().positive()).min(1),
  sourceQuote: z.string().min(1),
  exampleQuestion: z.string().min(1),
  /** ID of the syllabus topic it belongs to, or null. */
  topicId: z.string().nullable(),
});

export const LectureExtraction = z.object({
  sections: z.array(ExtractedSection).min(1),
  items: z.array(ExtractedItem),
});
export type LectureExtraction = z.infer<typeof LectureExtraction>;

export interface SectionResult {
  title: string;
  firstPage: number;
  lastPage: number;
  itemIds: string[];
}

export interface LectureItems {
  fileName: string;
  sections: SectionResult[];
  items: Item[];
  /** Items whose quote was not found on the cited pages. */
  ungrounded: string[];
  /** Sections that produced no item (A5). */
  uncoveredSections: string[];
}

/** The instructions for step 2. Exported so caches can tell when they change. */
export const LECTURE_ITEMS_SYSTEM = `You turn one lecture into testable items for an exam tutor.

Items must be atomic: one idea that one short question can test on its own, such as one
definition, one assumption, one step or result of a model, one prediction, or one empirical
finding with its method. The test: if you can think of several questions about it that each
check something different, it is a subtopic, not an item, so split it into those separate items.
For example, "the discrimination coefficient" is a subtopic. Its items include the definition
of the coefficient, how it enters the employer's hiring decision, the wage gap it implies, and
why competition may erode it.

Group items under subtopics (the named ideas of the lecture), and subtopics under the lecture's
sections (its own headings, with page ranges). Each item comes with one example question that
tests only that item, the pages it comes from, and a short quote copied exactly from those pages.
Skip title pages, outlines, reading lists and administrative slides.

Reply with only a JSON object:
{"sections": [{"title": string, "firstPage": number, "lastPage": number}],
 "items": [{"slug": short-lowercase-hyphenated, "label": short name, "section": index into sections,
            "subtopic": the subtopic's name, "pages": [numbers], "sourceQuote": exact text from those pages,
            "exampleQuestion": string, "topicId": one of the topic ids given, or null}]}`;

/** Whether a model request asks for the items of the named lecture. */
export function isLectureItemsRequest(request: LlmRequest, fileName: string): boolean {
  return (
    request.system === LECTURE_ITEMS_SYSTEM &&
    request.messages.some((m) => m.content.includes(`\n\nLecture file: ${fileName}\n\n`))
  );
}

/** Extracts the items of one lecture and checks them. */
export async function extractLectureItems(
  llm: LlmClient,
  lecture: UploadedDocument,
  topics: SyllabusTopic[],
  invalidReply?: InvalidReply,
): Promise<LectureItems> {
  const topicList = topics.map((t) => `- ${t.id}: ${t.title}`).join("\n");
  const text = lecture.pages.map((page, i) => `--- page ${i + 1} ---\n${page}`).join("\n");
  const extraction = await completeJson(
    llm,
    {
      system: LECTURE_ITEMS_SYSTEM,
      messages: [
        {
          role: "user",
          content: `Syllabus topics:\n${topicList}\n\nLecture file: ${lecture.name}\n\n${text}`,
        },
      ],
      maxTokens: 64000,
    },
    LectureExtraction,
    { invalidReply },
  );
  return checkLectureItems(lecture, extraction, new Set(topics.map((t) => t.id)));
}

/** The code checks on a lecture's extraction. Exported for testing. */
export function checkLectureItems(
  lecture: UploadedDocument,
  extraction: LectureExtraction,
  topicIds: Set<string>,
): LectureItems {
  const prefix = itemIdPrefix(lecture.name);
  const usedIds = new Set<string>();
  const sections: SectionResult[] = extraction.sections.map((s) => ({ ...s, itemIds: [] }));
  const items: Item[] = [];
  const ungrounded: string[] = [];

  for (const extracted of extraction.items) {
    const id = uniqueId(`${prefix}-${extracted.slug}`, usedIds);
    const pages = extracted.pages.filter((p) => p <= lecture.pages.length);
    items.push({
      id,
      label: extracted.label,
      subtopic: extracted.subtopic,
      sourceQuote: extracted.sourceQuote,
      exampleQuestion: extracted.exampleQuestion,
      source: { fileName: lecture.name, pages: pages.length ? pages : [1] },
      ...(extracted.topicId && topicIds.has(extracted.topicId)
        ? { topicId: extracted.topicId }
        : {}),
    });
    if (!quoteAppears(extracted.sourceQuote, pages, lecture)) ungrounded.push(id);
    sections[extracted.section]?.itemIds.push(id);
  }

  return {
    fileName: lecture.name,
    sections,
    items,
    ungrounded,
    uncoveredSections: sections.filter((s) => s.itemIds.length === 0).map((s) => s.title),
  };
}

/**
 * Check for a fragment on a cited page, allowing for PDF layout and ligatures.
 * A match alone cannot establish that the page supports a claim (ADR-0081).
 *
 * Case, spacing, line breaks, word hyphenation and most punctuation are
 * ignored. Comparison signs, a sign or decimal point next to a digit, and the
 * gap between two separate numbers are kept, and a number at either end of the
 * quote must be whole on the page. Commas are ignored because "1,5" may be a
 * decimal comma or a list, and "1,000" a thousands separator; a quote that
 * differs from the page only there still matches.
 */
export function quoteAppears(quote: string, pages: number[], lecture: UploadedDocument): boolean {
  const needle = normaliseQuoteText(quote);
  // Preserve the requirement for text or a digit, even when symbols survive.
  if (!/[\p{L}\p{N}]/u.test(needle) && !needle.includes(LIGATURE)) return false;
  // A number at either end of the quote must be whole on the page: "x < 1"
  // is not supported by "x < 1.5" or "x < 10", nor "1 > x" by "-1 > x".
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const start = /^[\ue000]?[\ue001]?\p{N}/u.test(needle) ? `(?<![\\p{N}${MINUS}${POINT}])` : "";
  const end = /\p{N}$/u.test(needle) ? `(?![\\p{N}${POINT}])` : "";
  const pattern = new RegExp(start + escaped + end, "u");
  return pages.some((p) => pattern.test(normaliseQuoteText(lecture.pages[p - 1] ?? "")));
}

// Stands in for a ligature (fi, fl, ff, ffi, ffl), however the PDF encoded it.
const LIGATURE = "\u0001";
// Private-use stand-ins for a sign and a decimal point next to a digit.
const MINUS = "\ue000";
const POINT = "\ue001";
const GAP = "\ue002";

/**
 * The form quotes and pages are compared in: case, white space, most symbols
 * and PDF artefacts removed. Used by the grounding check and by model
 * evaluation to locate a quote (#831).
 */
export function normaliseQuoteText(text: string): string {
  return (
    text
      // Compose after joining split comparisons so <= with a combining slash
      // becomes ≰. Together NFKD and NFC also expand ligatures such as "ﬁ".
      .normalize("NFKD")
      // Keep the arrowhead in -> distinct from a greater-than comparison.
      .replace(/[-−]>/g, "→")
      // Keep each comparison in one character so a fragment ending in "<"
      // cannot match the start of "<=", even when a PDF wraps between signs.
      .replace(/<\s*=/g, "≤")
      .replace(/>\s*=/g, "≥")
      // A detached ! can start !=. Keep the attached factorial in "n! ="
      // separate so a quote can still start at the equals sign.
      .replace(/(?<!\S)!\s*=/g, "≠")
      .replace(/!(?!\s*=)/g, "")
      // A PDF may put the combining slash before the comparison it negates.
      .replace(/\u0338\s*([<=>≤≥])/g, "$1\u0338")
      .replace(/([<=>≤≥])\s+\u0338/g, "$1\u0338")
      .normalize("NFC")
      .toLowerCase()
      // Some PDFs encode a ligature as a control character instead.
      // eslint-disable-next-line no-control-regex -- matching control characters is the point
      .replace(/[\u0000-\u0008\u000e-\u001f]/g, LIGATURE)
      .replace(/ffi|ffl|ff|fi|fl/g, LIGATURE)
      // Numbers keep their sign and decimal point, so "-1" and "1.5" cannot
      // match "1" and "15". Any dash (hyphen, minus, en dash) directly before
      // a digit counts as a sign, so hyphenated words still match across a
      // line wrap. A point counts only before a digit, so a full stop ending a
      // quote is still ignored. Commas are dropped: "1,000" and "1,5" are
      // ambiguous between a thousands separator and a decimal comma.
      // Two numbers separated by white space stay two numbers: "2019 15" is
      // not "201915".
      .replace(/(?<=\p{N})[,.]?\s+(?=\p{N})/gu, GAP)
      // A spaced dash can introduce a list. Treat it as a sign after a
      // comparison, or when the source uses an explicit mathematical minus.
      .replace(/(?<=[<=>≤≥]\s*)[-–]\s+(?=[.·]?\p{N})/gu, MINUS)
      .replace(/(?:\u2212\s*|[-\u2010-\u2013\ufe63\uff0d])(?=[.·]?\p{N})/gu, MINUS)
      .replace(/[.·](?=\p{N})/gu, POINT)
      // Keep equality and ordering signs, including ≮, ≯ and ⩽, and the
      // number markers above. Continue ignoring other symbols and PDF separators.
      .replace(
        // eslint-disable-next-line no-control-regex -- keeps the ligature marker
        /[^\p{L}\p{N}\u0001\ue000-\ue002!<=>→\u2243-\u2281\u22d6-\u22e9\u2a66-\u2abc]+/gu,
        "",
      )
  );
}

/** The start of every item ID from a lecture file: `<prefix>-<slug>`. */
export function itemIdPrefix(fileName: string): string {
  return slugify(fileName.replace(/\.pdf$/i, ""));
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}
