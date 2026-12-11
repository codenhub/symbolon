import { randomId, type App, type Role } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import {
  addUser,
  Browser,
  codeAt,
  csrfOf,
  enroll,
  enterCode,
  instance,
  PASSWORD,
  recoveryCodesOf,
  signIn,
  START,
  type Instance,
} from "../../tests/browser";
import { RECENT_AUTH_SECONDS } from "../sessions";

const audit = (action: string) => ({ id: randomId(), at: START, action, actor: { type: "system" as const } });

/** A user signed in on two browsers. */
async function twoDevices(app: Instance) {
  const user = await addUser(app);
  const browser = new Browser(app.handler);
  const other = new Browser(app.handler);
  await signIn(browser, user.email);
  await signIn(other, user.email);
  return { user, browser, other };
}

/** Posts a button's form from the account page. */
async function press(browser: Browser, action: string, fields: Record<string, string> = {}): Promise<Response> {
  const page = await (await browser.get("/")).text();
  return browser.post(action, { csrf: csrfOf(page), ...fields });
}

async function addApp(app: Instance): Promise<App> {
  const notes: App = {
    clientId: "notes",
    name: "Notes",
    type: "public",
    authMethod: "none",
    redirectUris: ["https://notes.example/callback"],
    postLogoutRedirectUris: [],
    scopes: ["openid", "profile", "email"],
    ttl: {},
    isEnabled: true,
    isFirstParty: false,
    requirePkce: true,
    access: "all",
    allowedRoleIds: [],
    allowedUserIds: [],
    secrets: [],
    createdAt: START,
    updatedAt: START,
  };
  await app.store.apps.create(notes, audit("app.created"));
  return notes;
}

describe("account page", () => {
  it("shouldShowTheProfileSessionsAndConnectedAppsEscaped", async () => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);
    await addApp(app);
    await app.store.consents.save(user.id, "notes", ["openid"], START, audit("consent.granted"));
    await app.store.users.update(user.id, { name: "Ada <b>" }, START, audit("user.updated"));

    const page = await (await browser.get("/")).text();

    expect(page).toContain("Your account");
    expect(page).toContain("Ada &lt;b&gt;");
    expect(page).not.toContain("Ada <b>");
    expect(page).toContain("This device");
    expect(page).toContain("Notes");
    expect(page).toContain("Know who you are");
    expect(page).toContain('action="/account/apps/notes/remove"');
  });

  it("shouldSaveTheName", async () => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);

    const response = await press(browser, "/account/profile", { name: " Ada " });

    expect(response.headers.get("Location")).toBe("/?done=profileSaved");
    expect((await app.store.users.findById(user.id))?.user.name).toBe("Ada");
    expect(await (await browser.get("/?done=profileSaved")).text()).toContain("Your profile is saved.");
  });
});

describe("password change", () => {
  it("shouldChangeThePasswordAndSignOutOnlyTheOtherDevices", async () => {
    const app = await instance();
    const { user, browser, other } = await twoDevices(app);
    const newPassword = `${PASSWORD} again`;

    const response = await browser.submit("/account/password", { password: newPassword, confirm: newPassword });

    expect(response.headers.get("Location")).toBe("/?done=passwordChanged");
    expect((await browser.get("/")).status).toBe(200);
    expect((await other.get("/")).headers.get("Location")).toBe("/login?next=%2F");
    expect((await app.store.users.findById(user.id))?.passwordHash).toBe(await app.hasher.hash(newPassword));
  });

  it("shouldRefuseAMismatchAndAskForARecentSignIn", async () => {
    const app = await instance();
    const { browser } = await twoDevices(app);

    const mismatch = await browser.submit("/account/password", { password: `${PASSWORD}!`, confirm: PASSWORD });
    app.clock.now += RECENT_AUTH_SECONDS + 60;
    const stale = await browser.get("/account/password");

    expect(mismatch.status).toBe(400);
    expect(await mismatch.text()).toContain("The passwords are not the same.");
    expect(stale.headers.get("Location")).toBe("/login?reauth=1&next=%2Faccount%2Fpassword");
  });
});

