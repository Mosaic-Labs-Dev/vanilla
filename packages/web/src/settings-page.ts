// Settings page around the shared settings screen (#126, #127). The host that
// keeps the key renders it with its view: the desktop app's main process, whose
// preload gives the page `window.vanilla.key` and `window.vanilla.settings`.
// The page never receives the key; after each change it reloads, so the host
// renders the new view.

import { html, raw } from "hono/html";
import { settingsScreenCss, settingsScreenHtml, type SettingsView } from "@vanilla/ui";
import { themeSwitchHtml } from "@vanilla/ui/inline";
import { pageKeys, pageTheme } from "./page-theme.js";

export interface SettingsPageOptions {
  /** Where to go once the first key is saved. Defaults to reloading this page. */
  afterFirstKey?: string;
}

export function settingsPage(view: SettingsView, { afterFirstKey }: SettingsPageOptions = {}) {
  const firstKey = !view.keySaved && afterFirstKey ? afterFirstKey : null;
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Settings · Vanilla</title>
        ${pageTheme()} ${pageKeys()}
        <style>
          ${raw(settingsScreenCss)}
        </style>
      </head>
      <body>
        <main>
          ${raw(settingsScreenHtml(view))}
          <h3>Theme</h3>
          ${raw(themeSwitchHtml())}
          <p>${view.keySaved ? html`<a href="/" data-key="b">Back to studying</a>` : ""}</p>
        </main>
        <script type="module">
          const host = window.vanilla;
          const root = document.querySelector(".vanilla-set");
          const error = root.querySelector('[data-slot="error"]');
          const firstKey = ${raw(JSON.stringify(firstKey))};
          function failed(message) {
            error.textContent = message || "Could not save. Try again.";
          }
          // Each change reloads the page. Keep the keyboard on the control that made it.
          const place = "vanilla.settings.focus";
          function remember(id) {
            try {
              if (id) sessionStorage.setItem(place, id);
              else {
                document.getElementById(sessionStorage.getItem(place))?.focus();
                sessionStorage.removeItem(place);
              }
            } catch {
              /* Storage is blocked. The focus starts at the top. */
            }
          }
          remember();
          async function run(step, next) {
            try {
              const reply = await step();
              if (reply && reply.ok === false) return failed(reply.message);
              location.assign(next || location.href);
            } catch {
              failed();
            }
          }
          if (!host) failed("Settings can only be changed in the Vanilla desktop app.");
          root.addEventListener("click", (event) => {
            const action = event.target.closest("[data-action]")?.dataset.action;
            if (!host) return;
            if (action === "remove-key") return run(() => host.key.remove());
            if (action !== "save-key") return;
            const field = root.querySelector("#vanilla-set-key");
            const key = field.value.trim();
            field.value = "";
            if (!key) return failed("Paste your API key first.");
            const provider = root.querySelector("#vanilla-set-provider").value;
            run(async () => {
              const chosen = await host.settings.setProvider(provider);
              if (chosen && chosen.ok === false) return chosen;
              return host.key.save(key);
            }, firstKey);
          });
          root.querySelector("#vanilla-set-key").addEventListener("keydown", (event) => {
            if (event.key !== "Enter" || event.isComposing || event.repeat) return;
            event.preventDefault();
            root.querySelector('[data-action="save-key"]').click();
          });
          root.addEventListener("change", (event) => {
            if (!host) return;
            const id = event.target.id;
            remember(id);
            if (id === "vanilla-set-provider")
              run(() => host.settings.setProvider(event.target.value));
            if (id === "vanilla-set-model") run(() => host.settings.setModel(event.target.value));
          });
        </script>
      </body>
    </html>`;
}
