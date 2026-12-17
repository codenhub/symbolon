---
status: IMPLEMENTED
last_updated: 2026-12-17
scope: The public website in apps/www, its pages, languages, claims, screenshots, delivery and security headers.
---

# Website

The public website presents Symbolon to the people who choose an identity provider: someone who runs apps for an organization, and the developer who connects them. It says what Symbolon is for, shows the product as it is, and sends readers to the repository and the guides. It lives in `apps/www` (`@symbolon/www`).

## Pages

| Path      | Page                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `/`       | The home page, in English.                                               |
| `/pt-BR/` | The home page, in Portuguese.                                            |
| any other | The 404 page of the path's language: `/pt-BR/…` gets the Portuguese one. |

- **Languages.** English, the default, at the root, and Brazilian Portuguese under `/pt-BR/`, the two languages the product ships. A language select in the footer opens the other language's page as far down as the visitor was, and every page lists both languages as `hreflang` alternates. Nothing redirects by `Accept-Language`: a link always opens the page it names, and the pages stay plain static files. Every language has every text the English one has, which a test checks.
- **Theme.** The light or the dark theme, as the visitor's device asks, as the product does. No toggle.
- **The home page** holds, in order: the tagline and the one-sentence message, with the product's Users page and sign-in card; the three pillars; the pages people see (sign-in, consent, account); the dashboard (users, apps, roles, audit log); branding; the security facts; running it (Docker, Workers); connecting an app; free and staying free; the story of the name; and a last call to deploy.
- **Docs.** Links to the documentation go to the guides on GitHub until a documentation site exists.

## Claims

- **Only what ships.** Every claim describes the latest release, never a planned one: passkeys and the data store are not on the page until a release has them. The eyebrow names the release, so a release that changes what the page says updates it in the same change.
- **Each claim has a source.** The pillars and their proofs come from [the brand's messaging](../guidelines/brand.md#messaging); the security facts from [the invariants](invariants.md) and [the architecture](../architecture.md); running it from [the operator guide](../guides/operator.md); connecting an app from [the integration guide](../guides/integration.md); conformance from [the conformance run](../conformance.md), which says "not certified" and so does the page.
- **Code samples** are the guides' own commands and calls, shortened: a test checks that every shell command on the page is in the operator guide, and that the client sample's calls are in the integration guide.
- **Voice.** [The brand's voice](../guidelines/brand.md#voice): plain, calm, exact. Portuguese is written for Brazil, not translated word for word.

## Screenshots

- **Real, not drawn.** Every picture of the product is a screenshot of a running instance, in each language and theme, taken by `pnpm --filter @symbolon/e2e run screenshots` (`tests/e2e/screenshots/`). It builds the Node.js app, starts a fresh instance, fills it with a fictional organization, Acme, its people, roles and apps, and a partner app, Northwind Portal, that signs a user in through consent, then writes WebP files to `apps/www/src/assets/screenshots/{locale}/{theme}/`. A test checks that every shot the page uses exists in every language and theme.
- **Staged, and only on the surface.** The script changes what a fresh local instance cannot show and a real one would: client addresses become documentation addresses (RFC 5737) instead of `::1`, the two devices get real browsers' user agents, and the partner app's first redirect URI is a public-looking one. It changes no behavior and draws nothing in.
- **Retaken** when a change to a page the site shows changes how it looks, in the same change.
- **Committed.** The files are about 2 MB in all, and change only when they are retaken.

## Delivery

- **Static files, and a Worker for what is missing.** Astro builds the pages to `apps/www/dist`, and Cloudflare serves them as a Worker's static assets (`apps/www/wrangler.jsonc`). A request for a built file never runs code, so a page view costs no Worker request from the account's shared allowance. The Worker's code (`apps/www/worker/`) runs only for a path with no file, and answers it with the 404 page of the path's language. Future server-side code for the site goes there too. A maintainer deploys by running the `Deploy the website` workflow, which ships a commit of `main` that passed CI ([CI](../ci.md#website-deploys-githubworkflowsdeploy-wwwyml)); a merge deploys nothing.
- **Domain.** `https://symbolon.id`, which `astro.config.ts` names for canonical and alternate links and `wrangler.jsonc` binds as the Worker's custom domain. Documentation, when it exists, goes under `/docs` on the same domain.
- **`www`.** `www.symbolon.id` is bound to the Worker too, so Cloudflare keeps its DNS record, and a redirect rule in the Cloudflare dashboard sends it to the same path on `symbolon.id` with a 301 before the Worker runs. Without the rule, `www` serves the same pages, whose canonical links still name `symbolon.id`.
- **HTTPS only.** The zone's "Always Use HTTPS" setting, in the Cloudflare dashboard, answers a plain `http://` request on either host with a 301 to `https://`. With the `www` rule, it is the part of delivery outside this repository.
- **Logs.** The Worker's code logs one line for each request it handles, which is a request for a path with no file: its method, path and status, kept by Workers Logs for Cloudflare's retention period. The query string stays out, and so do Workers Logs' own per-request entries, which keep the whole URL and request metadata: a client that sends an authorization response to a mistyped redirect URI on this domain puts a code in the query string, and a code never goes in a log (invariant 2). Page views are not recorded; Cloudflare's traffic analytics for the zone count them.
- **Without JavaScript.** Every page works without it. One script turns the sections that show one picture at a time into tabs, and another makes the footer's language select open the language chosen. Without them, every picture shows, one after the other, and the footer links to the other language.
- **Accessibility.** A skip link, landmarks, the ARIA tabs pattern with arrow keys, alternative text for every screenshot in the page's language, and no motion when the device asks for less.

## Security headers

`public/_headers` gives every response a content security policy that allows only the site's own scripts, styles, images and fonts (`default-src 'none'`, each kind `'self'`), no framing, no forms, no `<base>`, and sends `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`, a `Permissions-Policy` that turns off what the site does not use, and `Strict-Transport-Security: max-age=31536000`, so a browser that has visited once asks for HTTPS itself for a year instead of sending a first plain request that a network in between could answer with altered install commands. It leaves out `includeSubDomains` and preloading, which would bind subdomains whose use is not decided yet. So the build inlines nothing: no inline script or style, no `style` attribute, no `data:` URL. The code highlighter writes classes, not styles, for the same reason.

- **No third parties.** Fonts are self-hosted, and the site loads nothing from another origin: no analytics, no cookies, no embeds. Cloudflare's Web Analytics, which injects a script into every page, stays off for the zone; the content security policy would block it. "No telemetry" holds for the site as for the product.
