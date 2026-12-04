/**
 * A source `form-action` can name as written (CSP3 `scheme-source` or `host-source`): a scheme, and for a URL with a
 * host, `//`, a host of non-empty dot-separated labels of letters, digits and hyphens, and a port. The URL parser
 * accepts hosts a policy cannot hold, such as an IPv6 literal, which the grammar has no form for, or one with `;` or
 * `,`, which would end the directive or the policy. The same rule as `@codenhub/oidc`'s `form_post` page.
 */
const POLICY_SOURCE = /^[a-z][a-z0-9+.-]*:(?:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d+)?)?$/;

/**
 * The Content Security Policy of a page. It is the strictest that still renders one: pages load their own scripts
 * and styles only, and anything inline needs a nonce.
 *
 * @param formTargets - URLs a form on the page may end up at besides this instance. Browsers apply `form-action`
 *   to every redirect that follows a form's submission, so a form whose answer redirects to an app, such as the
 *   consent page's, names the app's redirect URI here. When a target's origin cannot be written as a source, the
 *   policy leaves `form-action` out: a browser drops such a source and would then block the redirect to the app.
 * @returns The policy.
 */
export function contentSecurityPolicy(formTargets: readonly string[] = []): string {
  const sources = new Set(["'self'"]);
  for (const target of formTargets) {
    const url = new URL(target);
    sources.add(url.protocol === "https:" || url.protocol === "http:" ? url.origin : url.protocol);
  }
  const isWritable = [...sources].every((source) => source === "'self'" || POLICY_SOURCE.test(source));
  const formAction = isWritable ? `form-action ${[...sources].join(" ")}; ` : "";
  return `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; ${formAction}frame-ancestors 'none'; base-uri 'none'`;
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
