---
status: IMPLEMENTED
last_updated: 2026-11-30
scope: Workspace layout, dependency direction, the runtime boundary, and the structural decisions behind them.
---

# Architecture

This document records how the repository is put together and why; [the scope](scope.md) is where the product requirements live. The code follows it.

## Layout

| Path                      | Package                    | Holds                                                                                                                      | Runs on          |
| ------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `packages/core`           | `@symbolon/core`           | Domain logic, the configuration, and the ports the runtimes implement (`Store`, `Logger`, later mail, clock, rate limits). | any              |
| `packages/server`         | `@symbolon/server`         | The HTTP surface as one Fetch handler: OIDC endpoints, every page (sign-in, account, admin dashboard), web hygiene.        | any              |
| `packages/store`          | `@symbolon/store`          | The migrations, the SQL store every adapter shares, and the store conformance suite (`@symbolon/store/testing`).           | any              |
| `packages/store-sqlite`   | `@symbolon/store-sqlite`   | The SQLite adapter on `node:sqlite`.                                                                                       | Node.js          |
| `packages/store-postgres` | `@symbolon/store-postgres` | The PostgreSQL adapter.                                                                                                    | Node.js          |
| `packages/store-d1`       | `@symbolon/store-d1`       | The Cloudflare D1 adapter.                                                                                                 | any (D1 binding) |
| `apps/node`               | `@symbolon/node`           | The Node.js entrypoint, the `node:http` bridge, and the Docker image.                                                      | Node.js          |
| `apps/workers`            | `@symbolon/workers`        | The Workers entrypoint and the wrangler template.                                                                          | Workers          |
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

Packages ship their TypeScript source (`"exports": { ".": "./src/index.ts" }`) and have no build step. The apps bundle: esbuild for `apps/node`, wrangler (esbuild) for `apps/workers`. Vitest and `tsc` read the source directly.

The one generated source is the stylesheet. `pnpm --filter @symbolon/server styles` runs the `@codenhub/styles` CLI over the classes `server/src/pages` uses, appends `server/styles/symbolon.css`, and writes the result to `server/src/web/styles.generated.ts` as a string, which is committed. The handler serves it at a path named after its digest, so it is cached for a year and both runtimes serve the same bytes without static-asset support. A test runs the script with `--check` and fails when the committed file is stale. Rejected: building the CSS in each app's bundle step, which would give each runtime its own way to ship a file and leave the tests without it.

Rejected: a `tsdown` build per package, as codenhub has. codenhub publishes its packages, so `dist/` is what consumers get; here nothing consumes a package's `dist/`, and a per-package build would only add a build-order dependency to every test run.

`apps/node` bundles into a single `dist/main.js`, so the Docker image holds that file and Node.js, and no `node_modules`.

## HTTP

There is no HTTP framework. `server` exposes `(request: Request, client?: { ip }) => Promise<Response>`, which the Worker calls with the address from `CF-Connecting-IP`, and `apps/node/src/serve.ts` bridges `node:http` to it.

