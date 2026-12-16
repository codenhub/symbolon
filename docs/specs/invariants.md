---
status: APPROVED
last_updated: 2026-12-15
scope: The security and design commitments every change to Symbolon keeps.
---

# Invariants

These hold in every release. Breaking one takes a strong, explained reason, recorded in this document in the same change, under [Recording decisions](../guidelines/documentation.md#recording-decisions). They are numbered so that code, tests and reviews can cite them: `invariant 5`, or `I5` in a test title.

0.1 is done only when every invariant holds and has a test. The "Enforced by" line under each one names what checks it today; "not yet" means the feature it governs does not exist yet, and the change that adds the feature adds the test.

## 1. The default is secure

A freshly deployed instance can't be claimed without the setup token, has no default credentials, uses closed or invite-only registration, and refuses to run on plain HTTP outside an explicit local-development mode.

Enforced by: `loadConfig` refuses an `http://` issuer unless `SYMBOLON_DEV_MODE=true` (`packages/core/src/config.test.ts`). A setup token exists only while no owner does, and lasts an hour (`packages/server/src/setup-token.test.ts`). The setup page creates the owner only with an unexpired token, spends the token only once every other field is right, and stops answering once an owner exists (`packages/server/src/pages/pages.test.ts`). Mail refuses a plain-text SMTP connection outside development mode, and `starttls` refuses a server that offers no TLS (`packages/server/src/admin/settings.test.ts`, `apps/node/tests/integration/smtp.test.ts`). Registration is closed on a new instance, and opens to sign-ups only with mail set up (`packages/server/src/pages/register.test.ts`). Credentials: not yet.

## 2. No secret is ever stored in plaintext

No secret is stored in plaintext, and none appears in logs, errors, audit entries, or API responses. This covers passwords, client secrets, tokens, codes, TOTP secrets, recovery codes, private keys, the setup token, and reset links. Tokens and secrets are stored hashed. Data that has to be recoverable, like TOTP secrets and signing keys, is encrypted with the master secret. Client secrets are shown exactly once.

Exception, permanent: the setup token is printed once, to the console of the instance that created it, as one line of text and never as a structured log entry. It is the only way the token reaches the operator of a fresh instance, who by definition has no account yet, and [the scope](../scope.md) requires it. Whoever reads that console already controls the instance. The token lasts an hour and stops working once an owner exists, so an old log holds nothing usable. Rejected: showing it on the setup page, which hands the instance to whoever visits it first.

Enforced by: configuration errors name variables, never values (`packages/core/src/config.test.ts`); an unexpected error becomes a 500 response with no detail, and is logged with its path but not its query (`packages/server/src/create-handler.test.ts`, `apps/node/tests/integration/serve.test.ts`); the logger redacts fields with secret-bearing names and credentials in URLs (`packages/core/src/logger.test.ts`). Private signing keys are sealed with AES-256-GCM under a key derived from the master secret (`packages/core/src/crypto.test.ts`, `packages/server/src/signing-keys.test.ts`), and the setup token is stored as its SHA-256 digest (`packages/server/src/setup-token.test.ts`). Passwords are stored as Argon2id hashes, the same on every runtime: a hash from Symbolon's earlier Node.js hasher still verifies, and one made on Node.js signs in through the Worker in workerd (`packages/server/src/passwords.test.ts`, `apps/workers/tests/integration/worker.test.ts`), and session tokens as their SHA-256 digests (`packages/server/src/pages/pages.test.ts`). Client secrets are stored as `hashClientSecret` digests and shown once, and password links are stored as SHA-256 digests (`packages/server/src/admin/admin.test.ts`). The app secret result links the browser history entry to a detail page that omits the secret (`packages/server/src/admin/records.test.ts`). TOTP secrets are sealed under the master secret for their user only, recovery codes are stored as HMAC digests keyed by the master secret and bound to their user, not as a plain digest, and shown once, and neither appears in the audit log (`packages/core/src/totp.test.ts`, `packages/server/src/pages/mfa.test.ts`, `packages/server/src/pages/account.test.ts`). The mail password or API key is sealed under the master secret and appears neither on the settings page nor in the audit log (`packages/server/src/admin/settings.test.ts`), a failed SMTP send names an error code, never the server's text (`apps/node/tests/integration/smtp.test.ts`), and password reset and email links are stored as SHA-256 digests (`packages/server/src/pages/mail.test.ts`), as are sign-up and invitation links (`packages/server/src/pages/register.test.ts`). No secret a journey makes, from the setup token to a session token, reaches the audit log or the log, or a response other than the one meant to show it (`packages/server/tests/security/secrets.test.ts`). Storage of the other secrets: not yet.

## 3. No user enumeration

Login, registration, and password reset respond the same whether or not an account exists, in both content and timing as far as practical.

Enforced by: a sign-in with a missing account gets the same status and page as a wrong password, after checking the password against a hash made by the same hasher, and says an account is disabled only to someone who gave its password (`packages/server/src/pages/pages.test.ts`). A password reset request gets the same status and page for an active, a disabled and a missing account, and looks the account up and sends only after the response; a new email address another account has gets the same page as a free one, and no email (`packages/server/src/pages/mail.test.ts`). Signing up, and inviting from the account page, get the same answer whether or not the address has an account, and the lookup happens after the response (`packages/server/src/pages/register.test.ts`). Too many wrong passwords for an address with no account are refused with the same page as for one with an account, and a reset, sign-up or address change refused for too many emails reads the same as one sent (`packages/server/src/pages/limits.test.ts`).

## 4. Every input is untrusted

Validate all request input (forms, query strings, JSON, headers) with `@codenhub/validation` at the boundary. Every input has a bounded size.

Enforced by: the environment is validated by `loadConfig` (`packages/core/src/config.test.ts`) and, for the Node.js server's own variables, by `loadNodeConfig` (`apps/node/src/node-config.test.ts`). Request bodies are read with a byte limit by `readBody` (`packages/server/src/read-body.test.ts`), and request URLs are rebuilt on the issuer's origin by `issuerUrl` (`packages/server/src/request-url.test.ts`, `apps/node/tests/integration/serve.test.ts`). Forms are read only as `application/x-www-form-urlencoded`, up to 16 KiB, except the logo upload, the one route that also takes `multipart/form-data`, up to 116 KiB, and checks the image's type from its bytes (`packages/server/src/admin/branding.test.ts`); every field is validated and bounded with `@codenhub/validation` (`packages/server/src/pages/pages.test.ts`); instance and account appearance forms reject unknown choices (`packages/server/src/admin/settings.test.ts`, `packages/server/src/pages/account.test.ts`); cookies are bounded and validated before use (`packages/server/src/web/cookies.test.ts`), as are `Accept-Language` (`packages/server/src/i18n/i18n.test.ts`) and the address `X-Forwarded-For` names (`apps/node/tests/integration/serve.test.ts`).

## 5. Web hygiene on every HTML response

- a strict Content Security Policy (no inline scripts without nonces)
- `frame-ancestors 'none'`, which also covers clickjacking on login and consent
- `Referrer-Policy`, `X-Content-Type-Options`, and HSTS when on HTTPS
- CSRF protection on every state change
- `Cache-Control: no-store` on authenticated pages

Enforced by: `withSecurityHeaders` puts the CSP, `frame-ancestors`, `Referrer-Policy`, `X-Content-Type-Options` and, over HTTPS, HSTS on every response, not only HTML ones, on every route (`packages/server/tests/security/routes.test.ts`, `packages/server/src/create-handler.test.ts`, in workerd by `apps/workers/tests/integration/worker.test.ts`, and in three browsers by `tests/e2e/specs/health.spec.ts`). Every `POST` route checks a CSRF token bound to the browser and the session, the session of the account the page acts as when a browser holds several, so a form made for one account is refused for another (`packages/server/src/accounts.test.ts`), and refuses requests the browser marks as cross-site, except `/authorize` and `/logout`, which only repeat another site's `POST` as a `GET` (`packages/server/tests/security/routes.test.ts`, `packages/server/src/routes.test.ts`, `packages/server/src/pages/pages.test.ts`, `packages/server/src/oidc/oidc.test.ts`), and accepts the `Origin: null` a browser sends for its own form under `no-referrer` (in Chromium and Firefox by `tests/e2e/specs/forms.spec.ts`; WebKit sends no `Secure` cookie to the suite's `http://localhost`); a sign-in flow is bound to the browser that started it, and widens `form-action` only to the app's own origin, or leaves it out when a CSP source cannot hold that origin, such as an IPv6 address (`packages/server/src/oidc/oidc.test.ts`, `packages/server/src/security-headers.test.ts`); every page is `no-store` (`packages/server/src/pages/pages.test.ts`). Opening a password reset, email confirmation or invitation link checks it without spending it. Only a form submission can spend it (`packages/server/src/pages/mail.test.ts`, `packages/server/src/pages/register.test.ts`). Opening an app secret or consent confirmation page leaves the record in place until its form is submitted (`packages/server/src/admin/admin.test.ts`).

