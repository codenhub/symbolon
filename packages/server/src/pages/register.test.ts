import { randomId, sha256, type Role, type User } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import {
  addUser,
  Browser,
  csrfOf,
  instance,
  ISSUER,
  linkIn,
  PASSWORD,
  setUpMail,
  signIn,
  START,
  type Instance,
} from "../../tests/browser";
import { PAGE_SIZE } from "../admin/layout";
import { CONFIRM_LINK_SECONDS } from "../emails";
import { MAIL_SETTING } from "../mail";
import { REGISTRATION_SETTING, type RegistrationMode } from "../registration";

const audit = (action: string) => ({ id: randomId(), at: START, action, actor: { type: "system" as const } });
const NEW_PASSWORD = `${PASSWORD} anew`;

async function setMode(app: Instance, mode: RegistrationMode): Promise<void> {
  await app.store.settings.set(REGISTRATION_SETTING, mode, audit("settings.updated"));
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

async function signedIn(app: Instance, email: string, roleIds: readonly string[] = []) {
  const user = await addUser(app, { email });
  await app.store.users.setRoles(user.id, roleIds, audit("user.roles_changed"));
  const browser = new Browser(app.handler);
  await signIn(browser, email);
  return { user, browser };
}

function tokenOf(link: string): string {
  return new URL(link, ISSUER).searchParams.get("token") ?? "";
}

/** Creates the account a `/join` link offers. */
async function join(app: Instance, link: string, password = NEW_PASSWORD, name = "New Person"): Promise<Response> {
  // A link no longer valid shows no form, so the CSRF token comes from another page, to check that posting it anyway
  // is still refused.
  const browser = new Browser(app.handler);
  const page = await (await browser.get(link)).text();
  const csrf = page.includes('name="csrf"') ? csrfOf(page) : csrfOf(await (await browser.get("/login")).text());
  return browser.post("/join", { csrf, token: tokenOf(link), name, password, confirm: password });
}

async function expectInvalidJoin(app: Instance, link: string): Promise<void> {
  const response = await new Browser(app.handler).get(link);
  const page = await response.text();
  expect(response.status).toBe(400);
  expect(page).toContain("Link not valid");
  expect(page).toContain('href="/login"');
  expect(page).not.toContain("<form");
}

async function userAt(app: Instance, email: string): Promise<{ user: User; roles: readonly string[] } | undefined> {
  const found = await app.store.users.findByEmail(email);
  return found === undefined
    ? undefined
    : { user: found.user, roles: (await app.store.users.rolesOf(found.user.id)).map((role) => role.id) };
}

// An invitation stored as sending one would, without the mail: `sentBy` is who the token says sent it.
async function storeInvitation(
  app: Instance,
  options: { email: string; sentBy?: string | undefined; data?: object; at?: number },
): Promise<string> {
  const token = randomId();
  const at = options.at ?? START;
  await app.store.oneTimeTokens.create(
    {
      hash: await sha256(token),
      purpose: "invitation",
      data: JSON.stringify({ id: randomId(), email: options.email, roles: [], ...options.data }),
      createdBy: options.sentBy,
      createdAt: at,
      expiresAt: at + 86_400,
    },
    undefined,
  );
  return `/join?token=${token}`;
}

async function actions(app: Instance): Promise<string[]> {
  return (await app.store.audit.list({ limit: 100, offset: 0 })).items.map((entry) => entry.action);
}

describe("registration modes", () => {
  it("shouldBeClosedOnANewInstance_I1", async () => {
    const app = await instance();
    await setUpMail(app);
    const { browser } = await signedIn(app, "member@example.com");

    const register = await new Browser(app.handler).get("/register");
    const login = await (await new Browser(app.handler).get("/login")).text();
    const account = await (await browser.get("/")).text();

    expect(register.status).toBe(404);
    expect(login).not.toContain('href="/register"');
    expect(account).not.toContain("/account/invite");
    expect((await browser.get("/account/invite")).status).toBe(404);
  });

  it("shouldOpenOnlyWithMailAndKeepMailWhileOpen", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const withoutMail = await browser.submit("/admin/settings", { registration: "open" });
    await setUpMail(app);
    const withMail = await browser.submit("/admin/settings", { registration: "open" });
    const mailOff = await browser.submit("/admin/settings", { provider: "none" }, "/admin/settings/mail");

    expect(withoutMail.status).toBe(400);
    expect(await withoutMail.text()).toContain("set up email first");
    expect(withMail.headers.get("Location")).toBe("/admin/settings?done=signInSaved#settings-mfa");
    expect(await app.store.settings.get(REGISTRATION_SETTING)).toBe("open");
    expect(mailOff.status).toBe(409);
    expect(await app.store.settings.get(MAIL_SETTING)).not.toBeNull();
    const entries = await app.store.audit.list({ action: "settings.updated", limit: 10, offset: 0 });
    expect(entries.items.map((entry) => entry.details)).toContainEqual({ value: "open" });
  });
});

