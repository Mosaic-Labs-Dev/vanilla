// Keyboard shortcuts on the course page (ADR-0165), with the page's own markup.
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { courseView } from "../src/course.js";
import { keysScript } from "../src/inline.js";
// @ts-expect-error The browser module ships without type declarations.
import { mountCourse } from "../assets/course.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

async function setup(soundEnabled = false) {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><body><main data-course="saved">${courseView.html}</main></body></html>`,
    { runScripts: "outside-only" },
  );
  const window = dom.window as any;
  window.scrollTo = () => {};
  window.matchMedia = () => ({ matches: true });
  window.HTMLDialogElement.prototype.showModal ??= function (this: any) {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close ??= function (this: any) {
    this.open = false;
  };
  const calls: string[] = [];
  const document = window.document;
  const audio = {
    paused: true,
    play: async () => {
      audio.paused = false;
      calls.push("music");
    },
    pause: () => void (audio.paused = true),
    addEventListener() {},
  };
  mountCourse(document.querySelector("main"), {
    logo: "",
    audio,
    soundEnabled: () => soundEnabled,
    setSoundEnabled() {},
    next: async () => ({ token: "e1", prompt: "Example" }),
    compare: async () => ({}),
    practice: async () => {
      calls.push("practice");
      return { token: "t" + calls.length, prompt: "Question" };
    },
    endPlacement: async () => ({ ended: true }),
    explain: async () => {
      calls.push("explain");
      return { lesson: "<article>Passage</article>" };
    },
    moveOn: async () => {
      calls.push("move-on");
      return { moved: true };
    },
    mark: async () => {
      calls.push("mark");
      return { score: 1, feedback: "", quote: "q", fileName: "L1.pdf", pages: [2] };
    },
  });
  window.eval(keysScript());
  await settle();
  /** Presses a key where the focus is. Returns false when the page handled it. */
  const press = async (key: string, init: object = {}) => {
    const event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    const left = document.activeElement.dispatchEvent(event);
    await settle();
    return left;
  };
  const alt = (key: string, init: object = {}) => press(key, { altKey: true, ...init });
  const get = (id: string) => document.getElementById(id);
  return { document, calls, press, alt, get };
}

describe("course page shortcuts", () => {
  it("runs question, answer, mark and next question on Enter alone", async () => {
    const { document, calls, press, get } = await setup();
    await press("Enter"); // Accepts the notice on the first marked question.
    expect(document.activeElement).toBe(get("answer"));
    get("answer").value = "42";
    await press("Enter");
    expect(get("mark-result").hidden).toBe(false);
    await press("Enter");
    expect(calls).toEqual(["practice", "mark", "practice"]);
    expect(document.activeElement).toBe(get("answer"));
  });

  it("goes to the answer, and never submits it, on Enter outside the field", async () => {
    const { document, calls, press, get } = await setup();
    await press("Enter");
    get("answer").value = "half way";
    get("answer").blur();
    await press("Enter");
    expect(document.activeElement).toBe(get("answer"));
    expect(calls).toEqual(["practice"]);
  });

  it("doesn't start the music, except with the sound shortcut", async () => {
    const { calls, press, alt } = await setup(true);
    await press("Enter");
    await alt("e");
    await alt("m");
    // One try on opening, which the browser may refuse, and none from the keys.
    expect(calls).toEqual(["music", "practice", "explain"]);
    await alt("u"); // Off.
    await alt("u"); // On.
    expect(calls.filter((call) => call === "music")).toHaveLength(2);
  });

  it("ignores a held Enter", async () => {
    const { calls, press } = await setup();
    await press("Enter", { repeat: true });
    expect(calls).toEqual([]);
  });

  it("explains and moves on with Alt+E while the answer has the focus", async () => {
    const { calls, press, alt } = await setup();
    await press("Enter");
    expect(await alt("e")).toBe(false);
    await alt("e");
    expect(calls).toEqual(["practice", "explain", "move-on", "practice"]);
  });

  it("leaves typing, other modifiers and hidden controls alone", async () => {
    const { calls, press, alt, get } = await setup();
    expect(await alt("e")).toBe(true); // Explain is hidden before the first question.
    await press("Enter");
    expect(await press("e")).toBe(true);
    expect(await alt("e", { ctrlKey: true })).toBe(true);
    expect(await alt("s")).toBe(true); // No placement check is waiting.
    expect(get("skip-placement").hidden).toBe(true);
    expect(calls).toEqual(["practice"]);
  });

  it("uses the key's position when Alt or the layout types another character", async () => {
    const { calls, press, alt } = await setup();
    await press("Enter");
    await alt("é", { code: "KeyE" });
    expect(calls).toEqual(["practice", "explain"]);
  });

  it("lists every declared shortcut and gives each letter one job", async () => {
    const { document, alt } = await setup();
    const letters = [...document.querySelectorAll("[data-key]")].map((e: any) => e.dataset.key);
    expect(new Set([...letters, "k"]).size).toBe(letters.length + 1);
    await alt("k");
    const list = document.querySelector("dialog.vanilla-keys");
    expect(list.open).toBe(true);
    const terms = [...list.querySelectorAll("dt")].map((t: any) => t.textContent);
    for (const letter of letters) expect(terms).toContain("Alt+" + letter.toUpperCase());
    for (const detail of list.querySelectorAll("dd")) expect(detail.textContent).not.toBe("");
    await alt("k");
    expect(list.open).toBe(false);
  });
});

it("starts a list on its first link and moves with Up and Down", () => {
  const dom = new JSDOM(
    '<ul data-key-list><li>broken</li><li><a href="/a">a</a></li><li><a href="/b">b</a></li></ul>',
    { runScripts: "outside-only" },
  );
  const window = dom.window as any;
  window.eval(keysScript());
  const focused = () => window.document.activeElement.textContent;
  const press = (key: string) =>
    window.document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  expect(focused()).toBe("a");
  press("ArrowDown");
  press("ArrowDown");
  expect(focused()).toBe("b");
  press("ArrowUp");
  expect(focused()).toBe("a");
});
