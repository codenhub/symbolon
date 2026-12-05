import { randomId } from "@symbolon/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  addUser,
  Browser,
  instance,
  ISSUER,
  PASSWORD,
  setUpMail,
  signIn,
  START,
  type Instance,
} from "../../tests/browser";
import { DEVICE_SECONDS } from "../devices";
import { REGISTRATION_SETTING } from "../registration";
import { DEVICE_COOKIE, SESSION_COOKIE } from "../web/cookies";

const audit = { id: "", at: START, action: "test", actor: { type: "system" as const } };
const WRONG = `${PASSWORD}!`;

// A wrong password from the fourth on waits up to eight seconds before its answer: the clock is faked, and moved
// on until the answer comes.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const PENDING = Symbol("pending");

async function settled<T>(work: Promise<T>): Promise<T> {
  // oxlint-disable-next-line no-await-in-loop -- the clock moves on until the answer comes.
  while ((await Promise.race([work, Promise.resolve(PENDING)])) === PENDING) {
    // oxlint-disable-next-line no-await-in-loop -- the clock moves on until the answer comes.
    await vi.advanceTimersByTimeAsync(1000);
  }
  return work;
}

/** Runs `step` `times` times, each after the previous one: each attempt counts after the one before. */
async function inOrder(times: number, step: (index: number) => Promise<unknown>): Promise<void> {
  for (let index = 0; index < times; index++) {
    // oxlint-disable-next-line no-await-in-loop -- each attempt counts after the one before.
    await step(index);
  }
}

async function failTimes(browser: Browser, email: string, times: number): Promise<void> {
  await inOrder(times, async () => {
    expect((await settled(signIn(browser, email, WRONG))).status).toBe(401);
  });
}

async function reached(app: Instance): Promise<unknown[]> {
  const entries = await app.store.audit.list({ action: "rate_limit.reached", limit: 100, offset: 0 });
  return entries.items.map((entry) => entry.details?.["limit"]);
}

