// What the core process does, apart from Electron: it runs the shared web app
// (and through it @vanilla/core and the SQLite store) and answers the page
// requests and model replies that the main process posts to it.
//
// With a model, the study screens are on and every model call goes to the main
// process through RemoteLlm (llm-bridge.ts); the key stays there. Without one
// (no key saved), the app runs without LLM features, as the web app does.

import { createLocalApp } from "@vanilla/web/local-app";
import { serveMessage, type ResponseMessage } from "./bridge.js";
import { RemoteLlm, type LlmRequestMessage } from "./llm-bridge.js";
import { APP_SCHEME, APP_HOST } from "./navigation.js";

const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const LOCAL_ORIGIN = "http://localhost";

/**
 * The window's request as the shared web app expects it. The web app answers
 * its course, practice and upload APIs only on loopback and only when the
 * Origin header matches the page (so another site can't spend the key). Here
 * the only pages are the app's own under vanilla://app/, reached through the
 * main process with no port open, so an app origin is mapped to the loopback
 * one. Electron 45 leaves the Origin header out of requests to the app's own
 * scheme, so a request without one counts as the app's too. Any other origin is passed on unchanged, and the web app refuses it.
 */
export function asLocalRequest(request: Request): Request {
  const url = new URL(request.url);
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return request;
  const headers = new Headers(request.headers);
  if ((headers.get("origin") ?? APP_ORIGIN) === APP_ORIGIN) headers.set("origin", LOCAL_ORIGIN);
  return new Request(`${LOCAL_ORIGIN}${url.pathname}${url.search}`, {
    method: request.method,
    headers,
    ...(request.method === "GET" || request.method === "HEAD"
      ? {}
      : { body: request.body, duplex: "half" }),
  } as RequestInit);
}

export interface CorePort {
  postMessage(message: ResponseMessage | LlmRequestMessage): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
}

export interface CoreOptions {
  /** True when a key is saved, so the main process can make model calls. */
  withModel: boolean;
  /** Where the student's data lives. Defaults to the shared local data directory. */
  dir?: string;
}

/** Command-line flag main.ts passes when a key is saved. */
export const WITH_MODEL_FLAG = "--with-model";

export async function serveCore(port: CorePort, { withModel, dir }: CoreOptions): Promise<void> {
  const llm = withModel ? new RemoteLlm(port) : null;
  const app = createLocalApp({ llm, ...(dir === undefined ? {} : { dir }) });
  // Listen straight away: page requests that arrive while the app opens wait for it.
  port.on("message", (event) => {
    llm?.handleMessage(event.data);
    void app
      .then(({ fetch }) => serveMessage((request) => fetch(asLocalRequest(request)), event.data))
      .then((reply) => {
        if (reply) port.postMessage(reply);
      });
  });
  await app;
}
