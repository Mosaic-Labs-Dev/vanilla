// The study panel (ADR-0162). It runs the whole study loop: it fetches each
// question through app-only tools, takes the answer in its own box, hands the
// marking request to the chat model only after the answer, and shows the mark.
import { App, applyDocumentTheme } from "@modelcontextprotocol/ext-apps/app-with-deps";
import {
  panelFeedbackHtml,
  panelMessageHtml,
  panelQuestionHtml,
  placementLabel,
  stateHtml,
} from "@vanilla/ui";

// Keep browser globals local so DOM fetch types do not replace Node’s in server tests.
interface Element {
  innerHTML: string;
  textContent: string;
  querySelector(selector: string): (Element & { value?: string; focus?(): void }) | null;
  closest(selector: string): Element | null;
  getAttribute(name: string): string | null;
  addEventListener(type: "click", listener: (event: { target: unknown }) => void): void;
}
declare const document: { querySelector(selector: "main"): Element };

interface View {
  question: string;
  placement: boolean;
  placementCheck?: { number: number; of: number };
  lesson?: { passage: string; fileName: string; pages: number[]; asked: boolean };
  explainable: boolean;
  stretch?: { note: string };
  stopSuggestion?: { message: string };
}
type Step = { kind: "question"; view: View } | { kind: "done" } | { kind: "no-course" };
interface Mark {
  score: number;
  feedback: string;
  next: Step;
}

const app = new App({ name: "Vanilla", version: "0.0.0" });
const root = document.querySelector("main");
const CHECK_CHAT = "Check the chat for the next step.";
// MCP's JSON-RPC code for a request that timed out (ErrorCode.RequestTimeout).
const REQUEST_TIMEOUT = -32001;

let course: string | undefined;
let current: { view: View; shownAt: number } | undefined;
let carryOn = false;
let next: Step | undefined;
let busy = false;

// Follow the host's light or dark theme. Without one, the page stays light.
function followTheme(theme: unknown) {
  if (theme === "light" || theme === "dark") applyDocumentTheme(theme);
}
app.onhostcontextchanged = (context) => followTheme(context.theme);

function message(text: string) {
  current = undefined;
  root.innerHTML = panelMessageHtml(text);
}

function working(step: string) {
  root.innerHTML = stateHtml({ kind: "working", step });
}

function show(step: Step | undefined) {
  if (!step || step.kind === "no-course") return message(CHECK_CHAT);
  if (step.kind === "done") return message("Nothing is left to ask right now.");
  const { view } = step;
  const label = view.placement
    ? placementLabel(view.placementCheck)
    : view.stretch
      ? view.stretch.note
      : undefined;
  root.innerHTML = panelQuestionHtml({
    question: view.question,
    ...(label ? { label } : {}),
    ...(view.lesson
      ? {
          lesson: {
            passage: view.lesson.passage,
            source: `${view.lesson.fileName}, p. ${view.lesson.pages.join(", ")}`,
          },
        }
      : {}),
    explainable: view.explainable,
    moveOn: Boolean(view.lesson?.asked),
    endPlacement: view.placement,
  });
  current = { view, shownAt: performance.now() };
}

function structured(result: { structuredContent?: unknown; isError?: boolean }) {
  return !result.isError && result.structuredContent && typeof result.structuredContent === "object"
    ? (result.structuredContent as Record<string, unknown>)
    : undefined;
}

async function call(name: string, args: Record<string, unknown>) {
  const result = await app.callServerTool({
    name,
    arguments: { ...(course ? { course } : {}), ...args },
  });
  return structured(result);
}

async function step(name: string, args: Record<string, unknown> = {}) {
  show((await call(name, args)) as Step | undefined);
}

// Waits for the chat model's mark. The server holds the call until it comes;
// a call the host times out is simply made again.
async function waitForMark(markId: string): Promise<Mark | undefined> {
  for (;;) {
    try {
      const result = await app.callServerTool({ name: "panel_mark", arguments: { markId } });
      return structured(result) as Mark | undefined;
    } catch (error) {
      if ((error as { code?: unknown }).code !== REQUEST_TIMEOUT) throw error;
    }
  }
}

async function submit() {
  if (!current) return;
  const box = root.querySelector("textarea");
  const answer = box?.value?.trim() ?? "";
  if (!answer) return box?.focus?.();
  const { view, shownAt } = current;
  const responseTimeMs = Math.round(performance.now() - shownAt);
  working("Marking your answer");
  const handoff = await call("panel_answer", {
    question: view.question,
    answer,
    responseTimeMs,
    ...(carryOn ? { carryOn } : {}),
  });
  carryOn = false;
  if (typeof handoff?.markId !== "string" || typeof handoff.request !== "string")
    return message(CHECK_CHAT);
  const prompt = typeof handoff.prompt === "string" ? handoff.prompt : "";
  // Written answers are marked by the chat model, and only now, after the answer.
  const host = app.getHostCapabilities();
  if (!host?.message) {
    return message(
      "This chat app does not let the panel ask its model to mark an answer, so this one can't be marked.",
    );
  }
  if (host.updateModelContext) {
    await app.updateModelContext({ content: [{ type: "text", text: handoff.request }] });
    const sent = await app.sendMessage({ role: "user", content: [{ type: "text", text: prompt }] });
    if (sent.isError) return message(CHECK_CHAT);
  } else {
    const sent = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: `${prompt}\n\n${handoff.request}` }],
    });
    if (sent.isError) return message(CHECK_CHAT);
  }
  const mark = await waitForMark(handoff.markId);
  if (!mark || typeof mark.score !== "number") return message(CHECK_CHAT);
  next = mark.next;
  const stop = mark.next.kind === "question" ? mark.next.view.stopSuggestion?.message : undefined;
  root.innerHTML = panelFeedbackHtml({
    score: mark.score,
    feedback: mark.feedback,
    ...(stop ? { stop } : {}),
    hasNext: mark.next.kind === "question",
  });
}

async function act(action: string) {
  switch (action) {
    case "submit":
      return submit();
    case "explain":
      working("Getting the explanation");
      return step("panel_explain");
    case "move-on":
      working("Getting the next question");
      return step("panel_move_on", carryOn ? { carryOn } : {});
    case "end-placement":
      working("Getting the next question");
      return step("panel_end_placement");
    case "next": {
      // Going on after a suggestion to stop is the learner's choice (ADR-0054).
      carryOn = next?.kind === "question" && Boolean(next.view.stopSuggestion);
      return show(next);
    }
  }
}

root.addEventListener("click", ({ target }) => {
  const button = (target as Element | null)?.closest?.("[data-action]");
  const action = button?.getAttribute("data-action");
  if (!action || busy) return;
  busy = true;
  act(action)
    .catch(() => message(CHECK_CHAT))
    .finally(() => (busy = false));
});

// study_next opened the panel. Its result names the course and nothing else.
app.ontoolresult = async (result) => {
  const opened = structured(result);
  if (opened?.panel !== true) return message(CHECK_CHAT);
  course = typeof opened.course === "string" ? opened.course : undefined;
  try {
    await step("panel_question");
  } catch {
    message(CHECK_CHAT);
  }
};

app
  .connect()
  .then(() => followTheme(app.getHostContext()?.theme))
  .catch(() => {
    root.innerHTML = stateHtml({ kind: "error", reason: "connection" });
  });
