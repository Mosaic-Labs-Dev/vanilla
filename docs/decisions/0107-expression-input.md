# ADR-0107: Keep expression input separate from marking

- **Status:** Accepted ([#399](https://github.com/Mosaic-Labs-Dev/vanilla/issues/399), [#453](https://github.com/Mosaic-Labs-Dev/vanilla/issues/453), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** No new values

## Context

[Expression input #98](https://github.com/Mosaic-Labs-Dev/vanilla/issues/98) needs the student's final LaTeX and a syntax tree that preserves unsimplified work. A chat message and an editable field can expose different information. See [#399](https://github.com/Mosaic-Labs-Dev/vanilla/issues/399) for the storage options.

## Decision proposed

Keep the expected LaTeX in the authored [question](0080-question-spec.md). Keep the learner's submitted source together with raw MathJSON. Use MathLive for the standalone field and the Compute Engine parser for conversion. Scoring, algebraic equivalence and simplification checks belong to a later marker.

## How it works

- [The shared parser](../../packages/core/src/questions/expression.ts) takes literal LaTeX. It returns the exact source and the tree from `parse(latex, { form: "raw" })` on success. Preserve the source even when the tree loses lexical details such as trailing zeroes. An error lets the caller retain the original text and invite a correction.
- [The standalone input](../../packages/ui/src/expression.ts) reads MathLive’s final `getValue("latex")` on submission. MathLive can rewrite typed characters. For example typing `6/4` can produce `\frac64`. This captures the final expression, without a record of the steps used to enter it.
- Check field errors and parser errors. The [conversion tests](../../packages/core/test/expression.test.ts) cover common incomplete inputs such as empty scripts, spacing-only operands, empty font commands, a bare `\sqrt`, placeholders and phantom arguments. These checks cannot validate arbitrary TeX. A bare function name such as [`\sin`](https://github.com/Mosaic-Labs-Dev/vanilla/pull/450#issuecomment-7769564025) can still parse as a symbol. The [marker](https://github.com/Mosaic-Labs-Dev/vanilla/issues/105) needs its own checks for completeness, correctness, equivalence and simplest form.
- Reject unescaped `%` because the parser can discard the rest of the line as a comment. The [source checks](../../packages/core/src/questions/expression.ts) catch common braced decimal commas such as `1{,}5`. They look past spacing and selected commands such as `\relax` because the parser can [read `1\relax{,}5` as `15` and `x^{\relax}` as `x`](https://github.com/Mosaic-Labs-Dev/vanilla/pull/450#issuecomment-7769564025). These checks do not expand arbitrary macros. Use `50\%` and `1.5` as in the [conversion tests](../../packages/core/test/expression.test.ts). Keep ordinary commas available for lists.
- Chat can use the same parser on a literal answer. The [MCP widget](https://github.com/Mosaic-Labs-Dev/vanilla/issues/129) still takes no answers. Keep the authored key out of the input and omit it from chat projections. A host can still show structured tool arguments. See [#224](https://github.com/Mosaic-Labs-Dev/vanilla/issues/224).

## Alternatives and consequences

A plain text box would avoid a dependency but require students to type LaTeX. A canonical tree would make some comparisons easier while erasing the distinction between `6/4` and `3/2`. Deferring parsing to the marker would leave the two inputs without a shared conversion test. Reading the field's expression property also requires a configured engine.

The [MathLive package](https://www.npmjs.com/package/mathlive/v/0.111.4) and [Compute Engine package](https://www.npmjs.com/package/@cortex-js/compute-engine/v/0.173.0) are MIT licensed. This engine version supports the repository’s Node 24 target. Both libraries add browser code. Use separate package entry points so ordinary status, question and chat imports stay light. The standalone page must serve local fonts. See the [browser check](../../packages/ui/README.md#standalone-expression-input), [field API](https://mathlive.io/mathfield/guides/interacting/) and [canonical form guide](https://epsil.dev/compute-engine/guides/canonical-form/).

## Review and withdrawal

Review dependencies and editing behaviour in [#453](https://github.com/Mosaic-Labs-Dev/vanilla/issues/453). To withdraw the editor, stop callers and remove its export, tests, dependencies and build reference, retaining anything needed by the read-only renderer. Regenerate the lockfile. If removing conversion too, withdraw the core parser export, dependency and tests. Preserve existing questions, learner source and key filtering. No migration or learning parameter changes.
