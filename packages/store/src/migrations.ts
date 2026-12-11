/**
 * One schema change, written once per SQL dialect. The two versions must mean the same thing: a migration is
 * reviewed as a pair, and the conformance suite runs against every database to catch a pair that drifts.
 */
export interface Migration {
  /** Sortable and never reused, such as `0001_settings`. Recorded once the migration is applied. */
  readonly id: string;
  /** For SQLite and Cloudflare D1, which speaks SQLite: one statement per entry, as D1's `prepare` takes one. */
  readonly sqlite: readonly string[];
  /** For PostgreSQL: one statement per entry. */
  readonly postgres: readonly string[];
}

/** The table each adapter records applied migration ids in, created before the first migration runs. */
export const MIGRATIONS_TABLE = "symbolon_migrations";

/** The OIDC tables that hold single-use or revocable records, which share one shape. */
export const OIDC_TOKEN_TABLES = ["oidc_codes", "oidc_access_tokens", "oidc_refresh_tokens"] as const;

// The schema of 0.1. Its SQL is the same in both dialects: `BIGINT` has integer affinity in SQLite, and partial
// indexes, `RETURNING` and `ON CONFLICT` exist in both. Times are seconds since the epoch, booleans are 0 or 1, and
// lists and records are JSON text. Foreign keys document the relations; the store deletes dependent rows itself, so
// nothing depends on cascades or on foreign keys being enforced.
function domainSchema(): readonly string[] {
  return [
    `CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      is_email_verified INTEGER NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL,
      locale TEXT,
      password_hash TEXT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      last_login_at BIGINT
    )`,
    "CREATE INDEX users_created ON users (created_at, id)",
    `CREATE TABLE roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      permissions TEXT NOT NULL,
      is_builtin INTEGER NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    )`,
    `CREATE TABLE user_roles (
      user_id TEXT NOT NULL REFERENCES users (id),
      role_id TEXT NOT NULL REFERENCES roles (id),
      PRIMARY KEY (user_id, role_id)
    )`,
    "CREATE INDEX user_roles_role ON user_roles (role_id)",
    `CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users (id),
      level TEXT NOT NULL,
      auth_time BIGINT NOT NULL,
      amr TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL,
      ip TEXT,
      user_agent TEXT
    )`,
    "CREATE INDEX sessions_user ON sessions (user_id)",
    "CREATE INDEX sessions_expires ON sessions (expires_at)",
    `CREATE TABLE apps (
      client_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      logo_url TEXT,
      type TEXT NOT NULL,
      auth_method TEXT NOT NULL,
      redirect_uris TEXT NOT NULL,
      post_logout_redirect_uris TEXT NOT NULL,
      scopes TEXT NOT NULL,
      backchannel_logout_uri TEXT,
      ttl TEXT NOT NULL,
      is_enabled INTEGER NOT NULL,
      is_first_party INTEGER NOT NULL,
      access TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    )`,
    `CREATE TABLE app_secrets (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES apps (client_id),
      hash TEXT NOT NULL,
      hint TEXT NOT NULL,
      created_at BIGINT NOT NULL
    )`,
    "CREATE INDEX app_secrets_client ON app_secrets (client_id)",
    `CREATE TABLE app_roles (
      client_id TEXT NOT NULL REFERENCES apps (client_id),
      role_id TEXT NOT NULL REFERENCES roles (id),
      PRIMARY KEY (client_id, role_id)
    )`,
    "CREATE INDEX app_roles_role ON app_roles (role_id)",
    `CREATE TABLE app_users (
      client_id TEXT NOT NULL REFERENCES apps (client_id),
      user_id TEXT NOT NULL REFERENCES users (id),
      PRIMARY KEY (client_id, user_id)
    )`,
    "CREATE INDEX app_users_user ON app_users (user_id)",
    `CREATE TABLE consents (
      user_id TEXT NOT NULL REFERENCES users (id),
      client_id TEXT NOT NULL REFERENCES apps (client_id),
      scopes TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, client_id)
    )`,
    "CREATE INDEX consents_client ON consents (client_id)",
    `CREATE TABLE signing_keys (
      kid TEXT PRIMARY KEY,
      alg TEXT NOT NULL,
      public_jwk TEXT NOT NULL,
      encrypted_private_jwk TEXT NOT NULL,
      state TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      state_changed_at BIGINT NOT NULL
    )`,
    // At most one active key and one next key, even when two isolates generate the first key at once.
    "CREATE UNIQUE INDEX signing_keys_one_per_state ON signing_keys (state) WHERE state <> 'retired'",
    `CREATE TABLE one_time_tokens (
      hash TEXT PRIMARY KEY,
      purpose TEXT NOT NULL,
      user_id TEXT REFERENCES users (id),
      data TEXT,
      created_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL
    )`,
    "CREATE INDEX one_time_tokens_user ON one_time_tokens (user_id)",
    "CREATE INDEX one_time_tokens_purpose ON one_time_tokens (purpose, expires_at)",
    `CREATE TABLE totp_factors (
      user_id TEXT PRIMARY KEY REFERENCES users (id),
      encrypted_secret TEXT NOT NULL,
      is_confirmed INTEGER NOT NULL,
      last_step BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE recovery_codes (
      user_id TEXT NOT NULL REFERENCES users (id),
      code_hash TEXT NOT NULL,
      PRIMARY KEY (user_id, code_hash)
    )`,
    `CREATE TABLE audit_log (
      id TEXT PRIMARY KEY,
      at BIGINT NOT NULL,
      action TEXT NOT NULL,
      actor_type TEXT NOT NULL,
      actor_id TEXT,
      target_type TEXT,
      target_id TEXT,
      ip TEXT,
      details TEXT
    )`,
    "CREATE INDEX audit_log_at ON audit_log (at, id)",
    "CREATE INDEX audit_log_actor ON audit_log (actor_id)",
    "CREATE INDEX audit_log_target ON audit_log (target_id)",
    "CREATE INDEX audit_log_action ON audit_log (action)",
    "CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count BIGINT NOT NULL, reset_at BIGINT NOT NULL)",
    "CREATE TABLE flows (hash TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at BIGINT NOT NULL)",
    "CREATE TABLE oidc_interactions (key TEXT PRIMARY KEY, record TEXT NOT NULL, expires_at BIGINT NOT NULL)",
    "CREATE INDEX oidc_interactions_expires ON oidc_interactions (expires_at)",
    ...OIDC_TOKEN_TABLES.flatMap((table) => [
      `CREATE TABLE ${table} (
        key TEXT PRIMARY KEY,
        grant_id TEXT NOT NULL,
        client_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        session_id TEXT,
        record TEXT NOT NULL,
        used INTEGER NOT NULL,
        expires_at BIGINT NOT NULL
      )`,
      `CREATE INDEX ${table}_grant ON ${table} (grant_id)`,
      `CREATE INDEX ${table}_client ON ${table} (client_id)`,
      `CREATE INDEX ${table}_subject ON ${table} (subject)`,
      `CREATE INDEX ${table}_session ON ${table} (session_id)`,
      `CREATE INDEX ${table}_expires ON ${table} (expires_at)`,
    ]),
    "CREATE TABLE oidc_revoked_grants (grant_id TEXT PRIMARY KEY, revoked_at BIGINT NOT NULL)",
    // Never holds a row. A write that must fail when a condition does not hold ends with
    // `INSERT INTO symbolon_assertions (name) SELECT '<code>' WHERE NOT (<condition>)`: the CHECK constraint named
    // after the code fails that insert, which rolls the whole transaction back, and the constraint's name in the
    // database's error says which rule failed. The store turns it into a StoreError with that code.
    `CREATE TABLE symbolon_assertions (
      name TEXT NOT NULL,
      ${ASSERTIONS_0002.map((code) => `CONSTRAINT symbolon_assert_${code} CHECK (name <> '${code}')`).join(",\n      ")}
    )`,
  ];
}

