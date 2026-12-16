import { decodeBase64Url } from "@codenhub/jwt";
import { hashClientSecret } from "@codenhub/oidc/provider";
import { randomId, type Role, type User } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import {
  addUser,
  Browser,
  csrfOf,
  enroll,
  instance,
  type Instance,
  PASSWORD,
  signIn,
  START,
} from "../../tests/browser";
import { MFA_REQUIRED_SETTING } from "../mfa";
import { RECENT_AUTH_SECONDS } from "../sessions";

const BACKCHANNEL_URI = "https://notes.example/backchannel";

const audit = (action: string) => ({ id: randomId(), at: START, action, actor: { type: "system" as const } });

/** Adds a user with roles and signs them in. */
async function signedIn(
  app: Instance,
  email: string,
  roleIds: readonly string[],
): Promise<{ user: User; browser: Browser }> {
  const user = await addUser(app, { email });
  await app.store.users.setRoles(user.id, roleIds, audit("user.roles_changed"));
  const browser = new Browser(app.handler);
  await signIn(browser, email);
  return { user, browser };
}

async function addRole(app: Instance, name: string, permissions: readonly string[]): Promise<Role> {
  const role: Role = {
    id: randomId(),
    name,
    description: "",
    permissions,
    isBuiltin: false,
    requiresMfa: false,
    createdAt: START,
    updatedAt: START,
  };
  await app.store.roles.create(role, audit("role.created"));
  return role;
}

/** The value of a read-only input a page shows once, such as a secret. */
function shownValue(page: string, id: string): string {
  const value = new RegExp(`id="${id}"[^>]*value="([^"]+)"`).exec(page)?.[1];
  if (value === undefined) {
    throw new Error(`The page shows no ${id}.`);
  }
  return value;
}

describe("dashboard access", () => {
  it("shouldRefuseAUserWithoutThePermissionAndHideTheLink", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "member@example.com", []);

    const response = await browser.get("/admin/users");

    expect(response.status).toBe(403);
    expect(await (await browser.get("/")).text()).not.toContain('href="/admin/');
  });

  it("shouldLinkToTheFirstSectionTheUserMaySee", async () => {
    const app = await instance();
    const auditor = await addRole(app, "Auditor", ["audit:read"]);
    const { browser } = await signedIn(app, "auditor@example.com", [auditor.id]);

    const home = await (await browser.get("/")).text();

    expect(home).toContain('href="/admin/audit"');
    expect((await browser.get("/admin/audit")).status).toBe(200);
    expect((await browser.get("/admin/apps")).status).toBe(403);
  });

  it("shouldMarkTheCurrentPageApartFromTheSectionItBelongsTo", async () => {
    const app = await instance();
    const manager = await addRole(app, "Manager", ["users:read", "users:write"]);
    const { browser } = await signedIn(app, "manager@example.com", [manager.id]);

    const list = await (await browser.get("/admin/users")).text();
    const form = await (await browser.get("/admin/users/new")).text();

    expect(list).toMatch(/href="\/admin\/users"\s+aria-current="page"/);
    // The form belongs to the section, but the link opens the list, so it is not the current page.
    expect(form).toMatch(/href="\/admin\/users"\s+aria-current="true"/);
    // No link is the current page but the account menu's, which opens this page as the same account; only the
    // breadcrumb's last step, which is not a link, says so.
    const outsideAccountMenu = form.replace(/<div class="menu[^"]*" id="account-menu"[\s\S]*?<\/div>/, "");
    expect(outsideAccountMenu).not.toMatch(/href="[^"]*"\s+aria-current="page"/);
    expect(form).toContain('<span aria-current="page">');
  });

  it("shouldShowWhetherTheEmailIsVerifiedToSomeoneWhoMayOnlyReadTheUser", async () => {
    const app = await instance();
    const reader = await addRole(app, "Reader", ["users:read"]);
    const { browser } = await signedIn(app, "reader@example.com", [reader.id]);
    const verified = await addUser(app, { email: "verified@example.com" });
    const unverified = await addUser(app, { email: "unverified@example.com", isEmailVerified: false });

    const shown = await (await browser.get(`/admin/users/${verified.id}`)).text();
    const hidden = await (await browser.get(`/admin/users/${unverified.id}`)).text();

    // A confirmed address is the normal case and carries no mark; an unconfirmed one is flagged beside it.
    expect(shown).toMatch(/class="profile-email"/);
    expect(shown).not.toContain("Not confirmed");
    expect(hidden).toContain("unverified@example.com");
    expect(hidden).toMatch(/class="profile-email"[\s\S]{0,600}?>\s*Not confirmed\s*</);
  });

  // Every dashboard route needs a sign-in from the last hour, so a session left open elsewhere cannot use it.
  it("shouldAskForThePasswordAgainAfterAnHour", async () => {
    const app = await instance();
    const { user, browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const [session] = await app.store.sessions.listForUser(user.id);
    app.clock.now += RECENT_AUTH_SECONDS + 1;

    const page = await browser.get("/admin/users?q=ada");
    const form = await browser.post(`/admin/users/${user.id}/sessions/end`, { csrf: "irrelevant" });

    expect(page.status).toBe(303);
    expect(page.headers.get("Location")).toBe(`/login?reauth=1&next=${encodeURIComponent("/admin/users?q=ada")}`);
    // A form returns to the page that asks for it, which a browser without the script uses.
    expect(form.headers.get("Location")).toBe(
      `/login?reauth=1&next=${encodeURIComponent(`/admin/users/${user.id}/sessions/end`)}`,
    );
    const login = await browser.get(page.headers.get("Location") ?? "");
    const text = await login.text();
    expect(text).toContain("This page needs a recent sign-in.");
    expect(text).toContain('value="owner@example.com"');
    const again = await browser.post("/login", {
      csrf: csrfOf(text),
      email: "owner@example.com",
      password: PASSWORD,
      next: "/admin/users?q=ada",
      reauth: "1",
    });
    expect(again.headers.get("Location")).toBe("/admin/users?q=ada");
    expect((await browser.get("/admin/users?q=ada")).status).toBe(200);
    // The same session, with a fresh sign-in time.
    expect((await app.store.sessions.listForUser(user.id)).map((each) => each.id)).toEqual([session?.id]);
  });
});

