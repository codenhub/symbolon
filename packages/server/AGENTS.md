# Agent instructions: `packages/server/`

## Traps

- oxfmt reformats the markup inside `html` tagged templates as HTML, under the repository's `htmlWhitespaceSensitivity: "ignore"`, so the whitespace between tags changes whenever `pnpm format` runs. Inside an element where whitespace is content, such as `pre` or `textarea`, that changes what the page shows. Prefer markup that does not depend on the whitespace between tags, interpolate whitespace-sensitive content as one value, and compare rendered markup in tests with the whitespace between tags removed, as `compact()` in `src/web/html.test.ts` does. Held with oxfmt 0.78.0 on 2026-11-30.
- `src/web/styles.generated.ts` is written by `pnpm --filter @symbolon/server styles`, and `src/web/styles.test.ts` fails when it differs from what the script writes now. oxfmt would rewrite the file and fail that check, so `.oxfmtrc.json` leaves it unformatted. After changing a class used in `src/pages/`, `src/admin/` or `styles/symbolon.css`, run the script rather than editing the file. Held with oxfmt 0.78.0 on 2026-12-03, and with `@codenhub/styles` 0.16.0, `@codenhub/icons` 0.8.0 and `frisket` 0.5.2 on 2026-12-10.
