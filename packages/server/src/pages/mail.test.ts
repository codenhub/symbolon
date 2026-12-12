import { randomId, sha256 } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import {
  addUser,
  Browser,
  csrfOf,
  enroll,
  instance,
  ISSUER,
  linkIn,
  PASSWORD,
  setUpMail,
  signIn,
  START,
  type Instance,
} from "../../tests/browser";
import { RESET_LINK_SECONDS } from "../emails";

const audit = (action: string) => ({ id: randomId(), at: START, action, actor: { type: "system" as const } });
const NEW_PASSWORD = `${PASSWORD} anew`;

async function askForReset(browser: Browser, email: string): Promise<Response> {
  return browser.submit("/password/forgot", { email });
}

/**
 * Opens an emailed link and posts its form, as {@link Browser.submit} does. A link no longer valid shows no form, so
 * the CSRF token comes from another page, to check that posting it anyway is still refused.
 */
async function submitLink(
  browser: Browser,
  link: string,
  fields: Record<string, string>,
  action: string,
): Promise<Response> {
  const page = await (await browser.get(link)).text();
  const csrf = page.includes('name="csrf"') ? csrfOf(page) : csrfOf(await (await browser.get("/login")).text());
  return browser.post(action, { csrf, ...fields });
}

/** Opens a link and expects the page saying it is not valid, with no form to fill in. */
async function expectInvalidLink(browser: Browser, link: string, action: string): Promise<void> {
  const response = await browser.get(link);
  const page = await response.text();
  expect(response.status).toBe(400);
  expect(page).toContain("Invalid link");
  expect(page).toContain(action);
  expect(page).not.toContain("<form");
}

async function chooseFromLink(browser: Browser, link: string, password = NEW_PASSWORD): Promise<Response> {
  const token = new URL(link, ISSUER).searchParams.get("token") ?? "";
  return submitLink(browser, link, { token, password, confirm: password }, "/password");
}

async function signedInUser(app: Instance, overrides = {}) {
  const user = await addUser(app, overrides);
  const browser = new Browser(app.handler);
  await signIn(browser, user.email);
  return { user, browser };
}

/** Asks for a reset link and reads the response before the work it left for after it runs. */
function withoutCsrf(page: string): string {
  return page.replaceAll(/name="csrf" value="[^"]*"/g, 'name="csrf" value=""');
}

async function askWithoutWaiting(app: Instance, email: string) {
  const browser = new Browser(app.handler);
  const page = await (await browser.get("/password/forgot")).text();
  const pending: Promise<unknown>[] = [];
  const request = new Request(`${ISSUER}/password/forgot`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Sec-Fetch-Site": "same-origin",
      Cookie: [...browser.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    },
    body: new URLSearchParams({ csrf: csrfOf(page), email }).toString(),
  });
  const response = await app.respondNow(request, { waitUntil: (work) => pending.push(work) });
  const mailedFirst = app.mail.length;
  // The form to send the link again carries this browser's own CSRF token, drawn at random whatever the address.
  const answer = `${response.status} ${withoutCsrf((await response.text()).replaceAll(email, "EMAIL"))}`;
  await Promise.all(pending);
  app.mail.length = 0;
  return { answer, deferred: pending.length, mailedFirst };
}

