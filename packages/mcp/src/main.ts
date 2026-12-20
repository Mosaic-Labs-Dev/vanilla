// Starts the Vanilla MCP server.
//
//   npm run dev:mcp            HTTP on MCP_PORT (default 3001), path /mcp
//   npm run dev:mcp -- --stdio  stdio, for running locally inside a desktop client
//
// Stdio is the local option. HTTP is for a self-hosted server (ADR-0068): every
// request needs a private access key, issued with `npm run mcp:add-student`
// (ADR-0126). See http-access.ts for the host, origin and bind settings.

import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { join } from "node:path";
import { dataDir, databasePath } from "./data-dir.js";
import { httpAccessConfig, httpListener } from "./http-access.js";
import { JsonFileStore, loadTunables, openDatabase, TutorLog } from "@vanilla/core";
import { createServer, extrasFromEnv } from "./server.js";

const db = openDatabase(databasePath);
// Keep local paths off the protocol stream. Report only the file SQLite opened.
console.error(`Vanilla MCP opened database ${JSON.stringify(db.location() ?? ":memory:")}`);
const stdio = process.argv.includes("--stdio");
const deps = {
  store: new JsonFileStore(stdio ? dataDir : join(dataDir, "http")),
  tunables: await loadTunables(),
  tutorLog: new TutorLog(db),
  db,
  dataDir,
  extras: extrasFromEnv(),
};

if (stdio) {
  serveStdio(() => createServer(deps));
  // stdout carries the protocol, so log to stderr only.
  console.error("Vanilla MCP server running on stdio");
} else {
  const port = Number(process.env.MCP_PORT ?? 3001);
  const config = httpAccessConfig();
  httpListener(deps, config).listen(port, config.bindHost, () => {
    console.log(`Vanilla MCP server on http://${config.bindHost}:${port}/mcp`);
  });
}
