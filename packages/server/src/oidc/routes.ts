import { countTokenFailure, isTokenEndpointLimited } from "../limits";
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

/** The token endpoint, which stops answering a network that sent too many failed requests in the last minute. */
async function provideTokens(context: Context): Promise<Response> {
  if (await isTokenEndpointLimited(context)) {
    return Response.json(
      { error: "invalid_request", error_description: "Too many failed requests. Try again in a minute." },
      { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } },
    );
  }
  const response = await provide(context);
  if (response.status === 400 || response.status === 401) {
    await countTokenFailure(context);
  }
  return response;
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
  { ...route("POST", "/token"), handle: provideTokens },
  route("OPTIONS", "/token"),
  route("GET", "/userinfo"),
  route("POST", "/userinfo"),
  route("OPTIONS", "/userinfo"),
  route("POST", "/revoke"),
  route("OPTIONS", "/revoke"),
];
