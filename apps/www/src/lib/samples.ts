// The code samples on the page, taken from the operator and integration guides (docs/guides/), which own them:
// a change there changes them here. samples.test.ts checks that each shell command is still in the guide.
import type { SiteMessages } from "../i18n/en";

/** Starting the Docker image, as the operator guide's quick start does. */
export function dockerSample(messages: SiteMessages): string {
  return [
    `# ${messages.run.secretComment}`,
    "export SYMBOLON_SECRET=...",
    "",
    "docker run -d --name symbolon -p 127.0.0.1:3000:3000 \\",
    "  -e SYMBOLON_ISSUER=https://id.example.com \\",
    "  -e SYMBOLON_SECRET \\",
    "  -e SYMBOLON_TRUSTED_PROXIES=1 \\",
    "  -v symbolon-data:/data \\",
    "  ghcr.io/codenhub/symbolon:0.1",
  ].join("\n");
}

/** Deploying the Worker from a checkout, as the operator guide does. */
export function workersSample(messages: SiteMessages): string {
  return [
    "pnpm install",
    "pnpm --filter @symbolon/workers exec wrangler d1 create symbolon",
    `# ${messages.run.workers.configComment}`,
    "pnpm --filter @symbolon/workers exec wrangler secret put SYMBOLON_SECRET",
    "pnpm --filter @symbolon/workers run deploy",
  ].join("\n");
}

/** Signing a user in from a server app with `@codenhub/oidc`, shortened from the integration guide. */
export const CLIENT_SAMPLE = `import { createClient, discover } from "@codenhub/oidc/client";

const discovered = await discover("https://id.example.com");
const client = createClient({
  metadata: discovered.value,
  clientId,
  redirectUri: "https://app.example.com/callback",
  auth: { method: "client_secret_basic", secret: clientSecret },
});

// Send the browser to \`url\`, and keep \`pending\` in the session.
const { url, pending } = await client.authorize({
  scope: ["openid", "profile", "email"],
});

// At the redirect URI: checks state, the code exchange and the ID token.
const signedIn = await client.callback(request.url, pending);`;

/** The endpoints discovery lists. */
export const ENDPOINTS = [
  "/.well-known/openid-configuration",
  "/authorize",
  "/token",
  "/userinfo",
  "/jwks",
  "/revoke",
  "/logout",
] as const;