describe("sign-in limits", () => {
  it("shouldRefuseAnAddressFromANetworkAfterTenWrongPasswordsUntilTheWindowEnds", async () => {
    const app = await instance();
    await addUser(app);
    const attacker = new Browser(app.handler, "203.0.113.7");

    await failTimes(attacker, "member@example.com", 10);
    const refused = await settled(signIn(attacker, "member@example.com"));
    const elsewhere = await signIn(new Browser(app.handler, "198.51.100.1"), "member@example.com");
    app.clock.now += 15 * 60;
    const later = await signIn(attacker, "member@example.com");

    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain("Too many wrong passwords.");
    // The refusal checked no password.
    expect(app.hasher.checked).toHaveLength(10 + 2);
    expect(elsewhere.status).toBe(303);
    expect(later.status).toBe(303);
    expect(await reached(app)).toEqual(["sign_in_pair"]);
  });

  it("shouldCheckAtMostTenOfTheWrongPasswordsSentAtOnce", async () => {
    const app = await instance();
    await addUser(app);

    const responses = await settled(
      Promise.all(
        Array.from({ length: 30 }, () => signIn(new Browser(app.handler, "203.0.113.7"), "member@example.com", WRONG)),
      ),
    );

    expect(app.hasher.checked).toHaveLength(10);
    expect(responses.map((response) => response.status).sort()).toEqual([
      ...Array.from({ length: 10 }, () => 401),
      ...Array.from({ length: 20 }, () => 429),
    ]);
    expect(await reached(app)).toEqual(["sign_in_pair"]);
  });

  it("shouldNotCountARefusedAttemptAgainstTheAddressEverywhere", async () => {
    const app = await instance();
    await addUser(app);
    const attacker = new Browser(app.handler, "203.0.113.7");
    await failTimes(attacker, "member@example.com", 10);

    // Refused attempts check no password, so they cost the address nothing elsewhere.
    await inOrder(100, async () => {
      expect((await signIn(attacker, "member@example.com", WRONG)).status).toBe(429);
    });

    expect((await signIn(new Browser(app.handler, "198.51.100.1"), "member@example.com")).status).toBe(303);
  });

  it("shouldNotCountARightPasswordAgainstTheNetwork", async () => {
    const app = await instance();
    await inOrder(60, (i) => addUser(app, { email: `member${i}@example.com` }));

    await inOrder(60, async (i) => {
      expect((await signIn(new Browser(app.handler, "203.0.113.7"), `member${i}@example.com`)).status).toBe(303);
    });
  });

  it("shouldRefuseAnAddressWithNoAccountTheSameWay_I3", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler, "203.0.113.7");
    await failTimes(browser, "member@example.com", 10);
    await failTimes(browser, "nobody@example.com", 10);

    const known = await signIn(browser, "member@example.com");
    const unknown = await signIn(browser, "nobody@example.com");

    expect([known.status, unknown.status]).toEqual([429, 429]);
    const text = async (response: Response): Promise<string> =>
      (await response.text()).replaceAll(/value="[^"]*@example\.com"/g, "");
    expect(await text(unknown)).toBe(await text(known));
  });

  it("shouldRefuseANetworkAfterFiftyWrongPasswordsAcrossAddresses", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler, "2001:db8:1:2::1");
    await inOrder(50, (i) => failTimes(browser, `guess${i}@example.com`, 1));

    // Another address of the same /64 is the same network.
    const refused = await signIn(new Browser(app.handler, "2001:db8:1:2::ffff"), "member@example.com");
    const elsewhere = await signIn(new Browser(app.handler, "2001:db8:1:3::1"), "member@example.com");

    expect(refused.status).toBe(429);
    expect(elsewhere.status).toBe(303);
    expect(await reached(app)).toEqual(["sign_in_network"]);
  });

  it("shouldRefuseAnAddressEverywhereAfterAHundredWrongPasswordsInAnHour", async () => {
    const app = await instance();
    await addUser(app);
    await inOrder(10, (network) =>
      failTimes(new Browser(app.handler, `203.0.113.${network}`), "member@example.com", 10),
    );

    const refused = await signIn(new Browser(app.handler, "198.51.100.1"), "member@example.com");
    app.clock.now += 60 * 60;
    const later = await signIn(new Browser(app.handler, "198.51.100.1"), "member@example.com");

    expect(refused.status).toBe(429);
    expect(later.status).toBe(303);
  });

  it("shouldDelayEachAnswerFromTheFourthWrongPasswordDoublingUpToEightSeconds", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler, "203.0.113.7");
    await failTimes(browser, "member@example.com", 3);

    const timeout = vi.spyOn(globalThis, "setTimeout");

    await failTimes(browser, "member@example.com", 5);

    expect(timeout.mock.calls.map(([, delay]) => delay)).toEqual([1000, 2000, 4000, 8000, 8000]);
  });

  it("shouldForgetANetworksWrongPasswordsForAnAddressOnceTheRightOneIsTyped", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler, "203.0.113.7");
    await failTimes(browser, "member@example.com", 9);
    expect((await signIn(browser, "member@example.com")).status).toBe(303);

    await failTimes(new Browser(app.handler, "203.0.113.7"), "member@example.com", 9);

    expect((await signIn(new Browser(app.handler, "203.0.113.7"), "member@example.com")).status).toBe(303);
  });

  it("shouldCountTheWrongPasswordsTypedToDeleteTheAccount", async () => {
    const app = await instance();
    const user = await addUser(app);
    const browser = new Browser(app.handler, "203.0.113.7");
    await signIn(browser, "member@example.com");
    const deleting = (password: string): Promise<Response> =>
      settled(browser.submit("/account/delete", { confirm: "member@example.com", password }));

    await inOrder(10, async () => {
      expect((await deleting(WRONG)).status).toBe(400);
    });
    const refused = await deleting(PASSWORD);

    expect(refused.status).toBe(429);
    expect(await app.store.users.findById(user.id)).toBeDefined();
  });
});

