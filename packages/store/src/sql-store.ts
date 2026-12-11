import type {
  AccessTokenRecord,
  CodeRecord,
  Consumption,
  InteractionRecord,
  RefreshTokenRecord,
} from "@codenhub/oidc/provider";
import type {
  App,
  AppPatch,
  AppSecret,
  Appearance,
  AuditActor,
  AuditEntry,
  Consent,
  OneTimeToken,
  OneTimeTokenPurpose,
  Role,
  Session,
  SigningKey,
  SigningKeyState,
  Store,
  TotpFactor,
  User,
  UserCredentials,
  UserPatch,
  UserStatus,
} from "@symbolon/core";
import { randomId } from "@symbolon/core";

import { OIDC_TOKEN_TABLES } from "./migrations";
import {
  and,
  assertThat,
  bool,
  containsPattern,
  frag,
  json,
  num,
  optNum,
  optStr,
  raw,
  sql,
  storeErrorFrom,
  type SqlDriver,
  type SqlRow,
  type SqlStatement,
} from "./sql";

// The most rows one purge statement deletes, so a backlog stays well within D1's limits on one query.
const PURGE_BATCH_SIZE = 500;

/** What an adapter provides besides its driver: the parts that differ by database. */
export interface SqlStoreLifecycle {
  /** Applies pending migrations. */
  migrate(): Promise<void>;
  /** Checks the connection. */
  ping(): Promise<void>;
  /** Releases the connection. */
  close(): Promise<void>;
}

type TokenTable = (typeof OIDC_TOKEN_TABLES)[number];

/**
 * Builds the whole {@link Store} over a database driver. Every adapter shares this code, so the databases differ
 * only in their drivers, and the conformance suite checks each against the same behavior.
 *
 * @param driver - Runs statements on the adapter's database.
 * @param lifecycle - The adapter's migration, health check and teardown.
 * @returns The store.
 */
