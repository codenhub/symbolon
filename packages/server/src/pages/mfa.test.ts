import { createSecretBox, createSigner, hashRecoveryCode, randomId, sha256, type Role } from "@symbolon/core";
import { describe, expect, it } from "vitest";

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
  recoveryCodesOf,
  signIn,
  START,
  type Instance,
} from "../../tests/browser";
import { MFA_FAILURE_WINDOW_SECONDS, MFA_REQUIRED_SETTING } from "../mfa";
import { RECENT_AUTH_SECONDS } from "../sessions";
import { DEVICE_COOKIE, SESSION_COOKIE } from "../web/cookies";

const audit = (action: string) => ({ id: randomId(), at: START, action, actor: { type: "system" as const } });

/** A user with an authenticator, set up from another browser, and a fresh browser that has not signed in. */
async function enrolledUser(app: Instance) {
  const user = await addUser(app);
  const first = new Browser(app.handler);
  await signIn(first, user.email);
  const { secret, codes } = await enroll(app, first);
  return { user, secret, codes, browser: new Browser(app.handler) };
}

/** Types the password and returns where the instance sent the browser. */
async function passwordStep(browser: Browser, email = "member@example.com"): Promise<string> {
  const response = await signIn(browser, email);
  expect(response.status).toBe(303);
  return response.headers.get("Location") ?? "";
}

/** Posts a code from a page opened earlier, as someone who kept the page open would. */
function postCode(browser: Browser, location: string, page: string, code: string): Promise<Response> {
  const url = new URL(location, ISSUER);
  return browser.post(url.pathname, { csrf: csrfOf(page), sign_in: url.searchParams.get("sign_in") ?? "", code });
}

async function requiringRole(app: Instance): Promise<Role> {
  const role: Role = {
    id: randomId(),
    name: "Staff",
    description: "",
    permissions: [],
    isBuiltin: false,
    requiresMfa: true,
    createdAt: START,
    updatedAt: START,
  };
  await app.store.roles.create(role, audit("role.created"));
  return role;
}