Routes are one table, `server/src/routes.ts`, matched by `web/router.ts`. Each route names its method, its path (with `:name` segments) and its access: `public`, `signed-in`, a permission, or `client` for the endpoints the OpenID provider answers. `createHandler` does everything a route must not forget before the route runs: it finds the session, sends a signed-out visitor to `/login`, refuses a missing permission, reads and bounds a form body, and checks the CSRF token. A route only says what it needs, and `routes.test.ts` walks the table to prove every `/admin` route names a permission (invariant 6) and that only the two endpoints other sites post to by design skip CSRF. Rejected: Hono or a similar framework, as [the scope](scope.md#6-open-questions) asked to weigh. The OIDC endpoints are served by `@codenhub/oidc` and the pages need a few dozen routes, so a framework would add a dependency to every runtime for path matching that is forty lines here; and the checks above would be middleware that each route has to be registered behind, where the table makes skipping one visible in review and testable.

### Client address

Rate limits and the audit log need the client's address. On Node.js it is the socket's peer address unless `SYMBOLON_TRUSTED_PROXIES` says how many proxies stand in front, in which case it is the `X-Forwarded-For` entry that many hops from the right, the last one a trusted proxy appended; entries further left are whatever the client sent. On Workers it is `CF-Connecting-IP`, which Cloudflare sets. Rejected: trusting `X-Forwarded-For` by default, which lets any client choose the address it is limited and audited under.

Request URLs are built on the configured issuer's origin, never on the host a request arrived on, which the client controls: the `Host` header on Node.js, and on Workers any hostname routed to the Worker. `createHandler` rebuilds every request on the issuer's origin with `issuerUrl`, so both runtimes share the rule, a route never reads the URL a request arrived on, and the provider sees its endpoints at the URLs it publishes. `serve` also refuses absolute-form request targets, and appends the target to the origin rather than resolving it, so a `//host/path` target stays a path. The Worker's `wrangler.jsonc` turns off `workers.dev` and preview URLs, so the issuer's custom domain is the only host it answers on.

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

## Pages

Every page is server-rendered by `server`, the admin dashboard included, and works without JavaScript. Pages are written with the `html` tagged template in `web/html.ts`, which escapes every interpolated value unless it is already markup, and styled with `@codenhub/styles` classes. Text comes from `@codenhub/i18n` dictionaries in `server/src/i18n`, in the language the browser's `Accept-Language` prefers among those Symbolon has.

This reverses the earlier lean, from the scope, toward a single-page dashboard over an admin API. That lean weighed showcasing codenhub's UI packages, but not what a second front end costs here: the admin API would need its own CSRF and recent-authentication handling, the built assets would need serving on Node.js (whose image holds no `node_modules`) and as Workers static assets wrapped in the security headers, and every text would be translated in two places. The showcase is also not there yet: `@codenhub/components`, `ui-kit` and `app-shell` are not on npm, and `@codenhub/router` is at 0.0.2. One rendering path means one CSRF, session and i18n system, the same behavior on both runtimes, and a strict CSP with no script. A page may add a small script for progressive enhancement, served as a file under the CSP, never inline. The `apps/dashboard` package is gone; a JSON admin API, if one is wanted later, is a set of routes in the same table.

## Users and sessions

- **Passwords** are hashed by the hasher the app passes to `createHandler`, behind core's `PasswordHasher` port. The Node.js app uses Argon2id from `node:crypto` (19 MiB, two passes, one lane), the first configuration OWASP recommends; the Worker uses PBKDF2-HMAC-SHA256 from Web Crypto, since Web Crypto has no Argon2id and a WebAssembly build would be the third-party dependency core packages do not take. It asks for 600,000 iterations and keeps 100,000, the most Workers accepts, when refused. Every hash is a PHC string naming its algorithm and parameters, so either runtime checks the other's PBKDF2 hashes, and a sign-in whose hash is weaker than what the runtime makes now replaces it (`users.rehashPassword`, which writes only if the hash is unchanged, so it never overwrites a password changed meanwhile). An Argon2id hash cannot be checked on Workers: a database moved there from Node.js needs its users to reset their passwords. Passwords are NFKC-normalized and must have 12 to 256 characters.
- **Sessions** live in the database, so any number of Node.js instances share them. The cookie, `__Host-symbolon`, holds a random token and the table its SHA-256 digest. A session ends after 7 days without use or 30 days after sign-in, whichever comes first, and each sign-in changes its token, so a session token planted before it is worth nothing after ([OpenID Connect](#openid-connect) says when a sign-in keeps the session). Its last use is written at most every five minutes, so a page view does not cost a write.
- **CSRF.** Every `POST` carries a token in a form field: an HMAC, under a key derived from `SYMBOLON_SECRET`, of a random value in the `__Host-symbolon-csrf` cookie and the session's id. A token made before a sign-in or sign-out stops working after it, and one taken from another browser does not match that browser's cookie. Requests whose `Sec-Fetch-Site` or `Origin` says they come from another site are refused before the token is checked. Rejected: the token stored in the session row, which leaves the sign-in form, sent before any session exists, unprotected.

## OpenID Connect

- **The provider is `@codenhub/oidc`**, built in `server/src/oidc/provider.ts` over the store and the current signing keys, and rebuilt when the keys change. It answers discovery, JWKS, token, userinfo and revocation itself. Those routes have `client` access: their callers authenticate with a client secret or a bearer token, so `createHandler` reads no cookie, sets none, and hands over the request with its body unread. Each app becomes a client record in `toClientRecord`; a disabled app, or a confidential one without a secret, is no client at all, so it can neither start a sign-in, redeem a code, nor refresh. A refresh also checks again that the user is active and still allowed to use the app. Access tokens are opaque, so a revoked grant or a disabled user stops working at once. The `roles` scope releases a `roles` claim, the names of the user's roles, to the apps an admin lets request it.
- **Authorization is a flow.** `/authorize` validates the request with `beginAuthorization` and saves it in `flows` under the digest of a random id, bound to the digest of the browser's CSRF cookie, so a flow id that leaks, such as through a log of URLs, is worth nothing in another browser. The login and consent pages hand back to `/authorize/continue`, which takes the next step. It asks for a sign-in when there is no session, when `prompt=login` asks and no sign-in happened during the flow, or when the last one is older than `max_age`. It refuses when the app's `id_token_hint` names another user, or the app's access rules leave the user out. It asks for consent when the app is not first-party and the user has not granted every scope it requests, or when `prompt=consent` asks. Under `prompt=none` each of these ends the flow with its error instead. The grant carries the session's id, which apps see as `sid`. Rejected: keeping the flow in the session, which does not exist before the sign-in and is replaced when another user signs in.
- **Consent is remembered** per user and app, as every scope granted so far, so an app that asks for a new scope asks again. First-party apps, which an admin marks so, are not asked unless they send `prompt=consent`.
- **A sign-in by the user already signed in keeps the session.** It gets a new cookie value, so a value planted before it is still worth nothing, but keeps the session's id, so the apps that hold it as `sid` still get its logout. A sign-in as someone else ends the other user's session first, with its logout.
- **Forms that end at an app.** Browsers apply CSP `form-action` to the redirects that follow a form's submission, so the login, consent and sign-out confirmation pages of a flow add the origin of the app's redirect URI to `form-action`. Every other page keeps `'self'`.
- **Another site's `POST`.** Browsers send `SameSite=Lax` cookies with another site's `GET` navigation but not with its `POST`, so a `POST` to `/authorize` or `/logout` would look signed out. Both answer with a `303` to the `GET` of the same parameters, which carries the session. They are the only routes that skip the CSRF check, since they change nothing themselves.
- **Logout.** `/logout` is RP-initiated logout. With an `id_token_hint` of the current user and session it signs out at once; without one, any site could sign the user out, so a page asks first, and its form posts to `/signout`, the sign-out button's route, which checks the CSRF token. Ending a session tells each app that received tokens during it, through back-channel logout when the app registered a URI. The requests go out in parallel, each with a five-second timeout, and a failure is logged without stopping the sign-out. Rejected: front-channel logout, whose iframes `frame-ancestors 'none'` and third-party cookie blocking defeat.
- **The audit log** records consents, and replayed codes or refresh tokens, which mean one leaked; the provider revokes the grant when it sees one. The replay entry is the one written after its change rather than in the same transaction, since the provider makes that change in its own store call and reports it after. Sign-ins to apps are not recorded: the grant is the provider's write, so an entry could not be part of it.
