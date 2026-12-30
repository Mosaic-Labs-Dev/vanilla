import { readFileSync } from "node:fs";
import { mathsParts } from "./maths.js";
import { lessonCss } from "./lesson.js";
import { themeSwitchHtml } from "./inline.js";

/** Static packaged resources. The host chooses artwork, audio delivery and data access.
 * The view and its controller have no dependency on Hono or the learner store. */
function asset(file: string) {
  return readFileSync(new URL("../assets/" + file, import.meta.url), "utf8");
}

export const courseView = {
  html: asset("course.html").replace("<!-- theme switch -->", () => themeSwitchHtml()),
  css: asset("course.css") + "\n" + asset("maths.css") + "\n" + lessonCss,
  module: asset("course.mjs"),
  /** The upload's review step, shared by both apps (#121). */
  reviewModule: asset("review.mjs"),
  /** Plays `sound` as a seamless loop (ADR-0166). */
  loopModule: asset("loop.mjs"),
  /** Progress through the whole course (ADR-0167). */
  progressModule: asset("progress.mjs"),
  progressCss: asset("progress.css"),
  /** Exam question mode (ADR-0169). */
  examModule: asset("exam.mjs"),
  examCss: asset("exam.css") + "\n" + asset("maths.css"),
  sound: new URL("../assets/still-room.mp3", import.meta.url),
};

/** Only explicit LaTeX delimiters opt in. Keep every other character as text,
 * including HTML in an uploaded passage. Never parse prices or guess at prose. */
export function courseParts(text: string) {
  return mathsParts(text);
}
