import { randomId, type User } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { addUser, Browser, instance, signIn, START, type Instance } from "../../tests/browser";
import { availableProviders, MAIL_SETTING } from "../mail";
import { SESSION_SETTING } from "../sessions";
import type { Services } from "../web/context";

// Test values, never real keys.
const RESEND_KEY = "re_test_value_for_symbolon";
const POSTMARK_TOKEN = "postmark-test-value-for-symbolon";

const audit = (action: string) => ({ id: randomId(), at: START, action, actor: { type: "system" as const } });

async function owner(app: Instance): Promise<{ user: User; browser: Browser }> {
  const user = await addUser(app, { email: "owner@example.com" });
  await app.store.users.setRoles(user.id, ["owner"], audit("user.roles_changed"));
  const browser = new Browser(app.handler);
  await signIn(browser, user.email);
  return { user, browser };
}

async function saveMail(browser: Browser, fields: Record<string, string>): Promise<Response> {
  return browser.submit("/admin/settings", fields, "/admin/settings/mail");
}

describe("appearance settings", () => {
  const path = "/admin/settings/appearance";
  const defaults = { theme: "dark", contrast: "more", motion: "reduce" };

  it("shouldSaveAndApplyInstanceAppearanceAndAuditTheWrite_I7", async () => {
    const app = await instance();
    const { browser } = await owner(app);
    const signedOut = new Browser(app.handler);
    const before = await (await browser.get(path)).text();

    expect(before).toMatch(/<input[^>]*name="theme"[^>]*value="system"[^>]*\schecked/);
    for (const field of ["contrast", "motion"]) {
      const select = before.match(new RegExp(`<select[^>]*name="${field}"[^>]*>[\\s\\S]*?</select>`))?.[0];
      expect(select).toMatch(/<option[^>]*value="system"[^>]*\sselected/);
    }
    expect((await (await signedOut.get("/login")).text()).match(/<html[^>]*>/)?.[0]).not.toMatch(
      /data-(theme|contrast|motion)/,
    );

    const response = await browser.submit(path, defaults);
    expect(response.status).toBe(303);
    expect(await app.store.settings.get("appearance")).toEqual(defaults);
    const entries = await app.store.audit.list({ action: "settings.updated", limit: 10, offset: 0 });
    expect(entries.items).toMatchObject([{ targetId: "appearance", details: defaults }]);

    const after = await (await browser.get(path)).text();
    const signedOutRoot = (await (await signedOut.get("/login")).text()).match(/<html[^>]*>/)?.[0];
    expect(after).toMatch(/<input[^>]*name="theme"[^>]*value="dark"[^>]*\schecked/);
    expect(after.match(/<select[^>]*name="contrast"[^>]*>[\s\S]*?<\/select>/)?.[0]).toMatch(
      /<option[^>]*value="more"[^>]*\sselected/,
    );
    expect(after.match(/<select[^>]*name="motion"[^>]*>[\s\S]*?<\/select>/)?.[0]).toMatch(
      /<option[^>]*value="reduce"[^>]*\sselected/,
    );
    for (const [field, value] of Object.entries(defaults)) {
      expect(signedOutRoot).toContain(`data-${field}="${value}"`);
    }
  });

  it.each(Object.keys(defaults))("shouldRefuseAnUnknownInstanceAppearanceValueFor %s_I4", async (field) => {
    const app = await instance();
    const { browser } = await owner(app);
    const response = await browser.submit(path, { ...defaults, [field]: "unknown" });

    expect(response.status).toBe(400);
    expect((await response.text()).includes(`id="field-${field}-error"`)).toBe(true);
    expect(await app.store.settings.get("appearance")).toBeUndefined();
  });
});

