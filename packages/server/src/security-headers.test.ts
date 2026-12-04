import { describe, expect, it } from "vitest";

import { contentSecurityPolicy } from "./security-headers";

const formAction = (policy: string): string | undefined =>
  policy
    .split("; ")
    .find((directive) => directive.startsWith("form-action"))
    ?.slice("form-action ".length);

describe("contentSecurityPolicy", () => {
  it("shouldAllowOnlyTheInstanceWithoutFormTargets", () => {
    expect(formAction(contentSecurityPolicy())).toBe("'self'");
  });

  it.each([
    ["https://notes.example/callback", "'self' https://notes.example"],
    ["https://Notes.EXAMPLE/cb", "'self' https://notes.example"],
    ["http://localhost:3000/a/b?x=1#f", "'self' http://localhost:3000"],
    ["http://127.0.0.1:8080/cb", "'self' http://127.0.0.1:8080"],
    ["https://bücher.example/cb", "'self' https://xn--bcher-kva.example"],
    ["myapp://Host/cb", "'self' myapp:"],
    ["com.example.app:/callback", "'self' com.example.app:"],
  ])("shouldAddTheOriginOrSchemeOf %s", (target, sources) => {
    expect(formAction(contentSecurityPolicy([target]))).toBe(sources);
  });

  // Each host is one the URL parser accepts but a CSP host-source cannot hold: a browser drops the source and then
  // blocks the redirect that follows the form, and `;` or `,` would end the directive or the policy.
  it.each([
    "http://[::1]:8080/cb",
    "https://[2001:db8::1]/cb",
    "http://a_b.example/cb",
    "http://a;b.example/cb",
    "http://a%3Bb.example/cb",
    "http://a,b.example/cb",
    "http://a'b.example/cb",
    'http://a"b.example/cb',
    "http://a*b.example/cb",
    "http://a=b.example/cb",
    "http://a~b.example/cb",
    "http://a..b/cb",
    "http://example.com./cb",
  ])("shouldLeaveFormActionOutFor %s", (target) => {
    const policy = contentSecurityPolicy(["https://notes.example/cb", target]);

    expect(formAction(policy)).toBeUndefined();
    expect(policy).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
  });
});