// Frozen with the migration: a code added later gets its constraint in a migration of its own.
const ASSERTIONS_0002 = [
  "already_enrolled",
  "client_id_taken",
  "email_taken",
  "key_state_taken",
  "last_owner",
  "name_taken",
  "not_found",
] as const;

function builtinRoles(now: string): readonly string[] {
  // Built-in roles hold no permissions in the database: theirs are defined in code, so a release that adds a
  // permission grants it to them without a migration.
  return [
    `INSERT INTO roles (id, name, description, permissions, is_builtin, created_at, updated_at)
     VALUES ('owner', 'owner', '', '[]', 1, ${now}, ${now}), ('admin', 'admin', '', '[]', 1, ${now}, ${now})`,
  ];
}

const PURGE_INDEXES = [
  "CREATE INDEX flows_expires ON flows (expires_at)",
  "CREATE INDEX rate_limits_reset ON rate_limits (reset_at)",
  "CREATE INDEX one_time_tokens_expires ON one_time_tokens (expires_at)",
  "CREATE INDEX oidc_revoked_grants_revoked ON oidc_revoked_grants (revoked_at)",
];

const CREATED_INDEX =
  "CREATE INDEX one_time_tokens_created ON one_time_tokens (purpose, expires_at) WHERE created_by IS NOT NULL";

