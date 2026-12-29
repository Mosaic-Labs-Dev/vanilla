import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import { courseView } from "@vanilla/ui/course";
// @ts-expect-error The browser module ships without type declarations.
import { mountCourse } from "../assets/course.mjs";

it("gives the sound switch one name independent of playback", () => {
  const button = courseView.html.match(/<button\b[^>]*id="sound"[^>]*>/)?.[0];
  expect(button).toContain('role="switch"');
  expect(button).toContain('aria-label="Sound"');
  expect(button).toContain('aria-checked="false"');
});

it.each([true, false])("shows the switch on opening, with the sound on: %s", (soundEnabled) => {
  const dom = new JSDOM(
    `<!doctype html><body><main data-course="saved">${courseView.html}</main></body>`,
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const window = dom.window as any;
  window.scrollTo = () => {};
  let plays = 0;
  const unmount = mountCourse(window.document.querySelector("main"), {
    logo: "",
    audio: { paused: true, pause() {}, play: async () => void plays++, addEventListener() {} },
    soundEnabled: () => soundEnabled,
    next: async () => ({ token: "e1", prompt: "Example" }),
  });
  // Outside the closed menu, so it can show without it.
  const sound = window.document.querySelector("#settings:not([open]) + #sound");
  expect(sound.classList.contains("shown")).toBe(true);
  expect(plays).toBe(soundEnabled ? 1 : 0);
  unmount();
  dom.window.close();
});