describe("mail settings", () => {
  it("shouldSealTheApiKeyAndAuditOnlyTheProvider_I2", async () => {
    const app = await instance();
    const { browser } = await owner(app);

    const response = await saveMail(browser, { provider: "resend", from: "ID@example.com", api_key: RESEND_KEY });

    expect(response.headers.get("Location")).toBe("/admin/settings/mail?done=mailSaved#settings-mail");
    const stored = await app.store.settings.get(MAIL_SETTING);
    expect(stored).toMatchObject({ provider: "resend", from: "id@example.com" });
    expect(JSON.stringify(stored)).not.toContain(RESEND_KEY);
    const entries = await app.store.audit.list({ action: "settings.updated", limit: 10, offset: 0 });
    expect(entries.items.map((entry) => entry.details)).toEqual([{ provider: "resend" }]);
    expect(JSON.stringify(entries)).not.toContain(RESEND_KEY);
    expect(await (await browser.get("/admin/settings/mail")).text()).not.toContain(RESEND_KEY);
  });

  it("shouldSendATestEmailThroughResend", async () => {
    const app = await instance();
    const { user, browser } = await owner(app);
    await saveMail(browser, { provider: "resend", from: "id@example.com", api_key: RESEND_KEY });

    const response = await browser.submit("/admin/settings", {}, "/admin/settings/mail/test");

    expect(response.headers.get("Location")).toBe("/admin/settings/mail?done=testSent");
    const [request] = app.sent;
    expect(request?.url).toBe("https://api.resend.com/emails");
    expect(request?.method).toBe("POST");
    expect(request?.headers.get("Authorization")).toBe(`Bearer ${RESEND_KEY}`);
    expect(await request?.json()).toMatchObject({
      from: "id@example.com",
      to: [user.email],
      subject: "Test email from id.example.com",
    });
  });

  it("shouldSendThroughPostmarkAndShowItsRefusal", async () => {
    const app = await instance();
    const { user, browser } = await owner(app);
    await saveMail(browser, { provider: "postmark", from: "id@example.com", api_key: POSTMARK_TOKEN });
    app.respond = async () => new Response(JSON.stringify({ ErrorCode: 300 }), { status: 422 });

    const response = await browser.submit("/admin/settings", {}, "/admin/settings/mail/test");

    expect(response.status).toBe(502);
    expect(await response.text()).toContain("postmark answered 422.");
    const [request] = app.sent;
    expect(request?.url).toBe("https://api.postmarkapp.com/email");
    expect(request?.headers.get("X-Postmark-Server-Token")).toBe(POSTMARK_TOKEN);
    expect(await request?.json()).toMatchObject({ From: "id@example.com", To: user.email, MessageStream: "outbound" });
    expect(app.logged).toEqual([{ event: "mail_test_failed", fields: { error: "postmark answered 422." } }]);
  });

  it("shouldKeepTheSavedKeyWhenTheFieldIsLeftEmpty", async () => {
    const app = await instance();
    const { browser } = await owner(app);
    await saveMail(browser, { provider: "resend", from: "id@example.com", api_key: RESEND_KEY });
    const before = await app.store.settings.get(MAIL_SETTING);

    const kept = await saveMail(browser, { provider: "resend", from: "auth@example.com", api_key: "" });
    const switched = await saveMail(browser, { provider: "postmark", from: "auth@example.com", api_key: "" });

    expect(kept.status).toBe(303);
    expect(await app.store.settings.get(MAIL_SETTING)).toEqual({ ...(before as object), from: "auth@example.com" });
    expect(switched.status).toBe(400);
  });

  it("shouldSaveAnSmtpServerAndRefusePlainTextOutsideDevMode", async () => {
    const app = await instance();
    const { browser } = await owner(app);
    const server = { provider: "smtp", from: "id@example.com", host: "smtp.example.com", port: "587" };

    const plain = await saveMail(browser, { ...server, security: "none", username: "" });
    const noPassword = await saveMail(browser, { ...server, security: "starttls", username: "symbolon" });
    const badHost = await saveMail(browser, { ...server, host: "smtp example", security: "starttls" });
    const saved = await saveMail(browser, { ...server, security: "starttls", username: "symbolon", password: "pw" });

    expect([plain.status, noPassword.status, badHost.status, saved.status]).toEqual([400, 400, 400, 303]);
    const stored = await app.store.settings.get(MAIL_SETTING);
    expect(stored).toMatchObject({ host: "smtp.example.com", port: 587, security: "starttls", username: "symbolon" });
    expect(JSON.stringify(stored)).not.toContain('"pw"');
  });

  it("shouldTurnMailOff", async () => {
    const app = await instance();
    const { browser } = await owner(app);
    await saveMail(browser, { provider: "resend", from: "id@example.com", api_key: RESEND_KEY });

    await saveMail(browser, { provider: "none" });

    expect(await app.store.settings.get(MAIL_SETTING)).toBeNull();
    expect(await (await new Browser(app.handler).get("/login")).text()).not.toContain("/password/forgot");
  });

  it("shouldOfferSmtpOnlyOnARuntimeThatCanOpenConnections", () => {
    expect(availableProviders({ smtp: undefined } as Services)).toEqual(["resend", "postmark"]);
    expect(availableProviders({ smtp: async () => {} } as unknown as Services)).toEqual(["smtp", "resend", "postmark"]);
  });
});

async function saveLifetimes(browser: Browser, idle: string, absolute: string, accounts = "10"): Promise<Response> {
  return browser.submit("/admin/settings", { idle, absolute, accounts }, "/admin/settings/sessions");
}

/** An owner signed in now, in a browser of their own. */
async function freshOwner(app: Instance): Promise<Browser> {
  const browser = new Browser(app.handler);
  await signIn(browser, "owner@example.com");
  return browser;
}

