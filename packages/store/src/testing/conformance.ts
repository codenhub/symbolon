import type { ClientRecord, OidcStore } from "@codenhub/oidc/provider";
import {
  StoreError,
  type App,
  type AuditEntry,
  type OneTimeToken,
  type OneTimeTokenPurpose,
  type Session,
  type Store,
  type User,
} from "@symbolon/core";

import { MIGRATIONS, MIGRATIONS_TABLE } from "../migrations";
import type { SqlValue } from "../sql";

/** One behavior every store adapter must have. */
export interface StoreConformanceCase {
  /** What the case checks, usable as a test title. */
  readonly name: string;
  /**
   * Runs the case against a freshly migrated store.
   *
   * @param store - A store no other case has used.
   * @throws {Error} When the store does not behave as the case requires.
   */
  run(store: Store): Promise<void>;
}

function check(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

// JSON with sorted keys, and without undefined members, so a record compares equal whatever its key order.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, member: unknown) =>
    member !== null && typeof member === "object" && !Array.isArray(member)
      ? Object.fromEntries(Object.entries(member).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : member,
  );
}

function same(actual: unknown, expected: unknown, message: string): void {
  const a = canonical(actual);
  const b = canonical(expected);
  check(a === b, `${message}: expected ${b}, got ${a}`);
}

async function rejectsWith(promise: Promise<unknown>, code: string, message: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    check(
      error instanceof StoreError && error.code === code,
      `${message}: expected StoreError ${code}, got ${String(error)}`,
    );
    return;
  }
  throw new Error(`${message}: expected StoreError ${code}, but the write succeeded`);
}

const NOW = 1_800_000_000;
let sequence = 0;