describe("signing up", () => {
  it("shouldCreateTheAccountOnlyOnSubmit_I5", async () => {
    const app = await instance();
    await setUpMail(app);
    await setMode(app, "open");
    const browser = new Browser(app.handler);
    expect(await (await browser.get("/login")).text()).toContain('href="/register"');

    const asked = await browser.submit("/register", { email: "New@Example.com" });

    expect(asked.status).toBe(200);
    expect(await userAt(app, "new@example.com")).toBeUndefined();
    expect(app.mail.map((mail) => [mail.to, mail.subject])).toEqual([
      ["new@example.com", "Create your account at id.example.com"],
    ]);
    const link = linkIn(app.mail[0]);
    expect(link.startsWith("/join?token=")).toBe(true);
    // Opening the link shows the address and spends nothing: mail scanners open links.
    expect(await (await new Browser(app.handler).get(link)).text()).toContain("new@example.com");
    expect((await join(app, link)).status).toBe(200);
    const created = await userAt(app, "new@example.com");
    expect(created?.user).toMatchObject({ name: "New Person", status: "active", isEmailVerified: true });
    expect(created?.roles).toEqual([]);
    expect((await signIn(new Browser(app.handler), "new@example.com", NEW_PASSWORD)).headers.get("Location")).toBe("/");
    expect(await actions(app)).toContain("user.registered");
    await expectInvalidJoin(app, link);
    expect((await join(app, link)).status).toBe(400);
  });

  it("shouldStoreTheLinkAsADigest_I2", async () => {
    const app = await instance();
    await setUpMail(app);
    await setMode(app, "open");

    await new Browser(app.handler).submit("/register", { email: "new@example.com" });

    const token = tokenOf(linkIn(app.mail[0]));
    const [stored] = await app.store.oneTimeTokens.listLive("invitation", app.clock.now);
    expect(stored?.hash).toBe(await sha256(token));
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it("shouldAnswerTheSameWhetherOrNotTheAddressHasAnAccount_I3", async () => {
    const app = await instance();
    await setUpMail(app);
    await setMode(app, "open");
    await addUser(app, { email: "taken@example.com" });

    const taken = await new Browser(app.handler).submit("/register", { email: "taken@example.com" });
    const free = await new Browser(app.handler).submit("/register", { email: "free@example.com" });

    expect(taken.status).toBe(free.status);
    // The form to send the link again carries each browser's own CSRF token, drawn at random whatever the address.
    const answer = async (response: Response, local: string) =>
      (await response.text())
        .replaceAll(`${local}@`, "x@")
        .replaceAll(/name="csrf" value="[^"]*"/g, 'name="csrf" value=""');
    expect(await answer(taken, "taken")).toBe(await answer(free, "free"));
    expect(app.mail.map((mail) => [mail.to, mail.subject])).toEqual([
      ["taken@example.com", "You already have an account at id.example.com"],
      ["free@example.com", "Create your account at id.example.com"],
    ]);
    expect(linkIn(app.mail[0])).toBe("/login");
    expect(await app.store.oneTimeTokens.listLive("invitation", app.clock.now)).toHaveLength(1);
  });

  it("shouldKeepTheLinkThroughAMistakeInTheForm", async () => {
    const app = await instance();
    await setUpMail(app);
    await setMode(app, "open");
    await new Browser(app.handler).submit("/register", { email: "new@example.com" });
    const link = linkIn(app.mail[0]);

    const short = await join(app, link, "short");
    const done = await join(app, link);

    expect(short.status).toBe(400);
    expect(done.status).toBe(200);
  });

  it("shouldStopWorkingAfterADayOrOnceRegistrationCloses", async () => {
    const app = await instance();
    await setUpMail(app);
    await setMode(app, "open");
    await new Browser(app.handler).submit("/register", { email: "late@example.com" });
    await new Browser(app.handler).submit("/register", { email: "closed@example.com" });
    const [late, closed] = app.mail.map((mail) => linkIn(mail));

    app.clock.now += CONFIRM_LINK_SECONDS + 1;
    await expectInvalidJoin(app, late ?? "");
    const expired = await join(app, late ?? "");
    app.clock.now -= CONFIRM_LINK_SECONDS + 1;
    await setMode(app, "invite_only");
    await expectInvalidJoin(app, closed ?? "");
    const refused = await join(app, closed ?? "");

    expect([expired.status, refused.status]).toEqual([400, 400]);
    expect(await userAt(app, "closed@example.com")).toBeUndefined();
  });
});

describe("invitations", () => {
  it("shouldInviteWithRolesAndListTheInvitation", async () => {
    const app = await instance();
    await setUpMail(app);
    const viewers = await addRole(app, "viewers", ["audit:read"]);
    const { user: owner, browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const sent = await browser.submit("/admin/users/invite", { email: "new@example.com", role: viewers.id });

    expect(sent.headers.get("Location")).toBe("/admin/users/invite?sent=1");
    // The same page for every address (invariant 3), which names none.
    expect(await (await browser.get("/admin/users/invite?sent=1")).text()).not.toContain("new@example.com");
    expect(app.mail.map((mail) => [mail.to, mail.subject])).toEqual([
      ["new@example.com", "You're invited to id.example.com"],
    ]);
    expect(app.mail[0]?.text).toContain("owner@example.com invited you");
    const list = await (await browser.get("/admin/users?view=invitations")).text();
    expect(list).toContain("new@example.com");
    expect(list).toContain("viewers");
    expect((await join(app, linkIn(app.mail[0]))).status).toBe(200);
    expect((await userAt(app, "new@example.com"))?.roles).toEqual([viewers.id]);
    const invited = await app.store.audit.list({ action: "user.invited", limit: 10, offset: 0 });
    expect(invited.items.map((entry) => [entry.actor, entry.details])).toEqual([
      [{ type: "user", id: owner.id }, { roles: [viewers.id] }],
    ]);
    expect(JSON.stringify(invited)).not.toContain("new@example.com");
    expect(await (await browser.get("/admin/users?view=invitations")).text()).not.toContain("Revoke");
  });

  it("shouldNotGrantMoreThanTheInviterHolds", async () => {
    const app = await instance();
    await setUpMail(app);
    const helpdesk = await addRole(app, "helpdesk", ["users:read", "users:write"]);
    const auditors = await addRole(app, "auditors", ["audit:read"]);
    const { browser } = await signedIn(app, "help@example.com", [helpdesk.id]);

    const refused = await browser.submit("/admin/users/invite", { email: "new@example.com", role: auditors.id });

    expect(refused.status).toBe(403);
    expect(app.mail).toEqual([]);
  });

  it("shouldStopWorkingWhenTheInviterLosesAccess", async () => {
    const app = await instance();
    await setUpMail(app);
    const auditors = await addRole(app, "auditors", ["audit:read"]);
    const helpdesk = await addRole(app, "helpdesk", ["users:read", "users:write", "audit:read"]);
    const { user: inviter, browser } = await signedIn(app, "help@example.com", [helpdesk.id]);
    await browser.submit("/admin/users/invite", { email: "first@example.com", role: auditors.id });
    await browser.submit("/admin/users/invite", { email: "second@example.com", role: auditors.id });
    const [first, second] = app.mail.map((mail) => linkIn(mail));

    // Without audit:read, the inviter can no longer grant the role: the account comes without it.
    await app.store.roles.update(
      helpdesk.id,
      { name: "helpdesk", description: "", permissions: ["users:read", "users:write"] },
      START,
      audit("role.updated"),
    );
    expect((await join(app, first ?? "")).status).toBe(200);
    // Disabled, the inviter's invitations stop working.
    await app.store.users.update(inviter.id, { status: "disabled" }, START, audit("user.updated"));
    const refused = await join(app, second ?? "");

    expect((await userAt(app, "first@example.com"))?.roles).toEqual([]);
    expect(refused.status).toBe(400);
    expect(await userAt(app, "second@example.com")).toBeUndefined();
  });

  it("shouldRevokeAnInvitation", async () => {
    const app = await instance();
    await setUpMail(app);
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await browser.submit("/admin/users/invite", { email: "new@example.com" });
    const list = await (await browser.get("/admin/users?view=invitations")).text();
    const action = /action="(\/admin\/users\/invitations\/[^"]+\/revoke)"/.exec(list)?.[1] ?? "";

    const revoked = await browser.submit("/admin/users", {}, action);

    expect(revoked.headers.get("Location")).toBe("/admin/users?view=invitations&done=invitationRevoked");
    expect((await join(app, linkIn(app.mail[0]))).status).toBe(400);
    expect(await actions(app)).toContain("user.invitation_revoked");
    expect(await (await browser.get("/admin/users?view=invitations")).text()).not.toContain("new@example.com");
  });

  it("shouldListTheNewestInvitationsAndRevokeAnyOfThem", async () => {
    const app = await instance();
    const { user: owner, browser } = await signedIn(app, "owner@example.com", ["owner"]);
    const oldest = await storeInvitation(app, { email: "oldest@example.com", sentBy: owner.id });
    for (let index = 1; index <= PAGE_SIZE; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each is newer than the one before.
      await storeInvitation(app, { email: `new${index}@example.com`, sentBy: owner.id, at: START + index });
    }
    const oldestToken = await app.store.oneTimeTokens.find(await sha256(tokenOf(oldest)), "invitation", START);
    const oldestId = (JSON.parse(oldestToken?.data ?? "{}") as { id?: string }).id ?? "";

    const list = await (await browser.get("/admin/users?view=invitations")).text();
    const next = await (await browser.get("/admin/users?view=invitations&page=2")).text();
    const revoked = await browser.submit("/admin/users", {}, `/admin/users/invitations/${oldestId}/revoke`);

    expect(list).toContain(`new${PAGE_SIZE}@example.com`);
    expect(list).not.toContain("oldest@example.com");
    expect(next).toContain("oldest@example.com");
    expect(revoked.headers.get("Location")).toBe("/admin/users?view=invitations&done=invitationRevoked");
    expect((await join(app, oldest)).status).toBe(400);
  });

  it("shouldSayAnInvitationsPagePastTheEndIsNotAnEmptyList", async () => {
    const app = await instance();
    const { user: owner, browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await storeInvitation(app, { email: "invited@example.com", sentBy: owner.id });

    const page = await (await browser.get("/admin/users?view=invitations&page=9")).text();

    // The tab counts one invitation, so the page says it is past the end and links back, not "No invitations waiting".
    expect(page).toContain("Nothing on this page");
    expect(page).toContain('href="/admin/users?view=invitations"');
    expect(page).not.toContain("No invitations waiting");
  });

  it("shouldNotTakeTheSenderFromTheLinksData", async () => {
    const app = await instance();
    const owner = await addUser(app, { email: "owner@example.com" });
    await app.store.users.setRoles(owner.id, ["owner"], audit("user.roles_changed"));
    await setMode(app, "open");
    const link = await storeInvitation(app, {
      email: "new@example.com",
      data: { invitedBy: owner.id, roles: ["owner"] },
    });

    expect((await join(app, link)).status).toBe(200);
    expect((await userAt(app, "new@example.com"))?.roles).toEqual([]);
  });

  it("shouldAlsoWriteTheSenderIntoTheDataForThePreviousRelease", async () => {
    const app = await instance();
    await setUpMail(app);
    await setMode(app, "open");
    const { user: owner, browser } = await signedIn(app, "owner@example.com", ["owner"]);
    await browser.submit("/admin/users/invite", { email: "invited@example.com" });
    await new Browser(app.handler).submit("/register", { email: "signed-up@example.com" });

    const [invited, signedUp] = await Promise.all(
      app.mail.map(async (mail) =>
        app.store.oneTimeTokens.find(await sha256(tokenOf(linkIn(mail))), "invitation", START),
      ),
    );

    const sender = (data = "{}") => (JSON.parse(data) as { invitedBy?: string }).invitedBy;
    expect([invited?.createdBy, sender(invited?.data)]).toEqual([owner.id, owner.id]);
    expect(signedUp).toBeDefined();
    expect([signedUp?.createdBy, sender(signedUp?.data)]).toEqual([undefined, undefined]);
  });

  it("shouldLetAnyUserInviteOnlyInInviteOnlyMode", async () => {
    const app = await instance();
    await setUpMail(app);
    await setMode(app, "invite_only");
    const { browser } = await signedIn(app, "member@example.com");
    expect(await (await browser.get("/")).text()).toContain('href="/account/invite"');

    const sent = await browser.submit("/account/invite", { email: "friend@example.com", role: "owner" });
    const link = linkIn(app.mail[0]);
    await browser.submit("/account/invite", { email: "later@example.com" });
    const later = linkIn(app.mail[1]);
    expect((await join(app, link)).status).toBe(200);
    await setMode(app, "closed");

    expect(sent.headers.get("Location")).toBe("/?done=invitationSent");
    expect(app.mail[0]?.text).toContain("member@example.com invited you");
    expect((await userAt(app, "friend@example.com"))?.roles).toEqual([]);
    // Once registration closes, an invitation from someone who cannot add users stops working.
    expect((await join(app, later)).status).toBe(400);
  });

  it("shouldNotSayWhetherTheInvitedAddressHasAnAccount_I3", async () => {
    const app = await instance();
    await setUpMail(app);
    await setMode(app, "invite_only");
    await addUser(app, { email: "taken@example.com" });
    const { browser } = await signedIn(app, "member@example.com");

    const taken = await browser.submit("/account/invite", { email: "taken@example.com" });
    const free = await browser.submit("/account/invite", { email: "free@example.com" });

    expect(taken.headers.get("Location")).toBe(free.headers.get("Location"));
    expect(app.mail.map((mail) => [mail.to, mail.subject])).toEqual([
      ["taken@example.com", "You already have an account at id.example.com"],
      ["free@example.com", "You're invited to id.example.com"],
    ]);
    expect(app.mail[0]?.text).toContain("member@example.com invited you");
  });

  it("shouldHideInvitingWithoutMail", async () => {
    const app = await instance();
    const { browser } = await signedIn(app, "owner@example.com", ["owner"]);

    const list = await (await browser.get("/admin/users")).text();

    expect(list).not.toContain('href="/admin/users/invite"');
    expect((await browser.get("/admin/users/invite")).status).toBe(409);
  });
});
