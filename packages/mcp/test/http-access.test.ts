import type { AddressInfo } from "node:net";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  AccessKeys,
  emptyStudentData,
  FakeLlm,
  openPractice,
  practiceSnapshot,
  loadTunables,
  MemoryStore,
  openDatabase,
  TutorLog,
} from "@vanilla/core";
import {
  bearerKey,
  httpAccessConfig,
  httpListener,
  httpServerFactory,
} from "../src/http-access.js";

async function start(env: NodeJS.ProcessEnv = {}) {
  const db = openDatabase(":memory:");
  const keys = new AccessKeys(db);
  const tutorLog = new TutorLog(db);
  const store = new MemoryStore();
  const deps = { store, tunables: await loadTunables(), tutorLog, db, dataDir: "." };
  const server = httpListener(deps, httpAccessConfig(env));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return { db, store, keys, tutorLog, url: `http://127.0.0.1:${port}/mcp`, port };
}

function rpc(method: string, params: object = {}) {
  return JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
}

async function post(
  url: string,
  body: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; text: string }> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      ...headers,
    },
    body,
  });
  return { status: response.status, text: await response.text() };
}

function saveNote(note: string) {
  return rpc("tools/call", { name: "save_learner_note", arguments: { note } });
}

describe("httpAccessConfig", () => {
  it("defaults to localhost and loopback", () => {
    expect(httpAccessConfig({})).toEqual({
      allowedHosts: ["localhost", "127.0.0.1", "[::1]"],
      allowedOrigins: ["localhost", "127.0.0.1", "[::1]"],
      bindHost: "127.0.0.1",
    });
  });

  it("reads the self-hoster's hosts, origins and bind address", () => {
    expect(
      httpAccessConfig({
        VANILLA_ALLOWED_HOSTS: " Tutor.Example.org, localhost ,",
        VANILLA_BIND_HOST: "0.0.0.0",
      }),
    ).toEqual({
      allowedHosts: ["tutor.example.org", "localhost"],
      allowedOrigins: ["tutor.example.org", "localhost"],
      bindHost: "0.0.0.0",
    });
    expect(httpAccessConfig({ VANILLA_ALLOWED_ORIGINS: "app.example.org" }).allowedOrigins).toEqual(
      ["app.example.org"],
    );
  });
});

describe("httpServerFactory", () => {
  it("fails closed when the request has no student", async () => {
    const db = openDatabase(":memory:");
    const deps = {
      store: new MemoryStore(),
      tunables: await loadTunables(),
      tutorLog: new TutorLog(db),
    };
    const factory = httpServerFactory(deps);
    expect(() => factory({})).toThrow(/access guard/);
    expect(() => factory({ authInfo: {} })).toThrow(/access guard/);
    expect(db.prepare("SELECT id FROM learners").all()).toEqual([]);
  });
});

describe("bearerKey", () => {
  it("takes one bearer token and nothing else", () => {
    expect(bearerKey({ headers: { authorization: "Bearer abc" } })).toBe("abc");
    expect(bearerKey({ headers: { authorization: "bearer abc " } })).toBe("abc");
    expect(bearerKey({ headers: { authorization: "Basic abc" } })).toBeUndefined();
    expect(bearerKey({ headers: { authorization: "Bearer a b" } })).toBeUndefined();
    expect(bearerKey({ headers: {} })).toBeUndefined();
  });
});