describe("authenticator", () => {
  it("shouldSetUpReplaceCodesAndTurnOff", async () => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);

    const { secret, codes } = await enroll(app, browser);
    expect(await (await browser.get("/")).text()).toContain("10 recovery codes left.");
    const renewed = await press(browser, "/account/mfa/recovery-codes");
    const newCodes = recoveryCodesOf(await renewed.text());

    expect(renewed.headers.get("Cache-Control")).toBe("no-store");
    expect(newCodes).toHaveLength(10);
    expect(newCodes).not.toContain(codes[0]);
    // The old codes stopped working.
    const fresh = new Browser(app.handler);
    const location = (await signIn(fresh, user.email)).headers.get("Location") ?? "";
    expect((await enterCode(fresh, location, codes[0] ?? "")).status).toBe(401);
    expect((await enterCode(fresh, location, await codeAt(app, secret))).status).toBe(303);
    const removed = await press(browser, "/account/mfa/remove");
    expect(removed.headers.get("Location")).toBe("/?done=mfaRemoved");
    expect(await app.store.mfa.findTotp(user.id)).toBeUndefined();
  });

  it("shouldKeepAnAuthenticatorARoleRequires", async () => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);
    await enroll(app, browser);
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
    await app.store.users.setRoles(user.id, [role.id], audit("user.roles_changed"));

    const page = await (await browser.get("/")).text();
    const response = await browser.post("/account/mfa/remove", { csrf: csrfOf(page) });

    expect(page).not.toContain('action="/account/mfa/remove"');
    expect(response.status).toBe(403);
    expect((await app.store.mfa.findTotp(user.id))?.isConfirmed).toBe(true);
  });
});

describe("account audit", () => {
  it("shouldRecordEachChangeAgainstTheUser", async () => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);
    await addApp(app);
    await app.store.consents.save(user.id, "notes", ["openid"], START, audit("consent.granted"));
    const newPassword = `${PASSWORD} again`;

    await press(browser, "/account/profile", { name: "Ada" });
    await browser.submit("/account/password", { password: newPassword, confirm: newPassword });
    await enroll(app, browser);
    await press(browser, "/account/mfa/recovery-codes");
    await press(browser, "/account/mfa/remove");
    await press(browser, "/account/apps/notes/remove");

    const entries = await app.store.audit.list({ subjectId: user.id, limit: 50, offset: 0 });
    const actions = entries.items.filter((entry) => entry.actor.type === "user").map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "user.updated",
        "user.password_changed",
        "user.mfa_enabled",
        "user.recovery_codes_replaced",
        "user.mfa_disabled",
        "consent.revoked",
      ]),
    );
  });
});

describe("sessions and apps", () => {
  it("shouldSignOutOneOtherDeviceButNotThisOneOrSomeoneElses", async () => {
    const app = await instance();
    const { user, browser, other } = await twoDevices(app);
    const stranger = await addUser(app, { email: "stranger@example.com" });
    await signIn(new Browser(app.handler), stranger.email);
    const [theirs] = await app.store.sessions.listForUser(stranger.id);
    const mine = await app.store.sessions.listForUser(user.id);

    expect((await press(browser, `/account/sessions/${theirs?.id ?? ""}/end`)).status).toBe(404);
    expect(await app.store.sessions.listForUser(stranger.id)).toHaveLength(1);
    const ids = mine.map((session) => session.id);
    const responses = await Promise.all(
      ids.map(async (id) => (await press(browser, `/account/sessions/${id}/end`)).status),
    );
    // One is this device, which signs out instead; the other ends.
    expect(responses.toSorted()).toEqual([303, 404]);
    expect((await other.get("/")).headers.get("Location")).toBe("/login?next=%2F");
    expect((await browser.get("/")).status).toBe(200);
  });

  it("shouldSignOutEveryOtherDevice", async () => {
    const app = await instance();
    const { user, browser, other } = await twoDevices(app);

    const response = await press(browser, "/account/sessions/end-others");

    expect(response.headers.get("Location")).toBe("/?done=otherSessionsEnded");
    expect(await app.store.sessions.listForUser(user.id)).toHaveLength(1);
    expect((await other.get("/")).headers.get("Location")).toBe("/login?next=%2F");
    expect((await browser.get("/")).status).toBe(200);
  });

  it("shouldRemoveAnAppsAccess", async () => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);
    await addApp(app);
    await app.store.consents.save(user.id, "notes", ["openid"], START, audit("consent.granted"));

    const missing = await press(browser, "/account/apps/elsewhere/remove");
    const removed = await press(browser, "/account/apps/notes/remove");

    expect(missing.status).toBe(404);
    expect(removed.headers.get("Location")).toBe("/?done=appRemoved");
    expect(await app.store.consents.find(user.id, "notes")).toBeUndefined();
  });
});
