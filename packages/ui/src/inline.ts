import { readFileSync } from "node:fs";

function asset(name: string): Buffer {
  return readFileSync(new URL(`../assets/${name}`, import.meta.url));
}

let cached: string | undefined;

/**
 * An opt-in Node entry point for hosts that need a self-contained stylesheet.
 * Light by default; `data-theme="dark"` on the root element selects dark paper.
 */
export function inlineTokenCss(): string {
  if (cached) return cached;

  const css = asset("tokens.css").toString();
  const notice = asset("latin-modern/GUST-FONT-LICENSE.TXT");
  // Only substitute this package's static, relative asset references.
  const localUrl = /url\("((?:[a-z-]+\/)?[a-z0-9-]+\.(otf|png))"\)/g;
  const embedded = css.replaceAll(localUrl, (_, name, type) => {
    const mime = type === "otf" ? "font/otf" : "image/png";
    return `url("data:${mime};base64,${asset(name).toString("base64")}")`;
  });
  cached = `/*\n${notice}*/\n${embedded}`;
  return cached;
}

/** The theme choice (ADR-0164): a classic script for the page head, and its switch. */
export function themeScript(): string {
  return asset("theme.js").toString();
}
export function themeSwitchHtml(): string {
  return asset("theme-switch.html").toString();
}

/** Keyboard shortcuts for the web and desktop pages (ADR-0165): a classic script and its styles. */
export function keysScript(): string {
  return asset("keys.js").toString();
}
export function keysCss(): string {
  return asset("keys.css").toString();
}

/** Styles for maths rendered by `renderMaths`. */
export function mathsCss(): string {
  return asset("maths.css").toString();
}

/** Static files for a local browser adapter. The JS is served as a module, never evaluated here. */
export function studyAssets(): { css: string; module: string } {
  return { css: asset("study.css").toString(), module: asset("study.mjs").toString() };
}