describe("HTTP access", () => {
  it("answers only allowed browser preflights and still authenticates the actual request", async () => {
    const { url, keys, db } = await start({ VANILLA_ALLOWED_ORIGINS: "app.example.org" });
    const origin = "https://app.example.org";
    const preflight = (origin: string, method = "POST") =>
      fetch(url, {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": method,
          "access-control-request-headers": "authorization, content-type, mcp-protocol-version",
        },
      });
    expect((await preflight("https://evil.example")).status).toBe(403);
    expect((await preflight(origin, "PUT")).ok).toBe(false);
    const unexpected = await fetch(url, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "x-unknown",
      },
    });
    expect(unexpected.status).toBe(403);
    const response = await preflight(origin);
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    for (const name of ["authorization", "content-type", "mcp-protocol-version"])
      expect(response.headers.get("access-control-allow-headers")?.toLowerCase()).toContain(name);
    expect(db.prepare("SELECT id FROM learners").all()).toEqual([]);
    expect((await post(url, saveNote("blocked"), { origin })).status).toBe(401);
    const actual = await fetch(url, {
      method: "POST",
      headers: {
        origin,
        authorization: "Bearer " + keys.issue().key,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      body: rpc("tools/list"),
    });
    expect(actual.status).toBe(200);
    expect(actual.headers.get("access-control-allow-origin")).toBe(origin);
    await actual.text();
  });

  it("never exposes the server's folder reader or its instructions over HTTP", async () => {
    const { url, keys } = await start();
    const headers = { authorization: "Bearer " + keys.issue().key };
    const list = await post(url, rpc("tools/list"), headers);
    expect(list.text).toContain("study_next");
    expect(list.text).not.toContain("build_course");
    const init = await post(
      url,
      rpc("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      }),
      headers,
    );
    expect(init.text).toContain("study_next");
    expect(init.text).not.toContain("build_course");
  });

  it("binds course material, marks, progress and exam dates to the key", async () => {
    const { store, db, keys, tutorLog, url } = await start();
    const a = keys.issue();
    const b = keys.issue();
    const local = tutorLog.localLearner();
    for (const [id, label] of [
      ["dev", "Local topic"],
      [a.learnerId, "First topic"],
      [b.learnerId, "Second topic"],
    ] as const) {
      const data = emptyStudentData(id);
      data.map.items = [
        {
          id: "same",
          label,
          sourceQuote: "Private passage for " + label,
          source: { fileName: "notes", pages: [1] },
        },
      ];
      await store.save(data);
    }
    const call = async (key: string, name: string, args: object = {}) =>
      (
        await post(url, rpc("tools/call", { name, arguments: args }), {
          authorization: "Bearer " + key,
        })
      ).text;
    expect(await call(a.key, "list_courses")).not.toContain(b.learnerId);
    expect(await call(a.key, "panel_question", { course: b.learnerId })).not.toContain(
      "Second topic",
    );
    const [first, second] = await Promise.all([
      call(a.key, "panel_question"),
      call(b.key, "panel_question"),
    ]);
    expect(first).toContain("First topic");
    expect(first).not.toContain("Second topic");
    expect(second).toContain("Second topic");
    expect(second).not.toContain("First topic");
    expect(await call(a.key, "set_exam_date", { date: "2027-06-01" })).toContain("2027-06-01");
    const handoff = await call(a.key, "panel_answer", { question: "Name?", answer: "My answer" });
    const markId = /"markId":"([^"]+)"/u.exec(handoff)![1]!;
    // Another learner's key cannot mark it.
    expect(
      await call(b.key, "mark_answer", { markId, score: 1, markingConfidence: 1, feedback: "x" }),
    ).toContain("No panel answer is waiting");
    await call(a.key, "mark_answer", {
      markId,
      score: 1,
      markingConfidence: 1,
      feedback: "Correct.",
    });
    const progress = await call(a.key, "study_progress");
    expect(progress).toContain("2027-06-01");
    expect(progress).toContain("Questions answered: 1");
    const other = await call(b.key, "study_progress");
    expect(other).toContain("Second topic");
    expect(other).toContain("Questions answered: 0");
    expect(other).not.toContain("2027-06-01");
    expect(tutorLog.answers(a.learnerId).map((x) => x.answer)).toContain("My answer");
    expect(tutorLog.answers(b.learnerId)).toEqual([]);
    expect(tutorLog.answers(local)).toEqual([]);
    expect(db.prepare("SELECT learner_id FROM exam_dates").all()).toEqual([
      { learner_id: a.learnerId },
    ]);
    expect(await call(keys.issue().key, "study_next")).toContain("No course");
  });

  it("allows local practice alongside active and revoked HTTP learners", async () => {
    const { db, keys, tutorLog } = await start();
    const local = tutorLog.localLearner();
    keys.issue();
    keys.revoke(keys.issue().key);
    const data = emptyStudentData("dev");
    const practice = await openPractice(
      db,
      new FakeLlm([]),
      await loadTunables(),
      async () => data,
      practiceSnapshot(data),
    );
    expect(await practice.next()).toEqual({ done: true });
    expect(tutorLog.localLearner()).toBe(local);
  });

  it("rejects requests without a valid key", async () => {
    const { url, keys } = await start();
    keys.issue();
    const missing = await post(url, rpc("tools/list"));
    expect(missing.status).toBe(401);
    const wrong = await post(url, rpc("tools/list"), { authorization: "Bearer not-a-key" });
    expect(wrong.status).toBe(401);
    expect(wrong.text).not.toContain("not-a-key");
  });

  it("identifies the student from the key", async () => {
    const { url, keys, tutorLog } = await start();
    const first = keys.issue();
    const second = keys.issue();
    expect(first.learnerId).not.toBe(second.learnerId);
    const a = await post(url, saveNote("first student"), {
      authorization: `Bearer ${first.key}`,
    });
    expect(a.status).toBe(200);
    await post(url, saveNote("second student"), { authorization: `Bearer ${second.key}` });
    expect(tutorLog.notes(first.learnerId).map((n) => n.note)).toEqual(["first student"]);
    expect(tutorLog.notes(second.learnerId).map((n) => n.note)).toEqual(["second student"]);
  });

  it("stops accepting a revoked key", async () => {
    const { url, keys } = await start();
    const { key } = keys.issue();
    expect((await post(url, rpc("tools/list"), { authorization: `Bearer ${key}` })).status).toBe(
      200,
    );
    expect(keys.revoke(key)).toBe(true);
    expect((await post(url, rpc("tools/list"), { authorization: `Bearer ${key}` })).status).toBe(
      401,
    );
  });

  it("checks the Host header against the allowed hosts", async () => {
    const { port, keys } = await start({ VANILLA_ALLOWED_HOSTS: "tutor.example.org" });
    const { key } = keys.issue();
    // fetch fixes Host to the URL, so the default 127.0.0.1 is not allowed here.
    const response = await post(`http://127.0.0.1:${port}/mcp`, rpc("tools/list"), {
      authorization: `Bearer ${key}`,
    });
    expect(response.status).toBe(403);
  });

  it("rejects a browser Origin that is not allowed and accepts an allowed one", async () => {
    const { url, keys } = await start();
    const { key } = keys.issue();
    const auth = { authorization: `Bearer ${key}` };
    expect(
      (await post(url, rpc("tools/list"), { ...auth, origin: "https://evil.example" })).status,
    ).toBe(403);
    expect(
      (await post(url, rpc("tools/list"), { ...auth, origin: "http://localhost:5173" })).status,
    ).toBe(200);
  });
});

