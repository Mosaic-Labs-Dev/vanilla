import { JSDOM } from "jsdom";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error The packaged browser module has no type declarations.
import { mountExam } from "../assets/exam.mjs";

const sitting = {
  token: "one",
  stem: ["<b>Stem</b> ", { inlineCode: "let x" }, { code: "let <i>" }, { maths: "<math></math>" }],
  parts: [
    { label: "(a)", marks: 1, prompt: ["First"], answer: "kept" },
    { label: "(b)", marks: 2, prompt: ["Second"], answer: "" },
  ],
  marks: 3,
  elapsedMs: 61_000,
  timeLimitMinutes: 2,
  handedIn: false,
};
const result = {
  token: "one",
  firstAwarded: null,
  awarded: 1.5,
  marks: 3,
  minutes: 2,
  timeLimitMinutes: 2,
  stem: ["Stem"],
  parts: [
    {
      label: "(a)",
      prompt: ["First"],
      answer: "<img src=x>",
      awarded: 1.5,
      marks: 3,
      marked: true,
      first: null,
      topics: [
        { topic: "Lists", awarded: 1.5, marks: 3, criteria: ["Model"], feedback: ["Nearly."] },
      ],
    },
  ],
};
const overview = { available: true, sitting: null, timeLimit: 36, earlier: [] };

let stop: () => void;
afterEach(() => stop());
/* eslint-disable @typescript-eslint/no-explicit-any -- the jsdom stub leaves the document untyped */
async function mount(host: Record<string, unknown>) {
  const window = new JSDOM("<div></div>").window as any;
  window.confirm = vi.fn(() => true);
  const root = window.document.querySelector("div");
  stop = mountExam(root, host);
  await vi.waitFor(() => expect(root.textContent).not.toBe("Loading…"));
  const press = (label: string) =>
    [...root.querySelectorAll("button")].find((b: any) => b.textContent === label).click();
  const type = (index: number, value: string) => {
    const field = root.querySelectorAll("textarea")[index];
    field.value = value;
    field.dispatchEvent(new window.Event("input"));
  };
  return { window, root, press, type };
}

it("starts with the time limit chosen last, or none", async () => {
  const start = vi.fn(async (_: number | null) => sitting);
  const { root, press } = await mount({ overview: async () => overview, start });
  expect(root.querySelector("input").value).toBe("36");
  root.querySelector("input").value = "";
  press("Start");
  await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
  expect(start).toHaveBeenCalledWith(null);
});

it("takes a limit per mark, offers it again, and never carries a total over", async () => {
  const start = vi.fn(async (_: unknown) => sitting);
  const { window, root, press } = await mount({ overview: async () => overview, start });
  const [limit, per] = [root.querySelector("input"), root.querySelector("select")];
  per.value = "mark";
  per.dispatchEvent(new window.Event("change"));
  expect(limit.value).toBe("");
  limit.value = "1.8";
  press("Start");
  await vi.waitFor(() => expect(start).toHaveBeenCalledWith({ perMark: 1.8 }));
  stop();
  const again = await mount({
    overview: async () => ({ ...overview, timeLimit: { perMark: 1.8 } }),
  });
  expect(again.root.querySelector("input").value).toBe("1.8");
  expect(again.root.querySelector("select").value).toBe("mark");
});

it("says what is missing when no past paper gives a layout", async () => {
  const { root } = await mount({ overview: async () => ({ ...overview, available: false }) });
  expect(root.textContent).toContain("Add a past paper");
  expect(root.querySelector("button")).toBeNull();
});

it("goes on with an open question, its answers and its clock, and shows text as text", async () => {
  const { root } = await mount({ overview: async () => ({ ...overview, sitting }) });
  expect(root.querySelector("[role=timer]").textContent).toBe("1:01 of 2:00");
  expect(root.querySelector("textarea").value).toBe("kept");
  expect(root.querySelector("b, i")).toBeNull();
  expect([...root.querySelectorAll("code")].map((c: any) => c.textContent)).toEqual([
    "let x",
    "let <i>",
  ]);
  expect(root.querySelector("math")).not.toBeNull();
});

it("says when the time is up and lets the learner finish", async () => {
  const late = { ...sitting, elapsedMs: 120_000 };
  const { root } = await mount({ overview: async () => ({ ...overview, sitting: late }) });
  expect(root.textContent).toContain("Time’s up");
  expect(root.querySelector("textarea").disabled).toBe(false);
});

