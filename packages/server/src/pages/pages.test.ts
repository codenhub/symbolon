import { randomId } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { addUser, Browser, csrfOf, instance, PASSWORD, signIn, START } from "../../tests/browser";
import { SESSION_ABSOLUTE_SECONDS, SESSION_IDLE_SECONDS } from "../sessions";

function setupToken(announced: readonly string[]): string {
  const token = /setup token: (\S+)$/.exec(announced.at(-1) ?? "")?.[1];
  if (token === undefined) {
    throw new Error("No setup token was announced.");
  }
  return token;
}

describe("setup", () => {
  it("shouldAnnounceOneTokenAndCreateTheOwnerWithIt", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);

    const form = await browser.get("/setup");
    await browser.get("/setup");

    expect(form.status).toBe(200);
    expect(app.announced).toHaveLength(1);
    const response = await browser.post("/setup", {
      csrf: csrfOf(await form.text()),
      token: setupToken(app.announced),
      name: "Ada <b>",
      email: " Ada@Example.COM ",
      password: PASSWORD,
      confirm: PASSWORD,
    });

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/");
    const owner = await app.store.users.findByEmail("ada@example.com");
    expect(owner?.user.name).toBe("Ada <b>");
    expect((await app.store.users.rolesOf(owner?.user.id ?? "")).map((role) => role.id)).toEqual(["owner"]);
    const home = await (await browser.get("/")).text();
    expect(home).toContain("Ada &lt;b&gt;");
    expect(home).not.toContain("Ada <b>");
    expect((await browser.get("/setup")).headers.get("Location")).toBe("/");
  });

  it("shouldKeepTheTokenWhenAnotherFieldIsWrong", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);
    await browser.get("/setup");
    const token = setupToken(app.announced);

    const response = await browser.submit("/setup", {
      token,
      name: "",
      email: "ada@example.com",
      password: PASSWORD,
      confirm: `${PASSWORD}!`,
    });

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("The passwords are not the same.");
    expect(await app.store.oneTimeTokens.hasLive("setup", START)).toBe(true);
  });

  it("shouldRefuseAWrongTokenAndAnnounceANewOneOnceTheOldExpired", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);
    await browser.get("/setup");
    app.clock.now += 3600;
    const fields = {
      token: "not-the-token",
      name: "",
      email: "ada@example.com",
      password: PASSWORD,
      confirm: PASSWORD,
    };

    const response = await browser.submit("/setup", fields);

    expect(response.status).toBe(400);
    expect(await app.store.users.hasOwner()).toBe(false);
    expect(app.announced).toHaveLength(2);
  });

  it("shouldRefuseAShortPassword", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);
    await browser.get("/setup");

    const response = await browser.submit("/setup", {
      token: setupToken(app.announced),
      name: "",
      email: "ada@example.com",
      password: "short",
      confirm: "short",
    });

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Use at least 12 characters.");
  });
});

