import { randomId, sha256 } from "@symbolon/core";

import { isKnownBrowser } from "./devices";
import type { Context } from "./web/context";

/*
 * Brute-force and abuse limits, counted in the store's fixed windows so every instance sharing a database counts
 * together. A counter's key is a digest: the store never holds an address, an IP or an account id in the clear.
 */

interface Limit {
  /** Names the counter in its key and in the audit entry that records it was reached. */
  readonly name: string;
  readonly max: number;
  /** In seconds. */
  readonly window: number;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;

// Wrong passwords for one address from one network: a person mistyping, or one attacker.
const SIGN_IN_PAIR: Limit = { name: "sign_in_pair", max: 10, window: 15 * MINUTE };
// Wrong passwords from one network, across addresses: one attacker trying many accounts.
const SIGN_IN_NETWORK: Limit = { name: "sign_in_network", max: 50, window: 15 * MINUTE };
// Wrong passwords for one address from anywhere: an attack spread over many networks. Set high, so locking a
// person out costs an attacker 100 attempts an hour, and lasts only that hour. A browser that signed in to the
// address before is exempt, so the owner's own browsers are not locked out at all.
const SIGN_IN_ADDRESS: Limit = { name: "sign_in_address", max: 100, window: HOUR };
const MAIL_ADDRESS: Limit = { name: "mail_address", max: 3, window: HOUR };
const MAIL_NETWORK: Limit = { name: "mail_network", max: 20, window: HOUR };
const INVITATIONS_BY_USER: Limit = { name: "invitations_by_user", max: 10, window: 24 * HOUR };
const INVITATIONS_BY_ADMIN: Limit = { name: "invitations_by_admin", max: 100, window: 24 * HOUR };
const TOKEN_FAILURES: Limit = { name: "token_failures", max: 60, window: MINUTE };

// Failures before an answer is delayed, and the longest delay, in milliseconds.
const UNDELAYED_FAILURES = 3;
const MAX_DELAY_MS = 8000;

/**
 * The network a client's address stands for: an IPv4 address itself, and an IPv6 address's /64, which one
 * subscriber usually holds whole. `undefined` when the address is unknown.
 */
export function clientNetwork(ip: string | undefined): string | undefined {
  if (ip === undefined || ip === "") {
    return undefined;
  }
  if (!ip.includes(":")) {
    return ip;
  }
  const address = ip.toLowerCase().split("%")[0] ?? "";
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (mapped?.[1] !== undefined) {
    return mapped[1];
  }
  const halves = address.split("::");
  if (halves.length > 2) {
    return ip;
  }
  const groupsOf = (half: string | undefined): string[] => (half === undefined || half === "" ? [] : half.split(":"));
  const head = groupsOf(halves[0]);
  const tail = groupsOf(halves[1]);
  const zeros = halves.length === 2 ? Array.from({ length: 8 - head.length - tail.length }, () => "0") : [];
  const prefix = [...head, ...zeros, ...tail].slice(0, 4);
  if (prefix.length < 4 || !prefix.every((group) => /^[0-9a-f]{1,4}$/.test(group))) {
    return ip;
  }
  return `${prefix.map((group) => Number.parseInt(group, 16).toString(16)).join(":")}::/64`;
}

async function keyOf(limit: Limit, ...parts: readonly string[]): Promise<string> {
  return `${limit.name}:${await sha256(parts.join("\n"))}`;
}

async function isAtLimit(context: Context, limit: Limit, ...parts: readonly string[]): Promise<boolean> {
  return (await context.services.store.rateLimits.peek(await keyOf(limit, ...parts), context.now)) >= limit.max;
}

/** Counts one attempt, and records in the audit log, once a window, when the count reaches `reachedAt`. */
async function count(context: Context, limit: Limit, parts: readonly string[], reachedAt: number): Promise<number> {
  const { store } = context.services;
  const { count: counted } = await store.rateLimits.hit(await keyOf(limit, ...parts), limit.window, context.now);
  if (counted === reachedAt) {
    await store.audit.record({
      id: randomId(),
      at: context.now,
      action: "rate_limit.reached",
      actor: context.signedIn === undefined ? { type: "anonymous" } : { type: "user", id: context.signedIn.user.id },
      ip: context.ip,
      details: { limit: limit.name },
    });
  }
  return counted;
}

/**
 * The counters a password for this address from this client counts against, the per-pair one first. A browser
 * that signed in to the address before is not counted per address, unless its network is unknown and that counter
 * is the only one.
 */
async function signInCounters(context: Context, email: string): Promise<readonly [Limit, readonly string[]][]> {
  const network = clientNetwork(context.ip);
  const address = email.toLowerCase();
  if (network === undefined) {
    return [[SIGN_IN_ADDRESS, [address]]];
  }
  const counters: [Limit, readonly string[]][] = [
    [SIGN_IN_PAIR, [network, address]],
    [SIGN_IN_NETWORK, [network]],
  ];
  if (!(await isKnownBrowser(context, email))) {
    counters.push([SIGN_IN_ADDRESS, [address]]);
  }
  return counters;
}

/**
 * Whether a password may be tried for this address from this client now. The same for an address with no
 * account, so the answer says nothing about which accounts exist (invariant 3).
 */
export async function maySignIn(context: Context, email: string): Promise<boolean> {
  const reached = await Promise.all(
    (await signInCounters(context, email)).map(([limit, parts]) => isAtLimit(context, limit, ...parts)),
  );
  return !reached.includes(true);
}

/**
 * Counts a wrong password for an address, then waits before the answer: from the fourth failure from the same
 * client, one second, doubling up to eight. The wait is time, not CPU, on every runtime.
 */
export async function countSignInFailure(context: Context, email: string): Promise<void> {
  const counts = await Promise.all(
    (await signInCounters(context, email)).map(([limit, parts]) => count(context, limit, parts, limit.max)),
  );
  const failures = counts[0] ?? 0;
  if (failures > UNDELAYED_FAILURES) {
    const delay = Math.min(1000 * 2 ** (failures - UNDELAYED_FAILURES - 1), MAX_DELAY_MS);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

/** Forgets the wrong passwords a client typed for an address, once it typed the right one. */
export async function forgetSignInFailures(context: Context, email: string): Promise<void> {
  const [pair] = await signInCounters(context, email);
  if (pair !== undefined && pair[0] === SIGN_IN_PAIR) {
    await context.services.store.rateLimits.reset(await keyOf(pair[0], ...pair[1]));
  }
}

/**
 * Counts an email a request asks to send to an address, such as a reset or sign-up link, against the address and
 * the client's network.
 *
 * @returns Whether to send it. A refused send must look the same to the client as a sent one (invariant 3).
 */
export async function mayMailAddress(context: Context, email: string): Promise<boolean> {
  const network = clientNetwork(context.ip);
  const counters: [Limit, readonly string[]][] = [[MAIL_ADDRESS, [email.toLowerCase()]]];
  if (network !== undefined) {
    counters.push([MAIL_NETWORK, [network]]);
  }
  const counts = await Promise.all(counters.map(([limit, parts]) => count(context, limit, parts, limit.max + 1)));
  return counts.every((counted, index) => counted <= (counters[index]?.[0].max ?? 0));
}

/**
 * Counts an invitation a signed-in user sends: a day allows 10, or 100 for an admin.
 *
 * @param isAdmin - Whether the user invites from the dashboard, with `users:write`.
 * @returns Whether to send it.
 */
export async function mayInvite(context: Context, userId: string, isAdmin: boolean): Promise<boolean> {
  const limit = isAdmin ? INVITATIONS_BY_ADMIN : INVITATIONS_BY_USER;
  return (await count(context, limit, [userId], limit.max + 1)) <= limit.max;
}

/** Whether the client has sent too many failed token requests lately to be answered now. */
export async function isTokenEndpointLimited(context: Context): Promise<boolean> {
  const network = clientNetwork(context.ip);
  return network !== undefined && (await isAtLimit(context, TOKEN_FAILURES, network));
}

/** Counts a failed token request against the client's network. */
export async function countTokenFailure(context: Context): Promise<void> {
  const network = clientNetwork(context.ip);
  if (network !== undefined) {
    await count(context, TOKEN_FAILURES, [network], TOKEN_FAILURES.max);
  }
}
