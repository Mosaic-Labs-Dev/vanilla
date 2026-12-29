import { html, raw } from "hono/html";
import { inlineTokenCss, keysCss, keysScript, themeScript } from "@vanilla/ui/inline";

/** Sets the learner's theme before the first paint. Belongs in the page head. */
export function themeScriptTag() {
  return raw(`<script>${themeScript()}</script>`);
}

/** Keyboard shortcuts, declared by the page's own markup (ADR-0165). Belongs in the page head. */
export function pageKeys() {
  return html`<style>
      ${raw(keysCss())}
    </style>
    ${raw(`<script>${keysScript()}</script>`)}`;
}

/** Only the packaged stylesheet and theme script are inserted as raw text. */
export function pageTheme() {
  return html`${themeScriptTag()}
    <style>
      ${raw(inlineTokenCss())}
    </style>
    <style>
      body {
        margin: 2rem auto;
        padding: 0 1rem;
        max-width: 40rem;
        background: var(--paper) var(--grain);
        color: var(--ink);
        font-family: var(--font-interface);
        overflow-wrap: anywhere;
      }
      pre,
      code {
        font-family: "Latin Modern Mono", monospace;
      }
      input,
      button,
      select,
      textarea {
        font: inherit;
      }
      input::file-selector-button {
        font: inherit;
      }
      .vanilla-theme {
        display: flex;
        flex-wrap: wrap;
        gap: 1rem;
        margin-block: 0.5rem;
      }
      h1,
      h2,
      h3 {
        font-family: var(--font-heading);
        font-weight: normal;
      }
    </style>`;
}
