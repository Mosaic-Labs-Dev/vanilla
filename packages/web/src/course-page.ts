import { readFileSync } from "node:fs";
import type { Hono } from "hono";
import { html, raw } from "hono/html";
import { DEFAULT_COURSE } from "@vanilla/core";
import { courseView } from "@vanilla/ui/course";
import { uploadPanel } from "./upload-panel.js";
import { pageKeys, pageTheme } from "./page-theme.js";

export function mountCourseAssets(app: Hono) {
  app.get("/course.mjs", (c) =>
    c.body(courseView.module, 200, { "Content-Type": "text/javascript; charset=utf-8" }),
  );
  app.get("/review.mjs", (c) =>
    c.body(courseView.reviewModule, 200, { "Content-Type": "text/javascript; charset=utf-8" }),
  );
  app.get("/loop.mjs", (c) =>
    c.body(courseView.loopModule, 200, { "Content-Type": "text/javascript; charset=utf-8" }),
  );
  app.get("/progress.mjs", (c) =>
    c.body(courseView.progressModule, 200, { "Content-Type": "text/javascript; charset=utf-8" }),
  );
  app.get("/exam.mjs", (c) =>
    c.body(courseView.examModule, 200, { "Content-Type": "text/javascript; charset=utf-8" }),
  );
  app.get("/course.mp3", (c) =>
    c.body(readFileSync(courseView.sound), 200, { "Content-Type": "audio/mpeg" }),
  );
  // Serve the repository reference in the checkout. No adaptation is shipped.
  app.get("/course.jpg", (c) => {
    try {
      const file = new URL("../../../docs/design/images/logo.jpg", import.meta.url);
      return c.body(readFileSync(file), 200, { "Content-Type": "image/jpeg" });
    } catch {
      return c.notFound();
    }
  });
}

export function coursePage(
  state: "new" | "saved" | "offline" | "unavailable",
  practice = false,
  progress = false,
  /** The course the page is open on, or null on the upload page of a further course. */
  course: string | null = DEFAULT_COURSE,
) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Vanilla</title>
        ${pageTheme()} ${pageKeys()}
        <style>
          ${raw(courseView.css)}
        </style>
      </head>
      <body>
        <main data-course=${state} data-name=${course ?? ""}>
          ${raw(courseView.html)} ${state === "new" ? uploadPanel(course === null) : ""}
          <p id="loading" class="sheet quiet" role="status">
            Opening Vanilla… <a href="">Retry</a>
            <noscript>Enable JavaScript to study.</noscript>
          </p>
        </main>
        <script type="module">
          import { loopingAudio } from "/loop.mjs";
          import { mountCourse } from "/course.mjs";
          const { course: state, name } = document.querySelector("[data-course]").dataset;
          let snapshot;
          document.getElementById("all-courses").hidden =
            state !== "saved" && location.pathname !== "/new-course";
          if (state === "saved") {
            document.getElementById("restart").href = location.pathname;
            document.getElementById("status-link").href =
              "/status?course=" + encodeURIComponent(name);
            const progressLink = document.getElementById("course-progress");
            progressLink.href = "/courses/" + encodeURIComponent(name) + "/progress";
            progressLink.hidden = ${progress ? "false" : "true"};
            const examLink = document.getElementById("course-exam");
            examLink.href = "/courses/" + encodeURIComponent(name) + "/exam";
            examLink.hidden = ${practice ? "false" : "true"};
          }
          async function post(action, data) {
            const response = await fetch("/api/course/" + action, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(name ? { "X-Vanilla-Course-Name": name } : {}),
                ...(snapshot ? { "X-Vanilla-Course": snapshot } : {}),
              },
              body: JSON.stringify(data),
            });
            if (response.status === 409) return { changed: true };
            if (!response.ok) throw new Error("Course unavailable");
            if (action === "example") {
              const current = response.headers.get("X-Vanilla-Course");
              if (snapshot && snapshot !== current) return { changed: true };
              snapshot = current;
            }
            return response.json();
          }
          mountCourse(document.querySelector("[data-course]"), {
            logo: "/course.jpg",
            audio: loopingAudio(window, "/course.mp3"),
            soundEnabled() {
              try {
                return sessionStorage.getItem("vanilla.sound") !== "off";
              } catch {
                return true;
              }
            },
            setSoundEnabled(enabled) {
              try {
                sessionStorage.setItem("vanilla.sound", enabled ? "on" : "off");
              } catch {
                /* Playback is still controllable on this page. */
              }
            },
            next: (after) => post("example", { after }),
            ...(${progress ? "true" : "false"}
              ? {
                  progress: () => post("progress", {}),
                  setExamDate: (date) => post("exam-date", { date }),
                }
              : {}),
            ...(${practice ? "true" : "false"}
              ? {
                  practice: (carryOn) =>
                    post(
                      "practice",
                      carryOn ? { consent: true, carryOn: true } : { consent: true },
                    ),
                  endPlacement: () => post("end-placement", { consent: true }),
                  explain: (token) => post("explain", { consent: true, token }),
                  moveOn: (token) => post("move-on", { consent: true, token }),
                  feedbackTime: (token, feedbackTimeMs) =>
                    post("feedback-time", { consent: true, token, feedbackTimeMs }),
                  mark: (token, answer, responseTimeMs, idleMs) =>
                    post("mark", { consent: true, token, answer, responseTimeMs, idleMs }),
                  // The photo goes to the student's own model for marking only (#705).
                  markPhoto: (token, photo, responseTimeMs) =>
                    post("mark", { consent: true, token, answer: "", responseTimeMs, photo }),
                }
              : {}),
            compare: (token, answer) => post("compare", { token, answer }),
          });
          document.getElementById("loading").hidden = true;
        </script>
      </body>
    </html>`;
}
