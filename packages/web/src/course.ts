import type { DatabaseSync } from "node:sqlite";
import {
  openChatStudy,
  PracticeConflict,
  type Tunables,
  practiceSnapshot,
  courseExamples,
  DEFAULT_COURSE,
  emptyMap,
  type Store,
} from "@vanilla/core";
import { courseParts } from "@vanilla/ui/course";
import type { Context, Hono } from "hono";

/** The course a page is open on, sent with every request. The page also sends a
 * digest of the record, so a changed or different course is refused. */
export const COURSE_HEADER = "X-Vanilla-Course-Name";

/** Names of saved records, which are also file names. */
export const SAVED_NAME = /^[A-Za-z0-9_-]+$/u;

export function requestedCourse(c: Context): string {
  return c.req.header(COURSE_HEADER) ?? DEFAULT_COURSE;
}

/** The same local record as first upload. No course contents in navigable URLs,
 * page source or error messages. Review does not require a configured model. */
export function mountCourseReview(app: Hono, store: Store) {
  app.use("/api/course/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const url = new URL(c.req.url);
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || c.req.header("origin") !== url.origin)
      return c.text("Use the local app.", 403);
    if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
      return c.text("Expected JSON.", 400);
    if (!SAVED_NAME.test(requestedCourse(c))) return c.text("Invalid course name.", 400);
    await next();
  });

  for (const action of ["example", "compare"] as const) {
    app.post("/api/course/" + action, async (c) => {
      const input: unknown = await c.req.json().catch(() => null);
      const invalid = () => c.text("Invalid request.", 400);
      if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
      const { after, token, answer } = input as Record<string, unknown>;
      type Course = ReturnType<typeof courseExamples>;
      let read: (course: Course) => ReturnType<Course["next"] | Course["compare"]>;
      if (action === "example") {
        if (Object.keys(input).some((key) => key !== "after")) return invalid();
        if (after !== undefined && (typeof after !== "string" || !after.trim())) return invalid();
        read = (course) => course.next(after);
      } else if (
        Object.keys(input).length !== 2 ||
        typeof token !== "string" ||
        !token.trim() ||
        typeof answer !== "string" ||
        !answer.trim()
      )
        return invalid();
      else read = (course) => course.compare(token, answer);

      try {
        const name = requestedCourse(c);
        const data = await store.load(name);
        if (data && data.learner.studentId !== name) return c.text("Course unavailable.", 409);
        if (data) c.header("X-Vanilla-Course", practiceSnapshot(data));
        const examples = courseExamples(name, data?.map ?? emptyMap());
        const result = read(examples);
        if (!result) return c.text("Course changed. Reopen this course.", 409);
        if ("done" in result) return c.json(result);
        const parts = courseParts("prompt" in result ? result.prompt : result.quote);
        return c.json({ ...result, parts });
      } catch {
        return c.text("Could not read the saved course.", 500);
      }
    });
  }
}

// Shares the course middleware and the same local SQLite history as marked practice.
export function mountProgress(
  app: Hono,
  store: Store,
  tunables: Tunables,
  database: () => DatabaseSync,
) {
  // Read only, so the page needs no digest: it always shows the course as it is now.
  app.post("/api/course/overview", async (c) => {
    try {
      const name = requestedCourse(c);
      const data = await store.load(name);
      if (data?.learner.studentId !== name) return c.text("Course unavailable.", 409);
      const study = await openChatStudy(
        database(),
        tunables,
        async () => data,
        async () => (await store.paperShares?.(name)) ?? [],
      );
      return c.json(await study.courseProgress());
    } catch (error) {
      if (error instanceof PracticeConflict) return c.text("Course unavailable.", 409);
      return c.text("Could not access study progress.", 503);
    }
  });
  for (const action of ["progress", "exam-date"] as const) {
    app.post("/api/course/" + action, async (c) => {
      const input: unknown = await c.req.json().catch(() => null);
      const invalid = () => c.text("Invalid study request.", 400);
      if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
      const date = "date" in input ? input.date : undefined;
      if (action === "exam-date") {
        if (
          Object.keys(input).length !== 1 ||
          typeof date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
          !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().split("T")[0] !== date
        )
          return invalid();
      } else if (Object.keys(input).length) return invalid();
      const snapshot = c.req.header("X-Vanilla-Course");
      if (!snapshot) return invalid();
      try {
        const name = requestedCourse(c);
        const data = await store.load(name);
        if (data?.learner.studentId !== name || practiceSnapshot(data) !== snapshot)
          return c.text("Course changed.", 409);
        const study = await openChatStudy(
          database(),
          tunables,
          async () => data,
          async () => (await store.paperShares?.(name)) ?? [],
        );
        if (typeof date === "string") await study.setExamDate(date);
        return c.json(await study.progress());
      } catch (error) {
        if (error instanceof PracticeConflict) return c.text("Course unavailable.", 409);
        return c.text("Could not access study progress.", 503);
      }
    });
  }
}
