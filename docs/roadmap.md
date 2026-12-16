---
status: DRAFT
last_updated: 2026-12-14
scope: The order in which Symbolon is built, toward 0.0.1 and 0.1, and what comes right after.
---

# Roadmap

[The scope](scope.md) says what 0.1 contains and when each milestone is done. This document says the order, and what is already in place.

## In place

- The workspace, toolchain, hooks, CI and release workflow.
- Configuration from the environment, with the plain-HTTP refusal of invariant 1.
- The store port, migrations, and the SQLite, PostgreSQL and D1 adapters, each passing the store conformance suite in CI.
- One Fetch handler served by both runtimes, with the security headers of invariant 5 and a health check.
- The Docker image, smoke-tested in CI, and the Workers template, tested in workerd.
- RP-initiated and back-channel logout, which `@codenhub/oidc` 0.1.0 provides.
- The schema of 0.1 and the whole store, written once over a driver per database, with `OidcStore` passing `@codenhub/oidc/testing`'s conformance cases on each.
- The logger port, which redacts secret-bearing fields and URL credentials (invariant 2).
- Signing keys, encrypted at rest under the master secret, published in the JWKS and rotated from the dashboard.
- The setup token and the first owner; users, sessions and the server-rendered pages, with CSRF protection.
- The OIDC endpoints through `@codenhub/oidc/provider`, with consent, and apps and client secrets managed from the dashboard.
- MFA and recovery codes, roles and permissions, the audit log, the dashboard, email flows, brute-force limits, account export and deletion, branding, and English and Brazilian Portuguese.
- The security suite, and the operator and integration guides.
- The browser journeys in `tests/e2e`, on the Node.js build and the Worker: the owner sets up a fresh instance with the setup token, an admin registers an app, and a user signs in to it through OpenID Connect and out again, among the others [the tests specification](specs/tests.md#the-journeys) lists.

## Toward 0.0.1

Released as `v0.0.1` on 2026-12-08: the image `ghcr.io/codenhub/symbolon:0.0.1`. A fresh container is set up with the setup token, an admin registers an app, and a user signs in to it and out through OIDC, end to end in a browser, on both runtimes, as the journeys above prove.

## Toward 0.1

Released as `v0.1.0` on 2026-12-10: the image `ghcr.io/codenhub/symbolon:0.1.0`. Everything else in [section 3 of the scope](scope.md#3-scope-for-01) works, and the OpenID conformance plans ran against a deployed Worker on 2026-12-09, with the results [the conformance run](conformance.md#last-run) expects.

## After 0.1

In this order, as [the scope](scope.md) decides, in the [0.2 milestone](https://github.com/codenhub/symbolon/milestone/1):

1. **Several accounts in one browser** (#145), as [the scope](scope.md#several-accounts-in-one-browser) describes: signing in to more than one account and choosing one each time an app asks. Built; [the architecture](architecture.md#several-accounts) records it.
2. **Passkeys (WebAuthn)** (#146), as [the open questions](scope.md#6-open-questions) decide: their own enrollment, sign-in, recovery and dashboard pages on both runtimes.
3. **The user-owned data store** (#147), the data that travels with the user, left out of 0.1 per [what is out of scope](scope.md#out-of-scope-for-01). [Section 4 of the scope](scope.md#4-leaving-room-for-user-owned-data) lists what 0.1 already leaves room for, and its access token format is still [an open question](scope.md#6-open-questions).

## Decisions waiting on code

These open questions from the scope are decided when the code that needs them is written, and recorded in [the architecture](architecture.md):

- Whether 0.1 supports several Node.js instances: sessions, rate limits and every other request state are shared through the database, and the one cache, the signing keys, is at most a minute stale ([architecture](architecture.md#several-instances)). Decided: supported with PostgreSQL, as [the operator guide](guides/operator.md#several-containers) says.

Decided so far, in the architecture: [the internal router](architecture.md#http), [every page server-rendered](architecture.md#pages), and [password hashing](architecture.md#users-and-sessions), and [rate limits in the database](architecture.md#brute-force-limits). Its CPU time on Workers was measured by `@codenhub/crypto` on a deployed Worker, and on Symbolon's own Worker on a paid plan during [the conformance run](conformance.md#last-run), as [the architecture](architecture.md#users-and-sessions) records.
