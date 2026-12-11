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
    expect(await (await browser.get("/?done=profileSaved")).text()).toContain("Name saved.");
  });

  it("shouldSaveAndAuditAppearanceOnTheAccountAndResolveEachPreferenceIndependently_I7", async () => {
    const app = await instance();
    const { user, browser, other } = await twoDevices(app);
    await app.store.settings.set("appearance", { theme: "dark", contrast: "more", motion: "reduce" });
    const before = await (await browser.get("/")).text();
    const inheritedTheme = before.match(
      /<label class="theme-choice">\s*<input[^>]*value="inherit"[\s\S]*?<\/label>/,
    )?.[0];
    expect(inheritedTheme).toMatch(/<input[^>]*name="theme"[^>]*value="inherit"[^>]*\schecked/);
    expect(inheritedTheme).toContain('data-preview-theme="dark"');
    for (const field of ["contrast", "motion"]) {
      const select = before.match(new RegExp(`<select[^>]*name="${field}"[^>]*>[\\s\\S]*?</select>`))?.[0];
      expect(select).toMatch(/<option[^>]*value="inherit"[^>]*\sselected/);
    }

    const response = await press(browser, "/account/appearance", {
      theme: "light",
      contrast: "inherit",
      motion: "system",
    });

    expect(response.status).toBe(303);
    expect((await app.store.users.findById(user.id))?.user.appearance).toEqual({ theme: "light", motion: "system" });
    const auditEntries = await app.store.audit.list({
      action: "user.updated",
      subjectId: user.id,
      limit: 10,
      offset: 0,
    });
    expect(auditEntries.items.map((entry) => entry.details)).toEqual([{ fields: ["appearance"] }]);
    const after = await (await other.get("/")).text();
    expect(/<input[^>]*name="theme"[^>]*value="light"[^>]*\schecked/.test(after)).toBe(true);
    expect(after.match(/<select[^>]*name="motion"[^>]*>[\s\S]*?<\/select>/)?.[0]).toMatch(
      /<option[^>]*value="system"[^>]*\sselected/,
    );
    const root = after.match(/<html[^>]*>/)?.[0];
    expect(root).toContain('data-theme="light"');
    expect(root).toContain('data-contrast="more"');
    expect(root).not.toContain("data-motion");
    expect((await (await other.get("/does-not-exist")).text()).match(/<html[^>]*>/)?.[0]).toBe(root);

    const reset = await press(browser, "/account/appearance", {
      theme: "inherit",
      contrast: "inherit",
      motion: "inherit",
    });
    expect(reset.status).toBe(303);
    expect((await app.store.users.findById(user.id))?.user.appearance).toBeUndefined();
    expect((await (await other.get("/")).text()).match(/<html[^>]*>/)?.[0]).toContain('data-motion="reduce"');
  });

  it.each(["theme", "contrast", "motion"])("shouldRefuseAnUnknownPersonalAppearanceValueFor %s_I4", async (field) => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);
    const response = await press(browser, "/account/appearance", {
      theme: "light",
      contrast: "standard",
      motion: "none",
      [field]: "unknown",
    });

    expect(response.status).toBe(400);
    expect((await response.text()).includes(`id="field-${field}-error"`)).toBe(true);
    expect((await app.store.users.findById(user.id))?.user.appearance).toBeUndefined();
  });

  it("shouldEditTheNameInADialogOrInItsRowWithoutTheScript", async () => {
    const app = await instance();
    const { browser } = await twoDevices(app);

    const page = await (await browser.get("/")).text();
    const inRow = await (await browser.get("/?edit=name")).text();

    // The row is a link to the in-row form, which the script turns into opening the dialog.
    expect(page).toContain('href="/?edit=name"');
    expect(page).toContain('data-dialog="edit-name"');
    expect(page).toMatch(/<dialog[^>]*id="edit-name"[\s\S]*?action="\/account\/profile"/);
    expect(inRow).not.toContain('id="edit-name"');
    expect(inRow).toMatch(/<form class="settings-row account-edit" method="post" action="\/account\/profile"/);
  });

  it("shouldShowARefusedNameInItsRow", async () => {
    const app = await instance();
    const { browser } = await twoDevices(app);

    const response = await press(browser, "/account/profile", { name: "x".repeat(201) });

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("account-edit");
  });

  it("shouldAskBeforeEachChangeYetPostWithoutTheScript", async () => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);
    await addApp(app);
    await app.store.consents.save(user.id, "notes", ["openid", "profile", "email"], START, audit("consent.granted"));

    const page = await (await browser.get("/")).text();

    // Each button sits in a form that posts on its own, and opens a dialog that posts the same with the script.
    for (const [action, id] of [
      ["/account/sessions/end-others", "end-others"],
      ["/account/apps/notes/remove", "remove-app-0"],
    ]) {
      expect(page).toMatch(new RegExp(`<form method="post" action="${action}">[\\s\\S]*?data-dialog="${id}"`));
      expect(page).toMatch(new RegExp(`<dialog[^>]*id="${id}"[\\s\\S]*?action="${action}"`));
    }
    // Deleting the account opens a dialog that asks for the same as its page, which stays the link's target.
    expect(page).toMatch(/href="\/account\/delete"[^>]*data-dialog="delete-account"/);
    expect(page).toMatch(/<dialog[^>]*id="delete-account"[\s\S]*?name="confirm"[\s\S]*?name="password"/);
  });

  it("shouldSummarizeWhatAnAppSeesAndShowAnEmptyStateWithoutApps", async () => {
    const app = await instance();
    const { user, browser } = await twoDevices(app);

    const empty = await (await browser.get("/")).text();
    await addApp(app);
    await app.store.consents.save(user.id, "notes", ["openid", "profile", "email"], START, audit("consent.granted"));
    const connected = await (await browser.get("/")).text();

    expect(empty).toContain("No connected apps");
    expect(connected).not.toContain("No connected apps");
    expect(connected).toContain("Name, email");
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
    expect(await (await browser.get("/?done=mfaEnabled")).text()).toContain("Two-step sign-in turned on.");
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
    expect(removed.headers.get("Location")).toBe("/?done=appRemoved&app=notes");
    expect(await app.store.consents.find(user.id, "notes")).toBeUndefined();
  });

  it("shouldNameWhatANoticeIsAboutOnlyByNamesItKnows", async () => {
    const app = await instance();
    const { browser } = await twoDevices(app);
    await addApp(app);
    const noticeOf = async (query: string) => (await (await browser.get(`/?${query}`)).text()).replaceAll("&#39;", "'");

    expect(await noticeOf("done=appRemoved&app=notes")).toContain("Notes no longer has access.");
    expect(await noticeOf("done=appRemoved&app=elsewhere")).toContain("App access removed.");
    expect(await noticeOf("done=sessionEnded&browser=Chrome&os=macOS")).toContain("Signed out of Chrome on macOS.");
    const forged = await noticeOf("done=sessionEnded&browser=Call+us&os=now");
    expect(forged).toContain("Device signed out.");
    expect(forged).not.toContain("Call us");
  });
});
