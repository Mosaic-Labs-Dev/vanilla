import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import { questionCss, stateHtml } from "@vanilla/ui";
import { hostThemedTokenCss, mathsCss } from "@vanilla/ui/inline";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";

const uri = "ui://vanilla/question.html";
let html: string | undefined;

function questionDocument() {
  if (html) return html;
  const entry = new URL(
    import.meta.url.endsWith(".ts") ? "./question-app.ts" : "./question-app.js",
    import.meta.url,
  );
  const script = buildSync({
    entryPoints: [fileURLToPath(entry)],
    bundle: true,
    write: false,
    minify: true,
    // SDK debug logs can include the entire brief and the learner’s answer.
    drop: ["console"],
    conditions: entry.pathname.endsWith(".ts") ? ["development"] : [],
  }).outputFiles[0]!.text;
  html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <style>${hostThemedTokenCss()}
    ${mathsCss()}
    body { background: var(--paper); color: var(--ink); font-family: var(--font-interface) }
    ${questionCss}</style></head><body>
    <main>${stateHtml({ kind: "working", step: "Getting your question" })}</main>
    <script>${script}</script></body></html>`;
  return html;
}

// Keep the study tools' schemas and callbacks intact. The SDK exposes metadata
// at registration time and the study module registers several tools together.
// The panel belongs to show_question: it is the first call that has the
// question's wording, and it never carries the passage (ADR-0161).
export class StudyServer extends McpServer {
  override registerTool = new Proxy(super.registerTool, {
    apply(register, server, [name, config, callback]) {
      if (name === "show_question") {
        registerAppResource(server, "question", uri, {}, () => ({
          contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: questionDocument() }],
        }));
        config = { ...config, _meta: { ...config._meta, ui: { resourceUri: uri } } };
      }
      return Reflect.apply(register, server, [name, config, callback]);
    },
  });
}
