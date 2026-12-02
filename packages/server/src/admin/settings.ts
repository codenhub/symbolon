import { MFA_REQUIRED_SETTING } from "../mfa";
import { checkbox, csrfField } from "../pages/forms";
import type { AppRoute } from "../web/context";
import { html } from "../web/html";
import { redirect } from "../web/responses";
import { adminPage, auditBy } from "./layout";

/** `/admin/settings`: what applies to the whole instance. */
export const settingsRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/admin/settings",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const isMfaRequired = (await context.services.store.settings.get(MFA_REQUIRED_SETTING)) === true;
      return adminPage(context, {
        title: t("settings.title"),
        section: "settings",
        body: html`
          <form class="card stack" method="post" action="/admin/settings" novalidate>
            ${csrfField(context)}
            <h2 class="text-title-sm">${t("settings.signIn")}</h2>
            ${checkbox({
              name: "mfa_required",
              label: t("settings.mfaRequired"),
              hint: t("settings.mfaRequiredHint"),
              isChecked: isMfaRequired,
            })}
            <div class="cluster"><button class="btn primary" type="submit">${t("common.save")}</button></div>
          </form>
        `,
      });
    },
  },
  {
    method: "POST",
    path: "/admin/settings",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const isMfaRequired = context.form.get("mfa_required") !== null;
      if (((await store.settings.get(MFA_REQUIRED_SETTING)) === true) !== isMfaRequired) {
        await store.settings.set(
          MFA_REQUIRED_SETTING,
          isMfaRequired,
          auditBy(
            context,
            "settings.updated",
            { type: "settings", id: MFA_REQUIRED_SETTING },
            { value: isMfaRequired },
          ),
        );
      }
      return redirect("/admin/settings?done=saved");
    },
  },
];
