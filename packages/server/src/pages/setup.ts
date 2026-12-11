import { email, object, pipe, searchParams, string } from "@codenhub/validation";
import {
  checkNewPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  randomId,
  sha256,
  type User,
} from "@symbolon/core";

import { startSession } from "../sessions";
import { ensureSetupToken, setupTokenNotice } from "../setup-token";
import type { AppRoute, Context } from "../web/context";
import { cookieHeader, SESSION_COOKIE } from "../web/cookies";
import { html } from "../web/html";
import { redirect } from "../web/responses";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { page } from "./layout";
import { tile } from "./ui";

/** The longest display name. */
export const MAX_NAME_LENGTH = 100;
/** The longest email address, as SMTP allows. */
export const MAX_EMAIL_LENGTH = 254;
/**
 * A password's UTF-16 length bound, before checkNewPassword counts its characters: four units per character at
 * most, after NFKC.
 */
export const MAX_PASSWORD_UNITS = MAX_PASSWORD_LENGTH * 4;

const setupForm = searchParams(
  object({
    token: string({ trim: true, min: 1, max: 128 }),
    name: string({ trim: true, max: MAX_NAME_LENGTH }),
    email: pipe(string({ trim: true, case: "lower", min: 1, max: MAX_EMAIL_LENGTH }), email()),
    password: string({ min: 1, max: MAX_PASSWORD_UNITS }),
    confirm: string({ max: MAX_PASSWORD_UNITS }),
  }),
);

/**
 * Creates a setup token if none is live, and shows it to the operator: on Workers, nothing else does.
 *
 * @param context - The request.
 */
async function announceSetupToken(context: Context): Promise<void> {
  const { store, config, announce } = context.services;
  const token = await ensureSetupToken(store, context.now);
  if (token !== undefined) {
    announce(setupTokenNotice(config.issuer, token));
  }
}

function setupPage(
  context: Context,
  state: { values?: { name?: string; email?: string }; errors?: FieldErrors; alert?: string; status?: number },
): Response {
  const { t } = context;
  const errors = state.errors ?? {};
  return page(context, {
    title: t("setup.title"),
    description: t("setup.intro"),
    lead: tile("ic-phosphor-rocket-launch", "accent"),
    status: state.status,
    isFocused: true,
    body: html`
      ${formAlert(state.alert)}
      <form class="stack" method="post" action="/setup" novalidate>
        ${csrfField(context)}
        <ol class="steps">
          <li class="step">
            <p class="step-title">
              <span class="step-number" aria-hidden="true">1</span>
              ${t("setup.tokenStep")}
            </p>
            ${field({
              name: "token",
              label: t("setup.token"),
              type: "password",
              autocomplete: "off",
              hint: t("setup.tokenHint"),
              error: errors["token"],
              maxLength: 128,
              hasFocus: true,
            })}
          </li>
          <li class="step">
            <p class="step-title">
              <span class="step-number" aria-hidden="true">2</span>
              ${t("setup.ownerStep")}
            </p>
            ${field({
              name: "name",
              label: t("common.name"),
              type: "text",
              autocomplete: "name",
              value: state.values?.name,
              error: errors["name"],
              maxLength: MAX_NAME_LENGTH,
              isRequired: false,
            })}
            ${field({
              name: "email",
              label: t("common.email"),
              type: "email",
              autocomplete: "email",
              value: state.values?.email,
              error: errors["email"],
              maxLength: MAX_EMAIL_LENGTH,
            })}
            ${field({
              name: "password",
              label: t("common.password"),
              type: "password",
              autocomplete: "new-password",
              hint: t("password.hint", { min: MIN_PASSWORD_LENGTH }),
              error: errors["password"],
            })}
            ${field({
              name: "confirm",
              label: t("setup.confirm"),
              type: "password",
              autocomplete: "new-password",
              error: errors["confirm"],
            })}
          </li>
        </ol>
        <div class="form-actions">
          <button class="btn primary" type="submit">${t("setup.submit")}</button>
        </div>
      </form>
    `,
  });
}

/** `/setup`: claims a fresh instance with the setup token, creating its owner (invariant 1). */
export const setupRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/setup",
    access: "public",
    async handle(context) {
      if (await context.services.store.users.hasOwner()) {
        return redirect("/");
      }
      await announceSetupToken(context);
      return setupPage(context, {});
    },
  },
  {
    method: "POST",
    path: "/setup",
    access: "public",
    async handle(context) {
      const { store, hasher } = context.services;
      if (await store.users.hasOwner()) {
        return redirect("/");
      }
      const { t } = context;
      const parsed = setupForm(context.form);
      const errors: Record<string, string> = parsed.ok ? {} : { ...fieldErrors(context, parsed.error) };
      const values = {
        name: context.form.get("name")?.slice(0, MAX_NAME_LENGTH),
        email: context.form.get("email")?.slice(0, MAX_EMAIL_LENGTH),
      };
      if (parsed.ok) {
        const problem = checkNewPassword(parsed.value.password);
        if (problem !== undefined) {
          errors["password"] =
            problem === "too_short"
              ? t("password.tooShort", { min: MIN_PASSWORD_LENGTH })
              : t("password.tooLong", { max: MAX_PASSWORD_LENGTH });
        } else if (parsed.value.confirm !== parsed.value.password) {
          errors["confirm"] = t("setup.mismatch");
        }
      }
      if (!parsed.ok || Object.keys(errors).length > 0) {
        return setupPage(context, { values, errors, alert: t("common.problems"), status: 400 });
      }
      const form = parsed.value;
      // The token is spent only once everything else is right, so a typo does not cost the operator a token.
      const token = await store.oneTimeTokens.consume(await sha256(form.token), "setup", context.now);
      if (token === undefined) {
        await announceSetupToken(context);
        return setupPage(context, {
          values,
          errors: { token: t("setup.tokenInvalid") },
          alert: t("common.problems"),
          status: 400,
        });
      }
      const user: User = {
        id: randomId(),
        email: form.email,
        isEmailVerified: false,
        name: form.name,
        status: "active",
        createdAt: context.now,
        updatedAt: context.now,
      };
      await store.users.create(user, await hasher.hash(form.password), ["owner"], {
        id: randomId(),
        at: context.now,
        action: "setup.completed",
        actor: { type: "user", id: user.id },
        targetType: "user",
        targetId: user.id,
        ip: context.ip,
      });
      const { session, token: cookie } = await startSession(
        store,
        user,
        ["pwd"],
        context.now,
        { ip: context.ip, userAgent: context.request.headers.get("User-Agent") },
        { action: "user.signed_in" },
      );
      context.cookies.push(cookieHeader(SESSION_COOKIE, cookie, session.expiresAt - context.now));
      return redirect("/");
    },
  },
];
