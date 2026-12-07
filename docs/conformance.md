---
status: DRAFT
last_updated: 2026-12-07
scope: Running the OpenID conformance suite's Basic OP and Config OP plans against a deployed Symbolon, and the results to expect.
---

# OpenID conformance run

The OpenID Foundation's conformance suite checks that an OpenID Provider answers the way OpenID Connect requires: discovery, sign-in, consent, tokens, userinfo, and how it handles bad requests. [The scope](scope.md#7-testing-and-acceptance) requires the Basic OP and Config OP plans to pass against a deployed instance for 0.1. CI cannot run them, since the suite needs a public instance and a person at the browser, so they run by hand, following this document. Run them again before a release that changes discovery, the sign-in, token or userinfo flows, or the version of `@codenhub/oidc`.

## What the run needs

- **An instance on a public HTTPS address.** The hosted suite at `https://www.certification.openid.net` fetches discovery, the JWKS, the token endpoint and userinfo from the internet, so a `localhost` instance does not work; only the sign-in pages need to be reachable from your own browser. Use an instance made for the run, on either runtime, as [the operator guide](guides/operator.md) deploys it: the test apps below send codes to a third-party site and skip PKCE, which an instance with real users should not have.
- **An account on the hosted suite**, which signs in with a Google or GitLab account.
- **An alias** for the run, such as `symbolon-<something unique>`. The suite's callback address contains it, and two testers sharing one alias break each other's runs.

## Setting up the instance

Sign in as the owner, and create one user for the suite to sign in as, with a name: the `profile` claims leave out an empty name, and the suite warns when `name` is missing. Any email works. The suite asks the instance to sign in `buffy@<the instance's host>` as a hint; the hint changes nothing in Symbolon, so the account need not use that address.

Register three apps in the dashboard, which the plan calls `client`, `client2` and `client_secret_post`:

| App                  | Client authentication |
| -------------------- | --------------------- |
| `client`             | `client_secret_basic` |
| `client2`            | `client_secret_basic` |
| `client_secret_post` | `client_secret_post`  |

Each one has:

- **Redirect URI** `https://www.certification.openid.net/test/a/<alias>/callback`.
- **Scopes** `profile`, `email` and `offline_access`, so the refresh-token test runs instead of being skipped.
- **Require PKCE** off. Every test but one sends a `nonce` and no PKCE challenge, and an app that requires PKCE refuses those requests. With PKCE off, Symbolon still requires the `nonce`, which is what the one expected failure below is about.
- **Access** restricted to the test user.
- **First-party** off, so the consent tests see the consent page.

Copy each app's client ID and its secret, which the dashboard shows once.

## Running the plans

Create a test plan on the hosted suite for each:

- **Config OP**, plan `oidcc-config-certification-test-plan`. It needs only the discovery URL. Its one test checks the discovery document and the JWKS.
- **Basic OP**, plan `oidcc-basic-certification-test-plan`, with **server metadata** `discovery` and **client registration** `static_client`. Its response type is fixed to `code`. One run covers both client authentication methods: the `oidcc-server-client-secret-post` test uses the third app, and every other test uses the first two.

The Basic OP configuration, with the values from the dashboard:

```json
{
  "alias": "<alias>",
  "description": "Symbolon <version>",
  "server": { "discoveryUrl": "https://<host>/.well-known/openid-configuration" },
  "client": { "client_id": "<client>", "client_secret": "<secret>" },
  "client2": { "client_id": "<client2>", "client_secret": "<secret>" },
  "client_secret_post": { "client_id": "<client_secret_post>", "client_secret": "<secret>" }
}
```

Paste the secrets only into the suite's form. Do not store them anywhere else, and do not keep the configuration with secrets in it.

Some tests need you at the browser:

- **Signing in.** Most tests open Symbolon's sign-in page. `oidcc-prompt-login` and `oidcc-max-age-1` make you sign in a second time and ask for a screenshot of that second sign-in page.
- **Error pages.** `oidcc-ensure-registered-redirect-uri` and `oidcc-ensure-request-object-with-redirect-uri` send a redirect URI the app did not register. Symbolon shows an error page instead of redirecting anywhere, and the suite asks for a screenshot of it.
- **Cookies.** The display, locales and login-hint tests ask you to clear the instance's cookies first, so they start signed out.

## Expected results

A test passes when the suite marks it passed, review, warning or skipped. These results are expected; anything else failing is a regression to file.

| Test                                                                                    | Result  | Why                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oidcc-ensure-request-without-nonce-succeeds-for-code-flow`                             | Failed  | By decision. Symbolon refuses a code request with neither PKCE nor a `nonce`, as [the scope](scope.md#7-testing-and-acceptance) and [the integration guide](guides/integration.md#pkce-and-the-nonce) explain. It rules out formal Basic OP certification. |
| `oidcc-scope-address`, `oidcc-scope-phone`, `oidcc-scope-all`                           | Skipped | Discovery does not advertise the `address` and `phone` scopes; Symbolon keeps no address or phone number.                                                                                                                                                  |
| The unsigned request object and `request_uri` tests                                     | Skipped | Symbolon answers `request_not_supported` and `request_uri_not_supported`.                                                                                                                                                                                  |
| `oidcc-ensure-registered-redirect-uri`, `oidcc-ensure-request-object-with-redirect-uri` | Review  | The screenshot of Symbolon's error page.                                                                                                                                                                                                                   |
| `oidcc-prompt-login`, `oidcc-max-age-1`                                                 | Review  | The screenshot of the second sign-in.                                                                                                                                                                                                                      |
| `oidcc-claims-essential`                                                                | Passed  | Symbolon ignores the `claims` parameter and releases `name` through the `profile` scope.                                                                                                                                                                   |

Once the plans finish, delete the three apps and the test user, or the whole instance.
