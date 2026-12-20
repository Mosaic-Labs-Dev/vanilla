import { readFileSync } from "node:fs";

function asset(name: string): Buffer {
  return readFileSync(new URL(`../assets/${name}`, import.meta.url));
}

let cached: string | undefined;

/** An opt-in Node entry point for hosts that need a self-contained stylesheet. */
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

/**
 * The self-contained stylesheet for an embedded view whose host sets the
 * theme (MCP Apps: `data-theme` on the root element). The dark values apply
 * under `[data-theme="dark"]` instead of the system preference, so the view
 * follows the host, and everything else stays light.
 */
export function hostThemedTokenCss(): string {
  const css = inlineTokenCss();
  const dark = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]+)\}\s*\}/;
  const match = dark.exec(css);
  if (!match) throw new Error("tokens.css has no dark block");
  return css.replace(dark, `:root[data-theme="dark"] {${match[1]}}`);
}

/** Styles for maths rendered by `renderMaths`. */
export function mathsCss(): string {
  return asset("maths.css").toString();
}

/** Static files for a local browser adapter. The JS is served as a module, never evaluated here. */
export function studyAssets(): { css: string; module: string } {
  return { css: asset("study.css").toString(), module: asset("study.mjs").toString() };
}