function id(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}-${crypto.randomUUID().slice(0, 8)}`;
}

function audit(action: string, targetId?: string): AuditEntry {
  return { id: id("audit"), at: NOW, action, actor: { type: "system" }, targetType: "test", targetId };
}

function user(overrides: Partial<User> = {}): User {
  const userId = id("user");
  return {
    id: userId,
    email: `${userId}@example.test`,
    isEmailVerified: true,
    name: "Test User",
    status: "active",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function session(userId: string, overrides: Partial<Session> = {}): Session {
  return {
    id: id("session"),
    userId,
    level: "full",
    authTime: NOW,
    amr: ["pwd"],
    createdAt: NOW,
    lastSeenAt: NOW,
    expiresAt: NOW + 3600,
    ...overrides,
  };
}

function app(overrides: Partial<App> = {}): App {
  return {
    clientId: id("app"),
    name: "Test App",
    type: "confidential",
    authMethod: "client_secret_basic",
    redirectUris: ["https://app.example/callback"],
    postLogoutRedirectUris: [],
    scopes: ["openid", "email"],
    ttl: {},
    isEnabled: true,
    isFirstParty: false,
    requirePkce: true,
    access: "all",
    allowedRoleIds: [],
    allowedUserIds: [],
    secrets: [{ id: id("secret"), hash: "digest", hint: "abcd", createdAt: NOW }],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

async function addUser(store: Store, roleIds: readonly string[] = [], overrides: Partial<User> = {}): Promise<User> {
  const created = user(overrides);
  await store.users.create(created, "hash", roleIds, audit("user.created", created.id));
  return created;
}

/** Saves an access token and a refresh token of a new grant, and returns the keys and the grant. */
async function issueTokens(
  store: Store,
  fields: { readonly subject: string; readonly clientId: string; readonly sessionId?: string },
): Promise<{ readonly grantId: string; readonly accessKey: string; readonly refreshKey: string }> {
  const grantId = id("grant");
  const accessKey = id("access");
  const refreshKey = id("refresh");
  await store.oidc.saveAccessToken(accessKey, { grantId, ...fields, scopes: ["openid"], expiresAt: NOW + 600 });
  await store.oidc.saveRefreshToken(refreshKey, {
    grantId,
    ...fields,
    scopes: ["openid"],
    authTime: NOW,
    expiresAt: NOW + 86_400,
  });
  return { grantId, accessKey, refreshKey };
}

async function isRevoked(store: Store, accessKey: string): Promise<boolean> {
  return (await store.oidc.findAccessToken(accessKey)) === undefined;
}

/**
 * The cases every adapter runs, each against its own fresh database, as its own test.
 *
 * @remarks
 * They throw rather than use a test framework's assertions, so the suite runs under Vitest, inside workerd,
 * or anywhere else an adapter is tested. {@link oidcStoreFor} runs `@codenhub/oidc/testing`'s cases alongside.
 */
export const storeConformanceCases: readonly StoreConformanceCase[] = [
  {
    name: "migrating again applies nothing and does not fail",
    async run(store) {
      await store.migrate();
    },
  },
  {
    name: "ping resolves",
    async run(store) {
      await store.ping();
    },
  },
  {
    name: "a setting never written reads as undefined",
    async run(store) {
      check((await store.settings.get("absent")) === undefined, "expected undefined for an absent setting");
    },
  },
  {
    name: "a setting reads back as a copy of what was written",
    async run(store) {
      const written = { mode: "invite-only", limits: [1, 2] };
      await store.settings.set("registration", written);
      const read = await store.settings.get("registration");
      same(read, written, "expected the written value back");
      check(read !== written, "expected a copy, not the written object");
    },
  },
  {
    name: "writing a setting again replaces it, and an audited write records its entry",
    async run(store) {
      await store.settings.set("name", "first");
      await store.settings.set("name", "second", audit("settings.updated"));
      check((await store.settings.get("name")) === "second", "expected the second value");
      same((await store.audit.list({ action: "settings.updated", limit: 10, offset: 0 })).total, 1, "audit entries");
    },
  },
  {
    name: "the built-in owner and admin roles exist after migrating",
    async run(store) {
      const roles = await store.roles.list();
      same(
        roles.filter((role) => role.isBuiltin).map((role) => role.id),
        ["admin", "owner"],
        "built-in roles",
      );
    },
  },
  {
    name: "a user reads back by id and by email, with the password hash and roles",
    async run(store) {
      const created = await addUser(store, ["admin"], { locale: "pt-BR" });
      const byId = await store.users.findById(created.id);
      const byEmail = await store.users.findByEmail(created.email);
      same(byId?.user, { ...created, locale: "pt-BR" }, "user by id");
      same(byEmail?.user.id, created.id, "user by email");
      check(byId?.passwordHash === "hash", "expected the password hash");
      same(
        (await store.users.rolesOf(created.id)).map((role) => role.id),
        ["admin"],
        "roles",
      );
      check((await store.users.findByEmail(created.email.toUpperCase())) === undefined, "email lookup is exact");
    },
  },
  {
    name: "a user's appearance is optional and can be replaced or cleared",
    async run(store) {
      const inherited = await addUser(store);
      same((await store.users.findById(inherited.id))?.user.appearance, undefined, "inherited appearance");

      const created = await addUser(store, [], { appearance: { theme: "dark", motion: "system" } });
      same((await store.users.findByEmail(created.email))?.user.appearance, created.appearance, "saved appearance");

      const appearance = { contrast: "more", motion: "reduce" } as const;
      await store.users.update(created.id, { appearance }, NOW, audit("user.updated"));
      await store.users.update(created.id, { name: "Ada" }, NOW, audit("user.updated"));
      same((await store.users.findById(created.id))?.user.appearance, appearance, "replaced appearance");

      await store.users.update(created.id, { appearance: null }, NOW, audit("user.updated"));
      same((await store.users.findById(created.id))?.user.appearance, undefined, "cleared appearance");
    },
  },
  {
    name: "a second user with the same email is refused, and nothing of the refused write remains",
    async run(store) {
      const first = await addUser(store);
      const second = user({ email: first.email });
      await rejectsWith(
        store.users.create(second, undefined, [], audit("user.created", second.id)),
        "email_taken",
        "create with a taken email",
      );
      check((await store.users.findById(second.id)) === undefined, "the refused user must not exist");
      same((await store.audit.list({ subjectId: second.id, limit: 10, offset: 0 })).total, 0, "no audit entry");
      const other = await addUser(store);
      await rejectsWith(
        store.users.update(other.id, { email: first.email }, NOW, audit("user.updated")),
        "email_taken",
        "update to a taken email",
      );
    },
  },
  {
    name: "updating a missing user is refused as not_found",
    async run(store) {
      await rejectsWith(
        store.users.update("missing", { name: "x" }, NOW, audit("user.updated")),
        "not_found",
        "update",
      );
      await rejectsWith(store.users.delete("missing", audit("user.deleted")), "not_found", "delete");
    },
  },
  {
    name: "users list in creation order, filtered by a search that treats % and _ literally, and by role",
    async run(store) {
      const alice = await addUser(store, ["admin"], { name: "Alice 100%", createdAt: NOW + 1 });
      const bob = await addUser(store, [], { name: "Bob", createdAt: NOW + 2 });
      const page = await store.users.list({ limit: 1, offset: 1 });
      same(page.total, 2, "total");
      same(
        page.items.map((item) => item.id),
        [bob.id],
        "second page",
      );
      same(
        (await store.users.list({ search: "ALICE", limit: 10, offset: 0 })).items.map((item) => item.id),
        [alice.id],
        "search ignores case",
      );
      same((await store.users.list({ search: "100%", limit: 10, offset: 0 })).total, 1, "a literal %");
      same((await store.users.list({ search: "%", limit: 10, offset: 0 })).total, 1, "% is not a wildcard");
      same((await store.users.list({ search: "_", limit: 10, offset: 0 })).total, 0, "_ is not a wildcard");
      same(
        (await store.users.list({ roleId: "admin", limit: 10, offset: 0 })).items.map((item) => item.id),
        [alice.id],
        "by role",
      );
    },
  },
  {
    // SQLite and D1 fold only ASCII letters, PostgreSQL folds every letter its locale knows. Whatever the engine,
    // each search below must find the user: the term is folded by the database, like the stored name, and by
    // JavaScript, for a capital the database leaves alone.
    name: "a user search finds names with non-ASCII letters, typed as written or in capitals",
    async run(store) {
      const names = ["Élodie", "Ωmega", "Иван", "Straße", "Zoë", "José"];
      const users = await Promise.all(names.map((name, index) => addUser(store, [], { name, createdAt: NOW + index })));
      const ids = new Map(users.map((created) => [created.name, created.id]));
      const searches: [string, string][] = [
        ["Élodie", "Élodie"],
        ["ÉLODIE", "Élodie"],
        ["lodie", "Élodie"],
        ["Ωmega", "Ωmega"],
        ["Иван", "Иван"],
        ["STRAßE", "Straße"],
        ["Zoë", "Zoë"],
        ["ZOË", "Zoë"],
        ["JOSÉ", "José"],
      ];
      const results = await Promise.all(searches.map(([search]) => store.users.list({ search, limit: 10, offset: 0 })));
      for (const [index, [search, name]] of searches.entries()) {
        same(
          results[index]?.items.map((item) => item.id),
          [ids.get(name)],
          `search ${JSON.stringify(search)}`,
        );
      }
    },
  },
  {
    name: "the last active owner cannot be deleted, disabled or lose the owner role; another owner can",
    async run(store) {
      const owner = await addUser(store, ["owner"]);
      check(await store.users.hasOwner(), "expected an owner");
      await rejectsWith(store.users.delete(owner.id, audit("user.deleted")), "last_owner", "delete");
      await rejectsWith(
        store.users.update(owner.id, { status: "disabled" }, NOW, audit("user.updated")),
        "last_owner",
        "disable",
      );
      await rejectsWith(store.users.setRoles(owner.id, ["admin"], audit("user.roles")), "last_owner", "demote");
      same((await store.users.findById(owner.id))?.user.status, "active", "still active");

      const second = await addUser(store, ["owner"]);
      await store.users.setRoles(owner.id, ["admin"], audit("user.roles"));
      same(
        (await store.users.rolesOf(owner.id)).map((role) => role.id),
        ["admin"],
        "demoted",
      );
      await rejectsWith(store.users.delete(second.id, audit("user.deleted")), "last_owner", "delete the remaining one");
      const disabledOwner = await addUser(store, ["owner"], { status: "disabled" });
      await store.users.delete(disabledOwner.id, audit("user.deleted"));
    },
  },
  {
    name: "deleting a user removes everything of theirs and revokes their tokens, keeping audit entries",
    async run(store) {
      await addUser(store, ["owner"]);
      const member = await addUser(store, ["admin"]);
      const registered = app({ access: "restricted", allowedUserIds: [member.id] });
      await store.apps.create(registered, audit("app.created"));
      const memberSession = session(member.id);
      await store.sessions.create(memberSession, id("cookie"), undefined);
      await store.consents.save(member.id, registered.clientId, ["openid"], NOW, audit("consent.granted"));
      await store.oneTimeTokens.create(
        { hash: id("token"), purpose: "password_reset", userId: member.id, createdAt: NOW, expiresAt: NOW + 60 },
        undefined,
      );
      const tokens = await issueTokens(store, { subject: member.id, clientId: registered.clientId });
      const sent = {
        hash: id("token"),
        purpose: "invitation" as const,
        createdBy: member.id,
        createdAt: NOW,
        expiresAt: NOW + 60,
      };
      await store.oneTimeTokens.create(sent, undefined);

      await store.users.delete(member.id, audit("user.deleted", member.id));

      check((await store.users.findById(member.id)) === undefined, "user gone");
      same(await store.sessions.listForUser(member.id), [], "sessions gone");
      same(await store.consents.listForUser(member.id), [], "consents gone");
      same(await store.oneTimeTokens.listLive("password_reset", NOW), [], "one-time tokens gone");
      check((await store.oneTimeTokens.find(sent.hash, "invitation", NOW)) === undefined, "invitations sent gone");
      same((await store.apps.find(registered.clientId))?.allowedUserIds, [], "app access gone");
      check(await isRevoked(store, tokens.accessKey), "access token revoked");
      check((await store.oidc.consumeRefreshToken(tokens.refreshKey)) === undefined, "refresh token revoked");
      same((await store.audit.list({ subjectId: member.id, limit: 10, offset: 0 })).total > 0, true, "audit kept");
    },
  },
  {
    name: "deleting a user clears the addresses that may be theirs from the audit entries about them",
    async run(store) {
      const member = await addUser(store);
      const admin = await addUser(store);
      const at = (action: string, actor: AuditEntry["actor"], targetId?: string): AuditEntry => ({
        ...audit(action, targetId),
        actor,
        ip: "203.0.113.7",
      });
      await store.audit.record(at("user.signed_in", { type: "user", id: member.id }, member.id));
      await store.audit.record(at("consent.granted", { type: "user", id: member.id }, "app"));
      await store.audit.record(at("user.sign_in_failed", { type: "anonymous" }, member.id));
      await store.audit.record(at("user.updated", { type: "user", id: admin.id }, member.id));
      await store.audit.record(at("user.signed_in", { type: "user", id: admin.id }, admin.id));

      await store.users.delete(member.id, at("user.deleted", { type: "user", id: admin.id }, member.id));

      const entries = await store.audit.list({ limit: 100, offset: 0 });
      const ips = entries.items
        .filter((entry) => entry.ip !== undefined)
        .map((entry) => `${entry.action} by ${entry.actor.type === "user" ? entry.actor.id : entry.actor.type}`)
        .toSorted();
      // What the user did, and what nobody signed in did to them, may carry their address; what another user did
      // carries that user's.
      same(
        ips,
        [`user.deleted by ${admin.id}`, `user.signed_in by ${admin.id}`, `user.updated by ${admin.id}`].toSorted(),
        "addresses left",
      );
    },
  },
  {
    name: "disabling a user ends their sessions and revokes their tokens",
    async run(store) {
      const member = await addUser(store);
      await store.sessions.create(session(member.id), id("cookie"), undefined);
      const tokens = await issueTokens(store, { subject: member.id, clientId: "any" });
      await store.users.update(member.id, { status: "disabled", name: "Renamed" }, NOW + 5, audit("user.updated"));
      const read = await store.users.findById(member.id);
      same([read?.user.status, read?.user.name, read?.user.updatedAt], ["disabled", "Renamed", NOW + 5], "updated");
      same(await store.sessions.listForUser(member.id), [], "sessions ended");
      check(await isRevoked(store, tokens.accessKey), "tokens revoked");
    },
  },
  {
    name: "a new password, a new email, disabling or ending sessions deletes the user's links; another change keeps them",
    async run(store) {
      const changes: readonly [string, (member: User) => Promise<void>, boolean][] = [
        ["password", (member) => store.users.setPassword(member.id, "new-hash", undefined, undefined), true],
        [
          "email",
          (member) => store.users.update(member.id, { email: `${id("new")}@example.com` }, NOW, audit("user.updated")),
          true,
        ],
        [
          "disabled",
          (member) => store.users.update(member.id, { status: "disabled" }, NOW, audit("user.updated")),
          true,
        ],
        [
          "name",
          (member) =>
            store.users.update(member.id, { name: "Renamed", isEmailVerified: true }, NOW, audit("user.updated")),
          false,
        ],
        // An email change asked for from a session someone else took must not outlive ending it: confirming needs no
        // session.
        ["ending others", (member) => store.sessions.deleteForUser(member.id, id("session"), undefined), true],
        ["ending all", (member) => store.sessions.deleteForUser(member.id, undefined, undefined), true],
        // The admin user form sends the address with every save, changed or not.
        [
          "same email",
          (member) =>
            store.users.update(member.id, { email: member.email, name: "Renamed" }, NOW, audit("user.updated")),
          false,
        ],
      ];
      const link = (userId: string, purpose: OneTimeTokenPurpose): OneTimeToken => ({
        hash: id("token"),
        purpose,
        userId,
        createdAt: NOW,
        expiresAt: NOW + 3600,
      });
      // Each change gets users of its own, so they run side by side.
      const outcomes = await Promise.all(
        changes.map(async ([change, apply, deletes]) => {
          const [member, other] = await Promise.all([addUser(store), addUser(store)]);
          const links = [link(member.id, "password_reset"), link(member.id, "email_verification")];
          const others = link(other.id, "password_reset");
          await Promise.all([...links, others].map((token) => store.oneTimeTokens.create(token, undefined)));
          await apply(member);
          const left = await Promise.all(
            [...links, others].map((token) => store.oneTimeTokens.consume(token.hash, token.purpose, NOW)),
          );
          return { change, deletes, left: left.map((token) => token !== undefined) };
        }),
      );
      for (const { change, deletes, left } of outcomes) {
        same(
          left,
          [!deletes, !deletes, true],
          `${change}: the user's links ${deletes ? "deleted" : "kept"}, another's kept`,
        );
      }
    },
  },
  {
    name: "a password change ends the other sessions and revokes what apps got in them",
    async run(store) {
      const member = await addUser(store);
      const kept = session(member.id);
      const ended = session(member.id);
      await store.sessions.create(kept, id("cookie"), undefined);
      await store.sessions.create(ended, id("cookie"), undefined);
      const keptTokens = await issueTokens(store, { subject: member.id, clientId: "any", sessionId: kept.id });
      const endedTokens = await issueTokens(store, { subject: member.id, clientId: "any", sessionId: ended.id });
      await store.users.setPassword(member.id, "new-hash", kept.id, audit("user.password_changed"));
      check((await store.users.findById(member.id))?.passwordHash === "new-hash", "hash replaced");
      same(
        (await store.sessions.listForUser(member.id)).map((s) => s.id),
        [kept.id],
        "only the kept session",
      );
      check(!(await isRevoked(store, keptTokens.accessKey)), "the kept session's tokens still work");
      check(await isRevoked(store, endedTokens.accessKey), "the ended session's tokens are revoked");
    },
  },
  {
    name: "ending a user's sessions revokes what apps got in them, and ending them all revokes every token",
    async run(store) {
      const member = await addUser(store);
      const kept = session(member.id);
      const ended = session(member.id);
      await store.sessions.create(kept, id("cookie"), undefined);
      await store.sessions.create(ended, id("cookie"), undefined);
      const keptTokens = await issueTokens(store, { subject: member.id, clientId: "any", sessionId: kept.id });
      const endedTokens = await issueTokens(store, { subject: member.id, clientId: "any", sessionId: ended.id });
      const sessionless = await issueTokens(store, { subject: member.id, clientId: "any" });
      await store.sessions.deleteForUser(member.id, kept.id, audit("user.sessions_ended"));
      same(
        (await store.sessions.listForUser(member.id)).map((s) => s.id),
        [kept.id],
        "only the kept session",
      );
      check(!(await isRevoked(store, keptTokens.accessKey)), "the kept session's tokens still work");
      check(await isRevoked(store, endedTokens.accessKey), "the ended session's tokens are revoked");
      check(!(await isRevoked(store, sessionless.accessKey)), "tokens from no ended session still work");
      await store.sessions.deleteForUser(member.id, undefined, audit("user.sessions_ended"));
      same(await store.sessions.listForUser(member.id), [], "every session ended");
      check(await isRevoked(store, keptTokens.accessKey), "every token revoked");
      check(await isRevoked(store, sessionless.accessKey), "tokens outliving their session revoked");
    },
  },
  {
    name: "a rehash keeps the sessions and never overwrites a password changed meanwhile",
    async run(store) {
      const member = await addUser(store);
      await store.sessions.create(session(member.id), id("cookie"), undefined);
      const before = (await store.users.findById(member.id))?.passwordHash ?? "";
      await store.users.rehashPassword(member.id, "stronger-hash", before);
      check((await store.users.findById(member.id))?.passwordHash === "stronger-hash", "hash replaced");
      same((await store.sessions.listForUser(member.id)).length, 1, "the session kept");
      await store.users.rehashPassword(member.id, "stale-hash", before);
      check((await store.users.findById(member.id))?.passwordHash === "stronger-hash", "a stale rehash ignored");
    },
  },
  {
    name: "custom roles are created, renamed and deleted; built-in roles cannot be changed",
    async run(store) {
      const role = {
        id: id("role"),
        name: "support",
        description: "",
        permissions: ["users:read"],
        isBuiltin: false,
        requiresMfa: false,
        createdAt: NOW,
        updatedAt: NOW,
      };
      await store.roles.create(role, audit("role.created"));
      await rejectsWith(
        store.roles.create({ ...role, id: id("role") }, audit("role.created")),
        "name_taken",
        "duplicate name",
      );
      await rejectsWith(
        store.roles.update(role.id, { name: "admin", description: "", permissions: [] }, NOW, audit("role.updated")),
        "name_taken",
        "rename onto another role",
      );
      await rejectsWith(
        store.roles.update("admin", { name: "x", description: "", permissions: [] }, NOW, audit("role.updated")),
        "not_found",
        "update a built-in role",
      );
      await rejectsWith(store.roles.delete("owner", audit("role.deleted")), "not_found", "delete a built-in role");
      await store.roles.update(
        role.id,
        { name: "helpdesk", description: "d", permissions: ["audit:read"] },
        NOW + 1,
        audit("role.updated"),
      );
      same((await store.roles.find(role.id))?.permissions, ["audit:read"], "updated permissions");
      await store.roles.setRequiresMfa(role.id, true, NOW + 2, audit("role.mfa_required"));
      await store.roles.setRequiresMfa("owner", true, NOW + 2, audit("role.mfa_required"));
      same(
        [(await store.roles.find(role.id))?.requiresMfa, (await store.roles.find("owner"))?.requiresMfa],
        [true, true],
        "a custom and a built-in role require a second factor",
      );
      same((await store.roles.find("admin"))?.requiresMfa, false, "no role requires one by default");
      await rejectsWith(
        store.roles.setRequiresMfa("missing", true, NOW, audit("role.mfa_required")),
        "not_found",
        "a missing role",
      );
      const member = await addUser(store, [role.id]);
      same((await store.roles.memberCounts()).get(role.id), 1, "member count");
      await store.roles.delete(role.id, audit("role.deleted"));
      check((await store.roles.find(role.id)) === undefined, "role gone");
      same(await store.users.rolesOf(member.id), [], "membership gone");
    },
  },
  {
    name: "a session is found by its token digest, and re-authenticating moves it to a new digest",
    async run(store) {
      const member = await addUser(store);
      const partial = session(member.id, { level: "partial", ip: "192.0.2.1", userAgent: "Test" });
      await store.sessions.create(partial, "digest-1", undefined);
      same(await store.sessions.findByTokenHash("digest-1"), partial, "found by digest");
      check((await store.users.findById(member.id))?.user.lastLoginAt === undefined, "a partial session is no login");
      await store.sessions.authenticate(
        partial.id,
        { tokenHash: "digest-2", level: "full", authTime: NOW + 10, amr: ["pwd", "otp"] },
        audit("user.login"),
      );
      check((await store.sessions.findByTokenHash("digest-1")) === undefined, "the old digest no longer works");
      const upgraded = await store.sessions.findByTokenHash("digest-2");
      same([upgraded?.level, upgraded?.amr, upgraded?.authTime], ["full", ["pwd", "otp"], NOW + 10], "upgraded");
      same((await store.users.findById(member.id))?.user.lastLoginAt, NOW + 10, "last login recorded");
      await store.sessions.touch(partial.id, NOW + 20);
      same((await store.sessions.findByTokenHash("digest-2"))?.lastSeenAt, NOW + 20, "touched");
      await store.sessions.delete(partial.id, undefined);
      check((await store.sessions.findByTokenHash("digest-2")) === undefined, "deleted");
      await rejectsWith(
        store.sessions.authenticate("missing", { tokenHash: "x", level: "full", authTime: NOW, amr: [] }, undefined),
        "not_found",
        "authenticate a missing session",
      );
    },
  },
  {
    name: "an app reads back with its secrets and access lists, matched byte for byte",
    async run(store) {
      const member = await addUser(store);
      const registered = app({
        clientId: "My-App",
        logoUrl: "https://app.example/logo.png",
        backchannelLogoutUri: "https://app.example/logout",
        ttl: { accessToken: 600 },
        requirePkce: false,
        access: "restricted",
        allowedRoleIds: ["admin", "no-such-role"],
        allowedUserIds: [member.id],
      });
      await store.apps.create(registered, audit("app.created"));
      same(await store.apps.find("My-App"), { ...registered, allowedRoleIds: ["admin"] }, "read back");
      const lookalikes = await Promise.all(
        ["my-app", "My-App ", "__proto__", "constructor"].map((lookalike) => store.apps.find(lookalike)),
      );
      check(
        lookalikes.every((found) => found === undefined),
        "no app for a lookalike id",
      );
      await rejectsWith(store.apps.create(registered, audit("app.created")), "client_id_taken", "duplicate client id");
      same(
        (await store.apps.list()).map((listed) => listed.clientId),
        ["My-App"],
        "listed",
      );
    },
  },
  {
    // D1 binds at most 100 values a statement, and the dashboard allows 100 users on a restricted app.
    name: "a list of 100 ids saves an app's access and a user's roles, on create and on update",
    async run(store) {
      const members = [await addUser(store), await addUser(store), await addUser(store)];
      const role = {
        id: id("role"),
        name: "support",
        description: "",
        permissions: [],
        isBuiltin: false,
        requiresMfa: false,
        createdAt: NOW,
        updatedAt: NOW,
      };
      await store.roles.create(role, audit("role.created"));
      // The ids that exist sit first, in the middle and last, so each chunk of the list is read.
      const listOf = (real: readonly string[]): string[] => {
        const ids = Array.from({ length: 100 }, () => id("missing"));
        real.forEach((realId, index) => {
          ids[Math.round((index * 99) / Math.max(real.length - 1, 1))] = realId;
        });
        return ids;
      };
      const userIds = listOf(members.map((member) => member.id));
      const roleIds = listOf(["admin", role.id]);
      const sorted = (ids: readonly string[]): string[] => [...ids].sort();
      const expectedUsers = sorted(members.map((member) => member.id));
      const expectedRoles = sorted(["admin", role.id]);

      const registered = app({ access: "restricted", allowedRoleIds: roleIds, allowedUserIds: userIds });
      await store.apps.create(registered, audit("app.created"));
      const created = await store.apps.find(registered.clientId);
      same(sorted(created?.allowedUserIds ?? []), expectedUsers, "users on create");
      same(sorted(created?.allowedRoleIds ?? []), expectedRoles, "roles on create");

      const other = app({ access: "restricted" });
      await store.apps.create(other, audit("app.created"));
      await store.apps.update(
        other.clientId,
        { allowedRoleIds: roleIds, allowedUserIds: userIds },
        NOW + 1,
        audit("app.updated"),
      );
      const updated = await store.apps.find(other.clientId);
      same(sorted(updated?.allowedUserIds ?? []), expectedUsers, "users on update");
      same(sorted(updated?.allowedRoleIds ?? []), expectedRoles, "roles on update");

      const member = await addUser(store, roleIds);
      same(sorted((await store.users.rolesOf(member.id)).map((found) => found.id)), expectedRoles, "roles on create");
      await store.users.setRoles(member.id, [], audit("user.roles"));
      await store.users.setRoles(member.id, roleIds, audit("user.roles"));
      same(sorted((await store.users.rolesOf(member.id)).map((found) => found.id)), expectedRoles, "roles on set");
    },
  },
  {
    name: "app secrets are added and removed, and an app update keeps what it does not name",
    async run(store) {
      const registered = app();
      await store.apps.create(registered, audit("app.created"));
      const added = { id: id("secret"), hash: "digest-2", hint: "wxyz", createdAt: NOW + 1 };
      await store.apps.addSecret(registered.clientId, added, audit("app.secret_created"));
      await store.apps.removeSecret(registered.clientId, registered.secrets[0]?.id ?? "", audit("app.secret_deleted"));
      same((await store.apps.find(registered.clientId))?.secrets, [added], "secrets");
      await store.apps.update(
        registered.clientId,
        { name: "Renamed", logoUrl: undefined, allowedRoleIds: ["admin"], requirePkce: false },
        NOW + 2,
        audit("app.updated"),
      );
      const updated = await store.apps.find(registered.clientId);
      same(
        [updated?.name, updated?.redirectUris, updated?.allowedRoleIds, updated?.requirePkce, updated?.updatedAt],
        ["Renamed", registered.redirectUris, ["admin"], false, NOW + 2],
        "updated",
      );
      await rejectsWith(
        store.apps.addSecret("missing", added, audit("app.secret_created")),
        "not_found",
        "missing app",
      );
    },
  },
  {
    name: "disabling or deleting an app revokes its tokens; deleting removes its consents",
    async run(store) {
      const member = await addUser(store);
      const disabled = app();
      const deleted = app();
      await store.apps.create(disabled, audit("app.created"));
      await store.apps.create(deleted, audit("app.created"));
      const disabledTokens = await issueTokens(store, { subject: member.id, clientId: disabled.clientId });
      const deletedTokens = await issueTokens(store, { subject: member.id, clientId: deleted.clientId });
      await store.consents.save(member.id, deleted.clientId, ["openid"], NOW, audit("consent.granted"));
      await store.apps.update(disabled.clientId, { isEnabled: false }, NOW, audit("app.updated"));
      check(await isRevoked(store, disabledTokens.accessKey), "disabled app's tokens revoked");
      await store.apps.delete(deleted.clientId, audit("app.deleted"));
      check((await store.apps.find(deleted.clientId)) === undefined, "app gone");
      check(await isRevoked(store, deletedTokens.accessKey), "deleted app's tokens revoked");
      same(await store.consents.listForUser(member.id), [], "consents gone");
    },
  },
  {
    name: "a consent is saved, replaced, and withdrawn with the app's tokens for that user",
    async run(store) {
      const member = await addUser(store);
      const other = await addUser(store);
      const registered = app();
      await store.apps.create(registered, audit("app.created"));
      await store.consents.save(member.id, registered.clientId, ["openid"], NOW, audit("consent.granted"));
      await store.consents.save(member.id, registered.clientId, ["openid", "email"], NOW + 1, audit("consent.granted"));
      const consent = await store.consents.find(member.id, registered.clientId);
      same([consent?.scopes, consent?.createdAt, consent?.updatedAt], [["openid", "email"], NOW, NOW + 1], "consent");
      await store.consents.save(other.id, registered.clientId, ["openid"], NOW + 2, audit("consent.granted"));
      const listed = await store.consents.listForApp(registered.clientId, { limit: 1, offset: 0 });
      same(
        [listed.items.map((item) => item.userId), listed.total],
        [[other.id], 2],
        "listed for the app, newest first",
      );
      same(
        (await store.consents.listForApp(registered.clientId, { limit: 1, offset: 1 })).items.map(
          (item) => item.userId,
        ),
        [member.id],
        "the next page",
      );
      const mine = await issueTokens(store, { subject: member.id, clientId: registered.clientId });
      const theirs = await issueTokens(store, { subject: other.id, clientId: registered.clientId });
      await store.consents.revoke(member.id, registered.clientId, audit("consent.revoked"));
      check((await store.consents.find(member.id, registered.clientId)) === undefined, "consent gone");
      check(await isRevoked(store, mine.accessKey), "the user's tokens revoked");
      check(!(await isRevoked(store, theirs.accessKey)), "another user's tokens untouched");
    },
  },
  {
    name: "signing keys hold at most one active and one next key, and promotion rotates them in one step",
    async run(store) {
      const key = (kid: string, state: "next" | "active" | "retired") => ({
        kid,
        alg: "RS256",
        publicJwk: "{}",
        encryptedPrivateJwk: "sealed",
        state,
        createdAt: NOW,
        stateChangedAt: NOW,
      });
      await store.signingKeys.create(key("k1", "active"), audit("key.created"));
      await rejectsWith(
        store.signingKeys.create(key("k2", "active"), audit("key.created")),
        "key_state_taken",
        "a second active key",
      );
      await rejectsWith(store.signingKeys.promoteNext(NOW, audit("key.rotated")), "not_found", "no next key");
      await store.signingKeys.create(key("k2", "next"), audit("key.created"));
      await store.signingKeys.promoteNext(NOW + 10, audit("key.rotated"));
      const states = Object.fromEntries((await store.signingKeys.list()).map((listed) => [listed.kid, listed.state]));
      same(states, { k1: "retired", k2: "active" }, "rotated");
      await store.signingKeys.deleteRetired(NOW + 10, undefined);
      same((await store.signingKeys.list()).length, 2, "a key retired at the cutoff stays");
      await store.signingKeys.deleteRetired(NOW + 11, undefined);
      same(
        (await store.signingKeys.list()).map((listed) => listed.kid),
        ["k2"],
        "retired key deleted",
      );
    },
  },
  {
    name: "a one-time token works once, for its purpose, until it expires, and a newer one replaces it",
    async run(store) {
      const member = await addUser(store);
      const token = {
        hash: id("token"),
        purpose: "password_reset" as const,
        userId: member.id,
        createdAt: NOW,
        expiresAt: NOW + 60,
      };
      await store.oneTimeTokens.create(token, undefined);
      check((await store.oneTimeTokens.consume(token.hash, "email_verification", NOW)) === undefined, "wrong purpose");
      check((await store.oneTimeTokens.consume(token.hash, "password_reset", NOW + 60)) === undefined, "expired");
      same(await store.oneTimeTokens.consume(token.hash, "password_reset", NOW), token, "consumed");
      check((await store.oneTimeTokens.consume(token.hash, "password_reset", NOW)) === undefined, "only once");

      const older = { ...token, hash: id("token") };
      const newer = { ...token, hash: id("token") };
      await store.oneTimeTokens.create(older, undefined);
      await store.oneTimeTokens.create(newer, undefined);
      check((await store.oneTimeTokens.consume(older.hash, "password_reset", NOW)) === undefined, "replaced");
      check(await store.oneTimeTokens.hasLive("password_reset", NOW), "the newer one is live");
      check(!(await store.oneTimeTokens.hasLive("setup", NOW)), "no setup token");
    },
  },
  {
    name: "one-time tokens are found by digest, and those users created are listed a page at a time",
    async run(store) {
      const [first, second] = [await addUser(store), await addUser(store)];
      const token = (hash: string, createdAt: number, createdBy?: string) => ({
        hash,
        purpose: "invitation" as const,
        data: `{"n":"${hash}"}`,
        createdBy,
        createdAt,
        expiresAt: NOW + 60,
      });
      const signUp = token("sign-up", NOW + 5);
      const sent = [token("a", NOW + 1, first.id), token("b", NOW + 2, second.id), token("c", NOW + 3, first.id)];
      for (const each of [signUp, ...sent]) {
        // oxlint-disable-next-line no-await-in-loop -- in order, so their creation times are as written.
        await store.oneTimeTokens.create(each, undefined);
      }
      await store.oneTimeTokens.create({ ...token("old", NOW - 10, first.id), expiresAt: NOW }, undefined);

      same(await store.oneTimeTokens.find("sign-up", "invitation", NOW), signUp, "found by digest");
      check((await store.oneTimeTokens.find("sign-up", "password_reset", NOW)) === undefined, "only for its purpose");
      check((await store.oneTimeTokens.find("sign-up", "invitation", NOW + 60)) === undefined, "only while live");
      check((await store.oneTimeTokens.find("old", "invitation", NOW)) === undefined, "an expired one");
      const page = await store.oneTimeTokens.listCreated({ purpose: "invitation", limit: 2, offset: 0 }, NOW);
      same([page.items.map((item) => item.hash), page.total], [["c", "b"], 3], "newest first, sign-ups left out");
      const next = await store.oneTimeTokens.listCreated({ purpose: "invitation", limit: 2, offset: 2 }, NOW);
      same(next.items, [sent[0]], "the next page");
      const mine = await store.oneTimeTokens.listCreated(
        { purpose: "invitation", createdBy: first.id, limit: 10, offset: 0 },
        NOW,
      );
      same([mine.items.map((item) => item.hash), mine.total], [["c", "a"], 2], "one user's");
    },
  },
  {
    name: "consuming a one-time token records its audit entry only when the token is consumed",
    async run(store) {
      const token = { hash: id("token"), purpose: "invitation" as const, createdAt: NOW, expiresAt: NOW + 60 };
      await store.oneTimeTokens.create(token, undefined);
      const revoked = audit("user.invitation_revoked");
      check((await store.oneTimeTokens.consume(token.hash, "setup", NOW, revoked)) === undefined, "wrong purpose");
      same((await store.audit.list({ action: revoked.action, limit: 10, offset: 0 })).total, 0, "no entry");
      same(await store.oneTimeTokens.consume(token.hash, "invitation", NOW, revoked), token, "consumed");
      check(
        (await store.oneTimeTokens.consume(token.hash, "invitation", NOW, audit(revoked.action))) === undefined,
        "only once",
      );
      same((await store.audit.list({ action: revoked.action, limit: 10, offset: 0 })).items, [revoked], "one entry");
    },
  },
  {
    name: "20 concurrent consumptions of one one-time token yield exactly one token",
    async run(store) {
      const token = { hash: id("token"), purpose: "setup" as const, createdAt: NOW, expiresAt: NOW + 60 };
      await store.oneTimeTokens.create(token, undefined);
      const results = await Promise.all(
        Array.from({ length: 20 }, () => store.oneTimeTokens.consume(token.hash, "setup", NOW)),
      );
      same(results.filter((result) => result !== undefined).length, 1, "exactly one consumption");
    },
  },
  {
    name: "TOTP enrolls once, even when enrolled concurrently, and accepts each time step once, in increasing order",
    async run(store) {
      const member = await addUser(store);
      const factor = (step: number) => ({
        userId: member.id,
        encryptedSecret: `sealed-${step}`,
        lastStep: step,
        createdAt: NOW,
      });
      const enrolled = await Promise.allSettled(
        Array.from({ length: 10 }, (_, index) =>
          store.mfa.enrollTotp(factor(10 + index), ["r1", "r2"], audit("mfa.enabled")),
        ),
      );
      same(enrolled.filter((result) => result.status === "fulfilled").length, 1, "one of 10 concurrent enrollments");
      for (const result of enrolled) {
        if (result.status === "rejected") {
          check(result.reason instanceof StoreError && result.reason.code === "already_enrolled", "already enrolled");
        }
      }
      const confirmed = await store.mfa.findTotp(member.id);
      same(confirmed?.isConfirmed, true, "confirmed");
      same(confirmed?.encryptedSecret, `sealed-${confirmed?.lastStep ?? 0}`, "the secret and step of one enrollment");
      same(await store.mfa.countRecoveryCodes(member.id), 2, "its recovery codes");
      same((await store.audit.list({ action: "mfa.enabled", limit: 20, offset: 0 })).items.length, 1, "one entry");
      await rejectsWith(store.mfa.enrollTotp(factor(30), [], audit("mfa.enabled")), "already_enrolled", "enroll twice");
      await store.mfa.removeTotp(member.id, audit("mfa.disabled"));
      await store.mfa.enrollTotp(factor(10), [], audit("mfa.enabled"));
      check(!(await store.mfa.useTotpStep(member.id, 10)), "the confirming step is spent");
      check(await store.mfa.useTotpStep(member.id, 11), "a newer step");
      check(!(await store.mfa.useTotpStep(member.id, 11)), "the same step again");
      const concurrent = await Promise.all(Array.from({ length: 10 }, () => store.mfa.useTotpStep(member.id, 12)));
      same(concurrent.filter(Boolean).length, 1, "one of 10 concurrent uses of a step");
      await store.mfa.removeTotp(member.id, audit("mfa.disabled"));
      check((await store.mfa.findTotp(member.id)) === undefined, "removed");
      same(await store.mfa.countRecoveryCodes(member.id), 0, "recovery codes removed");
    },
  },
  {
    name: "of concurrent enrollments of one sealed secret, such as a form sent twice, one succeeds",
    async run(store) {
      const member = await addUser(store);
      const factor = { userId: member.id, encryptedSecret: "sealed-once", lastStep: 10, createdAt: NOW };
      const enrolled = await Promise.allSettled(
        Array.from({ length: 10 }, (_, index) =>
          store.mfa.enrollTotp(factor, [`r${index}`], audit("mfa.enabled", member.id)),
        ),
      );
      same(enrolled.filter((result) => result.status === "fulfilled").length, 1, "one of 10 enrollments");
      for (const result of enrolled) {
        if (result.status === "rejected") {
          check(result.reason instanceof StoreError && result.reason.code === "already_enrolled", "already enrolled");
        }
      }
      const winner = enrolled.findIndex((result) => result.status === "fulfilled");
      same(await store.mfa.countRecoveryCodes(member.id), 1, "one set of recovery codes");
      check(await store.mfa.useRecoveryCode(member.id, `r${winner}`, audit("mfa.recovery_used")), "the winner's codes");
      same(
        (await store.audit.list({ subjectId: member.id, action: "mfa.enabled", limit: 20, offset: 0 })).total,
        1,
        "one entry",
      );
    },
  },
  {
    name: "a recovery code works once, and only a successful use is audited",
    async run(store) {
      const member = await addUser(store);
      await store.mfa.replaceRecoveryCodes(member.id, ["r1", "r2"], audit("mfa.recovery_codes"));
      same(await store.mfa.countRecoveryCodes(member.id), 2, "two codes");
      check(await store.mfa.useRecoveryCode(member.id, "r1", audit("mfa.recovery_used", member.id)), "first use");
      check(!(await store.mfa.useRecoveryCode(member.id, "r1", audit("mfa.recovery_used", member.id))), "second use");
      same(await store.mfa.countRecoveryCodes(member.id), 1, "one code left");
      same((await store.audit.list({ action: "mfa.recovery_used", limit: 10, offset: 0 })).total, 1, "one audit entry");
    },
  },
  {
    name: "removing what is already gone records no second audit entry",
    async run(store) {
      const member = await addUser(store);
      const registered = app();
      await store.apps.create(registered, audit("app.created"));
      await store.consents.save(member.id, registered.clientId, ["openid"], NOW, audit("consent.granted"));
      await store.mfa.enrollTotp(
        { userId: member.id, encryptedSecret: "sealed", lastStep: 1, createdAt: NOW },
        ["r1"],
        audit("mfa.enabled"),
      );
      const signedIn = session(member.id);
      await store.sessions.create(signedIn, id("token"), undefined);
      await store.signingKeys.create(
        {
          kid: id("kid"),
          alg: "RS256",
          publicJwk: "{}",
          encryptedPrivateJwk: "sealed",
          state: "retired",
          createdAt: NOW,
          stateChangedAt: NOW,
        },
        audit("key.created"),
      );
      const secretId = registered.secrets[0]?.id ?? "";

      const removals: readonly (readonly [string, (entry: AuditEntry) => Promise<void>])[] = [
        ["app.secret_deleted", (entry) => store.apps.removeSecret(registered.clientId, secretId, entry)],
        ["consent.revoked", (entry) => store.consents.revoke(member.id, registered.clientId, entry)],
        ["mfa.disabled", (entry) => store.mfa.removeTotp(member.id, entry)],
        ["session.ended", (entry) => store.sessions.delete(signedIn.id, entry)],
        ["key.deleted", (entry) => store.signingKeys.deleteRetired(NOW + 1, entry)],
      ];
      const totals = await Promise.all(
        removals.map(async ([action, remove]) => {
          await remove(audit(action));
          await remove(audit(action));
          return [action, (await store.audit.list({ action, limit: 10, offset: 0 })).total] as const;
        }),
      );
      same(
        totals,
        removals.map(([action]) => [action, 1]),
        "one entry for each removal made twice",
      );

      // Revoking an app's tokens is recorded even without a consent, as for an app that asks for none.
      const unconsented = await addUser(store);
      const tokens = await issueTokens(store, { subject: unconsented.id, clientId: registered.clientId });
      await store.consents.revoke(unconsented.id, registered.clientId, audit("consent.revoked", unconsented.id));
      check(await isRevoked(store, tokens.accessKey), "tokens revoked without a consent");
      same(
        (await store.audit.list({ action: "consent.revoked", limit: 10, offset: 0 })).total,
        2,
        "a revocation of tokens alone is recorded",
      );
    },
  },
  {
    name: "audit entries list newest first, filtered by subject and action",
    async run(store) {
      const entry = (at: number, action: string, actorId: string, targetId?: string): AuditEntry => ({
        id: id("audit"),
        at,
        action,
        actor: { type: "user", id: actorId },
        targetType: "user",
        targetId,
        ip: "192.0.2.1",
        details: { reason: "test", roles: ["a", "b"] },
      });
      const first = entry(NOW, "user.login", "u1");
      const second = entry(NOW + 1, "user.updated", "u2", "u1");
      const third = entry(NOW + 2, "user.login", "u2");
      for (const written of [first, second, third]) {
        // oxlint-disable-next-line no-await-in-loop -- written in order.
        await store.audit.record(written);
      }
      same((await store.audit.list({ limit: 10, offset: 0 })).items, [third, second, first], "newest first");
      same((await store.audit.list({ subjectId: "u1", limit: 10, offset: 0 })).items, [second, first], "by subject");
      same((await store.audit.list({ action: "user.login", limit: 1, offset: 1 })).items, [first], "by action, paged");
    },
  },
  {
    name: "rate-limit counters count within a window, restart after it, count concurrent hits exactly, and take one back",
    async run(store) {
      same(await store.rateLimits.hit("k", 60, NOW), { count: 1, resetAt: NOW + 60 }, "first hit");
      same(await store.rateLimits.hit("k", 60, NOW + 59), { count: 2, resetAt: NOW + 60 }, "same window");
      same(await store.rateLimits.peek("k", NOW + 59), 2, "peek");
      same(await store.rateLimits.peek("k", NOW + 60), 0, "peek after the window");
      same(await store.rateLimits.hit("k", 60, NOW + 60), { count: 1, resetAt: NOW + 120 }, "new window");
      await store.rateLimits.reset("k");
      same(await store.rateLimits.peek("k", NOW + 60), 0, "reset");
      await store.rateLimits.hit("r", 60, NOW);
      const { resetAt } = await store.rateLimits.hit("r", 60, NOW);
      await store.rateLimits.release("r", resetAt);
      same(await store.rateLimits.peek("r", NOW), 1, "release");
      await store.rateLimits.release("r", resetAt);
      await store.rateLimits.release("r", resetAt);
      same(await store.rateLimits.peek("r", NOW), 0, "release stops at zero");
      const old = await store.rateLimits.hit("r", 60, NOW + 59);
      same(await store.rateLimits.hit("r", 60, NOW + 60), { count: 1, resetAt: NOW + 120 }, "new window after a count");
      await store.rateLimits.release("r", old.resetAt);
      same(await store.rateLimits.peek("r", NOW + 60), 1, "release from an earlier window");
      const cr = await store.rateLimits.hit("cr", 60, NOW);
      await Promise.all(Array.from({ length: 19 }, () => store.rateLimits.hit("cr", 60, NOW)));
      await Promise.all(Array.from({ length: 15 }, () => store.rateLimits.release("cr", cr.resetAt)));
      same(await store.rateLimits.peek("cr", NOW), 5, "concurrent releases");
      const counts = await Promise.all(Array.from({ length: 20 }, () => store.rateLimits.hit("c", 60, NOW)));
      same(
        counts.map((hit) => hit.count).sort((a, b) => a - b),
        Array.from({ length: 20 }, (_, index) => index + 1),
        "concurrent hits",
      );
    },
  },
  {
    name: "a flow reads back until it expires, and is replaced and deleted",
    async run(store) {
      await store.flows.save("f", "one", NOW + 10);
      await store.flows.save("f", "two", NOW + 10);
      same(await store.flows.find("f", NOW), "two", "replaced");
      check((await store.flows.find("f", NOW + 10)) === undefined, "expired");
      await store.flows.delete("f");
      check((await store.flows.find("f", NOW)) === undefined, "deleted");
    },
  },
  {
    name: "the apps holding tokens of a session or a user are listed for back-channel logout",
    async run(store) {
      await issueTokens(store, { subject: "u1", clientId: "b", sessionId: "s1" });
      await issueTokens(store, { subject: "u1", clientId: "a", sessionId: "s1" });
      await issueTokens(store, { subject: "u1", clientId: "c", sessionId: "s2" });
      await issueTokens(store, { subject: "u2", clientId: "d", sessionId: "s3" });
      same(await store.oidc.clientsForSession("s1"), ["a", "b"], "by session");
      same(await store.oidc.clientsForSubject("u1"), ["a", "b", "c"], "by subject");
    },
  },
  {
    name: "revoking a grant records one audit entry naming it, however often it is revoked",
    async run(store) {
      const tokens = await issueTokens(store, { subject: "u1", clientId: "a" });
      await store.oidc.revokeGrant(tokens.grantId);
      await store.oidc.revokeGrant(tokens.grantId);
      const entries = (await store.audit.list({ action: "oidc.grant_revoked", limit: 10, offset: 0 })).items;
      same(
        entries.map(({ actor, targetType, targetId }) => ({ actor, targetType, targetId })),
        [{ actor: { type: "system" }, targetType: "grant", targetId: tokens.grantId }],
        "one entry",
      );
      check(await isRevoked(store, tokens.accessKey), "revoked");
    },
  },
  {
    name: "purging deletes what expired and keeps the rest",
    async run(store) {
      const member = await addUser(store);
      await store.sessions.create(session(member.id, { id: "old", expiresAt: NOW }), "old", undefined);
      await store.sessions.create(session(member.id, { id: "new", expiresAt: NOW + 1 }), "new", undefined);
      await store.flows.save("old", "x", NOW);
      await store.rateLimits.hit("old", 1, NOW - 1);
      const tokens = await issueTokens(store, { subject: member.id, clientId: "any" });
      await store.oidc.revokeGrant(tokens.grantId);
      await store.purge({ now: NOW, revokedGrantRetention: 10 ** 10 });
      same(
        (await store.sessions.listForUser(member.id)).map((s) => s.id),
        ["new"],
        "expired session purged",
      );
      same(await store.rateLimits.peek("old", NOW - 1), 0, "counter purged");
      check(await isRevoked(store, tokens.accessKey), "a revocation marker within its retention stays");
    },
  },
  {
    name: "purging deletes a backlog larger than one batch",
    async run(store) {
      const hashes = Array.from({ length: 12 }, (_, index) => `old-${index}`);
      await Promise.all(hashes.map((hash) => store.flows.save(hash, "x", NOW)));
      await store.flows.save("live", "x", NOW + 10);
      await store.purge({ now: NOW, revokedGrantRetention: 10 ** 10, batchSize: 5 });
      const left = await Promise.all(hashes.map((hash) => store.flows.find(hash, NOW - 1)));
      same(left.filter((data) => data !== undefined).length, 0, "every expired flow purged");
      same(await store.flows.find("live", NOW), "x", "the live flow stays");
    },
  },
];

/**
 * Turns a store into the `OidcStore` that `@codenhub/oidc/testing`'s conformance cases run against.
 *
 * @remarks
 * Symbolon builds its clients from apps in the server, which supports a subset of what `ClientRecord` can
 * express, so the cases' `findClient` checks do not apply to the store; the server's own tests cover that
 * mapping. The record methods are the store's.
 *
 * @param store - A migrated store.
 * @param clients - The clients the case registered.
 * @returns The store's OIDC records, with `findClient` over `clients`.
 */
export function oidcStoreFor(store: Store, clients: readonly ClientRecord[]): OidcStore {
  const byId = new Map(clients.map((client) => [client.clientId, client]));
  const oidc = store.oidc;
  return {
    findClient: async (clientId) => byId.get(clientId),
    saveInteraction: (key, record) => oidc.saveInteraction(key, record),
    consumeInteraction: (key) => oidc.consumeInteraction(key),
    saveCode: (key, record) => oidc.saveCode(key, record),
    consumeCode: (key) => oidc.consumeCode(key),
    saveAccessToken: (key, record) => oidc.saveAccessToken(key, record),
    findAccessToken: (key) => oidc.findAccessToken(key),
    saveRefreshToken: (key, record) => oidc.saveRefreshToken(key, record),
    consumeRefreshToken: (key) => oidc.consumeRefreshToken(key),
    revokeGrant: (grantId) => oidc.revokeGrant(grantId),
  };
}

/**
 * Whether one of `@codenhub/oidc/testing`'s cases checks the store rather than `findClient`, which Symbolon
 * implements over apps in the server.
 *
 * @param name - The case's name.
 * @returns `true` when the store must pass it.
 */
export function isOidcRecordCase(name: string): boolean {
  return !name.startsWith("findClient");
}

/** A database no store has opened yet, which an upgrade case fills as an earlier release would have. */
export interface UpgradeDatabase {
  /** Which statements of each migration the database runs. */
  readonly dialect: "sqlite" | "postgres";
  /**
   * Runs one statement on the database.
   *
   * @param statement - The SQL, with `?` placeholders.
   * @param params - One value per placeholder, in order.
   */
  exec(statement: string, params?: readonly SqlValue[]): Promise<void>;
  /**
   * Opens a store on the database, without migrating it. The caller closes it, and the database.
   *
   * @returns The store.
   */
  open(): Promise<Store>;
}

/** One behavior every store adapter must have when it migrates a database that already holds rows. */
export interface StoreUpgradeCase {
  /** What the case checks, usable as a test title. */
  readonly name: string;
  /**
   * Runs the case against an empty database.
   *
   * @param database - A database no other case has used.
   * @throws {Error} When the upgrade does not behave as the case requires.
   */
  run(database: UpgradeDatabase): Promise<void>;
}

/** Applies, and records as applied, every migration before `id`, as a release without it would have. */
async function migrateUntil(database: UpgradeDatabase, id: string): Promise<void> {
  const index = MIGRATIONS.findIndex((migration) => migration.id === id);
  check(index !== -1, `no migration ${id}`);
  await database.exec(`CREATE TABLE ${MIGRATIONS_TABLE} (id TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)`);
  for (const migration of MIGRATIONS.slice(0, index)) {
    for (const statement of migration[database.dialect]) {
      // oxlint-disable-next-line no-await-in-loop -- statements apply in order.
      await database.exec(statement);
    }
    // oxlint-disable-next-line no-await-in-loop -- recorded after its statements.
    await database.exec(`INSERT INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES (?, 0)`, [migration.id]);
  }
}

/** The cases every adapter runs against a database an earlier release left, with rows in it. */
export const storeUpgradeCases: readonly StoreUpgradeCase[] = [
  {
    name: "upgrading moves an invitation's sender from its data to its token, and drops one whose sender is gone",
    async run(database) {
      await migrateUntil(database, "0006_one_time_token_creator");
      await database.exec(
        `INSERT INTO users (id, email, is_email_verified, name, status, created_at, updated_at)
         VALUES ('sender', 'sender@example.test', 1, '', 'active', 0, 0)`,
      );
      const insert = async (hash: string, purpose: string, data: object, createdAt: number): Promise<void> =>
        database.exec(
          "INSERT INTO one_time_tokens (hash, purpose, user_id, data, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
          [hash, purpose, purpose === "invitation" ? null : "sender", JSON.stringify(data), createdAt, NOW + 60],
        );
      const invitation = (id: string, invitedBy?: string): object => ({
        id,
        email: `${id}@example.test`,
        roles: [],
        invitedBy,
      });
      await insert("sent", "invitation", invitation("sent", "sender"), NOW + 1);
      await insert("orphaned", "invitation", invitation("orphaned", "gone"), NOW + 2);
      await insert("sign-up", "invitation", invitation("sign-up"), NOW + 3);
      await insert("verify", "email_verification", { email: "sender@example.test" }, NOW + 4);

      const store = await database.open();
      await store.migrate();

      const page = await store.oneTimeTokens.listCreated({ purpose: "invitation", limit: 10, offset: 0 }, NOW);
      same(
        page.items.map((token) => [token.hash, token.createdBy]),
        [["sent", "sender"]],
        "the sender moved to the token",
      );
      check((await store.oneTimeTokens.find("orphaned", "invitation", NOW)) === undefined, "an orphan dropped");
      const signUp = await store.oneTimeTokens.find("sign-up", "invitation", NOW);
      check(signUp !== undefined && signUp.createdBy === undefined, "a sign-up kept, without a sender");
      check(await store.oneTimeTokens.hasLive("email_verification", NOW), "other tokens kept");
    },
  },
];
