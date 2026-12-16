---
status: DRAFT
last_updated: 2026-12-16
scope: The product scope of Symbolon 0.1 and what comes after it.
---

# Symbolon: application scope

> **How to read this document.** This is a starting point from a brainstorming session, not a final spec. Section 5 points to the **invariants**: security and design commitments that should hold unless there's a strong, explained reason to break them. Everything else is a **proposal**, including the repo layout, the stack, the feature cuts and the open questions. If you find a better structure, better behavior, or a better-established practice, propose it and explain why. The goal is the best possible product, not faithfulness to this document.

---

## 1. What Symbolon is

Symbolon is a **self-hosted, 100% free and open-source identity provider**. You deploy it and get:

- **An admin dashboard** to manage administrators, users, roles, and registered apps.
- **One account per person.** External apps add a "Sign in with <instance>" button and send users to Symbolon to authenticate, using OpenID Connect.
- **Later: a user-owned data store.** This is the differentiator. Apps attach data to the user's _account_, not to themselves. The user owns the data, and each app gets scoped read and/or write access to it. It is **out of scope for 0.1**, but 0.1 must not make it hard to add (see section 4).

There will never be a paid tier, a hosted SaaS, or an "enterprise edition". Every feature is in the open-source build.

### Building blocks

- **`@codenhub/jwt`** (0.1.0): JWS/JWK on Web Crypto.
- **`@codenhub/oidc`** (0.3.0): OIDC client and provider. Symbolon is its first real consumer, so **expect to change `oidc`'s API**. When Symbolon needs something `oidc` lacks or gets wrong, fix it upstream in `codenhub` rather than working around it in Symbolon.
- **Other `@codenhub/*` packages** where they fit: `validation`, `error`, `i18n`, and the UI packages (`components`, `router`, `styles`, `ui-kit`, `toaster`, `theme`). Symbolon should be a good showcase for them.

---

## 2. Repository and runtime

### A separate repo, as a workspace

Symbolon lives in its own repo (`symbolon`), not inside `codenhub`. It has its own release cadence, Docker images, deploy templates, and product issues. Follow `codenhub`'s tooling conventions where it makes sense (pnpm workspace, oxlint/oxfmt, the docs style, an `AGENTS.md`), so moving between the two repos feels familiar.

A proposed layout (change it freely). [The architecture](architecture.md) records the layout the repository adopted and why it differs from this one:

```
symbolon/
  apps/
    server/        # the identity provider: OIDC endpoints, login/consent pages, admin API
    dashboard/     # admin + account SPA (or folded into server; see open questions)
  packages/
    core/          # domain logic: users, roles, apps, sessions, policy, audit; runtime-agnostic
    store/         # storage interfaces + migrations + conformance tests
    store-sqlite/  # node:sqlite (Docker default)
    store-postgres/
    store-d1/      # Cloudflare D1
    runtime-node/  # Node entrypoint, HTTP adapter, mail/SMTP, rate-limit backing
    runtime-workers/ # Workers entrypoint, bindings, Durable Objects if needed
  docker/          # Dockerfile, compose examples
  deploy/          # wrangler template, docs for other targets
```

### Runtime-agnostic core, thin runtime adapters

- **Core logic** only uses Fetch-API `Request`/`Response`, Web Crypto, and injected interfaces: store, mail, clock, rate limiter, key material. The same core runs on both targets.
- **Two first-class targets for 0.1**:
  - **Docker / Node 26+**: a single container image, SQLite by default (`node:sqlite`, no native dependency) on a mounted volume, Postgres optional.
  - **Cloudflare Workers**: D1 for storage. Use Durable Objects only where D1 can't give the needed atomicity or rate-limit semantics.
- Other runtimes (Deno, Bun, other edge platforms) should be possible with a new adapter. They don't need to ship in 0.1.

### Dependencies

- Core packages depend only on `@codenhub/*` packages.
- Adapters may use the minimum unavoidable third-party dependency, such as a Postgres driver. Isolate each one in its adapter and justify it.
- An HTTP framework (Hono or similar) is an open question. The package APIs are already Fetch-based, so a small internal router may be enough. Decide deliberately rather than by default.

---

## 3. Scope for 0.1

### Instance setup

