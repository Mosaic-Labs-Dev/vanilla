# @vanilla/mcp

The Vanilla MCP server and its MCP Apps widget. It is a thin adapter over [`@vanilla/core`](../core) ([ADR-0064](../../docs/decisions/0064-share-everything-thin-platform-adapters.md)) and runs on your own machine or your own server only ([ADR-0068](../../docs/decisions/0068-local-and-self-hosted-only-for-now.md)).

## Install it in Claude Desktop or Claude Code

You need [Node.js](https://nodejs.org/) 24 or later and a clone of this repository. From the root of the clone:

```bash
npm ci
npm run mcp:install -- --client claude-desktop   # or --client claude-code
```

`mcp:install` builds the packages, then adds a server called `vanilla` that runs over stdio from this clone. Nothing is published, uploaded or hosted.

### Claude Desktop

The command adds the server to Claude Desktop's settings file and keeps every other setting and server in it. Quit and reopen Claude Desktop to load it.

| System | Settings file |
| --- | --- |
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |

Paths from [Connect to local MCP servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers). Claude Desktop is documented for macOS and Windows only; on Linux the command uses `~/.config/Claude/claude_desktop_config.json`, which is unverified. If your file is elsewhere, pass `--config <path>`.

If a settings file already exists, the first one seen is kept next to it as `claude_desktop_config.json.bak`. Running the command again replaces the `vanilla` entry and leaves that backup alone. If the file isn't valid JSON, the command stops and changes nothing.

### Claude Code

The command runs `claude mcp add-json --scope user vanilla '<entry>'`, so the server is available in every project. Check it with `claude mcp list`. If the `claude` command isn't installed, it prints the equivalent command to run yourself, in the documented [`claude mcp add`](https://code.claude.com/docs/en/mcp) form:

```bash
claude mcp add --scope user --env VANILLA_DATA_DIR=<clone>/.data --transport stdio vanilla -- <node> <clone>/packages/mcp/dist/main.js --stdio
```

### Options

| Option | What it does |
| --- | --- |
| `--client claude-desktop\|claude-code` | Which client to add the server to (required) |
| `--name <name>` | Server name in the client (default `vanilla`) |
| `--data-dir <path>` | Course folder (default `.data` at the clone root). A custom folder also holds [the database](../../README.md#local-data-and-moving-the-database) unless overridden. |
| `--config <path>` | Claude Desktop settings file, if it isn't in the usual place |
| `--dry-run` | Print the change and make none |

The entry uses absolute paths to `node` and to the built server, because a desktop client starts it from an unknown folder without your shell's `PATH`. If you move the clone or change Node versions, run the command again.

## Run it by hand

```bash
npm run dev:mcp -- --stdio  # stdio, for a local desktop client
npm run dev:mcp             # HTTP at http://localhost:3001/mcp, needs an access key per student
```

See the [root README](../../README.md#run-the-mcp-server) for the HTTP settings and access keys.

## Studying in the panel

`study_next` opens the MCP Apps panel and returns nothing about the question. The panel fetches each question, takes the answer and shows the mark through app-only tools (`panel_*`, hidden from the chat model). A written answer is marked by the chat model after it is given: the panel hands it a marking request and the model replies with `mark_answer` ([ADR-0162](../../docs/decisions/0162-study-in-the-side-panel.md)).

### Extras

Stretch questions, several named exams per course and mastery labels are off by default. Set `VANILLA_EXTRAS=1` in the server's environment to turn them on ([A36](../../docs/parameters.md#a36)).

## Code

- `src/main.ts`: starts the server over stdio or HTTP.
- `src/install.ts`: the server entry, the Claude Desktop settings path and merge, and the `claude` arguments.
- `src/install-run.ts`: one install, with the machine (home folder, platform, `claude`) passed in so tests use temp folders.
- `src/install-main.ts`: the `mcp:install` command line.
- `src/study-tool.ts`: `study_next`, `mark_answer` and the setup tools (exam date, progress, courses, imported work).
- `src/panel-tools.ts`: the panel's app-only tools and the answers waiting for a mark.
- `src/question-app.ts`, `src/question-widget.ts`: the panel itself and the resource that serves it.
