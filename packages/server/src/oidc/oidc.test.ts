import { createVerifier, decodeBase64Url, encodeBase64Url, importKeySet } from "@codenhub/jwt";
import { hashClientSecret } from "@codenhub/oidc/provider";
import { randomId, randomToken, type App } from "@symbolon/core";
import { createSqliteStore } from "@symbolon/store-sqlite";
import { describe, expect, it, vi } from "vitest";

import {
  addUser,
  Browser,
  codeAt,
  csrfOf,
  enroll,
  enterCode,
  instance,
  ISSUER,
  PASSWORD,
  signIn,
  START,
  type Instance,
} from "../../tests/browser";
import { createHandler } from "../create-handler";
import { toClientRecord } from "./provider";

// Test values only.
const CLIENT_ID = "notes";
const CLIENT_SECRET = "test-client-secret-for-notes";
const REDIRECT_URI = "https://notes.example/callback";
const LOGOUT_URI = "https://notes.example/signed-out";
const BACKCHANNEL_URI = "https://notes.example/backchannel";

const audit = (action: string) => ({ id: randomId(), at: START, action, actor: { type: "system" as const } });

async function addApp(app: Instance, overrides: Partial<App> = {}): Promise<App> {
  const registered: App = {
    clientId: CLIENT_ID,
    name: "Notes",
    type: "confidential",
    authMethod: "client_secret_basic",
    redirectUris: [REDIRECT_URI],
    postLogoutRedirectUris: [LOGOUT_URI],
    scopes: ["openid", "profile", "email", "roles"],
    ttl: {},
    isEnabled: true,
    isFirstParty: false,
    requirePkce: true,
    access: "all",
    allowedRoleIds: [],
    allowedUserIds: [],
    secrets: [{ id: randomId(), hash: await hashClientSecret(CLIENT_SECRET), hint: "otes", createdAt: START }],
    createdAt: START,
    updatedAt: START,
    ...overrides,
  };
  await app.store.apps.create(registered, audit("app.created"));
  return registered;
}

/** An authorization request with PKCE, as an app's library builds it. */
async function request(params: Record<string, string> = {}): Promise<{ url: string; verifier: string; state: string }> {
  const verifier = randomToken();
  const challenge = encodeBase64Url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
  const state = randomToken();
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: "openid profile email",
    state,
    nonce: "test-nonce",
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...params,
  });
  return { url: `/authorize?${query}`, verifier, state };
}

/** Follows the redirects within the instance, as a browser would, and returns the first other answer. */
async function follow(browser: Browser, response: Response): Promise<Response> {
  let current = response;
  for (let hops = 0; hops < 10; hops += 1) {
    const location = current.headers.get("Location");
    if (current.status !== 303 || location === null || !location.startsWith("/")) {
      return current;
    }
    // oxlint-disable-next-line no-await-in-loop -- each hop goes where the previous one said.
    current = await browser.get(location);
  }
  throw new Error("Too many redirects.");
}

/** Where an answer sends the browser at the app, with the query parsed. */
function atApp(response: Response): URLSearchParams {
  const location = response.headers.get("Location") ?? "";
  expect(response.status).toBe(302);
  expect(location.startsWith(`${REDIRECT_URI}?`)).toBe(true);
  return new URL(location).searchParams;
}

/** Fills in the login page of a flow. */
async function logIn(browser: Browser, page: Response, email = "member@example.com"): Promise<Response> {
  const flow = /name="flow" value="([^"]+)"/.exec(await page.text())?.[1] ?? "";
  // The page was read for its flow; its token comes from a fresh load of the same page.
  const form = await browser.get(`/login?flow=${flow}`);
  return follow(
    browser,
    await browser.post("/login", { csrf: csrfOf(await form.text()), email, password: PASSWORD, flow }),
  );
}

/** Signs one more account in to a browser that holds some, through "Use another account". */
async function addAccount(browser: Browser, email: string): Promise<void> {
  const form = await browser.get("/login?add=1");
  const response = await browser.post("/login", { csrf: csrfOf(await form.text()), email, password: PASSWORD });
  expect(response.status).toBe(303);
}

/** Chooses an account on the chooser, by its session. */
async function choose(browser: Browser, page: Response, session: string): Promise<Response> {
  const text = await page.text();
  const flow = /name="flow" value="([^"]+)"/.exec(text)?.[1] ?? "";
  return follow(browser, await browser.post("/authorize/choose", { csrf: csrfOf(text), flow, session }));
}

/** Answers a consent page. */
async function answer(browser: Browser, page: Response, decision: "allow" | "deny"): Promise<Response> {
  const text = await page.text();
  const flow = /name="flow" value="([^"]+)"/.exec(text)?.[1] ?? "";
  return follow(browser, await browser.post("/consent", { csrf: csrfOf(text), flow, decision }));
}

