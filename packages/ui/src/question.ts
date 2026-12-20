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
  .vanilla-question { font-family: var(--font-interface); color: var(--ink); overflow-wrap: anywhere }
  .vanilla-question h2 { font-family: var(--font-heading) }
  .vanilla-question-label, .vanilla-question footer { color: var(--ink-muted) }
  .vanilla-question-prompt { white-space: pre-wrap; font-size: 1.25rem; line-height: 1.5 }
`;

/**
 * The question as the learner sees it in a chat host's panel. Only
 * learner-facing fields belong on this screen: never a passage, rubric or
 * model answer (ADR-0161). Maths in the question opts in with \\( \\) or
 * \\[ \\] delimiters; everything else stays text.
 */
export function questionHtml(view: {
  topic: string;
  instruction: string;
  /** The question exactly as the chat model wrote it. */
  question?: string;
  /** A short line above the topic, such as the placement check's position. */
  label?: string;
}): string {
  return `<section class="vanilla-question">
    ${view.label ? `<p class="vanilla-question-label">${escape(view.label)}</p>` : ""}
    <h2>${escape(view.topic)}</h2>
    ${view.question ? `<p class="vanilla-question-prompt">${prose(view.question)}</p>` : ""}
    <p>${escape(view.instruction)}</p>
    <footer role="status"></footer>
  </section>`;
}
