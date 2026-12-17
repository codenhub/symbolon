/**
 * The website's Worker (docs/specs/website.md#delivery). Cloudflare serves a request that matches a built file
 * without running this code, so it runs only for a path with no file, such as a mistyped or old link. It hands each
 * one to the static assets, which answer with the 404 page of the path's language, and logs one line for it.
 */

/** The Worker's bindings: `wrangler.jsonc` declares `ASSETS`, the built site in `dist`. */
export interface Env {
  /** The static assets, with the `404-page` handling `wrangler.jsonc` sets. */
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const response = await env.ASSETS.fetch(request);
    // The method, path and status only. The query string stays out: a client that sends an authorization response
    // to a mistyped redirect URI on this domain puts a code there, and a code never goes in a log (invariant 2).
    // Workers Logs' own per-request entries, which keep the whole URL, are off in `wrangler.jsonc`.
    console.log(
      JSON.stringify({ method: request.method, path: new URL(request.url).pathname, status: response.status }),
    );
    return response;
  },
};
