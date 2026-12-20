# ADR-0081: Cite the target passage for stated prerequisites

- **Status:** Accepted ([#232](https://github.com/Mosaic-Labs-Dev/vanilla/issues/232), [#661](https://github.com/Mosaic-Labs-Dev/vanilla/issues/661), 2026-12-20)
- **Date:** 2026-12-16
- **Deciders:** maintainer, 20 Dec 2026
- **Supersedes:** None
- **Superseded by:** None
- **Parameters:** None

## Context

[ADR-0017](0017-inferred-links-default-stated-links-boosted.md) makes inference the default. In [#210](https://github.com/Mosaic-Labs-Dev/vanilla/issues/210), changing a lecture statement left the request for links unchanged. [Step 2](../../packages/core/src/extraction/lecture-items.ts) checks item quotes against the cited pages and flags failures in `ungrounded`. A quote alone therefore cannot show that it passed the check.

## Decision

[Merge](../../packages/core/src/extraction/merge.ts) will retain the grounding results for surviving items. The [link proposer](../../packages/core/src/extraction/links.ts) will send a target's passage as data only when the check is available, the item passed and its source points to pages of that lecture. Earlier items remain possible prerequisites without repeating their passages.

For A → B, ask the model for `stated` only when B's passage explicitly says B requires A. Require it to copy B's entire extracted `sourceQuote` into `evidence`. A remark such as “building on last week's…” qualifies only if it occurs inside B's quote and identifies A as a prerequisite. This deliberately excludes remarks elsewhere in the lecture so the reviewer can follow the edge's `to` ID directly to a single quote, file and page list.

If the citation is missing or fails to match, keep the dependency as `inferred` at its original [C47 confidence](../parameters.md#c47). For duplicate pairs keep the highest confidence, preferring a supported statement on a tie. A model inference stays inferred even if it echoes the target quote. This leaves [C19](../parameters.md#c19) unset.

[Replaying saved proposals](https://github.com/Mosaic-Labs-Dev/vanilla/pull/234#issuecomment-7756139065) can leave a matching quote even when a fresh check fails. Pass the current lectures to `checkLinks` so it checks the citation again. A flat item list lacks those page checks and can support only inferred edges.

## Alternatives considered

- A free-text reason can paraphrase a passage that was never supplied.
- A fragment may leave out a qualification. Matching the entire item quote avoids choosing a minimum length.
- Dropping uncited links would discard valid inferences.

## Consequences

Exact equality applies between the two model outputs. The [page matcher](../../packages/core/src/extraction/lecture-items.ts) looks for a fragment on a cited page. It normalises Unicode, case, spacing, line breaks, hyphenation and PDF ligatures. The [comparison tests](../../packages/core/test/lecture-items.test.ts) cover these rules for [#247](https://github.com/Mosaic-Labs-Dev/vanilla/issues/247) and the [factorial and symbol regressions](https://github.com/Mosaic-Labs-Dev/vanilla/pull/280#pullrequestreview-6365666593).

- `x < 0`, `x > 0` and `x ≤ 0` stay distinct. The spellings `<=` and `>=` match `≤` and `≥` even across whitespace. A combining slash (U+0338) on either side of `=`, `<`, `>`, `≤` or `≥` negates that comparison.
- `x != 0` and `x ! = 0` match `x ≠ 0`. An attached `!` before `=` stays with the operand, so `0! = 1` cannot ground `0 ≠ 1` or `0 = 1`. A quote can still start at `= 1`. Compact `x!=0` is ambiguous. This rule reads it as a factorial, so it can miss an intended inequality in code.
- `A -> B` and `A → B` match each other and remain distinct from `A > B`. Cleanup ignores separators such as `∗`, `∙` and `|` and treats `p - c` and `p − c` alike. A missing minus sign or decimal point can still go undetected ([#292](https://github.com/Mosaic-Labs-Dev/vanilla/issues/292)).

An operator alone cannot ground an item. A single letter can still occur on the page, and a fragment can omit a qualification. A reviewer must check the actual page, whether it states a dependency and which way that dependency runs. Copying a quote costs reply tokens, and a transcription error can lose a genuine statement. Live accuracy remains **unverified** ([#139](https://github.com/Mosaic-Labs-Dev/vanilla/issues/139)).

Previously extracted items retain their original grounding flags. To repeat the check on source files, use the [items command](../../packages/web/src/cli/items.ts) with `--fresh` in a separate output directory. This calls the configured model again.

For hand-checking, the [CLI](../../packages/web/src/cli/links.ts) keeps the original claim and any supplied string citation under `proposed[].downgrade` in the local `links.json`. Treat that file as private course data. The downgrade log uses only a proposal number and a fixed reason. See the [review](https://github.com/Mosaic-Labs-Dev/vanilla/pull/234#pullrequestreview-6363538732) and [offline CLI test](../../packages/web/test/links-cli.test.ts).

## Sources

- [Extraction steps 2–5](0050-extraction-pipeline.md) and [the reproduced failure](https://github.com/Mosaic-Labs-Dev/vanilla/issues/210#issuecomment-7755988423).
- [Offline link tests](../../packages/core/test/links.test.ts) and [merged course replay](../../packages/core/test/course-fixture.test.ts).
- Full-quote matching is a design judgement pending [#232](https://github.com/Mosaic-Labs-Dev/vanilla/issues/232).
