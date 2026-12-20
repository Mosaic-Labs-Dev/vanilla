import { expect, it } from "vitest";
import {
  buildCoursePass,
  CourseBuildReplies,
  emptyMap,
  extractMap,
  openDatabase,
  TutorLog,
  type ExtractedCourse,
} from "../src/index.js";
import { isLectureItemsRequest } from "../src/index.js";
import { geometryCourse } from "./fixtures/geometry/course.js";

it("builds the same course one model request at a time, reusing stored replies", async () => {
  const direct = await extractMap(geometryCourse().llm, geometryCourse().documents, emptyMap(), {
    embedder: null,
  });

  const fixture = geometryCourse();
  const db = openDatabase(":memory:");
  const replies = new CourseBuildReplies(db, new TutorLog(db).localLearner());
  let saved: ExtractedCourse | undefined;
  let passes = 0;
  for (;;) {
    const pass = await buildCoursePass(fixture.documents, replies, async (c) => {
      saved = c;
    });
    passes++;
    if (pass.status === "built") break;
    expect(pass.pending.length).toBeGreaterThan(0);
    expect(pass.pending.length).toBeLessThanOrEqual(3);
    // The chat model answers each pending request.
    for (const { id, request } of pass.pending) {
      replies.put(id, (await fixture.llm.complete(request)).text);
    }
    expect(passes).toBeLessThan(100);
  }
  expect(saved!.map).toEqual(direct);
  expect(passes).toBeGreaterThan(1);
});

/** Answers every pending request from the script, except a lecture's reply, which is corrupted once. */
async function buildUntilBadLecture() {
  const fixture = geometryCourse();
  const db = openDatabase(":memory:");
  const replies = new CourseBuildReplies(db, new TutorLog(db).localLearner());
  const save = async () => {};
  const good = new Map<string, string>();
  for (;;) {
    const pass = await buildCoursePass(fixture.documents, replies, save);
    if (pass.status === "built") throw new Error("expected a bad lecture reply");
    const bad = pass.pending.find(({ request }) => isLectureItemsRequest(request, "L2.pdf"));
    for (const { id, request } of pass.pending) {
      const text = (await fixture.llm.complete(request)).text;
      good.set(id, text);
      replies.put(
        id,
        request === bad?.request ? text.replace("To find the area", "To find an area") : text,
      );
    }
    if (bad) return { fixture, replies, save, good, badId: bad.id };
  }
}

it("asks again for a saved reply whose quote is not in the lecture, keeping other replies", async () => {
  const { fixture, replies, save, good, badId } = await buildUntilBadLecture();
  const otherIds = [...good.keys()].filter((id) => id !== badId);
  expect(otherIds.length).toBeGreaterThan(0);

  const pass = await buildCoursePass(fixture.documents, replies, save);
  expect(pass.status).toBe("needs-model");
  if (pass.status !== "needs-model") return;
  expect(pass.pending.map((p) => p.id)).toEqual([badId]);
  expect(pass.pending[0]!.problems?.[0]).toContain("passage not found: 'To find an area");
  expect(replies.get(badId)).toBeUndefined();
  for (const id of otherIds) expect(replies.get(id)).toBeDefined();
  expect(pass.answered).toBe(otherIds.length);

  // The corrected reply is accepted and the build finishes.
  replies.put(badId, good.get(badId)!);
  for (;;) {
    const next = await buildCoursePass(fixture.documents, replies, save);
    if (next.status === "built") break;
    for (const { id, request } of next.pending)
      replies.put(id, (await fixture.llm.complete(request)).text);
  }
});

it("ends with a clear error when the asked-again reply fails the same check", async () => {
  const { fixture, replies, save, badId, good } = await buildUntilBadLecture();
  await buildCoursePass(fixture.documents, replies, save);
  replies.put(badId, good.get(badId)!.replace("To find the area", "To find an area"));
  await expect(buildCoursePass(fixture.documents, replies, save)).rejects.toThrow(
    /L2\.pdf failed the source check again/,
  );
  // The failed reply is cleared, so the next call asks once more instead of replaying it.
  expect(replies.get(badId)).toBeUndefined();
  const again = await buildCoursePass(fixture.documents, replies, save);
  expect(again.status).toBe("needs-model");
});
