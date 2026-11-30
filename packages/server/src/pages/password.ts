import { object, searchParams, string } from "@codenhub/validation";
import { checkNewPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, randomId, sha256 } from "@symbolon/core";

import { endingEverySession } from "../oidc/logout";
import type { AppRoute, Context } from "../web/context";
import { html } from "../web/html";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { page } from "./layout";

// A password's UTF-16 length bound, before checkNewPassword counts its characters.
const MAX_PASSWORD_UNITS = MAX_PASSWORD_LENGTH * 4;
const MAX_TOKEN_LENGTH = 128;

const passwordForm = searchParams(
  object({
    token: string({ trim: true, min: 1, max: MAX_TOKEN_LENGTH }),
    password: string({ min: 1, max: MAX_PASSWORD_UNITS }),
    confirm: string({ max: MAX_PASSWORD_UNITS }),
  }),
);

function passwordPage(
  context: Context,
  state: { token: string; errors?: FieldErrors; alert?: string; status?: number },
): Response {
  const { t } = context;
  const errors = state.errors ?? {};
  return page(context, {
    title: t("setPassword.title"),
    status: state.status,
    body: html`
      ${formAlert(state.alert)}
      <form class="stack" method="post" action="/password" novalidate>
        ${csrfField(context)}
        <input type="hidden" name="token" value="${state.token}" />
        ${field({
          name: "password",
          label: t("setPassword.new"),
          type: "password",
          autocomplete: "new-password",
          hint: t("password.hint", { min: MIN_PASSWORD_LENGTH }),
          error: errors["password"],
          hasFocus: true,
        })}
        ${field({
          name: "confirm",
          label: t("setup.confirm"),
          type: "password",
          autocomplete: "new-password",
          error: errors["confirm"],
        })}
        <div class="cluster">
          <button class="btn primary" type="submit">${t("setPassword.submit")}</button>
        </div>
      </form>
    `,
  });
}

function invalidLinkPage(context: Context): Response {
  const { t } = context;
  return page(context, {
    title: t("setPassword.invalidTitle"),
    status: 400,
    body: html`
      <p class="text-body">${t("setPassword.invalid")}</p>
    `,
  });
}

/**
 * `/password`: sets a password from a one-time link an admin created. The link's token is checked when the form
 * is sent, and spent only then, so opening the link does not use it up.
 */
export const passwordRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/password",
    access: "public",
    async handle(context) {
      const token = context.url.searchParams.get("token") ?? "";
      return token === "" || token.length > MAX_TOKEN_LENGTH
        ? invalidLinkPage(context)
        : passwordPage(context, { token });
    },
  },
  {
    method: "POST",
    path: "/password",
    access: "public",
    async handle(context) {
      const { t } = context;
      const { store, hasher } = context.services;
      const parsed = passwordForm(context.form);
      if (!parsed.ok) {
        const token = context.form.get("token") ?? "";
        const errors = fieldErrors(context, parsed.error);
        return errors["token"] === undefined && token.length <= MAX_TOKEN_LENGTH
          ? passwordPage(context, { token, errors, alert: t("common.problems"), status: 400 })
          : invalidLinkPage(context);
      }
      const { token, password, confirm } = parsed.value;
      const problem = checkNewPassword(password);
      const errors: Record<string, string> = {};
      if (problem !== undefined) {
        errors["password"] =
          problem === "too_short"
            ? t("password.tooShort", { min: MIN_PASSWORD_LENGTH })
            : t("password.tooLong", { max: MAX_PASSWORD_LENGTH });
      } else if (confirm !== password) {
        errors["confirm"] = t("setup.mismatch");
      }
      if (Object.keys(errors).length > 0) {
        return passwordPage(context, { token, errors, alert: t("common.problems"), status: 400 });
      }
      // Spent only once the password is acceptable, so a typo does not cost the user their link.
      const spent = await store.oneTimeTokens.consume(await sha256(token), "password_reset", context.now);
      const userId = spent?.userId;
      if (userId === undefined || (await store.users.findById(userId)) === undefined) {
        return invalidLinkPage(context);
      }
      const hash = await hasher.hash(password);
      // Whoever had the account before the new password loses its sessions, and the apps are told.
      await endingEverySession(context, userId, () =>
        store.users.setPassword(userId, hash, undefined, {
          id: randomId(),
          at: context.now,
          action: "user.password_set",
          actor: { type: "user", id: userId },
          targetType: "user",
          targetId: userId,
          ip: context.ip,
        }),
      );
      return page(context, {
        title: t("setPassword.doneTitle"),
        body: html`
          <p class="text-body">${t("setPassword.done")}</p>
          <div class="cluster"><a class="btn primary" href="/login">${t("login.submit")}</a></div>
        `,
      });
    },
  },
];
