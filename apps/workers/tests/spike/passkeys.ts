import { createRelyingParty, createUserHandle, type CredentialRecord, type RelyingParty } from "@codenhub/webauthn";
import { createAuthenticator, type Authenticator } from "@codenhub/webauthn/testing";

/*
 * SPIKE, not for main: the passkey flows scope.md ("Passkeys") describes, written against the public API of a
 * locally packed @codenhub/webauthn, with credential records kept in SQL the way Symbolon's store would. It runs
 * unchanged on Node.js (node:sqlite) and in workerd (D1), so the record's stored form is proven on both.
 */

export interface SpikeDb {
  run(sql: string, ...params: unknown[]): Promise<void>;
  first<T>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T>(sql: string, ...params: unknown[]): Promise<T[]>;
}

export interface Step {
  readonly name: string;
  readonly ok: boolean;
  readonly detail?: string;
}

const ISSUER = "https://id.example.com";

const SCHEMA = [
  `CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    webauthn_user_handle TEXT UNIQUE
  )`,
  `CREATE TABLE passkeys (
    credential_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id),
    record TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    last_used_at BIGINT
  )`,
  "CREATE INDEX passkeys_user ON passkeys (user_id)",
];

type Row = { credential_id: string; user_id: string; record: string };

// What crosses the network: the browser's JSON, parsed by the server.
function overTheWire(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

async function errorName(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.name : "non-Error";
  }
}

async function handleFor(db: SpikeDb, userId: string): Promise<string> {
  const user = await db.first<{ webauthn_user_handle: string | null }>(
    "SELECT webauthn_user_handle FROM users WHERE id = ?",
    userId,
  );
  if (user?.webauthn_user_handle) {
    return user.webauthn_user_handle;
  }
  const handle = createUserHandle();
  await db.run("UPDATE users SET webauthn_user_handle = ? WHERE id = ?", handle, userId);
  return handle;
}

async function recordsOf(db: SpikeDb, userId: string): Promise<CredentialRecord[]> {
  const rows = await db.all<Row>("SELECT record FROM passkeys WHERE user_id = ? ORDER BY created_at", userId);
  return rows.map((row) => JSON.parse(row.record) as CredentialRecord);
}

/** The account page's "Add a passkey". */
async function enroll(rp: RelyingParty, db: SpikeDb, userId: string, device: Authenticator, name: string) {
  const handle = await handleFor(db, userId);
  const email = (await db.first<{ email: string }>("SELECT email FROM users WHERE id = ?", userId))?.email ?? "";
  const { options, challenge } = rp.registrationOptions({
    user: { id: handle, name: email, displayName: email },
    exclude: await recordsOf(db, userId),
  });
  const response = await device.register(overTheWire(options) as never);
  const result = await rp.verifyRegistration(overTheWire(response), { challenge, userHandle: handle });
  if (!result.ok) {
    return result;
  }
  await db.run(
    "INSERT INTO passkeys (credential_id, user_id, record, name, created_at) VALUES (?, ?, ?, ?, ?)",
    result.value.credential.id,
    userId,
    JSON.stringify(result.value.credential),
    name,
    Date.now(),
  );
  return result;
}

/**
 * A sign-in. `userId` undefined is the login page's "Sign in with a passkey" (discoverable); otherwise it is the
 * second step after a password, with the account's passkeys in the allow list.
 */
