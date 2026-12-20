import { describe, expect, it } from "vitest";
import { loadTunables } from "@vanilla/core";
import {
  addPrefetchCounts,
  emptyPrefetchCounts,
  emptyStrategyCounts,
  keyOf,
  renderPrefetchReport,
  runPrefetchStudy,
  summariseStrategies,
  syntheticCourse,
  tallyGuess,
} from "../src/prefetch.js";

describe("tallyGuess", () => {
  it("prepares under Agree only when both guesses are the same question", () => {
    const c = emptyStrategyCounts();
    tallyGuess(c, { ifRight: "a", ifWrong: "a", predictedRight: true }, "a"); // kept
    tallyGuess(c, { ifRight: "a", ifWrong: "a", predictedRight: true }, "b"); // wasted
    tallyGuess(c, { ifRight: "a", ifWrong: "b", predictedRight: true }, "a"); // not prepared
    expect(c.agreePrepared).toBe(2);
    expect(c.agreeWasted).toBe(1);
  });

  it("prepares under Naive the guess for the predicted mark, every time", () => {
    const c = emptyStrategyCounts();
    tallyGuess(c, { ifRight: "a", ifWrong: "b", predictedRight: true }, "a"); // kept
    tallyGuess(c, { ifRight: "a", ifWrong: "b", predictedRight: false }, "a"); // wasted
    tallyGuess(c, { ifRight: "a", ifWrong: "b", predictedRight: false }, "b"); // kept
    expect(c.naivePrepared).toBe(3);
    expect(c.naiveWasted).toBe(1);
  });

  it("prepares nothing when nothing can be asked", () => {
    const c = emptyStrategyCounts();
    tallyGuess(c, { ifRight: undefined, ifWrong: undefined, predictedRight: true }, "a");
    expect(c).toEqual(emptyStrategyCounts());
  });

  it("tells formats apart", () => {
    expect(keyOf({ itemId: "1", questionFormat: "worded" })).not.toBe(
      keyOf({ itemId: "1", questionFormat: "worded", lessonFormat: "text" }),
    );
    expect(keyOf(undefined)).toBeUndefined();
  });
});

describe("summaries", () => {
  it("turns counts into shares and calls per 100 questions", () => {
    const s = summariseStrategies(
      { agreePrepared: 60, agreeWasted: 3, naivePrepared: 100, naiveWasted: 20 },
      100,
    );
    expect(s.agree).toMatchObject({ attemptedShare: 0.6, readyShare: 0.57, wastedPer100: 3 });
    expect(s.agree.wasteRate).toBeCloseTo(0.05, 9);
    expect(s.naive).toMatchObject({ readyShare: 0.8, wasteRate: 0.2, wastedPer100: 20 });
  });

  it("adds counts", () => {
    const a = { ...emptyPrefetchCounts(), steps: 2 };
    expect(addPrefetchCounts(a, a).steps).toBe(4);
  });
});

describe("prefetch study on a tiny course", () => {
  it("counts consistently and is repeatable", async () => {
    const config = {
      course: syntheticCourse(3, 3, 2),
      tunables: await loadTunables(),
      models: ["matched", "fast-forgetter"] as const,
      worlds: ["evidence"] as const,
      seeds: [1],
      days: [7],
      students: 2,
      policy: "full-v1" as const,
    };
    const first = runPrefetchStudy(config);
    expect(first).toHaveLength(2);
    for (const { counts } of first) {
      expect(counts.steps).toBeGreaterThan(0);
      for (const mode of [counts.shared, counts.mean]) {
        expect(mode.agreeWasted).toBeLessThanOrEqual(mode.agreePrepared);
        expect(mode.agreePrepared).toBeLessThanOrEqual(counts.steps);
        expect(mode.naiveWasted).toBeLessThanOrEqual(mode.naivePrepared);
        expect(mode.naivePrepared).toBeLessThanOrEqual(counts.steps);
      }
    }
    expect(runPrefetchStudy(config)).toEqual(first);
    expect(renderPrefetchReport(first)).toContain("Draws: shared");
  });
});
