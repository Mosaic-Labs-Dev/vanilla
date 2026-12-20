# ADR-0104: Typeset shared LaTeX with native MathML

- **Status:** Accepted ([#420](https://github.com/Mosaic-Labs-Dev/vanilla/issues/420), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None

## Context

[Study screens](../design/formats.md) mix prose with equations. [#98](https://github.com/Mosaic-Labs-Dev/vanilla/issues/98) keeps a MathLive field’s LaTeX source alongside marking data. [ADR-0064](0064-share-everything-thin-platform-adapters.md) and [ADR-0068](0068-local-and-self-hosted-only-for-now.md) call for shared presentation that works locally.

## Decision

For [#117](https://github.com/Mosaic-Labs-Dev/vanilla/issues/117), we will offer [`@vanilla/ui/maths`](../../packages/ui/src/maths.ts) separately from the [text summary](0078-shared-status-summary.md). Accept one bare LaTeX string and an explicit inline or display mode. Use KaTeX to produce native MathML with a source annotation. Reject commands that require trust. Return escaped source on failure. Keep the original value for editing.

Use the [local stylesheet](../../packages/ui/assets/maths.css) for two-column alignment, display overflow and inherited [theme ink](0100-light-theme.md). Native maths layout provides the baseline, operator spacing and fractions. The renderer needs no font download, host API or change to the host’s content security policy.

Use MathLive’s upright letter expansions for `\differentialD`, `\exponentialE` and `\imaginaryI`. Check the generated MathML after macro expansion. Show the full escaped source if the result relies on unsupported font variants, enclosures, table rules or a coloured space for a rule. This preserves distinctions such as `\mathbb{R}` versus `R` at the cost of showing some valid input literally. Recheck the generated tags and the [browser fixture](../../packages/ui/test/maths-browser.mjs) when upgrading KaTeX.

## Alternatives considered

- [MathLive static rendering](https://mathlive.io/mathfield/guides/static/) would bring the editor and display dialects closer. Its styled HTML requires a different asset and styling setup.
- [KaTeX HTML and MathML](https://katex.org/docs/browser) would give tighter control over glyphs. It also requires CSS and maths fonts that a restrictive widget may block.
- Authored MathML alone would require a separate conversion step for the [field value](https://mathlive.io/mathfield/guides/interacting/).

## Consequences

This is a design judgement. Glyph coverage and speech vary by browser, installed fonts and assistive technology. The [fraction check](../../packages/ui/README.md#maths) covers one shared example. Full dialect compatibility and screen readers in the target hosts remain **unverified**. The parser adds bundle cost, and large inputs can still take time or space. To roll back, render the retained source as plain text, remove the optional exports and dependency, and follow [#420](https://github.com/Mosaic-Labs-Dev/vanilla/issues/420). No data migration is needed.

## Sources

- MathLive 0.111.4 [macro definitions](https://unpkg.com/mathlive@0.111.4/mathlive.mjs), checked in the installed package.
- KaTeX 0.19.1, [output, trust and macro expansion options](https://github.com/KaTeX/KaTeX/blob/8000fbd4e29cca2c0cb1e88b745af3ed2f436b66/docs/options.md), [security notes](https://github.com/KaTeX/KaTeX/blob/8000fbd4e29cca2c0cb1e88b745af3ed2f436b66/docs/security.md) and [MIT licence](https://github.com/KaTeX/KaTeX/blob/8000fbd4e29cca2c0cb1e88b745af3ed2f436b66/LICENSE).
- W3C [MathML Core](https://www.w3.org/TR/mathml-core/), including inline and block layout. [Regression tests](../../packages/ui/test/maths.test.ts) and [offline Chromium check](https://github.com/Mosaic-Labs-Dev/vanilla/pull/421).