async function exchange(app: Instance, code: string, verifier: string | undefined): Promise<Response> {
  return app.handler(
    new Request(`${ISSUER}/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        ...(verifier === undefined ? {} : { code_verifier: verifier }),
      }),
    }),
  );
}

async function refresh(app: Instance, refreshToken: string): Promise<Response> {
  return app.handler(
    new Request(`${ISSUER}/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`,
      },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
    }),
  );
}

interface Tokens {
  readonly access_token: string;
  readonly id_token: string;
  readonly refresh_token?: string;
}

async function verifyIdToken(app: Instance, token: string): Promise<Record<string, unknown>> {
  const jwks: unknown = await (await app.handler(new Request(`${ISSUER}/jwks`))).json();
  const keys = await importKeySet(jwks);
  if (!keys.ok) {
    throw new Error("The JWKS did not import.");
  }
  const verify = createVerifier({
    keys: keys.value,
    issuer: ISSUER,
    audience: CLIENT_ID,
    now: () => app.clock.now * 1000,
  });
  const result = await verify(token);
  if (!result.ok) {
    throw new Error(`The ID token did not verify: ${result.error.issues.map((issue) => issue.code).join(", ")}`);
  }
  return result.value.payload as Record<string, unknown>;
}

async function userinfo(app: Instance, accessToken: string): Promise<Record<string, unknown>> {
  const response = await app.handler(
    new Request(`${ISSUER}/userinfo`, { headers: { Authorization: `Bearer ${accessToken}` } }),
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

/** Signs a user in to the app through every page, consenting, and returns the code's tokens. */
async function signInToApp(app: Instance, browser: Browser, params: Record<string, string> = {}): Promise<Tokens> {
  const { url, verifier } = await request(params);
  let response = await follow(browser, await browser.get(url));
  if (
    response.headers.get("Content-Type")?.startsWith("text/html") === true &&
    (await response.clone().text()).includes('action="/login"')
  ) {
    response = await logIn(browser, response);
  }
  if (response.status === 200) {
    response = await answer(browser, response, "allow");
  }
  const code = atApp(response).get("code") ?? "";
  return (await (await exchange(app, code, verifier)).json()) as Tokens;
}

describe("authorization", () => {
  it("shouldSignInAskConsentAndIssueTokensTheAppCanVerify", async () => {
    const app = await instance();
    const user = await addUser(app);
    await addApp(app);
    const browser = new Browser(app.handler);
    const { url, verifier, state } = await request();

    const login = await follow(browser, await browser.get(url));
    expect(login.status).toBe(200);
    expect(login.headers.get("Content-Security-Policy")).toContain("form-action 'self' https://notes.example;");
    const consent = await logIn(browser, login);
    const consentText = await consent.clone().text();
    expect(consentText).toContain("Allow Notes to use your account?");
    expect(consentText).toContain("See your email address");
    expect(consentText).toContain("notes.example");
    // "Not you?" chooses another account, or signs in to one more, within the same flow.
    expect(consentText).toMatch(/href="\/authorize\/choose\?flow=[\w-]+">Not you\?<\/a>/);
    expect(consent.headers.get("Content-Security-Policy")).toContain("form-action 'self' https://notes.example;");
    const params = atApp(await answer(browser, consent, "allow"));

    expect(params.get("state")).toBe(state);
    const tokenResponse = await exchange(app, params.get("code") ?? "", verifier);
    expect(tokenResponse.status).toBe(200);
    expect(tokenResponse.headers.getSetCookie()).toEqual([]);
    const tokens = (await tokenResponse.json()) as Tokens;
    const [session] = await app.store.sessions.listForUser(user.id);
    const idToken = await verifyIdToken(app, tokens.id_token);
    expect(idToken).toMatchObject({ sub: user.id, sid: session?.id, nonce: "test-nonce", amr: ["pwd"] });
    const claims = await userinfo(app, tokens.access_token);
    expect(claims).toEqual({
      sub: user.id,
      email: "member@example.com",
      email_verified: true,
      name: "Member",
      updated_at: START,
    });
    expect((await app.store.consents.find(user.id, CLIENT_ID))?.scopes).toEqual(["openid", "profile", "email"]);
    const actions = (await app.store.audit.list({ limit: 50, offset: 0 })).items.map((entry) => entry.action);
    expect(actions).toContain("consent.granted");
  });

  it("shouldLeaveFormActionOutForAnAppWhoseOriginAPolicyCannotName", async () => {
    // A CSP source cannot hold an IPv6 literal: a browser drops it and then blocks the redirect to the app.
    const app = await instance();
    await addUser(app);
    await addApp(app, { redirectUris: ["http://[::1]:8080/cb"] });
    const browser = new Browser(app.handler);
    const { url } = await request({ redirect_uri: "http://[::1]:8080/cb" });

    const login = await follow(browser, await browser.get(url));
    expect(login.status).toBe(200);
    expect(login.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(login.headers.get("Content-Security-Policy")).not.toContain("form-action");
    const consent = await logIn(browser, login);
    expect(consent.status).toBe(200);
    expect(consent.headers.get("Content-Security-Policy")).not.toContain("form-action");
    const answered = await answer(browser, consent, "allow");
    expect(answered.status).toBe(302);
    expect(answered.headers.get("Location")?.startsWith("http://[::1]:8080/cb?")).toBe(true);
  });

  it("shouldNotAskAgainForScopesAlreadyGrantedButAskForNewOnes", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    await signInToApp(app, browser);

    const again = await follow(browser, await browser.get((await request()).url));
    const more = await follow(browser, await browser.get((await request({ scope: "openid email roles" })).url));

    expect(atApp(again).get("code")).not.toBeNull();
    expect(more.status).toBe(200);
    expect(await more.text()).toContain("See your roles");
  });

  it("shouldNotAskConsentForAFirstPartyAppUnlessItAsks", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    const direct = await follow(browser, await browser.get((await request()).url));
    const prompted = await follow(browser, await browser.get((await request({ prompt: "consent" })).url));

    expect(atApp(direct).get("code")).not.toBeNull();
    expect(prompted.status).toBe(200);
    expect(atApp(await answer(browser, prompted, "allow")).get("code")).not.toBeNull();
  });

  it("shouldSignInWithoutPkceOnlyForAnAppTheAdminAllowed", async () => {
    const app = await instance();
    await addUser(app);
    const registered = await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const withoutPkce = async (): Promise<Response> => {
      const url = new URL((await request()).url, ISSUER);
      url.searchParams.delete("code_challenge");
      url.searchParams.delete("code_challenge_method");
      return follow(browser, await browser.get(`${url.pathname}${url.search}`));
    };

    const refused = atApp(await withoutPkce());
    await app.store.apps.update(registered.clientId, { requirePkce: false }, START, audit("app.updated"));
    const code = atApp(await withoutPkce()).get("code") ?? "";

    expect(refused.get("error")).toBe("invalid_request");
    expect((await exchange(app, code, undefined)).status).toBe(200);
  });

  it("shouldTellTheAppTheUserDenied", async () => {
    const app = await instance();
    const user = await addUser(app);
    await addApp(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    const consent = await follow(browser, await browser.get((await request()).url));
    const params = atApp(await answer(browser, consent, "deny"));

    expect(params.get("error")).toBe("access_denied");
    expect(params.get("code")).toBeNull();
    expect(await app.store.consents.find(user.id, CLIENT_ID)).toBeUndefined();
  });

  it("shouldAnswerPromptNoneWithoutShowingAPage", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app);
    const browser = new Browser(app.handler);

    const signedOut = await follow(browser, await browser.get((await request({ prompt: "none" })).url));
    await signIn(browser, "member@example.com");
    const noConsent = await follow(browser, await browser.get((await request({ prompt: "none" })).url));

    expect(atApp(signedOut).get("error")).toBe("login_required");
    expect(atApp(noConsent).get("error")).toBe("consent_required");
  });

  it("shouldSignInAgainForPromptLoginKeepingTheSession", async () => {
    const app = await instance();
    const user = await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const [before] = await app.store.sessions.listForUser(user.id);
    const cookie = browser.cookies.get("__Host-symbolon");
    app.clock.now += 60;

    const { url, verifier } = await request({ prompt: "login" });
    const login = await follow(browser, await browser.get(url));
    expect(await login.clone().text()).toContain('value="member@example.com"');
    const params = atApp(await logIn(browser, login));

    const tokens = (await (await exchange(app, params.get("code") ?? "", verifier)).json()) as Tokens;
    const idToken = await verifyIdToken(app, tokens.id_token);
    expect(idToken["sid"]).toBe(before?.id);
    expect(idToken["auth_time"]).toBe(START + 60);
    expect(browser.cookies.get("__Host-symbolon")).not.toBe(cookie);
    expect(await app.store.sessions.listForUser(user.id)).toHaveLength(1);
  });

  it("shouldSignInAgainOnlyWhenTheSignInIsOlderThanMaxAge", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    app.clock.now += 600;

    const recent = await follow(browser, await browser.get((await request({ max_age: "600" })).url));
    const tooOld = await follow(browser, await browser.get((await request({ max_age: "599" })).url));
    const tooOldSilent = await follow(
      browser,
      await browser.get((await request({ max_age: "599", prompt: "none" })).url),
    );

    expect(atApp(recent).get("code")).not.toBeNull();
    expect(await tooOld.text()).toContain('action="/login"');
    expect(atApp(tooOldSilent).get("error")).toBe("login_required");
  });

  it("shouldAskForASignInAsTheUserAnIdTokenHintNamesAndRefuseAnotherOne", async () => {
    const app = await instance();
    await addUser(app);
    await addUser(app, { email: "other@example.com" });
    await addApp(app, { isFirstParty: true });
    const member = new Browser(app.handler);
    await signIn(member, "member@example.com");
    const memberToken = (await signInToApp(app, member)).id_token;
    const other = new Browser(app.handler);
    await signIn(other, "other@example.com");

    const forOther = await follow(other, await other.get((await request({ id_token_hint: memberToken })).url));
    const forMember = await follow(member, await member.get((await request({ id_token_hint: memberToken })).url));

    // The browser holds no account the hint names, so it is asked to sign in, and a sign-in as someone else is
    // refused.
    expect(await forOther.clone().text()).toContain('action="/login"');
    expect(atApp(await logIn(other, forOther, "other@example.com")).get("error")).toBe("login_required");
    expect(atApp(forMember).get("code")).not.toBeNull();
  });

  it("shouldGoOnAsTheAccountAnIdTokenHintNamesAmongSeveral", async () => {
    const app = await instance();
    const member = await addUser(app);
    await addUser(app, { email: "other@example.com" });
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const memberToken = (await signInToApp(app, browser)).id_token;
    await addAccount(browser, "other@example.com");

    const { url, verifier } = await request({ id_token_hint: memberToken });
    const params = atApp(await follow(browser, await browser.get(url)));

    const tokens = (await (await exchange(app, params.get("code") ?? "", verifier)).json()) as Tokens;
    expect((await verifyIdToken(app, tokens.id_token))["sub"]).toBe(member.id);
  });

  it("shouldReportWhenTheUserSignedInNotWhenTheAppAsked", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    app.clock.now += 600;

    const tokens = await signInToApp(app, browser);

    expect((await verifyIdToken(app, tokens.id_token))["auth_time"]).toBe(START);
  });

  it("shouldSignInToAnAppOnAnInstanceWhoseClockIsBehindTheOneThatSignedIn", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    // The next requests reach an instance whose clock is a second behind the one that signed in.
    app.clock.now -= 1;

    const { url, verifier } = await request();
    const params = atApp(await follow(browser, await browser.get(url)));

    const tokens = (await (await exchange(app, params.get("code") ?? "", verifier)).json()) as Tokens;
    expect((await verifyIdToken(app, tokens.id_token))["auth_time"]).toBe(START - 1);
  });

  it("shouldFinishPromptLoginSignedInOnAnInstanceWhoseClockIsBehindTheOneThatStartedIt", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    const { url, verifier } = await request({ prompt: "login" });
    const login = await follow(browser, await browser.get(url));
    const flow = /name="flow" value="([^"]+)"/.exec(await login.text())?.[1] ?? "";
    const form = await browser.get(`/login?flow=${flow}`);

    // The sign-in reaches an instance whose clock is a second behind the one that started the flow.
    app.clock.now -= 1;
    const signedIn = await browser.post("/login", {
      csrf: csrfOf(await form.text()),
      email: "member@example.com",
      password: PASSWORD,
      flow,
    });
    app.clock.now += 1;
    const params = atApp(await follow(browser, signedIn));

    const tokens = (await (await exchange(app, params.get("code") ?? "", verifier)).json()) as Tokens;
    expect((await verifyIdToken(app, tokens.id_token))["auth_time"]).toBe(START);
  });

  it("shouldFinishMaxAgeZeroSignedInOnAnInstanceWhoseClockIsBehindTheOneThatStartedIt", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    const { url, verifier } = await request({ max_age: "0" });
    const login = await follow(browser, await browser.get(url));
    const flow = /name="flow" value="([^"]+)"/.exec(await login.text())?.[1] ?? "";
    const form = await browser.get(`/login?flow=${flow}`);

    // The sign-in reaches an instance whose clock is a second behind the one that started the flow.
    app.clock.now -= 1;
    const signedIn = await browser.post("/login", {
      csrf: csrfOf(await form.text()),
      email: "member@example.com",
      password: PASSWORD,
      flow,
    });
    app.clock.now += 1;
    const params = atApp(await follow(browser, signedIn));

    const tokens = (await (await exchange(app, params.get("code") ?? "", verifier)).json()) as Tokens;
    expect((await verifyIdToken(app, tokens.id_token))["auth_time"]).toBe(START);
  });

  it("shouldLetOnlyTheListedUsersAndRolesUseARestrictedApp", async () => {
    const app = await instance();
    const user = await addUser(app);
    const role = {
      id: randomId(),
      name: "editors",
      description: "",
      permissions: [],
      isBuiltin: false,
      requiresMfa: false,
      createdAt: START,
      updatedAt: START,
    };
    await app.store.roles.create(role, audit("role.created"));
    await addApp(app, { access: "restricted", allowedRoleIds: [role.id], isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    const refused = await follow(browser, await browser.get((await request()).url));
    expect(refused.status).toBe(403);
    expect(await refused.clone().text()).toContain("Your account cannot use Notes.");
    expect(atApp(await answer(browser, refused, "deny")).get("error")).toBe("access_denied");

    await app.store.users.setRoles(user.id, [role.id], audit("user.updated"));
    const allowed = await follow(browser, await browser.get((await request()).url));
    expect(atApp(allowed).get("code")).not.toBeNull();
  });

  it("shouldNotRedirectToADisabledApp", async () => {
    const app = await instance();
    await addApp(app, { isEnabled: false });

    const response = await new Browser(app.handler).get((await request()).url);

    expect(response.status).toBe(400);
    expect(response.headers.get("Location")).toBeNull();
    expect(await response.text()).toContain("Invalid sign-in link");
  });

  it("shouldBindAFlowToTheBrowserThatStartedIt", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const victim = new Browser(app.handler);
    const started = await new Browser(app.handler).get((await request()).url);
    const location = started.headers.get("Location") ?? "";
    expect(location).toMatch(/^\/login\?flow=/);
    await signIn(victim, "member@example.com");

    const response = await victim.get(location.replace("/login", "/authorize/continue"));

    expect(response.status).toBe(400);
    expect(response.headers.get("Location")).toBeNull();
  });

  it("shouldReleaseRolesOnlyWithTheRolesScope", async () => {
    const app = await instance();
    const user = await addUser(app);
    const role = {
      id: randomId(),
      name: "editors",
      description: "",
      permissions: [],
      isBuiltin: false,
      requiresMfa: false,
      createdAt: START,
      updatedAt: START,
    };
    await app.store.roles.create(role, audit("role.created"));
    await app.store.users.setRoles(user.id, [role.id], audit("user.updated"));
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    const without = await signInToApp(app, browser);
    const withRoles = await signInToApp(app, browser, { scope: "openid roles" });

    expect(await userinfo(app, without.access_token)).not.toHaveProperty("roles");
    expect((await userinfo(app, withRoles.access_token))["roles"]).toEqual(["editors"]);
  });

  it("shouldRevokeTheGrantAndAuditAReplayedCode", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const { url, verifier } = await request();
    const code = atApp(await follow(browser, await browser.get(url))).get("code") ?? "";
    const tokens = (await (await exchange(app, code, verifier)).json()) as Tokens;

    const replay = await exchange(app, code, verifier);

    expect(replay.status).toBe(400);
    const revoked = await app.handler(
      new Request(`${ISSUER}/userinfo`, { headers: { Authorization: `Bearer ${tokens.access_token}` } }),
    );
    expect(revoked.status).toBe(401);
    const entries = await app.store.audit.list({ action: "oidc.token_replayed", limit: 10, offset: 0 });
    expect(entries.items).toHaveLength(1);
    expect(entries.items[0]).toMatchObject({
      targetType: "app",
      targetId: CLIENT_ID,
      details: { reason: "code_replayed" },
    });
  });

  // `purgeExpired` keeps a revoked grant's marker only as long as a first refresh token can live, which holds
  // only while rotation never extends a token past its grant's first one.
  it("shouldKeepTheFirstRefreshTokensEndThroughEveryRotation", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true, scopes: ["openid", "offline_access"] });
    // Spied before the first request, which builds the provider on the store's methods.
    const saved = vi.spyOn(app.store.oidc, "saveRefreshToken");
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const { url, verifier } = await request({ scope: "openid offline_access" });
    const code = atApp(await follow(browser, await browser.get(url))).get("code") ?? "";
    let tokens = (await (await exchange(app, code, verifier)).json()) as Tokens;

    for (let rotation = 0; rotation < 2; rotation += 1) {
      app.clock.now += 3600;
      // oxlint-disable-next-line no-await-in-loop -- each rotation spends the token the previous one issued.
      const response = await refresh(app, tokens.refresh_token ?? "");
      expect(response.status).toBe(200);
      // oxlint-disable-next-line no-await-in-loop -- as above.
      tokens = (await response.json()) as Tokens;
    }

    const expiries = saved.mock.calls.map(([, record]) => record.expiresAt);
    expect(expiries).toHaveLength(3);
    expect(expiries[2]).toBe(expiries[0]);
  });
});

describe("several accounts", () => {
  it("shouldAskWhichAccountWithTwoAndSignInToTheAppAsTheOneChosen", async () => {
    const app = await instance();
    const first = await addUser(app);
    const second = await addUser(app, { email: "other@example.com" });
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    await addAccount(browser, "other@example.com");

    const { url, verifier } = await request();
    const chooser = await follow(browser, await browser.get(url));
    const text = await chooser.clone().text();

    expect(text).toContain("Choose an account");
    expect(text).toContain("member@example.com");
    expect(text).toContain("other@example.com");
    expect(text).toMatch(/href="\/login\?flow=[\w-]+&amp;add=1"/);
    const sessions = await app.store.sessions.listForUser(second.id);
    const params = atApp(await choose(browser, chooser, sessions[0]?.id ?? ""));
    const tokens = (await (await exchange(app, params.get("code") ?? "", verifier)).json()) as Tokens;
    const idToken = await verifyIdToken(app, tokens.id_token);
    expect(idToken["sub"]).toBe(second.id);
    expect(idToken["sid"]).toBe(sessions[0]?.id);
    // Both accounts stay signed in.
    expect(await app.store.sessions.listForUser(first.id)).toHaveLength(1);
  });

  it("shouldAnswerPromptNoneWithAccountSelectionRequiredForTwoAccountsAndNoHint", async () => {
    const app = await instance();
    await addUser(app);
    await addUser(app, { email: "other@example.com" });
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    await addAccount(browser, "other@example.com");

    const silent = await follow(browser, await browser.get((await request({ prompt: "none" })).url));
    const hinted = await follow(
      browser,
      await browser.get((await request({ prompt: "none", login_hint: "Other@Example.com" })).url),
    );
    const unknown = await follow(
      browser,
      await browser.get((await request({ prompt: "none", login_hint: "nobody@example.com" })).url),
    );

    expect(atApp(silent).get("error")).toBe("account_selection_required");
    expect(atApp(hinted).get("code")).not.toBeNull();
    expect(atApp(unknown).get("error")).toBe("login_required");
  });

  it("shouldShowTheChooserForSelectAccountEvenWithOneAccount", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    const chooser = await follow(browser, await browser.get((await request({ prompt: "select_account" })).url));

    expect(await chooser.text()).toContain("Choose an account");
  });

  it("shouldRefuseToChooseAnAccountTheBrowserDoesNotHold", async () => {
    const app = await instance();
    await addUser(app);
    const stranger = await addUser(app, { email: "other@example.com" });
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const elsewhere = new Browser(app.handler);
    await signIn(elsewhere, "other@example.com");
    const [theirs] = await app.store.sessions.listForUser(stranger.id);
    expect(theirs).toBeDefined();

    const chooser = await follow(browser, await browser.get((await request({ prompt: "select_account" })).url));
    const response = await choose(browser, chooser, theirs?.id ?? "");

    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Choose an account");
  });

  it("shouldSignOutTheAccountThePageActsAsAndKeepTheOther", async () => {
    const app = await instance();
    const first = await addUser(app);
    const second = await addUser(app, { email: "other@example.com" });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    await addAccount(browser, "other@example.com");

    const response = await browser.submit("/u/1/", {}, "/u/1/signout");

    expect(response.headers.get("Location")).toBe("/");
    expect(await app.store.sessions.listForUser(second.id)).toHaveLength(0);
    expect(await app.store.sessions.listForUser(first.id)).toHaveLength(1);
    expect(await (await browser.get("/")).text()).toContain("member@example.com");
  });
});

describe("second factor", () => {
  it("shouldAskForTheCodeInsideTheFlowAndReportItInTheIdToken", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const first = new Browser(app.handler);
    await signIn(first, "member@example.com");
    const { secret } = await enroll(app, first);
    const browser = new Browser(app.handler);
    const { url, verifier } = await request();

    const login = await follow(browser, await browser.get(url));
    const flow = /name="flow" value="([^"]+)"/.exec(await login.text())?.[1] ?? "";
    const form = await browser.get(`/login?flow=${flow}`);
    const password = await browser.post("/login", {
      csrf: csrfOf(await form.text()),
      email: "member@example.com",
      password: PASSWORD,
      flow,
    });
    const location = password.headers.get("Location") ?? "";
    expect(location.startsWith("/login/code?sign_in=")).toBe(true);
    const codePage = await browser.get(location);
    expect(codePage.headers.get("Content-Security-Policy")).toContain("form-action 'self' https://notes.example;");
    expect(await codePage.text()).toContain("Sign in to continue to Notes.");
    const done = await enterCode(browser, location, await codeAt(app, secret));
    expect(done.headers.get("Location")).toBe(`/authorize/continue?flow=${flow}`);
    const code = atApp(await follow(browser, done)).get("code") ?? "";
    const tokens = (await (await exchange(app, code, verifier)).json()) as Tokens;

    expect(await verifyIdToken(app, tokens.id_token)).toMatchObject({ amr: ["pwd", "otp", "mfa"] });
  });
});

describe("another site's POST", () => {
  // A browser sends no `SameSite=Lax` cookie with another site's `POST`, so the request is repeated as a `GET`,
  // which carries the session.
  it.each(["/authorize", "/logout"])("shouldRepeatAPostTo%sAsAGet", async (path) => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const fields = new URL((await request()).url, ISSUER).searchParams;

    const response = await app.handler(
      new Request(`${ISSUER}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "Sec-Fetch-Site": "cross-site" },
        body: fields,
      }),
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`${path}?${fields.toString()}`);
  });

  it("shouldSignInFromAPostedRequestWithTheSessionOfTheGet", async () => {
    const app = await instance();
    await addUser(app);
    await addApp(app, { isFirstParty: true });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const fields = new URL((await request()).url, ISSUER).searchParams;
    const posted = await app.handler(
      new Request(`${ISSUER}/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "Sec-Fetch-Site": "cross-site" },
        body: fields,
      }),
    );

    const response = await follow(browser, posted);

    expect(atApp(response).get("code")).not.toBeNull();
  });
});

describe("protocol endpoints", () => {
  it("shouldAdvertiseOnlyTheScopesGrantsAndAuthMethodsAnAppCanUse", async () => {
    const app = await instance();

    const response = await app.handler(new Request(`${ISSUER}/.well-known/openid-configuration`));

    // A library that reads discovery must not pick something no app registered in the dashboard can be allowed.
    expect(await response.json()).toMatchObject({
      scopes_supported: ["openid", "profile", "email", "offline_access", "roles"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
      revocation_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    });
  });

  it("shouldPublishDiscoveryOnTheIssuerWithoutCookies", async () => {
    const app = await instance();

    // Whatever host the request reached, the document names the issuer's.
    const response = await app.handler(new Request("http://10.0.0.5:3000/.well-known/openid-configuration"));

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.json()).toMatchObject({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/authorize`,
      token_endpoint: `${ISSUER}/token`,
      end_session_endpoint: `${ISSUER}/logout`,
      jwks_uri: `${ISSUER}/jwks`,
    });
  });

  it("shouldServeTheProtocolOnAnHttpLocalhostIssuerInDevMode", async () => {
    const store = createSqliteStore({ path: ":memory:" });
    await store.migrate();
    const issuer = "http://localhost:3000";
    const handler = createHandler({
      config: { issuer, secret: "s".repeat(44), isDevMode: true },
      store,
      logger: { error: () => undefined },
      announce: () => undefined,
    });

    const discovery = await handler(new Request(`${issuer}/.well-known/openid-configuration`));
    const jwks = await handler(new Request(`${issuer}/jwks`));

    expect(discovery.status).toBe(200);
    expect(await discovery.json()).toMatchObject({ issuer, token_endpoint: `${issuer}/token` });
    expect(jwks.status).toBe(200);
  });
});

