# @vanilla/desktop

The standalone desktop app: an Electron shell around Vanilla's shared core and screens ([ADR-0075](../../docs/decisions/0075-desktop-shell.md)). It is a thin platform adapter ([ADR-0064](../../docs/decisions/0064-share-everything-thin-platform-adapters.md)): the screens and the learning logic are the same ones the web app serves.

The shell (#813), the settings screen (#126) and the model loop (#127) are in. The installers (#128) come next.

## Run it

```bash
npm install
node node_modules/electron/install.js   # once: downloads the Electron binary
npm run dev:desktop
```

`npm install` doesn't run Electron's download script by default under npm 11, so the binary is fetched by hand once. `dev:desktop` builds the workspace (`tsc -b`) and starts Electron on `dist/main.js`. Data goes to the same local folder as the web app (`VANILLA_DATA_DIR` overrides it).

## How it fits together

| Process | File | What it does |
| --- | --- | --- |
| Main | [`src/main.ts`](src/main.ts) | Owns the window, keeps the API key, makes the study loop's model calls and checks for updates. Renders the settings page itself and answers every other `vanilla://app/` request by passing it to the core process. |
| Core (Electron utility process) | [`src/core-host.ts`](src/core-host.ts), [`src/core-service.ts`](src/core-service.ts) | Runs the web app from [`@vanilla/web/local-app`](../web/src/local-app.ts), and through it `@vanilla/core`, the shared study loop and the SQLite store. Asks the main process for each model call. |
| Renderer (sandboxed) | [`src/preload.cts`](src/preload.cts) | Shows the shared pages. No Node, `contextIsolation` on. `window.vanilla.key` and `window.vanilla.settings` are its only way to reach the host. |

- **No network port.** Pages are served over the private `vanilla://` scheme through [`src/bridge.ts`](src/bridge.ts), so nothing listens on localhost. Bodies travel whole: a streamed response (such as upload progress) arrives when it is complete.
- **Locked-down window.** Navigation away from `vanilla://app/` is blocked, new windows are refused and `https` links open in the system browser ([`src/navigation.ts`](src/navigation.ts)). Permission requests (camera, notifications and so on) are denied. `<webview>` is refused.
- **Validated IPC.** Six channels ([`src/ipc.ts`](src/ipc.ts)): `key-status`, `key-save`, `key-remove`, `settings-get`, `settings-provider` and `settings-model`. Each checks that the request comes from an app page and has the right number of arguments. A test keeps the preload's channels and the host's in step.

## Settings: provider and model (#126)

The settings screen ([`@vanilla/ui`](../ui/src/settings-screen.ts)) lets the student choose a provider and a model. The host builds the dropdown with the shared core logic (`modelChoices`, [ADR-0158](../../docs/decisions/0158-default-model-and-quality-gated-list.md)): the shipped evaluated list intersected with the provider's live list for the saved key, plus the default. The evaluated list is empty until a model passes the quality bar, so for now the dropdown shows only the default. `settings-model` saves only a model the dropdown offers. The choice is kept in `model-settings.json` (provider and model IDs only; no key). The key is read in the main process and sent only to the provider's list-models endpoint.

## The model loop (#127)

The study screens run the same shared loop as the other apps: the web app's practice routes call `openPractice` in `@vanilla/core`, which records each answer, marks it, updates the student model and picks the next item with the same core code (`PracticeStore`, `pickPracticeItem`) as the MCP app's `study_next`. A test ([`test/loop-parity.test.ts`](test/loop-parity.test.ts)) runs one answer → next question cycle through both adapters and checks they make the same core calls. The desktop adapter adds no learning logic.

- **The key stays in the main process.** The core process holds no key. Its `LlmClient` ([`src/llm-bridge.ts`](src/llm-bridge.ts)) posts each request to the main process, where [`src/model-loop.ts`](src/model-loop.ts) makes the call with the shared provider clients from [`@vanilla/web/llm`](../web/src/llm-provider.ts). Provider error text is never passed back.
- **Model and key come from the settings** (#126, C64, C66), not from environment variables: the saved provider, the saved model while the settings screen still offers it (otherwise the default), and the key from the KeyStore. The client is rebuilt after any change on the settings screen.
- **Offline except the provider.** Every request with the key goes through a fetch that reaches only the chosen provider's host (`api.anthropic.com` or `api.openai.com`) over https. A test runs a study session with every other host blocked. The one-off embedding model download (ADR-0073) and the web searches during extraction (ADR-0023, ADR-0028) are not part of this loop.
- **No key, no study screens.** Without a key the app opens on Settings and the core process runs without LLM features. Saving or removing the key restarts the core process with the study screens on or off. The first saved key leads on to the first-open screen (exam date and lesson richness, #122), then the course. The app menu has Study, Courses, Exam date and lessons, and Settings, on Ctrl or Cmd with 1, 2, 3 and comma. The pages have [their own shortcuts](../../docs/decisions/0165-keyboard-shortcuts.md).
- **Questions are written on demand.** How far ahead to write them is [C119](../../docs/parameters.md#c119), TBD ([#464](https://github.com/Mosaic-Labs-Dev/vanilla/issues/464)).
- The web app answers its course APIs only for loopback requests from its own page. The core process maps a `vanilla://app` page's request to that form ([`asLocalRequest`](src/core-service.ts)); a request with any other origin is passed on unchanged and refused. Electron 45 sends no `Origin` header to the app's own scheme, so a request without one counts as the app's.

## The API key (#186)

[`src/key-store.ts`](src/key-store.ts) saves the key only when an OS credential store protects it:

- It is encrypted with Electron's `safeStorage`, whose encryption key is held by macOS Keychain, Windows DPAPI or, on Linux, GNOME libsecret or KWallet. Only the encrypted bytes are written, to `api-key.bin` in the app's data folder (owner-only, written atomically).
- On Linux, `safeStorage` falls back to a hardcoded password (`basic_text`) when no secret service is running. That backend, an unknown one, or no encryption at all means **the key is not saved** and the student is told why.
- Chromium tries the keyring only on desktops it recognises, so on Linux outside KDE the app asks for libsecret itself ([`src/password-store.ts`](src/password-store.ts)). A `--password-store` switch on the command line overrides it.
- Before writing, the store checks that the encrypted bytes don't contain the key and decrypt back to it.
- The key is never logged, never in an error message, never in SQLite, and never sent back to the renderer: `key-status` only says whether one is saved. `KeyStore.read()` is used only by the main process's own model calls (#127).

Open questions:

- The check uses `safeStorage`'s synchronous API because its `getSelectedStorageBackend()` names the Linux backend. Electron 45 logs that `isEncryptionAvailable` is deprecated in favour of the asynchronous API, which doesn't say which provider it used ([#374](https://github.com/Mosaic-Labs-Dev/vanilla/issues/374)). Moving to the asynchronous API waits on that.
- The OS checks in #186 (save and read back after a restart on each system, no plain-text copy) still need a person on each platform.

## Update on open

On launch, once the window is up, [`src/update-check.ts`](src/update-check.ts) asks GitHub Releases (`/repos/Mosaic-Labs-Dev/vanilla/releases/latest`) whether a newer version is out:

- **Offline:** skipped. **No release, already current, or any error:** nothing shown. Opening the app never waits for the check.
- **Windows and macOS, packaged:** Electron's `autoUpdater` downloads the release and offers a restart. If the download fails, it falls back to the Linux behaviour.
- **Linux, or a development build:** a message says a new version is out, with a button that opens its release page.

The check's time limit is [C110](../../docs/parameters.md#c110), TBD ([#814](https://github.com/Mosaic-Labs-Dev/vanilla/issues/814)); while it is unset the check has no limit of its own. Which mechanism to keep, and how updates are signed, is [#187](https://github.com/Mosaic-Labs-Dev/vanilla/issues/187) and [#373](https://github.com/Mosaic-Labs-Dev/vanilla/issues/373).

**TODO: publishing releases.** Nothing builds or publishes releases yet (#128). For the update flow to work, each GitHub release needs a semver tag (such as `v0.2.0`) and:

- Windows: the Squirrel.Windows `RELEASES` file and `.nupkg` packages, read from `releases/download/<tag>/`.
- macOS: a signed app zip and `darwin-<arch>-update.json` in Squirrel.Mac's [static JSON format](https://github.com/Squirrel/Squirrel.Mac#update-file-json-format) pointing at it. Squirrel.Mac only installs signed apps.

## Tests and CI

The tests (`test/`) cover the main-process logic with fakes: the key store, IPC checks, navigation rules, the request bridge (including the real web app behind it), the model loop (with the core process run in the test's own process) and the update flow. They don't start Electron, so CI needs neither a display nor the Electron binary. Starting the app itself is a manual check: `npm run dev:desktop`, or under `xvfb-run` on a Linux machine without a display.
