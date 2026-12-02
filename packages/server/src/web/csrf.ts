import type { Signer } from "@symbolon/core";

/** The form field that carries the CSRF token. */
export const CSRF_FIELD = "csrf";

/**
 * The CSRF token a page puts in its forms: an HMAC of the browser's CSRF cookie and of its session, if any.
 * Another site can make the browser send the cookies but cannot read them or the page, so it cannot produce
 * the token. Binding it to the session too means a token stops working once the user signs in or out.
 *
 * @param signer - The CSRF signer, keyed by the master secret.
 * @param cookie - The CSRF cookie's value.
 * @param sessionId - The session's id, when signed in.
 * @returns The token.
 */
export async function csrfToken(signer: Signer, cookie: string, sessionId: string | undefined): Promise<string> {
  return signer.sign(`${cookie}.${sessionId ?? ""}`);
}

/**
 * Whether the request's own headers say it came from another site. Browsers send `Sec-Fetch-Site` and, on a
 * `POST`, `Origin`; neither can be set by a page. This is a second line behind the token, which is checked
 * whatever the headers say: a request without them, such as from an old browser, still needs the token.
 *
 * @param request - The request.
 * @param origin - The issuer's origin.
 * @returns `true` when either header names another origin.
 */
export function isCrossOrigin(request: Request, origin: string): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return true;
  }
  // `null` names no origin: browsers send it for every form POST from a page under `Referrer-Policy:
  // no-referrer`, which Symbolon's pages are. It is read like a missing header, so the token decides.
  const from = request.headers.get("Origin");
  return from !== null && from !== "null" && from !== origin;
}

/**
 * Checks a token a form sent, in constant time.
 *
 * @param signer - The CSRF signer.
 * @param cookie - The CSRF cookie's value.
 * @param sessionId - The session's id, when signed in.
 * @param sent - The token the form carried, if any.
 * @returns Whether it is the token {@link csrfToken} gives for this cookie and session.
 */
export async function checkCsrfToken(
  signer: Signer,
  cookie: string,
  sessionId: string | undefined,
  sent: string | null,
): Promise<boolean> {
  return sent !== null && sent.length <= 128 && signer.verify(`${cookie}.${sessionId ?? ""}`, sent);
}
