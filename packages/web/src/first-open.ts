// First-open screen for the web app (#122): the shared screen markup, and a
// route that saves both answers through the core store (ADR-0064).

import type { DatabaseSync } from "node:sqlite";
import type { Hono } from "hono";
import { html, raw } from "hono/html";
import {
  isIsoDate,
  isLessonRichness,
  LessonPreferences,
  saveFirstOpen,
  TutorLog,
  type Store,
} from "@vanilla/core";
import { firstOpenScreenCss, firstOpenScreenHtml } from "@vanilla/ui";
import { pageKeys, pageTheme } from "./page-theme.js";

/** The local course record, which also keeps the exam date. */
const RECORD = "dev";

export function mountFirstOpen(app: Hono, store: Store, database: () => DatabaseSync) {
  // The learner already on this install, or a new one. A second local learner
  // would stop marked practice, which cannot choose between them.
  const learner = () => new TutorLog(database()).localLearner();

  app.get("/first-open", async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Content-Security-Policy", "frame-ancestors 'none'");
    try {
      const preferences = new LessonPreferences(database());
      const saved = preferences.get(learner());
      const data = await store.load(RECORD);
      const examDate = data?.learner.examDate ?? preferences.examDate(learner());
      return c.html(
        firstOpenPage({
          ...(saved?.source === "chosen" ? { richness: saved.richness } : {}),
          ...(examDate ? { examDate } : {}),
        }),
      );
    } catch {
      return c.text("Could not read the saved choices.", 500);
    }
  });

  app.post("/api/first-open", async (c) => {
    const input: unknown = await c.req.json().catch(() => null);
    if (!input || typeof input !== "object" || Array.isArray(input))
      return c.text("Invalid request.", 400);
    const { examDate, richness, ...rest } = input as Record<string, unknown>;
    if (
      Object.keys(rest).length ||
      (examDate !== undefined && !isIsoDate(examDate)) ||
      (richness !== undefined && !isLessonRichness(richness))
    )
      return c.text("Invalid request.", 400);
    try {
      const saved = await saveFirstOpen(
        store,
        database(),
        learner(),
        { examDate: examDate as string | undefined, richness: richness as never },
        RECORD,
      );
      return c.json(saved);
    } catch {
      return c.text("Could not save your choices.", 503);
    }
  });
}

export function firstOpenPage(view: Parameters<typeof firstOpenScreenHtml>[0]) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Set up · Vanilla</title>
        ${pageTheme()} ${pageKeys()}
        <style>
          ${raw(firstOpenScreenCss)}
        </style>
      </head>
      <body>
        <main>${raw(firstOpenScreenHtml(view))}</main>
        <script type="module">
          const root = document.querySelector(".vanilla-fo");
          const error = root.querySelector('[data-slot="error"]');
          async function save(answers) {
            const response = await fetch("/api/first-open", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(answers),
            }).catch(() => null);
            if (!response?.ok) {
              error.textContent = "Could not save your choices. Try again.";
              return;
            }
            location.assign("/");
          }
          // Enter in the date or a choice is Continue, as in any form.
          root.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" || event.repeat || !event.target.matches("input")) return;
            event.preventDefault();
            root.querySelector('[data-action="continue"]').click();
          });
          root.addEventListener("click", (event) => {
            const action = event.target.closest("[data-action]")?.dataset.action;
            if (action === "skip") return save({});
            if (action !== "continue") return;
            const date = root.querySelector("#vanilla-fo-date").value;
            const picked = root.querySelector('input[name="vanilla-fo-richness"]:checked');
            save({
              ...(date ? { examDate: date } : {}),
              ...(picked ? { richness: picked.value } : {}),
            });
          });
        </script>
      </body>
    </html>`;
}
