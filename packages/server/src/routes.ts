import { fromBase64Url } from "@symbolon/core";

import { appRoutes } from "./admin/apps";
import { auditRoutes } from "./admin/audit";
import { keyRoutes } from "./admin/keys";
import { roleRoutes } from "./admin/roles";
import { settingsRoutes } from "./admin/settings";
import { userRoutes } from "./admin/users";
import { protocolRoutes } from "./oidc/routes";
import { accountRoutes } from "./pages/account";
import { accountDataRoutes } from "./pages/account-data";
import { authorizeRoutes } from "./pages/authorize";
import { brandingRoutes } from "./pages/branding";
import { emailRoutes } from "./pages/email";
import { loginRoutes } from "./pages/login";
import { logoutRoutes } from "./pages/logout";
import { mfaRoutes } from "./pages/mfa";
import { passwordRoutes } from "./pages/password";
import { registerRoutes } from "./pages/register";
import { setupRoutes } from "./pages/setup";
import type { AppRoute } from "./web/context";
import { SCRIPT, SCRIPT_PATH } from "./web/script.generated";
import { FAVICON, FAVICON_PATH, FONT, FONT_PATH, STYLES } from "./web/styles.generated";

const ONE_YEAR = 365 * 86_400;

const systemRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/healthz",
    access: "public",
    isPlain: true,
    async handle(context) {
      await context.services.store.ping();
      return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
    },
  },
  {
    method: "GET",
    path: "/assets/:file",
    access: "public",
    isPlain: true,
    async handle(context) {
      const path = `/assets/${context.params["file"] ?? ""}`;
      if (path === FAVICON_PATH) {
        return new Response(FAVICON, {
          headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=2592000" },
        });
      }
      // Each path names its content, so a browser may keep it for good.
      const forever = `public, max-age=${ONE_YEAR}, immutable`;
      if (path === context.services.stylesheet) {
        return new Response(STYLES, {
          headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": forever },
        });
      }
      if (path === SCRIPT_PATH) {
        return new Response(SCRIPT, {
          headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": forever },
        });
      }
      if (path === FONT_PATH) {
        return new Response(fromBase64Url(FONT), {
          headers: { "Content-Type": "font/woff2", "Cache-Control": forever },
        });
      }
      return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    },
  },
];

/**
 * Every route Symbolon serves. Each declares who may reach it, and the handler checks that before the route's
 * own code runs (invariant 6); `routes.test.ts` walks this table.
 */
export const ROUTES: readonly AppRoute[] = [
  ...systemRoutes,
  ...brandingRoutes,
  ...protocolRoutes,
  ...setupRoutes,
  ...loginRoutes,
  ...mfaRoutes,
  ...logoutRoutes,
  ...authorizeRoutes,
  ...accountRoutes,
  ...accountDataRoutes,
  ...passwordRoutes,
  ...emailRoutes,
  ...registerRoutes,
  ...userRoutes,
  ...settingsRoutes,
  ...roleRoutes,
  ...appRoutes,
  ...keyRoutes,
  ...auditRoutes,
];