## 6. Every authorization check is server-side

The dashboard hides what a user can't do, but the server enforces it. Every admin route declares the permission it needs, and a test proves that every route has one.

Enforced by: `createHandler` checks each route's declared access before the route runs: every route that needs a session sends someone signed out to sign in, and every route that needs a permission refuses a user without it (`packages/server/tests/security/routes.test.ts`). `packages/server/src/routes.test.ts` fails when a route under `/admin` declares no permission, or when a route other than the provider's own endpoints reads no cookie. An app's access rules are checked at each sign-in and refresh (`packages/server/src/oidc/oidc.test.ts`). A user without the permission is refused, and no one grants a role, or acts on a user holding one, beyond their own permissions, or, unless an owner, changes their own roles or renames a role they hold (`packages/server/src/admin/admin.test.ts`). Every route under `/admin` also needs a sign-in from the last hour (`packages/server/src/routes.test.ts`, `packages/server/src/admin/admin.test.ts`).

## 7. Audit everything security-relevant

Writing the audit entry is part of the action, not a best-effort side effect.

Enforced by: the store writes each entry in the same transaction as its change, and a refused change leaves no entry (Symbolon's store suite, on every adapter). Consents record an entry with the consent (`packages/server/src/oidc/oidc.test.ts`). A grant the provider revokes on its own, for a replayed code or refresh token, is recorded by the store with the revocation, once; the entry that says why follows it, from `onDiagnostic`, the one entry not written with its change (Symbolon's store suite, `packages/server/src/oidc/oidc.test.ts`). Consuming a one-time token records its entry only when it consumes one, so revoking an invitation is recorded with it, and removing a client secret, a consent, an authenticator, a session or a retired signing key records one only when there is one to remove, so removing it twice records it once (Symbolon's store suite). Dashboard changes to users, roles, apps, secrets, consents, keys and settings pass their entry to the store call that makes them (`packages/server/src/admin/admin.test.ts`). Setting up, turning off or resetting an authenticator, replacing recovery codes and spending one, and each wrong code are recorded; so are the account page's changes to the profile, the password, sessions and consents, each with its change (`packages/server/src/pages/mfa.test.ts`, `packages/server/src/pages/account.test.ts`). Changing instance appearance and saving personal appearance preferences both write their audit entry with the change (`packages/server/src/admin/settings.test.ts`, `packages/server/src/pages/account.test.ts`). Changing the mail settings records the provider only, and asking for a password reset, setting the password from its link, asking for a new email address, changing it and confirming it are recorded, naming no address (`packages/server/src/admin/settings.test.ts`, `packages/server/src/pages/mail.test.ts`). So are the registration mode, sending an invitation, with its inviter and roles, revoking it, and creating an account from a link (`packages/server/src/pages/register.test.ts`). Reaching a brute-force or email limit is recorded once per window, with the limit's name (`packages/server/src/pages/limits.test.ts`). Deleting one's own account is recorded with the deletion, and a wrong password typed for it as a failed sign-in (`packages/server/src/pages/account-data.test.ts`). The other actions: not yet, until the routes that perform them exist.

## 8. Atomicity where the protocol needs it

Every store adapter passes `@codenhub/oidc`'s `storeConformanceCases` and Symbolon's own store conformance suite, on every supported database, in CI.

Enforced by: both suites run against SQLite, D1 in workerd, and PostgreSQL in CI (`packages/store-*/tests/integration/conformance.test.ts`). Symbolon's suite covers its own single-use and concurrent writes, such as one-time tokens, TOTP steps and rate-limit counters. Of `@codenhub/oidc`'s cases, those about `findClient` do not run against the store, because Symbolon builds clients from apps in the server; `packages/server/src/oidc/oidc.test.ts` covers that mapping.

## 9. One core, many runtimes

No runtime-specific API (`node:*`, Workers bindings) in `packages/core` or the shared store interfaces. Runtime differences live only in adapters.

Enforced by: the source of every runtime-agnostic package (`core`, `server`, `store`, `store-d1`) and of `apps/workers` is type-checked against `tsconfig.runtime-agnostic.json`, which loads no Node.js or Workers types, so `import "node:fs"` there fails `pnpm typecheck`. [The architecture](../architecture.md#runtime-boundary) lists which packages are on which side.

## 10. Data belongs to the user

Users can see what each app can access, revoke it, export their account, and delete their account. Deletion is complete.

Enforced by: the account page lists the connected apps, and removing one revokes its tokens (`packages/server/src/pages/account.test.ts`). The export holds the account's data, including its appearance preferences, and no secret, and deleting the account signs out and leaves no user (`packages/server/src/pages/account-data.test.ts`). Deleting a user removes everything tied to them and revokes their tokens, and clears the addresses that may be theirs from the audit entries about them, in one write (Symbolon's store suite, on every adapter).

## 11. Free forever

No feature flags tied to licensing, no telemetry by default, and no calls to external services the operator didn't configure. That includes the breached-password check, which is opt-in if it exists at all.

Enforced by: review. The development toolchain is held to the same rule where it can be: CI turns off wrangler's telemetry.
