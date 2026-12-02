---
status: IMPLEMENTED
last_updated: 2026-11-30
scope: Workspace layout, dependency direction, the runtime boundary, and the structural decisions behind them.
---

# Architecture

This document records how the repository is put together and why; [the scope](scope.md) is where the product requirements live. The code follows it. Two decisions in it are provisional and say so, the HTTP framework and the dashboard, and are settled when the code that needs them is written.

## Layout

| Path                      | Package                    | Holds                                                                                                                      | Runs on          |
| ------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `packages/core`           | `@symbolon/core`           | Domain logic, the configuration, and the ports the runtimes implement (`Store`, `Logger`, later mail, clock, rate limits). | any              |
| `packages/server`         | `@symbolon/server`         | The HTTP surface as one Fetch handler: OIDC endpoints, server-rendered pages, the admin API, web hygiene.                  | any              |
| `packages/store`          | `@symbolon/store`          | The migrations, the SQL store every adapter shares, and the store conformance suite (`@symbolon/store/testing`).           | any              |
| `packages/store-sqlite`   | `@symbolon/store-sqlite`   | The SQLite adapter on `node:sqlite`.                                                                                       | Node.js          |
| `packages/store-postgres` | `@symbolon/store-postgres` | The PostgreSQL adapter.                                                                                                    | Node.js          |
| `packages/store-d1`       | `@symbolon/store-d1`       | The Cloudflare D1 adapter.                                                                                                 | any (D1 binding) |
| `apps/node`               | `@symbolon/node`           | The Node.js entrypoint, the `node:http` bridge, and the Docker image.                                                      | Node.js          |
| `apps/workers`            | `@symbolon/workers`        | The Workers entrypoint and the wrangler template.                                                                          | Workers          |
| `apps/dashboard`          | `@symbolon/dashboard`      | The admin and account single-page app.                                                                                     | browser          |
| `tests/e2e`               | `@symbolon/e2e`            | Playwright suites against a running instance.                                                                              | Node.js          |
| `deploy/`                 | —                          | Compose examples for operators.                                                                                            | —                |

Every workspace package is `private`. Symbolon ships as a Docker image and a Workers template, not as npm packages, so no package has a public API to version; the boundary that matters is the one between packages, which the dependency rules below govern.

## Dependency direction

```
apps/node, apps/workers
  ├──> server ─────────────────────────────────> core
  └──> store-sqlite | store-postgres | store-d1 ──> store ──> core
```

- `core` depends on no other Symbolon package. Everything depends on it.
- `server` depends on `core`, never on a store adapter: it receives a `Store`.
- The adapters depend on `core` (for the port) and `store` (for the migrations).
- Only the apps choose adapters and wire them together.
- Core packages depend only on `@codenhub/*` packages. An adapter may add the one third-party dependency it cannot avoid, such as a database driver, justified in this document.

### Ports live in core

