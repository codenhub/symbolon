import { appRoutes } from "./admin/apps";
import { auditRoutes } from "./admin/audit";
import { keyRoutes } from "./admin/keys";
import { roleRoutes } from "./admin/roles";
import { userRoutes } from "./admin/users";
import { protocolRoutes } from "./oidc/routes";
import { authorizeRoutes } from "./pages/authorize";
import { homeRoutes } from "./pages/home";
import { loginRoutes } from "./pages/login";
import { logoutRoutes } from "./pages/logout";
import { passwordRoutes } from "./pages/password";
import { setupRoutes } from "./pages/setup";
import type { AppRoute } from "./web/context";
import { STYLES } from "./web/styles.generated";

const ONE_YEAR = 365 * 86_400;

const systemRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/healthz",
    access: "public",
    async handle(context) {
      await context.services.store.ping();
      return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
    },
  },
  {
    method: "GET",
    path: "/assets/:file",
    access: "public",
    async handle(context) {
      if (`/assets/${context.params["file"] ?? ""}` !== context.services.stylesheet) {
        return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
      }
      // Its path names its content, so a browser may keep it for good.
      return new Response(STYLES, {
        headers: {
          "Content-Type": "text/css; charset=utf-8",
          "Cache-Control": `public, max-age=${ONE_YEAR}, immutable`,
        },
      });
    },
  },
];

/**
 * Every route Symbolon serves. Each declares who may reach it, and the handler checks that before the route's
 * own code runs (invariant 6); `routes.test.ts` walks this table.
 */
export const ROUTES: readonly AppRoute[] = [
  ...systemRoutes,
  ...protocolRoutes,
  ...setupRoutes,
  ...loginRoutes,
  ...logoutRoutes,
  ...authorizeRoutes,
  ...homeRoutes,
  ...passwordRoutes,
  ...userRoutes,
  ...roleRoutes,
  ...appRoutes,
  ...keyRoutes,
  ...auditRoutes,
];
