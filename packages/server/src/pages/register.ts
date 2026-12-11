import { email, object, pipe, searchParams, string } from "@codenhub/validation";
import {
  checkNewPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  randomId,
  sha256,
  StoreError,
  type User,
} from "@symbolon/core";

import { CONFIRM_LINK_SECONDS, INVITATION_LINK_SECONDS } from "../emails";
import { mayInvite, mayMailAddress } from "../limits";
import { afterResponse, mailSettings } from "../mail";
import { mailAccountLink, readInvitation, registrationMode, rolesToGive, type Invitation } from "../registration";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { expired, forbidden, mailSent, success } from "./illustrations";
import { errorPage, outcome, page } from "./layout";
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH, MAX_PASSWORD_UNITS } from "./setup";
import { tile } from "./ui";

const MAX_TOKEN_LENGTH = 128;

const registerForm = searchParams(
  object({ email: pipe(string({ trim: true, case: "lower", min: 1, max: MAX_EMAIL_LENGTH }), email()) }),
);
const joinForm = searchParams(
  object({
    token: string({ trim: true, min: 1, max: MAX_TOKEN_LENGTH }),
    name: string({ trim: true, max: MAX_NAME_LENGTH }),
    password: string({ min: 1, max: MAX_PASSWORD_UNITS }),
    confirm: string({ max: MAX_PASSWORD_UNITS }),
  }),
);

function registerPage(
  context: Context,
  state: { email?: string | undefined; errors?: FieldErrors; status?: number } = {},
): Response {
  const { t } = context;
  return page(context, {
    title: t("register.title"),
    description: t("register.intro"),
    status: state.status,
    isFocused: true,
    links: html`
      <a href="/login">${t("register.signIn")}</a>
    `,
    body: html`
      ${formAlert(state.errors === undefined ? undefined : t("common.problems"))}
      <form class="stack" method="post" action="/register" novalidate>
        ${csrfField(context)}
        ${field({
          name: "email",
          label: t("common.email"),
          type: "email",
          autocomplete: "email",
          value: state.email,
          error: state.errors?.["email"],
          maxLength: MAX_EMAIL_LENGTH,
          hasFocus: true,
        })}
        <div class="form-actions"><button class="btn primary" type="submit">${t("register.submit")}</button></div>
      </form>
    `,
  });
}

function joinPage(
  context: Context,
  state: {
    token: string;
    email?: string | undefined;
    name?: string | undefined;
    errors?: FieldErrors;
    alert?: string;
    status?: number;
  },
): Response {
  const { t } = context;
  const errors = state.errors ?? {};
  return page(context, {
    title: t("join.title"),
    description: state.email === undefined ? t("join.intro") : t("join.introFor", { email: state.email }),
    lead: tile("ic-phosphor-user-plus", "accent"),
    status: state.status,
    isFocused: true,
    body: html`
      ${formAlert(state.alert)}
      <form class="stack" method="post" action="/join" novalidate>
        ${csrfField(context)}
        <input type="hidden" name="token" value="${state.token}" />
        ${field({
          name: "name",
          label: t("common.name"),
          type: "text",
          autocomplete: "name",
          value: state.name,
          error: errors["name"],
          maxLength: MAX_NAME_LENGTH,
          isRequired: false,
          hasFocus: true,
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
        <div class="form-actions"><button class="btn primary" type="submit">${t("join.submit")}</button></div>
      </form>
    `,
  });
}

function invitePage(
  context: Context,
  state: { email?: string | undefined; errors?: FieldErrors; status?: number } = {},
): Response {
  const { t } = context;
  return page(context, {
    title: t("invite.title"),
    description: t("invite.intro", { days: INVITATION_LINK_SECONDS / 86_400 }),
    place: "account",
    back: { href: "/", label: t("account.title") },
    status: state.status,
    body: html`
      ${formAlert(state.errors === undefined ? undefined : t("common.problems"))}
      <form class="form-panel" method="post" action="/account/invite" novalidate>
        ${csrfField(context)}
        ${field({
          name: "email",
          label: t("common.email"),
          type: "email",
          autocomplete: "off",
          value: state.email,
          error: state.errors?.["email"],
          maxLength: MAX_EMAIL_LENGTH,
          hasFocus: true,
        })}
        <div class="form-actions">
          <button class="btn primary" type="submit">${t("invite.submit")}</button>
          <a class="btn secondary ghost" href="/">${t("common.cancel")}</a>
        </div>
      </form>
    `,
  });
}

