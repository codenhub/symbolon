import type { Session, Store } from "@symbolon/core";

import { SESSION_SETTING, type SignedIn } from "./sessions";
import type { Context } from "./web/context";
import { cookieHeader, readCookieList, SESSION_COOKIE } from "./web/cookies";

/*
 * Several accounts in one browser (docs/architecture.md, "Several accounts"). The session cookie holds the token of
 * every account signed in, in the order they signed in. A page acts as one of them, named by its position in the
 * path: `/u/1/` for the second, none for the first. The position, not a "current account" kept anywhere, picks it,
 * so two tabs can act as two accounts, and a form stays bound to the session it was made for by its CSRF token.
 */

/** The most accounts a browser can hold, whatever the instance's limit: 20 tokens stay well under 4 KB. */
export const MAX_ACCOUNTS = 20;
/** The instance's limit until an admin sets one. */
export const DEFAULT_ACCOUNT_LIMIT = 10;

/** An account signed in in this browser: its session, its user, and the cookie's token for it. */
export interface Account extends SignedIn {
  /** The session's token, the only copy outside the browser: never shown, logged or sent anywhere else. */
  readonly token: string;
}

/**
 * How many accounts a browser may hold on this instance, as an admin set it on the settings page.
 *
 * @param store - The store.
 * @returns From 1 to {@link MAX_ACCOUNTS}; {@link DEFAULT_ACCOUNT_LIMIT} until set.
 */
export async function accountLimit(store: Store): Promise<number> {
  const stored = await store.settings.get(SESSION_SETTING);
  if (typeof stored === "object" && stored !== null && "accountLimit" in stored) {
    const { accountLimit: limit } = stored;
    if (typeof limit === "number" && Number.isInteger(limit) && limit >= 1 && limit <= MAX_ACCOUNTS) {
      return limit;
    }
  }
  return DEFAULT_ACCOUNT_LIMIT;
}

/**
 * The session tokens a request's cookie holds, in order, at most {@link MAX_ACCOUNTS}, without repeats.
 *
 * @param request - The request.
 * @returns The tokens; empty without the cookie.
 */
export function sessionTokens(request: Request): string[] {
  return [...new Set(readCookieList(request, SESSION_COOKIE, MAX_ACCOUNTS))];
}

/**
 * The `Set-Cookie` value that leaves a browser with these accounts: kept until the last of their sessions ends, or
 * deleted when none is left.
 *
 * @param context - The request.
 * @param accounts - The tokens and the sessions they belong to, in order.
 */
export function setAccounts(
  context: Context,
  accounts: readonly { readonly token: string; readonly session: Pick<Session, "expiresAt"> }[],
): void {
  const expiresAt = Math.max(context.now, ...accounts.map(({ session }) => session.expiresAt));
  context.cookies.push(
    accounts.length === 0
      ? cookieHeader(SESSION_COOKIE, "", 0)
      : cookieHeader(SESSION_COOKIE, accounts.map(({ token }) => token).join("."), expiresAt - context.now),
  );
}

/**
 * Has the browser forget some of its accounts and keep the others in their order. The sessions themselves are
 * ended by the caller.
 *
 * @param context - The request.
 * @param sessionIds - The sessions to forget.
 */
export function forgetAccounts(context: Context, sessionIds: readonly string[]): void {
  setAccounts(
    context,
    context.accounts.filter(({ session }) => !sessionIds.includes(session.id)),
  );
}

// `/u/<n>` then the page's own path. 0 is the first account, which needs no prefix but may have one.
const PREFIX = /^\/u\/(0|[1-9]\d?)(?=\/|$)/;

/**
 * Splits the account position off a path.
 *
 * @param pathname - The request's path, not decoded.
 * @returns The position, 0 without a prefix, and the page's own path; `undefined` past {@link MAX_ACCOUNTS}.
 */
export function splitAccountPath(pathname: string): { readonly position: number; readonly path: string } | undefined {
  const match = PREFIX.exec(pathname);
  if (match === null) {
    return pathname.startsWith("/u/") ? undefined : { position: 0, path: pathname };
  }
  const position = Number(match[1]);
  if (position >= MAX_ACCOUNTS) {
    return undefined;
  }
  return { position, path: pathname.slice(match[0].length) || "/" };
}

/**
 * A local path as the account at a position: what a page links to when it means a given account, whichever one
 * the page itself acts as, such as the switcher's entries. The response leaves the first account's unprefixed.
 *
 * @param position - The account's position in the cookie.
 * @param path - A local path, such as `/account?tab=security`.
 * @returns The path under `/u/<position>`.
 */
export function accountPath(position: number, path: string): string {
  return `/u/${position}${path === "/" ? "/" : path}`;
}

// The URLs a page gives the browser: links, form actions, and the path a result page puts in the address bar.
const LOCAL_URL = /(\s(?:href|action|formaction|data-replace-url)=")(\/(?!\/)[^"]*)"/g;

/**
 * Keeps a response in the account its request acted as: every local URL of a page, and a redirect's `Location`,
 * that names a page acting as an account gets the request's prefix. A URL already under `/u/<n>` names its account
 * itself and is left, except `/u/0`, which loses its prefix, as the first account's pages have none.
 *
 * @param response - The handler's response.
 * @param position - The position the request acted as.
 * @param isAccountRoute - Whether a path, without its query, is of a page that acts as an account. The protocol's
 *   own URLs and the pages of an app's sign-in act as the account the flow chose, and stay as they are.
 * @returns The response, or a copy with its URLs changed.
 */
export async function keepAccount(
  response: Response,
  position: number,
  isAccountRoute: (path: string) => boolean,
): Promise<Response> {
  const local = (url: string): string => {
    const bare = url.split(/[?#]/, 1)[0] ?? url;
    const split = splitAccountPath(bare);
    if (bare.startsWith("/u/") && split !== undefined) {
      return split.position === 0 ? `${split.path}${url.slice(bare.length)}` : url;
    }
    return position !== 0 && isAccountRoute(bare) ? accountPath(position, url) : url;
  };
  const location = response.headers.get("Location");
  if (location !== null && location.startsWith("/") && !location.startsWith("//")) {
    const answer = new Response(response.body, response);
    answer.headers.set("Location", local(location));
    return answer;
  }
  const isHtml = response.headers.get("Content-Type")?.startsWith("text/html") === true;
  if (!isHtml || response.body === null) {
    return response;
  }
  const text = await response.text();
  const changed = text.replace(LOCAL_URL, (_match, attribute: string, url: string) => `${attribute}${local(url)}"`);
  const answer = new Response(changed, response);
  answer.headers.delete("Content-Length");
  return answer;
}