describe("logout", () => {
  it("shouldSignOutAtOnceForTheSessionsIdTokenAndTellTheApps", async () => {
    const app = await instance();
    const user = await addUser(app);
    await addApp(app, { isFirstParty: true, backchannelLogoutUri: BACKCHANNEL_URI });
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const [session] = await app.store.sessions.listForUser(user.id);
    const tokens = await signInToApp(app, browser);

    const query = new URLSearchParams({
      id_token_hint: tokens.id_token,
      post_logout_redirect_uri: LOGOUT_URI,
      state: "s1",
    });
    const response = await browser.get(`/logout?${query}`);

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(`${LOGOUT_URI}?state=s1`);
    expect(await app.store.sessions.listForUser(user.id)).toEqual([]);
    expect(browser.cookies.has("__Host-symbolon")).toBe(false);
    expect(app.sent.map((sent) => sent.url)).toEqual([BACKCHANNEL_URI]);
    const logoutToken = new URLSearchParams(await app.sent[0]?.text()).get("logout_token") ?? "";
    const payload: unknown = JSON.parse(new TextDecoder().decode(decodeBase64Url(logoutToken.split(".")[1] ?? "")));
    expect(payload).toMatchObject({ sub: user.id, sid: session?.id, aud: CLIENT_ID });
  });

  it("shouldAskBeforeSigningOutWithoutAnIdToken", async () => {
    const app = await instance();
    const user = await addUser(app);
    await addApp(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    const query = new URLSearchParams({ client_id: CLIENT_ID, post_logout_redirect_uri: LOGOUT_URI, state: "s2" });
    const confirm = await browser.get(`/logout?${query}`);
    expect(confirm.status).toBe(200);
    expect(await app.store.sessions.listForUser(user.id)).toHaveLength(1);
    expect(confirm.headers.get("Content-Security-Policy")).toContain("form-action 'self' https://notes.example;");
    const text = await confirm.text();
    expect(text).toContain("Notes asked to sign you out.");
    const flow = /name="flow" value="([^"]+)"/.exec(text)?.[1] ?? "";

    const response = await browser.post("/signout", { csrf: csrfOf(text), flow });

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`${LOGOUT_URI}?state=s2`);
    expect(await app.store.sessions.listForUser(user.id)).toEqual([]);
  });

  it("shouldSignOutEvenWhenAnAppFailsItsBackchannelLogout", async () => {
    const app = await instance();
    const user = await addUser(app);
    await addApp(app, { isFirstParty: true, backchannelLogoutUri: BACKCHANNEL_URI });
    app.respond = async () => {
      throw new TypeError("fetch failed");
    };
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    await signInToApp(app, browser);

    const response = await browser.submit("/", {}, "/signout");

    expect(response.headers.get("Location")).toBe("/login?done=signedOut");
    expect(app.sent).toHaveLength(1);
    expect(await app.store.sessions.listForUser(user.id)).toEqual([]);
  });
});

