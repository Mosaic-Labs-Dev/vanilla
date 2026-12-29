import { describe, expect, it, vi } from "vitest";
import { afterChange, CHANNELS, handleRequest, hostHandlers } from "../src/ipc.js";
import { menuTemplate } from "../src/menu.js";
import { APP_HOME, APP_SETTINGS, startUrl } from "../src/navigation.js";
import { answerPage } from "../src/pages.js";

const KEY = "sk-synthetic-page-key";

function deps(saved: boolean) {
  return {
    keys: {
      status: vi.fn(async () => ({ saved, secureStorage: true as const })),
      read: vi.fn(async () => (saved ? KEY : null)),
      save: vi.fn(async () => ({ ok: true as const })),
      remove: vi.fn(async () => {}),
    },
    settings: {
      get: vi.fn(async () => ({ provider: "anthropic" as const, models: {} })),
      setProvider: vi.fn(async () => {}),
      setModel: vi.fn(async () => {}),
    },
    fetch: vi.fn(async () => ({ ok: true, json: async () => ({ data: [] }) })),
  };
}

describe("the window's pages", () => {
  it("opens on settings while no key is saved, and on the course once one is", () => {
    expect(startUrl(false)).toBe(APP_SETTINGS);
    expect(startUrl(true)).toBe(APP_HOME);
  });

  it("renders the shared settings screen in the main process, without the key", async () => {
    const core = vi.fn(async () => new Response("core"));
    const response = await answerPage(new Request(APP_SETTINGS), deps(true), core);
    expect(response.headers.get("content-type")).toContain("text/html");
    const page = await response.text();
    expect(page).toContain('class="vanilla-set"');
    expect(page).toContain("A key is saved on this device.");
    expect(page).toContain('href="/"');
    expect(page).not.toContain(KEY);
    expect(core).not.toHaveBeenCalled();
  });

  it("leads the first saved key on to the first-open screen", async () => {
    const page = await (
      await answerPage(new Request(APP_SETTINGS), deps(false), async () => new Response())
    ).text();
    expect(page).toContain('"/first-open"');
    expect(page).not.toContain("Back to studying");
  });

  it("passes every other page to the core process", async () => {
    const core = vi.fn(async () => new Response("core"));
    const response = await answerPage(new Request(APP_HOME), deps(true), core);
    expect(await response.text()).toBe("core");
    expect(
      (await answerPage(new Request(APP_SETTINGS, { method: "POST" }), deps(true), core)).status,
    ).toBe(405);
  });

  it("offers settings, the first-open screen and studying in the menu", () => {
    const open = { study: vi.fn(), courses: vi.fn(), settings: vi.fn(), firstOpen: vi.fn() };
    const template = menuTemplate("linux", open);
    const items = template.flatMap((m) => m.submenu ?? []);
    items.find((i) => i.label === "Settings…")!.click!();
    items.find((i) => i.label === "Exam date and lessons…")!.click!();
    items.find((i) => i.label === "Study")!.click!();
    expect(open.settings).toHaveBeenCalledOnce();
    expect(open.firstOpen).toHaveBeenCalledOnce();
    items.find((i) => i.label === "Courses")!.click!();
    expect(open.study).toHaveBeenCalledOnce();
    expect(open.courses).toHaveBeenCalledOnce();
    const keys = items.flatMap((i) => i.accelerator ?? []);
    expect(keys).toEqual(["CmdOrCtrl+1", "CmdOrCtrl+2", "CmdOrCtrl+3", "CmdOrCtrl+,"]);
    expect(template.some((m) => m.role === "editMenu")).toBe(true);
  });
});

describe("afterChange", () => {
  it("tells the host after the key or model choice changes, and not for reads", async () => {
    const d = deps(true);
    const changed = vi.fn();
    const handlers = afterChange(hostHandlers(d.keys, vi.fn(), d), changed);
    await handleRequest(handlers, CHANNELS.keyStatus, APP_HOME, []);
    await handleRequest(handlers, CHANNELS.settingsGet, APP_HOME, []);
    expect(changed).not.toHaveBeenCalled();
    await handleRequest(handlers, CHANNELS.keySave, APP_HOME, [KEY]);
    await handleRequest(handlers, CHANNELS.keyRemove, APP_HOME, []);
    await handleRequest(handlers, CHANNELS.settingsProvider, APP_HOME, ["openai"]);
    expect(changed.mock.calls.map(([c]) => c)).toEqual([
      CHANNELS.keySave,
      CHANNELS.keyRemove,
      CHANNELS.settingsProvider,
    ]);
  });
});