The `Store` interface is declared in `core`, where it is used, and `store` implements against it. Declaring a port in its consumer means a new runtime implements interfaces from one package. Rejected: the storage interfaces in `store`, as in [the scope's proposed layout](scope.md), which makes `core` depend on `store` for its types while `store` needs `core`'s domain types for its records, a cycle.

The `Logger` port differs in one way: `core` also implements it, with `createLogger`, so redaction (invariant 2) is written once. A runtime hands it only the sink, a function that writes a line; both apps pass `console.error`, which Docker and Workers Logs collect.

### `server` is separate from `core`

The HTTP layer is a package because both runtimes serve the same handler: `apps/node` and `apps/workers` are each a few dozen lines that build a store, call `createHandler`, and serve it. Keeping HTTP out of `core` keeps the domain testable without requests, and keeps request parsing, cookies and headers in one place, where invariants 4 and 5 are enforced. Rejected: `apps/server`, as in the scope's proposed layout, which makes the handler an app of its own when it is what both apps serve.

## Runtime boundary

Invariant 9 forbids runtime-specific APIs outside the adapters. It is enforced by the compiler: the source of `core`, `server`, `store`, `store-d1` and `apps/workers` is type-checked against `tsconfig.runtime-agnostic.json`, which loads the `WebWorker` library and no `@types/node`. An import of `node:*`, or of a Node.js global such as `Buffer` or `process`, fails `pnpm typecheck`. Their tests run on Node.js and are checked against `tsconfig.node.json`, through a separate `tsconfig.test.json`.

`store-d1` takes its binding as a structural type, `D1DatabaseLike`, rather than from `@cloudflare/workers-types`, so it stays on the agnostic side and its tests run on Node.js against Miniflare's D1.

## Builds

Packages ship their TypeScript source (`"exports": { ".": "./src/index.ts" }`) and have no build step. The apps bundle: esbuild for `apps/node`, wrangler (esbuild) for `apps/workers`, Vite for `apps/dashboard`. Vitest and `tsc` read the source directly.

Rejected: a `tsdown` build per package, as codenhub has. codenhub publishes its packages, so `dist/` is what consumers get; here nothing consumes a package's `dist/`, and a per-package build would only add a build-order dependency to every test run.

`apps/node` bundles into a single `dist/main.js`, so the Docker image holds that file and Node.js, and no `node_modules`.

## HTTP

There is no HTTP framework. `server` exposes `(request: Request) => Promise<Response>`, which Workers serves as is, and `apps/node/src/serve.ts` bridges `node:http` to it. This is provisional: [the scope's open question](scope.md#6-open-questions) on a framework versus an internal router is still open, and is decided when `server` has enough routes to compare the two on real code. Either choice keeps the Fetch handler as the boundary, so it changes `server` only.

Request URLs are built on the configured issuer's origin, never on the host a request arrived on, which the client controls: the `Host` header on Node.js, and on Workers any hostname routed to the Worker. `createHandler` rebuilds every request's URL on the issuer's origin with `issuerUrl`, so both runtimes share the rule and a route never reads `request.url`. `serve` also refuses absolute-form request targets, and appends the target to the origin rather than resolving it, so a `//host/path` target stays a path. The Worker's `wrangler.jsonc` turns off `workers.dev` and preview URLs, so the issuer's custom domain is the only host it answers on.

A route reads a request body with `readBody` in `server`, never with `request.text()` or `request.json()`: it reads at most the limit the route passes, whatever `Content-Length` says ([security](guidelines/security.md)).

## Storage

- **Migrations** are one ordered list in `@symbolon/store`, each written once per dialect (SQLite, which D1 shares, and PostgreSQL) as a list of single statements, because D1's `prepare` takes one statement. Each adapter applies pending migrations in `migrate()`, in a transaction (a batch per migration on D1), recording applied ids in `symbolon_migrations`. The Node.js app migrates on startup unless `SYMBOLON_AUTO_MIGRATE=false`, in which case the operator runs `node main.js migrate` as its own step, so several instances of a new version do not all start with a schema change; the Worker migrates on the first request of each isolate, which costs one read once the schema is current. Rejected: wrangler's D1 migration files, which would be a second copy of the schema that can drift from the other dialects.
- **One store, three drivers.** `@symbolon/store` implements the whole `Store` once, in `createSqlStore`, over a `SqlDriver` with two methods: run one statement, and run a batch of statements in one transaction. Each adapter provides only its driver, its migration runner, its health check and its teardown. The SQL is the subset SQLite, D1 and PostgreSQL share (`RETURNING`, `ON CONFLICT`, partial indexes), written with `?` placeholders that the PostgreSQL driver numbers. Rejected: an implementation per adapter, three copies of every query that the conformance suite would have to keep in step; and a query builder or ORM, a dependency for what a dozen helpers do.
- **Rules are checked inside the write.** A write that must fail when a condition does not hold, such as removing the last active owner or taking an email another user has, carries an assertion statement in its batch: `INSERT INTO symbolon_assertions (name) SELECT '<code>' WHERE NOT (<condition>)`. The table's CHECK constraint named after the code fails that insert, the batch rolls back whole, and the store turns the constraint's name into a `StoreError` with that code. The condition is evaluated in the same transaction as the write, so a concurrent request cannot slip between the check and the change. Batches never interleave: SQLite takes the write lock with `BEGIN IMMEDIATE`, D1 runs one batch at a time, and on PostgreSQL every batch first takes one advisory lock. Rejected: reading, checking in code, then writing, which D1's fixed batches cannot do in one transaction and which races everywhere else; and unique-constraint errors parsed per database, whose messages differ between the three.
- **PostgreSQL driver:** [`postgres`](https://github.com/porsager/postgres) rather than `pg`. It has no dependencies, is ESM, and bundles into `dist/main.js`; `pg` brings `pg-pool`, `pg-types` and others, and its optional native binding complicates bundling.
- **SQLite** runs on `node:sqlite`, built into Node.js, so the image needs no native module.
- **Audit entries are written by the store method that makes the change** (invariants 7 and 8). Every `Store` method that makes a security-relevant change takes the audit entry for its action and writes both in one batch, so neither can land without the other, and a refused write leaves no entry; the store conformance suite proves it for each adapter. Methods whose change is routine, such as recording that a session was used, take none, and those that are audited only sometimes, such as ending a session, take an optional one. Rejected: a transaction callback on the store, `store.transaction(async (tx) => ...)`, which D1 cannot offer, since it has no interactive transactions and a batch's statements are fixed before it runs; and an audit write after the change, which a failure between the two loses.
- **Revocations the OIDC provider makes on its own** follow the same rule. When a code or refresh token is replayed, `@codenhub/oidc` calls `OidcStore.revokeGrant(grantId)` with no reason, and gives the reason (`code_replayed`, `refresh_token_replayed`) only to `onDiagnostic`. The adapter's `revokeGrant` writes a "grant revoked" audit entry in the same transaction or batch, so the revocation is never unaudited; the entry for the reason, written from `onDiagnostic`, names the same `grantId`, and is the one part that is not atomic with the change. Rejected: asking codenhub for a reason argument on `revokeGrant`, a change to a store contract every `@codenhub/oidc` adapter implements, for a detail the atomic entry does not need; none of the other audited events in [the scope](scope.md) pass through the provider's store calls.

## Keys and secrets

- **Cryptography is Web Crypto alone**, in `core/src/crypto.ts`, so the same code runs on every runtime: random tokens, SHA-256 digests, constant-time comparison, a `SecretBox` that encrypts, and a `Signer` that signs. Both derive their keys from `SYMBOLON_SECRET` with HKDF-SHA256, one key per purpose, so a value made for one purpose is never accepted for another.
- **Sealed values carry a key id.** `SecretBox.seal` writes `v1.<key id>.<iv>.<ciphertext>`, AES-256-GCM with the value's context, such as `signing_key:<kid>`, as associated data, so a sealed value moved to another row fails to open. The key id is derived from the master secret, so a value sealed under another secret fails with a message that says the secret changed, rather than as tampering, and a future rotation of the master secret can tell old values from new ones.
- **Signing keys are RS256, generated by the instance** on first use and kept in `signing_keys` with the private half sealed. RS256 is the algorithm OpenID Connect requires every provider to support and every relying party to accept. Rejected: ES256 alone, which some relying parties still do not accept; and keys supplied by the operator, which is one more secret to generate, store and back up.
- **Rotation runs on a schedule the instances share.** An admin starts it, which adds a `next` key that is published in the JWKS at once. Every instance re-reads the keys each minute, and the first read a day after the key was added makes it `active` and retires the old one, which stays published for another day: the longest ID token lifetime the provider accepts, so every token the old key signed has expired when it leaves. Each step is one store write that several instances may race for; one wins and the others find it done. Rejected: a promotion the admin triggers by hand, which a forgotten second click leaves half done; and a fixed rotation interval, which nobody has asked for yet.
- **The setup token** is created while no owner and no unexpired token exist, stored as its digest, and lasts an hour. The Node.js server prints it at startup. Invariant 2 records why printing it is allowed.

## Dashboard

The admin dashboard is a separate single-page app, following the scope's lean: login and consent pages are server-rendered by `server`, with no JavaScript required, and the dashboard talks to the admin API. This is provisional, with the same open question as HTTP. How it is served (by `server` under a path, from Workers static assets) is decided with the admin API; until then it builds on its own.

The dashboard uses `@codenhub/styles` and `@codenhub/icons`. `@codenhub/components` is not on npm yet, and `@codenhub/router` is not ready for use here. Icons are generated by the icons package's PostCSS plugin into the bundled stylesheet, for the CSP reason `apps/dashboard/AGENTS.md` records.