describe("users", () => {
  it("shouldCreateAUserWithAPasswordLinkThatWorksOnce", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const viewer = await addRole(app, "Viewer", []);

    const created = await browser.submit(
      "/admin/users/new",
      { email: " Ada@Example.com ", name: "Ada", role: viewer.id },
      "/admin/users/new",
    );

    expect(created.status).toBe(200);
    const page = await created.text();
    const link = shownValue(page, "field-link");
    expect(link).toMatch(/^https:\/\/id\.example\.com\/password\?token=/);
    const ada = await app.store.users.findByEmail("ada@example.com");
    expect(ada?.passwordHash).toBeUndefined();
    expect((await app.store.users.rolesOf(ada?.user.id ?? "")).map((role) => role.id)).toEqual([viewer.id]);

    const person = new Browser(app.handler);
    const path = link.slice("https://id.example.com".length);
    const set = await person.submit(
      path,
      { token: new URL(link).searchParams.get("token") ?? "", password: PASSWORD, confirm: PASSWORD },
      "/password",
    );
    expect(set.status).toBe(200);
    expect(await set.text()).toContain("Password set");
    expect((await signIn(person, "ada@example.com")).headers.get("Location")).toBe("/");
    // A used link says so as soon as it opens, with no form left to send.
    const reused = await person.get(path);
    expect(reused.status).toBe(400);
    expect(await reused.text()).not.toContain('name="password"');
    const entries = await app.store.audit.list({ subjectId: ada?.user.id, limit: 10, offset: 0 });
    expect(entries.items.map((entry) => entry.action).toSorted()).toEqual([
      "user.created",
      "user.password_link_created",
      "user.password_set",
      "user.signed_in",
    ]);
    // The audit log names what happened, never the link.
    expect(JSON.stringify(entries.items)).not.toContain(new URL(link).searchParams.get("token"));
  });

  // No one hands out, or acts on someone holding, more than they hold themselves.
  it("shouldKeepAUserManagerFromGrantingOrTouchingMoreThanTheyHold", async () => {
    const app = await instance();
    const manager = await addRole(app, "Manager", ["users:read", "users:write"]);
    const { browser } = await signedIn(app, "manager@example.com", [manager.id]);
    const admin = await addUser(app, { email: "admin@example.com" });
    await app.store.users.setRoles(admin.id, ["admin"], audit("user.roles_changed"));
    const member = await addUser(app, { email: "plain@example.com" });

    const grant = await browser.submit(
      `/admin/users/${member.id}`,
      { role: "admin" },
      `/admin/users/${member.id}/roles`,
    );
    const disable = await browser.submit(
      `/admin/users/${member.id}`,
      { status: "disabled" },
      `/admin/users/${admin.id}/status`,
    );
    const create = await browser.submit("/admin/users/new", { email: "new@example.com", name: "", role: "admin" });

    expect(grant.status).toBe(403);
    expect(disable.status).toBe(403);
    expect(create.status).toBe(403);
    expect((await app.store.users.rolesOf(member.id)).map((role) => role.id)).toEqual([]);
    expect((await app.store.users.findById(admin.id))?.user.status).toBe("active");
    expect(await app.store.users.findByEmail("new@example.com")).toBeUndefined();
    const page = await (await browser.get(`/admin/users/${admin.id}`)).text();
    expect(page).not.toContain(`action="/admin/users/${admin.id}/status"`);
  });

  it("shouldKeepAUserManagerFromChangingTheirOwnRoles", async () => {
    const app = await instance();
    const manager = await addRole(app, "Manager", ["users:read", "users:write"]);
    const wikiAdmin = await addRole(app, "wiki-admin", []);
    const { user, browser } = await signedIn(app, "manager@example.com", [manager.id]);

    const page = await (await browser.get(`/admin/users/${user.id}`)).text();
    const added = await browser.submit(
      `/admin/users/${user.id}`,
      { role: wikiAdmin.id },
      `/admin/users/${user.id}/roles`,
    );

    expect(page).not.toContain(`action="/admin/users/${user.id}/roles"`);
    expect(added.status).toBe(403);
    expect((await app.store.users.rolesOf(user.id)).map((role) => role.id)).toEqual([manager.id]);
  });

  // An owner can already change every app and role, so the rule above would only stand in a sole owner's way.
  it("shouldLetAnOwnerChangeTheirOwnRolesAndRenameOnesTheyHold", async () => {
    const app = await instance();
    const wikiAdmin = await addRole(app, "wiki-admin", []);
    const { user, browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const page = await (await browser.get(`/admin/users/${user.id}`)).text();
    const added = await browser.submit(
      `/admin/users/${user.id}`,
      { role: ["owner", wikiAdmin.id] },
      `/admin/users/${user.id}/roles`,
    );
    const renamed = await browser.submit(`/admin/roles/${wikiAdmin.id}`, { name: "wiki-owner", description: "" });

    expect(page).toContain(`action="/admin/users/${user.id}/roles"`);
    expect(added.status).toBe(303);
    expect(renamed.status).toBe(303);
    expect((await app.store.roles.find(wikiAdmin.id))?.name).toBe("wiki-owner");
  });

  it("shouldDisableAUserEndTheirSessionsAndTellTheirApps", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const member = await addUser(app);
    await new Browser(app.handler).submit("/login", { email: "member@example.com", password: PASSWORD, next: "/" });
    await app.store.apps.create(
      {
        clientId: "notes",
        name: "Notes",
        type: "public",
        authMethod: "none",
        redirectUris: ["https://notes.example/callback"],
        postLogoutRedirectUris: [],
        scopes: ["openid"],
        backchannelLogoutUri: BACKCHANNEL_URI,
        ttl: {},
        isEnabled: true,
        isFirstParty: true,
        requirePkce: true,
        access: "all",
        allowedRoleIds: [],
        allowedUserIds: [],
        secrets: [],
        createdAt: START,
        updatedAt: START,
      },
      audit("app.created"),
    );
    await app.store.oidc.saveRefreshToken("rt", {
      grantId: "g1",
      clientId: "notes",
      subject: member.id,
      scopes: ["openid"],
      sessionId: "s1",
      authTime: START,
      issuedAt: START * 1000,
      expiresAt: (START + 3600) * 1000,
      used: false,
    } as never);

    const response = await browser.submit(
      `/admin/users/${member.id}`,
      { status: "disabled" },
      `/admin/users/${member.id}/status`,
    );

    expect(response.headers.get("Location")).toBe(`/admin/users/${member.id}?done=disabled`);
    expect((await app.store.users.findById(member.id))?.user.status).toBe("disabled");
    expect(await app.store.sessions.listForUser(member.id)).toEqual([]);
    expect(app.sent.map((sent) => sent.url)).toEqual([BACKCHANNEL_URI]);
    const logoutToken = new URLSearchParams(await app.sent[0]?.text()).get("logout_token") ?? "";
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(logoutToken.split(".")[1] ?? ""))) as object;
    // Every session of the user ended, so the token names the user and no one session.
    expect(payload).toMatchObject({ sub: member.id, aud: "notes" });
    expect(payload).not.toHaveProperty("sid");
  });

  it("shouldRefuseToDisableOrDeleteOneself", async () => {
    const app = await instance();
    const { user, browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const disable = await browser.submit(
      `/admin/users/${user.id}`,
      { status: "disabled" },
      `/admin/users/${user.id}/status`,
    );
    const remove = await browser.submit(`/admin/users/${user.id}`, {}, `/admin/users/${user.id}/delete`);

    expect(disable.status).toBe(403);
    expect(remove.status).toBe(403);
    expect((await app.store.users.findById(user.id))?.user.status).toBe("active");
  });
});

