/** The course music as a seamless loop (ADR-0166), for hosts with Web Audio.
 *
 * The track is five bars and then the last chord fading to silence. Repeating the
 * whole file leaves a hole, so each pass starts after the fifth bar and the fade
 * rings out under it. The last chord is also the first, so the two blend. */

/** Where the next pass starts, in seconds: five bars of 5.5 seconds (A39). */
export const LOOP_SECONDS = 27.5;
/** The fade on starting and stopping, in seconds: the track's own attack (A39). */
const FADE_SECONDS = 0.25;

/** One pass of `seconds`, with everything after it mixed in from the start. */
export function overlap(context, track, seconds) {
  const length = Math.min(Math.round(seconds * track.sampleRate), track.length);
  const loop = context.createBuffer(track.numberOfChannels, length, track.sampleRate);
  for (let channel = 0; channel < track.numberOfChannels; channel++) {
    const from = track.getChannelData(channel);
    const to = loop.getChannelData(channel);
    to.set(from.subarray(0, length));
    for (let i = length; i < from.length; i++) to[i % length] += from[i];
  }
  return loop;
}

/** The parts of an audio element that `mountCourse` uses: `paused`, `play()`,
 * `pause()` and the `play` and `pause` events. As with an element, the browser may
 * hold the sound until the learner clicks; `play()` then waits. Nothing is
 * downloaded before the first `play()`. */
export function loopingAudio(win, url) {
  const audio = new win.EventTarget();
  let context;
  let gain;
  let ready;
  let playing = false;
  let stopping;
  // The latest play() or pause() wins over one still waiting.
  let request = 0;

  async function load() {
    const response = await win.fetch(url);
    if (!response.ok) throw new Error("Music unavailable");
    const track = await context.decodeAudioData(await response.arrayBuffer());
    const source = context.createBufferSource();
    source.buffer = overlap(context, track, LOOP_SECONDS);
    source.loop = true;
    source.connect(gain);
    source.start();
  }
  function fade(to) {
    const now = context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(to, now + FADE_SECONDS);
  }

  Object.defineProperty(audio, "paused", { get: () => !playing });
  audio.play = async () => {
    if (playing) return;
    const mine = ++request;
    if (!context) {
      context = new win.AudioContext();
      gain = context.createGain();
      gain.gain.value = 0;
      gain.connect(context.destination);
    }
    win.clearTimeout(stopping);
    // Ask while the click still counts, before anything is awaited.
    const allowed = context.resume();
    ready ??= load().catch((error) => {
      ready = undefined;
      throw error;
    });
    await Promise.all([ready, allowed]);
    if (mine !== request) return;
    playing = true;
    fade(1);
    audio.dispatchEvent(new win.Event("play"));
  };
  audio.pause = () => {
    request++;
    if (!playing) return;
    playing = false;
    fade(0);
    stopping = win.setTimeout(() => context.suspend(), FADE_SECONDS * 1000);
    audio.dispatchEvent(new win.Event("pause"));
  };
  return audio;
}
