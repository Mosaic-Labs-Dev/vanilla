import { expect, it, vi } from "vitest";
import { FakeLlm, loadTunables, MemoryStore } from "@vanilla/core";
import { inlineTokenCss, studyAssets, themeScript } from "@vanilla/ui/inline";
import { createApp } from "../src/app.js";

it("serves the local self-check and shared menu without touching learner data or a model", async () => {
  const store = new MemoryStore();
  const load = vi.spyOn(store, "load");
  const save = vi.spyOn(store, "save");
  const llm = new FakeLlm([]);
  const app = createApp({ store, tunables: await loadTunables(), llm });
  const page = await app.request("/design/study");
  expect(page.status).toBe(200);
  expect(page.headers.get("content-type")).toMatch(/^text\/html/);
  const body = await page.text();
  const { css, module } = studyAssets();
  expect(body).toContain(inlineTokenCss());
  expect(body).toContain(css);
  expect(body).toContain("<main data-study>");
  expect(body).toContain('id="prompt"');
  expect(body).toContain('<div class="study-answer-slot"></div>');
  expect(body).toContain('import { mountAnswerInput, mountStudyMenu } from "/design/study.mjs"');
  expect(body).toMatch(
    /mountAnswerInput\(entry, \{\s+labelledBy: "prompt",\s+inputMode: "numeric"/,
  );
  expect(body).toContain('class="study-answer" tabindex="-1" hidden');
  expect(body).toContain('class="study-next">Next</button>');
  expect(body).toContain("receipt.textContent");
  // The shared theme script keeps one display setting; nothing else may use storage.
  expect(body).toContain(themeScript());
  expect(body.replace(themeScript(), "")).not.toMatch(
    /\.innerHTML|fetch\(|localStorage|sessionStorage|\/api\//,
  );

  const script = await app.request("/design/study.mjs");
  expect(script.status).toBe(200);
  expect(script.headers.get("content-type")).toMatch(/^text\/javascript/);
  expect(await script.text()).toBe(module);
  expect(load).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(llm.requests).toEqual([]);
});

it("keeps the learner specimen opt-in", async () => {
  const app = createApp({ store: new MemoryStore(), tunables: await loadTunables(), llm: null });
  for (const route of ["/", "/design"]) {
    const page = await app.request(route);
    expect(await page.text()).not.toMatch(/data-study|\/design\/study/);
  }
});
