import { email, object, pipe, searchParams, string } from "@codenhub/validation";
import {
  checkNewPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  randomId,
  randomToken,
  sha256,
} from "@symbolon/core";

import { emailedTo, instanceLink, passwordResetEmail, recipientLanguage, RESET_LINK_SECONDS } from "../emails";
import { mayMailAddress } from "../limits";
import { afterResponse, mailSettings, sendMail } from "../mail";
import { endingEverySession } from "../oidc/logout";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { error as errorIllustration, expired, mailSent, success } from "./illustrations";
import { outcome, page } from "./layout";
import { MAX_EMAIL_LENGTH } from "./setup";
import { tile } from "./ui";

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

const forgotForm = searchParams(
  object({ email: pipe(string({ trim: true, case: "lower", min: 1, max: MAX_EMAIL_LENGTH }), email()) }),
);

function forgotPage(
  context: Context,
  state: { email?: string | undefined; errors?: FieldErrors; status?: number } = {},
): Response {
  const { t } = context;
  return page(context, {
    title: t("forgot.title"),
    description: t("forgot.intro"),
    lead: tile("ic-phosphor-key", "accent"),
    status: state.status,
    isFocused: true,
    links: html`
      <a href="/login">${t("forgot.remembered")}</a>
    `,
    body: html`
      <form class="stack" method="post" action="/password/forgot" novalidate>
        ${csrfField(context)}
        ${field({
          name: "email",
          label: t("common.email"),
          type: "email",
          autocomplete: "username",
          value: state.email,
          error: state.errors?.["email"],
          maxLength: MAX_EMAIL_LENGTH,
          hasFocus: true,
        })}
        <div class="form-actions">
          <button class="btn primary" type="submit">${t("forgot.submit")}</button>
        </div>
      </form>
    `,
  });
}

function backToSignIn(context: Context): Html {
  return html`
    <a class="btn primary" href="/login">
      <i class="btn-icon ic-phosphor-sign-in" aria-hidden="true"></i>
      <span>${context.t("forgot.backToSignIn")}</span>
    </a>
  `;
}

function noMailPage(context: Context): Response {
  return page(context, {
    title: context.t("forgot.unavailableTitle"),
    illustration: errorIllustration(),
    isFocused: true,
    body: outcome(context.t("forgot.unavailable"), backToSignIn(context)),
  });
}

function passwordPage(
  context: Context,
  state: { token: string; errors?: FieldErrors; alert?: string; status?: number },
): Response {
  const { t } = context;
  const errors = state.errors ?? {};
  return page(context, {
    title: t("setPassword.title"),
    lead: tile("ic-phosphor-password", "accent"),
    status: state.status,
    isFocused: true,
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
        <div class="form-actions">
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
    illustration: expired(),
    status: 400,
    isFocused: true,
    hasSignOut: false,
    // A link from "Forgot your password?" can be asked for again; one from an administrator cannot, and the page
    // says to ask them.
    body: outcome(
      t("setPassword.invalid"),
      html`
        <a class="btn primary" href="/password/forgot">
          <i class="btn-icon ic-phosphor-envelope-simple" aria-hidden="true"></i>
          <span>${t("setPassword.newLink")}</span>
        </a>
      `,
    ),
  });
}

/**
 * Whether a link's token could set a password now, looked up without spending it: opening the link shows the form
 * only when sending it could work, and sending it checks again, since the token may be spent or revoked in between.
 * The token is too long to guess, so the answer tells nothing to someone who does not already hold a link.
 */
async function isLiveLink(context: Context, token: string): Promise<boolean> {
  const { store } = context.services;
  const found = await store.oneTimeTokens.find(await sha256(token), "password_reset", context.now);
  const owner = found?.userId === undefined ? undefined : await store.users.findById(found.userId);
  return owner?.user.status === "active";
}

/**
 * `/password`: sets a password from a one-time link an admin created, or one "Forgot your password?" emailed.
 * Opening the link checks its token without spending it, so a link that cannot work says so at once; the form
 * spends it, so opening the link, as mail scanners do, does not use it up.
 */