describe("login", () => {
  it("shouldSignInWithASessionCookieOnlyThisHostReadsOverHttps", async () => {
    const app = await instance();
    const user = await addUser(app);
    const browser = new Browser(app.handler);

    const response = await signIn(browser, "Member@Example.com", PASSWORD, "/account?tab=1");

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/account?tab=1");
    const cookie = response.headers.getSetCookie().find((header) => header.startsWith("__Host-symbolon="));
    expect(cookie).toMatch(/; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/);
    expect(cookie).toContain(`Max-Age=${SESSION_ABSOLUTE_SECONDS}`);
    const sessions = await app.store.sessions.listForUser(user.id);
    expect(sessions.map((session) => session.amr)).toEqual([["pwd"]]);
    // The store keeps the cookie's digest, never the value.
    expect(JSON.stringify(sessions)).not.toContain(browser.cookies.get("__Host-symbolon"));
  });

  it("shouldAnswerAMissingAccountAsAWrongPasswordAfterTheSameCheck", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler);

    const wrong = await signIn(browser, "member@example.com", `${PASSWORD}!`);
    const missing = await signIn(browser, "nobody@example.com", PASSWORD);

    expect(missing.status).toBe(wrong.status);
    const text = async (response: Response): Promise<string> =>
      (await response.text()).replaceAll(/value="[^"]*@example\.com"/g, "");
    expect(await text(missing)).toBe(await text(wrong));
    // Both checked a password against a hash: the account's, then the dummy one.
    expect(app.hasher.checked).toHaveLength(2);
    const audit = await app.store.audit.list({ action: "user.sign_in_failed", limit: 10, offset: 0 });
    // Entries of the same second are ordered by their random ids.
    expect(audit.items.map((entry) => entry.details?.["reason"]).toSorted()).toEqual([
      "unknown_account",
      "wrong_password",
    ]);
  });

  it("shouldSayAnAccountIsDisabledOnlyToSomeoneWithItsPassword", async () => {
    const app = await instance();
    await addUser(app, { status: "disabled" });
    const browser = new Browser(app.handler);

    const wrong = await signIn(browser, "member@example.com", `${PASSWORD}!`);
    const right = await signIn(browser, "member@example.com", PASSWORD);

    expect(await wrong.text()).not.toContain("disabled");
    expect(right.status).toBe(403);
    expect(await right.text()).toContain("This account is disabled.");
    expect(browser.cookies.has("__Host-symbolon")).toBe(false);
  });

  it.each(["//evil.example/", "https://evil.example/", "/\\evil.example", "/\tevil"])(
    "shouldNeverRedirectOffTheInstanceTo%s",
    async (next) => {
      const app = await instance();
      await addUser(app);

      const response = await signIn(new Browser(app.handler), "member@example.com", PASSWORD, next);

      expect(response.headers.get("Location")).toBe("/");
    },
  );

  it("shouldReplaceAWeakHashWithoutEndingOtherSessions", async () => {
    const app = await instance();
    const user = await addUser(app, {}, `$test$v1$${PASSWORD}`);
    await signIn(new Browser(app.handler), "member@example.com");

    await signIn(new Browser(app.handler), "member@example.com");

    expect((await app.store.users.findById(user.id))?.passwordHash).toBe(`$test$v2$${PASSWORD}`);
    expect(await app.store.sessions.listForUser(user.id)).toHaveLength(2);
  });

  it("shouldGiveANewSessionAtEachSignIn", async () => {
    const app = await instance();
    const user = await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const first = browser.cookies.get("__Host-symbolon");

    await browser.submit("/", { email: "member@example.com", password: PASSWORD }, "/login");

    expect(browser.cookies.get("__Host-symbolon")).not.toBe(first);
    expect(await app.store.sessions.listForUser(user.id)).toHaveLength(1);
  });
});

describe("sessions", () => {
  it("shouldSendASignedOutVisitorToTheLoginPageAndBack", async () => {
    const app = await instance();

    const response = await new Browser(app.handler).get("/?a=1");

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/login?next=%2F%3Fa%3D1");
  });

  it("shouldEndASessionUnusedForTheIdleTimeout", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    app.clock.now += SESSION_IDLE_SECONDS - 1;
    expect((await browser.get("/")).status).toBe(200);

    app.clock.now += SESSION_IDLE_SECONDS - 1;
    expect((await browser.get("/")).status).toBe(200);
    app.clock.now += SESSION_IDLE_SECONDS;

    expect((await browser.get("/")).status).toBe(303);
    expect(browser.cookies.has("__Host-symbolon")).toBe(false);
  });

  it("shouldEndASessionAtItsAbsoluteEndHoweverMuchItIsUsed", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    const statuses: number[] = [];
    for (let day = 1; day < SESSION_ABSOLUTE_SECONDS / 86_400; day += 1) {
      app.clock.now += 86_400;
      // oxlint-disable-next-line no-await-in-loop -- each request depends on the clock the previous one saw.
      statuses.push((await browser.get("/")).status);
    }
    app.clock.now += 86_400;

    expect(new Set(statuses)).toEqual(new Set([200]));
    expect(app.clock.now).toBe(START + SESSION_ABSOLUTE_SECONDS);
    expect((await browser.get("/")).status).toBe(303);
  });

  it("shouldEndTheSessionOnSignOut", async () => {
    const app = await instance();
    const user = await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const cookie = browser.cookies.get("__Host-symbolon") ?? "";
    const account = await (await browser.get("/")).text();

    const response = await browser.submit("/", {}, "/signout");

    expect(
      /<header class="topbar compact">[\s\S]*?class="account-controls"[\s\S]*?popovertarget="account-menu"[\s\S]*?action="\/signout"[\s\S]*?Sign out[\s\S]*?<\/header>/.test(
        account,
      ),
    ).toBe(true);
    expect(response.headers.get("Location")).toBe("/login?done=signedOut");
    expect(await (await browser.get("/login?done=signedOut")).text()).toContain("You’re signed out.");
    expect(await (await browser.get("/login")).text()).not.toContain("You’re signed out.");
    expect(await app.store.sessions.listForUser(user.id)).toEqual([]);
    const replay = new Browser(app.handler);
    replay.cookies.set("__Host-symbolon", cookie);
    expect((await replay.get("/")).status).toBe(303);
  });

  it("shouldEndTheSessionsOfADisabledUser", async () => {
    const app = await instance();
    const user = await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    await app.store.users.update(user.id, { status: "disabled" }, START, {
      id: randomId(),
      at: START,
      action: "user.updated",
      actor: { type: "system" },
    });

    expect((await browser.get("/")).status).toBe(303);
  });
});