describe("password reset", () => {
  it("shouldOfferTheResetOnlyWhenMailIsSetUp", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);
    expect(await (await browser.get("/login")).text()).not.toContain("/password/forgot");
    expect(await (await browser.get("/password/forgot")).text()).toContain("Email delivery is off");

    await setUpMail(app);

    expect(await (await browser.get("/login")).text()).toContain('href="/password/forgot"');
  });

  it("shouldMailALinkThatSetsThePasswordAndConfirmsTheAddressOnlyOnSubmit_I5", async () => {
    const app = await instance();
    await setUpMail(app);
    const user = await addUser(app, { isEmailVerified: false });
    const browser = new Browser(app.handler);

    const response = await askForReset(browser, "Member@Example.com");

    expect(response.status).toBe(200);
    expect(app.mail.map((mail) => [mail.to, mail.from, mail.subject])).toEqual([
      [user.email, "id@example.com", "Reset your password"],
    ]);
    const link = linkIn(app.mail[0]);
    expect(link.startsWith("/password?token=")).toBe(true);
    expect(app.mail[0]?.html).toContain(`href="${ISSUER}${link.replaceAll("&", "&amp;")}"`);
    expect((await new Browser(app.handler).get(link)).status).toBe(200);
    expect((await app.store.users.findById(user.id))?.user.isEmailVerified).toBe(false);
    expect((await chooseFromLink(browser, link)).status).toBe(200);
    await expectInvalidLink(browser, link, "Send a new link");
    expect((await signIn(new Browser(app.handler), user.email, NEW_PASSWORD)).headers.get("Location")).toBe("/");
    expect((await app.store.users.findById(user.id))?.user.isEmailVerified).toBe(true);
    const actions = (await app.store.audit.list({ subjectId: user.id, limit: 10, offset: 0 })).items.map(
      (entry) => entry.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(["user.password_reset_requested", "user.password_set", "user.email_verified"]),
    );
  });

  it("shouldStoreTheLinkAsADigest_I2", async () => {
    const app = await instance();
    await setUpMail(app);
    await addUser(app);

    await askForReset(new Browser(app.handler), "member@example.com");

    const token = new URL(linkIn(app.mail[0]), ISSUER).searchParams.get("token") ?? "";
    const [stored] = await app.store.oneTimeTokens.listLive("password_reset", app.clock.now);
    expect(stored?.hash).toBe(await sha256(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    const entries = await app.store.audit.list({ limit: 50, offset: 0 });
    expect(JSON.stringify(entries)).not.toContain(token);
  });

  it("shouldAnswerTheSameWhetherOrNotTheAccountExists_I3", async () => {
    const app = await instance();
    await setUpMail(app);
    await addUser(app);
    await addUser(app, { email: "gone@example.com", status: "disabled" });
    const answers: { answer: string; deferred: number; mailedFirst: number }[] = [];

    for (const email of ["member@example.com", "nobody@example.com", "gone@example.com"]) {
      // oxlint-disable-next-line no-await-in-loop -- one request after the other, so each one's mail is its own.
      answers.push(await askWithoutWaiting(app, email));
    }

    expect(new Set(answers.map(({ answer }) => answer)).size).toBe(1);
    // Each request leaves its lookup for after the response, and nothing was mailed before it was ready.
    expect(answers.map(({ deferred, mailedFirst }) => [deferred, mailedFirst])).toEqual([
      [1, 0],
      [1, 0],
      [1, 0],
    ]);
  });

  it("shouldMailOnlyActiveAccounts", async () => {
    const app = await instance();
    await setUpMail(app);
    await addUser(app, { email: "gone@example.com", status: "disabled" });

    await askForReset(new Browser(app.handler), "gone@example.com");
    await askForReset(new Browser(app.handler), "nobody@example.com");

    expect(app.mail).toEqual([]);
  });

  it("shouldStopWorkingAfterAnHour", async () => {
    const app = await instance();
    await setUpMail(app);
    await addUser(app);
    const browser = new Browser(app.handler);
    await askForReset(browser, "member@example.com");

    app.clock.now += RESET_LINK_SECONDS + 1;

    await expectInvalidLink(browser, linkIn(app.mail[0]), "Send a new link");
    expect((await chooseFromLink(browser, linkIn(app.mail[0]))).status).toBe(400);
  });

  it("shouldNotSetThePasswordOfAnAccountNoLongerActive", async () => {
    const app = await instance();
    const user = await addUser(app, { status: "disabled" });
    const token = randomId();
    await app.store.oneTimeTokens.create(
      {
        hash: await sha256(token),
        purpose: "password_reset",
        userId: user.id,
        createdAt: START,
        expiresAt: START + RESET_LINK_SECONDS,
      },
      undefined,
    );

    const before = (await app.store.users.findById(user.id))?.passwordHash;

    const response = await chooseFromLink(new Browser(app.handler), `/password?token=${token}`);

    expect(response.status).toBe(400);
    expect((await app.store.users.findById(user.id))?.passwordHash).toBe(before);
  });

  it("shouldStillAskForTheSecondFactorAfterAReset", async () => {
    const app = await instance();
    await setUpMail(app);
    const { browser } = await signedInUser(app);
    await enroll(app, browser);
    const other = new Browser(app.handler);
    await askForReset(other, "member@example.com");
    await chooseFromLink(other, linkIn(app.mail[0]));

    const response = await signIn(other, "member@example.com", NEW_PASSWORD);

    expect(response.headers.get("Location")?.startsWith("/login/code?sign_in=")).toBe(true);
  });

  it("shouldLogAFailedSendWithoutTellingTheVisitor", async () => {
    const app = await instance();
    await setUpMail(app);
    await addUser(app);
    app.smtp = async () => {
      throw new Error("connection refused");
    };

    const response = await askForReset(new Browser(app.handler), "member@example.com");

    expect(response.status).toBe(200);
    expect(app.logged).toEqual([
      { event: "password_reset_failed", fields: { error: "The SMTP server: connection refused" } },
    ]);
  });
});

