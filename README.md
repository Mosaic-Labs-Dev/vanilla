# Vanilla

An open-source AI tutor that prepares a student for a specific exam. It aims for the most exam-day marks per minute of study, and runs inside AI chat clients (Claude and ChatGPT) as an MCP app, with a standalone web app for development and playtesting.

> **Status: early, usable for testing.** You can build a course from your own files and study it in Claude or in the web app: a short placement check, lessons for new topics, marked practice with feedback from your notes, progress and exam dates. Expect rough edges. Values still waiting on research are marked `TBD` in [docs/parameters.md](docs/parameters.md) and switched off until they have a source.

> The project was previously called Synapse. Settings from that name (`SYNAPSE_*`, `synapse.db`) are no longer read.

## How it works

1. **The student uploads their course files:** lecture notes, problem sheets, past papers and the syllabus.
2. **Vanilla builds a map** of the small, testable items in the course and how they depend on each other, and estimates how many marks each item is worth in the exam.
3. **It picks the next question** that is expected to gain the most marks for the time it takes, given what the student already knows and what they are likely to forget before the exam.
4. **Each answer updates its estimate** of what the student knows, and the next question is chosen from there.

LLM work runs on the student's own model or API key. Each student's data is used only for that student.

The reasoning behind every design choice is in [docs/decisions/](docs/decisions/README.md), and every value it depends on is in [docs/parameters.md](docs/parameters.md). Screen mockups and format notes are in [docs/design/](docs/design/README.md).

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and look for issues labelled [`good first issue`](https://github.com/Mosaic-Labs-Dev/vanilla/issues?q=is%3Aopen+is%3Aissue+label%3A%22good+first+issue%22). To challenge a design decision, open a **Decision review** issue.

## Layout

One shared core with two front ends ([ADR-0049](docs/decisions/0049-typescript-monorepo-shared-core.md)):

| Package | What it is |
| --- | --- |
| [`packages/core`](packages/core) | The learning logic as a plain library: the map, the learner record, the question queue, the tunables and the LLM interface. Knows nothing about any front end. |
| [`packages/ui`](packages/ui) | Shared presentation components. The web page and the MCP status tool use the same text summary ([ADR-0064](docs/decisions/0064-share-everything-thin-platform-adapters.md), [proposed ADR-0078](docs/decisions/0078-shared-status-summary.md)). |
| [`packages/web`](packages/web) | A minimal web app for development and playtesting. Uses your own OpenAI or Anthropic API key. |
| [`packages/mcp`](packages/mcp) | The MCP server and its MCP Apps widget, for Claude and ChatGPT. |
| [`packages/desktop`](packages/desktop) | The standalone desktop app: an Electron shell around the web app's screens and the shared core ([ADR-0075](docs/decisions/0075-desktop-shell.md)). A first prototype. |

Inside core:

- `src/map/`, `src/learner/`, `src/queue/`: the data shapes, as [zod](https://zod.dev) schemas.
- `src/store/` and `src/db/`: where student data is kept. Course files (`JsonFileStore`), and one SQLite database for the learner record, answers and a copy of each course's map ([ADR-0069](docs/decisions/0069-sqlite-store-portable-to-postgres.md), [ADR-0154](docs/decisions/0154-course-copy-in-database.md)). `MemoryStore` is for tests.
- `src/tunables/` and [`tunables.yaml`](packages/core/tunables.yaml): every tunable value, keyed by its ID in the parameter register.
- `src/llm/`: the `LlmClient` interface and `FakeLlm` for tests. [`completeJson`](packages/core/src/llm/json.ts) rejects repeated keys within a JSON object before schema validation, even when the spellings differ only by JSON escapes. It asks for one correction and raises `LlmOutputError` if the reply still fails validation.
- `src/extraction/`: building the course map from uploaded files.
- `src/model/` and `src/learner/`: what the student knows, how sure we are, and forgetting.
- `src/selector/`: choosing the next item by expected exam marks per minute.
- `src/questions/` and `src/marking/`: writing lessons and questions, and marking answers.
- `src/practice.ts` and `src/chat-study.ts`: the study loop used by the web app and the chat tools.

## Getting started

**Try the demo on Windows.** Extract the ZIP and double-click **Vanilla Demo.cmd**. You'll need Node.js 24 or newer with npm. The [practice walkthrough](packages/web/COURSE.md#windows) includes PowerShell commands and works without an API key.

You need Node 24 (`nvm use` reads `.nvmrc`). On Windows, see the [local setup notes](CONTRIBUTING.md#local-setup-notes).

```bash
npm install
cp .env.example .env   # then add your OPENAI_API_KEY (or ANTHROPIC_API_KEY) for the web app
npm run check          # lint, typecheck, test and build
```

### Run the web app

```bash
npm run dev:web
```

Open http://localhost:3000. It restarts when you change a file. Without an API key it still runs, without LLM features.

With several courses saved, the page lists them and each opens at `/courses/<name>`. **Add a course** uploads another one. Courses built through the MCP server appear too when both use the same data folder, so you can build in Claude and study here with an API key ([ADR-0163](docs/decisions/0163-several-courses-in-the-web-app.md)).

The web app talks to OpenAI by default. Set `VANILLA_LLM_PROVIDER=anthropic` to use Anthropic instead, and `VANILLA_MODEL` to pick a model. To check your key and model work, run `npm run smoke:llm`. It sends one tiny request and prints the reply, never the key.

### Run the desktop app

```bash
node node_modules/electron/install.js   # once, after npm install: downloads the Electron binary
npm run dev:desktop
```

It builds the workspace and opens the same screens as the web app in a desktop window. See [`packages/desktop`](packages/desktop/README.md) for what it does and doesn't do yet.

### Run the MCP server

```bash
npm run mcp:add-student     # issue an access key for a new student (shown once)
npm run mcp:add-key -- --student <id>     # another key for that student, e.g. per device (shown once)
npm run mcp:revoke-key -- --key           # revoke one key; enter it at the prompt or pipe it in
npm run mcp:revoke-key -- --student <id>  # revoke every key that student holds
npm run dev:mcp             # HTTP at http://localhost:3001/mcp
npm run dev:mcp -- --stdio  # stdio, for a local desktop client
```

Use one private key per student for HTTP. Send it as `Authorization: Bearer <key>` on each MCP request ([ADR-0126](docs/decisions/0126-self-hosted-access-keys.md)). Stdio needs no key. Keep pre-upgrade records local. `mcp:add-student` creates a new student; `mcp:add-key` gives an existing self-hosted student another key and refuses the local stdio student. `mcp:revoke-key` never takes the key as an argument, so it stays out of shell history. Revoking keeps the student and their records.

**Keep the plain HTTP listener on loopback.** For remote access put an HTTPS reverse proxy or HTTPS tunnel in front of it. Protect the connection to the listener and never expose it directly to the network. Set `VANILLA_ALLOWED_HOSTS` to the hostnames the proxy forwards, comma-separated. The listener binds to `127.0.0.1` unless you set `VANILLA_BIND_HOST`. Browser origins must match a hostname in `VANILLA_ALLOWED_ORIGINS`, which defaults to the allowed hosts. A permitted browser can preflight a POST without a key. The POST itself requires one.

Use a personal connector. **Never use an organization-wide static key for individual records.** On [Claude Team and Enterprise](https://claude.com/docs/connectors/building/authentication#static-credentials-in-request-headers), the owner's static credential is shared by every member, so everyone would access the same learner.

The folder reader stays local. The HTTP study tools read only the student's own record at `http/<learner-id>.json` inside the data directory. Its student ID must match the ID printed by the key issuer. This single course appears as `dev`. The server never falls back to a local course. To test locally, connect the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) to `http://localhost:3001/mcp` with the key as a bearer token.

### Add it to Claude Code or Claude Desktop

From a clone, after `npm ci`, one command builds the server and adds it to your client. It runs locally over stdio; nothing is published or hosted.

```bash
npm run mcp:install -- --client claude-code     # adds it for your user with `claude mcp add-json`
npm run mcp:install -- --client claude-desktop  # edits claude_desktop_config.json, then quit and reopen Claude Desktop
```

If `claude` isn't installed, the Claude Code option prints the `claude mcp add` command to run yourself. See [packages/mcp/README.md](packages/mcp/README.md) for the details. Add `--dry-run` to see the change without making it, `--data-dir <path>` to keep the data elsewhere, or `--config <path>` if your Claude Desktop settings file is not in the [usual place](https://modelcontextprotocol.io/docs/develop/connect-local-servers). The command keeps the first existing settings file as `claude_desktop_config.json.bak`. On Linux the default path is `~/.config/Claude/claude_desktop_config.json`. Reinstalling leaves the original backup intact.

### Study in Claude

Once the server is added, ask Claude to build a course from a folder of your lecture notes, past papers and syllabus. Ask to be quizzed and Claude opens the study panel with `study_next`; with no course yet it points you to `list_courses` and `build_course`. You answer in the panel, not in the chat: it shows each question, takes your answer and shows the mark. Claude marks a written answer only after you have sent it, and otherwise stays out of the way ([ADR-0162](docs/decisions/0162-study-in-the-side-panel.md)). The main tools are:

| Tool | What it does |
| --- | --- |
| `build_course` | Reads a local folder and gives the chat's own model the whole recipe for the course map in one reply. |
| `save_course` | Saves the course map the model made, checks it and returns one list of fixes, or builds the course. Long builds can carry on in a new chat. |
| `review_course` | Lists what to check after a build: guessed topics for exam parts, past papers to keep for timed conditions, and exam parts that look off syllabus. |
| `study_next` | Opens the study panel. The panel runs the questions, with a lesson first for a new topic. |
| `mark_answer` | Claude's mark for an answer given in the panel, sent when the panel asks for it. |
| `study_progress` | Shows progress per topic and the time to each exam. |
| `set_exam_date` | Sets the exam date (optional). With `VANILLA_EXTRAS=1`, a course can count towards several named exams. |
| `list_courses` | Lists the courses you've built. |
| `get_learner_record` | Reads the notes and answers saved in earlier chats. |
| `save_learner_note` | Saves one short note about what you've mastered or are missing. |
| `record_past_attempt` | Records an answer you were already marked on (for example supervision work), against the topics from `list_topics`. |

### Local data and moving the database

The web app, MCP server and key commands share one SQLite path. New installations use the current user's local application data folder.

| System | Default database |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Vanilla\vanilla.db` |
| macOS | `~/Library/Application Support/Vanilla/vanilla.db` |
| Linux | `$XDG_DATA_HOME/vanilla/vanilla.db` or `~/.local/share/vanilla/vanilla.db` |

Course JSON files stay in the clone's `.data/` folder. An existing `.data/vanilla.db` stays in use until you move it. Setting `VANILLA_DATA_DIR` to another folder keeps both course files and `vanilla.db` there. An explicit `VANILLA_DB_PATH` takes precedence. Relative settings resolve from the repository root. Use absolute paths for installed clients and check any previous package-relative overrides before upgrading.

To move the current database, stop every app and server using it. Leave the current settings in place and run `npm run db:move -- --app-data` for the system location or `npm run db:move -- /private/folder/vanilla.db` for another local file. The command closes SQLite to [checkpoint committed writes](https://www.sqlite.org/wal.html#the_wal_file) and refuses an occupied destination or remaining SQLite side files.

After a successful move, set `VANILLA_DB_PATH` to the printed absolute path in each app before restarting. For development, edit `.env`. For an installed MCP client, set the variable in its server configuration too. Changing the setting alone selects a file without moving any data.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run check` | Everything CI runs |
| `npm run lint` | ESLint and Prettier check |
| `npm run format` | Fix formatting |
| `npm run typecheck` | Type-check the packages and tests |
| `npm test` | Run all tests once (`npm run test:watch` to keep watching) |
| `npm run build` | Compile every package to `dist/` |

## Tunables

Every value the design depends on is in [`packages/core/tunables.yaml`](packages/core/tunables.yaml), keyed by its ID in [docs/parameters.md](docs/parameters.md) ([ADR-0047](docs/decisions/0047-tunables-file-and-mcp-tool.md)). Read them through `Tunables`, never hard-code them:

```ts
import { loadTunables } from "@vanilla/core";

const tunables = await loadTunables(); // No student overrides
console.log(tunables.sourceOf("C13")); // "default"
console.log(tunables.get("C13")); // 1.0 (proposed, unverified baseline)
console.log(tunables.sourceOf("C17")); // "unset"
tunables.get("C17"); // throws TunableNotSetError
```

A value of `null` means the register says TBD. To set one, change the file and the register row in the same PR.

## License

[MIT](LICENSE)