describe("roles", () => {
  it("shouldLetARoleEditorGrantOnlyWhatTheyHold", async () => {
    const app = await instance();
    const editor = await addRole(app, "Editor", ["roles:read", "roles:write"]);
    const { browser } = await signedIn(app, "editor@example.com", [editor.id]);

    const wider = await browser.submit("/admin/roles/new", {
      name: "Support",
      description: "",
      permission: "users:write",
    });
    const within = await browser.submit("/admin/roles/new", {
      name: "Readers",
      description: "",
      permission: "roles:read",
    });
    const builtin = await browser.submit("/admin/roles", { name: "Mine", description: "" }, "/admin/roles/admin");

    expect(wider.status).toBe(403);
    expect(within.status).toBe(303);
    expect(builtin.status).toBe(403);
    const roles = await app.store.roles.list();
    expect(roles.find((role) => role.name === "Readers")?.permissions).toEqual(["roles:read"]);
    expect(roles.some((role) => role.name === "Support")).toBe(false);
  });

  // Apps read roles by name, so taking a name takes what an app gives it (#68).
  it("shouldKeepARoleEditorFromRenamingARoleTheyHold", async () => {
    const app = await instance();
    const editor = await addRole(app, "Editor", ["roles:read", "roles:write"]);
    const wikiAdmin = await addRole(app, "wiki-admin", []);
    const { browser } = await signedIn(app, "editor@example.com", [editor.id]);
    const edit = (role: Role, fields: Record<string, string>) =>
      browser.submit(`/admin/roles/${role.id}`, { description: "", ...fields });

    const other = await edit(wikiAdmin, { name: "wiki-admin-old" });
    const held = await edit(editor, { name: "wiki-admin", permission: "roles:write" });
    const unchanged = await edit(editor, { name: "Editor", permission: "roles:write" });

    expect(other.status).toBe(303);
    expect(held.status).toBe(403);
    expect(await held.text()).toContain("You hold this role");
    expect(unchanged.status).toBe(303);
    const names = (await app.store.roles.list()).map((role) => [role.id, role.name, role.permissions]);
    expect(names).toContainEqual([editor.id, "Editor", ["roles:write"]]);
    expect(names).toContainEqual([wikiAdmin.id, "wiki-admin-old", []]);
  });

  it("shouldRefuseANameAlreadyTaken", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await addRole(app, "Support", []);

    const response = await browser.submit("/admin/roles/new", { name: "Support", description: "" });

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("Another role has this name.");
  });
});

