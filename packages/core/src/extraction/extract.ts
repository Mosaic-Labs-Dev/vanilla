// Initial upload, ADR-0050 and ADR-0085. Core owns the sequence, including
// validation before publication. The host supplies file and review interfaces.
import { z } from "zod";
import type { LlmClient } from "../llm/llm.js";
import { CourseMap } from "../map/types.js";
import { loadTunables, type Tunables } from "../tunables/tunables.js";
import { checkpointKey, tunablesFingerprint, type CheckpointStore } from "./checkpoints.js";
import { classifyDocument, DocumentKind, findGaps, type Gap } from "./classify.js";
import type { SourceFilePages } from "../db/source-pages.js";
import type { UploadedDocument } from "./document.js";
import { inferSyllabus } from "./emergent-syllabus.js";
import { extractLectureItems, type LectureItems } from "./lecture-items.js";
import { checkLinks, proposeLinks } from "./links.js";
import { mergeLectureItems, type Embedder, type MergeRecord } from "./merge.js";
import {
  applyGuessAnswers,
  guessedTags,
  readPastPaper,
  type GuessedTag,
  type PaperResult,
} from "./past-papers.js";
import { STEP_CONTRACTS, type CheckpointedStep } from "./step-contracts.js";
import { readSyllabus, type Syllabus } from "./syllabus.js";
import { lectureProblems, validateExtractedMap, type MapProblem } from "./validate.js";

const FileChoice = z.strictObject({
  fileName: z.string(),
  kind: DocumentKind,
  number: z.number().int().nullable(),
  year: z.number().int().nullable(),
  /**
   * The student's choice for a past paper (ADR-0044): saved for timed conditions,
   * or direct practice allowed. Absent or null means not chosen yet, and the
   * paper is withheld from practice. Never preselected (C30).
   */
  reservation: z.enum(["timed", "practice"]).nullable().optional(),
});
export type FileChoice = z.infer<typeof FileChoice>;

export interface ExtractedCourse {
  map: CourseMap;
  files: FileChoice[];
  syllabus: Syllabus;
  /** A5 gaps for re-extraction, including the source of each empty section. */
  uncoveredSections: { fileName: string; title: string; firstPage: number; lastPage: number }[];
  merges: MergeRecord[];
  linkLog: string[];
  papers: PaperResult[];
  /** Each uploaded file's page text, so the lesson review can cite it later (#707). */
  sourcePages: SourceFilePages[];
}

export type ExtractionStep =
  "classify" | "syllabus" | "items" | "merge" | "links" | "validate" | "papers";

export interface ExtractionOptions {
  tunables?: Tunables;
  /** Use the local embedder (ADR-0073). Tests can use the label shortlist alone. */
  embedder?: Embedder | null;
  progress?: (step: ExtractionStep) => void | Promise<void>;
  /** The web adapter returns edits in upload order. Never accept new file names. */
  confirmFiles?: (choices: FileChoice[], gaps: Gap[]) => Promise<unknown>;
  confirmInferred?: (syllabus: Syllabus) => Promise<boolean>;
  /**
   * Shows guessed paper tags for review (#539). The host returns one answer per
   * guess, in order: an item ID to keep or replace the guess, or null for no
   * item. Without this option, guesses are saved still marked as guesses.
   */
  confirmGuesses?: (
    guesses: GuessedTag[],
    items: { id: string; label: string }[],
  ) => Promise<unknown>;
  save?: (course: ExtractedCourse) => Promise<void>;
  /**
   * Where finished steps are kept so a rerun with the same files resumes
   * instead of repeating model calls (#137). Confirmations are always asked
   * again; only model output is reused.
   */
  checkpoints?: CheckpointStore;
  /** Run every step again, replacing stored checkpoints. Does not allow replacing a saved course. */
  force?: boolean;
}

/** Only fixed guidance is safe to display. Never forward an underlying model error. */
export class CourseInputError extends Error {}

/**
 * Some chosen files can't be used together. `files` names them so a host can
 * offer to leave them out. The message holds only file names the student chose.
 */