export const passwordRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/password/forgot",
    access: "public",
    async handle(context) {
      return (await mailSettings(context.services)) === undefined ? noMailPage(context) : forgotPage(context);
    },
  },
  {
    method: "POST",
    path: "/password/forgot",
    access: "public",
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const settings = await mailSettings(context.services);
      if (settings === undefined) {
        return noMailPage(context);
      }
      const parsed = forgotForm(context.form);
      if (!parsed.ok) {
        return forgotPage(context, {
          email: context.form.get("email")?.slice(0, MAX_EMAIL_LENGTH),
          errors: fieldErrors(context, parsed.error),
          status: 400,
        });
      }
      const address = parsed.value.email;
      // Looked up after the response, which is the same whether or not the account exists, or the address got
      // too many emails lately (invariant 3).
      const mayMail = await mayMailAddress(context, address);
      afterResponse(context, "password_reset_failed", async () => {
        if (!mayMail) {
          return;
        }
        const found = await store.users.findByEmail(address);
        if (found === undefined || found.user.status !== "active") {
          return;
        }
        const { user } = found;
        const token = randomToken();
        await store.oneTimeTokens.create(
          {
            hash: await sha256(token),
            purpose: "password_reset",
            userId: user.id,
            // Using the link proves the user receives mail at this address.
            data: JSON.stringify({ email: user.email }),
            createdAt: context.now,
            expiresAt: context.now + RESET_LINK_SECONDS,
          },
          {
            id: randomId(),
            at: context.now,
            action: "user.password_reset_requested",
            actor: { type: "anonymous" },
            targetType: "user",
            targetId: user.id,
            ip: context.ip,
          },
        );
        const language = await recipientLanguage(context, user);
        await sendMail(
          context.services,
          settings,
          passwordResetEmail(language, context, user.email, instanceLink(context, "/password", token)),
        );
      });
      return page(context, {
        title: t("forgot.sentTitle"),
        illustration: mailSent(),
        isFocused: true,
        body: outcome(
          t("forgot.sent", { email: address, hours: RESET_LINK_SECONDS / 3600 }),
          html`
            ${backToSignIn(context)}
            <form method="post" action="/password/forgot">
              ${csrfField(context)}
              <input type="hidden" name="email" value="${address}" />
              <button class="btn secondary" type="submit">
                <i class="btn-icon ic-phosphor-arrow-counter-clockwise" aria-hidden="true"></i>
                <span>${t("common.sendAgain")}</span>
              </button>
            </form>
          `,
          t("common.checkSpam"),
        ),
      });
    },
  },
  {
    method: "GET",
    path: "/password",
    access: "public",
    async handle(context) {
      const token = context.url.searchParams.get("token") ?? "";
      return token === "" || token.length > MAX_TOKEN_LENGTH || !(await isLiveLink(context, token))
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
      const found = userId === undefined ? undefined : await store.users.findById(userId);
      // A disabled account keeps no links, but one could be used while it was being disabled.
      if (userId === undefined || found === undefined || found.user.status !== "active") {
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
      // A link Symbolon emailed to the account's address proves the user receives mail there.
      const { user } = found;
      if (!user.isEmailVerified && emailedTo(spent?.data)?.email === user.email) {
        await store.users.update(userId, { isEmailVerified: true }, context.now, {
          id: randomId(),
          at: context.now,
          action: "user.email_verified",
          actor: { type: "user", id: userId },
          targetType: "user",
          targetId: userId,
          ip: context.ip,
        });
      }
      return page(context, {
        title: t("setPassword.doneTitle"),
        illustration: success(),
        isFocused: true,
        body: outcome(
          t("setPassword.done"),
          html`
            <a class="btn primary" href="/login">
              <i class="btn-icon ic-phosphor-sign-in" aria-hidden="true"></i>
              <span>${t("login.submit")}</span>
            </a>
          `,
        ),
      });
    },
  },
];