async function signIn(rp: RelyingParty, db: SpikeDb, device: Authenticator, userId?: string) {
  const handle = userId === undefined ? null : await handleFor(db, userId);
  const allow = userId === undefined ? undefined : await recordsOf(db, userId);
  const { options, challenge } = rp.authenticationOptions(allow === undefined ? undefined : { allow });
  const body = overTheWire(await device.signIn(overTheWire(options) as never));

  const claimed = rp.readAuthentication(body);
  if (!claimed.ok) {
    return { ok: false as const, why: claimed.error.issues.map((i) => i.code).join(",") };
  }
  const row = await db.first<Row>("SELECT * FROM passkeys WHERE credential_id = ?", claimed.value.credentialId);
  if (row === undefined) {
    return { ok: false as const, why: "unknown_credential" };
  }
  // A second step must use one of the account's own passkeys.
  if (userId !== undefined && row.user_id !== userId) {
    return { ok: false as const, why: "other_account" };
  }

  const result = await rp.verifyAuthentication(body, {
    challenge,
    credential: JSON.parse(row.record) as CredentialRecord,
    userHandle: handle,
  });
  if (!result.ok) {
    return { ok: false as const, why: result.error.issues.map((i) => i.code).join(",") };
  }

  await db.run(
    "UPDATE passkeys SET record = ?, last_used_at = ? WHERE credential_id = ?",
    JSON.stringify(result.value.credential),
    Date.now(),
    row.credential_id,
  );
  // The account comes from the stored row, never from the response.
  const owner = await db.first<{ id: string }>(
    "SELECT id FROM users WHERE webauthn_user_handle = ?",
    result.value.credential.userHandle,
  );
  const amr = result.value.userVerified ? ["pop", "user", "mfa"] : ["pop"];
  return { ok: true as const, userId: owner?.id, rowUser: row.user_id, amr, record: result.value.credential };
}