// The mail settings when a signed-in user may invite: in invite-only mode, with mail set up.
async function inviteSettings(context: Context) {
  return (await registrationMode(context.services.store)) === "invite_only"
    ? mailSettings(context.services)
    : undefined;
}

// Where a link from an email ends: what happened, under a drawing that fits, and signing in.
function messagePage(
  context: Context,
  state: { title: string; message: string; illustration?: Html; lead?: Html; status?: number },
): Response {
  const { t } = context;
  return page(context, {
    title: state.title,
    illustration: state.illustration,
    lead: state.lead,
    status: state.status,
    isFocused: true,
    hasSignOut: false,
    body: outcome(
      state.message,
      html`
        <a class="btn primary" href="/login">
          <i class="btn-icon ic-phosphor-sign-in" aria-hidden="true"></i>
          <span>${t("join.signIn")}</span>
        </a>
      `,
    ),
  });
}

function invalidLinkPage(context: Context): Response {
  return messagePage(context, {
    title: context.t("join.invalidTitle"),
    message: context.t("join.invalid"),
    illustration: expired(),
    status: 400,
  });
}

// A read-only lookup so a mail scanner opening the page cannot spend the link.
async function invitationOf(context: Context, token: string): Promise<Invitation | undefined> {
  const found = await context.services.store.oneTimeTokens.find(await sha256(token), "invitation", context.now);
  return found === undefined ? undefined : readInvitation(found);
}

/**
 * `/account/invite`, where a signed-in user invites someone in invite-only mode; `/register`, where anyone signs
 * up when registration is open; and `/join`, where the link from a sign-up or an invitation creates the account. Signing up asks only for the address: the account is created once its link is
 * used, so no account waits on a confirmation, and an address is never taken by someone who cannot read its mail.
 */
