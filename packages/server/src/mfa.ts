import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchTotp,
  randomId,
  sha256,
  StoreError,
  type AuditEntry,
  type Store,
} from "@symbolon/core";

import type { Context } from "./web/context";

/** The instance setting that requires a second factor of every user, as `true`. */
export const MFA_REQUIRED_SETTING = "mfa_required";

/** Wrong codes one sign-in may try before its password must be typed again. */
export const MFA_ATTEMPTS_PER_SIGN_IN = 5;
/**
 * Wrong codes a user's sign-ins may try in {@link MFA_FAILURE_WINDOW_SECONDS}, however many times the password is
 * typed: a six-digit code would otherwise fall to someone who knows the password and keeps signing in again.
 */
export const MFA_FAILURES_PER_USER = 10;
/** The window {@link MFA_FAILURES_PER_USER} counts in, in seconds. */
export const MFA_FAILURE_WINDOW_SECONDS = 900;

/**
 * Whether a user must sign in with a second factor: the instance requires it of everyone, or one of their roles
 * requires it of its members.
 *
 * @param store - The store.
 * @param userId - The user.
 * @returns Whether a second factor is required.
 */
export async function isMfaRequired(store: Store, userId: string): Promise<boolean> {
  if ((await store.settings.get(MFA_REQUIRED_SETTING)) === true) {
    return true;
  }
  return (await store.users.rolesOf(userId)).some((role) => role.requiresMfa);
}

/** The context an authenticator's secret is sealed under, so a secret moved to another user does not open. */
function totpContext(userId: string): string {
  return `totp:${userId}`;
}

/**
 * Starts setting up an authenticator: a new secret, sealed for this user, to keep with the browser flow that shows
 * it until a code confirms it. It is not stored for the user, so no other browser or sign-in ever shows it.
 *
 * @param context - The request.
 * @param userId - The user.
 * @returns The sealed secret.
 */
export async function startTotp(context: Context, userId: string): Promise<string> {
  return context.services.box.seal(generateTotpSecret(), totpContext(userId));
}

/**
 * Opens a secret {@link startTotp} sealed, to show it.
 *
 * @param context - The request.
 * @param userId - The user it was sealed for.
 * @param sealed - The sealed secret.
 * @returns The secret, as base32.
 */
export async function openTotp(context: Context, userId: string, sealed: string): Promise<string> {
  return context.services.box.open(sealed, totpContext(userId));
}

/**
 * Adds a user's authenticator once a code from it confirms it, and gives them recovery codes.
 *
 * @param context - The request.
 * @param options - Whose authenticator, its secret as {@link startTotp} sealed it, the code typed, and the entry to
 *   record with the change.
 * @returns The recovery codes, shown once; `wrong` when the code is wrong; `enrolled` when the user has an
 *   authenticator already, such as one another browser added meanwhile.
 */
export async function confirmTotp(
  context: Context,
  options: {
    readonly userId: string;
    readonly sealed: string;
    readonly code: string;
    readonly audit: AuditEntry;
  },
): Promise<readonly string[] | "wrong" | "enrolled"> {
  const { userId, sealed } = options;
  const step = await matchTotp(await openTotp(context, userId, sealed), options.code, context.now, 0);
  if (step === undefined) {
    return "wrong";
  }
  const codes = generateRecoveryCodes();
  try {
    await context.services.store.mfa.enrollTotp(
      { userId, encryptedSecret: sealed, lastStep: step, createdAt: context.now },
      await recoveryHashes(context, userId, codes),
      options.audit,
    );
  } catch (error) {
    if (error instanceof StoreError && error.code === "already_enrolled") {
      return "enrolled";
    }
    throw error;
  }
  return codes;
}

/**
 * Digests a user's recovery codes for storage.
 *
 * @param context - The request.
 * @param userId - The user the codes belong to.
 * @param codes - The codes as shown.
 * @returns Their digests.
 */
export async function recoveryHashes(
  context: Context,
  userId: string,
  codes: readonly string[],
): Promise<readonly string[]> {
  const { recoveryCodes } = context.services;
  const hashes = await Promise.all(codes.map(async (code) => hashRecoveryCode(recoveryCodes, userId, code)));
  return hashes.filter((hash) => hash !== undefined);
}