export async function runSpike(db: SpikeDb): Promise<Step[]> {
  const steps: Step[] = [];
  const check = (name: string, ok: boolean, detail?: unknown) =>
    steps.push({ name, ok, ...(detail === undefined ? {} : { detail: String(detail) }) });

  for (const sql of SCHEMA) {
    // oxlint-disable-next-line no-await-in-loop -- one statement after another: the index needs its table.
    await db.run(sql);
  }
  await db.run("INSERT INTO users (id, email) VALUES ('u1', 'ada@example.com'), ('u2', 'bob@example.com')");

  const rp = createRelyingParty({ id: new URL(ISSUER).hostname, name: "Symbolon", origins: [ISSUER] });
  const phone = createAuthenticator({ origin: ISSUER });
  const laptop = createAuthenticator({ origin: ISSUER, synced: false, algorithms: ["ES256"] });
  const windows = createAuthenticator({ origin: ISSUER, synced: false, algorithms: ["RS256"] });
  const bobsPhone = createAuthenticator({ origin: ISSUER });

  // Enrollment.
  const first = await enroll(rp, db, "u1", phone, "Phone");
  check(
    "enroll a synced passkey",
    first.ok && first.value.discoverable === true,
    !first.ok && first.error.issues[0]?.code,
  );
  const second = await enroll(rp, db, "u1", laptop, "Laptop");
  check("enroll a second, device-bound ES256 passkey", second.ok);
  const third = await enroll(rp, db, "u1", windows, "Windows Hello");
  check("enroll an RS256 passkey (Windows Hello)", third.ok);
  check(
    "re-enrolling the same device is excluded",
    (await errorName(enroll(rp, db, "u1", phone, "Again"))) === "InvalidStateError",
  );
  const bob = await enroll(rp, db, "u2", bobsPhone, "Phone");
  check("a second account enrolls its own passkey", bob.ok);

  // The stored format.
  const stored = await db.first<Row>("SELECT record FROM passkeys WHERE name = 'Phone' AND user_id = 'u1'");
  const parsed = stored === undefined ? undefined : (JSON.parse(stored.record) as CredentialRecord);
  check(
    "the record round-trips through SQL unchanged",
    first.ok && JSON.stringify(parsed) === JSON.stringify(first.value.credential),
  );
  check(
    "the record is plain JSON with the documented fields",
    parsed !== undefined &&
      Object.keys(parsed).sort().join() ===
        "aaguid,algorithm,attestationFormat,backupEligible,backupState,id,publicKey,signCount,transports,userHandle,uvInitialized",
    parsed && Object.keys(parsed).sort().join(),
  );

  // Signing in.
  const discoverable = await signIn(rp, db, phone);
  check(
    "login page: a discoverable sign-in names the account",
    discoverable.ok && discoverable.userId === "u1" && discoverable.rowUser === "u1",
    !discoverable.ok && discoverable.why,
  );
  check(
    "a verified passkey sign-in counts as both factors",
    discoverable.ok && discoverable.amr.join(" ") === "pop user mfa",
  );
  const secondStep = await signIn(rp, db, laptop, "u1");
  check(
    "second step after a password, with the allow list",
    secondStep.ok && secondStep.userId === "u1",
    !secondStep.ok && secondStep.why,
  );
  const rsa = await signIn(rp, db, windows, "u1");
  check("RS256 sign-in", rsa.ok, !rsa.ok && rsa.why);
  // The browser offers only the allow list, so another account's passkey never answers.
  check(
    "another account's passkey cannot be the second step",
    (await errorName(signIn(rp, db, bobsPhone, "u1"))) === "NotAllowedError",
  );
  const bobIn = await signIn(rp, db, bobsPhone);
  check("discoverable sign-ins keep accounts apart", bobIn.ok && bobIn.userId === "u2", !bobIn.ok && bobIn.why);

  // A security key with a counter, as a second factor only.
  const key = createAuthenticator({ origin: ISSUER, synced: false, counter: true, discoverable: false });
  const keyEnroll = await enroll(rp, db, "u1", key, "Security key");
  check(
    "non-discoverable security key: what registration does with residentKey required",
    true,
    keyEnroll.ok
      ? `accepted, discoverable=${String(keyEnroll.value.discoverable)}`
      : `refused: ${keyEnroll.error.issues[0]?.code}`,
  );
  if (keyEnroll.ok) {
    const keyIn = await signIn(rp, db, key, "u1");
    check("security key as second step, counter moves", keyIn.ok && keyIn.record.signCount > 0, !keyIn.ok && keyIn.why);
    check(
      "security key cannot sign in from the login page",
      (await errorName(signIn(rp, db, key))) === "NotAllowedError",
    );
    const id = keyEnroll.value.credential.id;
    const row = await db.first<Row>("SELECT record FROM passkeys WHERE credential_id = ?", id);
    const bumped = { ...(JSON.parse(row?.record ?? "{}") as CredentialRecord), signCount: 1000 };
    await db.run("UPDATE passkeys SET record = ? WHERE credential_id = ?", JSON.stringify(bumped), id);
    const cloned = await signIn(rp, db, key, "u1");
    check(
      "a counter that goes back is refused (copied key)",
      !cloned.ok && cloned.why === "counter_regressed",
      cloned.ok || cloned.why,
    );
  }

  // Synced passkeys keep the counter at zero and still sign in again.
  const again = await signIn(rp, db, phone);
  check("synced passkey signs in again at counter 0", again.ok && again.record.signCount === 0, !again.ok && again.why);

  // Removing.
  if (first.ok) {
    await db.run("DELETE FROM passkeys WHERE credential_id = ?", first.value.credential.id);
  }
  const removed = await signIn(rp, db, phone);
  check(
    "a removed passkey is refused at the lookup",
    !removed.ok && removed.why === "unknown_credential",
    removed.ok || removed.why,
  );

  // A tampered record fails loudly rather than skipping a check.
  const tampered = await db.first<Row>("SELECT credential_id, record FROM passkeys WHERE name = 'Laptop'");
  if (tampered !== undefined) {
    const bad = { ...(JSON.parse(tampered.record) as Record<string, unknown>), signCount: "0" };
    await db.run("UPDATE passkeys SET record = ? WHERE credential_id = ?", JSON.stringify(bad), tampered.credential_id);
    check(
      "a record with a wrong field type throws a TypeError",
      (await errorName(signIn(rp, db, laptop, "u1"))) === "TypeError",
    );
  }

  return steps;
}
