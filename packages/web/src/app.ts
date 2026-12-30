// Local development web routes.
import type { DatabaseSync } from "node:sqlite";
import { mountPractice } from "./practice.js";
import { coursePage, mountCourseAssets } from "./course-page.js";
import { mountFirstOpen } from "./first-open.js";
import { mountCourseReview, mountProgress, SAVED_NAME } from "./course.js";
import { progressPage } from "./progress-page.js";
import { examPage, mountExam } from "./exam.js";
import { coursesPage, savedCourses } from "./courses-page.js";

import { mountUpload, type Upload } from "./upload.js";
import { Hono, type Context } from "hono";
import {
  DEFAULT_COURSE,
  loadOrCreate,
  type LlmClient,
  type Store,
  type Tunables,
} from "@vanilla/core";
import { studyAssets } from "@vanilla/ui/inline";
import { studyPage } from "./study-page.js";
import { designPage } from "./design-page.js";
import { statusPage } from "./status-page.js";

export interface Deps {
  store: Store;
  tunables: Tunables;
  /** Null when no API key is configured; the app still runs, without LLM features. */
  llm: LlmClient | null;
  upload?: Upload;
  /** Shared local connection for progress and marked practice. */
  practiceDb?: () => DatabaseSync;
}

export function createApp({ store, tunables, llm, upload, practiceDb }: Deps): Hono {
  const app = new Hono();
  const health = { ok: true, llmConfigured: llm !== null };

  app.get("/design", (c) => c.html(designPage()));
  app.get("/design/study", (c) => c.html(studyPage()));
  app.get("/design/study.mjs", (c) =>
    c.body(studyAssets().module, { headers: { "Content-Type": "text/javascript; charset=utf-8" } }),
  );

  async function studentStatus(id: string) {
    const data = await loadOrCreate(store, id);
    return {
      items: data.map.items.length,
      edges: data.map.edges.length,
      queuedQuestions: data.queue.length,
      tunables: tunables.ids().length,
    };
  }

  app.get("/status", async (c) => {
    c.header("Cache-Control", "no-store");
    try {
      const course = c.req.query("course") ?? DEFAULT_COURSE;
      return c.html(statusPage(health, await studentStatus(course)));
    } catch {
      return c.text("Cannot read the saved course. Check local storage before retrying.", 500);
    }
  });
  const page = (state: Parameters<typeof coursePage>[0], course: string | null) =>
    coursePage(state, Boolean(llm && practiceDb), Boolean(practiceDb), course);
  function privatePage(c: Context) {
    c.header("Cache-Control", "no-store");
    c.header("Content-Security-Policy", "frame-ancestors 'none'");
  }
  async function openCourse(c: Context, name: string) {
    const current = await store.load(name);
    if (!current) return null;
    if (current.learner.studentId !== name) return c.html(page("unavailable", name), 409);
    return c.html(page("saved", name));
  }

  // One saved course opens straight away; several are listed (ADR-0163).
  app.get("/", async (c) => {
    privatePage(c);
    try {
      const names = (await store.list?.()) ?? [];
      if (names.length > 1) return c.html(coursesPage(await savedCourses(store)));
      const opened = await openCourse(c, names[0] ?? DEFAULT_COURSE);
      if (opened) return opened;
      if (!upload) return c.html(statusPage(health, await studentStatus(DEFAULT_COURSE)));
      return c.html(page(llm ? "new" : "offline", DEFAULT_COURSE));
    } catch {
      return c.html(page("unavailable", DEFAULT_COURSE), 500);
    }
  });
  app.get("/courses", async (c) => {
    privatePage(c);
    try {
      return c.html(coursesPage(await savedCourses(store)));
    } catch {
      return c.text("Cannot read the saved courses. Check local storage before retrying.", 500);
    }
  });
  app.get("/courses/:name", async (c) => {
    privatePage(c);
    const name = c.req.param("name");
    if (!SAVED_NAME.test(name)) return c.html(coursesPage(await savedCourses(store)), 404);
    try {
      return (await openCourse(c, name)) ?? c.html(coursesPage(await savedCourses(store)), 404);
    } catch {
      return c.html(page("unavailable", name), 500);
    }
  });
  if (practiceDb)
    app.get("/courses/:name/progress", async (c) => {
      privatePage(c);
      const name = c.req.param("name");
      const saved = SAVED_NAME.test(name) && ((await store.list?.()) ?? []).includes(name);
      if (!saved) return c.html(coursesPage(await savedCourses(store)), 404);
      return c.html(progressPage(name));
    });
  if (llm && practiceDb)
    app.get("/courses/:name/exam", async (c) => {
      privatePage(c);
      const name = c.req.param("name");
      const saved = SAVED_NAME.test(name) && ((await store.list?.()) ?? []).includes(name);
      if (!saved) return c.html(coursesPage(await savedCourses(store)), 404);
      return c.html(examPage(name));
    });
  if (upload)
    app.get("/new-course", (c) => {
      privatePage(c);
      return c.html(page(llm ? "new" : "offline", null));
    });
  mountCourseAssets(app);
  app.get("/api/health", (c) => c.json(health));
  app.get("/api/students/:id/status", async (c) => c.json(await studentStatus(c.req.param("id"))));

  mountCourseReview(app, store);
  if (practiceDb) mountProgress(app, store, tunables, practiceDb);
  if (practiceDb) mountFirstOpen(app, store, practiceDb);
  if (llm && practiceDb) mountPractice(app, store, llm, tunables, practiceDb);
  if (llm && practiceDb) mountExam(app, store, llm, tunables, practiceDb);
  if (upload) mountUpload(app, upload, llm, tunables);
  return app;
}
