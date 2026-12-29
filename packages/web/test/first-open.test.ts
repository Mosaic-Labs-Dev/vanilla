import { describe, expect, it } from "vitest";
import {
  LessonPreferences,
  MemoryStore,
  TutorLog,
  loadTunables,
  openDatabase,
} from "@vanilla/core";
import { createApp } from "../src/app.js";

async function setup() {
  const db = openDatabase(":memory:");
  const store = new MemoryStore();
  const app = createApp({ store, llm: null, tunables: await loadTunables(), practiceDb: () => db });
  const post = (body: unknown) =>
    app.request("/api/first-open", {
      method: "POST",
      headers: { Origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const learner = () => new TutorLog(db).localLearner();
  return { app, db, post, learner };
}

describe("first-open route", () => {
  it("saves both answers and shows them on the next visit", async () => {
    const { app, post, db, learner } = await setup();
    expect((await post({ examDate: "2027-06-01", richness: "visual" })).status).toBe(200);
    expect(new LessonPreferences(db).get(learner())).toEqual({
      richness: "visual",
      source: "chosen",
    });
    const page = await (await app.request("/first-open")).text();
    expect(page).toContain('value="2027-06-01"');
    expect(page).toMatch(/value="visual"[^>]*checked/);
  });

  it("skipping saves the fallback and no date", async () => {
    const { post, db, learner } = await setup();
    const res = await post({});
    expect(await res.json()).toEqual({ richness: "quick", source: "default" });
    expect(new LessonPreferences(db).examDate(learner())).toBeUndefined();
  });

  it("saves for the learner already on this install, never a second one", async () => {
    const { app, post, db } = await setup();
    const log = new TutorLog(db);
    const existing = log.localLearner();
    expect((await post({ examDate: "2027-06-01", richness: "full" })).status).toBe(200);
    expect(log.localLearners()).toEqual([existing]);
    expect(new LessonPreferences(db).examDate(existing)).toBe("2027-06-01");
    expect((await app.request("/first-open")).status).toBe(200);
  });

  it("rejects bad input", async () => {
    const { post } = await setup();
    for (const body of [{ examDate: "2027-02-30" }, { richness: "huge" }, { extra: 1 }, []])
      expect((await post(body)).status).toBe(400);
  });

  it("does not preselect the fallback on the page", async () => {
    const { app, post } = await setup();
    await post({});
    expect(await (await app.request("/first-open")).text()).not.toMatch(/<input[^>]*checked/);
  });
});
