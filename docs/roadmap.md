---
status: DRAFT
last_updated: 2026-12-16
scope: The order in which Symbolon is built, toward 0.0.1, 0.1, 0.2 and 0.3.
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
- The decisions the scope left to the code, recorded in the architecture: [the internal router](architecture.md#http), [every page server-rendered](architecture.md#pages), [password hashing](architecture.md#users-and-sessions), whose CPU time on Workers was measured during [the conformance run](conformance.md#last-run), [rate limits in the database](architecture.md#brute-force-limits), and [several instances](architecture.md#several-instances), supported with PostgreSQL as [the operator guide](guides/operator.md#several-containers) says.
- Several accounts in one browser, each picked by its path, with a chooser when an app asks; [the architecture](architecture.md#several-accounts) records how.
- The browser journeys in `tests/e2e`, on the Node.js build and the Worker: the owner sets up a fresh instance with the setup token, an admin registers an app, and a user signs in to it through OpenID Connect and out again, among the others [the tests specification](specs/tests.md#the-journeys) lists.

## Toward 0.0.1

Released as `v0.0.1` on 2026-12-08: the image `ghcr.io/codenhub/symbolon:0.0.1`. A fresh container is set up with the setup token, an admin registers an app, and a user signs in to it and out through OIDC, end to end in a browser, on both runtimes, as the journeys above prove.

## Toward 0.1

Released as `v0.1.0` on 2026-12-10: the image `ghcr.io/codenhub/symbolon:0.1.0`. Everything else in [section 3 of the scope](scope.md#3-scope-for-01) works, and the OpenID conformance plans ran against a deployed Worker on 2026-12-09, with the results [the conformance run](conformance.md#last-run) expects.

## After 0.1

In this order, as [the scope](scope.md#8-after-01) decides:

1. **Passkeys (WebAuthn)** (#146), for the [0.2 milestone](https://github.com/codenhub/symbolon/milestone/1), after several accounts in one browser, which is in place: passkeys as [the scope](scope.md#passkeys) describes them, their own enrollment, sign-in, recovery and dashboard pages on both runtimes, verified by a codenhub package (codenhub/codenhub#1090). 0.2 is released when they work.
2. **The user-owned data store** (#147), for the [0.3 milestone](https://github.com/codenhub/symbolon/milestone/2): the data that travels with the user, left out of 0.1 per [what is out of scope](scope.md#out-of-scope-for-01). [Section 4 of the scope](scope.md#4-leaving-room-for-user-owned-data) lists what 0.1 already leaves room for. It needs its own design in [section 8 of the scope](scope.md#8-after-01) before work starts, its access token format and pairwise subject identifiers among it ([open questions](scope.md#6-open-questions), [section 4](scope.md#4-leaving-room-for-user-owned-data)). Rejected: holding 0.2 for it, which keeps several accounts and passkeys, both built or designed, waiting on the largest item and the least designed.