describe("known browsers", () => {
  /** A hundred wrong passwords for the address, ten from each of ten networks: the limit for it everywhere. */
  async function lockEverywhere(app: Instance, email = "member@example.com"): Promise<void> {
    await inOrder(10, (network) => failTimes(new Browser(app.handler, `203.0.113.${network}`), email, 10));
  }

  /** A browser that signed in to the address once, from a network of its own, and signed out since. */
  async function knownBrowser(app: Instance, ip = "198.51.100.1", email = "member@example.com"): Promise<Browser> {
    const browser = new Browser(app.handler, ip);
    expect((await signIn(browser, email)).status).toBe(303);
    // Signing out leaves the browser known.
    expect((await browser.submit("/", {}, "/signout")).status).toBe(303);
    expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
    return browser;
  }

  it("shouldLetABrowserThatSignedInBeforeSignInWhileItsAddressIsLockedEverywhere", async () => {
    const app = await instance();
    await addUser(app);
    const owner = await knownBrowser(app);
    await lockEverywhere(app);

    const stranger = await signIn(new Browser(app.handler, "198.51.100.2"), "member@example.com");
    const known = await signIn(owner, "member@example.com");

    expect(stranger.status).toBe(429);
    expect(known.status).toBe(303);
  });

  it("shouldSetTheCookieOnlyAfterTheRightPasswordAsAHostOnlyHttpOnlyCookie", async () => {
    const app = await instance();
    await addUser(app);
    const browser = new Browser(app.handler, "198.51.100.1");

    await settled(signIn(browser, "member@example.com", WRONG));
    expect(browser.cookies.has(DEVICE_COOKIE)).toBe(false);
    const response = await signIn(browser, "member@example.com");

    const header = response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${DEVICE_COOKIE}=`));
    expect(header).toMatch(/; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/);
    expect(header).toContain(`Max-Age=${DEVICE_SECONDS};`);
    // The cookie names no address: it holds an expiry and a signature.
    expect(header).not.toContain("example");
  });

  it("shouldGiveNoExemptionToACookieForgedTamperedWithOrForAnotherAddress", async () => {
    const app = await instance();
    await addUser(app);
    await addUser(app, { email: "other@example.com" });
    const otherAddress = await knownBrowser(app, "198.51.100.1", "other@example.com");
    const tampered = await knownBrowser(app, "198.51.100.2");
    const cookie = tampered.cookies.get(DEVICE_COOKIE) ?? "";
    const expiry = cookie.slice(0, cookie.indexOf("_"));
    const signature = cookie.slice(cookie.indexOf("_") + 1);
    tampered.cookies.set(DEVICE_COOKIE, `${(Number.parseInt(expiry, 36) + DEVICE_SECONDS).toString(36)}_${signature}`);
    const forged = new Browser(app.handler, "198.51.100.3");
    forged.cookies.set(DEVICE_COOKIE, `${expiry}_${"A".repeat(43)}`);
    await lockEverywhere(app);

    const answers = await Promise.all(
      [otherAddress, tampered, forged].map(async (browser) => (await signIn(browser, "member@example.com")).status),
    );

    expect(answers).toEqual([429, 429, 429]);
  });

  it("shouldStopExemptingABrowserOnceItsCookieExpires", async () => {
    const app = await instance();
    await addUser(app);
    const owner = await knownBrowser(app);
    app.clock.now += DEVICE_SECONDS;
    await lockEverywhere(app);

    expect((await signIn(owner, "member@example.com")).status).toBe(429);
  });

  it("shouldExemptNoBrowserWhoseNetworkIsUnknown", async () => {
    const app = await instance();
    await addUser(app);
    // Without a client address, the per-address counter is the only one left.
    const owner = new Browser(app.handler);
    expect((await signIn(owner, "member@example.com")).status).toBe(303);
    await owner.submit("/", {}, "/signout");
    await lockEverywhere(app);

    expect((await signIn(owner, "member@example.com")).status).toBe(429);
  });

  it("shouldStillLimitAKnownBrowserByItsNetworkAndByItsAddressFromThatNetwork", async () => {
    const app = await instance();
    await addUser(app);
    const owner = await knownBrowser(app, "198.51.100.1");
    await failTimes(owner, "member@example.com", 10);
    const pair = await settled(signIn(owner, "member@example.com"));
    const roaming = await knownBrowser(app, "198.51.100.2");
    const neighbour = new Browser(app.handler, "198.51.100.2");
    await inOrder(50, (i) => failTimes(neighbour, `guess${i}@example.com`, 1));
    const network = await signIn(roaming, "member@example.com");

    expect([pair.status, network.status]).toEqual([429, 429]);
  });

  it("shouldCountAKnownBrowsersWrongPasswordsAgainstItsCookieNotItsAddress", async () => {
    const app = await instance();
    await addUser(app);
    const owner = await knownBrowser(app);
    // The cookie copied to ten networks, as from a stolen browser profile: ten wrong passwords an hour in all.
    const copies = Array.from({ length: 11 }, (_, network) => {
      const copy = new Browser(app.handler, `203.0.113.${network}`);
      copy.cookies.set(DEVICE_COOKIE, owner.cookies.get(DEVICE_COOKIE) ?? "");
      return copy;
    });
    await inOrder(10, (network) => failTimes(copies[network] as Browser, "member@example.com", 1));

    const refused = await signIn(copies[10] as Browser, "member@example.com");
    const stranger = await signIn(new Browser(app.handler, "198.51.100.2"), "member@example.com");
    app.clock.now += 60 * 60;
    const later = await signIn(copies[10] as Browser, "member@example.com");

    expect([refused.status, stranger.status, later.status]).toEqual([429, 303, 303]);
    expect(await reached(app)).toEqual(["sign_in_device"]);
  });

  it("shouldLetAKnownBrowserDeleteItsAccountWhileItsAddressIsLockedEverywhere", async () => {
    const app = await instance();
    const user = await addUser(app);
    const owner = new Browser(app.handler, "198.51.100.1");
    await signIn(owner, "member@example.com");
    await lockEverywhere(app);

    const response = await owner.submit("/account/delete", { confirm: "member@example.com", password: PASSWORD });

    expect(response.status).toBe(200);
    expect(await app.store.users.findById(user.id)).toBeUndefined();
  });
});

describe("mail limits", () => {
  async function forgot(app: Instance, email: string, ip: string): Promise<string> {
    const response = await new Browser(app.handler, ip).submit("/password/forgot", { email });
    expect(response.status).toBe(200);
    return (await response.text()).replaceAll(/value="[^"]*"/g, "");
  }

  it("shouldMailAnAddressAtMostThreeTimesAnHourAndAnswerTheSame_I3", async () => {
    const app = await instance();
    await setUpMail(app);
    await addUser(app);

    const pages: string[] = [];
    await inOrder(4, async (i) => pages.push(await forgot(app, "member@example.com", `203.0.113.${i}`)));
    app.clock.now += 60 * 60;
    await forgot(app, "member@example.com", "203.0.113.9");

    expect(new Set(pages).size).toBe(1);
    expect(app.mail).toHaveLength(4);
    expect(await reached(app)).toEqual(["mail_address"]);
  });

  it("shouldMailFromANetworkAtMostTwentyTimesAnHour", async () => {
    const app = await instance();
    await setUpMail(app);
    await inOrder(21, async (i) => {
      await addUser(app, { email: `member${i}@example.com` });
      await forgot(app, `member${i}@example.com`, "203.0.113.7");
    });

    expect(app.mail).toHaveLength(20);
  });

  it("shouldLimitSignUpsAndAddressChangesByTheSameCount", async () => {
    const app = await instance();
    await setUpMail(app);
    await app.store.settings.set(REGISTRATION_SETTING, "open", { ...audit, id: randomId() });
    await inOrder(3, (i) =>
      new Browser(app.handler, `203.0.113.${i}`).submit("/register", { email: "new@example.com" }),
    );
    await addUser(app);
    const browser = new Browser(app.handler, "198.51.100.1");
    await signIn(browser, "member@example.com");

    const signUp = await new Browser(app.handler, "203.0.113.9").submit("/register", { email: "new@example.com" });
    const change = await browser.submit("/account/email", { email: "new@example.com" });

    expect([signUp.status, change.status]).toEqual([200, 200]);
    expect(app.mail.map((mail) => mail.to)).toEqual(Array.from({ length: 3 }, () => "new@example.com"));
  });
});

describe("invitation limits", () => {
  it("shouldLetAUserInviteTenPeopleADay", async () => {
    const app = await instance();
    await setUpMail(app);
    await app.store.settings.set(REGISTRATION_SETTING, "invite_only", { ...audit, id: randomId() });
    await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");

    await inOrder(10, async (i) => {
      expect((await browser.submit("/account/invite", { email: `friend${i}@example.com` })).status).toBe(303);
    });
    const refused = await browser.submit("/account/invite", { email: "one-more@example.com" });
    app.clock.now += 24 * 60 * 60;
    const tomorrow = await browser.submit("/account/invite", { email: "one-more@example.com" });

    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain("as many invitations as a day allows");
    expect(tomorrow.status).toBe(303);
    expect(app.mail).toHaveLength(11);
  });

  it("shouldLetAnAdminInviteAHundredPeopleADay", async () => {
    const app = await instance();
    await setUpMail(app);
    const owner = await addUser(app, { email: "owner@example.com" });
    await app.store.users.setRoles(owner.id, ["owner"], { ...audit, id: randomId() });
    const browser = new Browser(app.handler);
    await signIn(browser, "owner@example.com");

    await inOrder(100, (i) => browser.submit("/admin/users/invite", { email: `new${i}@example.com` }));
    const refused = await browser.submit("/admin/users/invite", { email: "one-more@example.com" });

    expect(refused.status).toBe(429);
    expect(app.mail).toHaveLength(100);
  });
});

describe("token endpoint limits", () => {
  const tokenRequest = (app: Instance, ip: string): Promise<Response> =>
    app.handler(
      new Request(`${ISSUER}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "grant_type=authorization_code&code=x&client_id=nobody&client_secret=wrong",
      }),
      { ip },
    );

  it("shouldRefuseANetworkSixtyFailedRequestsAMinute", async () => {
    const app = await instance();
    await inOrder(60, async () => {
      expect((await tokenRequest(app, "203.0.113.7")).status).toBe(401);
    });

    const refused = await tokenRequest(app, "203.0.113.7");
    const elsewhere = await tokenRequest(app, "198.51.100.1");
    app.clock.now += 60;
    const later = await tokenRequest(app, "203.0.113.7");

    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("60");
    expect(await refused.json()).toMatchObject({ error: "invalid_request" });
    expect([elsewhere.status, later.status]).toEqual([401, 401]);
    expect(await reached(app)).toEqual(["token_failures"]);
  });
});