/**
 * Checks a second factor: a code from the user's authenticator, used once, or one of their recovery codes, which
 * is then spent.
 *
 * @param context - The request.
 * @param userId - The user.
 * @param code - What they typed.
 * @returns How they proved it, as RFC 8176 `amr` values, or `undefined` when it is wrong.
 */
export async function checkSecondFactor(
  context: Context,
  userId: string,
  code: string,
): Promise<readonly string[] | undefined> {
  const { store, box } = context.services;
  const factor = await store.mfa.findTotp(userId);
  if (factor === undefined || !factor.isConfirmed) {
    return undefined;
  }
  const secret = await box.open(factor.encryptedSecret, totpContext(userId));
  const step = await matchTotp(secret, code, context.now, factor.lastStep);
  if (step !== undefined) {
    // Atomic: two requests with the same code cannot both pass.
    return (await store.mfa.useTotpStep(userId, step)) ? ["pwd", "otp", "mfa"] : undefined;
  }
  const hash = await hashRecoveryCode(context.services.recoveryCodes, userId, code);
  if (hash === undefined) {
    return undefined;
  }
  const used = await store.mfa.useRecoveryCode(userId, hash, {
    id: randomId(),
    at: context.now,
    action: "user.recovery_code_used",
    actor: { type: "user", id: userId },
    targetType: "user",
    targetId: userId,
    ip: context.ip,
  });
  return used ? ["pwd", "mfa"] : undefined;
}

/**
 * Whether a user's sign-ins have tried too many wrong codes lately.
 *
 * @param context - The request.
 * @param userId - The user.
 * @returns Whether to refuse another try for now.
 */
export async function isMfaLocked(context: Context, userId: string): Promise<boolean> {
  const count = await context.services.store.rateLimits.peek(await userFailuresKey(userId), context.now);
  return count >= MFA_FAILURES_PER_USER;
}

/** A code check that holds its place in the sign-in's and the user's counters until its answer is known. */
export interface CodeAttempt {
  /**
   * Keeps the attempt counted and records the wrong code.
   *
   * @returns Whether the sign-in may try again.
   */
  failed(): Promise<boolean>;
  /** Takes the attempt back from the user's counter. */
  succeeded(): Promise<void>;
}

/**
 * Counts a code attempt against a sign-in and its user before the code is checked, so codes sent at once cannot
 * all pass a count none of them has made yet.
 *
 * @param context - The request.
 * @param userId - The user.
 * @param signInId - The sign-in flow's id.
 * @returns The attempt to settle once the code is checked, or `undefined` when the sign-in or the user has tried
 *   too many wrong codes. A refused attempt is taken back from the counters it was within.
 */
export async function beginCodeAttempt(
  context: Context,
  userId: string,
  signInId: string,
): Promise<CodeAttempt | undefined> {
  const { store } = context.services;
  const signInKey = `mfa_sign_in:${await sha256(signInId)}`;
  const userKey = await userFailuresKey(userId);
  const [forSignIn, forUser] = await Promise.all([
    store.rateLimits.hit(signInKey, MFA_FAILURE_WINDOW_SECONDS, context.now),
    store.rateLimits.hit(userKey, MFA_FAILURE_WINDOW_SECONDS, context.now),
  ]);
  const isSignInOver = forSignIn.count > MFA_ATTEMPTS_PER_SIGN_IN;
  const isUserOver = forUser.count > MFA_FAILURES_PER_USER;
  if (isSignInOver || isUserOver) {
    await Promise.all([
      isSignInOver ? undefined : store.rateLimits.release(signInKey, forSignIn.resetAt),
      isUserOver ? undefined : store.rateLimits.release(userKey, forUser.resetAt),
    ]);
    return undefined;
  }
  return {
    async failed() {
      await store.audit.record({
        id: randomId(),
        at: context.now,
        action: "user.mfa_failed",
        actor: { type: "anonymous" },
        targetType: "user",
        targetId: userId,
        ip: context.ip,
      });
      return forSignIn.count < MFA_ATTEMPTS_PER_SIGN_IN && forUser.count < MFA_FAILURES_PER_USER;
    },
    async succeeded() {
      await store.rateLimits.release(userKey, forUser.resetAt);
    },
  };
}

async function userFailuresKey(userId: string): Promise<string> {
  return `mfa_user:${await sha256(userId)}`;
}
