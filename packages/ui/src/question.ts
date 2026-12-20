// The study panel in a chat host (ADR-0162): the question, the answer box, the
// mark and the next step, all inside the MCP Apps view. Only learner-facing
// fields belong here: never a rubric or model answer, and the course passage
// only as a lesson the learner is taught from before answering.

import { prose } from "./question-screen.js";
import { escape } from "./states.js";

export function questionProgress(answered: number): string {
  return `Questions answered: ${answered}`;
}

/** Names a placement question, so the learner can see the check is running. */
export function placementLabel(check?: { number: number; of: number }): string {
  return check ? `Placement check · ${check.number} of ${check.of}` : "Placement check";
}

export const questionCss = `
  .vanilla-question { font-family: var(--font-interface); color: var(--ink); overflow-wrap: anywhere; display: grid; gap: 0.75rem }
  .vanilla-question p { margin: 0 }
  .vanilla-question-label, .vanilla-question footer, .vanilla-question-source { color: var(--ink-muted); font-size: 0.875rem }
  .vanilla-question-prompt { white-space: pre-wrap; font-size: 1.125rem; line-height: 1.5 }
  .vanilla-question-lesson { white-space: pre-wrap; border-left: 2px solid var(--ink-muted); padding-left: 0.75rem; margin: 0 }
  .vanilla-question textarea { width: 100%; box-sizing: border-box; min-height: 6rem; font: inherit; color: inherit; background: transparent; border: 1px solid var(--ink-muted); border-radius: 0.375rem; padding: 0.5rem }
  .vanilla-question-actions { display: flex; flex-wrap: wrap; gap: 0.5rem }
  .vanilla-question button { font: inherit; padding: 0.375rem 0.875rem; border-radius: 0.375rem; border: 1px solid var(--ink-muted); background: transparent; color: inherit; cursor: pointer }
  .vanilla-question button[data-action="submit"], .vanilla-question button[data-action="next"] { background: var(--ink); color: var(--paper); border-color: var(--ink) }
  .vanilla-question-score { font-size: 1.5rem; font-family: var(--font-heading) }
`;

/** What the panel shows for one question. */
export interface PanelQuestionView {
  /** The question exactly as the learner sees it. Maths opts in with \\( \\) or \\[ \\]. */
  question: string;
  /** A short line above the question, such as the placement check's position. */
  label?: string;
  /** The course passage, when the learner is taught first. */
  lesson?: { passage: string; source: string };
  /** Offer Explain (ADR-0160). */
  explainable: boolean;
  /** Offer Move on: after an explanation the learner may leave without answering. */
  moveOn: boolean;
  /** Offer to end the placement check (ADR-0147). */
  endPlacement: boolean;
}

/** The question, an answer box and the actions the learner may take. */
export function panelQuestionHtml(view: PanelQuestionView): string {
  const actions = [
    `<button type="button" data-action="submit">Check answer</button>`,
    view.explainable ? `<button type="button" data-action="explain">Explain</button>` : "",
    view.moveOn ? `<button type="button" data-action="move-on">Move on</button>` : "",
    view.endPlacement
      ? `<button type="button" data-action="end-placement">Skip the placement check</button>`
      : "",
  ].join("");
  return `<section class="vanilla-question">
    ${view.label ? `<p class="vanilla-question-label">${escape(view.label)}</p>` : ""}
    ${
      view.lesson
        ? `<blockquote class="vanilla-question-lesson">${prose(view.lesson.passage)}</blockquote>
    <p class="vanilla-question-source">${escape(view.lesson.source)}</p>`
        : ""
    }
    <p class="vanilla-question-prompt">${prose(view.question)}</p>
    <textarea aria-label="Your answer" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
    <div class="vanilla-question-actions">${actions}</div>
    <footer role="status"></footer>
  </section>`;
}

/** The mark and feedback after an answer, with the next step. */
export function panelFeedbackHtml(view: {
  score: number;
  feedback: string;
  /** A suggestion to stop (ADR-0054); the learner may keep going. */
  stop?: string;
  /** False when nothing is left to ask. */
  hasNext: boolean;
}): string {
  return `<section class="vanilla-question">
    <p class="vanilla-question-score">${Math.round(view.score * 100)}%</p>
    ${view.feedback ? `<p>${prose(view.feedback)}</p>` : ""}
    ${view.stop ? `<p class="vanilla-question-label">${escape(view.stop)}</p>` : ""}
    <div class="vanilla-question-actions">${
      view.hasNext
        ? `<button type="button" data-action="next">${view.stop ? "Keep going" : "Next question"}</button>`
        : `<p>Nothing is left to ask right now.</p>`
    }</div>
  </section>`;
}

/** A plain message in the panel, such as the end of the course or a problem. */
export function panelMessageHtml(text: string): string {
  return `<section class="vanilla-question"><p>${escape(text)}</p></section>`;
}
