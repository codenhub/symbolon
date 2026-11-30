import type { AppRoute, Context } from "../web/context";
import { CLIENT_IPS } from "./provider";

/** Hands a request to the provider, which answers the endpoints it owns. */
async function provide(context: Context): Promise<Response> {
  if (context.ip !== undefined) {
    CLIENT_IPS.set(context.request, context.ip);
  }
  const provider = await context.services.provider();
  const response = await provider.handle(context.request);
  return response ?? new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

const route = (method: AppRoute["method"], path: string): AppRoute => ({
  method,
  path,
  access: "client",
  handle: provide,
});

/**
 * The OAuth and OpenID endpoints `@codenhub/oidc` answers, at the paths its discovery document names. Apps call
 * them from their servers, and browsers from other origins with CORS, so every `OPTIONS` preflight is routed too.
 */
export const protocolRoutes: readonly AppRoute[] = [
  route("GET", "/.well-known/openid-configuration"),
  route("OPTIONS", "/.well-known/openid-configuration"),
  route("GET", "/jwks"),
  route("OPTIONS", "/jwks"),
  route("POST", "/token"),
  route("OPTIONS", "/token"),
  route("GET", "/userinfo"),
  route("POST", "/userinfo"),
  route("OPTIONS", "/userinfo"),
  route("POST", "/revoke"),
  route("OPTIONS", "/revoke"),
];