describe("email address", () => {
  it("shouldChangeTheAddressOnlyOnceTheFormIsSubmitted_I5", async () => {
    const app = await instance();
    await setUpMail(app);
    const { user, browser } = await signedInUser(app);

    const response = await browser.submit("/account/email", { email: "new@example.com" });

    expect(response.status).toBe(200);
    expect((await app.store.users.findById(user.id))?.user.email).toBe("member@example.com");
    expect(app.mail.map((mail) => mail.to)).toEqual(["new@example.com"]);
    const link = linkIn(app.mail[0]);
    expect(link.startsWith("/email/confirm?token=")).toBe(true);
    // Opening the link changes nothing: mail scanners open links.
    const confirm = await new Browser(app.handler).get(link);
    expect((await app.store.users.findById(user.id))?.user.email).toBe("member@example.com");
    const token = new URL(link, ISSUER).searchParams.get("token") ?? "";
    const reader = new Browser(app.handler);
    const done = await submitLink(reader, link, { token }, "/email/confirm");
    expect(confirm.status).toBe(200);
    expect(done.status).toBe(200);
    await expectInvalidLink(reader, link, "Back to your account");
    expect((await app.store.users.findById(user.id))?.user).toMatchObject({
      email: "new@example.com",
      isEmailVerified: true,
    });
    expect(app.mail.map((mail) => [mail.to, mail.subject])).toEqual([
      ["new@example.com", "Confirm your new email address"],
      ["member@example.com", "Your email address changed"],
    ]);
    const entries = await app.store.audit.list({ subjectId: user.id, limit: 20, offset: 0 });
    expect(entries.items.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(["user.email_change_requested", "user.email_changed"]),
    );
    expect(JSON.stringify(entries)).not.toContain("new@example.com");
  });

  // Someone holding a session asks for their own address; the owner changing the password must undo that (#69).
  it("shouldDropAPendingChangeOnceThePasswordChanges", async () => {
    const app = await instance();
    await setUpMail(app);
    const { user, browser } = await signedInUser(app);
    await browser.submit("/account/email", { email: "attacker@example.com" });
    const link = linkIn(app.mail[0]);
    await app.store.users.setPassword(user.id, await app.hasher.hash(NEW_PASSWORD), undefined, audit("user.updated"));

    const token = new URL(link, ISSUER).searchParams.get("token") ?? "";
    const done = await submitLink(new Browser(app.handler), link, { token }, "/email/confirm");

    expect(done.status).toBe(400);
    expect((await app.store.users.findById(user.id))?.user.email).toBe("member@example.com");
  });

  it("shouldNotSayWhetherTheNewAddressHasAnAccount_I3", async () => {
    const app = await instance();
    await setUpMail(app);
    const { browser } = await signedInUser(app);
    await addUser(app, { email: "taken@example.com" });

    const taken = await browser.submit("/account/email", { email: "taken@example.com" });
    const free = await browser.submit("/account/email", { email: "free@example.com" });

    expect(taken.status).toBe(free.status);
    expect((await taken.text()).replaceAll("taken@", "x@")).toBe((await free.text()).replaceAll("free@", "x@"));
    expect(app.mail.map((mail) => mail.to)).toEqual(["free@example.com"]);
  });

  it("shouldRefuseALinkForAnAddressTheAccountNoLongerHas", async () => {
    const app = await instance();
    await setUpMail(app);
    const { user, browser } = await signedInUser(app);
    await browser.submit("/account/email", { email: "first@example.com" });
    const first = linkIn(app.mail[0]);
    await app.store.users.update(user.id, { email: "other@example.com" }, START, audit("user.updated"));

    await expectInvalidLink(new Browser(app.handler), first, "Back to your account");
    const token = new URL(first, ISSUER).searchParams.get("token") ?? "";
    const response = await submitLink(new Browser(app.handler), first, { token }, "/email/confirm");

    expect(response.status).toBe(400);
    expect((await app.store.users.findById(user.id))?.user.email).toBe("other@example.com");
  });

  it("shouldNeedARecentSignInToChangeIt", async () => {
    const app = await instance();
    await setUpMail(app);
    const { browser } = await signedInUser(app);
    app.clock.now += 2 * 3600;

    const response = await browser.get("/account/email");

    expect(response.headers.get("Location")).toBe("/login?reauth=1&next=%2Faccount%2Femail");
  });

  it("shouldConfirmTheCurrentAddress", async () => {
    const app = await instance();
    await setUpMail(app);
    const { user, browser } = await signedInUser(app, { isEmailVerified: false });
    expect(await (await browser.get("/")).text()).toContain("Not confirmed");

    const response = await browser.submit("/", {}, "/account/email/confirm");
    const link = linkIn(app.mail[0]);
    const token = new URL(link, ISSUER).searchParams.get("token") ?? "";
    await submitLink(browser, link, { token }, "/email/confirm");

    expect(response.headers.get("Location")).toBe("/?done=confirmationSent");
    expect(app.mail[0]?.to).toBe(user.email);
    expect((await app.store.users.findById(user.id))?.user.isEmailVerified).toBe(true);
    expect(await (await browser.get("/")).text()).not.toContain("Not confirmed");
  });

  it("shouldHideTheEmailButtonsWithoutMail", async () => {
    const app = await instance();
    const { browser } = await signedInUser(app, { isEmailVerified: false });

    const page = await (await browser.get("/")).text();

    expect(page).not.toContain("/account/email");
    expect((await browser.get("/account/email")).status).toBe(409);
  });
});