/** Every migration, in the order they apply. Append only: an applied migration is never edited or removed. */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: "0001_settings",
    sqlite: ["CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)"],
    postgres: ["CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)"],
  },
  {
    id: "0002_domain",
    sqlite: [...domainSchema(), ...builtinRoles("CAST(strftime('%s', 'now') AS INTEGER)")],
    postgres: [...domainSchema(), ...builtinRoles("CAST(EXTRACT(EPOCH FROM now()) AS BIGINT)")],
  },
  {
    // Apps registered before it keep requiring PKCE, as they did.
    id: "0003_app_require_pkce",
    sqlite: ["ALTER TABLE apps ADD COLUMN require_pkce INTEGER NOT NULL DEFAULT 1"],
    postgres: ["ALTER TABLE apps ADD COLUMN require_pkce INTEGER NOT NULL DEFAULT 1"],
  },
  {
    // No role requires a second factor until an admin says so, the built-in ones included.
    id: "0004_role_require_mfa",
    sqlite: ["ALTER TABLE roles ADD COLUMN require_mfa INTEGER NOT NULL DEFAULT 0"],
    postgres: ["ALTER TABLE roles ADD COLUMN require_mfa INTEGER NOT NULL DEFAULT 0"],
  },
  {
    // The columns the purge deletes by that had no index of their own.
    id: "0005_purge_indexes",
    sqlite: PURGE_INDEXES,
    postgres: PURGE_INDEXES,
  },
  {
    // An invitation's sender moves from its JSON data to a column, so the dashboard can list a page of them and
    // deleting the sender deletes them. One whose sender is already gone could never be used, so it goes.
    id: "0006_one_time_token_creator",
    sqlite: tokenCreator("json_extract(data, '$.invitedBy')"),
    postgres: tokenCreator("(data::json ->> 'invitedBy')"),
  },
  {
    // The dashboard's pending invitations, without reading every open sign-up link, which shares their purpose
    // with no sender. On `(purpose, expires_at)`, the columns of `one_time_tokens_purpose`, so SQLite prefers it
    // without statistics: on `(purpose, created_at)` it never chose it, and nothing runs `ANALYZE` (#107).
    id: "0007_one_time_token_created_index",
    sqlite: [CREATED_INDEX],
    postgres: [CREATED_INDEX],
  },
  {
    id: "0008_user_appearance",
    sqlite: ["ALTER TABLE users ADD COLUMN appearance TEXT"],
    postgres: ["ALTER TABLE users ADD COLUMN appearance TEXT"],
  },
];

function tokenCreator(sender: string): readonly string[] {
  const sent = `purpose = 'invitation' AND data IS NOT NULL AND ${sender} IS NOT NULL`;
  return [
    "ALTER TABLE one_time_tokens ADD COLUMN created_by TEXT REFERENCES users (id)",
    `DELETE FROM one_time_tokens WHERE ${sent} AND ${sender} NOT IN (SELECT id FROM users)`,
    `UPDATE one_time_tokens SET created_by = ${sender} WHERE ${sent}`,
    "CREATE INDEX one_time_tokens_creator ON one_time_tokens (created_by, created_at)",
  ];
}

/**
 * Lists the migrations still to apply.
 *
 * @param appliedIds - The ids already recorded in {@link MIGRATIONS_TABLE}.
 * @returns The pending migrations in order; empty when the schema is current.
 * @throws {Error} When an applied id is unknown, which means the database is newer than this build.
 */
export function pendingMigrations(appliedIds: Iterable<string>): readonly Migration[] {
  const applied = new Set(appliedIds);
  const known = new Set(MIGRATIONS.map((migration) => migration.id));
  for (const id of applied) {
    if (!known.has(id)) {
      throw new Error(`The database has migration ${id}, which this build does not know. Upgrade Symbolon.`);
    }
  }
  return MIGRATIONS.filter((migration) => !applied.has(migration.id));
}
