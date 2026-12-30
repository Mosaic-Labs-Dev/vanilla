import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_MODELS,
  emptyStudentData,
  FakeLlm,
  JsonFileStore,
  loadTunables,
  type LlmClient,
} from "@vanilla/core";
import type { LlmClientInput } from "@vanilla/web/llm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BlockedRequest,
  MainLlm,
  NO_KEY,
  providerOnlyFetch,
  questionsAhead,
} from "../src/model-loop.js";
import type { SavedModelSettings } from "../src/model-settings.js";
import { desktopApp } from "./support/desktop-app.js";

const KEY = "sk-test-key-0123456789";

beforeEach(() => vi.spyOn(Math, "random").mockReturnValue(0.75));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("providerOnlyFetch", () => {
  it("reaches the chosen provider's host over https and nothing else", async () => {
    const network = vi.fn(async () => new Response("ok"));
    const guarded = providerOnlyFetch("openai", network as unknown as typeof fetch);
    await expect(guarded("https://api.openai.com/v1/responses")).resolves.toBeInstanceOf(Response);
    for (const url of [
      "https://api.anthropic.com/v1/messages",
      "http://api.openai.com/v1/responses",
      "https://api.openai.com.example.com/v1",
      "https://user:pass@api.openai.com/v1",
      "https://huggingface.co/model.onnx",
      "not a url",
    ])
      await expect(guarded(url)).rejects.toBeInstanceOf(BlockedRequest);
    expect(network).toHaveBeenCalledTimes(1);
  });
});

function settingsWith(saved: SavedModelSettings) {
  return { get: async () => saved };
}