describe("csrf", () => {
  it("shouldRefuseAFormWithoutTheToken", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler);
    await browser.get("/login");

    const response = await browser.post("/login", { email: "member@example.com", password: PASSWORD });

    expect(response.status).toBe(403);
    expect(browser.cookies.has("__Host-symbolon")).toBe(false);
  });

  it("shouldRefuseATokenMadeForAnotherBrowser", async () => {
    const app = await instance();
    await addUser(app);
    const attacker = new Browser(app.handler);
    const victim = new Browser(app.handler);
    const token = csrfOf(await (await attacker.get("/login")).text());
    await victim.get("/login");

    const response = await victim.post("/login", { csrf: token, email: "member@example.com", password: PASSWORD });

    expect(response.status).toBe(403);
  });

  it("shouldRefuseATokenOnceTheSessionChanged", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler);
    const before = csrfOf(await (await browser.get("/login")).text());
    await signIn(browser, "member@example.com");

    const response = await browser.post("/signout", { csrf: before });

    expect(response.status).toBe(403);
  });

  it("shouldAcceptTheNullOriginABrowserSendsUnderNoReferrer", async () => {
    // A form POST from a page with `Referrer-Policy: no-referrer` has an opaque origin, per the Fetch standard.
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler);
    const token = csrfOf(await (await browser.get("/login")).text());

    const response = await browser.post(
      "/login",
      { csrf: token, email: "member@example.com", password: PASSWORD },
      { Origin: "null", "Sec-Fetch-Site": "same-origin" },
    );

    expect(response.status).toBe(303);
  });

  it.each<Record<string, string>>([
    { "Sec-Fetch-Site": "cross-site" },
    { "Sec-Fetch-Site": "same-site" },
    { Origin: "https://evil.example" },
    { Origin: "null", "Sec-Fetch-Site": "cross-site" },
  ])("shouldRefuseARequestFromAnotherSiteEvenWithTheToken %o", async (headers) => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler);
    const token = csrfOf(await (await browser.get("/login")).text());

    const response = await browser.post(
      "/login",
      { csrf: token, email: "member@example.com", password: PASSWORD },
      headers,
    );

    expect(response.status).toBe(403);
  });

  it("shouldRefuseABodyThatIsNotAForm", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);

    const response = await browser.post("/login", {}, { "Content-Type": "application/json" });

    expect(response.status).toBe(415);
  });

  it("shouldRefuseAnOversizedForm", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);

    const response = await browser.post("/login", { padding: "x".repeat(20_000) });

    expect(response.status).toBe(413);
  });
});