- **First run:** generate signing keys and print a **one-time setup token** to the logs/stdout. The setup page creating the first admin requires that token. **An unauthenticated "first visitor becomes admin" page is never acceptable**, because an exposed fresh instance must not be claimable by anyone.
- **Configuration:** a small set of environment variables for things needed before the database exists: the public URL/issuer, the database location, and a master secret. Everything else lives in the database and is editable from the dashboard.
- **The master secret** (for example `SYMBOLON_SECRET`) encrypts sensitive data at rest: private signing keys, TOTP secrets, and anything else that would be dangerous in a leaked database. Document what happens when it's lost or rotated.

### Accounts and authentication

- **Users:** email (unique, normalized via `@codenhub/validation`), display name, status (active, disabled, pending), and timestamps.
- **Registration modes**, set by an admin: **closed** (admins create users), **invite-only**, or **open**. Default to closed or invite-only.
- **Passwords:**
  - Hash with a memory-hard KDF where the runtime allows. See the open question on Argon2id vs PBKDF2 under Workers' CPU limits.
  - Store the algorithm and its parameters with each hash so you can upgrade transparently on login.
  - Set a minimum length, and optionally check against a breached-password list (an open question for privacy and dependencies). Not in 0.2: an online check, such as Have I Been Pwned's, sends part of each password's hash to a service the operator would have to opt into, and passkeys leave less resting on the password.
