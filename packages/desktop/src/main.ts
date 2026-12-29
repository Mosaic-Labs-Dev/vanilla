// Electron main process for the standalone desktop app (ADR-0075, ADR-0064).
//
// A thin platform adapter: it owns the window, keeps the API key (#186), makes
// the study loop's model calls with it (#127, model-loop.ts) and checks for
// updates on open. The shared core and screens run in a utility process
// (core-host.ts), which asks this process for each model call; the window is
// sandboxed and reaches the host only through the channels in ipc.ts.

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  utilityProcess,
} from "electron";
import { loadTunables } from "@vanilla/core";
import { WITH_MODEL_FLAG } from "./core-service.js";
import { CoreSupervisor } from "./core-process.js";
import { afterChange, hostHandlers, registerIpc } from "./ipc.js";
import { KeyStore } from "./key-store.js";
import { menuTemplate } from "./menu.js";
import { MainLlm, questionsAhead } from "./model-loop.js";
import { ModelSettings, modelSettingsFile } from "./model-settings.js";
import {
  APP_COURSES,
  APP_FIRST_OPEN,
  APP_HOME,
  APP_SCHEME,
  APP_SETTINGS,
  externalUrl,
  isAppUrl,
  startUrl,
} from "./navigation.js";
import { answerPage } from "./pages.js";
import { linuxPasswordStore, PASSWORD_STORE_SWITCH } from "./password-store.js";
import { secretFile } from "./secret-file.js";
import { checkForNewerRelease, updateCheckTimeout, updateOnLaunch } from "./update-check.js";

const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
app.enableSandbox();

// Electron reads this switch before "ready", so set it while the entry runs.
const passwordStore = linuxPasswordStore(
  process.platform,
  process.env,
  app.commandLine.hasSwitch(PASSWORD_STORE_SWITCH),
);
if (passwordStore) app.commandLine.appendSwitch(PASSWORD_STORE_SWITCH, passwordStore);

// Don't await this at the top level: in an ES module entry, Electron fires
// "ready" only after the entry has finished evaluating, so it would never resolve.
app
  .whenReady()
  .then(start)
  .catch((error: unknown) => {
    console.error(error);
    app.quit();
  });

async function start(): Promise<void> {
  // Deny every permission request (camera, notifications, ...): the pages need none.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );

  const keys = new KeyStore(
    safeStorage,
    secretFile(join(app.getPath("userData"), "api-key.bin")),
    process.platform,
  );
  const settings = new ModelSettings(
    modelSettingsFile(join(app.getPath("userData"), "model-settings.json")),
  );
  // Every request with the key goes to the chosen provider's host only.
  const network: typeof fetch = (input, init) =>
    net.fetch(input instanceof URL ? input.href : input, init);
  const llm = new MainLlm({ keys, settings, fetch: network });
  const tunables = await loadTunables();
  // How far ahead questions are written is C119, TBD (#464): until it is set,
  // each question is written when the student asks for it.
  if (questionsAhead(tunables) !== null)
    console.warn("C119 is set, but writing questions ahead is not built yet (#464).");

  const keySaved = async () => (await keys.status()).saved;
  const core = new CoreSupervisor(
    (withModel) =>
      utilityProcess.fork(here("./core-host.js"), withModel ? [WITH_MODEL_FLAG] : [], {
        serviceName: "Vanilla core",
        stdio: "inherit",
      }),
    llm,
    await keySaved(),
  );
  const settingsDeps = { keys, settings, fetch: network };
  protocol.handle(APP_SCHEME, (request) =>
    answerPage(request, settingsDeps, (forwarded) => core.fetch(forwarded)),
  );

  registerIpc(
    ipcMain,
    afterChange(
      hostHandlers(keys, (message) => console.warn(message), settingsDeps),
      async () => {
        // A new key or model choice: rebuild the client, and switch the study
        // screens on or off when a key was saved or removed.
        llm.invalidate();
        core.setWithModel(await keySaved());
      },
    ),
  );

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (event, url) => {
      if (!isAppUrl(url)) event.preventDefault();
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      const link = externalUrl(url);
      if (link) void shell.openExternal(link);
      return { action: "deny" };
    });
  });

  const window = new BrowserWindow({
    title: "Vanilla",
    webPreferences: {
      preload: here("./preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  const show = (url: string) => {
    if (!window.isDestroyed()) void window.loadURL(url);
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate(process.platform, {
        study: () => show(APP_HOME),
        courses: () => show(APP_COURSES),
        settings: () => show(APP_SETTINGS),
        firstOpen: () => show(APP_FIRST_OPEN),
      }) as Parameters<typeof Menu.buildFromTemplate>[0],
    ),
  );
  // Without a key the app opens on settings, so the student can add one.
  show(startUrl(await keySaved()));

  app.on("window-all-closed", () => {
    core.stop();
    app.quit();
  });

  // Update on open: runs in the background once the window is up.
  const ask = async (message: string, accept: string): Promise<boolean> => {
    const options = {
      type: "info" as const,
      message,
      buttons: [accept, "Later"],
      defaultId: 0,
      cancelId: 1,
    };
    const { response } = window.isDestroyed()
      ? await dialog.showMessageBox(options)
      : await dialog.showMessageBox(window, options);
    return response === 0;
  };
  void updateOnLaunch({
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    check: () =>
      checkForNewerRelease({
        currentVersion: app.getVersion(),
        isOnline: () => net.isOnline(),
        fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
        timeoutMs: updateCheckTimeout(tunables),
      }),
    native: autoUpdater,
    prompts: {
      offerRestart: (version) =>
        ask(`Vanilla ${version} is ready. Restart to finish updating?`, "Restart now"),
      announce: (version) =>
        ask(`A new version of Vanilla (${version}) is out.`, "See the release"),
    },
    openExternal: (url) => shell.openExternal(url),
    log: (message) => console.log(message),
  });
}
