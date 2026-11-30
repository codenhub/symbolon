import type { AppRoute } from "../web/context";
import { html } from "../web/html";
import { page } from "./layout";

/** `/`: the signed-in user's home. */
export const homeRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/",
    access: "signed-in",
    async handle(context) {
      const { t } = context;
      // The route's access guarantees a session.
      const user = context.signedIn?.user;
      if (user === undefined) {
        throw new Error("The home page was reached without a session.");
      }
      return page(context, {
        title: t("home.title"),
        body: html`
          <div class="card stack">
            <p class="text-body">${t("home.signedInAs", { name: user.name === "" ? user.email : user.name })}</p>
            <p class="text-body hint">${t("home.email", { email: user.email })}</p>
          </div>
        `,
      });
    },
  },
];