describe("apps", () => {
  const fields = {
    name: "Notes",
    authMethod: "client_secret_basic",
    redirectUris: "https://notes.example/callback\nhttp://localhost:3000/callback",
    postLogoutRedirectUris: "",
    scope: "email",
    backchannelLogoutUri: "",
    "ttl.accessToken": "",
    "ttl.idToken": "",
    "ttl.refreshToken": "",
    requirePkce: "1",
    access: "all",
    allowedUsers: "",
  };

  it("shouldRegisterAConfidentialAppAndShowItsSecretOnce", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const response = await browser.submit("/admin/apps/new", fields);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const page = await response.text();
    const clientId = shownValue(page, "field-client-id");
    const secret = shownValue(page, "field-secret");
    const stored = await app.store.apps.find(clientId);
    expect(stored).toMatchObject({
      name: "Notes",
      type: "confidential",
      redirectUris: ["https://notes.example/callback", "http://localhost:3000/callback"],
      scopes: ["openid", "email"],
      requirePkce: true,
    });
    expect(stored?.secrets.map((each) => each.hash)).toEqual([await hashClientSecret(secret)]);
    const detail = await (await browser.get(`/admin/apps/${clientId}`)).text();
    expect(detail).not.toContain(secret);
    const entries = await app.store.audit.list({ subjectId: clientId, limit: 10, offset: 0 });
    expect(JSON.stringify(entries.items)).not.toContain(secret);
  });

  it("shouldAcceptHttpsLoopbackHttpAndCustomSchemeRedirectUris", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const accepted = [
      "https://app.example/cb?x=1",
      "http://127.0.0.1:8080/cb",
      "http://[::1]/cb",
      "com.example.app:/callback",
    ];

    const response = await browser.submit("/admin/apps/new", {
      ...fields,
      redirectUris: accepted.join("\n"),
      postLogoutRedirectUris: accepted.join("\n"),
      backchannelLogoutUri: "https://app.example/logout",
    });

    expect(response.status).toBe(200);
    const [stored] = await app.store.apps.list();
    expect(stored?.redirectUris).toEqual(accepted);
    expect(stored?.postLogoutRedirectUris).toEqual(accepted);
    expect(stored?.backchannelLogoutUri).toBe("https://app.example/logout");
  });

  it("shouldRefuseRedirectUrisTheProviderOrPlainHttpWouldBreak", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const refused = [
      "http://notes.example/callback",
      "https://notes.example/cb#",
      "https://notes.example/cb#x",
      "https:///notes.example/cb",
      "https:notes.example/cb",
      "https://user:pass@notes.example/cb",
      "https://notes.example\\cb",
      "https://notes.example/c b",
      `https://notes.example/${"a".repeat(2000)}`,
      "data:text/html,x",
      "JavaScript:alert(1)",
      "/relative",
    ];

    const notRefused: string[] = [];
    for (const uri of refused) {
      for (const field of ["redirectUris", "postLogoutRedirectUris"]) {
        // oxlint-disable-next-line no-await-in-loop -- one form after another, as a person would send them.
        const response = await browser.submit("/admin/apps/new", { ...fields, [field]: uri });
        if (response.status !== 400) {
          notRefused.push(`${field}: ${uri}`);
        }
      }
    }

    expect(notRefused).toEqual([]);
    expect(await app.store.apps.list()).toEqual([]);
  });

  it("shouldRefuseABackchannelLogoutUriThatIsNotHttps", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const notRefused: string[] = [];
    for (const backchannelLogoutUri of ["http://localhost/logout", "https://app.example/logout#x", "logout"]) {
      // oxlint-disable-next-line no-await-in-loop -- one form after another, as a person would send them.
      const response = await browser.submit("/admin/apps/new", { ...fields, backchannelLogoutUri });
      if (response.status !== 400) {
        notRefused.push(backchannelLogoutUri);
      }
    }

    expect(notRefused).toEqual([]);
    expect(await app.store.apps.list()).toEqual([]);
  });

  it("shouldRestrictAccessToTheUsersListedByEmail", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const member = await addUser(app);

    const unknown = await browser.submit("/admin/apps/new", {
      ...fields,
      authMethod: "none",
      access: "restricted",
      allowedUsers: "nobody@example.com",
    });
    const known = await browser.submit("/admin/apps/new", {
      ...fields,
      authMethod: "none",
      access: "restricted",
      allowedUsers: "Member@Example.com",
    });

    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain("No account has these addresses: nobody@example.com.");
    expect(known.status).toBe(303);
    const [registered] = await app.store.apps.list();
    expect(registered).toMatchObject({ type: "public", requirePkce: true, allowedUserIds: [member.id], secrets: [] });
  });

  // Looking an email up would tell an admin who may not see users whether it has an account.
  it("shouldShowNoEmailsToAnAppManagerWithoutAccessToUsers", async () => {
    const app = await instance();
    const { browser: owner } = await signedIn(app, "owner@example.com", ["owner"]);
    const member = await addUser(app, { email: "member@example.com" });
    await owner.submit("/admin/apps/new", {
      ...fields,
      authMethod: "none",
      access: "restricted",
      allowedUsers: "member@example.com",
    });
    const [registered] = await app.store.apps.list();
    const clientId = registered?.clientId ?? "";
    await app.store.consents.save(member.id, clientId, ["openid"], START, audit("consent.granted"));
    const manager = await addRole(app, "App manager", ["apps:read", "apps:write"]);
    const { browser } = await signedIn(app, "apps@example.com", [manager.id]);

    const consents = await (await browser.get(`/admin/apps/${clientId}?tab=consents`)).text();
    const page = await (await browser.get(`/admin/apps/${clientId}?tab=access`)).text();
    const saved = await browser.submit(`/admin/apps/${clientId}`, {
      tab: "access",
      access: "restricted",
      allowedUsers: "nobody@example.com",
    });

    expect(page + consents).not.toContain("member@example.com");
    expect(consents).toContain(member.id);
    expect(page).toContain("1 user is listed one by one.");
    expect(saved.status).toBe(303);
    expect((await app.store.apps.find(clientId))?.allowedUserIds).toEqual([member.id]);
  });

  it("shouldKeepEditsFromTwoAppTabsOpenedBeforeEitherWasSaved", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await browser.submit("/admin/apps/new", { ...fields, authMethod: "none", access: "restricted" });
    const [registered] = await app.store.apps.list();
    const clientId = registered?.clientId ?? "";
    const path = `/admin/apps/${clientId}`;
    const overview = await (await browser.get(path)).text();
    const signIn = await (await browser.get(`${path}?tab=sign-in`)).text();
    const csrf = (page: string): string => /name="csrf" value="([^"]+)"/.exec(page)?.[1] ?? "";
    const logoutUri = "https://notes.example/signed-out";

    const renamed = await browser.post(path, {
      csrf: csrf(overview),
      tab: "overview",
      name: "Renamed",
    });
    const logoutSaved = await browser.post(path, {
      csrf: csrf(signIn),
      tab: "sign-in",
      redirectUris: fields.redirectUris,
      postLogoutRedirectUris: logoutUri,
      scope: "email",
      name: "Notes",
      access: "all",
    });

    expect(renamed.headers.get("Location")).toBe(`${path}?done=appSaved#app-general`);
    expect(logoutSaved.headers.get("Location")).toBe(`${path}?tab=sign-in&done=appSaved#app-addresses`);
    expect(overview).not.toContain('name="redirectUris"');
    expect(signIn).not.toContain('name="name"');
    expect(signIn).not.toContain('name="access"');
    expect(await app.store.apps.find(clientId)).toMatchObject({
      name: "Renamed",
      postLogoutRedirectUris: [logoutUri],
      access: "restricted",
      requirePkce: true,
    });
  });

  it("shouldOnlyRevokeTheSecretAndConsentWhenTheirConfirmationFormsAreSubmitted", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const member = await addUser(app);
    await browser.submit("/admin/apps/new", fields);
    const [registered] = await app.store.apps.list();
    const clientId = registered?.clientId ?? "";
    const secretId = registered?.secrets[0]?.id ?? "";
    const path = `/admin/apps/${clientId}`;
    const revoke = `${path}/secrets/${secretId}/delete`;
    const withdraw = `${path}/consents/${member.id}/delete`;
    await app.store.consents.save(member.id, clientId, ["openid"], START, audit("consent.granted"));

    const credentials = await (await browser.get(`${path}?tab=credentials`)).text();
    const consents = await (await browser.get(`${path}?tab=consents`)).text();
    const revokePage = await browser.get(revoke);
    const withdrawPage = await browser.get(withdraw);

    expect(credentials).toContain(`href="${revoke}"`);
    expect(consents).toContain(`href="${withdraw}"`);
    expect(revokePage.status).toBe(200);
    expect(withdrawPage.status).toBe(200);
    expect(await revokePage.text()).toContain(`method="post" action="${revoke}"`);
    expect(await withdrawPage.text()).toContain(`method="post" action="${withdraw}"`);
    expect((await app.store.apps.find(clientId))?.secrets.some(({ id }) => id === secretId)).toBe(true);
    expect(await app.store.consents.find(member.id, clientId)).toBeDefined();

    expect((await browser.submit(revoke, {})).status).toBe(303);
    expect((await browser.submit(withdraw, {})).status).toBe(303);
    expect((await app.store.apps.find(clientId))?.secrets).toHaveLength(0);
    expect(await app.store.consents.find(member.id, clientId)).toBeUndefined();
  });

  it("shouldReturnToTheTabAndSectionThatChanged", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await browser.submit("/admin/apps/new", { ...fields, authMethod: "none" });
    const [registered] = await app.store.apps.list();
    const clientId = registered?.clientId ?? "";

    const saved = await browser.submit(`/admin/apps/${clientId}?tab=sign-in`, {
      ...fields,
      tab: "sign-in",
      "ttl.accessToken": "600",
    });

    expect(saved.headers.get("Location")).toBe(`/admin/apps/${clientId}?tab=sign-in&done=appSaved#app-permissions`);
  });
});

