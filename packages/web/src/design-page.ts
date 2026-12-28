import { html } from "hono/html";
import { pageTheme } from "./page-theme.js";

/** Static development specimen. */
export function designPage() {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Design tokens · Vanilla</title>
        ${pageTheme()}
        <style>
          .dark {
            display: none;
          }
          [data-theme="dark"] .light {
            display: none;
          }
          [data-theme="dark"] .dark {
            display: inline;
          }
          header,
          dl > div {
            display: flex;
            flex-wrap: wrap;
            gap: 1rem;
            justify-content: space-between;
          }
          header {
            border-bottom: thin solid;
            padding-bottom: 1rem;
          }
          header a {
            color: var(--ink-muted);
            border-bottom: thin solid var(--ink-muted);
            text-decoration: none;
          }
          header a:hover,
          header a:focus-visible {
            color: var(--ink);
            border-color: var(--ink);
          }
          .heading {
            font-family: var(--font-heading);
            font-weight: normal;
          }
          h1 {
            font-size: xxx-large;
          }
          .paper {
            display: flex;
            flex-wrap: wrap;
            gap: 1rem;
          }
          .paper > div {
            flex: auto;
            padding: 1rem;
            border: thin solid;
          }
          .flat {
            background: var(--paper);
          }
          .ink > div,
          .type > div {
            align-items: baseline;
            margin-block: 1rem;
            row-gap: normal;
          }
          .ink dt::before {
            content: "";
            display: inline-block;
            width: 2rem;
            margin-right: 1rem;
            border-bottom: thick solid;
            vertical-align: middle;
          }
          dd {
            margin: 0;
          }
          .soft {
            color: var(--ink-soft);
          }
          .muted {
            color: var(--ink-muted);
          }
          .heading {
            font-size: large;
          }
        </style>
      </head>
      <body>
        <header>
          <a href="/" class="vanilla-motion-ink vanilla-motion-rule">Vanilla</a>
          <span
            >Design tokens · <span class="light">Light</span><span class="dark">Dark</span></span
          >
        </header>
        <main>
          <h1>Ink on <em>paper.</em></h1>
          <h2>Paper</h2>
          <dl class="paper">
            <div class="flat">
              <dt>Plain</dt>
              <dd><code>--paper</code></dd>
            </div>
            <div>
              <dt>Textured</dt>
              <dd><code>--grain</code></dd>
            </div>
          </dl>
          <h2>Ink</h2>
          <dl class="ink">
            <div>
              <dt>Primary</dt>
              <dd><code>--ink</code></dd>
            </div>
            <div class="soft">
              <dt>Soft</dt>
              <dd><code>--ink-soft</code></dd>
            </div>
            <div class="muted">
              <dt>Muted</dt>
              <dd><code>--ink-muted</code></dd>
            </div>
          </dl>
          <h2>Type</h2>
          <dl class="type">
            <div>
              <dt class="heading">Latin Modern Roman <em>Italic</em></dt>
              <dd><code>--font-heading</code></dd>
            </div>
            <div>
              <dt>Latin Modern Roman <strong>Bold</strong></dt>
              <dd><code>--font-interface</code></dd>
            </div>
          </dl>
        </main>
      </body>
    </html>`;
}