describe("pages", () => {
  it("shouldTitleAnUnknownAddressPageNotFound", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);

    const response = await browser.get("/no-such-page");

    expect(response.status).toBe(404);
    expect(await response.text()).toContain(">Page not found</h1>");
  });

  it("shouldOfferTheNextStepOnAnErrorPage", async () => {
    const app = await instance();
    const anonymous = new Browser(app.handler);
    await addUser(app);
    const member = new Browser(app.handler);
    await signIn(member, "member@example.com");

    const signedOut = await (await anonymous.get("/no-such-page")).text();
    // An unknown address answers without reading the session, so a page a member may not use stands in.
    const forbidden = await member.get("/admin/users");
    const signedIn = await forbidden.text();

    expect(signedOut).toContain('class="ill');
    // Read before the session, an unknown address offers the start page, which signs in whoever is signed out.
    expect(signedOut).toMatch(/<a class="btn primary" href="\/">[\s\S]*?Back to start/);
    expect(await (await member.get("/no-such-page")).text()).not.toContain('href="/login"');
    expect(await (await anonymous.get("/logout")).text()).toMatch(/<a class="btn primary" href="\/login">/);
    expect(forbidden.status).toBe(403);
    expect(signedIn).toMatch(/<a class="btn secondary" href="\/">[\s\S]*?Back to your account/);
  });

  it("shouldOfferToSignInAgainOnceSignedOut", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);

    const page = await (await browser.get("/logout")).text();

    expect(page).toContain(">Signed out</h1>");
    expect(page).toMatch(/<a class="btn primary" href="\/login">[\s\S]*?Sign in again/);
  });

  it("shouldServeTheStylesheetForGoodAndNothingElseUnderAssets", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);
    const page = await (await browser.get("/login")).text();
    const path = /href="(\/assets\/styles-[\w-]+\.css)"/.exec(page)?.[1] ?? "";

    const styles = await browser.get(path);

    expect(styles.status).toBe(200);
    expect(styles.headers.get("Content-Type")).toBe("text/css; charset=utf-8");
    expect(styles.headers.get("Cache-Control")).toContain("immutable");
    expect((await browser.get("/assets/styles-0000.css")).status).toBe(404);
  });

  it("shouldServeTheDefaultFaviconLinkedFromPages", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);
    const page = await (await browser.get("/login")).text();
    const icon = await browser.get("/assets/favicon.svg");

    expect(icon.status).toBe(200);
    expect(icon.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(icon.headers.get("Cache-Control")).toBe("public, max-age=2592000");
    expect(icon.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(icon.headers.has("Set-Cookie")).toBe(false);
    expect(await icon.text()).toMatch(/^<svg[^>]+>.*<rect.*<path.*<\/svg>$/);
    expect(page).toContain('<link rel="icon" href="/assets/favicon.svg" />');
  });

  it("shouldServeTheInterfaceFontTheStylesheetNamesForGood", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);
    const page = await (await browser.get("/login")).text();
    const stylesheet = /href="(\/assets\/styles-[\w-]+\.css)"/.exec(page)?.[1] ?? "";
    const css = await (await browser.get(stylesheet)).text();
    const path = /url\((\/assets\/inter-[\da-f]{16}\.woff2)\)/.exec(css)?.[1] ?? "";

    const font = await browser.get(path);
    const bytes = new Uint8Array(await font.arrayBuffer());

    expect(font.status).toBe(200);
    expect(font.headers.get("Content-Type")).toBe("font/woff2");
    expect(font.headers.get("Cache-Control")).toContain("immutable");
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("wOF2");
    expect((await browser.get("/assets/inter-0000000000000000.woff2")).status).toBe(404);
  });

  it("shouldServeTheScriptEveryPageLoadsForGoodAndNoOtherScript", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);
    const page = await (await browser.get("/login")).text();
    const path = /<script type="module" src="(\/assets\/script-[\da-f]{16}\.js)"><\/script>/.exec(page)?.[1] ?? "";

    const script = await browser.get(path);

    expect(script.status).toBe(200);
    expect(script.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(script.headers.get("Cache-Control")).toContain("immutable");
    expect(await script.text()).toContain("data-announcer");
    expect((await browser.get("/assets/script-0000000000000000.js")).status).toBe(404);
  });

  it("shouldMakeEveryPageNoStoreAndSetTheCsrfCookieOnPagesOnly", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);

    const health = await browser.get("/healthz");
    const login = await browser.get("/login");

    expect(health.headers.getSetCookie()).toEqual([]);
    expect(login.headers.get("Cache-Control")).toBe("no-store");
    expect(login.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^__Host-symbolon-csrf=[\w-]+; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/),
    ]);
  });

  it("shouldAnswerAWrongMethodWith405", async () => {
    const app = await instance();

    const response = await new Browser(app.handler).post("/healthz", {});

    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
  });

  it("shouldServeTheLoginPageInBrazilianPortugueseToAPortugueseBrowser", async () => {
    const app = await instance();

    const page = await (await new Browser(app.handler).get("/login", { "Accept-Language": "pt-BR, fr;q=0.5" })).text();

    expect(page).toMatch(/<html\b[^>]*\blang="pt-BR"[^>]*\bdir="ltr"/);
    expect(page).toContain(">Senha<");
  });

  it("shouldServeTheLoginPageInEnglishToABrowserAskingForAnotherLanguage", async () => {
    const app = await instance();

    const page = await (await new Browser(app.handler).get("/login", { "Accept-Language": "fr, de;q=0.5" })).text();

    expect(page).toMatch(/<html\b[^>]*\blang="en"[^>]*\bdir="ltr"/);
    expect(page).toContain(">Password<");
  });
});