describe("account page", () => {
  it("shouldTellTheAppsOfADeviceTheUserSignsOut", async () => {
    const app = await instance();
    const user = await addUser(app);
    await addApp(app, { isFirstParty: true, backchannelLogoutUri: BACKCHANNEL_URI });
    const browser = new Browser(app.handler);
    const other = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    await signIn(other, "member@example.com");
    await signInToApp(app, other);
    const sessions = await app.store.sessions.listForUser(user.id);
    const [otherSession] = await Promise.all(
      sessions.map(async (session) =>
        (await app.store.oidc.clientsForSession(session.id)).length > 0 ? session : undefined,
      ),
    ).then((found) => found.filter((session) => session !== undefined));

    const response = await browser.submit("/", {}, "/account/sessions/end-others");

    expect(response.headers.get("Location")).toBe("/?done=otherSessionsEnded");
    expect(app.sent.map((sent) => sent.url)).toEqual([BACKCHANNEL_URI]);
    const logoutToken = new URLSearchParams(await app.sent[0]?.text()).get("logout_token") ?? "";
    const payload: unknown = JSON.parse(new TextDecoder().decode(decodeBase64Url(logoutToken.split(".")[1] ?? "")));
    expect(payload).toMatchObject({ sub: user.id, sid: otherSession?.id, aud: CLIENT_ID });
  });
});

