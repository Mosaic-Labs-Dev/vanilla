import { expect, it } from "vitest";
import {
  buildCoursePass,
  CourseBuildReplies,
  CourseDrafts,
  courseRecipe,
  emptyMap,
  extractMap,
  LECTURE_ITEMS_SYSTEM,
  openDatabase,
  saveCoursePart,
  TutorLog,
  type CourseSubmission,
  type ExtractedCourse,
} from "../src/index.js";
import { geometryCourse } from "./fixtures/geometry/course.js";
import { geometrySubmission } from "./fixtures/geometry/submission.js";

function setup() {
  const db = openDatabase(":memory:");
  const drafts = new CourseDrafts(db, new TutorLog(db).localLearner());
  const saved: ExtractedCourse[] = [];
  const save = async (course: ExtractedCourse) => {
    saved.push(course);
  };
  const target = { course: "geometry", folder: "/courses/geometry" };
  return { db, drafts, saved, save, target };
}

it("gives the whole recipe in one reply: every step's guidance and every file's text", () => {
  const { documents } = geometryCourse();
  const recipe = courseRecipe(documents, null);
  expect(recipe.deferred).toEqual([]);
  expect(recipe.included).toEqual(documents.map((d) => d.name));
  expect(recipe.text).toContain(LECTURE_ITEMS_SYSTEM.split("\nReply with only")[0]);
  expect(recipe.text).toContain('### L2.pdf (3 pages; item IDs start "l2-")');
  expect(recipe.text).toContain("--- page 3 ---\nVolume\nTo calculate a cuboid's volume");
  for (const field of [
    "`files`",
    "`syllabus`",
    "`lectures`",
    "`duplicates`",
    "`links`",
    "`papers`",
  ])
    expect(recipe.text).toContain(field);

  // Past a text budget, later files are named for a follow-up read.
  const small = courseRecipe(documents, 1);
  expect(small.included).toEqual(["L2.pdf"]);
  expect(small.deferred).toEqual(["Exam.pdf", "Outline.pdf", "L1.pdf"]);
  expect(small.text).toContain("Files to read");
});

it("builds the same course from one recipe and one save as the step-by-step build", async () => {
  const direct = await extractMap(geometryCourse().llm, geometryCourse().documents, emptyMap(), {
    embedder: null,
  });
  const { drafts, saved, save, target } = setup();
  const outcome = await saveCoursePart(
    geometryCourse().documents,
    drafts,
    target,
    geometrySubmission(),
    save,
  );
  expect(outcome).toEqual({ status: "built", items: 2, edges: 1 });
  expect(saved).toHaveLength(1);
  expect(saved[0]!.map).toEqual(direct);
  expect(saved[0]!.merges.map((m) => [m.mergedId, m.survivorId])).toEqual([["l2-base", "l1-area"]]);
  expect(saved[0]!.papers[0]!.itemShares).toEqual({ "l1-area": 1 / 3, "l2-volume": 2 / 3 });
  // The draft is cleared once the course is saved.
  expect(drafts.get(target.course, target.folder)).toEqual({});
});

it("counts the calls: the step-by-step build needs many passes, the one-go build two calls", async () => {
  const fixture = geometryCourse();
  const db = openDatabase(":memory:");
  const replies = new CourseBuildReplies(db, new TutorLog(db).localLearner());
  let passes = 0;
  for (;;) {
    const pass = await buildCoursePass(fixture.documents, replies, async () => {});
    passes++;
    if (pass.status === "built") break;
    for (const { id, request } of pass.pending)
      replies.put(id, (await fixture.llm.complete(request)).text);
  }
  // Each pass is one build_course call. One-go: build_course, then save_course.
  expect(passes).toBe(9);
});