export const registerRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/account/invite",
    access: "signed-in",
    async handle(context) {
      if ((await inviteSettings(context)) === undefined) {
        return errorPage(context, 404, context.t("invite.unavailable"), context.t("invite.unavailableTitle"), {
          illustration: forbidden(),
        });
      }
      return invitePage(context);
    },
  },
  {
    method: "POST",
    path: "/account/invite",
    access: "signed-in",
    async handle(context) {
      const settings = await inviteSettings(context);
      const { user } = context.signedIn ?? {};
      if (settings === undefined || user === undefined) {
        return errorPage(context, 404, context.t("invite.unavailable"), context.t("invite.unavailableTitle"), {
          illustration: forbidden(),
        });
      }
      const parsed = registerForm(context.form);
      if (!parsed.ok) {
        return invitePage(context, {
          email: context.form.get("email")?.slice(0, MAX_EMAIL_LENGTH),
          errors: fieldErrors(context, parsed.error),
          status: 400,
        });
      }
      const address = parsed.value.email;
      if (!(await mayInvite(context, user.id, false))) {
        return errorPage(context, 429, context.t("invite.tooMany"));
      }
      // An invitation from a user gives no roles, and does not say whether the address has an account.
      afterResponse(context, "invitation_failed", () =>
        mailAccountLink(context, settings, {
          email: address,
          roles: [],
          invitedBy: { id: user.id, email: user.email },
        }),
      );
      return redirect("/?done=invitationSent");
    },
  },
  {
    method: "GET",
    path: "/register",
    access: "public",
    async handle(context) {
      if ((await registrationMode(context.services.store)) !== "open") {
        return errorPage(context, 404, context.t("register.closed"), context.t("register.closedTitle"), {
          illustration: forbidden(),
        });
      }
      if ((await mailSettings(context.services)) === undefined) {
        return errorPage(context, 409, context.t("register.unavailable"), context.t("register.closedTitle"));
      }
      return registerPage(context);
    },
  },
  {
    method: "POST",
    path: "/register",
    access: "public",
    async handle(context) {
      const { t } = context;
      if ((await registrationMode(context.services.store)) !== "open") {
        return errorPage(context, 404, t("register.closed"), t("register.closedTitle"), { illustration: forbidden() });
      }
      const settings = await mailSettings(context.services);
      if (settings === undefined) {
        return errorPage(context, 409, t("register.unavailable"), t("register.closedTitle"));
      }
      const parsed = registerForm(context.form);
      if (!parsed.ok) {
        return registerPage(context, {
          email: context.form.get("email")?.slice(0, MAX_EMAIL_LENGTH),
          errors: fieldErrors(context, parsed.error),
          status: 400,
        });
      }
      const address = parsed.value.email;
      // Whether the address has an account is found and answered by email, after the response, and a page with
      // nothing sent reads the same (invariant 3).
      if (await mayMailAddress(context, address)) {
        afterResponse(context, "sign_up_failed", () =>
          mailAccountLink(context, settings, { email: address, roles: [] }),
        );
      }
      return page(context, {
        title: t("register.sentTitle"),
        illustration: mailSent(),
        isFocused: true,
        links: html`
          <a href="/login">${t("register.signIn")}</a>
        `,
        body: outcome(
          t("register.sent", { email: address, hours: CONFIRM_LINK_SECONDS / 3600 }),
          html`
            <a class="btn secondary" href="/register">${t("register.otherAddress")}</a>
            <form method="post" action="/register">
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
    path: "/join",
    access: "public",
    async handle(context) {
      const token = context.url.searchParams.get("token") ?? "";
      if (token === "" || token.length > MAX_TOKEN_LENGTH) {
        return invalidLinkPage(context);
      }
      const invitation = await invitationOf(context, token);
      if (invitation === undefined || (await rolesToGive(context, invitation)) === undefined) {
        return invalidLinkPage(context);
      }
      return joinPage(context, { token, email: invitation.email });
    },
  },
  {
    method: "POST",
    path: "/join",
    access: "public",
    async handle(context) {
      const { t } = context;
      const { store, hasher } = context.services;
      const parsed = joinForm(context.form);
      const token = (context.form.get("token") ?? "").slice(0, MAX_TOKEN_LENGTH);
      const name = context.form.get("name")?.slice(0, MAX_NAME_LENGTH);
      const errors: Record<string, string> = parsed.ok ? {} : { ...fieldErrors(context, parsed.error) };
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
        if (token === "") {
          return invalidLinkPage(context);
        }
        return joinPage(context, {
          token,
          email: (await invitationOf(context, token))?.email,
          name,
          errors,
          alert: t("common.problems"),
          status: 400,
        });
      }
      const form = parsed.value;
      // Spent only once the form is right, so a typo does not cost the link.
      const spent = await store.oneTimeTokens.consume(await sha256(form.token), "invitation", context.now);
      const invitation = spent === undefined ? undefined : readInvitation(spent);
      const roles = invitation === undefined ? undefined : await rolesToGive(context, invitation);
      if (invitation === undefined || roles === undefined) {
        return invalidLinkPage(context);
      }
      const user: User = {
        id: randomId(),
        email: invitation.email,
        // The link was emailed to this address, and used.
        isEmailVerified: true,
        name: form.name,
        status: "active",
        createdAt: context.now,
        updatedAt: context.now,
      };
      try {
        await store.users.create(user, await hasher.hash(form.password), roles, {
          id: randomId(),
          at: context.now,
          action: "user.registered",
          actor: { type: "user", id: user.id },
          targetType: "user",
          targetId: user.id,
          ip: context.ip,
          details: {
            invitation: invitation.id,
            roles,
            ...(invitation.invitedBy === undefined ? {} : { invitedBy: invitation.invitedBy }),
          },
        });
      } catch (error) {
        if (error instanceof StoreError && error.code === "email_taken") {
          return messagePage(context, {
            title: t("join.takenTitle"),
            message: t("join.taken"),
            lead: tile("ic-phosphor-user-circle", "accent"),
            status: 409,
          });
        }
        throw error;
      }
      // Signing in next applies the second-factor rules of the roles just given, as at any sign-in.
      return messagePage(context, {
        title: t("join.doneTitle"),
        message: t("join.done", { email: user.email }),
        illustration: success(),
      });
    },
  },
];
