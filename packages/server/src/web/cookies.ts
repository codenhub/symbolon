import { pattern, string } from "@codenhub/validation";

/** The session cookie. `__Host-` makes the browser refuse it unless it is `Secure`, host-only and on `/`. */
export const SESSION_COOKIE = "__Host-symbolon";
/** The cookie the CSRF token is bound to, set on the first page a browser gets. */
export const CSRF_COOKIE = "__Host-symbolon-csrf";
/** The cookie of a browser that signed in to an address before, which exempts it from the address's limit. */
export const DEVICE_COOKIE = "__Host-symbolon-device";

// Browsers send at most a few kilobytes of cookies; a longer header is not one of ours to read.
const MAX_COOKIE_HEADER = 8192;
// Every cookie Symbolon sets holds a base64url token.
const cookieValue = string({ min: 16, max: 128 }, pattern(/^[A-Za-z0-9_-]+$/));

/**
 * Reads one of Symbolon's cookies.
 *
 * @param request - The request.
 * @param name - The cookie's name.
 * @returns The value, or `undefined` when the cookie is missing or is not a token Symbolon could have set.
 */
export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("Cookie");
  if (header === null || header.length > MAX_COOKIE_HEADER) {
    return undefined;
  }
  for (const pair of header.split(";")) {
    const separator = pair.indexOf("=");
    if (separator !== -1 && pair.slice(0, separator).trim() === name) {
      // The first one wins, as browsers send the most specific cookie first; a __Host- cookie has no rival.
      const result = cookieValue(pair.slice(separator + 1).trim());
      return result.ok ? result.value : undefined;
    }
  }
  return undefined;
}

/**
 * Reads one of Symbolon's cookies that holds a list of tokens separated by `.`, such as the session cookie.
 *
 * @param request - The request.
 * @param name - The cookie's name.
 * @param max - The most entries read; any after them are ignored.
 * @returns The entries that are tokens Symbolon could have set, in order; empty when the cookie is missing.
 */
export function readCookieList(request: Request, name: string, max: number): string[] {
  const header = request.headers.get("Cookie");
  if (header === null || header.length > MAX_COOKIE_HEADER) {
    return [];
  }
  for (const pair of header.split(";")) {
    const separator = pair.indexOf("=");
    if (separator !== -1 && pair.slice(0, separator).trim() === name) {
      return pair
        .slice(separator + 1)
        .trim()
        .split(".", max)
        .flatMap((entry) => {
          const result = cookieValue(entry);
          return result.ok ? [result.value] : [];
        });
    }
  }
  return [];
}

/**
 * A `Set-Cookie` value for one of Symbolon's cookies: host-only, on every path, `Secure`, `HttpOnly` and
 * `SameSite=Lax` (docs/guidelines/security.md, "Sessions and state changes").
 *
 * @param name - The cookie's name.
 * @param value - Its value, a base64url token or a list of them separated by `.`; empty to delete the cookie.
 * @param maxAge - How long the browser keeps it, in seconds; 0 deletes it.
 * @returns The header value.
 */
export function cookieHeader(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}
