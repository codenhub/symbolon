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
    expect(page).toContain(`<code class="code">${member.id}</code>`);
  });

  it("shouldShowTheCodeOfAnActionItCannotDescribe", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await app.store.audit.record({ id: randomId(), at: START, action: "future.thing", actor: { type: "system" } });

    const page = await (await browser.get("/admin/audit?action=future.thing")).text();

    expect(text(page)).toContain("Symbolon future.thing");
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
    expect(page).toContain(`data-copy="${secret}"`);
    expect(page).toMatch(/class="alert warning"\s+id="field-secret-once"/);
  });
});
