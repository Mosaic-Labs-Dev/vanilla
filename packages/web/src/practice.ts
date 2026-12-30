import type { DatabaseSync } from "node:sqlite";
import {
  LLM_IMAGE_MEDIA_TYPES,
  openPractice,
  PracticeConflict,
  type LlmClient,
  type LlmImage,
  type Store,
  type Tunables,
} from "@vanilla/core";
import { courseParts } from "@vanilla/ui/course";
import { lessonHtml } from "@vanilla/ui";
import type { Context, Hono } from "hono";
import { requestedCourse } from "./course.js";

/** A photo of working as sent by the page, or null when malformed. Its bytes
 * are passed to the student's model only and never stored (#730). */
function photoInput(value: unknown): LlmImage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { mediaType, data, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) return null;
  if (!LLM_IMAGE_MEDIA_TYPES.includes(mediaType as LlmImage["mediaType"])) return null;
  if (typeof data !== "string" || !data) return null;
  return { mediaType: mediaType as LlmImage["mediaType"], data };
}

// Mounted after the shared course origin, JSON and no-cache checks. This
// adapter has one local learner. Don't start a second paid call on double tap.
export function mountPractice(
  app: Hono,
  store: Store,
  llm: LlmClient,
  tunables: Tunables,
  database: () => DatabaseSync,
) {
  let busy = false;
  // Practice on the course the page is open on (ADR-0163).
  function open(c: Context, snapshot: string) {
    const course = requestedCourse(c);
    return openPractice(
      database(),
      llm,
      tunables,
      async () => {
        const data = await store.load(course);
        return data?.learner.studentId === course ? data : null;
      },
      snapshot,
      async () => (await store.paperShares?.(course)) ?? [],
      { course },
    );
  }
  // Time on feedback after a marked answer (B18), as the page measured it.
  app.post("/api/course/feedback-time", async (c) => {
    const input: unknown = await c.req.json().catch(() => null);
    const invalid = () => c.text("Invalid practice request.", 400);
    if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
    const { consent, token, feedbackTimeMs } = input as Record<string, unknown>;
    if (
      consent !== true ||
      Object.keys(input).length !== 3 ||
      typeof token !== "string" ||
      !token.trim() ||
      typeof feedbackTimeMs !== "number" ||
      !Number.isFinite(feedbackTimeMs) ||
      feedbackTimeMs < 0
    )
      return invalid();
    const snapshot = c.req.header("X-Vanilla-Course");
    if (!snapshot) return invalid();
    try {
      const practice = await open(c, snapshot);
      return c.json({ saved: await practice.feedbackTime(token, feedbackTimeMs) });
    } catch (error) {
      if (error instanceof PracticeConflict) return c.text("Course or answer changed.", 409);
      return c.text("Could not save. Try again.", 503);
    }
  });
  // Explain, and moving on from it (ADR-0160). Moving on is the only skip.
  for (const action of ["explain", "move-on"] as const) {
    app.post("/api/course/" + action, async (c) => {
      const input: unknown = await c.req.json().catch(() => null);
      const invalid = () => c.text("Invalid practice request.", 400);
      if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
      const { consent, token } = input as Record<string, unknown>;
      if (
        consent !== true ||
        Object.keys(input).length !== 2 ||
        typeof token !== "string" ||
        !token.trim()
      )
        return invalid();
      const snapshot = c.req.header("X-Vanilla-Course");
      if (!snapshot) return invalid();
      if (busy) return c.text("Practice in progress. Try again.", 503);
      busy = true;
      try {
        const practice = await open(c, snapshot);
        if (action === "move-on") {
          await practice.moveOn(token);
          return c.json({ moved: true });
        }
        const lesson = await practice.explain(token);
        return c.json({
          lesson: lessonHtml({
            kind: "text",
            topic: lesson.topic,
            text: lesson.quote,
            source: { fileName: lesson.fileName, pages: lesson.pages },
          }),
        });
      } catch (error) {
        if (error instanceof PracticeConflict) return c.text("Course or answer changed.", 409);
        return c.text("Could not complete practice. Try again.", 503);
      } finally {
        busy = false;
      }
    });
  }
  for (const action of ["practice", "mark", "end-placement"] as const) {
    app.post("/api/course/" + action, async (c) => {
      const input: unknown = await c.req.json().catch(() => null);
      const invalid = () => c.text("Invalid practice request.", 400);
      if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
      const { consent, token, answer, responseTimeMs, idleMs, photo, carryOn } = input as Record<
        string,
        unknown
      >;
      // A mark may carry a photo of working instead of typed text (#705). A
      // practice request may say the learner keeps going after a stop suggestion.
      const fields =
        action === "end-placement"
          ? 1
          : action === "practice"
            ? carryOn === undefined
              ? 1
              : 2
            : 4 + Number(photo !== undefined) + Number(idleMs !== undefined);
      if (consent !== true || Object.keys(input).length !== fields) return invalid();
      if (carryOn !== undefined && carryOn !== true) return invalid();
      const image = photo === undefined ? undefined : photoInput(photo);
      if (image === null) return invalid();
      const snapshot = c.req.header("X-Vanilla-Course");
      if (!snapshot) return invalid();
      if (busy) return c.text("Practice in progress. Try again.", 503);
      busy = true;
      try {
        if (action === "end-placement") {
          const practice = await open(c, snapshot);
          await practice.endPlacement();
          return c.json({ ended: true });
        }
        if (action === "practice") {
          const practice = await open(c, snapshot);
          const q = await practice.next(new Date(), carryOn === true);
          if ("done" in q) return c.json(q);
          // A first turn shows its passage on the shared lesson screen, above the question.
          const lesson = q.lesson
            ? lessonHtml({
                kind: "text",
                topic: `New topic: ${q.lesson.topic}`,
                text: q.lesson.quote,
                source: { fileName: q.lesson.fileName, pages: q.lesson.pages },
              })
            : undefined;
          return c.json({
            token: q.token,
            prompt: q.prompt,
            parts: courseParts(q.prompt),
            lesson,
            // The opening placement check (ADR-0147): no lesson, and the learner may skip it.
            ...(q.placement ? { placement: true } : {}),
          });
        }
        if (
          typeof token !== "string" ||
          !token.trim() ||
          typeof answer !== "string" ||
          (image ? answer.trim() !== "" : !answer.trim()) ||
          typeof responseTimeMs !== "number" ||
          !Number.isFinite(responseTimeMs) ||
          responseTimeMs < 0 ||
          (idleMs !== undefined &&
            !(typeof idleMs === "number" && idleMs >= 0 && idleMs <= responseTimeMs))
        )
          return invalid();
        const practice = await open(c, snapshot);
        const result = await practice.submit(
          token,
          answer,
          responseTimeMs,
          image,
          new Date(),
          idleMs,
        );
        if ("unsupported" in result)
          return c.json({ unsupported: "Your model can't read photos. Type your answer instead." });
        return c.json({
          ...result,
          parts: courseParts(result.feedback),
          quoteParts: courseParts(result.quote),
        });
      } catch (error) {
        if (error instanceof PracticeConflict) return c.text("Course or answer changed.", 409);
        return c.text("Could not complete practice. Try again.", 503);
      } finally {
        busy = false;
      }
    });
  }
}
