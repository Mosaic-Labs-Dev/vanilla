import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hostThemedTokenCss, inlineTokenCss, studyAssets } from "@vanilla/ui/inline";

const css = inlineTokenCss();
const light = /:root\s*\{([^}]+)\}/.exec(css)![1]!;
const dark = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]+)\}/.exec(css)![1]!;

// WCAG 2.2 relative luminance and contrast ratio (A23).
function luminance(rgb: Buffer): number {
  function linear(byte: number) {
    const c = byte / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * linear(rgb[0]!) + 0.7152 * linear(rgb[1]!) + 0.0722 * linear(rgb[2]!);
}

function colour(theme: string, token: string): Buffer {
  const hex = new RegExp(`${token}: #([a-f0-9]{6});`).exec(theme)?.[1];
  expect(hex, token).toBeDefined();
  return Buffer.from(hex!, "hex");
}

// For an indexed PNG, PLTE bounds every pixel the browser can paint. Check the
// full palette, even if some entries go unused. Fail if the image format changes.
function grain(theme: string) {
  const encoded = /--grain: url\("data:image\/png;base64,([^"]+)"\);/.exec(theme)?.[1];
  const png = Buffer.from(encoded!, "base64");
  expect(png[25]).toBe(3); // IHDR colour type 3, indexed colour
  const palette = png.indexOf("PLTE");
  expect(palette).toBeGreaterThan(0);
  const bytes = png.readUInt32BE(palette - 4);
  expect(bytes).toBeGreaterThan(0);
  const entries = png.subarray(palette + 4, palette + 4 + bytes);
  const colours = [];
  for (let i = 0; i < entries.length; i += 3) colours.push(entries.subarray(i, i + 3));
  return { colours, pixels: png.subarray(png.indexOf("IDAT")) };
}

describe("shared themes", () => {
  it.each([
    ["light", light],
    ["dark", dark],
  ] as const)("meets normal-text AA on %s paper and every grain colour", (mode, theme) => {
    expect(theme).toContain(`color-scheme: ${mode};`);
    const inks = theme.match(/--ink[\w-]*(?=:)/g);
    expect(inks).toEqual(["--ink", "--ink-soft", "--ink-muted"]);
    const paper = luminance(colour(theme, "--paper"));
    const texture = grain(theme).colours.map(luminance);
    if (mode === "light") expect(Math.min(...texture)).toBeLessThan(paper);
    else expect(Math.max(...texture)).toBeGreaterThan(paper);
    for (const ink of inks!) {
      const foreground = luminance(colour(theme, ink));
      for (const background of [paper, ...texture]) {
        const [bright, dim] =
          mode === "light" ? [background, foreground] : [foreground, background];
        expect((bright + 0.05) / (dim + 0.05), ink).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("reflects the sampled palette and keeps the same grain pattern in dark mode", () => {
    const paper = colour(light, "--paper");
    const ink = colour(light, "--ink");
    const reflect = (rgb: Buffer) =>
      Buffer.from(rgb.map((v, i) => Math.min(255, Math.max(0, paper[i]! + ink[i]! - v))));
    for (const token of ["--paper", "--ink", "--ink-soft", "--ink-muted"]) {
      expect(colour(dark, token)).toEqual(reflect(colour(light, token)));
    }
    const original = grain(light);
    const reflected = grain(dark);
    expect(reflected.colours).toEqual(original.colours.map(reflect));
    expect(reflected.pixels).toEqual(original.pixels);
  });

  it("shares one serif for both roles and includes the complete offline font licence", () => {
    expect(css).not.toMatch(/@import|url\((?!"data:)|<\/style/i);
    expect(light).toContain(
      '--font-heading: "Latin Modern Roman", Georgia, "Times New Roman", serif;',
    );
    expect(light).toContain("--font-interface: var(--font-heading);");
    expect(css).toContain("https://mirrors.ctan.org/fonts/lm.zip");
    const licence = new URL("../assets/latin-modern/GUST-FONT-LICENSE.TXT", import.meta.url);
    expect(css).toContain(readFileSync(licence, "utf8"));
    expect(css.match(/@font-face/g)).toHaveLength(4);
  });

  it.each([
    ["lmroman10-regular", "Latin Modern Roman", "normal", "normal"],
    ["lmroman10-italic", "Latin Modern Roman", "italic", "normal"],
    ["lmroman10-bold", "Latin Modern Roman", "normal", "bold"],
    ["lmmono10-regular", "Latin Modern Mono", "normal", "normal"],
  ])(
    "embeds the original %s OpenType file under its own style and weight",
    (face, family, style, weight) => {
      const file = new URL(`../assets/latin-modern/${face}.otf`, import.meta.url);
      const bytes = readFileSync(file);
      expect(bytes.toString("ascii", 0, 4)).toBe("OTTO");
      const rule = css
        .match(/@font-face\s*\{[^}]*\}/g)
        ?.find(
          (block) =>
            block.includes(`font-family: "${family}";`) &&
            block.includes(`font-style: ${style};`) &&
            block.includes(`font-weight: ${weight};`),
        );
      expect(rule).toBeDefined();
      const embedded = /url\("data:font\/otf;base64,([^"]+)"\)/.exec(rule!)![1]!;
      expect(Buffer.from(embedded, "base64").equals(bytes)).toBe(true);
    },
  );
});

it("reserves translucent ink for the decorative frame, keeping control edges at A32 contrast", () => {
  const { css } = studyAssets();
  expect(css).toContain("--study-line: var(--ink-muted)");
  expect(css.match(/var\(--study-frame\)/g)).toHaveLength(1);
  for (const selector of [".study-entry", ".study-composer", ".study-next"]) {
    const blocks = css
      .split(selector + " {")
      .slice(1)
      .map((part) => part.split("}")[0]);
    expect(
      blocks.some((block) => block?.includes("1px solid var(--study-line)")),
      selector,
    ).toBe(true);
  }
});

it("keys the same dark values to the host's theme for embedded views, light by default", () => {
  const hosted = hostThemedTokenCss();
  expect(hosted).not.toContain("prefers-color-scheme");
  expect(/:root\s*\{([^}]+)\}/.exec(hosted)![1]).toBe(light);
  expect(/:root\[data-theme="dark"\]\s*\{([^}]+)\}/.exec(hosted)![1]).toBe(dark);
});