describe("keys", () => {
  it("shouldStartOneRotationAtATime", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await browser.get("/jwks");

    const first = await browser.submit("/admin/keys", {}, "/admin/keys/rotate");
    const second = await browser.submit("/admin/keys", {}, "/admin/keys/rotate");

    expect(first.headers.get("Location")).toBe("/admin/keys?done=rotationStarted");
    expect(second.status).toBe(409);
    expect((await app.store.signingKeys.list()).map((key) => key.state).toSorted()).toEqual(["active", "next"]);
  });
});

describe("audit", () => {
  interface Fixture {
    readonly app: Instance;
    readonly owner: Browser;
    readonly ownerId: string;
    readonly member: User;
    readonly role: Role;
    readonly clientId: string;
    readonly secretId: string;
  }

  const appFields = {
    name: "Notes",
    authMethod: "client_secret_basic",
    redirectUris: "https://notes.example/callback",
    postLogoutRedirectUris: "",
    scope: "email",
    backchannelLogoutUri: "",
    "ttl.accessToken": "",
    "ttl.idToken": "",
    "ttl.refreshToken": "",
    requirePkce: "1",
    access: "all",
    allowedUsers: "",
  };

  async function fixture(): Promise<Fixture> {
    const app = await instance();
    const { user: owner, browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const { user: member } = await signedIn(app, "member@example.com", []);
    const role = await addRole(app, "Support", ["roles:read"]);
    const clientId = shownValue(await (await browser.submit("/admin/apps/new", appFields)).text(), "field-client-id");
    await app.store.consents.save(member.id, clientId, ["openid"], START, audit("consent.granted"));
    const secretId = (await app.store.apps.find(clientId))?.secrets[0]?.id ?? "";
    return { app, owner: browser, ownerId: owner.id, member, role, clientId, secretId };
  }

  // Each dashboard change, as an admin makes it, and the entry it must leave: its action, by the admin, about its
  // target. `target` runs after the change, for a target the change creates.
  const changes: readonly {
    readonly action: string;
    readonly change: (f: Fixture) => Promise<Response>;
    readonly target: (f: Fixture) => Promise<string | undefined>;
  }[] = [
    {
      action: "user.updated",
      change: (f) =>
        f.owner.submit(`/admin/users/${f.member.id}`, { name: "Renamed", email: f.member.email, verified: "1" }),
      target: async (f) => f.member.id,
    },
    {
      action: "user.roles_changed",
      change: (f) =>
        f.owner.submit(`/admin/users/${f.member.id}`, { role: f.role.id }, `/admin/users/${f.member.id}/roles`),
      target: async (f) => f.member.id,
    },
    {
      action: "user.disabled",
      change: (f) =>
        f.owner.submit(`/admin/users/${f.member.id}`, { status: "disabled" }, `/admin/users/${f.member.id}/status`),
      target: async (f) => f.member.id,
    },
    {
      action: "user.enabled",
      change: async (f) => {
        await f.app.store.users.update(f.member.id, { status: "disabled" }, START, audit("user.disabled"));
        return f.owner.submit(
          `/admin/users/${f.member.id}`,
          { status: "active" },
          `/admin/users/${f.member.id}/status`,
        );
      },
      target: async (f) => f.member.id,
    },
    {
      action: "user.sessions_ended",
      change: (f) => f.owner.submit(`/admin/users/${f.member.id}`, {}, `/admin/users/${f.member.id}/sessions/end`),
      target: async (f) => f.member.id,
    },
    {
      action: "user.deleted",
      change: (f) => f.owner.submit(`/admin/users/${f.member.id}/delete`, {}),
      target: async (f) => f.member.id,
    },
    {
      action: "role.created",
      change: (f) => f.owner.submit("/admin/roles/new", { name: "Readers", description: "", permission: "roles:read" }),
      target: async (f) => (await f.app.store.roles.list()).find((role) => role.name === "Readers")?.id,
    },
    {
      action: "role.updated",
      change: (f) =>
        f.owner.submit(`/admin/roles/${f.role.id}`, { name: "Helpdesk", description: "", permission: "roles:read" }),
      target: async (f) => f.role.id,
    },
    {
      action: "role.mfa_required",
      change: (f) => f.owner.submit(`/admin/roles/${f.role.id}`, { require: "1" }, `/admin/roles/${f.role.id}/mfa`),
      target: async (f) => f.role.id,
    },
    {
      action: "role.deleted",
      change: (f) => f.owner.submit(`/admin/roles/${f.role.id}/delete`, {}),
      target: async (f) => f.role.id,
    },
    {
      action: "app.created",
      change: (f) => f.owner.submit("/admin/apps/new", { ...appFields, name: "Calendar" }),
      target: async (f) => (await f.app.store.apps.list()).find((each) => each.name === "Calendar")?.clientId,
    },
    {
      action: "app.updated",
      change: (f) => f.owner.submit(`/admin/apps/${f.clientId}`, { ...appFields, name: "Renamed" }),
      target: async (f) => f.clientId,
    },
    {
      action: "app.disabled",
      change: (f) => f.owner.submit(`/admin/apps/${f.clientId}`, { enabled: "0" }, `/admin/apps/${f.clientId}/status`),
      target: async (f) => f.clientId,
    },
    {
      action: "app.secret_created",
      change: (f) => f.owner.submit(`/admin/apps/${f.clientId}`, {}, `/admin/apps/${f.clientId}/secrets`),
      target: async (f) => f.clientId,
    },
    {
      action: "app.secret_deleted",
      change: (f) =>
        f.owner.submit(`/admin/apps/${f.clientId}`, {}, `/admin/apps/${f.clientId}/secrets/${f.secretId}/delete`),
      target: async (f) => f.clientId,
    },
    {
      action: "consent.revoked",
      change: (f) =>
        f.owner.submit(`/admin/apps/${f.clientId}`, {}, `/admin/apps/${f.clientId}/consents/${f.member.id}/delete`),
      target: async (f) => f.member.id,
    },
    {
      action: "app.deleted",
      change: (f) => f.owner.submit(`/admin/apps/${f.clientId}/delete`, {}),
      target: async (f) => f.clientId,
    },
    {
      action: "signing_key.rotation_started",
      change: async (f) => {
        await f.owner.get("/jwks");
        return f.owner.submit("/admin/keys", {}, "/admin/keys/rotate");
      },
      target: async (f) => (await f.app.store.signingKeys.list()).find((key) => key.state === "next")?.kid,
    },
  ];

  // Invariant 7: each change passes its entry to the store call that makes it.
  it.each(changes)("I7 shouldRecordTheAdminsEntryFor[$action]", async ({ action, change, target }) => {
    const f = await fixture();
    const entries = async () => (await f.app.store.audit.list({ action, limit: 10, offset: 0 })).items;
    const before = new Set((await entries()).map((entry) => entry.id));

    const response = await change(f);

    expect(response.status, "the change succeeded").toBeLessThan(400);
    const added = (await entries()).filter((entry) => !before.has(entry.id));
    expect(added.map((entry) => [entry.actor, entry.targetId])).toEqual([
      [{ type: "user", id: f.ownerId }, await target(f)],
    ]);
  });

  it("shouldFilterByAction", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await signIn(new Browser(app.handler), "owner@example.com", `${PASSWORD}!`);

    const page = await (await browser.get("/admin/audit?action=user.sign_in_failed")).text();

    expect(page).toContain("wrong_password");
    expect(page).not.toContain('<code class="code">user.signed_in</code>');
  });
});

