import { fromBase64Url } from "@symbolon/core";

import { readLogo } from "../branding";
import { accentStylesheet } from "../branding-colors";
import type { AppRoute } from "../web/context";

// Each URL names its content, the color or the logo's version, so a browser keeps what it fetched for good and
// a change reaches it through a new URL.
const FOREVER = "public, max-age=31536000, immutable";
const ACCENT_FILE = /^([0-9a-f]{6})\.css$/;

const notFound = (): Response => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * The stylesheet that gives the pages an accent color.
 *
 * @param accent - The color, as `#rrggbb`.
 * @returns Its path.
 */
export function accentPath(accent: string): string {
  return `/branding/${accent.slice(1)}.css`;
}

/**
 * The current logo.
 *
 * @param version - The logo's version.
 * @returns Its path.
 */
export function logoPath(version: string): string {
  return `/branding/logo/${version}`;
}

/** `/branding/…`: the accent stylesheet and the logo, which every page may show, signed in or not. */
export const brandingRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/branding/:file",
    access: "public",
    isPlain: true,
    async handle(context) {
      // The stylesheet follows from the color its name carries, so it needs nothing stored.
      const color = ACCENT_FILE.exec(context.params["file"] ?? "")?.[1];
      if (color === undefined) {
        return notFound();
      }
      return new Response(accentStylesheet(`#${color}`), {
        headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": FOREVER },
      });
    },
  },
  {
    method: "GET",
    path: "/branding/logo/:version",
    access: "public",
    isPlain: true,
    async handle(context) {
      const logo = await readLogo(context.services.store);
      if (logo === undefined || logo.version !== context.params["version"]) {
        return notFound();
      }
      return new Response(fromBase64Url(logo.data), {
        headers: { "Content-Type": logo.type, "Cache-Control": FOREVER },
      });
    },
  },
];
