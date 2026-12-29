import { FakeLlm } from "@vanilla/core";
import { describe, expect, it } from "vitest";
import { CoreSupervisor, type CoreChild } from "../src/core-process.js";
import { asLocalRequest } from "../src/core-service.js";

function fakeChildren() {
  const started: { withModel: boolean; killed: boolean }[] = [];
  const fork = (withModel: boolean): CoreChild => {
    const entry = { withModel, killed: false };
    started.push(entry);
    return {
      postMessage: () => undefined,
      on: () => undefined,
      kill: () => {
        entry.killed = true;
      },
    };
  };
  return { started, fork };
}

describe("CoreSupervisor", () => {
  it("restarts the core process only when a key is saved or removed", () => {
    const { started, fork } = fakeChildren();
    const core = new CoreSupervisor(fork, new FakeLlm(), false);
    core.setWithModel(false);
    expect(started).toEqual([{ withModel: false, killed: false }]);
    core.setWithModel(true);
    expect(started).toEqual([
      { withModel: false, killed: true },
      { withModel: true, killed: false },
    ]);
    core.stop();
    expect(started[1]!.killed).toBe(true);
  });
});

describe("asLocalRequest", () => {
  it("presents an app page's request as the loopback request the web app expects", async () => {
    const local = asLocalRequest(
      new Request("vanilla://app/api/course/practice?x=1", {
        method: "POST",
        headers: { origin: "vanilla://app", "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(local.url).toBe("http://localhost/api/course/practice?x=1");
    expect(local.headers.get("origin")).toBe("http://localhost");
    expect(await local.text()).toBe("{}");
  });

  it("counts a request without an Origin header as the app's, as Electron sends it", () => {
    const local = asLocalRequest(
      new Request("vanilla://app/api/course/example", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(local.headers.get("origin")).toBe("http://localhost");
  });

  it("leaves any other origin as it is, so the web app refuses it", () => {
    const local = asLocalRequest(
      new Request("vanilla://app/api/course/practice", {
        method: "POST",
        headers: { origin: "https://example.com" },
        body: "{}",
      }),
    );
    expect(local.headers.get("origin")).toBe("https://example.com");
  });
});