export class CourseFilesError extends CourseInputError {
  constructor(
    message: string,
    readonly files: string[],
  ) {
    super(message);
  }
}

/** Display only the message. Problems and paper results can contain private upload data. */
export class CourseValidationError extends CourseInputError {
  constructor(
    message: string,
    readonly problems: MapProblem[],
    readonly papers: PaperResult[] = [],
    /** The lecture whose reply failed its own checks, when one did. */
    readonly fileName?: string,
    /** Plain-language problems with that lecture's reply, for asking the model again. */
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

export async function extractMap(
  llm: LlmClient,
  documents: UploadedDocument[],
  existing: CourseMap,
  options: ExtractionOptions = {},
): Promise<CourseMap> {
  if (existing.items.length || existing.edges.length || existing.learnTogether.length) {
    throw new CourseInputError("Adding to a saved course is not supported yet.");
  }
  if (
    !documents.length ||
    documents.some((d) => !d.name.trim() || !d.pages.some((p) => p.trim()))
  ) {
    throw new CourseInputError("Choose course files containing readable text.");
  }
  if (new Set(documents.map((d) => d.name)).size !== documents.length) {
    throw new CourseInputError("Choose files with distinct names.");
  }

  const tunables = options.tunables ?? (await loadTunables());
  const settings = tunablesFingerprint(tunables);
  // Reuse a finished step only when everything it read, including what it
  // asks the model, is unchanged. Live and stored results both pass through
  // JSON, so a resumed run sees exactly what an uninterrupted one would.
  const used = new Set<string>();
  const keyFor = (name: CheckpointedStep, inputs: unknown[]) =>
    checkpointKey(name, [...inputs, STEP_CONTRACTS[name]]);
  async function step<T>(
    name: CheckpointedStep,
    inputs: unknown[],
    run: () => Promise<T>,
    validate?: (value: T) => void,
  ): Promise<T> {
    const store = options.checkpoints;
    if (!store) {
      const value = await run();
      validate?.(value);
      return value;
    }
    const key = keyFor(name, inputs);
    used.add(key);
    if (!options.force) {
      const stored = await store.get(key);
      if (stored !== undefined) {
        try {
          validate?.(stored as T);
          return stored as T;
        } catch (error) {
          await store.delete(key);
          throw error;
        }
      }
    }
    const value = JSON.parse(JSON.stringify(await run())) as T;
    validate?.(value);
    await store.put(key, value);
    return value;
  }
  // A check across step outputs failed, so those outputs are the cause.
  // Forget every step this run used, so a retry asks the model again instead
  // of replaying the same rejected replies.
  async function checked<T>(check: () => T): Promise<T> {
    try {
      return check();
    } catch (error) {
      for (const key of used) await options.checkpoints?.delete(key);
      throw error;
    }
  }

  await options.progress?.("classify");
  const classified = await Promise.all(
    documents.map((doc) =>
      step("classify", [doc, settings], () => classifyDocument(llm, doc, tunables)),
    ),
  );
  const choices = classified.map(({ fileName, kind, number, year }) => ({
    fileName,
    kind,
    number,
    year,
  }));
  const files: FileChoice[] = options.confirmFiles
    ? FileChoice.array()
        .length(documents.length)
        .parse(await options.confirmFiles(choices, findGaps(classified)))
    : choices;
  if (files.some((file, i) => file.fileName !== documents[i]!.name)) {
    throw new CourseInputError("Confirm each uploaded file in order.");
  }
  const byName = new Map(documents.map((doc) => [doc.name, doc]));
  const selected = (kind: DocumentKind) => files.filter((file) => file.kind === kind);
  const lectures = selected("lecture").sort((a, b) => {
    if (a.number === null) return b.number === null ? 0 : 1;
    return b.number === null ? -1 : a.number - b.number;
  });
  if (!lectures.length) throw new CourseInputError("Include at least one lecture.");
  if (selected("syllabus").length > 1) {
    const names = selected("syllabus").map((f) => f.fileName);
    throw new CourseFilesError(`Select only one syllabus. Found ${names.join(", ")}.`, names);
  }
  if (files.some((file) => file.kind !== "past-paper" && file.reservation)) {
    throw new CourseInputError("Only a past paper can be saved for timed conditions.");
  }
  if (selected("past-paper").some((paper) => paper.year === null)) {
    throw new CourseInputError("Supply an exam year for each past paper.");
  }
  if (selected("mark-scheme").length || selected("supervision").length) {
    const names = [...selected("mark-scheme"), ...selected("supervision")].map((f) => f.fileName);
    throw new CourseFilesError(
      `Mark schemes and supervision sheets are not supported yet. Exclude them to continue: ${names.join(", ")}.`,
      names,
    );
  }

  await options.progress?.("syllabus");
  const outline = selected("syllabus")[0];
  let syllabus: Syllabus | null = null;
  if (outline) {
    const doc = byName.get(outline.fileName)!;
    syllabus = await step("syllabus", [doc], () => readSyllabus(llm, doc));
  }

  await options.progress?.("items");
  const extracted = await Promise.all(
    lectures.map((lecture) => {
      const doc = byName.get(lecture.fileName)!;
      const topics = syllabus?.topics ?? [];
      // Keep the original import position even when lectures finish out of order.
      const guidance = (reason: string) =>
        `File ${documents.indexOf(doc) + 1} of ${documents.length}. ${reason} Retry with the same files.`;
      const validate = (lecture: LectureItems) => {
        const problems = lectureProblems(lecture, doc.pages.length);
        if (problems.length) {
          const reason = problems.some((p) => p.kind === "passage")
            ? "The source passages could not be verified."
            : "The section references could not be verified.";
          throw new CourseValidationError(
            guidance(reason),
            problems,
            [],
            doc.name,
            problemDetails(lecture, problems),
          );
        }
      };
      const read = () =>
        extractLectureItems(llm, doc, topics, (check) => {
          const reason =
            check === "json"
              ? "The model’s reply could not be read."
              : "The model returned incomplete or invalid ideas.";
          return new CourseInputError(guidance(reason));
        });
      return step("items", [doc, topics], read, validate);
    }),
  );
  const uncoveredSections = await checked(() => {
    const ids = new Set<string>();
    const uncovered: ExtractedCourse["uncoveredSections"] = [];
    for (const lecture of extracted) {
      for (const { itemIds, ...section } of lecture.sections) {
        if (!itemIds.length) uncovered.push({ fileName: lecture.fileName, ...section });
      }
      for (const item of lecture.items) {
        if (ids.has(item.id))
          throw new CourseInputError("Item IDs overlap. Rename the lecture files and retry.");
        ids.add(item.id);
      }
    }
    if (!ids.size)
      throw new CourseInputError("No lecture items were found. Check the files and retry.");
    return uncovered;
  });
  await options.progress?.("merge");
  const embedder = options.embedder ?? null;
  const merged = await step("merge", [extracted, settings, embedder !== null], () =>
    mergeLectureItems(llm, embedder, extracted, tunables),
  );
  const items = merged.lectures.flatMap((lecture) => lecture.items);
  await options.progress?.("links");
  const proposed = await step("links", [merged.lectures], () => proposeLinks(llm, merged.lectures));
  await options.progress?.("validate");
  const { edges, learnTogether, log } = checkLinks(merged.lectures, proposed);

  // The fallback needs the checked links, so finish step 1 here (ADR-0050).
  if (!syllabus) {
    const inputs = [merged.lectures, edges, settings];
    const inferred = await step("inferred-syllabus", inputs, () =>
      inferSyllabus(llm, merged.lectures, edges, tunables),
    );
    syllabus = inferred.syllabus;
    // Keep an inferred syllabus only once the student accepts it. A declined,
    // cancelled or unanswered one is inferred again on retry, not replayed.
    const forget = () => options.checkpoints?.delete(keyFor("inferred-syllabus", inputs));
    let accepted: boolean;
    try {
      accepted = (await options.confirmInferred?.(structuredClone(syllabus))) === true;
    } catch (error) {
      // Keep the host's reason (e.g. "Upload cancelled.") if forgetting also fails.
      await Promise.resolve(forget()).catch(() => {});
      throw error;
    }
    if (!accepted) {
      await forget();
      throw new CourseInputError("Confirm the inferred syllabus or upload a course outline.");
    }
    for (const item of items) item.topicId = inferred.itemTopics[item.id];
  }

  await options.progress?.("papers");
  const papers: PaperResult[] = [];
  for (const { fileName, year } of selected("past-paper")) {
    const doc = byName.get(fileName)!;
    const paper = await step("paper", [doc, year, items], async () => {
      const result = await readPastPaper(llm, doc, year, items);
      // Keep unmapped parts and rejected tags for review (A6). Duplicate part
      // IDs are ambiguous because the tagging step joins on that ID.
      if (new Set(result.parts.map((p) => p.id)).size !== result.parts.length) {
        throw new CourseInputError("Paper part IDs overlap. Check the paper and retry.");
      }
      return result;
    });
    papers.push(structuredClone(paper));
  }
  await reviewGuesses(papers, items, options);
  const map = await checked(() => {
    const result = CourseMap.parse({ items, edges, learnTogether });
    const sources = new Map(lectures.map(({ fileName }) => [fileName, byName.get(fileName)!]));
    const problems = validateExtractedMap(result, papers, sources);
    // Gaps and rejected tags remain available for review (ADR-0151).
    const blocking = problems.find((p) => p.kind !== "unmapped" && p.kind !== "tag");
    if (blocking) {
      const reason =
        blocking.kind === "cycle"
          ? "The extracted map contains a prerequisite cycle."
          : "The source passages in the extracted map could not be verified.";
      throw new CourseValidationError(`${reason} Check the files and retry.`, problems, papers);
    }
    return result;
  });
  await options.save?.({
    map,
    files,
    syllabus,
    uncoveredSections,
    merges: merged.merges,
    linkLog: log,
    papers,
    sourcePages: documents.map((d) => ({ fileName: d.name, pages: d.pages })),
  });
  return map;
}

/** Says what is wrong with a lecture's reply, so the model can correct it. */
function problemDetails(lecture: LectureItems, problems: MapProblem[]): string[] {
  const quotes = new Map(lecture.items.map((item) => [item.id, item.sourceQuote ?? ""]));
  return problems.map((problem) => {
    if (problem.kind === "passage") {
      const quote = (quotes.get(problem.itemId) ?? "").trim();
      const shown = quote.length > 80 ? `…${quote.slice(-80)}` : quote;
      return `passage not found: '${shown}'. Copy it exactly from the lecture text, on a page you cite.`;
    }
    if (problem.kind === "section")
      return `section pages out of range: '${problem.title}'. Use page numbers that exist in the lecture.`;
    if (problem.kind === "orphan")
      return `item '${problem.itemId}' is in no section. Give every item a section.`;
    return "the reply could not be verified.";
  });
}

/** Applies the student's answers to guessed paper tags (#539). */
async function reviewGuesses(
  papers: PaperResult[],
  items: { id: string; label: string }[],
  options: ExtractionOptions,
) {
  const guesses = guessedTags(papers);
  if (!options.confirmGuesses || guesses.length === 0) return;
  const answers = z
    .array(z.string().nullable())
    .length(guesses.length)
    .safeParse(
      await options.confirmGuesses(
        structuredClone(guesses),
        items.map(({ id, label }) => ({ id, label })),
      ),
    );
  const applied =
    answers.success &&
    applyGuessAnswers(
      papers,
      guesses.map(({ fileName, partId }, i) => ({ fileName, partId, itemId: answers.data[i]! })),
      new Set(items.map((i) => i.id)),
    );
  if (!applied)
    throw new CourseInputError("Choose a course item or no item for each guessed part.");
}