describe("toClientRecord", () => {
  const base = {
    clientId: CLIENT_ID,
    name: "Notes",
    type: "confidential",
    authMethod: "client_secret_post",
    redirectUris: [REDIRECT_URI],
    postLogoutRedirectUris: [],
    scopes: ["openid"],
    ttl: {},
    isEnabled: true,
    isFirstParty: false,
    requirePkce: true,
    access: "all",
    allowedRoleIds: [],
    allowedUserIds: [],
    secrets: [{ id: "s1", hash: "digest", hint: "abcd", createdAt: START }],
    createdAt: START,
    updatedAt: START,
  } satisfies App;

  // Invariant 8: an app the admin disabled, or one that cannot authenticate, signs no one in.
  it("shouldGiveNoClientForADisabledAppOrOneWithoutASecret", () => {
    expect(toClientRecord({ ...base, isEnabled: false })).toBeUndefined();
    expect(toClientRecord({ ...base, secrets: [] })).toBeUndefined();
  });

  it("shouldMapAuthLifetimesAndLogout", () => {
    expect(toClientRecord({ ...base, ttl: { accessToken: 300 }, backchannelLogoutUri: BACKCHANNEL_URI })).toEqual({
      clientId: CLIENT_ID,
      redirectUris: [REDIRECT_URI],
      scopes: ["openid"],
      auth: { method: "client_secret_post", secretHashes: ["digest"] },
      postLogoutRedirectUris: [],
      ttl: { accessToken: 300 },
      requirePkce: true,
      backchannelLogout: { uri: BACKCHANNEL_URI },
    });
    expect(toClientRecord({ ...base, requirePkce: false })?.requirePkce).toBe(false);
    // A public app has nothing but PKCE to prove the code is its own.
    expect(toClientRecord({ ...base, type: "public", authMethod: "none", requirePkce: false })?.requirePkce).toBe(true);
    expect(toClientRecord({ ...base, type: "public", authMethod: "none", secrets: [] })?.auth).toEqual({
      method: "none",
    });
  });
});