export function createSqlStore(driver: SqlDriver, lifecycle: SqlStoreLifecycle): Store {
  const all = async (statement: SqlStatement): Promise<readonly SqlRow[]> => {
    try {
      return await driver.all(statement);
    } catch (error) {
      throw storeErrorFrom(error);
    }
  };
  const batch = async (statements: readonly SqlStatement[]): Promise<readonly (readonly SqlRow[])[]> => {
    try {
      return await driver.batch(statements);
    } catch (error) {
      throw storeErrorFrom(error);
    }
  };
  const first = async (statement: SqlStatement): Promise<SqlRow | undefined> => (await all(statement))[0];
  const audited = (statements: readonly SqlStatement[], audit: AuditEntry | undefined): readonly SqlStatement[] =>
    audit === undefined ? statements : [...statements, auditInsert(audit)];
  // A removal is recorded only when `exists` holds, so removing what is already gone writes no second entry. The
  // entry goes first, while the condition still sees what the statements are about to remove.
  const removing = (
    exists: SqlStatement,
    audit: AuditEntry | undefined,
    statements: readonly SqlStatement[],
  ): readonly SqlStatement[] => (audit === undefined ? statements : [auditInsertIf(audit, exists), ...statements]);

  return {
    migrate: () => lifecycle.migrate(),
    ping: () => lifecycle.ping(),
    close: () => lifecycle.close(),

    settings: {
      async get(key) {
        const row = await first(sql`SELECT value FROM settings WHERE key = ${key}`);
        return row === undefined ? undefined : json(row["value"]);
      },
      async set(key, value, audit) {
        await batch(
          audited(
            [
              sql`INSERT INTO settings (key, value) VALUES (${key}, ${JSON.stringify(value)})
                  ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
            ],
            audit,
          ),
        );
      },
    },

    users: {
      async create(user, passwordHash, roleIds, audit) {
        await batch([
          assertThat("email_taken", sql`NOT EXISTS (SELECT 1 FROM users WHERE email = ${user.email})`),
          sql`INSERT INTO users (id, email, is_email_verified, name, status, locale, appearance, password_hash, created_at, updated_at, last_login_at)
              VALUES (${user.id}, ${user.email}, ${bool(user.isEmailVerified)}, ${user.name}, ${user.status},
                      ${user.locale ?? null}, ${user.appearance === undefined ? null : JSON.stringify(user.appearance)},
                      ${passwordHash ?? null}, ${user.createdAt}, ${user.updatedAt}, ${user.lastLoginAt ?? null})`,
          ...insertUserRoles(user.id, roleIds),
          auditInsert(audit),
        ]);
      },
      async findById(id) {
        const row = await first(sql`SELECT * FROM users WHERE id = ${id}`);
        return row === undefined ? undefined : toCredentials(row);
      },
      async findByEmail(email) {
        const row = await first(sql`SELECT * FROM users WHERE email = ${email}`);
        return row === undefined ? undefined : toCredentials(row);
      },
      async list(query) {
        const conditions: SqlStatement[] = [];
        if (query.search !== undefined && query.search !== "") {
          // The database folds the pattern as it folds the column, so "Élodie" finds "Élodie" on SQLite, whose LOWER()
          // leaves É alone; JavaScript folds every capital, so "JOSÉ" finds "José" there too.
          const pattern = containsPattern(query.search);
          const lowered = containsPattern(query.search.toLowerCase());
          conditions.push(
            sql`LOWER(email) LIKE LOWER(${pattern}) ESCAPE '\\' OR LOWER(email) LIKE ${lowered} ESCAPE '\\'
                OR LOWER(name) LIKE LOWER(${pattern}) ESCAPE '\\' OR LOWER(name) LIKE ${lowered} ESCAPE '\\'`,
          );
        }
        if (query.roleId !== undefined) {
          conditions.push(sql`id IN (SELECT user_id FROM user_roles WHERE role_id = ${query.roleId})`);
        }
        const where = and(conditions);
        const [rows, count] = await Promise.all([
          all(
            sql`SELECT * FROM users WHERE ${where} ORDER BY created_at, id LIMIT ${query.limit} OFFSET ${query.offset}`,
          ),
          first(sql`SELECT COUNT(*) AS n FROM users WHERE ${where}`),
        ]);
        return { items: rows.map(toUser), total: num(count?.["n"]) };
      },
      async update(id, patch, at, audit) {
        const ends = patch.status !== undefined && patch.status !== "active";
        await batch([
          userExists(id),
          ...(patch.email === undefined
            ? []
            : [
                assertThat(
                  "email_taken",
                  sql`NOT EXISTS (SELECT 1 FROM users WHERE email = ${patch.email} AND id <> ${id})`,
                ),
              ]),
          ...(ends ? [lastOwnerGuard(id)] : []),
          // A link sent before the address changed must not work after it. Checked before the UPDATE, against the
          // stored address, since the admin user form sends the address with every save, changed or not.
          ...(ends || patch.email === undefined
            ? []
            : [
                sql`${frag(deleteAccountLinks(id))}
                    AND EXISTS (SELECT 1 FROM users WHERE id = ${id} AND email <> ${patch.email})`,
              ]),
          sql`UPDATE users SET ${userAssignments(patch)}updated_at = ${at} WHERE id = ${id}`,
          ...(ends ? [...revokeGrants(sql`subject = ${id}`, at), sql`DELETE FROM sessions WHERE user_id = ${id}`] : []),
          // A link sent to an account no longer active must not work after it.
          ...(ends ? [sql`DELETE FROM one_time_tokens WHERE user_id = ${id}`] : []),
          auditInsert(audit),
        ]);
      },
      async setPassword(id, passwordHash, keepSessionId, audit) {
        const ended =
          keepSessionId === undefined ? sql`user_id = ${id}` : sql`user_id = ${id} AND id <> ${keepSessionId}`;
        await batch(
          audited(
            [
              userExists(id),
              sql`UPDATE users SET password_hash = ${passwordHash} WHERE id = ${id}`,
              ...revokeGrants(
                sql`session_id IN (SELECT id FROM sessions WHERE ${frag(ended)})`,
                audit?.at ?? nowSeconds(),
              ),
              sql`DELETE FROM sessions WHERE ${frag(ended)}`,
              // A link asked for before the new password must not undo it, nor change the address behind it.
              deleteAccountLinks(id),
            ],
            audit,
          ),
        );
      },
      async rehashPassword(id, passwordHash, previousHash) {
        await batch([
          sql`UPDATE users SET password_hash = ${passwordHash} WHERE id = ${id} AND password_hash = ${previousHash}`,
        ]);
      },
      async setRoles(id, roleIds, audit) {
        await batch([
          userExists(id),
          ...(roleIds.includes("owner") ? [] : [lastOwnerGuard(id)]),
          sql`DELETE FROM user_roles WHERE user_id = ${id}`,
          ...insertUserRoles(id, roleIds),
          auditInsert(audit),
        ]);
      },
      async rolesOf(id) {
        const rows = await all(
          sql`SELECT roles.* FROM roles JOIN user_roles ON user_roles.role_id = roles.id
              WHERE user_roles.user_id = ${id} ORDER BY roles.is_builtin DESC, roles.name`,
        );
        return rows.map(toRole);
      },
      async hasOwner() {
        const row = await first(sql`SELECT 1 AS found WHERE ${frag(activeOwnerExists(undefined))}`);
        return row !== undefined;
      },
      async delete(id, audit) {
        await batch([
          userExists(id),
          lastOwnerGuard(id),
          ...revokeGrants(sql`subject = ${id}`, audit.at),
          ...OIDC_TOKEN_TABLES.map((table) => sql`DELETE FROM ${raw(table)} WHERE subject = ${id}`),
          ...[
            "sessions",
            "consents",
            "totp_factors",
            "recovery_codes",
            "one_time_tokens",
            "user_roles",
            "app_users",
          ].map((table) => sql`DELETE FROM ${raw(table)} WHERE user_id = ${id}`),
          sql`DELETE FROM one_time_tokens WHERE created_by = ${id}`,
          sql`DELETE FROM users WHERE id = ${id}`,
          // The audit entries stay, without the addresses that may be the user's: those of what they did, and of
          // what someone not signed in did to them. Another user's address is that user's, and stays.
          sql`UPDATE audit_log SET ip = NULL
              WHERE ip IS NOT NULL AND (actor_id = ${id} OR (target_id = ${id} AND actor_type <> 'user'))`,
          auditInsert(audit),
        ]);
      },
    },

    roles: {
      async list() {
        return (await all(sql`SELECT * FROM roles ORDER BY is_builtin DESC, name`)).map(toRole);
      },
      async find(id) {
        const row = await first(sql`SELECT * FROM roles WHERE id = ${id}`);
        return row === undefined ? undefined : toRole(row);
      },
      async memberCounts() {
        const rows = await all(sql`SELECT role_id, COUNT(*) AS n FROM user_roles GROUP BY role_id`);
        return new Map(rows.map((row) => [String(row["role_id"]), num(row["n"])]));
      },
      async create(role, audit) {
        await batch([
          assertThat("name_taken", sql`NOT EXISTS (SELECT 1 FROM roles WHERE name = ${role.name})`),
          sql`INSERT INTO roles (id, name, description, permissions, is_builtin, require_mfa, created_at, updated_at)
              VALUES (${role.id}, ${role.name}, ${role.description}, ${JSON.stringify(role.permissions)}, 0,
                      ${bool(role.requiresMfa)}, ${role.createdAt}, ${role.updatedAt})`,
          auditInsert(audit),
        ]);
      },
      async update(id, patch, at, audit) {
        await batch([
          customRoleExists(id),
          assertThat("name_taken", sql`NOT EXISTS (SELECT 1 FROM roles WHERE name = ${patch.name} AND id <> ${id})`),
          sql`UPDATE roles SET name = ${patch.name}, description = ${patch.description},
                permissions = ${JSON.stringify(patch.permissions)}, updated_at = ${at}
              WHERE id = ${id} AND is_builtin = 0`,
          auditInsert(audit),
        ]);
      },
      async setRequiresMfa(id, requiresMfa, at, audit) {
        await batch([
          assertThat("not_found", sql`EXISTS (SELECT 1 FROM roles WHERE id = ${id})`),
          sql`UPDATE roles SET require_mfa = ${bool(requiresMfa)}, updated_at = ${at} WHERE id = ${id}`,
          auditInsert(audit),
        ]);
      },
      async delete(id, audit) {
        await batch([
          customRoleExists(id),
          sql`DELETE FROM user_roles WHERE role_id = ${id}`,
          sql`DELETE FROM app_roles WHERE role_id = ${id}`,
          sql`DELETE FROM roles WHERE id = ${id} AND is_builtin = 0`,
          auditInsert(audit),
        ]);
      },
    },

    sessions: {
      async create(session, tokenHash, audit) {
        await batch(
          audited(
            [
              sql`INSERT INTO sessions (id, token_hash, user_id, level, auth_time, amr, created_at, last_seen_at, expires_at, ip, user_agent)
                  VALUES (${session.id}, ${tokenHash}, ${session.userId}, ${session.level}, ${session.authTime},
                          ${JSON.stringify(session.amr)}, ${session.createdAt}, ${session.lastSeenAt}, ${session.expiresAt},
                          ${session.ip ?? null}, ${session.userAgent ?? null})`,
              ...(session.level === "full"
                ? [sql`UPDATE users SET last_login_at = ${session.authTime} WHERE id = ${session.userId}`]
                : []),
            ],
            audit,
          ),
        );
      },
      async findByTokenHash(tokenHash) {
        const row = await first(sql`SELECT * FROM sessions WHERE token_hash = ${tokenHash}`);
        return row === undefined ? undefined : toSession(row);
      },
      async listForUser(userId) {
        const rows = await all(sql`SELECT * FROM sessions WHERE user_id = ${userId} ORDER BY created_at DESC, id`);
        return rows.map(toSession);
      },
      async touch(id, at) {
        await all(sql`UPDATE sessions SET last_seen_at = ${at} WHERE id = ${id}`);
      },
      async authenticate(id, change, audit) {
        await batch(
          audited(
            [
              assertThat("not_found", sql`EXISTS (SELECT 1 FROM sessions WHERE id = ${id})`),
              sql`UPDATE sessions SET token_hash = ${change.tokenHash}, level = ${change.level},
                    auth_time = ${change.authTime}, amr = ${JSON.stringify(change.amr)}
                  WHERE id = ${id}`,
              ...(change.level === "full"
                ? [
                    sql`UPDATE users SET last_login_at = ${change.authTime}
                        WHERE id = (SELECT user_id FROM sessions WHERE id = ${id})`,
                  ]
                : []),
            ],
            audit,
          ),
        );
      },
      async delete(id, audit) {
        await batch(
          removing(sql`EXISTS (SELECT 1 FROM sessions WHERE id = ${id})`, audit, [
            sql`DELETE FROM sessions WHERE id = ${id}`,
          ]),
        );
      },
      async deleteForUser(userId, exceptId, audit) {
        const condition =
          exceptId === undefined ? sql`user_id = ${userId}` : sql`user_id = ${userId} AND id <> ${exceptId}`;
        // Ending them all cuts the user off every app, including tokens that outlived the session they came from.
        const granted =
          exceptId === undefined
            ? sql`subject = ${userId}`
            : sql`session_id IN (SELECT id FROM sessions WHERE ${frag(condition)})`;
        await batch(
          audited(
            [
              ...revokeGrants(granted, audit?.at ?? nowSeconds()),
              sql`DELETE FROM sessions WHERE ${frag(condition)}`,
              // A link asked for from an ended session, such as an email change, must not work after it: confirming
              // one needs no session.
              deleteAccountLinks(userId),
            ],
            audit,
          ),
        );
      },
    },

    apps: {
      async list() {
        const [apps, secrets, roles, users] = await Promise.all([
          all(sql`SELECT * FROM apps ORDER BY name, client_id`),
          all(sql`SELECT * FROM app_secrets ORDER BY created_at, id`),
          all(sql`SELECT * FROM app_roles ORDER BY role_id`),
          all(sql`SELECT * FROM app_users ORDER BY user_id`),
        ]);
        return apps.map((row) => toApp(row, secrets, roles, users));
      },
      async find(clientId) {
        const [apps, secrets, roles, users] = await Promise.all([
          all(sql`SELECT * FROM apps WHERE client_id = ${clientId}`),
          all(sql`SELECT * FROM app_secrets WHERE client_id = ${clientId} ORDER BY created_at, id`),
          all(sql`SELECT * FROM app_roles WHERE client_id = ${clientId} ORDER BY role_id`),
          all(sql`SELECT * FROM app_users WHERE client_id = ${clientId} ORDER BY user_id`),
        ]);
        const row = apps[0];
        return row === undefined ? undefined : toApp(row, secrets, roles, users);
      },
      async create(app, audit) {
        await batch([
          assertThat("client_id_taken", sql`NOT EXISTS (SELECT 1 FROM apps WHERE client_id = ${app.clientId})`),
          sql`INSERT INTO apps (client_id, name, logo_url, type, auth_method, redirect_uris, post_logout_redirect_uris, scopes,
                                backchannel_logout_uri, ttl, is_enabled, is_first_party, require_pkce, access, created_at, updated_at)
              VALUES (${app.clientId}, ${app.name}, ${app.logoUrl ?? null}, ${app.type}, ${app.authMethod},
                      ${JSON.stringify(app.redirectUris)}, ${JSON.stringify(app.postLogoutRedirectUris)},
                      ${JSON.stringify(app.scopes)}, ${app.backchannelLogoutUri ?? null}, ${JSON.stringify(app.ttl)},
                      ${bool(app.isEnabled)}, ${bool(app.isFirstParty)}, ${bool(app.requirePkce)}, ${app.access}, ${app.createdAt}, ${app.updatedAt})`,
          ...app.secrets.map((secret) => insertSecret(app.clientId, secret)),
          ...insertAppAccess(app.clientId, app.allowedRoleIds, app.allowedUserIds),
          auditInsert(audit),
        ]);
      },
      async update(clientId, patch, at, audit) {
        await batch([
          appExists(clientId),
          sql`UPDATE apps SET ${appAssignments(patch)}updated_at = ${at} WHERE client_id = ${clientId}`,
          ...(patch.allowedRoleIds === undefined
            ? []
            : [
                sql`DELETE FROM app_roles WHERE client_id = ${clientId}`,
                ...insertAppAccess(clientId, patch.allowedRoleIds, []),
              ]),
          ...(patch.allowedUserIds === undefined
            ? []
            : [
                sql`DELETE FROM app_users WHERE client_id = ${clientId}`,
                ...insertAppAccess(clientId, [], patch.allowedUserIds),
              ]),
          ...(patch.isEnabled === false ? revokeGrants(sql`client_id = ${clientId}`, at) : []),
          auditInsert(audit),
        ]);
      },
      async addSecret(clientId, secret, audit) {
        await batch([appExists(clientId), insertSecret(clientId, secret), auditInsert(audit)]);
      },
      async removeSecret(clientId, secretId, audit) {
        const where = sql`client_id = ${clientId} AND id = ${secretId}`;
        await batch(
          removing(sql`EXISTS (SELECT 1 FROM app_secrets WHERE ${frag(where)})`, audit, [
            sql`DELETE FROM app_secrets WHERE ${frag(where)}`,
          ]),
        );
      },
      async delete(clientId, audit) {
        await batch([
          appExists(clientId),
          ...revokeGrants(sql`client_id = ${clientId}`, audit.at),
          ...OIDC_TOKEN_TABLES.map((table) => sql`DELETE FROM ${raw(table)} WHERE client_id = ${clientId}`),
          ...["consents", "app_secrets", "app_roles", "app_users", "apps"].map(
            (table) => sql`DELETE FROM ${raw(table)} WHERE client_id = ${clientId}`,
          ),
          auditInsert(audit),
        ]);
      },
    },

    consents: {
      async find(userId, clientId) {
        const row = await first(sql`SELECT * FROM consents WHERE user_id = ${userId} AND client_id = ${clientId}`);
        return row === undefined ? undefined : toConsent(row);
      },
      async listForUser(userId) {
        const rows = await all(sql`SELECT * FROM consents WHERE user_id = ${userId} ORDER BY created_at, client_id`);
        return rows.map(toConsent);
      },
      async listForApp(clientId, query) {
        const [rows, count] = await Promise.all([
          all(
            sql`SELECT * FROM consents WHERE client_id = ${clientId}
                ORDER BY updated_at DESC, user_id LIMIT ${query.limit} OFFSET ${query.offset}`,
          ),
          first(sql`SELECT COUNT(*) AS n FROM consents WHERE client_id = ${clientId}`),
        ]);
        return { items: rows.map(toConsent), total: num(count?.["n"]) };
      },
      async save(userId, clientId, scopes, at, audit) {
        await batch([
          sql`INSERT INTO consents (user_id, client_id, scopes, created_at, updated_at)
              VALUES (${userId}, ${clientId}, ${JSON.stringify(scopes)}, ${at}, ${at})
              ON CONFLICT (user_id, client_id) DO UPDATE SET scopes = excluded.scopes, updated_at = excluded.updated_at`,
          auditInsert(audit),
        ]);
      },
      async revoke(userId, clientId, audit) {
        const granted = sql`subject = ${userId} AND client_id = ${clientId}`;
        // Recorded when it withdraws a consent or revokes a token, such as one a first-party app got without one.
        const removes = sql`EXISTS (SELECT 1 FROM consents WHERE user_id = ${userId} AND client_id = ${clientId})
                            OR ${frag(liveGrantExists(granted))}`;
        await batch(
          removing(removes, audit, [
            sql`DELETE FROM consents WHERE user_id = ${userId} AND client_id = ${clientId}`,
            ...revokeGrants(granted, audit.at),
          ]),
        );
      },
    },

    signingKeys: {
      async list() {
        return (await all(sql`SELECT * FROM signing_keys ORDER BY created_at DESC, kid`)).map(toSigningKey);
      },
      async create(key, audit) {
        await batch([
          ...(key.state === "retired"
            ? []
            : [assertThat("key_state_taken", sql`NOT EXISTS (SELECT 1 FROM signing_keys WHERE state = ${key.state})`)]),
          sql`INSERT INTO signing_keys (kid, alg, public_jwk, encrypted_private_jwk, state, created_at, state_changed_at)
              VALUES (${key.kid}, ${key.alg}, ${key.publicJwk}, ${key.encryptedPrivateJwk}, ${key.state},
                      ${key.createdAt}, ${key.stateChangedAt})`,
          auditInsert(audit),
        ]);
      },
      async promoteNext(at, audit) {
        await batch([
          assertThat("not_found", sql`EXISTS (SELECT 1 FROM signing_keys WHERE state = 'next')`),
          sql`UPDATE signing_keys SET state = 'retired', state_changed_at = ${at} WHERE state = 'active'`,
          sql`UPDATE signing_keys SET state = 'active', state_changed_at = ${at} WHERE state = 'next'`,
          auditInsert(audit),
        ]);
      },
      async deleteRetired(before, audit) {
        const where = sql`state = 'retired' AND state_changed_at < ${before}`;
        await batch(
          removing(sql`EXISTS (SELECT 1 FROM signing_keys WHERE ${frag(where)})`, audit, [
            sql`DELETE FROM signing_keys WHERE ${frag(where)}`,
          ]),
        );
      },
    },

    oneTimeTokens: {
      async create(token, audit) {
        await batch(
          audited(
            [
              ...(token.userId === undefined
                ? []
                : [sql`DELETE FROM one_time_tokens WHERE user_id = ${token.userId} AND purpose = ${token.purpose}`]),
              sql`INSERT INTO one_time_tokens (hash, purpose, user_id, data, created_by, created_at, expires_at)
                  VALUES (${token.hash}, ${token.purpose}, ${token.userId ?? null}, ${token.data ?? null},
                          ${token.createdBy ?? null}, ${token.createdAt}, ${token.expiresAt})`,
            ],
            audit,
          ),
        );
      },
      async consume(hash, purpose, now, audit) {
        const live = sql`hash = ${hash} AND purpose = ${purpose} AND expires_at > ${now}`;
        // The entry is written first, on the condition the delete is about to meet: in one batch, nothing comes
        // between the two.
        const results = await batch([
          ...(audit === undefined
            ? []
            : [auditInsertIf(audit, sql`EXISTS (SELECT 1 FROM one_time_tokens WHERE ${frag(live)})`)]),
          sql`DELETE FROM one_time_tokens WHERE ${frag(live)} RETURNING *`,
        ]);
        const row = results.at(-1)?.[0];
        return row === undefined ? undefined : toOneTimeToken(row);
      },
      async hasLive(purpose, now) {
        const row = await first(
          sql`SELECT 1 AS found FROM one_time_tokens WHERE purpose = ${purpose} AND expires_at > ${now} LIMIT 1`,
        );
        return row !== undefined;
      },
      async find(hash, purpose, now) {
        const row = await first(
          sql`SELECT * FROM one_time_tokens WHERE hash = ${hash} AND purpose = ${purpose} AND expires_at > ${now}`,
        );
        return row === undefined ? undefined : toOneTimeToken(row);
      },
      async listCreated({ purpose, createdBy, limit, offset }, now) {
        const where = and([
          sql`purpose = ${purpose}`,
          sql`expires_at > ${now}`,
          createdBy === undefined ? sql`created_by IS NOT NULL` : sql`created_by = ${createdBy}`,
        ]);
        const [rows, count] = await Promise.all([
          all(
            sql`SELECT * FROM one_time_tokens WHERE ${where}
                ORDER BY created_at DESC, hash LIMIT ${limit} OFFSET ${offset}`,
          ),
          first(sql`SELECT COUNT(*) AS n FROM one_time_tokens WHERE ${where}`),
        ]);
        return { items: rows.map(toOneTimeToken), total: num(count?.["n"]) };
      },
      async listLive(purpose, now) {
        const rows = await all(
          sql`SELECT * FROM one_time_tokens WHERE purpose = ${purpose} AND expires_at > ${now}
              ORDER BY created_at DESC, hash`,
        );
        return rows.map(toOneTimeToken);
      },
      async deleteForUser(userId, purpose) {
        await all(
          purpose === undefined
            ? sql`DELETE FROM one_time_tokens WHERE user_id = ${userId}`
            : sql`DELETE FROM one_time_tokens WHERE user_id = ${userId} AND purpose = ${purpose}`,
        );
      },
    },

    mfa: {
      async findTotp(userId) {
        const row = await first(sql`SELECT * FROM totp_factors WHERE user_id = ${userId}`);
        return row === undefined ? undefined : toTotp(row);
      },
      async enrollTotp(factor, recoveryCodeHashes, audit) {
        // Write batches run one at a time on every database, so of two enrollments the second finds the first's
        // confirmed row here and is refused, even when both carry the same sealed secret, as a form sent twice does.
        // The upsert replaces only an unconfirmed row an earlier version kept.
        await batch([
          assertThat(
            "already_enrolled",
            sql`NOT EXISTS (SELECT 1 FROM totp_factors WHERE user_id = ${factor.userId} AND is_confirmed = 1)`,
          ),
          sql`INSERT INTO totp_factors (user_id, encrypted_secret, is_confirmed, last_step, created_at)
              VALUES (${factor.userId}, ${factor.encryptedSecret}, 1, ${factor.lastStep}, ${factor.createdAt})
              ON CONFLICT (user_id) DO UPDATE SET
                encrypted_secret = excluded.encrypted_secret, is_confirmed = 1, last_step = excluded.last_step,
                created_at = excluded.created_at`,
          ...replaceRecoveryCodes(factor.userId, recoveryCodeHashes),
          auditInsert(audit),
        ]);
      },
      async useTotpStep(userId, step) {
        const row = await first(
          sql`UPDATE totp_factors SET last_step = ${step}
              WHERE user_id = ${userId} AND is_confirmed = 1 AND last_step < ${step}
              RETURNING user_id`,
        );
        return row !== undefined;
      },
      async removeTotp(userId, audit) {
        const exists = sql`EXISTS (SELECT 1 FROM totp_factors WHERE user_id = ${userId})
                           OR EXISTS (SELECT 1 FROM recovery_codes WHERE user_id = ${userId})`;
        await batch(
          removing(exists, audit, [
            sql`DELETE FROM totp_factors WHERE user_id = ${userId}`,
            sql`DELETE FROM recovery_codes WHERE user_id = ${userId}`,
          ]),
        );
      },
      async replaceRecoveryCodes(userId, hashes, audit) {
        await batch([...replaceRecoveryCodes(userId, hashes), auditInsert(audit)]);
      },
      async useRecoveryCode(userId, hash, audit) {
        const condition = sql`EXISTS (SELECT 1 FROM recovery_codes WHERE user_id = ${userId} AND code_hash = ${hash})`;
        const [, deleted] = await batch([
          auditInsertIf(audit, condition),
          sql`DELETE FROM recovery_codes WHERE user_id = ${userId} AND code_hash = ${hash} RETURNING user_id`,
        ]);
        return (deleted?.length ?? 0) > 0;
      },
      async countRecoveryCodes(userId) {
        const row = await first(sql`SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ${userId}`);
        return num(row?.["n"]);
      },
    },

    audit: {
      async record(entry) {
        await all(auditInsert(entry));
      },
      async list(query) {
        const conditions: SqlStatement[] = [];
        if (query.subjectId !== undefined) {
          conditions.push(sql`actor_id = ${query.subjectId} OR target_id = ${query.subjectId}`);
        }
        if (query.action !== undefined) {
          conditions.push(sql`action = ${query.action}`);
        }
        const where = and(conditions);
        const [rows, count] = await Promise.all([
          all(
            sql`SELECT * FROM audit_log WHERE ${where} ORDER BY at DESC, id DESC LIMIT ${query.limit} OFFSET ${query.offset}`,
          ),
          first(sql`SELECT COUNT(*) AS n FROM audit_log WHERE ${where}`),
        ]);
        return { items: rows.map(toAuditEntry), total: num(count?.["n"]) };
      },
    },

    rateLimits: {
      async hit(key, window, now) {
        const row = await first(
          sql`INSERT INTO rate_limits (key, count, reset_at) VALUES (${key}, 1, ${now + window})
              ON CONFLICT (key) DO UPDATE SET
                count = CASE WHEN rate_limits.reset_at <= ${now} THEN 1 ELSE rate_limits.count + 1 END,
                reset_at = CASE WHEN rate_limits.reset_at <= ${now} THEN excluded.reset_at ELSE rate_limits.reset_at END
              RETURNING count, reset_at`,
        );
        return { count: num(row?.["count"]), resetAt: num(row?.["reset_at"]) };
      },
      async release(key, resetAt) {
        await all(
          sql`UPDATE rate_limits SET count = count - 1 WHERE key = ${key} AND reset_at = ${resetAt} AND count > 0`,
        );
      },
      async peek(key, now) {
        const row = await first(sql`SELECT count FROM rate_limits WHERE key = ${key} AND reset_at > ${now}`);
        return row === undefined ? 0 : num(row["count"]);
      },
      async reset(key) {
        await all(sql`DELETE FROM rate_limits WHERE key = ${key}`);
      },
    },

    flows: {
      async save(hash, data, expiresAt) {
        await all(
          sql`INSERT INTO flows (hash, data, expires_at) VALUES (${hash}, ${data}, ${expiresAt})
              ON CONFLICT (hash) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`,
        );
      },
      async find(hash, now) {
        const row = await first(sql`SELECT data FROM flows WHERE hash = ${hash} AND expires_at > ${now}`);
        return optStr(row?.["data"]);
      },
      async delete(hash) {
        await all(sql`DELETE FROM flows WHERE hash = ${hash}`);
      },
    },

    oidc: {
      async saveInteraction(key, record) {
        await all(
          sql`INSERT INTO oidc_interactions (key, record, expires_at)
              VALUES (${key}, ${JSON.stringify(record)}, ${record.expiresAt})`,
        );
      },
      async consumeInteraction(key) {
        const row = await first(sql`DELETE FROM oidc_interactions WHERE key = ${key} RETURNING record`);
        return row === undefined ? undefined : json<InteractionRecord>(row["record"]);
      },
      async saveCode(key, record) {
        await all(insertToken("oidc_codes", key, record));
      },
      async consumeCode(key) {
        return consume<CodeRecord>("oidc_codes", key, false);
      },
      async saveAccessToken(key, record) {
        await all(insertToken("oidc_access_tokens", key, record));
      },
      async findAccessToken(key) {
        const row = await first(
          sql`SELECT record FROM oidc_access_tokens WHERE key = ${key} AND ${notRevoked("oidc_access_tokens")}`,
        );
        return row === undefined ? undefined : json<AccessTokenRecord>(row["record"]);
      },
      async saveRefreshToken(key, record) {
        await all(insertToken("oidc_refresh_tokens", key, record));
      },
      async consumeRefreshToken(key) {
        return consume<RefreshTokenRecord>("oidc_refresh_tokens", key, true);
      },
      async revokeGrant(grantId) {
        const at = nowSeconds();
        // `@codenhub/oidc` revokes a grant on its own when a code or refresh token is replayed, and gives no
        // reason: the entry says only that it was revoked, once, and the server's entry from `onDiagnostic` says why.
        const entry: AuditEntry = {
          id: randomId(),
          at,
          action: "oidc.grant_revoked",
          actor: { type: "system" },
          targetType: "grant",
          targetId: grantId,
        };
        await batch([
          auditInsertIf(entry, sql`NOT EXISTS (SELECT 1 FROM oidc_revoked_grants WHERE grant_id = ${grantId})`),
          sql`INSERT INTO oidc_revoked_grants (grant_id, revoked_at) VALUES (${grantId}, ${at})
              ON CONFLICT (grant_id) DO NOTHING`,
        ]);
      },
      async clientsForSession(sessionId) {
        return clientsWhere(sql`session_id = ${sessionId}`);
      },
      async clientsForSubject(subject) {
        return clientsWhere(sql`subject = ${subject}`);
      },
    },

    async purge({ now, revokedGrantRetention, batchSize = PURGE_BATCH_SIZE }) {
      const expired: readonly (readonly [table: string, key: string, column: string, until: number])[] = [
        ["sessions", "id", "expires_at", now],
        ["one_time_tokens", "hash", "expires_at", now],
        ["flows", "hash", "expires_at", now],
        ["rate_limits", "key", "reset_at", now],
        ["oidc_interactions", "key", "expires_at", now],
        ...OIDC_TOKEN_TABLES.map((table) => [table, "key", "expires_at", now] as const),
        ["oidc_revoked_grants", "grant_id", "revoked_at", now - revokedGrantRetention],
      ];
      for (const [table, key, column, until] of expired) {
        // A batch at a time, by primary key, which every database can delete by; a short batch means none is left.
        // The outer condition rechecks expiry: on PostgreSQL a row the subquery picked can be made live again, such
        // as a rate-limit counter restarted by a sign-in attempt, before the delete reaches it, and must then stay. The
        // batch it leaves short ends this run early, and the next purge takes what is left.
        let deleted = batchSize;
        while (deleted === batchSize) {
          // oxlint-disable-next-line no-await-in-loop -- whether to go on depends on the last batch, and one statement at a time keeps the purge light on a database serving sign-ins.
          const rows = await all(
            sql`DELETE FROM ${raw(table)} WHERE ${raw(key)} IN (
                  SELECT ${raw(key)} FROM ${raw(table)} WHERE ${raw(column)} <= ${until} LIMIT ${batchSize}
                ) AND ${raw(column)} <= ${until} RETURNING ${raw(key)}`,
          );
          deleted = rows.length;
        }
      }
    },
  };

  async function consume<T>(
    table: TokenTable,
    key: string,
    checkRevoked: boolean,
  ): Promise<Consumption<T> | undefined> {
    const revoked = checkRevoked ? sql` AND ${notRevoked(table)}` : sql``;
    // The update is the atomic step: of concurrent calls, exactly one sees used = 0. The revocation check is in
    // the same statement, so a consumption ordered after a revocation never succeeds.
    const consumed = await first(
      sql`UPDATE ${raw(table)} SET used = 1 WHERE key = ${key} AND used = 0${frag(revoked)} RETURNING record`,
    );
    if (consumed !== undefined) {
      return { status: "consumed", record: json<T>(consumed["record"]) };
    }
    const spent = await first(sql`SELECT grant_id FROM ${raw(table)} WHERE key = ${key}${frag(revoked)}`);
    return spent === undefined ? undefined : { status: "replayed", grantId: String(spent["grant_id"]) };
  }

  async function clientsWhere(condition: SqlStatement): Promise<readonly string[]> {
    const selects = OIDC_TOKEN_TABLES.map((table) => sql`SELECT client_id FROM ${raw(table)} WHERE ${frag(condition)}`);
    const rows = await all({
      sql: `${selects.map((select) => select.sql).join(" UNION ")} ORDER BY client_id`,
      params: selects.flatMap((select) => select.params),
    });
    return rows.map((row) => String(row["client_id"]));
  }
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function notRevoked(table: TokenTable): ReturnType<typeof frag> {
  return frag(
    sql`NOT EXISTS (SELECT 1 FROM oidc_revoked_grants WHERE oidc_revoked_grants.grant_id = ${raw(table)}.grant_id)`,
  );
}

function insertToken(
  table: TokenTable,
  key: string,
  record: CodeRecord | AccessTokenRecord | RefreshTokenRecord,
): SqlStatement {
  return sql`INSERT INTO ${raw(table)} (key, grant_id, client_id, subject, session_id, record, used, expires_at)
             VALUES (${key}, ${record.grantId}, ${record.clientId}, ${record.subject}, ${record.sessionId ?? null},
                     ${JSON.stringify(record)}, 0, ${record.expiresAt})`;
}

/** Marks every grant with a code or token matching `condition` revoked, so none of its tokens works again. */
function revokeGrants(condition: SqlStatement, at: number): readonly SqlStatement[] {
  return OIDC_TOKEN_TABLES.map(
    (table) =>
      sql`INSERT INTO oidc_revoked_grants (grant_id, revoked_at)
          SELECT DISTINCT grant_id, CAST(${at} AS BIGINT) FROM ${raw(table)} WHERE ${frag(condition)}
          ON CONFLICT (grant_id) DO NOTHING`,
  );
}

// Whether a token matching the condition belongs to a grant not revoked yet, which `revokeGrants` would revoke.
function liveGrantExists(condition: SqlStatement): SqlStatement {
  const grants = OIDC_TOKEN_TABLES.map(
    (table) => sql`SELECT grant_id FROM ${raw(table)} WHERE ${frag(condition)}`,
  ).reduce((union, next) => sql`${frag(union)} UNION ALL ${frag(next)}`);
  return sql`EXISTS (SELECT 1 FROM (${frag(grants)}) AS granted
                     WHERE grant_id NOT IN (SELECT grant_id FROM oidc_revoked_grants))`;
}

function userExists(id: string): SqlStatement {
  return assertThat("not_found", sql`EXISTS (SELECT 1 FROM users WHERE id = ${id})`);
}

function appExists(clientId: string): SqlStatement {
  return assertThat("not_found", sql`EXISTS (SELECT 1 FROM apps WHERE client_id = ${clientId})`);
}

function customRoleExists(id: string): SqlStatement {
  return assertThat("not_found", sql`EXISTS (SELECT 1 FROM roles WHERE id = ${id} AND is_builtin = 0)`);
}

function activeOwnerExists(exceptUserId: string | undefined): SqlStatement {
  const except = exceptUserId === undefined ? sql`` : sql` AND users.id <> ${exceptUserId}`;
  return sql`EXISTS (SELECT 1 FROM user_roles JOIN users ON users.id = user_roles.user_id
                     WHERE user_roles.role_id = 'owner' AND users.status = 'active'${frag(except)})`;
}

/** Fails the batch when `userId` is an active owner and no other active owner exists. Put it before the change. */
function lastOwnerGuard(userId: string): SqlStatement {
  const isActiveOwner = sql`EXISTS (SELECT 1 FROM user_roles JOIN users ON users.id = user_roles.user_id
                                    WHERE user_roles.user_id = ${userId} AND user_roles.role_id = 'owner'
                                      AND users.status = 'active')`;
  return assertThat("last_owner", sql`NOT ${frag(isActiveOwner)} OR ${frag(activeOwnerExists(userId))}`);
}

/** D1 binds at most 100 values a statement; a statement taking a list binds one more value beside it. */
const MAX_LIST_LENGTH = 99;

/**
 * One statement per slice of `ids` short enough to bind, none when empty. Duplicates are dropped first, so no two
 * slices insert the same row.
 */
function inChunks(ids: readonly string[], statement: (chunk: readonly string[]) => SqlStatement): SqlStatement[] {
  const unique = [...new Set(ids)];
  return Array.from({ length: Math.ceil(unique.length / MAX_LIST_LENGTH) }, (_, index) =>
    statement(unique.slice(index * MAX_LIST_LENGTH, (index + 1) * MAX_LIST_LENGTH)),
  );
}

function insertUserRoles(userId: string, roleIds: readonly string[]): readonly SqlStatement[] {
  return inChunks(
    roleIds,
    (chunk) => sql`INSERT INTO user_roles (user_id, role_id) SELECT ${userId}, id FROM roles WHERE id IN (${chunk})`,
  );
}

function insertAppAccess(
  clientId: string,
  roleIds: readonly string[],
  userIds: readonly string[],
): readonly SqlStatement[] {
  return [
    ...inChunks(
      roleIds,
      (chunk) =>
        sql`INSERT INTO app_roles (client_id, role_id) SELECT ${clientId}, id FROM roles WHERE id IN (${chunk})`,
    ),
    ...inChunks(
      userIds,
      (chunk) =>
        sql`INSERT INTO app_users (client_id, user_id) SELECT ${clientId}, id FROM users WHERE id IN (${chunk})`,
    ),
  ];
}

function insertSecret(clientId: string, secret: AppSecret): SqlStatement {
  return sql`INSERT INTO app_secrets (id, client_id, hash, hint, created_at)
             VALUES (${secret.id}, ${clientId}, ${secret.hash}, ${secret.hint}, ${secret.createdAt})`;
}

function replaceRecoveryCodes(userId: string, hashes: readonly string[]): readonly SqlStatement[] {
  return [
    sql`DELETE FROM recovery_codes WHERE user_id = ${userId}`,
    ...hashes.map((hash) => sql`INSERT INTO recovery_codes (user_id, code_hash) VALUES (${userId}, ${hash})`),
  ];
}

/** `column = ?, ` for each field the patch sets, to precede a final assignment. */
function assignments(
  pairs: readonly (readonly [string, string | number | null | undefined])[],
): ReturnType<typeof frag> {
  const set = pairs.filter(([, value]) => value !== undefined) as (readonly [string, string | number | null])[];
  return frag({ sql: set.map(([column]) => `${column} = ?, `).join(""), params: set.map(([, value]) => value) });
}

function userAssignments(patch: UserPatch): ReturnType<typeof frag> {
  return assignments([
    ["email", patch.email],
    ["is_email_verified", patch.isEmailVerified === undefined ? undefined : bool(patch.isEmailVerified)],
    ["name", patch.name],
    ["status", patch.status],
    ["locale", patch.locale],
    ["appearance", patch.appearance ? JSON.stringify(patch.appearance) : patch.appearance],
  ]);
}

function appAssignments(patch: AppPatch): ReturnType<typeof frag> {
  const list = (value: readonly string[] | undefined): string | undefined =>
    value === undefined ? undefined : JSON.stringify(value);
  return assignments([
    ["name", patch.name],
    ["logo_url", "logoUrl" in patch ? (patch.logoUrl ?? null) : undefined],
    ["redirect_uris", list(patch.redirectUris)],
    ["post_logout_redirect_uris", list(patch.postLogoutRedirectUris)],
    ["scopes", list(patch.scopes)],
    ["backchannel_logout_uri", "backchannelLogoutUri" in patch ? (patch.backchannelLogoutUri ?? null) : undefined],
    ["ttl", patch.ttl === undefined ? undefined : JSON.stringify(patch.ttl)],
    ["is_enabled", patch.isEnabled === undefined ? undefined : bool(patch.isEnabled)],
    ["is_first_party", patch.isFirstParty === undefined ? undefined : bool(patch.isFirstParty)],
    ["require_pkce", patch.requirePkce === undefined ? undefined : bool(patch.requirePkce)],
    ["access", patch.access],
  ]);
}

// The links that act on an account's sign-in: a password reset and an address confirmation.
function deleteAccountLinks(userId: string): SqlStatement {
  return sql`DELETE FROM one_time_tokens
             WHERE user_id = ${userId} AND purpose IN ('password_reset', 'email_verification')`;
}

function auditValues(entry: AuditEntry): readonly (string | number | null)[] {
  return [
    entry.id,
    entry.at,
    entry.action,
    entry.actor.type,
    entry.actor.type === "user" ? entry.actor.id : null,
    entry.targetType ?? null,
    entry.targetId ?? null,
    entry.ip ?? null,
    entry.details === undefined ? null : JSON.stringify(entry.details),
  ];
}

function auditInsert(entry: AuditEntry): SqlStatement {
  return sql`INSERT INTO audit_log (id, at, action, actor_type, actor_id, target_type, target_id, ip, details)
             VALUES (${auditValues(entry)})`;
}

function auditInsertIf(entry: AuditEntry, condition: SqlStatement): SqlStatement {
  const [id, at, ...rest] = auditValues(entry);
  return sql`INSERT INTO audit_log (id, at, action, actor_type, actor_id, target_type, target_id, ip, details)
             SELECT ${id ?? null}, CAST(${at ?? null} AS BIGINT), ${rest} WHERE ${frag(condition)}`;
}

function toUser(row: SqlRow): User {
  const appearance = optStr(row["appearance"]);
  return {
    id: String(row["id"]),
    email: String(row["email"]),
    isEmailVerified: num(row["is_email_verified"]) === 1,
    name: String(row["name"]),
    status: String(row["status"]) as UserStatus,
    locale: optStr(row["locale"]),
    appearance: appearance === undefined ? undefined : json<Appearance>(appearance),
    createdAt: num(row["created_at"]),
    updatedAt: num(row["updated_at"]),
    lastLoginAt: optNum(row["last_login_at"]),
  };
}

function toCredentials(row: SqlRow): UserCredentials {
  return { user: toUser(row), passwordHash: optStr(row["password_hash"]) };
}

function toRole(row: SqlRow): Role {
  return {
    id: String(row["id"]),
    name: String(row["name"]),
    description: String(row["description"]),
    permissions: json<string[]>(row["permissions"]),
    isBuiltin: num(row["is_builtin"]) === 1,
    requiresMfa: num(row["require_mfa"]) === 1,
    createdAt: num(row["created_at"]),
    updatedAt: num(row["updated_at"]),
  };
}

function toSession(row: SqlRow): Session {
  return {
    id: String(row["id"]),
    userId: String(row["user_id"]),
    level: String(row["level"]) as Session["level"],
    authTime: num(row["auth_time"]),
    amr: json<string[]>(row["amr"]),
    createdAt: num(row["created_at"]),
    lastSeenAt: num(row["last_seen_at"]),
    expiresAt: num(row["expires_at"]),
    ip: optStr(row["ip"]),
    userAgent: optStr(row["user_agent"]),
  };
}

function toApp(row: SqlRow, secrets: readonly SqlRow[], roles: readonly SqlRow[], users: readonly SqlRow[]): App {
  const clientId = String(row["client_id"]);
  const mine = (rows: readonly SqlRow[]): readonly SqlRow[] =>
    rows.filter((other) => String(other["client_id"]) === clientId);
  return {
    clientId,
    name: String(row["name"]),
    logoUrl: optStr(row["logo_url"]),
    type: String(row["type"]) as App["type"],
    authMethod: String(row["auth_method"]) as App["authMethod"],
    redirectUris: json<string[]>(row["redirect_uris"]),
    postLogoutRedirectUris: json<string[]>(row["post_logout_redirect_uris"]),
    scopes: json<string[]>(row["scopes"]),
    backchannelLogoutUri: optStr(row["backchannel_logout_uri"]),
    ttl: json<App["ttl"]>(row["ttl"]),
    isEnabled: num(row["is_enabled"]) === 1,
    isFirstParty: num(row["is_first_party"]) === 1,
    requirePkce: num(row["require_pkce"]) === 1,
    access: String(row["access"]) as App["access"],
    allowedRoleIds: mine(roles).map((other) => String(other["role_id"])),
    allowedUserIds: mine(users).map((other) => String(other["user_id"])),
    secrets: mine(secrets).map((secret) => ({
      id: String(secret["id"]),
      hash: String(secret["hash"]),
      hint: String(secret["hint"]),
      createdAt: num(secret["created_at"]),
    })),
    createdAt: num(row["created_at"]),
    updatedAt: num(row["updated_at"]),
  };
}

function toConsent(row: SqlRow): Consent {
  return {
    userId: String(row["user_id"]),
    clientId: String(row["client_id"]),
    scopes: json<string[]>(row["scopes"]),
    createdAt: num(row["created_at"]),
    updatedAt: num(row["updated_at"]),
  };
}

function toSigningKey(row: SqlRow): SigningKey {
  return {
    kid: String(row["kid"]),
    alg: String(row["alg"]),
    publicJwk: String(row["public_jwk"]),
    encryptedPrivateJwk: String(row["encrypted_private_jwk"]),
    state: String(row["state"]) as SigningKeyState,
    createdAt: num(row["created_at"]),
    stateChangedAt: num(row["state_changed_at"]),
  };
}

function toOneTimeToken(row: SqlRow): OneTimeToken {
  return {
    hash: String(row["hash"]),
    purpose: String(row["purpose"]) as OneTimeTokenPurpose,
    userId: optStr(row["user_id"]),
    data: optStr(row["data"]),
    createdBy: optStr(row["created_by"]),
    createdAt: num(row["created_at"]),
    expiresAt: num(row["expires_at"]),
  };
}

function toTotp(row: SqlRow): TotpFactor {
  return {
    userId: String(row["user_id"]),
    encryptedSecret: String(row["encrypted_secret"]),
    isConfirmed: num(row["is_confirmed"]) === 1,
    lastStep: num(row["last_step"]),
    createdAt: num(row["created_at"]),
  };
}

function toAuditEntry(row: SqlRow): AuditEntry {
  const type = String(row["actor_type"]);
  const actor: AuditActor =
    type === "user" ? { type: "user", id: String(row["actor_id"]) } : { type: type as "system" | "anonymous" };
  const details = optStr(row["details"]);
  return {
    id: String(row["id"]),
    at: num(row["at"]),
    action: String(row["action"]),
    actor,
    targetType: optStr(row["target_type"]),
    targetId: optStr(row["target_id"]),
    ip: optStr(row["ip"]),
    details: details === undefined ? undefined : JSON.parse(details),
  };
}