describe("AccessKeys", () => {
  it("refuses local access if rollback removed the key table after migration", () => {
    const db = openDatabase(":memory:");
    const remote = new AccessKeys(db).issue();
    const log = new TutorLog(db);
    log.addNote(remote.learnerId, "private");
    db.exec("DROP TABLE access_keys");
    expect(() => log.localLearner()).toThrow(/access_keys/);
    db.close();
  });

  it("retires HTTP access without making the students local or losing their records", () => {
    const db = openDatabase(":memory:");
    const keys = new AccessKeys(db);
    const first = keys.issue();
    const second = keys.issue();
    const log = new TutorLog(db);
    log.addNote(first.learnerId, "Private note");
    keys.revokeAll();
    expect(keys.learnerFor(first.key)).toBeUndefined();
    expect(keys.learnerFor(second.key)).toBeUndefined();
    const local = new TutorLog(db).localLearner();
    expect([first.learnerId, second.learnerId]).not.toContain(local);
    expect(log.notes(local)).toEqual([]);
    expect(log.notes(first.learnerId).map((n) => n.note)).toEqual(["Private note"]);
    expect(
      db.prepare("SELECT count(*) AS n FROM access_keys WHERE revoked_at IS NOT NULL").get(),
    ).toEqual({ n: 2 });
    db.close();
  });

  it("stores only a digest of the key", () => {
    const db = openDatabase(":memory:");
    const { key, learnerId } = new AccessKeys(db).issue();
    expect(key.length).toBeGreaterThanOrEqual(43);
    const rows = db.prepare("SELECT * FROM access_keys").all();
    expect(JSON.stringify(rows)).not.toContain(key);
    expect(rows).toHaveLength(1);
    expect(new AccessKeys(db).learnerFor(key)).toBe(learnerId);
    expect(new AccessKeys(db).learnerFor("")).toBeUndefined();
  });

  it("never makes a key holder the local stdio student", () => {
    const db = openDatabase(":memory:");
    const keys = new AccessKeys(db);
    const log = new TutorLog(db);
    // Keys issued on a fresh database, before stdio has run.
    const remote = keys.issue();
    const local = log.localLearner();
    expect(local).not.toBe(remote.learnerId);
    // A later key and a revoked one don't change who the stdio student is.
    const later = keys.issue();
    expect(keys.revoke(later.key)).toBe(true);
    expect(keys.revoke(remote.key)).toBe(true);
    expect(log.localLearner()).toBe(local);
    // The stdio student can't be handed a key.
    expect(() => keys.issue(local)).toThrow();
    expect(
      db.prepare("SELECT count(*) AS n FROM access_keys WHERE learner_id = ?").get(local),
    ).toEqual({ n: 0 });
  });

  it("keeps a revoked key out for good", () => {
    const db = openDatabase(":memory:");
    const keys = new AccessKeys(db);
    const { key } = keys.issue();
    expect(keys.revoke(key)).toBe(true);
    expect(keys.revoke(key)).toBe(false);
    expect(keys.learnerFor(key)).toBeUndefined();
  });

  it("revokes every live key of one learner and keeps the learner a key holder", () => {
    const db = openDatabase(":memory:");
    const keys = new AccessKeys(db);
    const first = keys.issue();
    const second = keys.issue(first.learnerId);
    const other = keys.issue();
    expect(keys.revoke(second.key)).toBe(true);
    expect(keys.revokeLearner(first.learnerId)).toBe(1);
    expect(keys.revokeLearner(first.learnerId)).toBe(0);
    expect(keys.learnerFor(first.key)).toBeUndefined();
    expect(keys.learnerFor(other.key)).toBe(other.learnerId);
    expect(
      db.prepare("SELECT count(*) AS n FROM learners WHERE id = ?").get(first.learnerId),
    ).toEqual({
      n: 1,
    });
    expect(new TutorLog(db).localLearner()).not.toBe(first.learnerId);
    expect(keys.issue(first.learnerId).learnerId).toBe(first.learnerId);
  });

  it("can add a key for an existing student and deletes keys with the learner", () => {
    const db = openDatabase(":memory:");
    const keys = new AccessKeys(db);
    const { learnerId } = keys.issue();
    const second = keys.issue(learnerId);
    expect(second.learnerId).toBe(learnerId);
    new TutorLog(db).deleteLearner(learnerId);
    expect(keys.learnerFor(second.key)).toBeUndefined();
  });
});
