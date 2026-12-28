import { describe, expect, it } from "vitest";
import {
  emptyStudentData,
  FakeLlm,
  loadTunables,
  MemoryStore,
  type StudentData,
} from "@vanilla/core";
import { statusSummary, type StatusCounts } from "@vanilla/ui";
import { inlineTokenCss, themeScript } from "@vanilla/ui/inline";
import { createApp } from "../src/app.js";

/** A synthetic student with distinct counts: 3 items, 2 links, 1 queued question. */
function seededStudent(studentId: string): StudentData {
  const data = emptyStudentData(studentId);
  data.map.items = ["a", "b", "c"].map((id) => ({ id, label: `Item ${id}` }));
  data.map.edges = [
    { from: "a", to: "b", confidence: 1, source: "stated" },
    { from: "b", to: "c", confidence: 1, source: "inferred" },
  ];
  data.queue = [
    {
      id: "q1",
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt: "Explain b.",
      itemIds: ["b"],
      rubric: [{ itemId: "b", marks: 1, criteria: "Explains b." }],
      difficulty: null,
      createdAt: "2026-12-16T00:00:00.000Z",
    },
  ];
  return data;
}

describe("web app", () => {
  it("serves health and student status", async () => {
    const app = createApp({ store: new MemoryStore(), tunables: await loadTunables(), llm: null });

    const health = await app.request("/api/health");
    expect(await health.json()).toEqual({ ok: true, llmConfigured: false });

    const status = await app.request("/api/students/dev/status");
    expect(await status.json()).toMatchObject({ items: 0, queuedQuestions: 0 });
  });

  it("shows a readable summary and keeps the original diagnostics available", async () => {
    const tunables = await loadTunables();
    const app = createApp({ store: new MemoryStore(), tunables, llm: null });
    const page = await app.request("/");
    expect(page.status).toBe(200);
    const body = await page.text();
    const status = { items: 0, edges: 0, queuedQuestions: 0, tunables: tunables.ids().length };
    expect(body).toContain(inlineTokenCss());
    expect(body).toContain("background: var(--paper) var(--grain)");
    expect(body).toContain("color: var(--ink)");
    expect(body).toContain("<h2>Server status</h2>");
    expect(body).toContain(statusSummary(status));
    expect(body).toContain("No language model configured.");
    expect(body).toContain("<summary>Raw diagnostics</summary>");
    const raw = body.match(/<pre id="status">([\s\S]*?)<\/pre>/)?.[1];
    expect(JSON.parse(raw!.replaceAll("&quot;", '"'))).toEqual({
      health: await (await app.request("/api/health")).json(),
      status: await (await app.request("/api/students/dev/status")).json(),
    });
  });

  it("keeps raw diagnostics and design token names in a fixed-width face", async () => {
    const app = createApp({ store: new MemoryStore(), tunables: await loadTunables(), llm: null });
    for (const route of ["/", "/design"]) {
      const body = await (await app.request(route)).text();
      const page = body.replace(inlineTokenCss(), "").replace(/\s+/g, " ");
      expect(page).toContain('pre, code { font-family: "Latin Modern Mono", monospace; }');
      expect(page).toContain("font-family: var(--font-interface);");
      expect(page).toContain("font-family: var(--font-heading);");
    }
  });

  it("previews every shared token without asking a model", async () => {
    const llm = new FakeLlm([]);
    const app = createApp({ store: new MemoryStore(), tunables: await loadTunables(), llm });
    const page = await app.request("/design");
    expect(page.status).toBe(200);
    const body = await page.text();
    const css = inlineTokenCss();
    expect(body).toContain(css);
    expect(body).toContain('<span class="light">Light</span>');
    expect(body).toContain('<span class="dark">Dark</span>');
    for (const token of css.match(/--[a-z-]+(?=:)/g)!) {
      expect(body).toContain(`<code>${token}</code>`);
      expect(body).toContain(`var(${token})`);
    }
    expect(body).toContain("Latin Modern Roman <em>Italic</em>");
    expect(body).toContain("Latin Modern Roman <strong>Bold</strong>");
    expect(llm.requests).toEqual([]);
  });

  it("previews both helpers on a native link without waiting for motion", async () => {
    const app = createApp({ store: new MemoryStore(), tunables: await loadTunables(), llm: null });
    const page = await app.request("/design");
    const preview = (await page.text())
      .replace(inlineTokenCss(), "")
      .replace(`<script>${themeScript()}</script>`, "")
      .replace(/\s+/g, " ");
    expect(preview).toContain(
      '<a href="/" class="vanilla-motion-ink vanilla-motion-rule">Vanilla</a>',
    );
    expect(preview).toContain(
      "header a { color: var(--ink-muted); border-bottom: thin solid var(--ink-muted);",
    );
    expect(preview).toContain(
      "header a:hover, header a:focus-visible { color: var(--ink); border-color: var(--ink);",
    );
    expect(preview).not.toMatch(/<script|transition|animation|outline:\s*none/i);
  });

  it("reports a configured model without calling it", async () => {
    const llm = new FakeLlm([]);
    const app = createApp({ store: new MemoryStore(), tunables: await loadTunables(), llm });
    expect(await (await app.request("/")).text()).toContain("Language model configured.");
    expect(llm.requests).toEqual([]);
  });

  it("shows distinct item, link and queue counts in the right places", async () => {
    const tunables = await loadTunables();
    const store = new MemoryStore();
    await store.save(seededStudent("dev"));
    const app = createApp({ store, tunables, llm: null });
    const status = (await (await app.request("/api/students/dev/status")).json()) as StatusCounts;
    expect(status).toEqual({
      items: 3,
      edges: 2,
      queuedQuestions: 1,
      tunables: tunables.ids().length,
    });

    const body = await (await app.request("/status")).text();
    expect(body).toContain("The map has 3 items and 2 links.");
    expect(body).toContain("The queue holds 1 question.");
    expect(body).toContain(statusSummary(status));
    // A swap of any two counts would show a different summary.
    for (const swapped of [
      { ...status, items: status.edges, edges: status.items },
      { ...status, items: status.queuedQuestions, queuedQuestions: status.items },
      { ...status, edges: status.queuedQuestions, queuedQuestions: status.edges },
    ]) {
      expect(body).not.toContain(statusSummary(swapped));
    }
  });
});