describe("second factor", () => {
  it("shouldRemoveAUsersAuthenticatorForAnAdminWhoMayChangeThem", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const { user: member, browser: memberBrowser } = await signedIn(app, "member@example.com", []);
    await enroll(app, memberBrowser);

    const page = await (await browser.get(`/admin/users/${member.id}`)).text();
    const response = await browser.post(`/admin/users/${member.id}/mfa/remove`, { csrf: csrfOf(page) });

    expect(page).toContain(`action="/admin/users/${member.id}/mfa/remove"`);
    expect(response.headers.get("Location")).toBe(`/admin/users/${member.id}?done=mfaRemoved`);
    expect(await app.store.mfa.findTotp(member.id)).toBeUndefined();
    const entries = await app.store.audit.list({ action: "user.mfa_reset", limit: 10, offset: 0 });
    expect(entries.items.map((entry) => entry.targetId)).toEqual([member.id]);
  });

  it("shouldLetOnlyAnAdminHoldingWhatARoleGrantsRequireItOfItsMembers", async () => {
    const app = await instance();
    const editor = await addRole(app, "Role editor", ["roles:read", "roles:write"]);
    const { browser: limited } = await signedIn(app, "editor@example.com", [editor.id]);
    const { browser: owner } = await signedIn(app, "owner@example.com", ["owner"]);

    const refused = await limited.submit("/admin/roles/admin", { require: "1" }, "/admin/roles/admin/mfa");
    const page = await (await owner.get("/admin/roles/admin")).text();
    const allowed = await owner.post("/admin/roles/admin/mfa", { csrf: csrfOf(page), require: "1" });

    expect(refused.status).toBe(403);
    expect(page).toContain('action="/admin/roles/admin/mfa"');
    expect(allowed.headers.get("Location")).toBe("/admin/roles/admin?done=roleMfaSaved#role-mfa");
    expect((await app.store.roles.find("admin"))?.requiresMfa).toBe(true);
    expect(await (await owner.get("/admin/roles/admin")).text()).toContain("Stop requiring it");
  });

  it("shouldRequireItOfEveryoneFromTheSettingsPage", async () => {
    const app = await instance();
    const { browser: owner } = await signedIn(app, "owner@example.com", ["owner"]);
    const { browser: member } = await signedIn(app, "member@example.com", []);

    const on = await owner.submit("/admin/settings", { mfa_required: "on", registration: "closed" });
    const isOn = await app.store.settings.get(MFA_REQUIRED_SETTING);
    const off = await owner.submit("/admin/settings", { registration: "closed" });

    expect(on.headers.get("Location")).toBe("/admin/settings?done=signInSaved#settings-mfa");
    expect(isOn).toBe(true);
    expect(off.headers.get("Location")).toBe("/admin/settings?done=signInSaved#settings-mfa");
    expect(await app.store.settings.get(MFA_REQUIRED_SETTING)).toBe(false);
    expect((await member.get("/admin/settings")).status).toBe(403);
  });
});

