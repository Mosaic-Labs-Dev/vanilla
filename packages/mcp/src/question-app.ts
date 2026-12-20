import { App, applyDocumentTheme } from "@modelcontextprotocol/ext-apps/app-with-deps";
import { placementLabel, questionHtml, questionProgress, stateHtml } from "@vanilla/ui";

// Keep browser globals local so DOM fetch types do not replace Node’s in server tests.
declare const document: {
  querySelector(selector: "main"): {
    innerHTML: string;
    textContent: string;
    firstElementChild: {
      isConnected: boolean;
      querySelector(selector: "footer"): { textContent: string };
    };
  };
};

const app = new App({ name: "Vanilla", version: "0.0.0" });
const root = document.querySelector("main");
const failure = stateHtml({ kind: "error", reason: "connection" });

// Follow the host's light or dark theme. Without one, the page stays light.
function followTheme(theme: unknown) {
  if (theme === "light" || theme === "dark") applyDocumentTheme(theme);
}
app.onhostcontextchanged = (context) => followTheme(context.theme);

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function position(value: unknown): { number: number; of: number } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { number, of } = value as Record<string, unknown>;
  return typeof number === "number" && typeof of === "number" ? { number, of } : undefined;
}

// show_question echoes only learner-facing fields: the topic, the question as
// written and whether it is part of the placement check (ADR-0161).
app.ontoolresult = async ({ structuredContent, isError }) => {
  const shown = structuredContent && typeof structuredContent === "object" ? structuredContent : {};
  const fields = shown as Record<string, unknown>;
  const topic = text(fields.topic);
  const question = text(fields.question);
  if (isError || !topic || !question) {
    root.textContent = "Check the chat for the next step.";
    return;
  }
  const label =
    fields.placement === true
      ? placementLabel(position(fields.placementCheck))
      : fields.stretch === true
        ? "Stretch question, likely beyond the syllabus"
        : undefined;
  root.innerHTML = questionHtml({
    topic,
    question,
    instruction: "Reply in chat.",
    ...(label ? { label } : {}),
  });
  const section = root.firstElementChild;
  try {
    const result = await app.callServerTool({ name: "study_progress", arguments: {} });
    const progress = result.structuredContent;
    const answered =
      progress && typeof progress === "object" && "answered" in progress
        ? progress.answered
        : undefined;
    if (!result.isError && typeof answered === "number" && section.isConnected) {
      section.querySelector("footer").textContent = questionProgress(answered);
    }
  } catch {
    // Hosts can decline tool calls. The question remains usable in chat.
  }
};
app
  .connect()
  .then(() => followTheme(app.getHostContext()?.theme))
  .catch(() => {
    root.innerHTML = failure;
  });
