import { randomId } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import {
  addUser,
  Browser,
  codeAt,
  csrfOf,
  enterCode,
  instance,
  PASSWORD,
  signIn,
  START,
  type Instance,
} from "../tests/browser";
import { MFA_REQUIRED_SETTING } from "./mfa";
import { SESSION_SETTING } from "./sessions";
import { DEVICE_COOKIE, SESSION_COOKIE } from "./web/cookies";

const audit = { id: "", at: START, action: "test", actor: { type: "system" as const } };

/** Signs in to one more account from the account picker's "Use another account". */
async function addAccount(browser: Browser, email: string): Promise<Response> {
  const form = await browser.get("/login?add=1");
  return browser.post("/login", { csrf: csrfOf(await form.text()), email, password: PASSWORD });
}

/** Lets a browser hold at most `limit` accounts. */
async function setLimit(app: Instance, limit: number): Promise<void> {
  await app.store.settings.set(
    SESSION_SETTING,
    { idleSeconds: 14 * 86_400, absoluteSeconds: 30 * 86_400, accountLimit: limit },
    { ...audit, id: randomId() },
  );
}

/** A browser signed in to `member@example.com` first and `other@example.com` second. */
async function twoAccounts(app: Instance): Promise<Browser> {
  await addUser(app);
  await addUser(app, { email: "other@example.com" });
  const browser = new Browser(app.handler);
  await signIn(browser, "member@example.com");
  expect((await addAccount(browser, "other@example.com")).status).toBe(303);
  return browser;
}

describe("account paths", () => {
  it("shouldActAsTheAccountAtThePositionThePathNamesAndKeepItInLinks", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);

    const first = await (await browser.get("/")).text();
    const second = await (await browser.get("/u/1/")).text();

    expect(first).toContain('value="member@example.com"');
    expect(second).toContain('value="other@example.com"');
    expect(second).toContain('href="/u/1/account/export"');
    expect(second).toContain('action="/u/1/signout"');
    // The switcher links each account at its own position, the first without a prefix.
    const switcherLinks = (page: string): string[] =>
      [...page.matchAll(/class="menu-item menu-account"\s+href="([^"]*)"/g)].map((match) => match[1] ?? "");
    expect(switcherLinks(first)).toEqual(["/", "/u/1/"]);
    expect(switcherLinks(second)).toEqual(["/", "/u/1/"]);
  });

  it("shouldSendAPathForAPositionWithNoAccountToTheFirstAccount", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    const response = await browser.get("/u/3/?tab=x");

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/?tab=x");
  });

  it("shouldNotServeAFlowPageOrAnUnknownPositionUnderAPrefix", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);

    expect((await browser.get("/u/1/authorize")).status).toBe(404);
    expect((await browser.get("/u/1/logout")).status).toBe(404);
    expect((await browser.get("/u/20/")).status).toBe(404);
    expect((await browser.get("/u/01/")).status).toBe(404);
  });

  it("shouldRefuseAFormMadeForAnotherAccountAtThatPositionBeforeOneSignedOut", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);
    await addUser(app, { email: "third@example.com" });
    expect((await addAccount(browser, "third@example.com")).status).toBe(303);
    // A tab shows the second account's page; the first account signs out in another, so the third moves to 1.
    const stale = csrfOf(await (await browser.get("/u/1/")).text());
    await browser.submit("/", {}, "/signout");

    const response = await browser.post("/u/1/account/profile", { csrf: stale, name: "Changed" });

    expect(response.status).toBe(403);
    const third = await app.store.users.findByEmail("third@example.com");
    expect(third?.user.name).toBe("Member");
  });

  it("shouldRenewAnAccountAlreadySignedInInPlaceRatherThanAddItTwice", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);

    const before = browser.cookies.get(SESSION_COOKIE)?.split(".");
    const other = await app.store.users.findByEmail("other@example.com");
    const [session] = await app.store.sessions.listForUser(other?.user.id ?? "");
    app.clock.now += 60;

    const again = await addAccount(browser, "other@example.com");

    expect(again.headers.get("Location")).toBe("/u/1/");
    const after = browser.cookies.get(SESSION_COOKIE)?.split(".");
    expect(after).toHaveLength(2);
    expect(after?.[1]).not.toBe(before?.[1]);
    const [renewed] = await app.store.sessions.listForUser(other?.user.id ?? "");
    expect(renewed?.id).toBe(session?.id);
    expect(renewed?.authTime).toBeGreaterThan(session?.authTime ?? Infinity);
  });
});