describe("MainLlm", () => {
  it("fails without a key and makes no network call", async () => {
    const network = vi.fn();
    const llm = new MainLlm({
      keys: { read: async () => null },
      settings: settingsWith({ provider: "anthropic", models: {} }),
      fetch: network as unknown as typeof fetch,
    });
    await expect(llm.complete({ messages: [] })).rejects.toThrow(NO_KEY);
    expect(await llm.model()).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it("uses the saved provider, falls back to the default model, and hands the key only to the client", async () => {
    const built: LlmClientInput[] = [];
    const build = (input: LlmClientInput): LlmClient => {
      built.push(input);
      return new FakeLlm(["reply"]);
    };
    // The provider lists a model that hasn't passed the quality bar, so it isn't offered.
    const network = vi.fn(async (_url: string) => Response.json({ data: [{ id: "unevaluated" }] }));
    let saved: SavedModelSettings = { provider: "openai", models: { openai: "unevaluated" } };
    const llm = new MainLlm({
      keys: { read: async () => KEY },
      settings: { get: async () => saved },
      fetch: network as unknown as typeof fetch,
      build,
    });
    await expect(llm.complete({ messages: [] })).resolves.toEqual({ text: "reply" });
    expect(built).toHaveLength(1);
    expect(built[0]).toMatchObject({
      provider: "openai",
      model: DEFAULT_MODELS.openai,
      apiKey: KEY,
    });
    // Only the provider's list endpoint was reached, through the guarded fetch.
    expect(network.mock.calls.map(([url]) => new URL(String(url)).host)).toEqual([
      "api.openai.com",
    ]);
    await expect(built[0]!.fetch!("https://example.com/")).rejects.toBeInstanceOf(BlockedRequest);

    // A changed setting is read again only after invalidate().
    saved = { provider: "anthropic", models: {} };
    await llm.model();
    expect(built).toHaveLength(1);
    llm.invalidate();
    expect(await llm.model()).toEqual({ provider: "anthropic", model: DEFAULT_MODELS.anthropic });
  });

  it("retries after a failed key read", async () => {
    let fail = true;
    const llm = new MainLlm({
      keys: {
        read: async () => {
          if (fail) throw new Error("locked");
          return KEY;
        },
      },
      settings: settingsWith({ provider: "openai", models: {} }),
      fetch: (async () => Response.json({ data: [] })) as unknown as typeof fetch,
      build: () => new FakeLlm(["ok"]),
    });
    await expect(llm.complete({ messages: [] })).rejects.toThrow("locked");
    fail = false;
    await expect(llm.complete({ messages: [] })).resolves.toEqual({ text: "ok" });
  });
});

it("writes questions on demand while C119 is TBD (#464)", async () => {
  expect(questionsAhead(await loadTunables())).toBeNull();
});

// Done-when: the tutoring loop works offline except for calls to the student's
// chosen provider. The whole desktop path runs (core process, model bridge,
// main-process client, real OpenAI client) with every other host blocked.
it("runs a study session with the network blocked except the chosen provider", async () => {
  const blocked: string[] = [];
  // Anything that reaches for the global fetch is refused and noted.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      blocked.push(String(input instanceof Request ? input.url : input));
      throw new TypeError("network blocked in this test");
    }),
  );

  const replies = [
    draft("What is the area of a 2 m by 3 m rectangle?"),
    JSON.stringify({
      parts: [{ itemId: "target", score: 1, feedback: "Right.", markingConfidence: 0.9 }],
    }),
    draft("A rectangle has an area of 10 m² and is 5 m long. Work out its width."),
  ];
  const provider: { method: string; url: string; auth: string | null }[] = [];
  // The only network the main process has: a stand-in for api.openai.com.
  const network = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.host !== "api.openai.com") throw new TypeError(`unexpected host ${url.host}`);
    provider.push({
      method: request.method,
      url: url.pathname,
      auth: request.headers.get("authorization"),
    });
    if (url.pathname === "/v1/models") return Response.json({ data: [] });
    return Response.json({
      id: "resp_test",
      object: "response",
      status: "completed",
      model: DEFAULT_MODELS.openai,
      output: [
        {
          type: "message",
          id: "msg_test",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: replies.shift(), annotations: [] }],
        },
      ],
    });
  }) as typeof fetch;

  const dir = mkdtempSync(join(tmpdir(), "vanilla-offline-"));
  const data = emptyStudentData("dev");
  data.map.items = [
    {
      id: "area",
      label: "Area of a rectangle",
      sourceQuote: "The area of a rectangle is its length times its width.",
      source: { fileName: "L1.pdf", pages: [2] },
    },
  ];
  await new JsonFileStore(dir).save(data);

  const llm = new MainLlm({
    keys: { read: async () => KEY },
    settings: settingsWith({ provider: "openai", models: {} }),
    fetch: network,
  });
  const { post } = desktopApp(dir, llm);
  expect((await post("example", {})).status).toBe(200);
  expect((await post("end-placement")).status).toBe(200);
  const first = (await (await post("practice")).json()) as { token: string; prompt: string };
  expect(first.prompt).toContain("2 m by 3 m");
  const marked = await post("mark", {
    token: first.token,
    answer: "6 m²",
    responseTimeMs: 3000,
    consent: true,
  });
  expect(marked.status).toBe(200);
  expect(await marked.json()).toMatchObject({ score: 1 });
  const next = (await (await post("practice")).json()) as { prompt: string };
  expect(next.prompt).toContain("Work out its width");

  expect(blocked).toEqual([]);
  expect(provider.map((r) => `${r.method} ${r.url}`)).toEqual([
    "GET /v1/models",
    "POST /v1/responses",
    "POST /v1/responses",
    "POST /v1/responses",
  ]);
  expect(provider.every((r) => r.auth === `Bearer ${KEY}`)).toBe(true);
});

function draft(prompt: string) {
  return JSON.stringify({
    difficulty: 0,
    question: {
      version: 1,
      format: "free-text",
      answerType: "text",
      prompt,
      itemIds: ["target"],
      rubric: [{ itemId: "target", marks: 1, criteria: "Private solution" }],
    },
  });
}