it("returns one list of fixes naming each file and item, then accepts the corrected part", async () => {
  const { drafts, saved, save, target } = setup();
  const { documents } = geometryCourse();
  const bad = geometrySubmission();
  const l2 = bad.lectures!.find((l) => l.fileName === "L2.pdf")!;
  l2.items[0]!.sourceQuote = "To find an area of a rectangle, multiply its length by its width.";
  l2.sections[1]!.lastPage = 9;
  bad.links!.push({ ...bad.links![0]!, from: "l1-missing" });

  const first = await saveCoursePart(documents, drafts, target, bad, save);
  expect(first.status).toBe("fix");
  if (first.status !== "fix") return;
  expect(first.fixes).toHaveLength(3);
  expect(first.fixes[0]).toMatch(/^L2\.pdf, section "Volume": its pages/);
  expect(first.fixes[1]).toMatch(
    /^L2\.pdf, item "base": sourceQuote not found on its pages \(2\): 'To find an area/,
  );
  expect(first.fixes[2]).toMatch(
    /^links\[1\] \(l1-missing → l2-volume\): "l1-missing" is not an item ID/,
  );
  expect(saved).toHaveLength(0);

  // Only the corrected lecture and links are sent again.
  const good = geometrySubmission();
  const second = await saveCoursePart(
    documents,
    drafts,
    target,
    { lectures: good.lectures!.filter((l) => l.fileName === "L2.pdf"), links: good.links! },
    save,
  );
  expect(second).toEqual({ status: "built", items: 2, edges: 1 });
  expect(saved).toHaveLength(1);
});

it("keeps parts sent in several saves and builds when the last one arrives", async () => {
  const { drafts, saved, save, target } = setup();
  const { documents } = geometryCourse();
  const all = geometrySubmission();
  const { lectures, papers, links, ...rest } = all;
  const steps: CourseSubmission[] = [
    rest,
    { lectures: lectures!.slice(0, 1) },
    { lectures: lectures!.slice(1) },
    { links: links! },
  ];
  for (const part of steps) {
    const outcome = await saveCoursePart(documents, drafts, target, part, save);
    expect(outcome.status).toBe("incomplete");
  }
  const last = await saveCoursePart(documents, drafts, target, { papers: papers! }, save);
  expect(last.status).toBe("built");
  expect(saved).toHaveLength(1);
});

it("names files that need skipping, and builds without them", async () => {
  const { drafts, save, target } = setup();
  const { documents } = geometryCourse();
  const extra = [
    { name: "Outline2.pdf", pages: ["Faculty course outline", "Lectures and assessment."] },
    { name: "Marks.pdf", pages: ["Mark scheme for the 2025 paper", "Q1 answers."] },
  ];
  const submission = geometrySubmission();
  submission.files!.push(
    { fileName: "Outline2.pdf", kind: "syllabus", number: null, year: null },
    { fileName: "Marks.pdf", kind: "mark-scheme", number: null, year: 2025 },
  );
  const outcome = await saveCoursePart([...documents, ...extra], drafts, target, submission, save);
  expect(outcome.status).toBe("fix");
  if (outcome.status !== "fix") return;
  expect(outcome.fixes.join("\n")).toContain(
    "only one syllabus is supported (found Outline.pdf, Outline2.pdf)",
  );
  expect(outcome.fixes.join("\n")).toContain("Add Marks.pdf to `skip`");

  // The adapter drops skipped files before saving. The listed files are then unknown.
  const skipped = await saveCoursePart(documents, drafts, target, {}, save);
  expect(skipped.status).toBe("fix");
  const corrected = await saveCoursePart(
    documents,
    drafts,
    target,
    { files: geometrySubmission().files! },
    save,
  );
  expect(corrected.status).toBe("built");
});

it("builds with an inferred syllabus when no outline is sent", async () => {
  const { drafts, saved, save, target } = setup();
  const documents = geometryCourse().documents.filter((d) => d.name !== "Outline.pdf");
  const { syllabus: _syllabus, ...submission } = geometrySubmission();
  submission.files = submission.files!.filter((f) => f.fileName !== "Outline.pdf");
  for (const lecture of submission.lectures!) for (const item of lecture.items) item.topicId = null;
  submission.inferredSyllabus = {
    courseTitle: "Measuring boxes",
    topics: [
      { fileName: "L1.pdf", title: "Rectangles", summary: "Area of a rectangle." },
      { fileName: "L2.pdf", title: "Cuboids", summary: "Volume of a cuboid." },
    ],
  };
  const outcome = await saveCoursePart(documents, drafts, target, submission, save);
  expect(outcome.status).toBe("built");
  expect(saved[0]!.syllabus).toMatchObject({ source: "inferred", courseTitle: "Measuring boxes" });
  expect(saved[0]!.syllabus.topics.map((t) => t.title)).toEqual(["Rectangles", "Cuboids"]);
  expect(saved[0]!.map.items.map((i) => i.topicId)).toEqual(["rectangles", "cuboids"]);
});