describe("second step", () => {
  it("shouldAskForACodeAfterThePasswordAndStartTheSessionOnlyThen", async () => {
    const app = await instance();
    const { user, secret, browser } = await enrolledUser(app);

    const location = await passwordStep(browser);

    expect(location).toMatch(/^\/login\/code\?sign_in=/);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    // Nor is the browser known to the address until the sign-in is done.
    expect(browser.cookies.has(DEVICE_COOKIE)).toBe(false);
    expect((await browser.get("/")).headers.get("Location")).toBe("/login?next=%2F");
    const done = await enterCode(browser, location, await codeAt(app, secret));
    expect(done.status).toBe(303);
    expect(browser.cookies.has(DEVICE_COOKIE)).toBe(true);
    expect(done.headers.get("Location")).toBe("/");
    expect((await browser.get("/")).status).toBe(200);
    const sessions = await app.store.sessions.listForUser(user.id);
    expect(sessions.map((session) => session.amr)).toContainEqual(["pwd", "otp", "mfa"]);
  });

  it("shouldRefuseACodeAlreadyUsed", async () => {
    const app = await instance();
    const { secret, browser } = await enrolledUser(app);
    const code = await codeAt(app, secret);
    await enterCode(browser, await passwordStep(browser), code);

    const other = new Browser(app.handler);
    const response = await enterCode(other, await passwordStep(other), code);

    expect(response.status).toBe(401);
    expect(await response.text()).toContain("That code is wrong or was already used.");
    expect(other.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("shouldTakeEachRecoveryCodeOnce", async () => {
    const app = await instance();
    const { user, codes, browser } = await enrolledUser(app);
    const [code = ""] = codes;

    expect(codes).toHaveLength(10);
    const first = await enterCode(browser, await passwordStep(browser), code.toUpperCase().replace("-", " "));
    expect(first.status).toBe(303);
    expect((await app.store.sessions.listForUser(user.id)).map((session) => session.amr)).toContainEqual([
      "pwd",
      "mfa",
    ]);
    expect(await app.store.mfa.countRecoveryCodes(user.id)).toBe(9);
    const used = await app.store.audit.list({ action: "user.recovery_code_used", limit: 10, offset: 0 });
    expect(used.items.map((entry) => entry.targetId)).toEqual([user.id]);
    const other = new Browser(app.handler);
    expect((await enterCode(other, await passwordStep(other), code)).status).toBe(401);
  });

  it("shouldOfferARecoveryCodeFieldThatTakesLettersAndAWayBack", async () => {
    const app = await instance();
    const { browser } = await enrolledUser(app);

    const page = await (await browser.get(await passwordStep(browser))).text();

    // The one-time code field brings up a number pad on phones, which has no letters for a recovery code.
    expect(page).toMatch(/<input[^>]*inputmode="numeric"/);
    const recovery = /<input[^>]*id="field-recovery-code"[^>]*>/.exec(page)?.[0] ?? "";
    expect(recovery).toContain('name="code"');
    expect(recovery).not.toContain("inputmode");
    expect(page).toContain('href="/login?next=%2F">Use another account</a>');
  });

  it("shouldEndTheSignInAfterFiveWrongCodes", async () => {
    const app = await instance();
    const { user, secret, browser } = await enrolledUser(app);
    const location = await passwordStep(browser);

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each attempt counts after the previous one.
      statuses.push((await enterCode(browser, location, "000000")).status);
    }

    expect(statuses).toEqual([401, 401, 401, 401, 429]);
    // The sign-in is over: even the right code is refused, and its page is gone.
    const csrf = csrfOf(await (await browser.get("/login")).text());
    const signInId = new URL(location, ISSUER).searchParams.get("sign_in") ?? "";
    const late = await browser.post("/login/code", { csrf, sign_in: signInId, code: await codeAt(app, secret) });
    expect(late.status).toBe(400);
    const failed = await app.store.audit.list({ action: "user.mfa_failed", limit: 10, offset: 0 });
    expect(failed.items.map((entry) => entry.targetId)).toEqual(Array.from({ length: 5 }, () => user.id));
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("shouldCheckAtMostFiveOfTheWrongCodesSentAtOnce", async () => {
    const app = await instance();
    const { browser } = await enrolledUser(app);
    const location = await passwordStep(browser);
    const csrf = csrfOf(await (await browser.get(location)).text());
    const signInId = new URL(location, ISSUER).searchParams.get("sign_in") ?? "";

    const responses = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        browser.post("/login/code", { csrf, sign_in: signInId, code: String(i).padStart(6, "0") }),
      ),
    );

    const failed = await app.store.audit.list({ action: "user.mfa_failed", limit: 100, offset: 0 });
    expect(failed.items).toHaveLength(5);
    expect(responses.filter((response) => response.status === 401).length).toBeLessThanOrEqual(5);
  });

  it("shouldStopAUsersSignInsForAWhileAfterTenWrongCodes", async () => {
    const app = await instance();
    const { secret, browser } = await enrolledUser(app);
    for (let round = 0; round < 2; round += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one sign-in after the other.
      const location = await passwordStep(browser);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        // oxlint-disable-next-line no-await-in-loop -- each attempt counts after the previous one.
        await enterCode(browser, location, "000000");
      }
    }

    const locked = await signIn(browser, "member@example.com");
    expect(locked.status).toBe(429);
    expect(await locked.text()).toContain("Too many wrong codes.");
    app.clock.now += MFA_FAILURE_WINDOW_SECONDS + 1;
    const done = await enterCode(browser, await passwordStep(browser), await codeAt(app, secret));
    expect(done.status).toBe(303);
  });

  it("shouldAskForTheCodeAgainWhenAPageNeedsARecentSignIn", async () => {
    const app = await instance();
    const { secret, browser } = await enrolledUser(app);
    await enterCode(browser, await passwordStep(browser), await codeAt(app, secret));
    app.clock.now += RECENT_AUTH_SECONDS + 60;

    const page = await browser.get("/account/password");
    expect(page.headers.get("Location")).toBe("/login?reauth=1&next=%2Faccount%2Fpassword");
    const reauth = await browser.submit(
      "/login?reauth=1&next=%2Faccount%2Fpassword",
      { email: "member@example.com", password: PASSWORD, next: "/account/password", reauth: "1" },
      "/login",
    );
    const location = reauth.headers.get("Location") ?? "";

    expect(location).toMatch(/^\/login\/code\?sign_in=/);
    const done = await enterCode(browser, location, await codeAt(app, secret));
    expect(done.headers.get("Location")).toBe("/account/password");
    expect((await browser.get("/account/password")).status).toBe(200);
  });
});

describe("required second factor", () => {
  it("shouldHaveAMemberOfARoleThatRequiresItSetUpAnAuthenticatorBeforeTheSession", async () => {
    const app = await instance();
    const user = await addUser(app);
    await app.store.users.setRoles(user.id, [(await requiringRole(app)).id], audit("user.roles_changed"));
    const browser = new Browser(app.handler);

    const location = await passwordStep(browser);

    expect(location).toMatch(/^\/login\/setup\?sign_in=/);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(browser.cookies.has(DEVICE_COOKIE)).toBe(false);
    const setup = await (await browser.get(location)).text();
    expect(setup).toContain("<svg");
    expect(setup).toContain('href="otpauth://totp/');
    const secret = /id="totp-key">([^<]+)</.exec(setup)?.[1]?.replaceAll(" ", "") ?? "";
    expect((await enterCode(browser, location, "000000")).status).toBe(400);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    const done = await enterCode(browser, location, await codeAt(app, secret));
    expect(done.status).toBe(200);
    expect(done.headers.get("Cache-Control")).toBe("no-store");
    expect(recoveryCodesOf(await done.text())).toHaveLength(10);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(true);
    expect(browser.cookies.has(DEVICE_COOKIE)).toBe(true);
    expect((await app.store.mfa.findTotp(user.id))?.isConfirmed).toBe(true);
  });

  // Whoever typed the old password must not finish signing in once it changes (#70).
  it("shouldEndASignInWaitingForItsCodeWhenThePasswordChanges", async () => {
    const app = await instance();
    const { user, secret, browser } = await enrolledUser(app);
    const location = await passwordStep(browser);
    const page = await (await browser.get(location)).text();

    await app.store.users.setPassword(user.id, await app.hasher.hash(`${PASSWORD} anew`), undefined, undefined);
    const done = await postCode(browser, location, page, await codeAt(app, secret));

    expect(location).toMatch(/^\/login\/code\?sign_in=/);
    expect(done.status).toBe(400);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("shouldEndASignInSettingUpAnAuthenticatorWhenThePasswordChanges", async () => {
    const app = await instance();
    const user = await addUser(app);
    await app.store.users.setRoles(user.id, [(await requiringRole(app)).id], audit("user.roles_changed"));
    const browser = new Browser(app.handler);
    const location = await passwordStep(browser);
    const setup = await (await browser.get(location)).text();
    const secret = /id="totp-key">([^<]+)</.exec(setup)?.[1]?.replaceAll(" ", "") ?? "";

    await app.store.users.setPassword(user.id, await app.hasher.hash(`${PASSWORD} anew`), undefined, undefined);
    const done = await postCode(browser, location, setup, await codeAt(app, secret));

    expect(location).toMatch(/^\/login\/setup\?sign_in=/);
    expect(done.status).toBe(400);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    expect((await app.store.mfa.findTotp(user.id))?.isConfirmed).not.toBe(true);
  });

  it("shouldKeepThePendingSignInWhenTheSignInUpgradesTheHash", async () => {
    const app = await instance();
    const { user, secret, browser } = await enrolledUser(app);
    await app.store.users.setPassword(user.id, `$test$v1$${PASSWORD}`, undefined, undefined);

    const location = await passwordStep(browser);
    const done = await enterCode(browser, location, await codeAt(app, secret));

    expect((await app.store.users.findById(user.id))?.passwordHash).toBe(`$test$v2$${PASSWORD}`);
    expect(done.status).toBe(303);
  });

  // Only one of two upgrades of the same hash is kept; the other sign-in must still reach its session (#109).
  it("shouldKeepBothPendingSignInsWhenTwoSignInsUpgradeTheHashAtOnce", async () => {
    const app = await instance();
    const { user, secret, codes, browser } = await enrolledUser(app);
    await app.store.users.setPassword(user.id, `$test$v1$${PASSWORD}`, undefined, undefined);
    // Each hash differs, as a salted one does, and neither is made until both sign-ins have checked the old one.
    const { hash } = app.hasher;
    let salt = 0;
    let started = 0;
    let bothStarted: () => void = () => {};
    const barrier = new Promise<void>((resolve) => (bothStarted = resolve));
    app.hasher.hash = async (password) => {
      salt += 1;
      const encoded = `${await hash(password)}$${salt}`;
      started += 1;
      if (started === 2) {
        bothStarted();
      }
      await barrier;
      return encoded;
    };
    const other = new Browser(app.handler);

    const [first, second] = await Promise.all([passwordStep(browser), passwordStep(other)]);
    const done = [
      await enterCode(browser, first, await codeAt(app, secret)),
      await enterCode(other, second, codes[0] ?? ""),
    ];

    expect(started).toBe(2);
    expect(done.map((response) => response.status)).toEqual([303, 303]);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(true);
    expect(other.cookies.has(SESSION_COOKIE)).toBe(true);
  });

  it("shouldEndASignInWhoseHashUpgradeLostToANewPassword", async () => {
    const app = await instance();
    const { user, browser } = await enrolledUser(app);
    await app.store.users.setPassword(user.id, `$test$v1$${PASSWORD}`, undefined, undefined);
    const { hash } = app.hasher;
    app.hasher.hash = async (password) => {
      await app.store.users.setPassword(user.id, `$test$v2$${PASSWORD} anew`, undefined, undefined);
      return hash(password);
    };

    const location = await passwordStep(browser);
    const page = await browser.get(location);

    expect(location).toMatch(/^\/login\/code\?sign_in=/);
    expect(page.status).toBe(400);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it("shouldHaveEveryoneSetOneUpWhenTheInstanceRequiresIt", async () => {
    const app = await instance();
    await addUser(app);
    await app.store.settings.set(MFA_REQUIRED_SETTING, true);

    expect(await passwordStep(new Browser(app.handler))).toMatch(/^\/login\/setup\?sign_in=/);
  });

  it("shouldLetAUserWithoutARequirementSignInWithThePasswordAlone", async () => {
    const app = await instance();
    await addUser(app);

    expect(await passwordStep(new Browser(app.handler))).toBe("/");
  });
});

describe("second factor storage", () => {
  it("shouldSealTheSecretAndKeepRecoveryCodesAndBothOutOfTheAuditLog", async () => {
    const app = await instance();
    const { user, secret, codes } = await enrolledUser(app);

    const stored = await app.store.mfa.findTotp(user.id);
    expect(stored?.encryptedSecret).not.toContain(secret);
    // Sealed under the master secret, for this user only.
    const box = await createSecretBox("s".repeat(44));
    expect(await box.open(stored?.encryptedSecret ?? "", `totp:${user.id}`)).toBe(secret);
    await expect(box.open(stored?.encryptedSecret ?? "", "totp:someone-else")).rejects.toThrow(DOMException);
    const entries = JSON.stringify(await app.store.audit.list({ limit: 100, offset: 0 }));
    expect(entries).toContain("user.mfa_enabled");
    for (const value of [secret, ...codes, ...codes.map((code) => code.replace("-", ""))]) {
      expect(entries).not.toContain(value);
    }
  });

  it("shouldStoreRecoveryCodesAsDigestsKeyedByTheMasterSecretAndTheUser", async () => {
    const app = await instance();
    const { user, codes } = await enrolledUser(app);
    const [first = "", second = ""] = codes;
    const signer = await createSigner("s".repeat(44), "recovery_code");
    const spend = async (userId: string, hash: string) =>
      app.store.mfa.useRecoveryCode(userId, hash, audit("user.recovery_code_used"));

    // The plain SHA-256 of a code, which anyone can compute from a guess, is not what is stored.
    expect(await spend(user.id, await sha256(`recovery:${first.replace("-", "")}`))).toBe(false);
    expect(await spend(user.id, await sha256(first.replace("-", "")))).toBe(false);
    expect(await spend(user.id, (await hashRecoveryCode(signer, user.id, first)) ?? "")).toBe(true);

    // Digests copied into another user's row do not let that user's sign-in take the codes.
    const other = await addUser(app, { email: "other@example.com" });
    const otherFirst = new Browser(app.handler);
    await signIn(otherFirst, other.email);
    await enroll(app, otherFirst);
    const copied = await Promise.all(codes.map(async (code) => (await hashRecoveryCode(signer, user.id, code)) ?? ""));
    await app.store.mfa.replaceRecoveryCodes(other.id, copied, audit("user.recovery_codes_replaced"));
    const browser = new Browser(app.handler);
    const response = await enterCode(browser, await passwordStep(browser, other.email), second);
    expect(response.status).toBe(401);
    expect(await app.store.mfa.countRecoveryCodes(other.id)).toBe(codes.length);
  });
});

/** The authenticator key a setup page shows. */
function keyOn(page: string): string {
  return /id="totp-key">([^<]+)</.exec(page)?.[1]?.replaceAll(" ", "") ?? "";
}

describe("authenticator setup", () => {
  it("shouldShowEachBrowserAKeyOnlyItHasSeen", async () => {
    const app = await instance();
    const user = await addUser(app);
    const attacker = new Browser(app.handler);
    const owner = new Browser(app.handler);
    await signIn(attacker, user.email);
    await signIn(owner, user.email);

    const attackerPage = await (await attacker.get("/account/mfa/setup")).text();
    const planted = keyOn(attackerPage);
    const shown = keyOn(await (await owner.get("/account/mfa/setup")).text());

    expect(planted).not.toBe("");
    expect(shown).not.toBe(planted);
    expect(keyOn(await (await owner.get("/account/mfa/setup")).text())).toBe(shown);
    expect(await app.store.mfa.findTotp(user.id)).toBeUndefined();
    expect((await enroll(app, owner)).secret).toBe(shown);
    const late = await attacker.post("/account/mfa/setup", {
      csrf: csrfOf(attackerPage),
      code: await codeAt(app, planted),
    });
    expect(late.status).toBe(303);
    const box = await createSecretBox("s".repeat(44));
    expect(await box.open((await app.store.mfa.findTotp(user.id))?.encryptedSecret ?? "", `totp:${user.id}`)).toBe(
      shown,
    );
  });

  it("shouldNotShowASignInTheKeyStartedOnTheAccountPage", async () => {
    const app = await instance();
    const user = await addUser(app);
    const other = new Browser(app.handler);
    await signIn(other, user.email);
    const planted = keyOn(await (await other.get("/account/mfa/setup")).text());
    await app.store.settings.set(MFA_REQUIRED_SETTING, true);
    const browser = new Browser(app.handler);

    const location = await passwordStep(browser);
    const shown = keyOn(await (await browser.get(location)).text());

    expect(shown).not.toBe("");
    expect(shown).not.toBe(planted);
    expect(keyOn(await (await browser.get(location)).text())).toBe(shown);
    expect(await app.store.mfa.findTotp(user.id)).toBeUndefined();
    expect((await enterCode(browser, location, await codeAt(app, planted))).status).toBe(400);
    expect((await enterCode(browser, location, await codeAt(app, shown))).status).toBe(200);
  });

  it("shouldTakeOneOfTwoConfirmationsOfOneSetupAndKeepTheCodesItShowed", async () => {
    const signer = await createSigner("s".repeat(44), "recovery_code");
    const app = await instance();
    const user = await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, user.email);
    const page = await (await browser.get("/account/mfa/setup")).text();
    const form = { csrf: csrfOf(page), code: await codeAt(app, keyOn(page)) };

    const responses = await Promise.all([
      browser.post("/account/mfa/setup", form),
      browser.post("/account/mfa/setup", form),
    ]);

    expect(responses.map((response) => response.status).toSorted()).toEqual([200, 303]);
    const shown = recoveryCodesOf(await (responses.find((response) => response.status === 200)?.text() ?? ""));
    expect(shown).not.toHaveLength(0);
    expect(await app.store.mfa.countRecoveryCodes(user.id)).toBe(shown.length);
    const used = await Promise.all(
      shown.map(async (code) =>
        app.store.mfa.useRecoveryCode(
          user.id,
          (await hashRecoveryCode(signer, user.id, code)) ?? "",
          audit("user.mfa_recovery_used"),
        ),
      ),
    );
    expect(used.every(Boolean)).toBe(true);
    expect((await app.store.audit.list({ action: "user.mfa_enabled", limit: 10, offset: 0 })).total).toBe(1);
  });
});
