import { randomId, type Role, type User } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { addUser, Browser, instance, type Instance, signIn, START } from "../../tests/browser";

const audit = (action: string) => ({ id: randomId(), at: START, action, actor: { type: "system" as const } });

async function signedIn(
  app: Instance,
  email: string,
  roleIds: readonly string[],
): Promise<{ user: User; browser: Browser }> {
  const user = await addUser(app, { email, name: email.split("@")[0] ?? "" });
  await app.store.users.setRoles(user.id, roleIds, audit("user.roles_changed"));
  const browser = new Browser(app.handler);
  await signIn(browser, email);
  return { user, browser };
}

async function addRole(app: Instance, permissions: readonly string[]): Promise<Role> {
  const role: Role = {
    id: randomId(),
    name: "Auditor",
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

// The markup's text, with tags and the whitespace between them removed.
const text = (page: string) => page.replaceAll(/<[^>]+>/g, " ").replaceAll(/\s+/g, " ");

describe("audit log", () => {
  it("shouldDescribeEntriesWithTheNamesTheReaderMaySee", async () => {
    const app = await instance();
    const { user: owner, browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const member = await addUser(app, { email: "member@example.com", name: "Ana Souza" });
    await app.store.audit.record({
      id: randomId(),
      at: START,
      action: "user.disabled",
      actor: { type: "user", id: owner.id },
      targetType: "user",
      targetId: member.id,
    });

    const page = await (await browser.get("/admin/audit?action=user.disabled")).text();

    expect(text(page)).toContain("owner disabled Ana Souza");
    expect(page).toContain(`href="/admin/audit?subject=${member.id}"`);
  });

  it("shouldNameUsersByIdToAReaderWhoMayNotSeeUsers", async () => {
    const app = await instance();
    const auditor = await addRole(app, ["audit:read"]);
    const { browser } = await signedIn(app, "auditor@example.com", [auditor.id]);
    const member = await addUser(app, { email: "member@example.com", name: "Ana Souza" });
    await app.store.audit.record({
      id: randomId(),
      at: START,
      action: "user.mfa_enabled",
      actor: { type: "user", id: member.id },
      targetType: "user",
      targetId: member.id,
    });

    const page = await (await browser.get("/admin/audit?action=user.mfa_enabled")).text();

    expect(page).not.toContain("Ana Souza");
    expect(page).not.toContain("member@example.com");
    expect(page).toMatch(new RegExp(`<code class="code audit-id"[^>]*>${member.id}</code>`));
  });

  it("shouldFindTheEntriesAboutAPersonSearchedByName", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const member = await addUser(app, { email: "member@example.com", name: "Ana Souza" });
    const other = await addUser(app, { email: "other@example.com", name: "Bruno Lima" });
    await Promise.all(
      [member, other].map((target) =>
        app.store.audit.record({
          id: randomId(),
          at: START,
          action: "user.disabled",
          actor: { type: "system" },
          targetType: "user",
          targetId: target.id,
        }),
      ),
    );

    const page = await (await browser.get("/admin/audit?q=ana+souza")).text();

    expect(text(page)).toContain("Entries about Ana Souza");
    expect(text(page)).toContain("Symbolon disabled Ana Souza");
    expect(text(page)).not.toContain("disabled Bruno Lima");
  });

  it("shouldOfferAChoiceWhenASearchNamesSeveralPeople", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const ana = await addUser(app, { email: "ana@example.com", name: "Ana Souza" });
    const anabel = await addUser(app, { email: "anabel@example.com", name: "Anabel Costa" });

    const page = await (await browser.get("/admin/audit?q=ana")).text();

    expect(page).toContain(`href="/admin/audit?subject=${ana.id}"`);
    expect(page).toContain(`href="/admin/audit?subject=${anabel.id}"`);
  });

  it("shouldLabelTheActionFilterAndNameRolesInTheDetails", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const member = await addUser(app, { email: "member@example.com", name: "Ana Souza" });
    const auditor = await addRole(app, ["audit:read"]);
    await app.store.audit.record({
      id: randomId(),
      at: START,
      action: "user.roles_changed",
      actor: { type: "system" },
      targetType: "user",
      targetId: member.id,
      details: { roles: [auditor.id] },
    });

    const page = await (await browser.get(`/admin/audit?subject=${member.id}`)).text();

    expect(page).toMatch(/<option\s+value="user\.roles_changed"[^>]*>\s*Roles changed\s*<\/option>/);
    expect(text(page)).toContain("Auditor");
    expect(page).not.toContain(`<code class="code">${auditor.id}</code>`);
  });

  it("shouldShowTheCodeOfAnActionItCannotDescribe", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await app.store.audit.record({ id: randomId(), at: START, action: "future.thing", actor: { type: "system" } });

    const page = await (await browser.get("/admin/audit?action=future.thing")).text();

    expect(text(page)).toContain("Symbolon future.thing");
  });
});

describe("app registration", () => {
  it("shouldKeepOptionalSettingsInAClosedDisclosureAndExplainTheDefaults", async () => {
    const { browser } = await signedIn(await instance(), "owner@example.com", ["owner"]);

    const page = await (await browser.get("/admin/apps/new")).text();

    const optional = /<details\s+class="app-optional"\s*>([\s\S]*?)<\/fieldset>\s*<div class="form-actions/.exec(
      page,
    )?.[1];
    expect(optional).toMatch(/<summary[^>]*>[\s\S]*Optional settings[\s\S]*Everyone can sign in\.[\s\S]*<\/summary>/);
    expect(optional).toMatch(/<div class="app-optional-fields">[\s\S]*Required for sign-in[\s\S]*<\/details>\s*$/);
    expect(page).toMatch(
      /class="app-type-input"\s+id="field-authMethod-0"\s+type="radio"\s+name="authMethod"[^>]*checked/,
    );
    expect(page).toContain('<i class="app-type-check ic-phosphor-check" aria-hidden="true"></i>');
    expect(page).toContain(
      '<code class="code app-type-tech" id="field-authMethod-0-method">client_secret_basic</code>',
    );
  });
});

describe("shown-once secret", () => {
  it("shouldOfferToCopyTheSecretAndWarnItIsShownOnce", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const page = await (
      await browser.submit("/admin/apps/new", {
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
      })
    ).text();

    const secret = new RegExp(`id="field-secret"[^>]*value="([^"]+)"`).exec(page)?.[1] ?? "";
    expect(secret).not.toBe("");
    expect(page.includes(`data-copy="${secret}"`)).toBe(true);
    expect(/data-replace-url="\/admin\/apps\/[^"/]+"/.test(page)).toBe(true);
    expect(page).toMatch(/class="alert warning"\s+id="field-secret-once"/);
  });
});
