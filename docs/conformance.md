---
status: IMPLEMENTED
last_updated: 2026-12-09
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

A user created in the dashboard has no password. Open the user, choose **Create a password link**, and set the password from the link in a private window, so the owner's session stays signed in.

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
- **Access** restricted to the test user, listed by the email it signs in with. A user the app does not list sees "No access" after signing in, and every test stops there.
- **First-party** off, so the consent tests see the consent page.

Copy each app's client ID and its secret, which the dashboard shows once. The client authentication cannot be changed after registration: an app registered with the wrong one is deleted and registered again, or `oidcc-server-client-secret-post` fails with `invalid_client`.

A wrong test password locks sign-in for the suite's address for up to an hour ([the brute-force limits](architecture.md#brute-force-limits)), so try the test user's password in a private window before starting a plan.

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

### Without a browser

The suite can sign in by itself. Add a `browser` block to the plan configuration, and the suite's own scripted browser signs in and allows consent in every test. Only the four screenshots are left to upload. With `<host>` and the test user's email and password:

```json
"browser": [
  {
    "match": "https://<host>/authorize*",
    "tasks": [
      {
        "task": "Login",
        "optional": true,
        "match": "https://<host>/login*",
        "commands": [
          ["text", "name", "email", "<email>", "optional"],
          ["text", "name", "password", "<password>", "optional"],
          ["click", "css", "form[action='/login'] button[type=submit]"]
        ]
      },
      {
        "task": "Consent",
        "optional": true,
        "match": "https://<host>/consent*",
        "commands": [["click", "css", "button[name=decision][value=allow]"]]
      },
      {
        "task": "Verify Complete",
        "optional": true,
        "match": "https://www.certification.openid.net/test/*/callback*",
        "commands": [["wait", "id", "submission_complete", 10]]
      }
    ]
  }
]
```

"Verify Complete" is optional so that the two error-page tests stop on Symbolon's error page. It matches the callback by its full address, because the error page's own address carries the callback in its query. The plans can then run from the suite's API, with a token from its tokens page: `POST /api/plan?planName=…&variant=…` with the configuration as the body, then `POST /api/runner?test=…&plan=…` for each module, and `GET /api/info/<id>` until it is `FINISHED`. The password goes into the configuration stored on the suite, so use this only with a user made for the run.

## Expected results

A test passes when the suite marks it passed, review, warning or skipped. Every test not listed here passes. These results are expected; anything else failing is a regression to file.

| Test                                                                                    | Result  | Why                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oidcc-ensure-request-without-nonce-succeeds-for-code-flow`                             | Failed  | By decision. Symbolon refuses a code request with neither PKCE nor a `nonce`, as [the scope](scope.md#7-testing-and-acceptance) and [the integration guide](guides/integration.md#pkce-and-the-nonce) explain. It rules out formal Basic OP certification. |
| `oidcc-scope-address`, `oidcc-scope-phone`, `oidcc-scope-all`                           | Skipped | Discovery does not advertise the `address` and `phone` scopes; Symbolon keeps no address or phone number.                                                                                                                                                  |
| The unsigned request object and `request_uri` tests                                     | Skipped | Symbolon answers `request_not_supported` and `request_uri_not_supported`.                                                                                                                                                                                  |
| `oidcc-ensure-registered-redirect-uri`, `oidcc-ensure-request-object-with-redirect-uri` | Review  | The screenshot of Symbolon's error page.                                                                                                                                                                                                                   |
| `oidcc-prompt-login`, `oidcc-max-age-1`                                                 | Review  | The screenshot of the second sign-in.                                                                                                                                                                                                                      |
| `oidcc-claims-essential`                                                                | Warning | Symbolon ignores the `claims` parameter and releases `name` only through the `profile` scope, which this test does not request.                                                                                                                            |
| `oidcc-scope-profile`                                                                   | Warning | Of the `profile` claims, Symbolon keeps only `name`, `locale` and `updated_at`.                                                                                                                                                                            |
| `oidcc-userinfo-post-body`                                                              | Warning | Userinfo takes the access token in the `Authorization` header, not in a form body, which RFC 6750 leaves optional.                                                                                                                                         |
| `oidcc-ensure-request-with-acr-values-succeeds`                                         | Warning | The ID token carries no `acr` claim: Symbolon has no authentication levels to name.                                                                                                                                                                        |

Once the plans finish, delete the three apps and the test user, or the whole instance.

## Last run

0.0.1, on 2026-12-09, on Cloudflare Workers: Config OP passed, and Basic OP gave the results above. Of its 35 tests, 22 passed, 4 passed with a warning, 4 were skipped, 4 wait for a screenshot, and 1 failed by decision.
