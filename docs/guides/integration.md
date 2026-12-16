---
status: IMPLEMENTED
last_updated: 2026-12-15
scope: Signing users in to an app with Symbolon, with `@codenhub/oidc/client` or any standard OpenID Connect library.
---

# Integration guide

> Symbolon is pre-release. This guide covers what an instance offers apps today.

Symbolon is an OpenID Connect provider. An app signs users in with the authorization code flow: it sends the browser to Symbolon, the user signs in there, and Symbolon sends the browser back with a code the app exchanges for tokens. The app never sees a password.

Throughout this guide, `https://id.example.com` stands for the instance's address, its issuer, and `https://app.example.com` for your app.

## Registering the app

An administrator registers each app in the dashboard, under **Apps → Register an app**. The form asks for:

| Field                         | What to enter                                                                                                                                                                                                                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name**                      | What users see on the consent page.                                                                                                                                                                                                                                                                             |
| **Authentication**            | How the app proves who it is when it collects tokens. An app with a server picks a client secret, sent in the `Authorization` header (`client_secret_basic`) or in the request body (`client_secret_post`). A single-page or mobile app, which cannot keep a secret, picks **None** (`none`). It cannot change. |
| **Redirect URIs**             | Every URL Symbolon may send the browser back to, one per line, exactly as the app sends them. `https`, plain `http` only on `localhost`, `127.0.0.1` or `[::1]`, or a native app's own scheme such as `com.example.app:/callback`. At most 20, and no `#fragment`.                                              |
| **Post-logout redirect URIs** | Where the app may send users after they sign out at Symbolon. Optional, under the same rules.                                                                                                                                                                                                                   |
| **Scopes**                    | What the app may ask for: `openid` always, and any of `profile`, `email`, `offline_access` and `roles`. See [Scopes and claims](#scopes-and-claims).                                                                                                                                                            |
| **Back-channel logout URI**   | An `https` URL Symbolon calls when a user signs out, so the app ends its own session. Optional. See [Back-channel logout](#back-channel-logout).                                                                                                                                                                |
| **First-party app**           | Users are not asked to agree to what the app requests. Only for apps the instance's own organization runs.                                                                                                                                                                                                      |
| **Require PKCE**              | On by default, and always on for a public app. See [PKCE and the nonce](#pkce-and-the-nonce).                                                                                                                                                                                                                   |
| **Token lifetimes**           | Optional, in seconds; empty uses the instance's. See [Tokens](#tokens).                                                                                                                                                                                                                                         |
| **Who can sign in**           | Every active user, or only chosen roles and users. A user outside them is told they have no access, and the app receives `access_denied`.                                                                                                                                                                       |

Registering shows the **Client ID**, and for an app with a client secret, the secret. The secret is shown once: Symbolon keeps only its hash. To replace it, create a second secret on the app's page, give it to the app, then revoke the old one. An app with a client secret but none left cannot sign anyone in.

Disabling an app stops new sign-ins and ends every token it holds. Deleting it also removes the consents users gave it.

## The provider's endpoints

Every OpenID Connect library starts from the discovery document, at `https://id.example.com/.well-known/openid-configuration`. Give your library the issuer and let it read the rest; the paths are listed here for reference.

| Endpoint                                     | Path         |
| -------------------------------------------- | ------------ |
| Authorization (`authorization_endpoint`)     | `/authorize` |
| Token (`token_endpoint`)                     | `/token`     |
| Userinfo (`userinfo_endpoint`)               | `/userinfo`  |
| Signing keys (`jwks_uri`)                    | `/jwks`      |
| Revocation (`revocation_endpoint`, RFC 7009) | `/revoke`    |
| RP-initiated logout (`end_session_endpoint`) | `/logout`    |

What Symbolon accepts from an app:

- **Flow**: the authorization code flow only (`response_type=code`), with the response in the query or posted as a form (`response_mode=form_post`).
- **PKCE**: `S256` only.
- **ID token signatures**: `RS256` only.
- **Client authentication**: `client_secret_basic`, `client_secret_post` or `none`, whichever the app was registered with.
- **`iss` in the response**: Symbolon adds `iss` to every authorization response (RFC 9207). A library that supports it should check it.
- **Not supported**: the `request`, `request_uri` and `claims` parameters.

The discovery document advertises only the scopes, grants and client authentication methods an app registered in the dashboard can be allowed. Two lists still name more than Symbolon offers, because the provider library behind it computes them: `prompt_values_supported` includes `create`, and `claims_supported` includes the claims of the `address` and `phone` scopes, which no app can request. Do not configure an app to rely on them.

## Signing in with `@codenhub/oidc/client`

[`@codenhub/oidc`](https://www.npmjs.com/package/@codenhub/oidc) is the library Symbolon itself is built on, and its client runs wherever `fetch` and Web Crypto do: Node.js, Cloudflare Workers, Deno and Bun. Its own documentation covers every option; this section shows the path a typical server-side app takes.

Create the client once and reuse it:

```ts
import { createClient, discover } from "@codenhub/oidc/client";

const clientId = process.env.SYMBOLON_CLIENT_ID;
const clientSecret = process.env.SYMBOLON_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  throw new Error("Set SYMBOLON_CLIENT_ID and SYMBOLON_CLIENT_SECRET");
}

const discovered = await discover("https://id.example.com");
if (!discovered.ok) {
  throw new Error("Symbolon is unavailable");
}

export const client = createClient({
  metadata: discovered.value,
  clientId,
  redirectUri: "https://app.example.com/callback",
  // `{ method: "none" }` for a public app.
  auth: { method: "client_secret_basic", secret: clientSecret },
});
```

Start a sign-in by sending the browser to the URL `authorize` builds. It adds PKCE, `state` and `nonce` on its own. Keep `pending` on the server, such as in the app's session, never where the browser can read it:

```ts
const { url, pending } = await client.authorize({ scope: ["openid", "profile", "email"] });
session.set("pending", pending);
return Response.redirect(url, 302);
```

At the redirect URI, take `pending` out of the session in one step, then finish the sign-in. `callback` checks `state`, `iss`, the code exchange and the ID token, and fails with a list of issues instead of throwing:

```ts
const pending = session.take("pending"); // removed whether the callback succeeds or not
const signedIn = await client.callback(request.url, pending);
if (!signedIn.ok) {
  return new Response("Sign-in failed", { status: 400 });
}
const { claims, tokens } = signedIn.value;
session.set("user", { sub: claims.sub, sid: claims.sid, idToken: tokens.idToken });
```

The ID token carries who the user is (`sub`) and how they signed in, not their profile. Fetch the profile from userinfo with the access token:

```ts
const profile = await client.userinfo({ accessToken: tokens.accessToken, subject: claims.sub });
if (profile.ok) {
  console.log(profile.value.email);
}
```

The sections below add refresh, sign-out and back-channel logout. `@codenhub/oidc`'s client documentation, `docs/client.md` in the package, has every option and failure.

## Signing in with another library

Any certified or well-maintained OpenID Connect relying-party library works. Configure it with:

| Setting               | Value                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------- |
| Issuer, or authority  | `https://id.example.com`, with no trailing slash                                         |
| Client ID             | The app's **Client ID** from the dashboard                                               |
| Client secret         | The secret from the dashboard; none for a public app                                     |
| Client authentication | The method the app was registered with: `client_secret_basic` is most libraries' default |
| Response type         | `code`                                                                                   |
| PKCE                  | On, method `S256`                                                                        |
| Scopes                | `openid` and those the app was registered for                                            |
| Redirect URI          | One of the app's **Redirect URIs**, byte for byte                                        |

Check that the library, or your code with it:

- Validates the ID token: its `RS256` signature against the keys at `jwks_uri`, `iss`, `aud`, `exp`, and the `nonce` it sent.
- Checks `state` on the callback, and `iss` when it supports RFC 9207.
- Keeps the PKCE verifier and the `nonce` on the server, or in an encrypted, `HttpOnly` cookie.
- Reads profile claims from userinfo, since the ID token carries none.

## Several accounts

A browser can be signed in to several accounts at once, such as a personal and a work account. When two or more are, Symbolon asks the user which one signs in to the app, unless the request names the user:

- `id_token_hint`, an ID token the app received before, picks the account it names.
- `login_hint`, an email address, picks the account with that address, whatever its case.

A hint that matches no account signed in asks the user to sign in as that account. `prompt=select_account` shows the choice even with one account, or with a hint, for an app that lets its users switch. Under `prompt=none`, two or more accounts and no hint end the sign-in with `account_selection_required`: send the request again without `prompt=none` so the user can choose.

The ID token names one user, and its `sid` that account's session, so an app that wants two accounts sends two requests.

## PKCE and the nonce

PKCE ties the code to the browser that started the sign-in, so a code stolen on the way cannot be redeemed elsewhere. Symbolon requires it from every app by default, and always from a public app.

An administrator may turn **Require PKCE** off for an app with a client secret whose library cannot send a code challenge. Such an app must then send a `nonce`, and check it in the ID token, since without PKCE the `nonce` is what ties the response to its request. A request with neither is refused with `invalid_request`, although OpenID Connect makes the `nonce` optional in the code flow, so the OpenID conformance test that sends neither fails against Symbolon by design.

## Scopes and claims

An app asks only for scopes it was registered for; any other is refused with `invalid_scope`. Users agree to the scopes an app asks for on a consent page, once, unless the app is first-party. An app can ask again with `prompt=consent`.

| Scope            | Releases, at userinfo                                                     |
| ---------------- | ------------------------------------------------------------------------- |
| `openid`         | `sub`, the user's identifier at this instance. Required in every request. |
| `profile`        | `name` and `locale` when the user set them, and `updated_at`.             |
| `email`          | `email`, and `email_verified`.                                            |
| `roles`          | `roles`, the names of the user's roles, as an array of strings.           |
| `offline_access` | No claim: a refresh token. See [Refreshing tokens](#refreshing-tokens).   |

Store users by `sub`. It is stable and never reused, while a user can change their email address. Treat `email` as verified only when `email_verified` is `true`.

Claims are read when userinfo is called, so they reflect the user as they are now. A user who was disabled or deleted after signing in gets nothing but `sub`.

## Tokens

| Token         | Default lifetime | An administrator may set, per app |
| ------------- | ---------------- | --------------------------------- |
| Access token  | 10 minutes       | 60 seconds to 24 hours            |
| ID token      | 10 minutes       | 60 seconds to 24 hours            |
| Refresh token | 30 days          | 60 seconds to 365 days            |

The access token is opaque: a random value only Symbolon can read. Use it to call userinfo, not to protect your own API, since Symbolon offers no introspection endpoint for it.

A code is valid for 60 seconds, and only once. Presenting a code a second time revokes every token issued with it.

## Refreshing tokens

An app registered for `offline_access` that asks for it receives a refresh token. Each refresh spends the token it sends and returns a new one, and the new one keeps the original expiry: refreshing never extends a sign-in past its refresh token lifetime.

```ts
const refreshed = await client.refresh({ refreshToken, previous: claims });
if (refreshed.ok) {
  // Save the new refresh token before using anything else from the response.
  await save(refreshed.value.tokens.refreshToken ?? refreshToken);
}
```

Symbolon treats a spent refresh token presented again as theft, and revokes every token of that sign-in. So:

- **Save the new refresh token at once**, before using the new access token.
- **Refresh one at a time** for each refresh token; two concurrent refreshes present the same token.
- **Do not retry blindly after a network failure.** The first request may have reached Symbolon and spent the token. Treat `invalid_grant` as the end of the session and sign the user in again.

A refresh also fails with `invalid_grant` when the user was disabled, the app was disabled, or the user lost access to a restricted app since signing in.

## Signing out

Signing out of an app has up to three parts, and an app chooses which it needs:

1. **End the app's own session.** Always.
2. **Revoke the refresh token**, so it cannot be used again. Revoking either the access token or the refresh token ends every token of that sign-in.
3. **Sign out at Symbolon**, so the next sign-in asks for the password again. Without this, the user is still signed in at Symbolon and a new sign-in goes straight through.

```ts
const { idToken } = session.get("user");
const logoutUrl = client.endSessionUrl({
  idTokenHint: idToken,
  postLogoutRedirectUri: "https://app.example.com/signed-out",
});
await client.revoke({ token: refreshToken, tokenTypeHint: "refresh_token" });
session.destroy();
return Response.redirect(logoutUrl, 302);
```

With a valid `id_token_hint` for a session the browser holds, Symbolon signs that account out at once and keeps any other account the browser is signed in to. Without one, or with one for a session the browser does not hold, it asks the user to confirm, and signs out of every account. `post_logout_redirect_uri` must be one of the app's **Post-logout redirect URIs**.

## Back-channel logout

When a user signs out at Symbolon, from any app or from the account page, or an administrator disables them or ends their sessions, Symbolon tells each app the user signed in to during the ended session. It sends a `POST` to the app's **Back-channel logout URI**, with a signed logout token (OpenID Connect Back-Channel Logout 1.0). The token carries `sub` and, when one session ended, its `sid`. When every session of the user ended, it carries `sub` alone.

```ts
// The route at the app's back-channel logout URI.
const logout = await client.readBackchannelLogout(request);
if (!logout.ok) {
  return Response.json({ error: "invalid_request" }, { status: 400, headers: { "cache-control": "no-store" } });
}
const { sessionId, subject } = logout.value;
if (sessionId !== undefined) {
  await endSessionsWithSid(sessionId); // keep `claims.sid` with the app's session at sign-in to find them
} else if (subject !== undefined) {
  await endSessionsOfUser(subject);
}
return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
```

Answer within 5 seconds. Symbolon sends each notice once, and does not retry an app that fails or is slow, so a sign-out never waits on an app. An app that cannot afford to miss one should also keep its own sessions short, or check the user at userinfo from time to time.

`@codenhub/oidc`'s client documentation shows how to refuse a replayed logout token by remembering its `jti`.

## Errors at the redirect URI

Symbolon reports a refused sign-in to the redirect URI with an OAuth `error`:

| `error`                      | When                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `access_denied`              | The user declined consent, or has no access to a restricted app.                                                                     |
| `invalid_scope`              | The app asked for a scope it was not registered for.                                                                                 |
| `invalid_request`            | A parameter is missing or wrong, such as no PKCE challenge and no `nonce`.                                                           |
| `login_required`             | The user who signed in is not the one `id_token_hint` names, or, with `prompt=none`, no account signed in is the one the hint names. |
| `account_selection_required` | With `prompt=none`, two or more accounts are signed in and no hint names one of them.                                                |
| `consent_required`           | With `prompt=none`, the user has not agreed to the scopes asked for.                                                                 |

A missing or unknown `client_id`, a disabled app, or a redirect URI the app was not registered with is never reported to that URI: Symbolon shows its own error page instead, so a request cannot use it to send users elsewhere.
