/**
 * The Content Security Policy of a page. It is the strictest that still renders one: pages load their own scripts
 * and styles only, and anything inline needs a nonce.
 *
 * @param formTargets - URLs a form on the page may end up at besides this instance. Browsers apply `form-action`
 *   to every redirect that follows a form's submission, so a form whose answer redirects to an app, such as the
 *   consent page's, names the app's redirect URI here.
 * @returns The policy.
 */
export function contentSecurityPolicy(formTargets: readonly string[] = []): string {
  const sources = new Set(["'self'"]);
  for (const target of formTargets) {
    const url = new URL(target);
    // An app's URI is checked by the provider, so its origin or scheme cannot break out of the policy.
    sources.add(url.protocol === "https:" || url.protocol === "http:" ? url.origin : url.protocol);
  }
  return `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action ${[...sources].join(" ")}; frame-ancestors 'none'; base-uri 'none'`;
}

// Invariant 5 (docs/specs/invariants.md): every response carries these.
const BASELINE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": contentSecurityPolicy(),
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

// No `includeSubDomains`: it would bind every subdomain of the issuer's host to HTTPS, which is the
// operator's decision, not Symbolon's. Nor is COOP in the baseline: it would break a sign-in
// popup an app opens, and the pages that need it set it themselves. An operator can add either at the proxy.
const HSTS = "max-age=63072000";

/**
 * Returns a copy of a response with the security headers every Symbolon response carries.
 *
 * @param response - The response a route produced. Headers it already set are kept.
 * @param isHttps - Whether the instance is served over HTTPS, which adds HSTS.
 * @returns A new response; the original is not modified.
 */
export function withSecurityHeaders(response: Response, isHttps: boolean): Response {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(BASELINE_HEADERS)) {
    if (!secured.headers.has(name)) {
      secured.headers.set(name, value);
    }
  }
  if (isHttps) {
    secured.headers.set("Strict-Transport-Security", HSTS);
  }
  return secured;
}
