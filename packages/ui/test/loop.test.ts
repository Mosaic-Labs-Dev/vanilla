// The seamless course music (ADR-0166), with a stand-in for Web Audio.
import { describe, expect, it } from "vitest";
// @ts-expect-error The browser module ships without type declarations.
import { LOOP_SECONDS, loopingAudio, overlap } from "../assets/loop.mjs";

const buffer = (channels: number[][], sampleRate = 1) => {
  const data = channels.map((channel) => Float32Array.from(channel));
  return {
    sampleRate,
    length: data[0]!.length,
    numberOfChannels: data.length,
    getChannelData: (channel: number) => data[channel]!,
  };
};
const createBuffer = (channels: number, length: number, rate: number) =>
  buffer(
    Array.from({ length: channels }, () => new Array<number>(length).fill(0)),
    rate,
  );

function setup({ ok = true, allowed = Promise.resolve() } = {}) {
  const log: string[] = [];
  const source = { buffer: null as ReturnType<typeof buffer> | null, loop: false };
  class AudioContext {
    currentTime = 0;
    destination = {};
    createBuffer = createBuffer;
    createGain = () => ({
      connect() {},
      gain: {
        value: 0,
        cancelScheduledValues() {},
        setValueAtTime() {},
        linearRampToValueAtTime: (to: number) => log.push("fade to " + to),
      },
    });
    createBufferSource = () =>
      Object.assign(source, { connect() {}, start: () => log.push("start") });
    decodeAudioData = async () => buffer([new Array<number>(32).fill(1)]);
    resume = () => allowed;
    suspend = async () => void log.push("suspend");
  }
  const win = {
    EventTarget,
    Event,
    AudioContext,
    setTimeout: (run: () => void) => setTimeout(run, 0),
    clearTimeout,
    fetch: async () => {
      log.push("fetch");
      return { ok, arrayBuffer: async () => new ArrayBuffer(0) };
    },
  };
  const audio = loopingAudio(win, "/course.mp3");
  for (const type of ["play", "pause"]) audio.addEventListener(type, () => log.push(type));
  return { audio, log, source };
}

describe("overlap", () => {
  it("mixes what follows the loop point into the start, on every channel", () => {
    const track = buffer([
      [1, 2, 3, 4, 10, 20],
      [0, 0, 0, 0, 5, 0],
    ]);
    const loop = overlap({ createBuffer }, track, 4);
    expect([...loop.getChannelData(0)]).toEqual([11, 22, 3, 4]);
    expect([...loop.getChannelData(1)]).toEqual([5, 0, 0, 0]);
  });

  it("keeps a track shorter than the loop as it is", () => {
    const loop = overlap({ createBuffer }, buffer([[1, 2]]), 4);
    expect([...loop.getChannelData(0)]).toEqual([1, 2]);
  });
});

describe("loopingAudio", () => {
  it("downloads nothing until it plays, then loops one overlapped pass", async () => {
    const { audio, log, source } = setup();
    expect(audio.paused).toBe(true);
    expect(log).toEqual([]);
    await audio.play();
    expect(audio.paused).toBe(false);
    expect(log).toEqual(["fetch", "start", "fade to 1", "play"]);
    expect(source.loop).toBe(true);
    expect(source.buffer!.length).toBe(Math.round(LOOP_SECONDS));
  });

  it("fades out before it stops, and resumes without loading again", async () => {
    const { audio, log } = setup();
    await audio.play();
    log.length = 0;
    audio.pause();
    expect(audio.paused).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await audio.play();
    expect(log).toEqual(["fade to 0", "pause", "suspend", "fade to 1", "play"]);
  });

  it("stays off when paused while the browser still holds the sound", async () => {
    let allow = () => {};
    const { audio, log } = setup({ allowed: new Promise<void>((resolve) => (allow = resolve)) });
    const waiting = audio.play();
    expect(audio.paused).toBe(true);
    audio.pause();
    allow();
    await waiting;
    expect(audio.paused).toBe(true);
    expect(log).not.toContain("play");
  });

  it("reports a failed download and tries again next time", async () => {
    const { audio, log } = setup({ ok: false });
    await expect(audio.play()).rejects.toThrow("Music unavailable");
    await expect(audio.play()).rejects.toThrow("Music unavailable");
    expect(log).toEqual(["fetch", "fetch"]);
    expect(audio.paused).toBe(true);
  });
});
