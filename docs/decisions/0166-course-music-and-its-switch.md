# ADR-0166: Loop the course music seamlessly and show its switch on opening

- **Status:** Proposed
- **Date:** 2026-12-29
- **Deciders:** pending maintainer review
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** [A38](../parameters.md#a38) and [A39](../parameters.md#a39) new

## Context

Music is on by default, but three things were wrong with it.

- **The loop had a hole.** The track is five 5.5-second bars, then the last chord fading out. Repeating the whole file played about 3.5 seconds of fade and silence before each restart.
- **It never played in the desktop app.** Chromium plays a media element from a custom scheme only when the scheme is registered with [`stream`](https://github.com/electron/electron/blob/v45.7.0/docs/api/protocol.md), and the app's scheme isn't.
- **Its switch was hidden** inside the corner menu, so a learner who heard music had to find the menu to stop it.

## Decision

1. Each pass will start at 27.5 seconds ([A39](../parameters.md#a39)), with the previous pass's fade ringing out under it. The last chord is also the first, so they blend.
2. The page will play the track with [Web Audio](https://www.w3.org/TR/webaudio/#AudioBufferSourceNode), whose looping is exact to the sample. It decodes a downloaded file, so it also works in the desktop app without the `stream` privilege. Starting and stopping fade over a quarter of a second.
3. Music stays on by default and starts when a course opens, if the browser allows it. Otherwise the first click starts it.
4. The sound switch shows for a few seconds ([A38](../parameters.md#a38)) when a course opens or the sound is switched. It stays while hovered or focused, and always shows with the menu.

## Evidence

Level around the join, in 100 ms steps, measured on the decoded track:

| Loop | Quietest step at the join |
|---|---|
| Whole file, 31.5 s | silence (below -100 dB) |
| Overlapped at 27.5 s | -30 dB |
| The track's own chord changes, for comparison | -32 to -24 dB |

## Alternatives considered

- **Re-export a shorter file:** a media element can still leave a gap when it seeks back to the start of an MP3, and the original would need to be kept as well.
- **Music off by default:** avoids surprise, and may be the better default later.
- **Always show the switch:** simplest to find, but adds a permanent control to a page that keeps the question alone.

## Consequences

The decoded pass stays in memory, about 10 MB at 48 kHz. A mute lasts for the tab or desktop window, as before, so the music is on again when the app is reopened. The default and how long the switch shows are team judgement, **unverified**.
