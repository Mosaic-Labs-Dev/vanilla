// Builds a course in a chat host in one go (ADR-0161, superseding the replay
// loop of ADR-0144 for chat). The server hands the chat model one recipe: the
// file texts, the instructions of every extraction step and the shape of the
// result. The model works through the files itself and sends the whole course
// map back, in one save or a few. The server checks everything that arrived,
// returns one list of fixes, and builds the course by running the unchanged
// extraction pipeline with a client that answers each step from the saved map.

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { utcNow, uuidv7 } from "../db/ids.js";
import type { LlmClient, LlmRequest } from "../llm/llm.js";
import { emptyMap } from "../map/types.js";
import type { Tunables } from "../tunables/tunables.js";
import { CLASSIFY_SYSTEM, DocumentKind } from "./classify.js";
import { pageListing, type UploadedDocument } from "./document.js";
import { INFER_SYLLABUS_SYSTEM } from "./emergent-syllabus.js";
import { CourseInputError, extractMap, type ExtractedCourse } from "./extract.js";
import {
  checkLectureItems,
  isLectureItemsRequest,
  itemIdPrefix,
  LECTURE_ITEMS_SYSTEM,
  LectureExtraction,
} from "./lecture-items.js";
import { LINK_CONFIDENCE_LEVELS, LINKS_SYSTEM } from "./links.js";
import { labelKey, MERGE_SYSTEM, numbersDiffer } from "./merge.js";
import {
  PAPER_GUESS_SYSTEM,
  PAPER_STRUCTURE_SYSTEM,
  PAPER_TAG_SYSTEM,
  PaperStructure,
  partsFrom,
} from "./past-papers.js";
import { SYLLABUS_SYSTEM, SyllabusContent } from "./syllabus.js";
import { lectureProblems } from "./validate.js";

// ---------------------------------------------------------------------------
// The shape the chat model sends back. Each part is the reply one pipeline
// step would have given, keyed by file, plus the item IDs that tie them up.

export const SubmittedFile = z.object({
  fileName: z.string(),
  kind: DocumentKind,
  /** The lecture number, or null. Lectures are ordered by it. */
  number: z.number().int().nullable(),
  /** The exam year for a past paper; otherwise null or the year the file is about. */
  year: z.number().int().nullable(),
});

export const SubmittedLecture = LectureExtraction.extend({ fileName: z.string() });

export const SubmittedInferredSyllabus = z.object({
  courseTitle: z.string(),
  topics: z.array(
    z.object({ fileName: z.string(), title: z.string().min(1), summary: z.string() }),
  ),
});

export const SubmittedDuplicate = z.object({
  /** The later item, which disappears into `sameAs`. */
  itemId: z.string(),
  /** The item from an earlier lecture that keeps its ID. */
  sameAs: z.string(),
  reason: z.string(),
});

export const SubmittedLink = z.object({
  from: z.string(),
  to: z.string(),
  confidence: z.union(
    LINK_CONFIDENCE_LEVELS.map((level) => z.literal(level)) as [
      z.ZodLiteral<0.95>,
      ...z.ZodLiteral<number>[],
    ],
  ),
  source: z.enum(["stated", "inferred"]),
  evidence: z.string().optional(),
  ambiguous: z.boolean(),
  reason: z.string(),
});