- **MFA:** TOTP with recovery codes in 0.1. Admins can require MFA per role or instance-wide.
- **Passkeys (WebAuthn):** right after 0.1, following [several accounts in one browser](#several-accounts-in-one-browser) (see [the open questions](#6-open-questions)), as [passkeys](#passkeys) describes. Design the authentication flow so additional factors and passwordless login slot in.
- **Email flows** (verification, password reset, invites) go through a pluggable mail transport: SMTP on Node, and an HTTP mail API on Workers. Without mail configured, the instance still works: admins can set up users and generate reset links manually.
- **Brute-force protection:** rate limits per account and per IP on login, MFA, reset, and the token endpoint, plus progressive delays. Any lockout must not let attackers lock out arbitrary users permanently.

### Sessions

- Server-side sessions behind an opaque cookie: `HttpOnly`, `Secure`, `SameSite=Lax` or stricter, using the `__Host-` prefix.
- **CSRF protection** on every state-changing form and API call.
- Users can see their sessions and revoke them; admins can revoke any user's sessions.
- Session lifetime: idle timeout plus an absolute timeout, both set per instance, and re-authentication for sensitive actions.

### Roles and permissions

- **The dashboard permission model:** RBAC with a fixed set of built-in permissions, such as `users:read`, `users:write`, `apps:write`, `roles:write`, and `audit:read`. Built-in `owner`/`admin` roles plus custom roles. At least one owner must always exist.
- **App access control:** an app can be open to all users, or restricted to specific roles or users.
- **Roles in tokens:** decide whether and how roles appear as claims, for example a `roles` claim only when the app requests a specific scope. Never leak a user's full role list to apps by default.

### Apps (OIDC clients)

From the dashboard, admins can:

- Register an app with a name, redirect URIs, client type (confidential or public), auth method, allowed scopes, and token lifetimes.
- **Generate client secrets.** A secret is shown exactly once and stored hashed. Admins can rotate and revoke secrets.
- Enable or disable an app.
- See which users have authorized an app, and revoke them.

**Consent:**

- The consent screen lists the requested scopes in plain language.
- The user's decision is remembered per user and app.
- Admins can mark first-party apps as pre-consented.
- Users can review and revoke their connected apps from their account page.

### OIDC

- Discovery, JWKS, authorization, token, and userinfo, all through `@codenhub/oidc/provider` with Symbolon's store adapters.
- **Signing key rotation:** a new key is published in JWKS before it starts signing, and old keys stay published until the tokens they signed have expired. Admins trigger rotation from the dashboard; scheduled rotation is a candidate.
- **Logout:** RP-initiated logout and back-channel logout, both through `@codenhub/oidc/provider`. The provider keeps no sessions, so Symbolon tracks which clients each session signed in to and sends their back-channel logout requests.
- **The OpenID conformance suite** (Basic OP and Config OP plans) runs against a deployed Symbolon instance.

### User-facing pages

- Login, MFA, consent, logout, password reset, email verification, and invite acceptance.
- **Account page:** profile, [appearance preferences](guides/operator.md#appearance), password, MFA and recovery codes, active sessions, connected apps, and downloading the account's data or deleting it.
- **Instance branding:** name, logo, and an accent color on the login and consent pages. Full theming is out of scope.
- **i18n** via `@codenhub/i18n`, with English and Brazilian Portuguese at launch.

### Admin dashboard

- Users: list, search, create, invite, disable, delete, reset MFA, revoke sessions.
- Roles: create and edit custom roles and assign them.
- Apps: as above.
- Instance settings: registration mode, MFA policy, branding, [default appearance](guides/operator.md#appearance), mail transport, session lifetimes.
- Signing keys: list and rotate.
- **Audit log:** every security-relevant event (logins, failures, MFA changes, admin actions, app and secret changes, key rotation), with who, what, when and from where. It's append-only from the app's point of view, except that deleting a user clears the IP addresses that may be theirs, and readable in the dashboard.

### Distribution

- **A Docker image** (`symbolon`): multi-arch, a small base, runs as non-root, has a health check, and keeps data on a volume. Provide a compose example with SQLite and one with Postgres.
- **A Workers template**: a `wrangler` config, D1 migrations, and a short deploy guide.
- **Database migrations:** versioned, run automatically on startup (with an opt-out), and identical in meaning across SQLite, Postgres, and D1.
- **Backups:** document how to back up each store, and what the master secret means for restoring.

### Out of scope for 0.1

- **The user-owned data store** (the differentiator). It comes after several accounts in one browser and passkeys, as [the roadmap](roadmap.md) orders them; see section 4.
- SAML.
- Social or upstream login (federating to Google or GitHub). It's a likely candidate later, and `oidc/client` already makes it feasible.
- LDAP and SCIM.
- Organizations, tenants, and multi-tenancy.
- Dynamic client registration, PAR, DPoP, and device flow. These are tracked in `oidc`.
- Webhooks.
- A public admin API with API keys. Build the dashboard's API as if it will become public, but don't promise stability.
- An app logo on the consent page. Nobody has asked for it, and the instance logo already brands every page.

---

## 4. Leaving room for user-owned data

0.1 doesn't build it, but it must not paint the project into a corner. Concretely:

- **The scope model** must support app-defined, namespaced scopes beyond `openid profile email`, for example `data:<namespace>:read` and `data:<namespace>:write`. The consent screen and the stored consent records must handle them without a schema rewrite.
- **Access tokens** must carry enough information for a future resource API to authorize requests: subject, client, scopes, and audience. Whether that means opaque tokens plus introspection or RFC 9068 JWTs is a decision for later, but don't foreclose either.
- **Storage:** user data will be keyed to the user, not the app. Keep the user ID stable and keep the user table free of app-specific columns.
- **Account deletion and export** must cover everything tied to a user, including future data. Design deletion as a single, exhaustive operation from the start.
- **Pairwise subject identifiers** (a different `sub` for each app) fit the privacy story. Leave room for them even if 0.1 uses public `sub`s. They are settled with the data store's design, for 0.3, since both decide what apps can link between each other.

---

## 5. Invariants

The invariants moved to [the invariants specification](specs/invariants.md), which owns them, numbered as they were here. They are binding; the rest of this document is a proposal.

---

## 6. Open questions

- **Password hashing on Workers.** Argon2id through WASM is the right algorithm, but Workers' CPU-time limits may make sane parameters impractical. PBKDF2-SHA256 through Web Crypto works everywhere but isn't memory-hard. Options:
  - Argon2id on Node, PBKDF2 with high iterations on Workers, with the stored parameters allowing migration later.
  - Argon2id with tuned parameters on both, measured on real Workers plans.

  Measure before deciding. Decided: Argon2id on both, through `@codenhub/crypto`, which gives the same hashes on each, with a paid plan on Workers ([architecture](architecture.md#users-and-sessions)).

- **The dashboard as an SPA or server-rendered.** The login and consent pages should probably be server-rendered: minimal, no JS required, strict CSP, and nothing to compromise between the user and their password. The admin dashboard could be an SPA built with codenhub's UI packages, talking to the admin API. Is that split right, or is everything server-rendered simpler? Decided: every page is server-rendered ([architecture](architecture.md#pages)).
- **An HTTP framework or an internal router?** See section 2. Decided: an internal router ([architecture](architecture.md#http)).
- **Rate limiting backing store** per runtime: an in-process limiter is fine for a single Node container, the database for multiple containers, and a Durable Object or D1 on Workers. What's the minimum honest implementation for 0.1? Decided: the database on every runtime ([architecture](architecture.md#brute-force-limits)).
- **Multiple Node instances.** Is horizontal scaling a 0.1 goal, or is "one container, scale up" acceptable at first? This affects sessions, rate limits, and caches. Sessions and rate limits live in the database, so instances share them, and the one cache, the signing keys, is at most a minute stale ([architecture](architecture.md#several-instances)). Decided: several instances are supported with PostgreSQL ([operator guide](guides/operator.md#several-containers)).
- **Roles in tokens:** the claim format, and whether apps can define their own app-scoped roles. Decided for the claim: the `roles` scope releases a `roles` claim, the names of the user's roles, to the apps an admin lets request it ([architecture](architecture.md#openid-connect)). App-scoped roles are still open, and not planned for 0.2: nobody has asked for them, and an admin already chooses which apps may request the `roles` claim.
- **Passkeys in 0.1** or right after? Decided: right after. 0.1 already protects accounts with a password plus an authenticator app and recovery codes, which admins can require. Passkeys add their own enrollment, sign-in, recovery and dashboard pages on both runtimes, so they would hold up a release that is otherwise complete. Rejected: passkeys in 0.1, which delays it for a second strong factor when one already exists. Several accounts in one browser come before them: a passkey sign-in starts a session, and several accounts change how a browser holds its sessions, so passkeys built first would be reworked. Rejected: passkeys first, which builds their sign-in on one session per browser and has to be reworked when that changes.
- **Access token format** for the future data API. See section 4.
- **Name collisions.** Check `symbolon` on npm, Docker Hub, and GitHub before settling on package scopes and the image name. Decided: the npm scope `@symbolon` and the package `symbolon` are reserved for the project, the repository is `codenhub/symbolon`, and the image is published as `ghcr.io/codenhub/symbolon`, next to the code it is built from. On Docker Hub and as a GitHub account, `symbolon` belongs to unrelated users, so neither carries the project's name; `codenhub/symbolon` is free on Docker Hub if a mirror is ever wanted.

---

## 7. Testing and acceptance

- **Unit and integration tests** for `core`, against the in-memory store and against every real store adapter.
- **Store conformance.** `@codenhub/oidc/testing`'s `storeConformanceCases`, plus Symbolon's own suite, run against SQLite, Postgres, and D1 (through Miniflare) in CI.
- **End-to-end browser tests** with Playwright:
  - setup → create an admin → register an app → a user logs in through a real OIDC client (`@codenhub/oidc/client` and panva's `openid-client`) → consent → logout
  - MFA enrollment and login
  - password reset
  - session revocation
  - a non-admin cannot reach admin routes
- **A security suite**, in the spirit of the codenhub packages' hostile-input suites:
  - setup without the token
  - user enumeration timing and response checks
  - CSRF on every state-changing route
  - a permission check on every admin route
  - brute-force limits
  - secrets absent from logs, errors, and audit entries
  - clickjacking headers
  - CSP present on every HTML response
- **The OpenID conformance suite** (Basic OP and Config OP) against a running instance, documented so anyone can reproduce it.
- **Both runtimes in CI**: the Docker image builds and passes a smoke test, and the Workers build runs the integration suite in workerd.
- **Docs:** an operator guide (deploy with Docker, deploy on Workers, configuration, backups, upgrades, key rotation), an integration guide for app developers (with `@codenhub/oidc/client` and with any standard OIDC library), and a security policy.

**0.0.1 is done when:**

- A fresh Docker container can be set up with the setup token.
- An admin can register an app.
- A user can sign in to that app through OIDC and sign out, end to end in a browser test.
- The Workers build passes the same flow.

**0.1 is done when:**

- Everything in section 3 works.
- Every invariant holds and has a test.
- The OpenID conformance Basic and Config OP plans pass against a deployed instance, except `oidcc-ensure-request-without-nonce-succeeds-for-code-flow`, which fails by decision: Symbolon refuses a code request with neither PKCE nor a `nonce` (see [PKCE and the nonce](guides/integration.md#pkce-and-the-nonce)). PKCE stops a stolen code from being redeemed by anyone but the browser that asked for it, and a `nonce` lets the app notice an injected code when it checks the ID token; without either, an app can be made to sign someone in with a code stolen from another sign-in. That leaves Symbolon without formal Basic OP certification. Rejected: accepting such a request from an app with a client secret, which passes the test but leaves that app's users protected only by its own `state` check, and needs an option in `@codenhub/oidc`.
- The operator and integration guides are written.

---

## 8. After 0.1

[The roadmap](roadmap.md) gives the order. This section holds what each item after 0.1 contains, as section 3 does for 0.1, and is a proposal until the work is built and [the architecture](architecture.md) records it.

### Several accounts in one browser

Built for 0.2; [the architecture](architecture.md#several-accounts) records how.

Someone with a personal and a work account on one instance, or an admin who keeps a separate account for the dashboard, signs in to both in the same browser and picks one each time an app sends them to sign in, as on Google or GitHub. In 0.1 a browser held one session, and signing in as the other account ended the first one's session and signed it out of every app it used, so switching meant signing out and in again each time.

- **One account per sign-in.** An app's sign-in request ends with one account, since an ID token names one user. An app that wants two accounts sends two requests.
- **Sessions.** Each account signed in keeps its own session, as today: its own row, `sid`, lifetimes, recent sign-in and sign-out. The session cookie holds the tokens of every account signed in, in the order they signed in, up to a limit an admin with `settings:write` sets on the settings page, next to the session lifetimes: 10 by default, from 1 to 20. A limit of 1 keeps one account per browser, as in 0.1, for an instance that wants it. Signing in past the limit is refused with a page asking to sign out of one first. A lower limit applies at the next sign-in: a browser already past it keeps its accounts until they sign out, as a new second-factor requirement leaves open sessions alone. Twenty tokens keep the cookie well under the 4 KB browsers allow. Signing in again to an account already in the list renews its session, as today. "Use another account" adds a session and ends none. Rejected: one cookie per account, which multiplies the `__Host-` cookies every request carries. Rejected: dropping the least recently used account at the cap, which signs someone out of their apps without asking.
- **Choosing an account for an app.** When two or more accounts are signed in, `/authorize/continue` shows a chooser listing them, with "Use another account", which leads to the login page. It skips the chooser when the app names the user: an `id_token_hint` or a `login_hint` matching one of the accounts picks it, and one matching none asks for a sign-in as that user. `prompt=select_account` shows the chooser whatever the hints, even with one account, since the app asked for the user to choose. Under `prompt=none`, two or more accounts and no hint end the flow with `account_selection_required`, and a hint matching none of the accounts ends it with `login_required`. The flow records the session chosen, and every later step, the access rules, consent, `prompt=login` and `max_age`, applies to that account. Rejected: using the last account used unless the app sends `prompt=select_account`, which lets someone land in an app as the wrong person without noticing, since few apps send it.
- **The account page and the dashboard.** A page acts as one account, named by its position in the cookie's list in the path: `/u/1/` for the second, and no prefix for the first, so every link from 0.1 keeps working. The header shows the account the page acts as and a switcher: it lists every account signed in, each linking to the same page as that account, and ends on "Use another account", which signs in one more. The position, not a stored "current account", picks it, so two tabs can show two accounts at once. A position names another account after one before it signs out, so the CSRF token of a form stays bound to the session it was made for, as it is today, and a form from a tab opened before the change is refused rather than applied to the other account. Rejected: a current account kept in the cookie, which switches every open tab at once, so an admin acts as the wrong account in a tab opened earlier.
- **Signing out.** The header's sign-out ends the account the page acts as and keeps the others; the switcher also signs out of all of them. RP-initiated logout with an `id_token_hint` naming a user and session signed in in this browser ends that session at once, as today. Without one, or with one naming a session this browser does not hold, the page that asks first signs out of every account, and says so, so an ID token alone cannot end a session from another browser. Each ended session tells its apps, as today.
- **The remembered browser.** The device cookie that exempts a browser from the per-address sign-in limit holds one address today, so two accounts used in turn would each drop the other's exemption. It holds one entry per account signed in with, up to the same limit.
- **What stays.** One account per person, the session lifetimes and limits, a second factor per account, and every invariant. The account page's list of sessions shows the user's own sessions only, never the other accounts in the browser.

### Passkeys

Planned for 0.2, after [several accounts in one browser](#several-accounts-in-one-browser).

Someone signs in to the instance from their phone, laptop, or a security key by unlocking it with a fingerprint, a face, or the device's PIN, without typing a password or a code. In 0.1 every sign-in takes the password, and the code from an authenticator app when the user has one.

- **What a passkey is here.** A WebAuthn credential for the instance's host, which the device keeps and the browser offers: discoverable, so it names its account and the user types no address, and checked by the device itself, so it proves both something the user has and something they are or know. Symbolon asks for no attestation and accepts any authenticator, synced passkeys included. A user has up to 20, each named, by default after the browser and the date, renamed on the account page. Rejected: attestation, which needs a list of trusted authenticator makers to keep current, and rejects the synced passkeys most people have, for an assurance an instance of this kind has not asked for.
- **Signing in.** The login page offers "Sign in with a passkey", and the browser's autofill on the address field lists the passkeys it holds for the instance. Either signs in at once, as both factors: the session's `amr`, which the ID token reports, is `pop user mfa`. A second-factor requirement is met by it, and so is a recent sign-in the dashboard or the account page asks for. Everything after the sign-in works as for a password: [several accounts](#several-accounts-in-one-browser) adds the account to the browser's list, an authorization flow whose hint names another user refuses it, and a disabled user is refused. Rejected: a passkey only in place of the code, after the password, which keeps the password every sign-in and gives none of what passkeys are wanted for.
- **The password stays.** Every account keeps its password, and every way to recover one works as in 0.1. A user signs in with the password, and a code or a passkey where a second factor is needed, when the device with the passkey is not at hand. A lost passkey is removed from the account page; resetting the password removes none. Rejected for 0.2: accounts without a password, which need a sign-up, a recovery and a deletion that take no password, roughly as much work again, for something nobody has asked for.
- **A second factor.** After the password, a user with both a passkey and an authenticator chooses either; with a passkey only, the passkey is the second step. A user required to have a second factor sets up an authenticator or a passkey before the session starts, and cannot remove the last one they have. An admin with `users:write` who may change the user sees their passkeys on the user's page, with when each was added and last used, and removes them, as they remove an authenticator.
- **Adding and removing.** The account page lists the passkeys with when each was added and last used, adds one, and renames or removes one; adding and removing need a recent sign-in. A passkey being added belongs to the browser that started it, as an authenticator does. Removing a passkey ends no session: the list of sessions does that, for a lost device. Each change is audited, as are sign-ins with a passkey.
- **Failures.** A passkey cannot be guessed, but a failed check counts against the per-address sign-in limit and is audited. None counts against the account, so no one can lock a user out by sending bad answers for their passkeys. A passkey whose signature counter goes back, which means a copied security key, is refused and audited; synced passkeys keep the counter at zero and are not checked.
- **Without JavaScript.** WebAuthn is a browser API, so the passkey button, the autofill, and adding a passkey need the page's script, whose controls stay hidden without it, as its other enhancements' do. The password form works as before.
- **The verification code** belongs in a codenhub package (codenhub/codenhub#1090), as [the building blocks](#building-blocks) expect: reading the authenticator's data and checking its signatures with Web Crypto, ES256, EdDSA and RS256, the same on Node.js and Workers. Rejected: a WebAuthn library from outside codenhub, and the code written in Symbolon, which leaves signature checks for an identity provider outside the packages built and tested for them.
- **What stays.** One account per person, the password and its recovery, the authenticator app and recovery codes, the session lifetimes and limits, and every invariant. The account export lists the passkeys' names and dates, never their keys, and deleting the account removes them.
