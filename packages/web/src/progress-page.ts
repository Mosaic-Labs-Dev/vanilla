// Progress through one course (ADR-0167). The page source holds no course
// contents: they come from the local API, as on the course page.

import { html, raw } from "hono/html";
import { courseView } from "@vanilla/ui/course";
import { pageKeys, pageTheme } from "./page-theme.js";

export function progressPage(name: string) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Progress · Vanilla</title>
        ${pageTheme()} ${pageKeys()}
        <style>
          ${raw(courseView.progressCss)}
        </style>
      </head>
      <body>
        <main>
          <p><a href="/courses/${name}" data-key="b">Back to the course</a></p>
          <h1>Progress: ${name}</h1>
          <div id="course-progress" data-name="${name}"><p role="status">Loading progress…</p></div>
          <noscript>Enable JavaScript to see your progress.</noscript>
          <p><button type="button" data-key-help>Keyboard shortcuts</button></p>
        </main>
        <script type="module">
          import { mountCourseProgress } from "/progress.mjs";
          const root = document.getElementById("course-progress");
          mountCourseProgress(root, async () => {
            const response = await fetch("/api/course/overview", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Vanilla-Course-Name": root.dataset.name,
              },
              body: "{}",
            });
            if (!response.ok) throw new Error("Progress unavailable");
            return response.json();
          });
        </script>
      </body>
    </html>`;
}