const StructurePart = PaperStructure.shape.questions.element.shape.parts.element;
export const SubmittedPaper = z.object({
  fileName: z.string(),
  sections: PaperStructure.shape.sections,
  questions: z
    .array(
      PaperStructure.shape.questions.element.extend({
        parts: z
          .array(
            StructurePart.extend({
              primary: z.array(z.string()),
              secondary: z.array(z.string()),
              /** When `primary` is empty: the one item the part most likely tests, or null. */
              guess: z.string().nullable(),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});

/** All or part of a course map. Later saves replace the parts they carry. */
export const CourseSubmission = z.object({
  files: z.array(SubmittedFile).optional(),
  syllabus: SyllabusContent.optional(),
  inferredSyllabus: SubmittedInferredSyllabus.optional(),
  lectures: z.array(SubmittedLecture).optional(),
  duplicates: z.array(SubmittedDuplicate).optional(),
  links: z.array(SubmittedLink).optional(),
  papers: z.array(SubmittedPaper).optional(),
});
export type CourseSubmission = z.infer<typeof CourseSubmission>;

/** Combines a stored draft with a new save. Lectures and papers are replaced by file. */
export function mergeSubmission(
  draft: CourseSubmission,
  update: CourseSubmission,
): CourseSubmission {
  const byFile = <T extends { fileName: string }>(old: T[] | undefined, next: T[] | undefined) => {
    if (!next) return old;
    const replaced = new Set(next.map((entry) => entry.fileName));
    return [...(old ?? []).filter((entry) => !replaced.has(entry.fileName)), ...next];
  };
  const merged: CourseSubmission = { ...draft };
  for (const key of ["files", "syllabus", "inferredSyllabus", "duplicates", "links"] as const) {
    if (update[key] !== undefined) (merged as Record<string, unknown>)[key] = update[key];
  }
  const lectures = byFile(draft.lectures, update.lectures);
  const papers = byFile(draft.papers, update.papers);
  if (lectures) merged.lectures = lectures;
  if (papers) merged.papers = papers;
  return merged;
}

// ---------------------------------------------------------------------------
// The recipe.

/** A file's text as every extraction step sees it. */
export function fileText(doc: UploadedDocument): string {
  return pageListing(doc.pages, new Map());
}

export interface CourseRecipe {
  text: string;
  /** Files whose text is in the recipe. */
  included: string[];
  /** Files left for the model to read with a later call, past the size budget. */
  deferred: string[];
}

/**
 * The files' texts, in folder order, until the next file would pass `budget`
 * characters. At least one file is always included. A null budget includes all.
 */
export function fileTexts(
  documents: UploadedDocument[],
  budget: number | null,
): { text: string; included: string[]; deferred: string[] } {
  const parts: string[] = [];
  const included: string[] = [];
  const deferred: string[] = [];
  let used = 0;
  for (const doc of documents) {
    const block =
      `### ${doc.name} (${doc.pages.length} pages; item IDs start "${itemIdPrefix(doc.name)}-")\n` +
      fileText(doc);
    if (
      budget !== null &&
      included.length > 0 &&
      (deferred.length || used + block.length > budget)
    ) {
      deferred.push(doc.name);
      continue;
    }
    parts.push(block);
    included.push(doc.name);
    used += block.length;
  }
  return { text: parts.join("\n\n"), included, deferred };
}

/** Each step's instructions without its own reply line, which the recipe replaces. */
function guidance(system: string): string {
  return system.split(/\nReply with only a JSON object/)[0]!.trim();
}

/** The whole build in one text: steps, output shape and file texts (ADR-0161). */
export function courseRecipe(documents: UploadedDocument[], budget: number | null): CourseRecipe {
  const files = fileTexts(documents, budget);
  const text = [
    "# Build the course in one go",
    "",
    "Read the course files below and work through the steps in order, yourself, without showing the work to the learner. " +
      "Then send the result with save_course. Pass the same `folder`, `course` and `skip` on every call.",
    "Send everything in one save_course call, or in several if it is too long for one message (for example a few " +
      "lectures per call, then links and papers). Each call keeps what was sent before; sending a part again " +
      "replaces it (lectures and papers are replaced per file). The course is built as soon as every part has " +
      "arrived and passes the checks. If save_course lists fixes, correct exactly those and send only the parts " +
      "they name.",
    "Where a step's guidance below shows a JSON reply, put that content in the save_course field the step names.",
    "",
    "## Step 1: files → `files`",
    guidance(CLASSIFY_SYSTEM),
    'For every file give {"fileName", "kind", "number", "year"}. Every past paper needs its exam year. ' +
      "Mark schemes, supervision sheets and a second syllabus are not supported yet: leave them out of `files` " +
      "and add their names to `skip` on every call instead. Files that are none of the kinds can be `other`.",
    "",
    "## Step 2: syllabus → `syllabus`",
    "Only when one file is the syllabus or course outline:",
    guidance(SYLLABUS_SYSTEM),
    'Send {"courseTitle", "academicYear", "examFormat", "topics": [{"id", "title", "summary", "lectures"}]}.',
    "",
    "## Step 3: lectures → `lectures`, one entry per lecture file",
    guidance(LECTURE_ITEMS_SYSTEM),
    'Each entry is {"fileName", "sections": [...], "items": [...]} with the fields above. Page numbers are the ' +
      '"--- page N ---" markers. "topicId" is a topic id from step 2, or null when there is no syllabus file. ' +
      "Each item's slug must be unique within its lecture: its ID is the file's prefix (shown with each file " +
      'below) followed by the slug, for example "l2-volume". Later steps refer to items by these IDs. ' +
      'The "sourceQuote" is checked against the cited pages (case, spacing and most punctuation are ignored; ' +
      "numbers and comparison signs are not): copy it, do not reword it.",
    "",
    "## Step 4: duplicates → `duplicates`",
    guidance(MERGE_SYSTEM),
    "Compare each item with the items of EARLIER lectures (in lecture-number order). For each one that is the " +
      'same idea send {"itemId": the later item, "sameAs": the earlier item, "reason": one short sentence}. ' +
      "Items with exactly the same label are merged anyway. Send [] if there are none.",
    "",
    "## Step 5: prerequisite links → `links`",
    guidance(LINKS_SYSTEM),
    "Here every item of every lecture is available. A prerequisite (`from`) must come from the same lecture " +
      'as `to` or an earlier one. For a "stated" link the target passage is the `to` item\'s sourceQuote: ' +
      "copy it into evidence. Use the earlier ID of a duplicate pair from step 4. Send [] if there are none.",
    "",
    "## Step 6: past papers → `papers`, one entry per past paper",
    guidance(PAPER_STRUCTURE_SYSTEM),
    "Then tag each part:",
    guidance(PAPER_TAG_SYSTEM),
    "For a part with no primary item:",
    guidance(PAPER_GUESS_SYSTEM),
    'Each entry is {"fileName", "sections": [{"name", "choose", "questionNumbers"}], "questions": [{"number", ' +
      '"share", "parts": [{"label", "text", "marks", "starts", "ends", "primary": [item ids], "secondary": ' +
      '[item ids], "guess": an item id when primary is empty, otherwise null}]}]}.',
    "",
    "## Step 7: no syllabus file only → `inferredSyllabus`",
    guidance(INFER_SYLLABUS_SYSTEM),
    'Send {"courseTitle", "topics": [{"fileName": the lecture file, "title", "summary"}]}, one topic per lecture.',
    "",
    "## Files",
    files.text,
    ...(files.deferred.length
      ? [
          "",
          "## Files to read",
          "These files did not fit in this reply. Call build_course with the same folder and `read` set to " +
            `their names (a few at a time) to get their text: ${files.deferred.join(", ")}.`,
        ]
      : []),
  ].join("\n");
  return { text, included: files.included, deferred: files.deferred };
}

// ---------------------------------------------------------------------------
// Checks. Every problem in what has arrived goes into one list.

function lectureOrder(files: z.infer<typeof SubmittedFile>[]): string[] {
  return files
    .filter((file) => file.kind === "lecture")
    .sort((a, b) => {
      if (a.number === null) return b.number === null ? 0 : 1;
      return b.number === null ? -1 : a.number - b.number;
    })
    .map((file) => file.fileName);
}

/** Item ID to its lecture file and label, from the lectures sent. */
function itemIndex(draft: CourseSubmission): Map<string, { fileName: string; label: string }> {
  const items = new Map<string, { fileName: string; label: string }>();
  for (const lecture of draft.lectures ?? []) {
    const prefix = itemIdPrefix(lecture.fileName);
    for (const item of lecture.items)
      items.set(`${prefix}-${item.slug}`, { fileName: lecture.fileName, label: item.label });
  }
  return items;
}

const shorten = (text: string) => {
  const trimmed = text.trim();
  return trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed;
};

/** Every problem in the parts sent so far, each naming its file and item. */
export function submissionFixes(documents: UploadedDocument[], draft: CourseSubmission): string[] {
  const parsed = CourseSubmission.safeParse(draft);
  if (!parsed.success) {
    return parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "save_course"}: ${issue.message}`,
    );
  }
  const fixes: string[] = [];
  const docs = new Map(documents.map((doc) => [doc.name, doc]));
  const files = draft.files;
  const kindOf = new Map(files?.map((f) => [f.fileName, f.kind]));

  if (files) {
    const seen = new Set<string>();
    for (const file of files) {
      if (!docs.has(file.fileName))
        fixes.push(`files: "${file.fileName}" is not in the folder (or is in \`skip\`).`);
      if (seen.has(file.fileName)) fixes.push(`files: "${file.fileName}" is listed twice.`);
      seen.add(file.fileName);
      if (file.kind === "past-paper" && file.year === null)
        fixes.push(`files: give the exam year of the past paper "${file.fileName}".`);
    }
    const syllabi = files.filter((f) => f.kind === "syllabus").map((f) => f.fileName);
    if (syllabi.length > 1)
      fixes.push(
        `files: only one syllabus is supported (found ${syllabi.join(", ")}). Keep one and add the others to \`skip\`.`,
      );
    const unsupported = files
      .filter((f) => f.kind === "mark-scheme" || f.kind === "supervision")
      .map((f) => f.fileName);
    if (unsupported.length)
      fixes.push(
        `files: mark schemes and supervision sheets are not supported yet. Add ${unsupported.join(", ")} to \`skip\` and leave them out of \`files\`.`,
      );
  }

  const topicIds = new Set(draft.syllabus?.topics.map((t) => t.id));
  if (draft.syllabus && topicIds.size !== draft.syllabus.topics.length)
    fixes.push("syllabus: two topics share an id. Give each topic its own id.");

  for (const lecture of draft.lectures ?? []) {
    const name = lecture.fileName;
    const doc = docs.get(name);
    if (!doc) {
      fixes.push(`lectures: "${name}" is not in the folder (or is in \`skip\`).`);
      continue;
    }
    if (kindOf.size && kindOf.get(name) !== "lecture")
      fixes.push(`lectures: "${name}" is not a lecture in \`files\`.`);
    const slugs = new Set<string>();
    for (const item of lecture.items) {
      if (slugs.has(item.slug))
        fixes.push(
          `${name}, item "${item.slug}": another item has the same slug. Make each slug unique.`,
        );
      slugs.add(item.slug);
      if (draft.syllabus && item.topicId !== null && !topicIds.has(item.topicId))
        fixes.push(
          `${name}, item "${item.slug}": topicId "${item.topicId}" is not a syllabus topic id. Use one of ${[...topicIds].join(", ")}, or null.`,
        );
    }
    const checked = checkLectureItems(doc, lecture, new Set(topicIds));
    const prefix = `${itemIdPrefix(name)}-`;
    const bySlug = new Map(lecture.items.map((item) => [prefix + item.slug, item]));
    for (const problem of lectureProblems(checked, doc.pages.length)) {
      if (problem.kind === "passage") {
        const item = bySlug.get(problem.itemId);
        fixes.push(
          `${name}, item "${item?.slug ?? problem.itemId}": sourceQuote not found on its pages ` +
            `(${item?.pages.join(", ")}): '${shorten(item?.sourceQuote ?? "")}'. Copy it exactly from one of those pages, or cite the page it is on.`,
        );
      } else if (problem.kind === "section") {
        fixes.push(
          `${name}, section "${problem.title}": its pages are out of order or past the last page (${doc.pages.length}).`,
        );
      } else if (problem.kind === "orphan") {
        const item = bySlug.get(problem.itemId);
        // An item in a section with bad pages is covered by that section's fix.
        if (item && lecture.sections[item.section]) continue;
        fixes.push(
          `${name}, item "${item?.slug ?? problem.itemId}": its section ${item?.section} does not exist. Give it the index of one of the lecture's sections.`,
        );
      }
    }
  }

  const items = itemIndex(draft);
  const order = files ? lectureOrder(files) : [];
  const position = (id: string) => order.indexOf(items.get(id)?.fileName ?? "");
  const known = (id: string) => items.has(id);
  const haveAllLectures =
    files !== undefined && order.every((f) => draft.lectures?.some((l) => l.fileName === f));

  for (const dup of draft.duplicates ?? []) {
    if (!haveAllLectures) break;
    for (const id of [dup.itemId, dup.sameAs])
      if (!known(id)) fixes.push(`duplicates: "${id}" is not an item ID.`);
    if (known(dup.itemId) && known(dup.sameAs) && position(dup.sameAs) >= position(dup.itemId))
      fixes.push(
        `duplicates: "${dup.sameAs}" must come from a lecture before the one of "${dup.itemId}".`,
      );
  }
  const survivor = survivorOf(draft);
  for (const [i, link] of (draft.links ?? []).entries()) {
    if (!haveAllLectures) break;
    const where = `links[${i}] (${link.from} → ${link.to})`;
    const unknown = [link.from, link.to].filter((id) => !known(id));
    if (unknown.length) {
      fixes.push(`${where}: ${unknown.map((id) => `"${id}"`).join(" and ")} is not an item ID.`);
      continue;
    }
    if (survivor(link.from) === survivor(link.to))
      fixes.push(`${where}: an item can't be its own prerequisite.`);
    else if (position(link.from) > position(link.to))
      fixes.push(
        `${where}: the prerequisite must come from the same lecture as the target or an earlier one.`,
      );
  }

  for (const paper of draft.papers ?? []) {
    const name = paper.fileName;
    if (!docs.has(name)) {
      fixes.push(`papers: "${name}" is not in the folder (or is in \`skip\`).`);
      continue;
    }
    if (kindOf.size && kindOf.get(name) !== "past-paper")
      fixes.push(`papers: "${name}" is not a past paper in \`files\`.`);
    const ids = partsFrom(paper).map((part) => part.id);
    const repeated = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (repeated.length)
      fixes.push(
        `${name}: part ${[...new Set(repeated)].join(", ")} appears more than once. Give each part its own label.`,
      );
    if (!haveAllLectures) continue;
    paper.questions
      .flatMap((q) => q.parts)
      .forEach((part, i) => {
        const named = [...part.primary, ...part.secondary, ...(part.guess ? [part.guess] : [])];
        for (const id of named.filter((id) => !known(id)))
          fixes.push(`${name}, part ${ids[i]}: "${id}" is not an item ID.`);
      });
  }
  return fixes;
}

/** What is still to send before the course can be built. */
export function missingParts(documents: UploadedDocument[], draft: CourseSubmission): string[] {
  const missing: string[] = [];
  const files = draft.files ?? [];
  const listed = new Set(files.map((f) => f.fileName));
  const unlisted = documents.map((d) => d.name).filter((n) => !listed.has(n));
  if (!draft.files) return ["files (step 1)", "then every later step"];
  if (unlisted.length) missing.push(`files: an entry for ${unlisted.join(", ")}`);
  const of = (kind: string) => files.filter((f) => f.kind === kind).map((f) => f.fileName);
  const lectures = of("lecture");
  if (!lectures.length) missing.push("files: at least one lecture");
  if (of("syllabus").length && !draft.syllabus) missing.push("syllabus (step 2)");
  const sent = new Set(draft.lectures?.map((l) => l.fileName));
  const lectureGap = lectures.filter((n) => !sent.has(n));
  if (lectureGap.length) missing.push(`lectures: ${lectureGap.join(", ")}`);
  if (!draft.duplicates) missing.push("duplicates (step 4; [] if none)");
  if (!draft.links) missing.push("links (step 5; [] if none)");
  const papers = new Set(draft.papers?.map((p) => p.fileName));
  const paperGap = of("past-paper").filter((n) => !papers.has(n));
  if (paperGap.length) missing.push(`papers: ${paperGap.join(", ")}`);
  if (!of("syllabus").length) {
    const named = new Set(draft.inferredSyllabus?.topics.map((t) => t.fileName));
    const gap = lectures.filter((n) => !named.has(n));
    if (!draft.inferredSyllabus || gap.length)
      missing.push(
        `inferredSyllabus (step 7)${gap.length ? `: a topic for ${gap.join(", ")}` : ""}`,
      );
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Building: the unchanged pipeline, with each step answered from the draft.

/** The item a sent ID ends up as, following the duplicates sent. */
function survivorOf(draft: CourseSubmission): (id: string) => string {
  const sameAs = new Map(draft.duplicates?.map((d) => [d.itemId, d.sameAs]));
  return (id) => {
    const seen = new Set<string>();
    while (sameAs.has(id) && !seen.has(id)) {
      seen.add(id);
      id = sameAs.get(id)!;
    }
    return id;
  };
}

/** Lines of an item list, "id | label | ...", after a heading line, up to a blank line. */
function idsAfter(content: string, heading: RegExp): string[] {
  const lines = content.split("\n");
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return [];
  const ids: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) break;
    ids.push(line.split(" | ")[0]!.split(": ")[0]!.trim());
  }
  return ids;
}

class UnexpectedRequest extends Error {}

/**
 * A model client that answers each extraction request from the sent course
 * map. Requests arrive in the pipeline's order: past papers one at a time,
 * so their tagging follows their structure.
 */
export function submissionClient(
  documents: UploadedDocument[],
  draft: CourseSubmission,
): LlmClient {
  const items = itemIndex(draft);
  const toSurvivor = survivorOf(draft);
  // An ID the pipeline merged away: follow the sent duplicates, then an
  // exact-label merge the pipeline made on its own.
  const resolve = (id: string, offered: Set<string>): string => {
    if (offered.has(id)) return id;
    const via = toSurvivor(id);
    if (offered.has(via)) return via;
    const label = items.get(via)?.label;
    if (label === undefined) return via;
    const same = [...offered].find((other) => {
      const otherLabel = items.get(other)?.label;
      return (
        otherLabel !== undefined &&
        labelKey(otherLabel) === labelKey(label) &&
        !numbersDiffer(otherLabel, label)
      );
    });
    return same ?? via;
  };
  const papers = documents
    .filter((doc) => draft.papers?.some((p) => p.fileName === doc.name))
    .map((doc) => ({
      listing: fileText(doc),
      paper: draft.papers!.find((p) => p.fileName === doc.name)!,
    }));
  let paper: z.infer<typeof SubmittedPaper> | undefined;

  const answer = (request: LlmRequest): unknown => {
    const content = request.messages.map((m) => m.content).join("\n");
    switch (request.system) {
      case CLASSIFY_SYSTEM: {
        const name = /^File name: (.*)$/m.exec(content)?.[1];
        const file = draft.files?.find((f) => f.fileName === name);
        if (!file) break;
        return {
          kind: file.kind,
          title: "",
          description: "",
          year: file.year,
          number: file.number,
          numberEnd: null,
          confidence: 1,
          reason: "Classified in chat.",
        };
      }
      case SYLLABUS_SYSTEM:
        if (!draft.syllabus) break;
        return draft.syllabus;
      case LECTURE_ITEMS_SYSTEM: {
        const lecture = draft.lectures?.find((l) => isLectureItemsRequest(request, l.fileName));
        if (!lecture) break;
        return { sections: lecture.sections, items: lecture.items };
      }
      case MERGE_SYSTEM: {
        const ids = [...content.matchAll(/^New item: (\S+) \|/gm)].map((m) => m[1]!);
        const sameAs = new Map(draft.duplicates?.map((d) => [d.itemId, d]));
        return {
          decisions: ids.map((itemId) => ({
            itemId,
            sameAs: sameAs.has(itemId) ? toSurvivor(itemId) : null,
            reason: sameAs.get(itemId)?.reason ?? "Not the same idea.",
          })),
        };
      }
      case LINKS_SYSTEM: {
        const targets = new Set(idsAfter(content, /^Target items, from /));
        const offered = new Set([...idsAfter(content, /^Earlier items /), ...targets]);
        return {
          links: (draft.links ?? []).flatMap((link) => {
            const to = resolve(link.to, offered);
            if (!targets.has(to)) return [];
            return [{ ...link, from: resolve(link.from, offered), to }];
          }),
        };
      }
      case INFER_SYLLABUS_SYSTEM: {
        const topics = [...content.matchAll(/^Lecture (\d+): (.*) \(\d+ items\)/gm)].flatMap(
          (m) => {
            const topic = draft.inferredSyllabus?.topics.find((t) => t.fileName === m[2]);
            return topic
              ? [{ index: Number(m[1]), title: topic.title, summary: topic.summary }]
              : [];
          },
        );
        return { courseTitle: draft.inferredSyllabus?.courseTitle ?? "", topics };
      }
      case PAPER_STRUCTURE_SYSTEM: {
        paper = papers.find((p) => p.listing === content)?.paper;
        if (!paper) break;
        return {
          sections: paper.sections,
          questions: paper.questions.map((q) => ({
            ...q,
            parts: q.parts.map(({ primary: _p, secondary: _s, guess: _g, ...part }) => part),
          })),
        };
      }
      case PAPER_TAG_SYSTEM:
      case PAPER_GUESS_SYSTEM: {
        if (!paper) break;
        const offered = new Set(idsAfter(content, /^Items:$/));
        const ids = partsFrom(paper).map((part) => part.id);
        const parts = paper.questions.flatMap((q) => q.parts);
        if (request.system === PAPER_TAG_SYSTEM) {
          return {
            parts: parts.map((part, i) => ({
              partId: ids[i]!,
              primary: part.primary.map((id) => resolve(id, offered)),
              secondary: part.secondary.map((id) => resolve(id, offered)),
            })),
          };
        }
        const asked = new Set(idsAfter(content, /^Parts:$/));
        return {
          parts: parts.flatMap((part, i) =>
            asked.has(ids[i]!) && part.guess
              ? [{ partId: ids[i]!, itemId: resolve(part.guess, offered) }]
              : [],
          ),
        };
      }
    }
    throw new UnexpectedRequest("A step of the build has no part in the saved course map.");
  };
  return {
    async complete(request) {
      return { text: JSON.stringify(answer(request)) };
    },
  };
}

/** The draft stored between saves, per learner and course. */
export class CourseDrafts {
  constructor(
    private readonly db: DatabaseSync,
    private readonly learnerId: string,
  ) {}

  private key(course: string): string {
    return `draft:${course}`;
  }

  get(course: string, folder: string): CourseSubmission {
    const row = this.db
      .prepare("SELECT reply FROM course_build_replies WHERE learner_id = ? AND request_hash = ?")
      .get(this.learnerId, this.key(course));
    if (typeof row?.reply !== "string") return {};
    const stored = JSON.parse(row.reply) as { folder: string; draft: CourseSubmission };
    // A draft for another folder does not carry over.
    return stored.folder === folder ? stored.draft : {};
  }

  put(course: string, folder: string, draft: CourseSubmission): void {
    const now = utcNow();
    this.db
      .prepare(
        `INSERT INTO course_build_replies (id, learner_id, request_hash, reply, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (learner_id, request_hash) DO UPDATE SET reply = excluded.reply, updated_at = excluded.updated_at`,
      )
      .run(uuidv7(), this.learnerId, this.key(course), JSON.stringify({ folder, draft }), now, now);
  }

  clear(course: string): void {
    this.db
      .prepare("DELETE FROM course_build_replies WHERE learner_id = ? AND request_hash = ?")
      .run(this.learnerId, this.key(course));
  }
}

export type SaveOutcome =
  | { status: "fix"; fixes: string[]; missing: string[] }
  | { status: "incomplete"; missing: string[] }
  | { status: "built"; items: number; edges: number };

/**
 * Adds a save to the stored draft, checks it and builds the course once
 * every part has arrived. The draft is kept until the course is saved.
 */
export async function saveCoursePart(
  documents: UploadedDocument[],
  drafts: CourseDrafts,
  target: { course: string; folder: string },
  update: CourseSubmission,
  save: (course: ExtractedCourse) => Promise<void>,
  options: { tunables?: Tunables } = {},
): Promise<SaveOutcome> {
  const draft = mergeSubmission(drafts.get(target.course, target.folder), update);
  drafts.put(target.course, target.folder, draft);
  const fixes = submissionFixes(documents, draft);
  const missing = missingParts(documents, draft);
  if (fixes.length) return { status: "fix", fixes, missing };
  if (missing.length) return { status: "incomplete", missing };
  try {
    const map = await extractMap(submissionClient(documents, draft), documents, emptyMap(), {
      embedder: null,
      ...(options.tunables ? { tunables: options.tunables } : {}),
      confirmFiles: async (choices) => choices,
      confirmInferred: async () => true,
      save,
    });
    drafts.clear(target.course);
    return { status: "built", items: map.items.length, edges: map.edges.length };
  } catch (error) {
    if (error instanceof UnexpectedRequest || error instanceof CourseInputError)
      return { status: "fix", fixes: [error.message], missing: [] };
    throw error;
  }
}