describe("dashboard presentation", () => {
  it("shouldShowBuiltInRolesByTheirLabelAndTheNameAppsSee", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const list = await (await browser.get("/admin/roles")).text();
    const detail = await (await browser.get("/admin/roles/owner")).text();

    expect(list).toMatch(/href="\/admin\/roles\/owner">\s*Owner\s*</);
    expect(detail).toMatch(/<h1 class="text-title">\s*Owner\s*<\/h1>/);
    expect(detail).toContain('<code class="code">owner</code>');
  });

  it("shouldListUsersByNameWithTheSameAvatarAsTheirPageAndTheDestructiveActionsInItsMenu", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const user = await addUser(app, { email: "ada@example.com", name: "Ada Lovelace" });

    const list = await (await browser.get("/admin/users")).text();
    const detail = await (await browser.get(`/admin/users/${user.id}`)).text();
    const tint = (page: string) => new RegExp(`(avatar-tint-\\d)[^>]*>\\s*A\\s*<`).exec(page)?.[1];

    expect(list).toMatch(new RegExp(`href="/admin/users/${user.id}">\\s*Ada Lovelace\\s*<`));
    expect(tint(list)).toBeDefined();
    expect(tint(detail)).toBe(tint(list));
    // Each destructive action is in the `…` menu, asks in a dialog, and links to a page that asks without the script.
    const menu = detail.slice(
      detail.indexOf('id="user-actions"'),
      detail.indexOf("</div>", detail.indexOf('id="user-actions"')),
    );
    for (const [dialog, path] of [
      ["user-end-sessions", "sessions/end"],
      ["user-disable", "status"],
      ["user-delete", "delete"],
    ]) {
      expect(menu).toContain(`href="/admin/users/${user.id}/${path}" data-dialog="${dialog}"`);
      expect(detail).toMatch(new RegExp(`id="${dialog}"[\\s\\S]*?action="/admin/users/${user.id}/${path}"`));
      // oxlint-disable-next-line no-await-in-loop -- one request at a time, as a browser makes them.
      expect((await browser.get(`/admin/users/${user.id}/${path}`)).status).toBe(200);
    }
    expect(detail).not.toContain('id="user-danger"');
  });

  it("shouldShowMembersAndInvitationsAsSeparateTabs", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await addUser(app, { email: "ada@example.com", name: "Ada Lovelace" });

    const members = await (await browser.get("/admin/users")).text();
    const invitations = await (await browser.get("/admin/users?view=invitations")).text();

    expect(members).toMatch(/class="tab"\s+href="\/admin\/users"\s+aria-current="page"/);
    expect(members).toContain("Ada Lovelace");
    expect(members).not.toContain("No invitations waiting");
    expect(invitations).toMatch(/class="tab"\s+href="\/admin\/users\?view=invitations"\s+aria-current="page"/);
    expect(invitations).toContain("No invitations waiting");
    expect(invitations).not.toContain("Ada Lovelace");
  });

  it("shouldShowTheNewUsersLinkToCopyAndADoneLinkBackToTheList", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const page = await (await browser.submit("/admin/users/new", { email: "new@example.com", name: "" })).text();

    expect(shownValue(page, "field-link")).toContain("/password?token=");
    expect(page).toContain("data-select-all");
    const created = (await app.store.users.findByEmail("new@example.com"))?.user;
    const done = `/admin/users?highlight=${created?.id}#user-${created?.id}`;
    expect(page).toContain(`href="${done}"`);
    expect(page).toContain(`data-replace-url="/admin/users/${created?.id}"`);
    expect(page).toMatch(/\?highlight=[^"]*"[^>]*>[\s\S]*?Done/);
    expect(page).toContain('href="/admin/users/new"');
    // "Done" marks the new user's row on the list and scrolls to it; no other row is marked.
    const list = await (await browser.get(done)).text();
    expect(list).toMatch(new RegExp(`id="user-${created?.id}"\\s+class="row-new"`));
    expect(list.match(/class="row-new"/g)).toHaveLength(1);
    expect(await (await browser.get("/admin/users")).text()).not.toContain('class="row-new"');
  });

  it("shouldBadgeOnlyTheUsersWhoAreNotActiveAndConfirmed", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await addUser(app, { email: "unconfirmed@example.com", isEmailVerified: false });
    await addUser(app, { email: "pending@example.com", status: "pending" });
    await addUser(app, { email: "disabled@example.com", status: "disabled" });

    const list = await (await browser.get("/admin/users")).text();

    expect(list).not.toMatch(/>\s*Active\s*</);
    expect(list).toMatch(/status-badge-pending">(?:(?!<\/span>\s*<\/span>)[\s\S])*Not confirmed/);
    expect(list).toMatch(/class="user-status user-status-pending">\s*Pending\s*</);
    expect(list).toMatch(/class="user-status user-status-inactive">\s*Disabled\s*</);
    expect(list).toMatch(/<th[^>]*>\s*Status\s*</);
  });

  it("shouldLeaveOutTheStatusColumnWhenEveryListedUserIsActive", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await addUser(app, { email: "unconfirmed@example.com", isEmailVerified: false });

    const list = await (await browser.get("/admin/users")).text();

    expect(list).toContain("unconfirmed@example.com");
    expect(list).not.toMatch(/<th[^>]*>\s*Status\s*</);
  });

  it("shouldSayWhenAPageIsPastTheEndAndLinkToTheFirst", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const members = await (await browser.get("/admin/users?page=9")).text();

    // The tab still counts the owner, so the page says it is past the end rather than that nobody is here.
    expect(members).toContain("Nothing on this page");
    expect(members).not.toContain("No users yet");
  });

  it("shouldReturnToTheSectionJustSavedAndEditTheProfileWithoutTheScript", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const user = await addUser(app, { email: "ada@example.com", name: "Ada" });
    const role = await addRole(app, "Support", []);

    const page = await (await browser.get(`/admin/users/${user.id}`)).text();
    const editing = await (await browser.get(`/admin/users/${user.id}?edit=profile`)).text();
    const profile = await browser.submit(`/admin/users/${user.id}`, { name: "Ada L", email: "ada@example.com" });
    const roles = await browser.submit(`/admin/users/${user.id}`, { role: role.id }, `/admin/users/${user.id}/roles`);
    const permissions = await browser.submit(`/admin/roles/${role.id}`, { name: "Support", description: "" });

    // The profile reads as rows; "Edit" opens a dialog, or without the script, the same page with the form in place.
    expect(page).toMatch(
      new RegExp(`href="/admin/users/${user.id}\\?edit=profile#user-profile"[^>]*data-dialog="user-edit"`),
    );
    expect(page).toContain('id="user-edit"');
    expect(editing).toContain('name="name"');
    expect(editing).not.toContain('id="user-edit"');
    expect(profile.headers.get("Location")).toBe(`/admin/users/${user.id}?done=profileSaved#user-profile`);
    expect(roles.headers.get("Location")).toBe(`/admin/users/${user.id}?done=rolesSaved#user-roles`);
    expect(permissions.headers.get("Location")).toBe(`/admin/roles/${role.id}?done=permissionsSaved#role-permissions`);
    expect(await (await browser.get(`/admin/users/${user.id}?done=profileSaved`)).text()).toContain("Profile saved.");
    expect(await (await browser.get(`/admin/users/${user.id}?done=rolesSaved`)).text()).toContain("Roles saved.");
    expect(await (await browser.get(`/admin/roles/${role.id}?done=permissionsSaved`)).text()).toContain(
      "Permissions saved.",
    );
    expect((await app.store.users.findById(user.id))?.user.name).toBe("Ada L");
  });
});
