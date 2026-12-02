# Agent instructions: `apps/workers/`

## Traps

- `wrangler dev` rewrites a request's `Origin` header to the host of the `routes` entry in `wrangler.jsonc` (`https://id.example.com`), so every form fails the same-origin check with a 403 under an `https://localhost:8787` issuer. Prefer `--local-upstream localhost:8787`, as the `dev` script passes, which makes wrangler rewrite to the issuer's host. Seen with wrangler 4.170.0 on 2026-12-02, by logging the header `isCrossOrigin` received.
- `new Miniflare({ modules: true, script, d1Databases })` throws "Unrecognized keys" on miniflare 5 (a ZodError on 5.20261012.1-beta, a `MiniflareCoreError` on 5.20261113.0-beta), whose options moved to a `workers` array. Prefer wrapping v4-style options in `convertV4MiniflareOptions`, as the tests here do; codenhub's oidc workerd test does the same. Held with miniflare 5.20261012.1-beta and Vitest 4.1, and checked again on 2026-11-16 with miniflare 5.20261113.0-beta on Node.js 26.13.1.