it("saves the latest answer after a save already on its way", async () => {
  const release: (() => void)[] = [];
  const save = vi.fn((..._: unknown[]) => new Promise<void>((done) => release.push(done)));
  const { type } = await mount({ overview: async () => ({ ...overview, sitting }), save });
  type(1, "1");
  type(1, "12");
  type(1, "123");
  expect(save).toHaveBeenCalledTimes(1);
  release.shift()!();
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save).toHaveBeenLastCalledWith("one", ["kept", "123"]);
  release.shift()!();
});

it("asks before handing in blanks, then shows the marks", async () => {
  const handIn = vi.fn(async () => result);
  const { window, root, press } = await mount({
    overview: async () => ({ ...overview, sitting }),
    handIn,
  });
  window.confirm.mockReturnValueOnce(false);
  press("Hand in");
  expect(window.confirm.mock.lastCall[0]).toContain("Left blank: (b)");
  expect(handIn).not.toHaveBeenCalled();
  press("Hand in");
  await vi.waitFor(() => expect(root.querySelector(".exam-headline")).not.toBeNull());
  expect(root.querySelector(".exam-headline").textContent).toBe("1.5 of 3 marks");
  expect(root.textContent).toContain("Lists: 1.5 of 3");
  expect(root.querySelector("img")).toBeNull();
});

it("offers to finish marking after a failed call", async () => {
  let handedIn = false;
  const handIn = vi.fn(async () => {
    if (!handedIn) {
      handedIn = true;
      throw new Error("offline");
    }
    return result;
  });
  const { root, press } = await mount({
    overview: async () => ({ ...overview, sitting: { ...sitting, handedIn } }),
    handIn,
  });
  press("Hand in");
  await vi.waitFor(() => expect(root.textContent).toContain("Your answers are saved"));
  press("Try again");
  await vi.waitFor(() => expect(root.textContent).toContain("aren’t marked yet"));
  press("Finish marking");
  await vi.waitFor(() => expect(root.textContent).toContain("1.5 of 3 marks"));
});

it("reopens a finished question, and marks answers only once they change", async () => {
  const improved = {
    ...result,
    awarded: 3,
    firstAwarded: 1.5,
    parts: [{ ...result.parts[0], awarded: 3, first: { answer: "old", awarded: 1.5 } }],
  };
  const markRetry = vi.fn(async (..._: unknown[]) => improved);
  const saveRetry = vi.fn(async (..._: unknown[]) => {});
  const earlier = [
    { token: "one", finishedAt: "2026-12-30T12:00:00Z", awarded: 1.5, marks: 3, minutes: 2 },
  ];
  const { root, press, type } = await mount({
    overview: async () => ({ ...overview, earlier }),
    result: async () => result,
    saveRetry,
    markRetry,
  });
  root.querySelector("li button").click();
  await vi.waitFor(() => expect(root.textContent).toContain("1.5 of 3 marks"));
  press("Change my answers");
  // The comments stay closed until asked for.
  expect(root.querySelector(".exam-part details").open).toBe(false);
  press("Mark my changes");
  expect(root.textContent).toContain("Change an answer first.");
  expect(markRetry).not.toHaveBeenCalled();
  type(0, "better");
  expect(saveRetry).toHaveBeenCalledWith("one", ["better"]);
  press("Mark my changes");
  await vi.waitFor(() => expect(root.textContent).toContain("Your first mark was 1.5 of 3."));
  expect(markRetry).toHaveBeenCalledWith("one", ["better"]);
  expect(root.textContent).toContain("Your first answer: 1.5");
});

it("keeps the changes on the page when marking them fails", async () => {
  const { root, press, type } = await mount({
    overview: async () => ({ ...overview, sitting }),
    handIn: async () => result,
    saveRetry: async () => {},
    markRetry: async () => {
      throw new Error("offline");
    },
  });
  type(1, "2");
  press("Hand in");
  await vi.waitFor(() => expect(root.textContent).toContain("1.5 of 3 marks"));
  press("Change my answers");
  type(0, "better");
  press("Mark my changes");
  await vi.waitFor(() => expect(root.textContent).toContain("Couldn’t finish marking"));
  press("Try again");
  expect(root.querySelector("textarea").value).toBe("better");
  expect(root.textContent).toContain("Not marked yet");
});
