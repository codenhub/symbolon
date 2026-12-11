import { randomId, type AuditEntry, type OneTimeToken } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { addUser, Browser, enroll, instance, PASSWORD, signIn, START, type Instance } from "../../tests/browser";
import { RECENT_AUTH_SECONDS } from "../sessions";

const system = (action: string): AuditEntry => ({ id: randomId(), at: START, action, actor: { type: "system" } });

async function signedIn(app: Instance, email = "member@example.com") {
  const browser = new Browser(app.handler, "203.0.113.7");
  await signIn(browser, email);
  return browser;
}

describe("account export", () => {
  it("shouldDownloadTheAccountsDataWithoutAnySecret", async () => {
    const app = await instance();
    const user = await addUser(app);
    await app.store.users.update(user.id, { appearance: { contrast: "more" } }, START, system("user.updated"));
    const browser = await signedIn(app);
    await enroll(app, browser);

    const response = await browser.get("/account/export");
    const text = await response.text();
    const data = JSON.parse(text) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="account.json"');
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(data).toMatchObject({
      user: { id: user.id, email: "member@example.com", name: "Member", appearance: { contrast: "more" } },
      roles: [],
      mfa: { totp: true, recoveryCodesLeft: 10 },
      sessions: [{ ip: "203.0.113.7" }],
      apps: [],
      invitations: [],
    });
    expect((data["audit"] as { action: string }[]).map((entry) => entry.action)).toContain("user.mfa_enabled");
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toMatch(/hash|secret|recovery_code"/i);
  });

  it("shouldListEveryInvitationTheUserSentAndNoOtherOne", async () => {
    const app = await instance();
    const user = await addUser(app);
    const admin = await addUser(app, { email: "admin@example.com" });
    const invitation = (createdBy: string | undefined, index: number): OneTimeToken => ({
      hash: randomId(),
      purpose: "invitation",
      data: JSON.stringify({ id: `invitation-${index}`, email: `invited${index}@example.com` }),
      createdBy,
      createdAt: START + index,
      expiresAt: START + 86_400,
    });
    const sent = 501;
    for (let index = 0; index < sent; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one token at a time, like the users who send them.
      await app.store.oneTimeTokens.create(invitation(user.id, index), undefined);
    }
    await app.store.oneTimeTokens.create(invitation(admin.id, sent), undefined);
    await app.store.oneTimeTokens.create(invitation(undefined, sent + 1), undefined);
    const browser = await signedIn(app);

    const data = JSON.parse(await (await browser.get("/account/export")).text()) as { invitations: { id: string }[] };

    expect(data.invitations.map((entry) => entry.id).toSorted()).toEqual(
      Array.from({ length: sent }, (_, index) => `invitation-${index}`).toSorted(),
    );
  });

  it("shouldLeaveOutTheAddressesOfWhatOtherUsersDid", async () => {
    const app = await instance();
    const user = await addUser(app);
    const admin = await addUser(app, { email: "admin@example.com" });
    await app.store.audit.record({
      ...system("user.updated"),
      actor: { type: "user", id: admin.id },
      targetType: "user",
      targetId: user.id,
      ip: "198.51.100.9",
    });
    const browser = await signedIn(app);

    const text = await (await browser.get("/account/export")).text();

    expect(text).toContain('"user.updated"');
    expect(text).not.toContain("198.51.100.9");
  });

  it("shouldAskForTheSignInAgainWhenItIsNotRecent", async () => {
    const app = await instance();
    await addUser(app);
    const browser = await signedIn(app);
    app.clock.now += RECENT_AUTH_SECONDS + 60;

    const response = await browser.get("/account/export");

    expect(response.headers.get("Location")).toBe("/login?reauth=1&next=%2Faccount%2Fexport");
  });
});

describe("deleting one's account", () => {
  const confirm = { confirm: "member@example.com", password: PASSWORD };

  it("shouldDeleteTheAccountAndSignOutWithThePasswordAndTheTypedAddress", async () => {
    const app = await instance();
    const user = await addUser(app);
    const browser = await signedIn(app);

    const page = await browser.get("/account/delete");
    const response = await browser.submit("/account/delete", { ...confirm, confirm: " Member@Example.com " });

    expect(page.status).toBe(200);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Your account is deleted.");
    expect(await app.store.users.findById(user.id)).toBeUndefined();
    expect((await browser.get("/")).headers.get("Location")).toMatch(/^\/login/);
    const entries = (await app.store.audit.list({ subjectId: user.id, limit: 100, offset: 0 })).items;
    expect(entries.find((entry) => entry.action === "user.deleted")).toMatchObject({
      actor: { type: "user", id: user.id },
      targetId: user.id,
    });
    // The deletion keeps no address of the user's, not even its own.
    expect(entries.filter((entry) => entry.ip !== undefined)).toEqual([]);
  });

  it("shouldKeepTheAccountWhenTheAddressOrThePasswordIsWrong", async () => {
    const app = await instance();
    const user = await addUser(app);
    const browser = await signedIn(app);

    const wrongAddress = await browser.submit("/account/delete", { ...confirm, confirm: "someone@example.com" });
    const wrongPassword = await browser.submit("/account/delete", { ...confirm, password: `${PASSWORD}!` });

    expect([wrongAddress.status, wrongPassword.status]).toEqual([400, 400]);
    expect(await wrongAddress.text()).toContain("Type the address of this account.");
    expect(await wrongPassword.text()).toContain("The password is wrong.");
    expect(await app.store.users.findById(user.id)).toBeDefined();
    // A wrong password counts toward the sign-in limits, like one typed at sign-in.
    const failed = await app.store.audit.list({ action: "user.sign_in_failed", limit: 10, offset: 0 });
    expect(failed.total).toBe(1);
  });

  it("shouldRefuseTheLastOwner", async () => {
    const app = await instance();
    const owner = await addUser(app);
    await app.store.users.setRoles(owner.id, ["owner"], system("user.roles_changed"));
    const browser = await signedIn(app);

    const response = await browser.submit("/account/delete", confirm);

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("At least one active user must keep the owner role.");
    expect(await app.store.users.findById(owner.id)).toBeDefined();
  });

  it("shouldAskForTheSignInAgainWhenItIsNotRecent", async () => {
    const app = await instance();
    await addUser(app);
    const browser = await signedIn(app);
    app.clock.now += RECENT_AUTH_SECONDS + 60;

    const response = await browser.get("/account/delete");

    expect(response.headers.get("Location")).toBe("/login?reauth=1&next=%2Faccount%2Fdelete");
  });
});
