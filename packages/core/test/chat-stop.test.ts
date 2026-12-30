import { expect, it } from "vitest";
import { loadTunables, openDatabase, TutorLog, type Candidate } from "@vanilla/core";
import { ChatStopRule } from "../src/chat-stop.js";

const t0 = Date.UTC(2027, 0, 4, 9);
const at = (minutes: number) => new Date(t0 + minutes * 60_000);
const pick = { itemId: "a", chanceRightNow: 0.5, minutes: 2, score: 1 } as Candidate;

async function sitting() {
  const db = openDatabase(":memory:");
  const stop = new ChatStopRule(db, new TutorLog(db).localLearner(), "dev", await loadTunables());
  let clock = 0;
  let n = 0;
  return {
    stop,
    wait: (minutes: number) => (clock += minutes),
    /** One question: a minute of reading and waiting, then the answer. */
    question(answering = 2, idle = 0, carryOn = false) {
      stop.touch(at(clock));
      if (carryOn) stop.carryOn();
      const token = String(n++);
      stop.predict(token, pick, at(clock));
      clock += 1 + answering;
      stop.answered(token, 1, at(clock), { answering: answering * 60_000, idle: idle * 60_000 });
      return stop.check([pick], at(clock))?.reason;
    },
    clock: () => clock,
  };
}
type Sitting = Awaited<ReturnType<typeof sitting>>;
/** Minutes of ordinary practice until a break is suggested. */
function untilBreak(s: Sitting) {
  const from = s.clock();
  while (s.question() !== "break") if (s.clock() - from > 600) throw new Error("Never suggested");
  return s.clock() - from;
}

it("adds up work across questions until a break is worth it", async () => {
  const s = await sitting();
  expect(s.question()).toBeUndefined();
  untilBreak(s);
  // Close to the default pattern (C52), with nothing fitted yet.
  const [work, rest] = (await loadTunables()).get<number[]>("C52");
  expect(s.clock()).toBeGreaterThanOrEqual(work!);
  expect(s.clock()).toBeLessThanOrEqual(work! + rest!);
  // Carrying on without a break isn't asked about again.
  expect(s.question(2, 0, true)).toBeUndefined();
  expect(s.question()).toBeUndefined();
});

it("starts afresh after a break, however the learner took it", async () => {
  const s = await sitting();
  const first = untilBreak(s);
  s.wait(24 * 60);
  expect(untilBreak(s)).toBe(first);

  // A day with a question left open.
  expect(s.question(24 * 60, 24 * 60 - 1)).toBeUndefined();
  // A day asleep, which the page's clock doesn't see.
  s.stop.touch(at(s.clock()));
  s.stop.predict("asleep", pick, at(s.clock()));
  s.wait(24 * 60);
  s.stop.answered("asleep", 1, at(s.clock()), { answering: 60_000 });
  expect(s.stop.check([pick], at(s.clock()))).toBeUndefined();
});

it("lets the learner work on after a short break", async () => {
  const s = await sitting();
  const first = untilBreak(s);
  s.wait(5);
  const second = untilBreak(s);
  expect(second).toBeGreaterThan(3);
  expect(second).toBeLessThanOrEqual(first);
});
