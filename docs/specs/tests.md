---
status: APPROVED
last_updated: 2026-12-07
scope: Test categories, where each lives, the conformance and security suites, and coverage expectations.
---

# Tests

This document defines how Symbolon is tested: what kinds of tests exist, where they live, how they run, and what they are expected to cover. The conventions for writing an individual test are in the [coding guidelines](../guidelines/code.md#testing), and the runners, file names, configuration, and commands of the project's stack are in [stack tests](stack-tests.md).

## Principles

- **Test behavior, not implementation.** A test verifies what a caller can observe, not how the code produces it.
- **Fast and deterministic.** A flaky test is a bug. Time and randomness come from ports a test controls, and a test that depends on real timing or a real window does not belong in the default suite. The default suite reaches the network only on loopback (the `node:http` tests) and, when `SYMBOLON_TEST_POSTGRES_URL` is set, the PostgreSQL server that variable names.
- **Error paths count.** Failure cases are tested as carefully as the happy path, and inputs and edge cases early. Every error path an attacker can reach counts most: for an identity provider the failure cases are the product.
- **Every invariant has a test,** named in the invariant's "Enforced by" line ([invariants](invariants.md)).
- **No permanent absence checks.** A test asserting only that a removed name, class, or token is gone, such as an assertion that some output does not contain `old-name`, verifies nothing about current behavior: it is indistinguishable from asserting the absence of a string that never existed. Such a check earns its place only while a rename or removal is in flight, as a guard against a forgotten reference; delete it once the change is verified, in the same pull request. A durable rule, such as "no compatibility aliases", is a lint rule or repository check, not a permanent unit test.

## Categories

| Category    | Where                               | Runs                                     | Covers                                                                    |
| ----------- | ----------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| Unit        | Next to the code it tests           | With the default suite                   | One module, its dependencies replaced by the memory store or a fake port. |
| Integration | In the package or app it belongs to | With the default suite                   | A real boundary: a database, `node:http`, workerd.                        |
| Conformance | Each adapter's integration tests    | With the default suite                   | Every store adapter against the shared suites. See below.                 |
| Security    | `packages/server/tests/security/`   | With the default suite                   | The hostile-input suite. See below.                                       |
| Browser     | `tests/e2e`, a workspace package    | Apart from the default suite, on its own | Full user journeys in Chromium, Firefox and WebKit, against both builds.  |
| OpenID      | Not in the repository               | By hand, against a deployed instance     | The OpenID conformance suite's Basic OP and Config OP plans.              |

The default suite is what the gate's test step runs. Add a category only when the project has tests for it, and mark one that is only planned as such: an empty suite, or a script that passes without running anything, misleads more than a missing one.

Manual usage scenarios, such as a playground used during development, are outside these categories.

### Unit tests

- A test file is named after the file it covers, as [stack tests](stack-tests.md#runners-and-file-names) gives.
- What to mock, and what to test against real temporary state instead, is owned by the [coding guidelines](../guidelines/code.md#testing).
- Do not import test utilities across distant packages, except from a package or subpath that exists to share them.

### Integration tests

- Integration tests live inside the package or app they belong to. Do not add a repository-root `tests/` directory by default.
- When a journey or orchestration genuinely spans packages, a dedicated workspace package for those tests is allowed, rather than placing them in one of the packages they cross. `tests/e2e` is one: each journey crosses every package. [Browser tests](#browser-tests) says what it runs against.

### Browser tests

- Browser suites are configured and run apart from the default suite, so the loop everyone runs constantly stays fast and needs no browser installed.
- A suite SHOULD cover every engine its users run, because catching what one engine does differently is what the suite is for. Cookie and redirect behavior is where engines differ most, and an identity provider is made of both.
- In CI, a failed browser test is retried once and a pass on the retry is reported as flaky, not as passed; locally it is not retried. [Stack tests](stack-tests.md#browser-suites) gives the setting and the evidence behind it.
- Add visual regression tests once a component has an agreed visual design, not for placeholder interfaces.

### The journeys

`tests/e2e/specs/journeys/` holds the journeys of 0.0.1 and 0.1: the owner sets up a fresh instance and signs back in; an admin registers an app and a user signs in to it through consent, the app reads their tokens and userinfo and signs them out of both, once with `@codenhub/oidc/client` and once with `openid-client`; a user turns on an authenticator and then needs its code to sign in; a user resets a forgotten password from the emailed link; a user signs out of their other sessions and an admin ends a user's sessions; and a user without the permission is refused on the dashboard.

- **Both runtimes.** Each journey runs on the Node.js build and on the Worker, in each engine's project, so the CI jobs stay one per engine. Password reset runs only on Node.js: the Worker sends mail only through Resend or Postmark, at their real addresses, and the journey reads the link from a local SMTP server.
- **A fresh instance per test.** Each test starts its own: the Node.js server on an in-memory SQLite database, or `wrangler dev` with a D1 of its own, each with a secret made for the run, so no test sees another's accounts and tests run in parallel.
- **Over HTTPS.** WebKit sends `Secure` cookies only over HTTPS, and a production issuer is `https://`, so the suite makes a throwaway certificate for `localhost` with `openssl` at start. The Node.js server sits behind a small TLS proxy in the test process, as it sits behind a reverse proxy in production; the Worker serves HTTPS through `wrangler dev --local-protocol https`. `openssl` must be on the `PATH`.

## Conformance suites

Invariant 8 requires every adapter to pass two suites on its real database:

- `storeConformanceCases` from `@symbolon/store/testing`: Symbolon's own store behavior.
- `storeConformanceCases` from `@codenhub/oidc/testing`: the atomicity the OIDC flows need. Its `findClient` cases are left out, through `isOidcRecordCase`, because Symbolon's clients come from apps in the server; `oidcStoreFor` gives the other cases the store's records with the clients each case registers.

Each case runs as its own test against a fresh database: `:memory:` for SQLite, a fresh Miniflare for D1, and a schema of its own for PostgreSQL. The cases throw instead of using the runner's assertions, so they could also run inside workerd; this is why [stack tests](stack-tests.md#configuration) turn off two lint rules for `conformance.test.ts` files.

A new adapter is not done until both suites pass on it in CI.

### Databases in CI and locally

- SQLite runs everywhere, on `node:sqlite`.
- D1 runs everywhere, in workerd through Miniflare.
- PostgreSQL runs when `SYMBOLON_TEST_POSTGRES_URL` is set, and its tests are skipped otherwise, so the default suite works on a machine without Docker. CI always sets it ([CI](../ci.md)); [tooling](../tooling.md#postgresql-tests) shows how to run it locally.

## Both runtimes

The Workers build is tested in workerd, not only on Node.js: `apps/workers/tests/integration/` bundles the Worker with esbuild and runs it in Miniflare against a real D1. A test that matters on both runtimes is written once, in `server` against the memory store, and exercised again end to end on each runtime, by the integration tests and by [the journeys](#the-journeys).

## Security suite

`packages/server/tests/security/` holds the tests that attack the instance as a whole, in the spirit of the codenhub packages' hostile-input suites, and `pnpm test` runs them with the server's project. Each concern has one home: a file here when it is checked across every route or every secret, and otherwise the feature's own test file, named below.

- **Every route** (`routes.test.ts`). It walks the route table and sends each route a request it must refuse: signed out, each route that needs a session sends to the login page; signed in without the permission, each dashboard route answers 403; and each form refuses a post without the CSRF token, or from another origin with it. Every response, on every route, forbids framing and MIME sniffing. `src/routes.test.ts` checks what each route declares, such as a recent sign-in on the dashboard.
- **Known secrets** (`secrets.test.ts`). A journey makes every kind of secret: the setup token, a password and a wrong one, an authenticator key and recovery codes, a client secret, an admin's password link and an emailed one, and a session token. None reaches the audit log or the log, and each appears only in the response meant to show it.
- **Setup without the token, or with a wrong one**: `src/pages/pages.test.ts`.
- **User enumeration**: same responses for existing and missing accounts, in the tests named `_I3` (`src/pages/pages.test.ts`, `src/pages/mail.test.ts`, `src/pages/register.test.ts`, `src/pages/limits.test.ts`). Timing is matched by checking a missing account against a dummy hash, which `src/pages/pages.test.ts` checks by counting the hasher's calls, not by measuring time.
- **Brute-force limits** on sign-in, codes, reset and the token endpoint: `src/pages/limits.test.ts` and `src/pages/mfa.test.ts`.

The walks fail when a route is added without its protection, which is the point: the suite cannot fall behind the routes.

## Coverage

The coverage script writes a report, as [stack tests](stack-tests.md#coverage) describes. The target is **80%** for `core` and `server`. It guides development and review; it is not a gate and never fails a build, because a coverage threshold that blocks merges gets satisfied with tests that execute lines without asserting anything.

## Not covered by automated tests

Behavior that no automated test reaches is listed here with how it is verified instead, usually by hand, and why a suite was not added. A gap that is written down can be judged; a gap nobody recorded is found by a user.

- **OpenID conformance.** The OpenID conformance suite (Basic OP and Config OP plans) runs by hand against a deployed instance, as [the scope](../scope.md) plans and [the conformance run](../conformance.md) describes. CI has no deployed instance to point it at, and the suite needs a person at the browser.