describe("session lifetimes", () => {
  it("shouldSaveBothInMinutesAndAuditThem", async () => {
    const app = await instance();
    const { browser } = await owner(app);

    const response = await saveLifetimes(browser, "60", "1440");

    expect(response.headers.get("Location")).toBe("/admin/settings/sessions?done=sessionsSaved#settings-sessions");
    const saved = { idleSeconds: 3600, absoluteSeconds: 86_400, accountLimit: 10 };
    expect(await app.store.settings.get(SESSION_SETTING)).toEqual(saved);
    const entries = await app.store.audit.list({ action: "settings.updated", limit: 10, offset: 0 });
    expect(entries.items.map((entry) => [entry.targetId, entry.details])).toEqual([[SESSION_SETTING, saved]]);
    const page = await (await browser.get("/admin/settings/sessions")).text();
    expect(page).toMatch(/id="field-idle"[^>]*value="60"/);
    expect(page).toMatch(/id="field-absolute"[^>]*value="1440"/);
  });

  it("shouldShowTheDefaultsOfSevenAndThirtyDays", async () => {
    const app = await instance();
    const { browser } = await owner(app);

    const page = await (await browser.get("/admin/settings/sessions")).text();

    expect(page).toMatch(/id="field-idle"[^>]*value="10080"/);
    expect(page).toMatch(/id="field-absolute"[^>]*value="43200"/);
    expect(page).toMatch(/id="field-accounts"[^>]*value="10"/);
  });

  it("shouldRefuseATimeOutsideItsBoundsOrATotalShorterThanTheTimeWithoutUse", async () => {
    const app = await instance();
    const { browser } = await owner(app);

    const statuses = await Promise.all(
      [
        ["14", "1440"],
        ["43201", "129600"],
        ["60", "59"],
        ["60", "129601"],
        ["120", "60"],
        ["1.5", "1440"],
        ["", "1440"],
      ].map(async ([idle = "", absolute = ""]) => (await saveLifetimes(browser, idle, absolute)).status),
    );

    const limits = await Promise.all(
      ["0", "21", "1.5", ""].map(async (accounts) => (await saveLifetimes(browser, "60", "1440", accounts)).status),
    );
    const edges = await saveLifetimes(browser, "15", "60", "20");

    expect(statuses).toEqual([400, 400, 400, 400, 400, 400, 400]);
    expect(limits).toEqual([400, 400, 400, 400]);
    expect(edges.status).toBe(303);
    expect(await app.store.settings.get(SESSION_SETTING)).toEqual({
      idleSeconds: 900,
      absoluteSeconds: 3600,
      accountLimit: 20,
    });
  });

  it("shouldEndOpenSessionsAtTheirNextRequestWhenTheTotalIsShortened", async () => {
    const app = await instance();
    await owner(app);
    await addUser(app);
    const early = new Browser(app.handler);
    await signIn(early, "member@example.com");
    app.clock.now += 2 * 3600;
    // In use just now, so only its total length can end it.
    expect((await early.get("/")).status).toBe(200);
    const late = new Browser(app.handler);
    await signIn(late, "member@example.com");

    await saveLifetimes(await freshOwner(app), "60", "60");

    expect((await early.get("/")).status).toBe(303);
    const account = await late.get("/");
    expect(account.status).toBe(200);
    // The session that ended is no longer listed as one to sign out.
    expect(await account.text()).not.toContain("/account/sessions/end-others");
  });

  it("shouldEndOpenSessionsAtTheirNextRequestWhenTheTimeWithoutUseIsShortened", async () => {
    const app = await instance();
    await owner(app);
    await addUser(app);
    const member = new Browser(app.handler);
    await signIn(member, "member@example.com");
    app.clock.now += 31 * 60;

    await saveLifetimes(await freshOwner(app), "30", "43200");

    expect((await member.get("/")).status).toBe(303);
  });

  it("shouldGiveALongerTotalOnlyToNewSignIns", async () => {
    const app = await instance();
    const { browser } = await owner(app);
    await addUser(app);
    const member = new Browser(app.handler);
    await signIn(member, "member@example.com");

    await saveLifetimes(browser, "43200", "129600");
    const response = await signIn(new Browser(app.handler), "member@example.com");
    app.clock.now += 15 * 86_400;
    const midway = await member.get("/");
    app.clock.now += 15 * 86_400;

    expect(midway.status).toBe(200);
    expect((await member.get("/")).status).toBe(303);
    const cookie = response.headers.getSetCookie().find((header) => header.startsWith("__Host-symbolon="));
    expect(cookie).toContain(`Max-Age=${90 * 86_400}`);
  });
});

describe("settings presentation", () => {
  it("shouldNameWhatWasSavedAndOfferOneSave", async () => {
    const app = await instance();
    const { browser } = await owner(app);

    const signInPage = await (await browser.get("/admin/settings?done=signInSaved")).text();
    const branding = await (await browser.get("/admin/settings/branding?done=brandingSaved")).text();

    const sessions = await (await browser.get("/admin/settings/sessions?done=sessionsSaved")).text();
    const mail = await (await browser.get("/admin/settings/mail?done=mailSaved")).text();

    expect(signInPage).toContain("Sign-in settings saved.");
    expect(signInPage).not.toContain('<p class="alert-text">Saved.</p>');
    expect(branding).toContain("Branding saved.");
    expect(sessions).toContain("Session settings saved.");
    expect(mail).toContain("Email settings saved.");
    expect(branding.match(/<span>Save<\/span>/g)).toHaveLength(1);
    expect(branding).toContain("Upload logo");
    expect(branding).toMatch(/<input\s+class="visually-hidden"\s+id="field-logo"/);
  });
});
