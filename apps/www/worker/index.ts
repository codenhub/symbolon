/**
 * The website's Worker (docs/specs/website.md#delivery). Cloudflare serves a request that matches a built file
 * without running this code, so it runs only for a path with no file, such as a mistyped or old link, and Workers
 * Logs records those requests. It hands each one to the static assets, which answer with the 404 page of the
 * path's language.
 */

/** The Worker's bindings: `wrangler.jsonc` declares `ASSETS`, the built site in `dist`. */
export interface Env {
  /** The static assets, with the `404-page` handling `wrangler.jsonc` sets. */
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.ASSETS.fetch(request);
  },
};
