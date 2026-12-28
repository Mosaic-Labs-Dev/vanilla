/* eslint-disable @typescript-eslint/no-explicit-any */
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";
import { courseView } from "@vanilla/ui/course";
import { themeScript, themeSwitchHtml } from "@vanilla/ui/inline";

const open: { window: { close(): void } }[] = [];
afterEach(() => open.splice(0).forEach((dom) => dom.window.close()));

/** jsdom has no media queries and no storage without a URL, so both are small fakes. */
function setup({ systemDark = false, saved = {} as Record<string, string>, blocked = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html lang="en"><body>${themeSwitchHtml()}</body></html>`, {
    runScripts: "outside-only",
  });
  open.push(dom);
  const window = dom.window as any;
  const listeners: (() => void)[] = [];
  const media = {
    matches: systemDark,
    addEventListener: (_: string, f: () => void) => listeners.push(f),
  };
  window.matchMedia = () => media;
  const guard = () => {
    if (blocked) throw new Error("blocked");
  };
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: (key: string) => (guard(), saved[key] ?? null),
      setItem: (key: string, value: string) => (guard(), (saved[key] = value)),
    },
  });
  window.eval(themeScript());
  const radio = (value: string) => window.document.querySelector(`input[value="${value}"]`);
  return {
    window,
    saved,
    theme: () => window.document.documentElement.getAttribute("data-theme"),
    checked: () => window.document.querySelector("input:checked").value,
    choose(value: string) {
      radio(value).checked = true;
      radio(value).dispatchEvent(new window.Event("change", { bubbles: true }));
    },
    setSystem(dark: boolean) {
      media.matches = dark;
      listeners.forEach((f) => f());
    },
  };
}

describe("theme choice", () => {
  it("starts on light paper even when the system prefers dark", () => {
    const page = setup({ systemDark: true });
    expect(page.theme()).toBe("light");
    expect(page.checked()).toBe("light");
  });

  it("applies and remembers a choice", () => {
    const page = setup();
    page.choose("dark");
    expect(page.theme()).toBe("dark");
    const next = setup({ saved: page.saved });
    expect(next.theme()).toBe("dark");
    expect(next.checked()).toBe("dark");
  });

  it("follows system changes only while System is chosen", () => {
    const page = setup();
    page.setSystem(true);
    expect(page.theme()).toBe("light");
    page.choose("system");
    expect(page.theme()).toBe("dark");
    page.setSystem(false);
    expect(page.theme()).toBe("light");
  });

  it("treats an unknown saved value as light", () => {
    expect(setup({ saved: { "vanilla.theme": "sepia" }, systemDark: true }).theme()).toBe("light");
  });

  it("still switches this page when storage is blocked", () => {
    const page = setup({ blocked: true });
    page.choose("dark");
    expect(page.theme()).toBe("dark");
  });

  it("picks up a choice made on another open page", () => {
    const page = setup();
    page.window.dispatchEvent(
      Object.assign(new page.window.Event("storage"), { key: "vanilla.theme", newValue: "dark" }),
    );
    expect(page.theme()).toBe("dark");
    expect(page.checked()).toBe("dark");
  });

  it("puts the switch in the course menu", () => {
    expect(courseView.html).toContain(themeSwitchHtml());
  });
});