describe("account limit", () => {
  it("shouldRefuseOneAccountMoreThanTheLimitBeforeCheckingThePassword", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);
    await setLimit(app, 2);
    await addUser(app, { email: "third@example.com" });
    const before = app.hasher.checked.length;

    const refused = await addAccount(browser, "third@example.com");

    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("the most it can hold");
    expect(app.hasher.checked).toHaveLength(before);
    expect(browser.cookies.get(SESSION_COOKIE)?.split(".")).toHaveLength(2);
    // An account already in the browser still signs in.
    expect((await addAccount(browser, "member@example.com")).status).toBe(303);
  });

  it("shouldKeepWhereTheSignInWasGoingOnThePageThatRefusesIt", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);
    await setLimit(app, 2);
    await addUser(app, { email: "third@example.com" });
    const form = await browser.get("/login?add=1&next=%2Faccount%2Fexport");

    const refused = await browser.post("/login", {
      csrf: csrfOf(await form.text()),
      email: "third@example.com",
      password: PASSWORD,
      next: "/account/export",
    });

    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain('name="next" value="/account/export"');
  });

  it("shouldNotSetUpAnAuthenticatorWhenTheBrowserFilledUpDuringTheSignIn", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);
    const third = await addUser(app, { email: "third@example.com" });
    await app.store.settings.set(MFA_REQUIRED_SETTING, true);
    const location = (await addAccount(browser, "third@example.com")).headers.get("Location") ?? "";
    expect(location).toMatch(/^\/login\/setup\?sign_in=/);
    const setup = await (await browser.get(location)).text();
    const secret = /id="totp-key">([^<]+)</.exec(setup)?.[1]?.replaceAll(" ", "") ?? "";
    // Another tab signs in to one more account meanwhile, or an admin lowers the limit.
    await setLimit(app, 2);

    const refused = await enterCode(browser, location, await codeAt(app, secret));

    expect(refused.status).toBe(409);
    expect((await app.store.mfa.findTotp(third.id))?.isConfirmed).not.toBe(true);
    expect(browser.cookies.get(SESSION_COOKIE)?.split(".")).toHaveLength(2);
  });
});

describe("deleting one of several accounts", () => {
  it("shouldLinkTheSignInWithoutAPositionTheDeletedAccountNoLongerHas", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);

    const done = await browser.submit("/u/1/account/delete", { confirm: "other@example.com", password: PASSWORD });

    expect(done.status).toBe(200);
    const text = await done.text();
    expect(text).toContain('href="/login"');
    expect(text).not.toContain("/u/1/login");
    expect(browser.cookies.get(SESSION_COOKIE)?.split(".")).toHaveLength(1);
  });
});

describe("signing out several accounts", () => {
  it("shouldSignOutEveryAccountWhenAskedForAll", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);

    const member = await app.store.users.findByEmail("member@example.com");
    const other = await app.store.users.findByEmail("other@example.com");
    expect(member).toBeDefined();
    expect(other).toBeDefined();

    const response = await browser.submit("/", { all: "1" }, "/signout");

    expect(response.headers.get("Location")).toBe("/login?done=signedOut");
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(await app.store.sessions.listForUser(member?.user.id ?? "")).toHaveLength(0);
    expect(await app.store.sessions.listForUser(other?.user.id ?? "")).toHaveLength(0);
  });

  it("shouldKeepAnEntryForEachAccountThatSignedInInTheDeviceCookie", async () => {
    const app = await instance();
    const browser = await twoAccounts(app);

    expect(browser.cookies.get(DEVICE_COOKIE)?.split(".")).toHaveLength(2);
  });
});
